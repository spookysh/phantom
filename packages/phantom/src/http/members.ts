import { Effect, Option, Result } from "effect"
import {
  type AudienceMemberRecord,
  AudiencePort,
  CommentPort,
  KvStore,
  MailPort,
  type MemberSubscriptionView,
  PaymentError,
  PaymentPort,
  type PaymentProvider,
  type PaymentProviderStatus
} from "../ports/index.ts"
import {
  base64UrlDecodeJson,
  base64UrlEncodeJson,
  constantTimeEqual,
  hmacSha256,
  parseCookies,
  randomHex,
  sha256Hex,
  toHex
} from "../crypto.ts"
import { sanitizeInlineHtml } from "../lexical/index.ts"
import {
  getAllSettingsMap,
  getMemberSubscriptionByIdOrExternal,
  getOfferById,
  getSiteContext,
  getTierById,
  getTierCatalog,
  listMemberSubscriptions,
  listNewsletters,
  listTierBenefits,
  listTiers,
  recordMemberFeedback,
  upsertMemberSubscription,
  upsertTierCatalog
} from "../repo.ts"
import {
  type PhantomMemberSubscriptionRow,
  type PhantomProductRow,
  escapeHtml,
  normalizeSiteUrl
} from "../types.ts"
import { ghostError, jsonResponse, readJsonBody, trimSlashes } from "./utils.ts"

export const MEMBER_SESSION_COOKIE = "ghost-members-ssr"
export const LEGACY_MEMBER_SESSION_COOKIE = "phantom-members-ssr"

const MEMBER_SESSION_TTL_SECONDS = 86_400 * 30
const INTEGRITY_TOKEN_TTL_SECONDS = 300
const MAGIC_LINK_TTL_SECONDS = 900
const MAX_OTC_ATTEMPTS = 5

const encoder = new TextEncoder()

export interface MembersApiOptions {
  readonly siteId?: string
  readonly integritySecret?: string
}

const getSessionTokenFromCookies = (req: Request): string | null => {
  const cookies = parseCookies(req.headers.get("cookie"))
  return cookies[MEMBER_SESSION_COOKIE] ?? cookies[LEGACY_MEMBER_SESSION_COOKIE] ?? null
}

const buildSessionCookieHeader = (sessionToken: string, isHttps: boolean): string => {
  const secureAttr = isHttps ? "; Secure" : ""
  return `${MEMBER_SESSION_COOKIE}=${sessionToken}; Path=/; HttpOnly${secureAttr}; SameSite=Lax; Max-Age=${MEMBER_SESSION_TTL_SECONDS}`
}

const resolveMemberFromRequest = (req: Request) =>
  Effect.gen(function*() {
    const token = getSessionTokenFromCookies(req)
    if (!token) return null
    const kv = yield* KvStore
    const memberId = yield* kv.get(`member_session:${token}`)
    if (!memberId) return null
    const audience = yield* AudiencePort
    return yield* audience.getById(memberId)
  })

const resolveIntegritySecret = (opts?: MembersApiOptions) =>
  Effect.gen(function*() {
    if (opts?.integritySecret) return opts.integritySecret
    const kv = yield* KvStore
    const existing = yield* kv.get("members:integrity_secret")
    if (existing) return existing
    const generated = randomHex(32)
    yield* kv.set("members:integrity_secret", generated)
    return generated
  })

const mintIntegrityToken = (siteId: string, secret: string): Promise<string> =>
  (async () => {
    const now = Math.floor(Date.now() / 1000)
    const payload = base64UrlEncodeJson({
      v: 1,
      siteId,
      iat: now,
      exp: now + INTEGRITY_TOKEN_TTL_SECONDS,
      nonce: randomHex(8)
    })
    const sig = toHex(await hmacSha256(encoder.encode(secret), payload))
    return `${payload}.${sig}`
  })()

const verifyIntegrityToken = async (
  token: string,
  expectedSiteId: string,
  secret: string
): Promise<boolean> => {
  const dot = token.indexOf(".")
  if (dot <= 0) return false
  const payloadB64 = token.slice(0, dot)
  const sigHex = token.slice(dot + 1)
  if (!payloadB64 || !sigHex) return false

  let payload: { readonly v?: number; readonly siteId?: string; readonly exp?: number; readonly iat?: number }
  try {
    payload = base64UrlDecodeJson(payloadB64)
  } catch {
    return false
  }
  const now = Math.floor(Date.now() / 1000)
  if (payload.v !== 1 || payload.siteId !== expectedSiteId) return false
  if (typeof payload.exp !== "number" || payload.exp < now) return false
  if (typeof payload.iat === "number" && payload.iat > now + 60) return false

  const expectedHex = toHex(await hmacSha256(encoder.encode(secret), payloadB64))
  return constantTimeEqual(encoder.encode(expectedHex), encoder.encode(sigHex.toLowerCase()))
}

const generateSixDigitOtc = (): string => {
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  const code = buf[0]! % 1_000_000
  return String(code).padStart(6, "0")
}

const validateSameOriginUrl = (rawUrl: unknown, baseUrl: string, fallbackPath: string): string | null => {
  let baseOrigin: string
  try {
    baseOrigin = new URL(baseUrl).origin
  } catch {
    return null
  }
  if (rawUrl === undefined || rawUrl === null || rawUrl === "") {
    return `${baseUrl}${fallbackPath}`
  }
  if (typeof rawUrl !== "string") return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return `${baseUrl}${fallbackPath}`
  try {
    const parsed = new URL(trimmed, baseUrl)
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null
    if (parsed.origin !== baseOrigin) return null
    return parsed.toString()
  } catch {
    return null
  }
}

const normalizeCadence = (raw: unknown): "month" | "year" | null => {
  if (raw === "month" || raw === "monthly") return "month"
  if (raw === "year" || raw === "yearly") return "year"
  return null
}

const mapPaymentErrorToResponse = (err: PaymentError): Response => {
  switch (err.kind) {
    case "NOT_CONFIGURED":
      return ghostError(err.message, 503, "ServiceUnavailableError")
    case "UNAUTHORIZED":
      return ghostError(err.message, 401, "UnauthorizedError")
    case "VALIDATION_ERROR":
      return ghostError(err.message, 400, "ValidationError")
    case "STAGING_BLOCKED":
    case "DOMAIN_NOT_APPROVED":
      return ghostError(err.message, 403, "NoPermissionError")
    case "RATE_LIMITED":
      return ghostError(err.message, 429, "TooManyRequestsError")
    case "PROVIDER_ERROR":
    default:
      return ghostError(err.message, 502, "BadGatewayError")
  }
}

const rowToSubscriptionView = (row: PhantomMemberSubscriptionRow): MemberSubscriptionView => ({
  id: row.id,
  paymentProvider: row.payment_provider,
  externalSubscriptionId: row.external_subscription_id,
  externalCustomerId: row.external_customer_id,
  externalPriceId: row.external_price_id,
  tierId: row.tier_id,
  status: row.status,
  cancelAtPeriodEnd: row.cancel_at_period_end === 1,
  currentPeriodStart: row.current_period_start,
  currentPeriodEnd: row.current_period_end,
  trialStartAt: row.trial_start_at,
  trialEndAt: row.trial_end_at,
  planAmount: row.plan_amount,
  planCurrency: row.plan_currency,
  planInterval: row.plan_interval,
  cardLast4: row.card_last4,
  updatedAt: row.updated_at
})

const formatGhostSubscription = (
  sub: MemberSubscriptionView,
  member: AudienceMemberRecord,
  tiersById: Map<string, PhantomProductRow>
) => {
  const tier = sub.tierId ? tiersById.get(sub.tierId) ?? null : null
  return {
    id: sub.externalSubscriptionId,
    internal_id: sub.id,
    payment_provider: sub.paymentProvider,
    status: sub.status,
    start_date: sub.currentPeriodStart ?? sub.updatedAt,
    current_period_end: sub.currentPeriodEnd,
    cancel_at_period_end: sub.cancelAtPeriodEnd,
    trial_start_at: sub.trialStartAt,
    trial_end_at: sub.trialEndAt,
    default_payment_card_last4: sub.cardLast4,
    customer: {
      id: sub.externalCustomerId,
      name: member.name,
      email: member.email
    },
    plan: {
      id: sub.externalPriceId ?? `${sub.tierId ?? "plan"}_${sub.planInterval}`,
      nickname: sub.planInterval === "year" ? "Yearly" : "Monthly",
      amount: sub.planAmount,
      interval: sub.planInterval,
      currency: sub.planCurrency
    },
    price: {
      id: sub.externalPriceId,
      price_id: sub.externalPriceId,
      nickname: sub.planInterval === "year" ? "Yearly" : "Monthly",
      amount: sub.planAmount,
      interval: sub.planInterval,
      type: "recurring",
      currency: sub.planCurrency
    },
    tier: tier
      ? {
          id: tier.id,
          name: tier.name,
          slug: tier.slug
        }
      : null
  }
}

const hydrateGhostMember = (member: AudienceMemberRecord) =>
  Effect.gen(function*() {
    const [dbSubRows, allTiers, allNewsletters] = yield* Effect.all([
      listMemberSubscriptions(member.id),
      listTiers(),
      listNewsletters()
    ])
    const tiersById = new Map(allTiers.map((t) => [t.id, t]))

    const mergedSubs = new Map<string, MemberSubscriptionView>()
    for (const row of dbSubRows) {
      mergedSubs.set(row.external_subscription_id, rowToSubscriptionView(row))
    }
    for (const sub of member.subscriptions ?? []) {
      if (!mergedSubs.has(sub.externalSubscriptionId)) {
        mergedSubs.set(sub.externalSubscriptionId, sub)
      }
    }
    const subViews = [...mergedSubs.values()]

    const memberTierSet = new Set(member.tierIds)
    const tiers = allTiers
      .filter((t) => memberTierSet.has(t.id))
      .map((t) => ({
        id: t.id,
        name: t.name,
        slug: t.slug,
        description: t.description,
        type: t.type,
        active: t.active === 1,
        visibility: t.visibility,
        monthly_price: t.monthly_price,
        yearly_price: t.yearly_price,
        currency: t.currency,
        trial_days: t.trial_days ?? 0
      }))

    const memberNlSet = new Set(member.newsletterIds)
    const newsletters = allNewsletters
      .filter((n) => memberNlSet.has(n.id))
      .map((n) => ({
        id: n.id,
        uuid: n.uuid,
        name: n.name,
        description: n.description,
        slug: n.slug,
        status: n.status
      }))

    const paid = member.status === "paid" || member.status === "comped"

    return {
      uuid: member.id,
      id: member.id,
      email: member.email,
      name: member.name,
      paid,
      status: member.status,
      tiers,
      newsletters,
      subscriptions: subViews.map((s) => formatGhostSubscription(s, member, tiersById)),
      enable_comment_notifications: true,
      created_at: member.createdAt,
      payment_provider: member.paymentProvider ?? subViews[0]?.paymentProvider ?? null,
      external_customer_id: member.externalCustomerId ?? subViews[0]?.externalCustomerId ?? null,
      stripe_customer_id:
        member.stripeCustomerId ??
        (member.paymentProvider === "stripe" ? (member.externalCustomerId ?? null) : null)
    }
  })

const getOptionalPaymentStatus = () =>
  Effect.gen(function*() {
    const maybePort = yield* Effect.serviceOption(PaymentPort)
    if (Option.isNone(maybePort)) {
      return { port: null, status: null as PaymentProviderStatus | null }
    }
    const statusRes = yield* Effect.result(maybePort.value.getStatus())
    const status: PaymentProviderStatus = Result.isSuccess(statusRes)
      ? statusRes.success
      : {
          provider: null,
          connected: false,
          livemode: false,
          clientPublicKey: null,
          defaultCurrency: null,
          checkoutReady: false,
          domainApprovalStatus: "not_submitted",
          checkoutMode: "redirect"
        }
    return { port: maybePort.value, status }
  })

const resolveOrSyncTierPriceId = (
  tier: PhantomProductRow,
  cadence: "month" | "year",
  provider: PaymentProvider,
  siteId: string
) =>
  Effect.gen(function*() {
    const existingCatalog = yield* getTierCatalog(tier.id, provider)
    const existingPrice =
      cadence === "year" ? existingCatalog?.external_price_yearly_id : existingCatalog?.external_price_monthly_id
    if (existingPrice) return existingPrice

    const paymentPort = yield* PaymentPort
    const synced = yield* paymentPort.syncTierCatalog({
      tierId: tier.id,
      siteId,
      name: tier.name,
      description: tier.description,
      currency: tier.currency ?? "usd",
      monthlyPriceCents: tier.monthly_price,
      yearlyPriceCents: tier.yearly_price,
      trialDays: tier.trial_days ?? 0,
      taxCategory: existingCatalog?.tax_category ?? null,
      existingExternalProductId: existingCatalog?.external_product_id ?? null,
      existingExternalPriceMonthlyId: existingCatalog?.external_price_monthly_id ?? null,
      existingExternalPriceYearlyId: existingCatalog?.external_price_yearly_id ?? null
    })

    yield* upsertTierCatalog({
      tier_id: tier.id,
      payment_provider: synced.provider,
      external_product_id: synced.externalProductId,
      external_price_monthly_id: synced.externalPriceMonthlyId,
      external_price_yearly_id: synced.externalPriceYearlyId,
      tax_category: existingCatalog?.tax_category ?? null
    })

    return cadence === "year" ? synced.externalPriceYearlyId : synced.externalPriceMonthlyId
  })

export const handleMembersApi = (
  req: Request,
  url: URL,
  siteUrl: string,
  opts?: MembersApiOptions
) =>
  Effect.gen(function*() {
    const rel = trimSlashes(url.pathname.slice("/members/api".length))
    const segments = rel ? rel.split("/") : []
    const resource = segments[0] ?? ""
    const baseUrl = normalizeSiteUrl(siteUrl)
    const siteId = opts?.siteId ?? "default"

    if (resource === "site" && req.method === "GET") {
      const [site, settingsMap, tiers, allBenefits, newsletters, payment] = yield* Effect.all([
        getSiteContext(baseUrl),
        getAllSettingsMap(),
        listTiers(),
        listTierBenefits(),
        listNewsletters(),
        getOptionalPaymentStatus()
      ])

      const benefitsByProduct = new Map<string, string[]>()
      for (const b of allBenefits) {
        const list = benefitsByProduct.get(b.product_id) ?? []
        list.push(b.name)
        benefitsByProduct.set(b.product_id, list)
      }

      const paymentStatus = payment.status
      const paidMembersEnabled = Boolean(paymentStatus?.connected && paymentStatus.checkoutReady)
      const signupAccess = settingsMap.members_signup_access ?? "all"

      return jsonResponse(
        {
          site: {
            title: site.title,
            description: site.description,
            url: site.url,
            accent_color: site.accent_color,
            logo: site.logo,
            icon: site.icon,
            members_signup_access: signupAccess,
            allow_self_signup: signupAccess === "all",
            paid_members_enabled: paidMembersEnabled,
            portal_plans: paidMembersEnabled ? ["free", "monthly", "yearly"] : ["free"],
            portal_button: true,
            portal_name: true,
            portal_signup_checkbox_required: settingsMap.portal_signup_checkbox_required === "true",
            portal_signup_terms_html: settingsMap.portal_signup_terms_html ?? null,
            comments_enabled: settingsMap.comments_enabled ?? "all",
            tiers: tiers
              .filter((t) => t.active === 1)
              .map((t) => ({
                id: t.id,
                name: t.name,
                slug: t.slug,
                description: t.description,
                type: t.type,
                active: t.active === 1,
                visibility: t.visibility,
                currency: t.currency,
                monthly_price: t.monthly_price,
                yearly_price: t.yearly_price,
                trial_days: t.trial_days ?? 0,
                welcome_page_url: t.welcome_page_url,
                benefits: benefitsByProduct.get(t.id) ?? []
              })),
            newsletters,
            payment_provider: paymentStatus?.provider ?? null,
            paddle_client_token:
              paymentStatus?.provider === "paddle" ? paymentStatus.clientPublicKey : null,
            paddle_environment:
              paymentStatus?.provider === "paddle"
                ? (paymentStatus.livemode ? "production" : "sandbox")
                : null,
            checkout_mode: paymentStatus?.checkoutMode ?? "redirect"
          }
        },
        200,
        { "cache-control": "public, max-age=30" }
      )
    }

    if (resource === "integrity-token" && req.method === "GET") {
      const secret = yield* resolveIntegritySecret(opts)
      const token = yield* Effect.promise(() => mintIntegrityToken(siteId, secret))
      return new Response(token, {
        status: 200,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "cache-control": "no-store"
        }
      })
    }

    if (resource === "send-magic-link" && req.method === "POST") {
      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : ""
      if (!email || !email.includes("@")) {
        return ghostError("Valid email address is required", 400, "ValidationError")
      }

      if (body?.integrityToken !== undefined && body.integrityToken !== null) {
        if (typeof body.integrityToken !== "string") {
          return ghostError("Invalid integrity token", 401, "UnauthorizedError")
        }
        const secret = yield* resolveIntegritySecret(opts)
        const ok = yield* Effect.promise(() => verifyIntegrityToken(body.integrityToken as string, siteId, secret))
        if (!ok) {
          return ghostError("Invalid or expired integrity token", 401, "UnauthorizedError")
        }
      }

      const name = typeof body?.name === "string" ? body.name.trim() || null : null
      const newsletters = Array.isArray(body?.newsletters)
        ? body.newsletters
            .map((n) => (typeof n === "string" ? n : typeof (n as { id?: unknown })?.id === "string" ? (n as { id: string }).id : null))
            .filter((x): x is string => Boolean(x))
        : undefined
      const labels = Array.isArray(body?.labels)
        ? body.labels.filter((l): l is string => typeof l === "string" && l.trim().length > 0)
        : undefined

      const token = randomHex(24)
      const otc = generateSixDigitOtc()
      const otcRef = randomHex(16)
      const otcHash = yield* Effect.promise(() => sha256Hex(otc))

      const kv = yield* KvStore
      const mail = yield* MailPort
      const site = yield* getSiteContext(baseUrl)

      yield* kv.set(
        `magic_link:${token}`,
        JSON.stringify({ email, name, newsletters, labels }),
        MAGIC_LINK_TTL_SECONDS
      )
      yield* kv.set(
        `member_otc:${otcRef}`,
        JSON.stringify({ email, name, newsletters, labels, codeHash: otcHash, attempts: 0 }),
        MAGIC_LINK_TTL_SECONDS
      )

      const magicUrl = `${baseUrl}/members/api/session/?token=${encodeURIComponent(token)}`
      const sent = yield* mail.sendTransactional({
        to: email,
        fromName: site.title,
        subject: `Sign in to ${site.title}`,
        html: `<p>Click to sign in to <strong>${escapeHtml(site.title)}</strong>:</p><p><a href="${escapeHtml(magicUrl)}">${escapeHtml(magicUrl)}</a></p><p>Or enter your 6-digit verification code: <strong>${otc}</strong></p>`,
        text: `Sign in to ${site.title}: ${magicUrl}\nVerification code: ${otc}`,
        tags: ["members-magic-link"]
      })
      return jsonResponse({ ok: true, otc_ref: otcRef, otcRef, messageId: sent.messageId }, 201)
    }

    if (resource === "verify-otc" && req.method === "POST") {
      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      const otc = typeof body?.otc === "string" ? body.otc.trim() : ""
      const otcRef =
        typeof body?.otcRef === "string"
          ? body.otcRef.trim()
          : typeof body?.otc_ref === "string"
            ? body.otc_ref.trim()
            : ""
      if (!otc || !otcRef) {
        return ghostError("otc and otcRef are required", 400, "ValidationError")
      }

      const kv = yield* KvStore
      const key = `member_otc:${otcRef}`
      const raw = yield* kv.get(key)
      if (!raw) {
        return ghostError("Invalid or expired verification code", 401, "UnauthorizedError")
      }

      const stored = JSON.parse(raw) as {
        readonly email: string
        readonly name?: string | null
        readonly newsletters?: ReadonlyArray<string>
        readonly labels?: ReadonlyArray<string>
        readonly codeHash: string
        readonly attempts: number
      }

      if (stored.attempts >= MAX_OTC_ATTEMPTS) {
        yield* kv.delete(key)
        return ghostError("Too many verification attempts", 429, "TooManyRequestsError")
      }

      const candidateHash = yield* Effect.promise(() => sha256Hex(otc))
      const matched = constantTimeEqual(encoder.encode(candidateHash), encoder.encode(stored.codeHash))
      if (!matched) {
        const nextAttempts = stored.attempts + 1
        if (nextAttempts >= MAX_OTC_ATTEMPTS) {
          yield* kv.delete(key)
          return ghostError("Too many verification attempts", 429, "TooManyRequestsError")
        }
        yield* kv.set(key, JSON.stringify({ ...stored, attempts: nextAttempts }), MAGIC_LINK_TTL_SECONDS)
        return ghostError("Invalid verification code", 401, "UnauthorizedError")
      }

      yield* kv.delete(key)
      const audience = yield* AudiencePort
      const existing = yield* audience.findByEmail(stored.email)
      const member = yield* audience.upsert({
        ...(existing ?? {}),
        email: stored.email,
        name: stored.name !== undefined && stored.name !== null ? stored.name : (existing?.name ?? null),
        status: existing?.status ?? "free",
        ...(stored.newsletters ? { newsletterIds: stored.newsletters } : {}),
        ...(stored.labels ? { labels: stored.labels } : {})
      })

      const sessionToken = randomHex(24)
      yield* kv.set(`member_session:${sessionToken}`, member.id, MEMBER_SESSION_TTL_SECONDS)
      const hydrated = yield* hydrateGhostMember(member)

      return jsonResponse(
        { member: hydrated },
        200,
        {
          "set-cookie": buildSessionCookieHeader(sessionToken, url.protocol === "https:"),
          "cache-control": "no-store"
        }
      )
    }

    if (resource === "session") {
      if (req.method === "GET") {
        const token = url.searchParams.get("token")
        if (token) {
          const kv = yield* KvStore
          const raw = yield* kv.get(`magic_link:${token}`)
          if (!raw) return ghostError("Invalid or expired magic link token", 401, "UnauthorizedError")
          yield* kv.delete(`magic_link:${token}`)
          const parsed = JSON.parse(raw) as {
            readonly email: string
            readonly name?: string | null
            readonly newsletters?: ReadonlyArray<string>
            readonly labels?: ReadonlyArray<string>
          }
          const audience = yield* AudiencePort
          const existing = yield* audience.findByEmail(parsed.email)
          const member = yield* audience.upsert({
            ...(existing ?? {}),
            email: parsed.email,
            name: parsed.name !== undefined && parsed.name !== null ? parsed.name : (existing?.name ?? null),
            status: existing?.status ?? "free",
            ...(parsed.newsletters ? { newsletterIds: parsed.newsletters } : {}),
            ...(parsed.labels ? { labels: parsed.labels } : {})
          })
          const sessionToken = randomHex(24)
          yield* kv.set(`member_session:${sessionToken}`, member.id, MEMBER_SESSION_TTL_SECONDS)
          const hydrated = yield* hydrateGhostMember(member)
          return jsonResponse(
            { member: hydrated },
            200,
            {
              "set-cookie": buildSessionCookieHeader(sessionToken, url.protocol === "https:"),
              "cache-control": "no-store"
            }
          )
        }
        const member = yield* resolveMemberFromRequest(req)
        if (!member) return new Response(null, { status: 204 })
        const secret = yield* resolveIntegritySecret(opts)
        const now = Math.floor(Date.now() / 1000)
        const header = base64UrlEncodeJson({ alg: "HS256", typ: "JWT" })
        const payload = base64UrlEncodeJson({
          sub: member.email,
          member_id: member.id,
          iat: now,
          exp: now + 600
        })
        const signingInput = `${header}.${payload}`
        const sig = yield* Effect.promise(() => hmacSha256(encoder.encode(secret), signingInput))
        const jwt = `${signingInput}.${toHex(sig)}`
        return new Response(jwt, {
          status: 200,
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "no-store"
          }
        })
      }
      if (req.method === "DELETE") {
        const token = getSessionTokenFromCookies(req)
        if (token) {
          const kv = yield* KvStore
          yield* kv.delete(`member_session:${token}`)
        }
        const headers = new Headers()
        headers.append("set-cookie", `${MEMBER_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
        headers.append("set-cookie", `${LEGACY_MEMBER_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`)
        return new Response(null, { status: 204, headers })
      }
    }

    if (resource === "member") {
      const member = yield* resolveMemberFromRequest(req)
      if (!member) return new Response(null, { status: 204 })
      if (req.method === "GET") {
        const hydrated = yield* hydrateGhostMember(member)
        return jsonResponse(hydrated, 200, { "cache-control": "no-store" })
      }
      if (req.method === "PUT") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const audience = yield* AudiencePort
        const newsletterIds = Array.isArray(body?.newsletters)
          ? body.newsletters
              .map((n) => (typeof n === "string" ? n : typeof (n as { id?: unknown })?.id === "string" ? (n as { id: string }).id : null))
              .filter((x): x is string => Boolean(x))
          : member.newsletterIds
        const updated = yield* audience.upsert({
          ...member,
          email: member.email,
          name: typeof body?.name === "string" ? body.name : member.name,
          newsletterIds
        })
        const hydrated = yield* hydrateGhostMember(updated)
        return jsonResponse(hydrated, 200, { "cache-control": "no-store" })
      }
    }

    if (
      (resource === "create-checkout-session" || resource === "create-stripe-checkout-session") &&
      req.method === "POST"
    ) {
      const payment = yield* getOptionalPaymentStatus()
      if (!payment.port || !payment.status?.connected || !payment.status.provider) {
        return ghostError("Paid memberships are not configured for this site", 503, "ServiceUnavailableError")
      }
      if (!payment.status.checkoutReady) {
        return ghostError("Payment provider is not ready to accept checkouts yet", 403, "NoPermissionError")
      }

      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      if (!body) return ghostError("Invalid JSON body", 400, "ValidationError")

      const successUrl = validateSameOriginUrl(body.successUrl, baseUrl, "/?checkout=success")
      const cancelUrl = validateSameOriginUrl(body.cancelUrl, baseUrl, "/?checkout=cancel")
      if (!successUrl || !cancelUrl) {
        return ghostError("successUrl and cancelUrl must be same-origin URLs", 400, "ValidationError")
      }

      const offerIdRaw = typeof body.offerId === "string" ? body.offerId.trim() : null
      const offer = offerIdRaw ? yield* getOfferById(offerIdRaw) : null
      if (offerIdRaw && (!offer || offer.status !== "active")) {
        return ghostError("Offer not found or inactive", 404, "NotFoundError")
      }

      const tierIdRaw =
        typeof body.tierId === "string" && body.tierId.trim()
          ? body.tierId.trim()
          : (offer?.tier_id ?? "")
      if (!tierIdRaw) {
        return ghostError("tierId is required", 400, "ValidationError")
      }

      const tier = yield* getTierById(tierIdRaw)
      if (!tier || tier.active !== 1 || tier.type !== "paid") {
        return ghostError("Paid tier not found", 404, "NotFoundError")
      }

      const cadence = normalizeCadence(body.cadence ?? offer?.cadence ?? "month")
      if (!cadence) {
        return ghostError("cadence must be 'month' or 'year'", 400, "ValidationError")
      }

      const priceRes = yield* Effect.result(
        resolveOrSyncTierPriceId(tier, cadence, payment.status.provider, siteId).pipe(
          Effect.provideService(PaymentPort, payment.port)
        )
      )
      if (Result.isFailure(priceRes)) {
        if (priceRes.failure instanceof PaymentError) {
          return mapPaymentErrorToResponse(priceRes.failure)
        }
        return yield* Effect.fail(priceRes.failure)
      }
      const externalPriceId = priceRes.success
      if (!externalPriceId) {
        return ghostError(`Tier '${tier.name}' does not have a ${cadence}ly price configured`, 400, "ValidationError")
      }

      const member = yield* resolveMemberFromRequest(req)
      const memberSubs = member ? yield* listMemberSubscriptions(member.id) : []
      const existingSubCustomer = memberSubs.find(
        (s) => s.payment_provider === payment.status!.provider
      )?.external_customer_id
      const memberProviderCustomerId =
        member && member.paymentProvider === payment.status.provider
          ? (member.externalCustomerId ?? null)
          : null
      const memberStripeCustomerId =
        member && payment.status.provider === "stripe"
          ? (member.stripeCustomerId ?? null)
          : null
      const externalCustomerId =
        existingSubCustomer ?? memberProviderCustomerId ?? memberStripeCustomerId

      const customerEmail =
        member?.email ??
        (typeof body.customerEmail === "string" && body.customerEmail.includes("@")
          ? body.customerEmail.trim().toLowerCase()
          : null)
      const customerName =
        member?.name ?? (typeof body.customerName === "string" ? body.customerName.trim() : null)

      const trialDays =
        offer?.discount_type === "trial"
          ? offer.discount_amount
          : (tier.trial_days ?? 0) > 0
            ? (tier.trial_days ?? 0)
            : null

      const bucket = Math.floor(Date.now() / 30_000)
      const idempotencyKey = `chk:${siteId}:${member?.id ?? customerEmail ?? "anon"}:${externalPriceId}:${offer?.id ?? "none"}:${bucket}`

      const checkoutRes = yield* Effect.result(
        payment.port.createCheckoutSession({
          siteId,
          siteUrl: baseUrl,
          memberId: member?.id ?? null,
          externalCustomerId,
          customerEmail,
          customerName,
          externalPriceId,
          tierId: tier.id,
          trialDays,
          externalDiscountId:
            offer && offer.discount_type !== "trial" ? (offer.external_discount_id ?? null) : null,
          offerId: offer?.id ?? null,
          successUrl,
          cancelUrl,
          idempotencyKey
        })
      )
      if (Result.isFailure(checkoutRes)) {
        return mapPaymentErrorToResponse(checkoutRes.failure)
      }
      const session = checkoutRes.success
      const publicKey = session.clientPublicKey ?? payment.status.clientPublicKey ?? null
      return jsonResponse({
        url: session.url,
        sessionId: session.sessionId,
        publicKey,
        provider: session.provider,
        transactionId: session.overlayTransactionId ?? null,
        clientToken: session.provider === "paddle" ? publicKey : null
      })
    }

    if (
      (resource === "create-update-session" || resource === "create-stripe-update-session") &&
      req.method === "POST"
    ) {
      const member = yield* resolveMemberFromRequest(req)
      if (!member) {
        return ghostError("Member authentication is required", 401, "UnauthorizedError")
      }

      const payment = yield* getOptionalPaymentStatus()
      if (!payment.port || !payment.status?.connected || !payment.status.provider) {
        return ghostError("Payment provider is not configured for this site", 503, "ServiceUnavailableError")
      }

      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      if (!body) return ghostError("Invalid JSON body", 400, "ValidationError")

      const returnUrl = validateSameOriginUrl(body.returnUrl ?? body.successUrl, baseUrl, "/")
      if (!returnUrl) {
        return ghostError("returnUrl must be a same-origin URL", 400, "ValidationError")
      }

      const requestedSubId =
        typeof body.subscription_id === "string"
          ? body.subscription_id.trim()
          : typeof body.subscriptionId === "string"
            ? body.subscriptionId.trim()
            : null

      const memberSubs = yield* listMemberSubscriptions(member.id)
      const ownedSubs: MemberSubscriptionView[] = [
        ...memberSubs.map(rowToSubscriptionView),
        ...(member.subscriptions ?? []).filter(
          (s) => !memberSubs.some((r) => r.external_subscription_id === s.externalSubscriptionId)
        )
      ]

      let externalCustomerId: string | null = null
      let externalSubscriptionIds: string[] = []

      if (requestedSubId) {
        const matchedOwned = ownedSubs.find(
          (s) => s.id === requestedSubId || s.externalSubscriptionId === requestedSubId
        )
        if (!matchedOwned) {
          // Strict ownership check: reject accessing subscriptions not owned by this member.
          return ghostError("You do not have permission to manage this subscription", 403, "NoPermissionError")
        }
        externalCustomerId = matchedOwned.externalCustomerId
        externalSubscriptionIds = [matchedOwned.externalSubscriptionId]
      } else {
        const providerSubs = ownedSubs.filter((s) => s.paymentProvider === payment.status!.provider)
        const memberProviderCustomerId =
          member.paymentProvider === payment.status.provider ? (member.externalCustomerId ?? null) : null
        const memberStripeCustomerId =
          payment.status.provider === "stripe" ? (member.stripeCustomerId ?? null) : null
        externalCustomerId =
          providerSubs[0]?.externalCustomerId ?? memberProviderCustomerId ?? memberStripeCustomerId
        externalSubscriptionIds = providerSubs.map((s) => s.externalSubscriptionId)
      }

      if (!externalCustomerId) {
        return ghostError("No billing customer found for this member", 404, "NotFoundError")
      }

      const flow = body.flow === "manage" ? "manage" : "payment_method_update"
      const portalRes = yield* Effect.result(
        payment.port.createBillingPortalSession({
          externalCustomerId,
          externalSubscriptionIds: externalSubscriptionIds.length > 0 ? externalSubscriptionIds : undefined,
          returnUrl,
          flow,
          idempotencyKey: `portal:${siteId}:${member.id}:${requestedSubId ?? "all"}:${Date.now()}`
        })
      )
      if (Result.isFailure(portalRes)) {
        return mapPaymentErrorToResponse(portalRes.failure)
      }
      return jsonResponse({
        url: portalRes.success.url,
        provider: portalRes.success.provider,
        via: portalRes.success.via
      })
    }

    if (resource === "subscriptions" && segments[1] && req.method === "PUT") {
      const member = yield* resolveMemberFromRequest(req)
      if (!member) {
        return ghostError("Member authentication is required", 401, "UnauthorizedError")
      }

      const payment = yield* getOptionalPaymentStatus()
      if (!payment.port || !payment.status?.connected || !payment.status.provider) {
        return ghostError("Payment provider is not configured for this site", 503, "ServiceUnavailableError")
      }

      const subId = segments[1]
      const existingRow = yield* getMemberSubscriptionByIdOrExternal(subId)
      if (!existingRow) {
        return ghostError("Subscription not found", 404, "NotFoundError")
      }
      if (existingRow.member_id !== member.id) {
        return ghostError("You do not have permission to modify this subscription", 403, "NoPermissionError")
      }

      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      if (!body) return ghostError("Invalid JSON body", 400, "ValidationError")

      const cancelAtPeriodEnd =
        typeof body.cancel_at_period_end === "boolean"
          ? body.cancel_at_period_end
          : typeof body.cancelAtPeriodEnd === "boolean"
            ? body.cancelAtPeriodEnd
            : undefined
      const cancellationReason =
        typeof body.cancellation_reason === "string"
          ? body.cancellation_reason
          : typeof body.cancellationReason === "string"
            ? body.cancellationReason
            : undefined

      const targetTierId =
        typeof body.tierId === "string"
          ? body.tierId.trim()
          : typeof body.tier_id === "string"
            ? body.tier_id.trim()
            : null
      const targetCadence = body.cadence !== undefined ? normalizeCadence(body.cadence) : null

      let newExternalPriceId: string | undefined
      let nextTier: PhantomProductRow | null = null
      let nextInterval: "month" | "year" = existingRow.plan_interval
      let nextAmount = existingRow.plan_amount
      let nextCurrency = existingRow.plan_currency

      if (targetTierId || targetCadence) {
        const effectiveTierId = targetTierId ?? existingRow.tier_id
        if (!effectiveTierId) {
          return ghostError("tierId is required to switch plans", 400, "ValidationError")
        }
        nextTier = yield* getTierById(effectiveTierId)
        if (!nextTier || nextTier.type !== "paid") {
          return ghostError("Target paid tier not found", 404, "NotFoundError")
        }
        nextInterval = targetCadence ?? existingRow.plan_interval
        const resolvedPrice = yield* Effect.result(
          resolveOrSyncTierPriceId(nextTier, nextInterval, payment.status.provider, siteId).pipe(
            Effect.provideService(PaymentPort, payment.port)
          )
        )
        if (Result.isFailure(resolvedPrice)) {
          if (resolvedPrice.failure instanceof PaymentError) {
            return mapPaymentErrorToResponse(resolvedPrice.failure)
          }
          return yield* Effect.fail(resolvedPrice.failure)
        }
        if (!resolvedPrice.success) {
          return ghostError(`Target tier has no ${nextInterval}ly price configured`, 400, "ValidationError")
        }
        newExternalPriceId = resolvedPrice.success
        nextAmount = (nextInterval === "year" ? nextTier.yearly_price : nextTier.monthly_price) ?? existingRow.plan_amount
        nextCurrency = (nextTier.currency ?? existingRow.plan_currency).toLowerCase()
      }

      if (cancelAtPeriodEnd === undefined && !newExternalPriceId) {
        return ghostError("Specify cancel_at_period_end or tierId/cadence to update subscription", 400, "ValidationError")
      }

      const prorationMode =
        body.prorationMode === "prorate_immediately" ||
        body.prorationMode === "prorate_next_period" ||
        body.prorationMode === "none"
          ? body.prorationMode
          : undefined

      const updateRes = yield* Effect.result(
        payment.port.updateSubscription({
          externalSubscriptionId: existingRow.external_subscription_id,
          cancelAtPeriodEnd,
          cancellationReason,
          newExternalPriceId,
          prorationMode,
          idempotencyKey: `sub:${siteId}:${existingRow.external_subscription_id}:${Date.now()}`
        })
      )
      if (Result.isFailure(updateRes)) {
        return mapPaymentErrorToResponse(updateRes.failure)
      }
      const updatedRemote = updateRes.success

      const savedRow = yield* upsertMemberSubscription({
        id: existingRow.id,
        member_id: existingRow.member_id,
        payment_provider: existingRow.payment_provider,
        external_subscription_id: existingRow.external_subscription_id,
        external_customer_id: existingRow.external_customer_id,
        external_price_id: newExternalPriceId ?? existingRow.external_price_id,
        tier_id: nextTier?.id ?? existingRow.tier_id,
        status: updatedRemote.status,
        cancel_at_period_end: updatedRemote.cancelAtPeriodEnd,
        current_period_start: existingRow.current_period_start,
        current_period_end: updatedRemote.currentPeriodEnd ?? existingRow.current_period_end,
        trial_start_at: existingRow.trial_start_at,
        trial_end_at: existingRow.trial_end_at,
        plan_amount: nextAmount,
        plan_currency: nextCurrency,
        plan_interval: nextInterval,
        card_last4: existingRow.card_last4
      })

      const allTiers = yield* listTiers()
      const tiersById = new Map(allTiers.map((t) => [t.id, t]))
      return jsonResponse(formatGhostSubscription(rowToSubscriptionView(savedRow), member, tiersById))
    }

    if (resource === "offers" && segments[1] && req.method === "GET") {
      const offer = yield* getOfferById(segments[1])
      if (!offer || offer.status !== "active") {
        return ghostError("Offer not found", 404, "NotFoundError")
      }
      const tier = yield* getTierById(offer.tier_id)
      return jsonResponse({
        id: offer.id,
        name: offer.name,
        code: offer.code,
        display_title: offer.display_title ?? offer.name,
        display_description: offer.display_description,
        type: offer.discount_type,
        amount: offer.discount_amount,
        duration: offer.duration,
        duration_in_months: offer.duration_in_months,
        currency: offer.currency,
        cadence: offer.cadence,
        status: offer.status,
        tier: tier
          ? {
              id: tier.id,
              name: tier.name,
              slug: tier.slug
            }
          : { id: offer.tier_id, name: "", slug: "" }
      })
    }

    if (resource === "feedback" && req.method === "POST") {
      const member = yield* resolveMemberFromRequest(req)
      if (!member) {
        return ghostError("Member authentication is required to submit feedback", 401, "UnauthorizedError")
      }
      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      const payload = Array.isArray(body?.feedback)
        ? (body.feedback[0] as Record<string, unknown> | undefined)
        : (body ?? undefined)
      const postId = typeof payload?.post_id === "string" ? payload.post_id.trim() : ""
      const score = payload?.score
      if (!postId || (score !== 0 && score !== 1)) {
        return ghostError("post_id and score (0 or 1) are required", 400, "ValidationError")
      }
      const saved = yield* recordMemberFeedback({
        member_id: member.id,
        post_id: postId,
        score
      })
      return jsonResponse({ feedback: [saved] }, 201)
    }

    if (resource === "comments") {
      const comments = yield* CommentPort
      if (req.method === "GET") {
        const postId = url.searchParams.get("post_id") ?? segments[1]
        if (!postId) {
          return ghostError("post_id is required", 400, "ValidationError")
        }
        const list = yield* comments.listForPost(postId, { includePending: false })
        return jsonResponse({ comments: list })
      }
      if (req.method === "POST") {
        const member = yield* resolveMemberFromRequest(req)
        if (!member) {
          return ghostError("Member authentication is required to post comments", 401, "UnauthorizedError")
        }
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const payload = Array.isArray(body?.comments)
          ? (body.comments[0] as Record<string, unknown>)
          : (body ?? {})
        const postId = typeof payload.post_id === "string" ? payload.post_id : ""
        const rawHtml = typeof payload.html === "string" ? payload.html : ""
        const safeHtml = sanitizeInlineHtml(rawHtml).trim()
        if (!postId || !safeHtml) {
          return ghostError("post_id and valid html are required", 400, "ValidationError")
        }
        const created = yield* comments.create({
          postId,
          parentId: typeof payload.parent_id === "string" ? payload.parent_id : null,
          authorName: member.name || "Member",
          authorEmail: member.email,
          authorUrl: null,
          memberOrUserId: member.id,
          contentHtml: safeHtml,
          contentRaw: safeHtml.replace(/<[^>]+>/g, ""),
          status: "approved"
        })
        return jsonResponse({ comments: [created] }, 201)
      }
      if (req.method === "DELETE" && segments[1]) {
        const member = yield* resolveMemberFromRequest(req)
        if (!member) {
          return ghostError("Member authentication is required to delete comments", 401, "UnauthorizedError")
        }
        yield* comments.delete(segments[1])
        return new Response(null, { status: 204 })
      }
    }

    return ghostError("Members API route not found", 404, "NotFoundError")
  })

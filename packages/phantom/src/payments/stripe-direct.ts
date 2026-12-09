import { Effect, Layer } from "effect"
import { constantTimeEqual, hmacSha256, toHex } from "../crypto.ts"
import {
  type CreateBillingPortalSessionInput,
  type CreateBillingPortalSessionResult,
  type CreateCheckoutSessionInput,
  type CreateCheckoutSessionResult,
  type CreateOfferDiscountInput,
  type CreateOfferDiscountResult,
  PaymentError,
  PaymentPort,
  type PaymentPortShape,
  type PaymentProviderStatus,
  type SubscriptionStatus,
  type SyncTierCatalogInput,
  type SyncTierCatalogResult,
  type UpdateSubscriptionInput,
  type UpdateSubscriptionResult
} from "../ports/index.ts"

export const STRIPE_API_VERSION = "2026-11-18.endive"
export const STRIPE_API_BASE_URL = "https://api.stripe.com"
/**
 * Official Stripe Tax Code for paid digital newsletters & paywalled articles:
 * "Digital other news or documents - viewable only - subscription - with conditional rights".
 * Required by Stripe Managed Payments (MoR) and ensures accurate Stripe Tax classification.
 */
export const DEFAULT_STRIPE_NEWSLETTER_TAX_CODE = "txcd_10503005"

const encoder = new TextEncoder()

export interface DirectStripePaymentAdapterConfig {
  readonly secretKey: string
  readonly publishableKey?: string | null
  /** Optional Stripe Connect account ID (`acct_...`). When set, sends `Stripe-Account` header for Direct Charges. */
  readonly connectedAccountId?: string | null
  readonly livemode?: boolean
  readonly defaultCurrency?: string | null
  readonly chargesEnabled?: boolean
  /** Explicit per-site Stripe Tax opt-in (default: false to avoid 400 errors on accounts without origin address). */
  readonly automaticTaxEnabled?: boolean
  readonly apiBaseUrl?: string
  readonly fetchImpl?: typeof fetch
}

interface StripeErrorBody {
  readonly error?: {
    readonly code?: string
    readonly message?: string
    readonly type?: string
    readonly param?: string
  }
}

interface StripeSubscriptionItem {
  readonly id?: string
  readonly current_period_start?: number
  readonly current_period_end?: number
  readonly price?: { readonly id?: string }
}

export interface StripeSubscriptionLike {
  readonly id?: string
  readonly status?: string
  readonly cancel_at_period_end?: boolean
  readonly current_period_start?: number | null
  readonly current_period_end?: number | null
  readonly items?: {
    readonly data?: ReadonlyArray<StripeSubscriptionItem>
  }
}

const unixSecondsToIso = (val: unknown): string | null => {
  if (typeof val !== "number" || !Number.isFinite(val) || val <= 0) return null
  return new Date(val * 1000).toISOString()
}

/**
 * Extracts subscription period timestamps following Stripe `2025-03-31.basil` / `2026-11-18.endive`:
 * prefers `items.data[0].current_period_start/end` with fallback to legacy top-level fields.
 */
export const extractStripeSubscriptionPeriod = (
  sub: StripeSubscriptionLike
): { readonly currentPeriodStart: string | null; readonly currentPeriodEnd: string | null } => {
  const firstItem = sub.items?.data?.[0]
  const startRaw = firstItem?.current_period_start ?? sub.current_period_start ?? null
  const endRaw = firstItem?.current_period_end ?? sub.current_period_end ?? null
  return {
    currentPeriodStart: unixSecondsToIso(startRaw),
    currentPeriodEnd: unixSecondsToIso(endRaw)
  }
}

const normalizeStripeSubscriptionStatus = (raw: unknown): SubscriptionStatus => {
  switch (raw) {
    case "active":
    case "trialing":
    case "past_due":
    case "paused":
    case "canceled":
    case "unpaid":
    case "incomplete":
      return raw
    default:
      return "incomplete"
  }
}

const sanitizeIdempotencyKey = (key: string): string => key.slice(0, 255)

const mapStripeHttpError = (status: number, body: StripeErrorBody | null, fallbackMessage: string): PaymentError => {
  const message = body?.error?.message || fallbackMessage
  const providerCode = body?.error?.code || body?.error?.type
  if (status === 401 || status === 403) {
    return new PaymentError({ kind: "UNAUTHORIZED", provider: "stripe", message, providerCode })
  }
  if (status === 429) {
    return new PaymentError({ kind: "RATE_LIMITED", provider: "stripe", message, providerCode })
  }
  if (status === 400 || status === 422) {
    return new PaymentError({ kind: "VALIDATION_ERROR", provider: "stripe", message, providerCode })
  }
  return new PaymentError({ kind: "PROVIDER_ERROR", provider: "stripe", message, providerCode })
}

const isBillingPortalUnconfiguredError = (status: number, body: StripeErrorBody | null): boolean => {
  if (status !== 400 && status !== 404) return false
  const code = (body?.error?.code ?? "").toLowerCase()
  const msg = (body?.error?.message ?? "").toLowerCase()
  if (code.includes("billing_portal") || code === "resource_missing") return true
  return (
    msg.includes("no configuration provided") ||
    msg.includes("default configuration has not been created") ||
    msg.includes("billing portal") ||
    msg.includes("customer portal")
  )
}

/**
 * Pure WebCrypto Stripe webhook signature verifier (`Stripe-Signature`).
 * Supports multiple `v1=` signatures in a single header for zero-downtime secret rotation.
 */
export const verifyStripeWebhookSignature = async (
  rawBody: string,
  sigHeader: string | null,
  webhookSecret: string,
  opts?: { readonly maxDriftSeconds?: number; readonly nowSeconds?: number }
): Promise<boolean> => {
  if (!sigHeader || !webhookSecret) return false

  let timestamp: string | null = null
  const v1Signatures: string[] = []
  for (const part of sigHeader.split(",")) {
    const eq = part.indexOf("=")
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    if (k === "t" && timestamp === null) timestamp = v
    else if (k === "v1" && v.length > 0) v1Signatures.push(v.toLowerCase())
  }
  if (!timestamp || v1Signatures.length === 0) return false

  const parsedTs = Number.parseInt(timestamp, 10)
  const nowSec = opts?.nowSeconds ?? Math.floor(Date.now() / 1000)
  const maxDrift = opts?.maxDriftSeconds ?? 300
  if (!Number.isFinite(parsedTs) || Math.abs(nowSec - parsedTs) > maxDrift) {
    return false
  }

  const macBytes = await hmacSha256(encoder.encode(webhookSecret), `${timestamp}.${rawBody}`)
  const expectedHex = toHex(macBytes)
  const expectedBytes = encoder.encode(expectedHex)

  for (const candidate of v1Signatures) {
    if (constantTimeEqual(expectedBytes, encoder.encode(candidate))) {
      return true
    }
  }
  return false
}

export class DirectStripePaymentAdapter implements PaymentPortShape {
  private readonly config: DirectStripePaymentAdapterConfig
  private readonly baseUrl: string
  private readonly fetchFn: typeof fetch

  constructor(config: DirectStripePaymentAdapterConfig) {
    this.config = config
    this.baseUrl = (config.apiBaseUrl ?? STRIPE_API_BASE_URL).replace(/\/+$/, "")
    this.fetchFn = config.fetchImpl ?? globalThis.fetch
  }

  private buildHeaders(idempotencyKey?: string, isFormPost = false): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.secretKey}`,
      "Stripe-Version": STRIPE_API_VERSION
    }
    if (this.config.connectedAccountId) {
      headers["Stripe-Account"] = this.config.connectedAccountId
    }
    if (isFormPost) {
      headers["Content-Type"] = "application/x-www-form-urlencoded"
    }
    if (idempotencyKey) {
      headers["Idempotency-Key"] = sanitizeIdempotencyKey(idempotencyKey)
    }
    return headers
  }

  private request<T>(opts: {
    readonly method: "GET" | "POST"
    readonly path: string
    readonly params?: URLSearchParams
    readonly idempotencyKey?: string
  }): Effect.Effect<T, PaymentError> {
    return Effect.tryPromise({
      try: async () => {
        const url = `${this.baseUrl}${opts.path}`
        const isPost = opts.method === "POST"
        const res = await this.fetchFn(url, {
          method: opts.method,
          headers: this.buildHeaders(isPost ? opts.idempotencyKey : undefined, isPost),
          body: isPost && opts.params ? opts.params.toString() : undefined
        })
        const text = await res.text()
        let parsed: unknown = null
        if (text) {
          try {
            parsed = JSON.parse(text)
          } catch {
            parsed = null
          }
        }
        if (!res.ok) {
          throw mapStripeHttpError(res.status, parsed as StripeErrorBody | null, `Stripe API HTTP ${res.status}`)
        }
        return parsed as T
      },
      catch: (err) => {
        if (err instanceof PaymentError) return err
        return new PaymentError({
          kind: "PROVIDER_ERROR",
          provider: "stripe",
          message: err instanceof Error ? err.message : "Stripe request failed"
        })
      }
    })
  }

  private requestRaw(opts: {
    readonly method: "GET" | "POST"
    readonly path: string
    readonly params?: URLSearchParams
    readonly idempotencyKey?: string
  }): Effect.Effect<{ readonly status: number; readonly ok: boolean; readonly body: unknown }, PaymentError> {
    return Effect.tryPromise({
      try: async () => {
        const url = `${this.baseUrl}${opts.path}`
        const isPost = opts.method === "POST"
        const res = await this.fetchFn(url, {
          method: opts.method,
          headers: this.buildHeaders(isPost ? opts.idempotencyKey : undefined, isPost),
          body: isPost && opts.params ? opts.params.toString() : undefined
        })
        const text = await res.text()
        let parsed: unknown = null
        if (text) {
          try {
            parsed = JSON.parse(text)
          } catch {
            parsed = null
          }
        }
        return { status: res.status, ok: res.ok, body: parsed }
      },
      catch: (err) =>
        new PaymentError({
          kind: "PROVIDER_ERROR",
          provider: "stripe",
          message: err instanceof Error ? err.message : "Stripe request failed"
        })
    })
  }

  getStatus(): Effect.Effect<PaymentProviderStatus, PaymentError> {
    const livemode =
      this.config.livemode !== undefined
        ? this.config.livemode
        : this.config.secretKey.includes("_live_")
    return Effect.succeed({
      provider: "stripe",
      connected: Boolean(this.config.secretKey),
      livemode,
      clientPublicKey: this.config.publishableKey ?? null,
      defaultCurrency: this.config.defaultCurrency ?? null,
      checkoutReady: this.config.chargesEnabled ?? true,
      checkoutMode: "redirect"
    })
  }

  syncTierCatalog(input: SyncTierCatalogInput): Effect.Effect<SyncTierCatalogResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const siteScope = input.siteId ?? "default"
      const currency = input.currency.toLowerCase()

      const prodParams = new URLSearchParams()
      prodParams.set("name", input.name)
      if (input.description !== null) {
        prodParams.set("description", input.description)
      }
      const stripeTaxCode =
        input.taxCategory && input.taxCategory.startsWith("txcd_")
          ? input.taxCategory
          : DEFAULT_STRIPE_NEWSLETTER_TAX_CODE
      prodParams.set("tax_code", stripeTaxCode)
      prodParams.set("metadata[spooky_tier_id]", input.tierId)
      if (input.siteId) {
        prodParams.set("metadata[spooky_site_id]", input.siteId)
      }

      const product = input.existingExternalProductId
        ? yield* self.request<{ readonly id: string }>({
            method: "POST",
            path: `/v1/products/${encodeURIComponent(input.existingExternalProductId)}`,
            params: prodParams,
            idempotencyKey: `prod-upd:${siteScope}:${input.tierId}:${input.name}:${input.description ?? ""}`
          })
        : yield* self.request<{ readonly id: string }>({
            method: "POST",
            path: "/v1/products",
            params: prodParams,
            idempotencyKey: `prod:${siteScope}:${input.tierId}`
          })

      const ensurePrice = (
        interval: "month" | "year",
        unitAmount: number | null,
        existingPriceId: string | null
      ): Effect.Effect<string | null, PaymentError> =>
        Effect.gen(function*() {
          if (unitAmount === null || unitAmount <= 0) return null

          if (existingPriceId) {
            const existing = yield* self.requestRaw({
              method: "GET",
              path: `/v1/prices/${encodeURIComponent(existingPriceId)}`
            })
            if (existing.ok && existing.body && typeof existing.body === "object") {
              const p = existing.body as {
                readonly id?: string
                readonly active?: boolean
                readonly unit_amount?: number
                readonly currency?: string
                readonly recurring?: { readonly interval?: string }
              }
              if (
                p.active !== false &&
                p.unit_amount === unitAmount &&
                p.currency?.toLowerCase() === currency &&
                p.recurring?.interval === interval
              ) {
                return existingPriceId
              }
            }
          }

          const priceParams = new URLSearchParams()
          priceParams.set("product", product.id)
          priceParams.set("unit_amount", String(Math.round(unitAmount)))
          priceParams.set("currency", currency)
          priceParams.set("recurring[interval]", interval)
          priceParams.set("metadata[spooky_tier_id]", input.tierId)
          if (input.siteId) {
            priceParams.set("metadata[spooky_site_id]", input.siteId)
          }
          const created = yield* self.request<{ readonly id: string }>({
            method: "POST",
            path: "/v1/prices",
            params: priceParams,
            idempotencyKey: `price:${siteScope}:${input.tierId}:${interval}:${currency}:${Math.round(unitAmount)}`
          })
          return created.id
        })

      const externalPriceMonthlyId = yield* ensurePrice(
        "month",
        input.monthlyPriceCents,
        input.existingExternalPriceMonthlyId
      )
      const externalPriceYearlyId = yield* ensurePrice(
        "year",
        input.yearlyPriceCents,
        input.existingExternalPriceYearlyId
      )

      return {
        provider: "stripe",
        externalProductId: product.id,
        externalPriceMonthlyId,
        externalPriceYearlyId
      }
    })
  }

  createOfferDiscount(input: CreateOfferDiscountInput): Effect.Effect<CreateOfferDiscountResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      if (input.discountType === "trial") {
        return yield* Effect.fail(
          new PaymentError({
            kind: "VALIDATION_ERROR",
            provider: "stripe",
            message: "Trial offers use subscription trial_period_days rather than a Stripe coupon"
          })
        )
      }

      const params = new URLSearchParams()
      params.set("name", input.name)
      params.set("duration", input.duration)
      if (input.duration === "repeating") {
        params.set("duration_in_months", String(input.durationInMonths ?? 1))
      }
      if (input.discountType === "percent") {
        params.set("percent_off", String(input.amount))
      } else {
        params.set("amount_off", String(Math.round(input.amount)))
        params.set("currency", (input.currency ?? "usd").toLowerCase())
      }
      params.set("metadata[spooky_offer_id]", input.offerId)
      params.set("metadata[spooky_offer_code]", input.code)
      if (input.siteId) {
        params.set("metadata[spooky_site_id]", input.siteId)
      }

      const coupon = yield* self.request<{ readonly id: string }>({
        method: "POST",
        path: "/v1/coupons",
        params,
        idempotencyKey: `coupon:${input.siteId ?? "default"}:${input.offerId}`
      })

      return {
        provider: "stripe",
        externalDiscountId: coupon.id
      }
    })
  }

  createCheckoutSession(input: CreateCheckoutSessionInput): Effect.Effect<CreateCheckoutSessionResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const params = new URLSearchParams()
      params.set("mode", "subscription")
      params.set("line_items[0][price]", input.externalPriceId)
      params.set("line_items[0][quantity]", "1")
      params.set("success_url", input.successUrl)
      params.set("cancel_url", input.cancelUrl)

      // NEVER set payment_method_types (removed in 2026-09-30.endive) or application_fee_percent (0% fee).
      if (input.externalCustomerId) {
        params.set("customer", input.externalCustomerId)
      } else if (input.customerEmail) {
        params.set("customer_email", input.customerEmail)
      }

      if (input.memberId) {
        params.set("client_reference_id", input.memberId)
        params.set("metadata[spooky_member_id]", input.memberId)
        params.set("subscription_data[metadata][spooky_member_id]", input.memberId)
      }
      params.set("metadata[spooky_site_id]", input.siteId)
      params.set("metadata[spooky_tier_id]", input.tierId)
      params.set("subscription_data[metadata][spooky_site_id]", input.siteId)
      params.set("subscription_data[metadata][spooky_tier_id]", input.tierId)

      if (input.offerId) {
        params.set("metadata[spooky_offer_id]", input.offerId)
        params.set("subscription_data[metadata][spooky_offer_id]", input.offerId)
      }

      if (input.trialDays !== null && input.trialDays > 0) {
        params.set("subscription_data[trial_period_days]", String(Math.round(input.trialDays)))
      }

      if (input.externalDiscountId) {
        params.set("discounts[0][coupon]", input.externalDiscountId)
      } else {
        params.set("allow_promotion_codes", "true")
      }

      if (self.config.automaticTaxEnabled === true) {
        params.set("automatic_tax[enabled]", "true")
      }

      const session = yield* self.request<{ readonly id: string; readonly url: string | null }>({
        method: "POST",
        path: "/v1/checkout/sessions",
        params,
        idempotencyKey: input.idempotencyKey
      })

      if (!session.url) {
        return yield* Effect.fail(
          new PaymentError({
            kind: "PROVIDER_ERROR",
            provider: "stripe",
            message: "Stripe checkout session response did not include a redirect URL"
          })
        )
      }

      return {
        provider: "stripe",
        sessionId: session.id,
        url: session.url,
        clientPublicKey: self.config.publishableKey ?? null
      }
    })
  }

  createBillingPortalSession(
    input: CreateBillingPortalSessionInput
  ): Effect.Effect<CreateBillingPortalSessionResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const portalParams = new URLSearchParams()
      portalParams.set("customer", input.externalCustomerId)
      portalParams.set("return_url", input.returnUrl)
      if (input.flow === "payment_method_update") {
        portalParams.set("flow_data[type]", "payment_method_update")
      }

      const portalRes = yield* self.requestRaw({
        method: "POST",
        path: "/v1/billing_portal/sessions",
        params: portalParams,
        idempotencyKey: input.idempotencyKey
      })

      if (portalRes.ok && portalRes.body && typeof portalRes.body === "object") {
        const portal = portalRes.body as { readonly url?: string }
        if (portal.url) {
          return {
            provider: "stripe",
            url: portal.url,
            via: "stripe_billing_portal"
          }
        }
      }

      if (isBillingPortalUnconfiguredError(portalRes.status, portalRes.body as StripeErrorBody | null)) {
        // Automatic fallback to Checkout Session (mode: "setup") when Billing Portal is not activated.
        const setupParams = new URLSearchParams()
        setupParams.set("mode", "setup")
        setupParams.set("customer", input.externalCustomerId)
        setupParams.set("success_url", input.returnUrl)
        setupParams.set("cancel_url", input.returnUrl)
        // NEVER pass payment_method_types (removed in 2026-09-30.endive).

        const setup = yield* self.request<{ readonly id: string; readonly url: string | null }>({
          method: "POST",
          path: "/v1/checkout/sessions",
          params: setupParams,
          idempotencyKey: `${input.idempotencyKey}:setup`
        })

        if (!setup.url) {
          return yield* Effect.fail(
            new PaymentError({
              kind: "PROVIDER_ERROR",
              provider: "stripe",
              message: "Stripe setup checkout session response did not include a redirect URL"
            })
          )
        }

        return {
          provider: "stripe",
          url: setup.url,
          via: "stripe_setup_checkout"
        }
      }

      return yield* Effect.fail(
        mapStripeHttpError(
          portalRes.status,
          portalRes.body as StripeErrorBody | null,
          `Stripe billing portal session HTTP ${portalRes.status}`
        )
      )
    })
  }

  updateSubscription(input: UpdateSubscriptionInput): Effect.Effect<UpdateSubscriptionResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const params = new URLSearchParams()

      if (input.cancelAtPeriodEnd !== undefined) {
        params.set("cancel_at_period_end", input.cancelAtPeriodEnd ? "true" : "false")
      }
      if (input.cancellationReason) {
        params.set("cancellation_details[comment]", input.cancellationReason)
      }

      if (input.newExternalPriceId) {
        const existing = yield* self.request<StripeSubscriptionLike>({
          method: "GET",
          path: `/v1/subscriptions/${encodeURIComponent(input.externalSubscriptionId)}`
        })
        const firstItemId = existing.items?.data?.[0]?.id
        if (!firstItemId) {
          return yield* Effect.fail(
            new PaymentError({
              kind: "PROVIDER_ERROR",
              provider: "stripe",
              message: "Unable to locate existing Stripe subscription item for plan switch"
            })
          )
        }
        params.set("items[0][id]", firstItemId)
        params.set("items[0][price]", input.newExternalPriceId)
        const prorationBehavior =
          input.prorationMode === "none"
            ? "none"
            : input.prorationMode === "prorate_immediately"
              ? "always_invoice"
              : "create_prorations"
        params.set("proration_behavior", prorationBehavior)
      }

      const updated = yield* self.request<StripeSubscriptionLike>({
        method: "POST",
        path: `/v1/subscriptions/${encodeURIComponent(input.externalSubscriptionId)}`,
        params,
        idempotencyKey: input.idempotencyKey
      })

      const period = extractStripeSubscriptionPeriod(updated)

      return {
        provider: "stripe",
        externalSubscriptionId: updated.id ?? input.externalSubscriptionId,
        status: normalizeStripeSubscriptionStatus(updated.status),
        cancelAtPeriodEnd: Boolean(updated.cancel_at_period_end),
        currentPeriodEnd: period.currentPeriodEnd
      }
    })
  }
}

export const makeDirectStripePaymentLayer = (
  config: DirectStripePaymentAdapterConfig
): Layer.Layer<PaymentPort> => Layer.succeed(PaymentPort, new DirectStripePaymentAdapter(config))

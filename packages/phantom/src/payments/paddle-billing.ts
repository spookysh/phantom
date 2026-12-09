import { Effect, Layer } from "effect"
import { constantTimeEqual, hmacSha256, toHex } from "../crypto.ts"
import {
  type CreateBillingPortalSessionInput,
  type CreateBillingPortalSessionResult,
  type CreateCheckoutSessionInput,
  type CreateCheckoutSessionResult,
  type CreateOfferDiscountInput,
  type CreateOfferDiscountResult,
  type PaymentDomainApprovalStatus,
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
import { normalizeSiteUrl } from "../types.ts"

export const PADDLE_API_VERSION = "1"
export const PADDLE_LIVE_API_BASE_URL = "https://api.paddle.com"
export const PADDLE_SANDBOX_API_BASE_URL = "https://sandbox-api.paddle.com"

const encoder = new TextEncoder()

const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "JPY",
  "KMF",
  "KRW",
  "MGA",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF"
])

const THREE_DECIMAL_CURRENCIES = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"])

export const getCurrencyDecimalPlaces = (currency: string): number => {
  const code = currency.trim().toUpperCase()
  if (ZERO_DECIMAL_CURRENCIES.has(code)) return 0
  if (THREE_DECIMAL_CURRENCIES.has(code)) return 3
  return 2
}

/**
 * Converts a major-unit numeric amount (e.g. 10 USD -> 1000, 1000 JPY -> 1000) into integer minor units.
 */
export const majorUnitsToMinorUnits = (majorAmount: number, currency: string): number => {
  const decimals = getCurrencyDecimalPlaces(currency)
  return Math.round(majorAmount * 10 ** decimals)
}

/**
 * Formats an integer minor-unit amount as a Paddle Billing minor-unit string.
 * Paddle requires integer strings in lowest denomination (never decimal floats like "10.00").
 */
export const toPaddleMinorUnitString = (minorUnits: number, currency: string): string => {
  if (!Number.isFinite(minorUnits) || minorUnits < 0) {
    throw new PaymentError({
      kind: "VALIDATION_ERROR",
      provider: "paddle",
      message: `Invalid Paddle minor-unit amount for ${currency.toUpperCase()}: ${String(minorUnits)}`
    })
  }
  // Ensure currency decimal places are validated and value is strictly an integer string.
  const decimals = getCurrencyDecimalPlaces(currency)
  const integerAmount = decimals === 0 ? Math.trunc(Math.round(minorUnits)) : Math.round(minorUnits)
  return String(integerAmount)
}

export interface PaddleBillingPaymentAdapterConfig {
  readonly apiKey: string
  readonly clientToken?: string | null
  readonly environment?: "production" | "sandbox"
  readonly defaultCurrency?: string | null
  readonly defaultTaxCategory?: string
  readonly domainApprovalStatus?: PaymentDomainApprovalStatus
  readonly apiBaseUrl?: string
  readonly fetchImpl?: typeof fetch
}

interface PaddleErrorBody {
  readonly error?: {
    readonly type?: string
    readonly code?: string
    readonly detail?: string
  }
}

interface PaddleEnvelope<T> {
  readonly data: T
}

interface PaddleCustomer {
  readonly id: string
  readonly email: string
  readonly status: "active" | "archived"
}

interface PaddleSubscription {
  readonly id: string
  readonly status: string
  readonly scheduled_change?: {
    readonly action?: string
    readonly effective_at?: string | null
    readonly resume_at?: string | null
  } | null
  readonly current_billing_period?: {
    readonly starts_at?: string | null
    readonly ends_at?: string | null
  } | null
  readonly next_billed_at?: string | null
}

const normalizePaddleSubscriptionStatus = (raw: unknown): SubscriptionStatus => {
  switch (raw) {
    case "active":
    case "trialing":
    case "past_due":
    case "paused":
    case "canceled":
      return raw
    default:
      return "incomplete"
  }
}

const mapPaddleHttpError = (status: number, body: PaddleErrorBody | null, fallbackMessage: string): PaymentError => {
  const message = body?.error?.detail || fallbackMessage
  const providerCode = body?.error?.code || body?.error?.type
  if (status === 401 || status === 403) {
    return new PaymentError({ kind: "UNAUTHORIZED", provider: "paddle", message, providerCode })
  }
  if (status === 429) {
    return new PaymentError({ kind: "RATE_LIMITED", provider: "paddle", message, providerCode })
  }
  if (providerCode === "checkout_domain_not_approved") {
    return new PaymentError({ kind: "DOMAIN_NOT_APPROVED", provider: "paddle", message, providerCode })
  }
  if (status === 400 || status === 409 || status === 422) {
    return new PaymentError({ kind: "VALIDATION_ERROR", provider: "paddle", message, providerCode })
  }
  return new PaymentError({ kind: "PROVIDER_ERROR", provider: "paddle", message, providerCode })
}

/**
 * Pure WebCrypto Paddle Billing webhook signature verifier (`Paddle-Signature`).
 * Parses semicolon-delimited `ts=...;h1=...` pairs and supports multiple `h1=` values for key rotation.
 */
export const verifyPaddleWebhookSignature = async (
  rawBody: string,
  sigHeader: string | null,
  endpointSecretKey: string,
  opts?: { readonly maxDriftSeconds?: number; readonly nowSeconds?: number }
): Promise<boolean> => {
  if (!sigHeader || !endpointSecretKey) return false

  let ts: string | null = null
  const h1Signatures: string[] = []
  for (const part of sigHeader.split(";")) {
    const eq = part.indexOf("=")
    if (eq <= 0) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    if (k === "ts" && ts === null) ts = v
    else if (k === "h1" && v.length > 0) h1Signatures.push(v.toLowerCase())
  }
  if (!ts || h1Signatures.length === 0) return false

  const parsedTs = Number.parseInt(ts, 10)
  const nowSec = opts?.nowSeconds ?? Math.floor(Date.now() / 1000)
  const maxDrift = opts?.maxDriftSeconds ?? 300
  if (!Number.isFinite(parsedTs) || Math.abs(nowSec - parsedTs) > maxDrift) {
    return false
  }

  const macBytes = await hmacSha256(encoder.encode(endpointSecretKey), `${ts}:${rawBody}`)
  const expectedHex = toHex(macBytes)
  const expectedBytes = encoder.encode(expectedHex)

  for (const candidate of h1Signatures) {
    if (constantTimeEqual(expectedBytes, encoder.encode(candidate))) {
      return true
    }
  }
  return false
}

export class PaddleBillingPaymentAdapter implements PaymentPortShape {
  private readonly config: PaddleBillingPaymentAdapterConfig
  private readonly environment: "production" | "sandbox"
  private readonly baseUrl: string
  private readonly fetchFn: typeof fetch

  constructor(config: PaddleBillingPaymentAdapterConfig) {
    this.config = config
    this.environment =
      config.environment ?? (config.apiKey.startsWith("pdl_sdbx_") ? "sandbox" : "production")
    this.baseUrl = (
      config.apiBaseUrl ??
      (this.environment === "sandbox" ? PADDLE_SANDBOX_API_BASE_URL : PADDLE_LIVE_API_BASE_URL)
    ).replace(/\/+$/, "")
    this.fetchFn = config.fetchImpl ?? globalThis.fetch
  }

  private buildHeaders(hasJsonBody: boolean): Record<string, string> {
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.config.apiKey}`,
      "Paddle-Version": PADDLE_API_VERSION
    }
    if (hasJsonBody) {
      headers["Content-Type"] = "application/json"
    }
    return headers
  }

  private requestRaw(opts: {
    readonly method: "GET" | "POST" | "PATCH"
    readonly path: string
    readonly body?: unknown
  }): Effect.Effect<{ readonly status: number; readonly ok: boolean; readonly body: unknown }, PaymentError> {
    return Effect.tryPromise({
      try: async () => {
        const hasBody = opts.body !== undefined
        const res = await this.fetchFn(`${this.baseUrl}${opts.path}`, {
          method: opts.method,
          headers: this.buildHeaders(hasBody),
          body: hasBody ? JSON.stringify(opts.body) : undefined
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
          provider: "paddle",
          message: err instanceof Error ? err.message : "Paddle request failed"
        })
    })
  }

  private request<T>(opts: {
    readonly method: "GET" | "POST" | "PATCH"
    readonly path: string
    readonly body?: unknown
  }): Effect.Effect<T, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const res = yield* self.requestRaw(opts)
      if (!res.ok) {
        return yield* Effect.fail(
          mapPaddleHttpError(res.status, res.body as PaddleErrorBody | null, `Paddle API HTTP ${res.status}`)
        )
      }
      const envelope = res.body as PaddleEnvelope<T>
      return envelope.data
    })
  }

  getStatus(): Effect.Effect<PaymentProviderStatus, PaymentError> {
    const domainStatus = this.config.domainApprovalStatus ?? "approved"
    return Effect.succeed({
      provider: "paddle",
      connected: Boolean(this.config.apiKey),
      livemode: this.environment === "production",
      clientPublicKey: this.config.clientToken ?? null,
      defaultCurrency: this.config.defaultCurrency ?? null,
      checkoutReady: domainStatus === "approved",
      domainApprovalStatus: domainStatus,
      checkoutMode: "overlay_or_redirect"
    })
  }

  syncTierCatalog(input: SyncTierCatalogInput): Effect.Effect<SyncTierCatalogResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const taxCategory = input.taxCategory || self.config.defaultTaxCategory || "saas"
      const currencyCode = input.currency.trim().toUpperCase()
      const customData: Record<string, string> = {
        spooky_tier_id: input.tierId,
        ...(input.siteId ? { spooky_site_id: input.siteId } : {})
      }

      const productPayload = {
        name: input.name,
        description: input.description,
        tax_category: taxCategory,
        custom_data: customData
      }

      const product = input.existingExternalProductId
        ? yield* self.request<{ readonly id: string }>({
            method: "PATCH",
            path: `/products/${encodeURIComponent(input.existingExternalProductId)}`,
            body: productPayload
          })
        : yield* self.request<{ readonly id: string }>({
            method: "POST",
            path: "/products",
            body: productPayload
          })

      const ensurePrice = (
        interval: "month" | "year",
        amountMinor: number | null,
        existingPriceId: string | null
      ): Effect.Effect<string | null, PaymentError> =>
        Effect.gen(function*() {
          if (amountMinor === null || amountMinor <= 0) return null

          let amountStr: string
          try {
            amountStr = toPaddleMinorUnitString(amountMinor, currencyCode)
          } catch (err) {
            return yield* Effect.fail(
              err instanceof PaymentError
                ? err
                : new PaymentError({ kind: "VALIDATION_ERROR", provider: "paddle", message: "Invalid price amount" })
            )
          }

          const trialPeriod =
            input.trialDays > 0 ? { interval: "day", frequency: Math.round(input.trialDays) } : null

          if (existingPriceId) {
            const existing = yield* self.requestRaw({
              method: "GET",
              path: `/prices/${encodeURIComponent(existingPriceId)}`
            })
            if (existing.ok && existing.body && typeof existing.body === "object") {
              const price = (existing.body as PaddleEnvelope<{
                readonly status?: string
                readonly unit_price?: { readonly amount?: string; readonly currency_code?: string }
                readonly billing_cycle?: { readonly interval?: string; readonly frequency?: number } | null
                readonly trial_period?: { readonly interval?: string; readonly frequency?: number } | null
              }>).data
              if (
                price &&
                price.status !== "archived" &&
                price.unit_price?.amount === amountStr &&
                price.unit_price?.currency_code?.toUpperCase() === currencyCode &&
                price.billing_cycle?.interval === interval &&
                (price.trial_period?.frequency ?? 0) === input.trialDays
              ) {
                return existingPriceId
              }
              // Archive old price before creating the replacement price
              yield* self.requestRaw({
                method: "PATCH",
                path: `/prices/${encodeURIComponent(existingPriceId)}`,
                body: { status: "archived" }
              })
            }
          }

          const created = yield* self.request<{ readonly id: string }>({
            method: "POST",
            path: "/prices",
            body: {
              product_id: product.id,
              description: `${input.name} (${interval === "month" ? "Monthly" : "Yearly"})`,
              billing_cycle: { interval, frequency: 1 },
              trial_period: trialPeriod,
              unit_price: {
                amount: amountStr,
                currency_code: currencyCode
              },
              quantity: { minimum: 1, maximum: 1 },
              custom_data: {
                ...customData,
                cadence: interval
              }
            }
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
        provider: "paddle",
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
            provider: "paddle",
            message: "Paddle trial offers are configured via Price trial_period rather than a Discount"
          })
        )
      }

      const isPercent = input.discountType === "percent"
      const currencyCode = (input.currency ?? self.config.defaultCurrency ?? "USD").toUpperCase()
      let amountStr: string
      if (isPercent) {
        amountStr = String(input.amount)
      } else {
        try {
          amountStr = toPaddleMinorUnitString(input.amount, currencyCode)
        } catch (err) {
          return yield* Effect.fail(
            err instanceof PaymentError
              ? err
              : new PaymentError({ kind: "VALIDATION_ERROR", provider: "paddle", message: "Invalid discount amount" })
          )
        }
      }

      const recur = input.duration === "repeating" || input.duration === "forever"
      const maximumRecurringIntervals =
        input.duration === "repeating" ? (input.durationInMonths ?? 1) : null

      const body: Record<string, unknown> = {
        description: input.name,
        code: input.code,
        type: isPercent ? "percentage" : "flat",
        amount: amountStr,
        ...(isPercent ? {} : { currency_code: currencyCode }),
        enabled_for_checkout: true,
        recur,
        ...(recur ? { maximum_recurring_intervals: maximumRecurringIntervals } : {}),
        ...(input.restrictToPriceIds && input.restrictToPriceIds.length > 0
          ? { restrict_to: [...input.restrictToPriceIds] }
          : {}),
        custom_data: {
          spooky_offer_id: input.offerId,
          ...(input.siteId ? { spooky_site_id: input.siteId } : {})
        }
      }

      const discount = yield* self.request<{ readonly id: string }>({
        method: "POST",
        path: "/discounts",
        body
      })

      return {
        provider: "paddle",
        externalDiscountId: discount.id
      }
    })
  }

  private resolveOrCreateCustomer(input: {
    readonly externalCustomerId: string | null
    readonly email: string | null
    readonly name?: string | null
    readonly siteId: string
    readonly memberId: string | null
  }): Effect.Effect<string | null, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      if (input.externalCustomerId) return input.externalCustomerId
      if (!input.email) return null

      const createRes = yield* self.requestRaw({
        method: "POST",
        path: "/customers",
        body: {
          email: input.email,
          ...(input.name ? { name: input.name } : {}),
          custom_data: {
            spooky_site_id: input.siteId,
            ...(input.memberId ? { spooky_member_id: input.memberId } : {})
          }
        }
      })

      if (createRes.ok && createRes.body && typeof createRes.body === "object") {
        const created = (createRes.body as PaddleEnvelope<PaddleCustomer>).data
        if (created?.id) return created.id
      }

      const errBody = createRes.body as PaddleErrorBody | null
      if (createRes.status === 409 && errBody?.error?.code === "customer_already_exists") {
        const foundList = yield* self.request<ReadonlyArray<PaddleCustomer>>({
          method: "GET",
          path: `/customers?email=${encodeURIComponent(input.email)}&status=active,archived`
        })
        const match =
          foundList.find((c) => c.email.toLowerCase() === input.email!.toLowerCase()) ?? foundList[0]
        if (!match) {
          return yield* Effect.fail(
            new PaymentError({
              kind: "PROVIDER_ERROR",
              provider: "paddle",
              providerCode: "customer_already_exists",
              message: "Paddle reported customer_already_exists but customer lookup returned no match"
            })
          )
        }
        if (match.status === "archived") {
          const reactivated = yield* self.request<PaddleCustomer>({
            method: "PATCH",
            path: `/customers/${encodeURIComponent(match.id)}`,
            body: { status: "active" }
          })
          return reactivated.id
        }
        return match.id
      }

      return yield* Effect.fail(
        mapPaddleHttpError(createRes.status, errBody, `Paddle create customer HTTP ${createRes.status}`)
      )
    })
  }

  createCheckoutSession(input: CreateCheckoutSessionInput): Effect.Effect<CreateCheckoutSessionResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const customerId = yield* self.resolveOrCreateCustomer({
        externalCustomerId: input.externalCustomerId,
        email: input.customerEmail,
        name: input.customerName,
        siteId: input.siteId,
        memberId: input.memberId
      })

      const checkoutBaseUrl = `${normalizeSiteUrl(input.siteUrl)}/_spooky/checkout`
      const customData: Record<string, string | null> = {
        spooky_site_id: input.siteId,
        spooky_member_id: input.memberId,
        spooky_tier_id: input.tierId,
        spooky_offer_id: input.offerId
      }

      const txn = yield* self.request<{
        readonly id: string
        readonly checkout?: { readonly url?: string | null } | null
      }>({
        method: "POST",
        path: "/transactions",
        body: {
          items: [{ price_id: input.externalPriceId, quantity: 1 }],
          ...(customerId ? { customer_id: customerId } : {}),
          ...(input.externalDiscountId ? { discount_id: input.externalDiscountId } : {}),
          collection_mode: "automatic",
          checkout: { url: checkoutBaseUrl },
          custom_data: customData
        }
      })

      const url = txn.checkout?.url || `${checkoutBaseUrl}?_ptxn=${encodeURIComponent(txn.id)}`

      return {
        provider: "paddle",
        sessionId: txn.id,
        url,
        overlayTransactionId: txn.id,
        clientPublicKey: self.config.clientToken ?? null
      }
    })
  }

  createBillingPortalSession(
    input: CreateBillingPortalSessionInput
  ): Effect.Effect<CreateBillingPortalSessionResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const body: Record<string, unknown> = {}
      if (input.externalSubscriptionIds && input.externalSubscriptionIds.length > 0) {
        body.subscription_ids = [...input.externalSubscriptionIds]
      }

      const session = yield* self.request<{
        readonly id: string
        readonly urls?: {
          readonly general?: { readonly overview?: string }
          readonly subscriptions?: ReadonlyArray<{ readonly subscription_id?: string; readonly url?: string }>
        }
      }>({
        method: "POST",
        path: `/customers/${encodeURIComponent(input.externalCustomerId)}/portal-sessions`,
        body
      })

      const url =
        session.urls?.subscriptions?.[0]?.url ?? session.urls?.general?.overview ?? null
      if (!url) {
        return yield* Effect.fail(
          new PaymentError({
            kind: "PROVIDER_ERROR",
            provider: "paddle",
            message: "Paddle portal session response did not include a portal URL"
          })
        )
      }

      return {
        provider: "paddle",
        url,
        via: "paddle_customer_portal"
      }
    })
  }

  updateSubscription(input: UpdateSubscriptionInput): Effect.Effect<UpdateSubscriptionResult, PaymentError> {
    const self = this
    return Effect.gen(function*() {
      const encodedId = encodeURIComponent(input.externalSubscriptionId)
      let sub: PaddleSubscription

      if (input.newExternalPriceId) {
        const prorationBillingMode =
          input.prorationMode === "none"
            ? "do_not_bill"
            : input.prorationMode === "prorate_next_period"
              ? "prorated_next_billing_period"
              : "prorated_immediately"

        sub = yield* self.request<PaddleSubscription>({
          method: "PATCH",
          path: `/subscriptions/${encodedId}`,
          body: {
            items: [{ price_id: input.newExternalPriceId, quantity: 1 }],
            proration_billing_mode: prorationBillingMode,
            ...(input.cancelAtPeriodEnd === false ? { scheduled_change: null } : {})
          }
        })
      } else if (input.cancelAtPeriodEnd === true) {
        sub = yield* self.request<PaddleSubscription>({
          method: "POST",
          path: `/subscriptions/${encodedId}/cancel`,
          body: { effective_from: "next_billing_period" }
        })
      } else if (input.cancelAtPeriodEnd === false) {
        sub = yield* self.request<PaddleSubscription>({
          method: "PATCH",
          path: `/subscriptions/${encodedId}`,
          body: { scheduled_change: null }
        })
      } else {
        sub = yield* self.request<PaddleSubscription>({
          method: "GET",
          path: `/subscriptions/${encodedId}`
        })
      }

      return {
        provider: "paddle",
        externalSubscriptionId: sub.id ?? input.externalSubscriptionId,
        status: normalizePaddleSubscriptionStatus(sub.status),
        cancelAtPeriodEnd: sub.scheduled_change?.action === "cancel",
        currentPeriodEnd: sub.current_billing_period?.ends_at ?? sub.next_billed_at ?? null
      }
    })
  }
}

export const makePaddleBillingPaymentLayer = (
  config: PaddleBillingPaymentAdapterConfig
): Layer.Layer<PaymentPort> => Layer.succeed(PaymentPort, new PaddleBillingPaymentAdapter(config))

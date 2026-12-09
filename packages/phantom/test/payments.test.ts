import { describe, expect, test } from "bun:test"
import { Effect, Layer, Result } from "effect"
import { hmacSha256, toHex } from "../src/crypto.ts"
import { createPhantomHandler } from "../src/http/handler.ts"
import { LEGACY_MEMBER_SESSION_COOKIE, MEMBER_SESSION_COOKIE } from "../src/http/members.ts"
import {
  DirectStripePaymentAdapter,
  NoopPaymentLayer,
  PADDLE_API_VERSION,
  PADDLE_LIVE_API_BASE_URL,
  PADDLE_SANDBOX_API_BASE_URL,
  PaddleBillingPaymentAdapter,
  STRIPE_API_VERSION,
  createMockPaymentAdapter,
  extractStripeSubscriptionPeriod,
  getCurrencyDecimalPlaces,
  majorUnitsToMinorUnits,
  makeMockPaymentLayer,
  toPaddleMinorUnitString,
  verifyPaddleWebhookSignature,
  verifyStripeWebhookSignature
} from "../src/payments/index.ts"
import { PaymentPort } from "../src/ports/index.ts"
import {
  createTier,
  exportSiteJson,
  getOfferById,
  getTierCatalog,
  listMemberSubscriptions,
  listOffers,
  upsertMemberSubscription,
  upsertOffer,
  upsertTierCatalog
} from "../src/repo.ts"
import { createTestHarness } from "./harness.ts"

const SITE_URL = "https://newsletter.example.test"

interface RecordedFetch {
  readonly url: string
  readonly method: string
  readonly headers: Record<string, string>
  readonly body: string | null
}

const makeStubFetch = (
  handler: (req: RecordedFetch) => { readonly status?: number; readonly body: unknown }
): { readonly fetchImpl: typeof fetch; readonly calls: RecordedFetch[] } => {
  const calls: RecordedFetch[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
    const method = (init?.method ?? "GET").toUpperCase()
    const headers: Record<string, string> = {}
    const h = new Headers(init?.headers)
    h.forEach((v, k) => {
      headers[k.toLowerCase()] = v
    })
    const body = typeof init?.body === "string" ? init.body : null
    const rec: RecordedFetch = { url, method, headers, body }
    calls.push(rec)
    const res = handler(rec)
    return new Response(JSON.stringify(res.body), {
      status: res.status ?? 200,
      headers: { "content-type": "application/json" }
    })
  }) as typeof fetch
  return { fetchImpl, calls }
}

describe("DirectStripePaymentAdapter (Stripe 2026-11-18.endive)", () => {
  test("pins Stripe-Version, sends Stripe-Account & Idempotency-Key, omits payment_method_types & application_fee_percent", async () => {
    const { fetchImpl, calls } = makeStubFetch((req) => {
      if (req.url.endsWith("/v1/products") && req.method === "POST") {
        return { body: { id: "prod_123" } }
      }
      if (req.url.endsWith("/v1/prices") && req.method === "POST") {
        const params = new URLSearchParams(req.body ?? "")
        const interval = params.get("recurring[interval]")
        return { body: { id: interval === "year" ? "price_yr_1" : "price_mo_1" } }
      }
      if (req.url.endsWith("/v1/coupons") && req.method === "POST") {
        return { body: { id: "cpn_launch20" } }
      }
      if (req.url.endsWith("/v1/checkout/sessions") && req.method === "POST") {
        return { body: { id: "cs_test_001", url: "https://checkout.stripe.com/c/pay/cs_test_001" } }
      }
      return { status: 404, body: { error: { message: `Unhandled ${req.method} ${req.url}` } } }
    })

    const adapter = new DirectStripePaymentAdapter({
      secretKey: "rk_test_publisher_key",
      publishableKey: "pk_test_publisher",
      connectedAccountId: "acct_1PublisherConnect",
      fetchImpl
    })

    const status = await Effect.runPromise(adapter.getStatus())
    expect(status.provider).toBe("stripe")
    expect(status.connected).toBe(true)
    expect(status.livemode).toBe(false)
    expect(status.checkoutReady).toBe(true)
    expect(status.checkoutMode).toBe("redirect")

    const catalog = await Effect.runPromise(
      adapter.syncTierCatalog({
        tierId: "tier_pro",
        siteId: "site_1",
        name: "Pro",
        description: "Full archive access",
        currency: "usd",
        monthlyPriceCents: 1000,
        yearlyPriceCents: 10000,
        trialDays: 7,
        existingExternalProductId: null,
        existingExternalPriceMonthlyId: null,
        existingExternalPriceYearlyId: null
      })
    )
    expect(catalog).toEqual({
      provider: "stripe",
      externalProductId: "prod_123",
      externalPriceMonthlyId: "price_mo_1",
      externalPriceYearlyId: "price_yr_1"
    })

    const coupon = await Effect.runPromise(
      adapter.createOfferDiscount({
        offerId: "off_1",
        siteId: "site_1",
        name: "Launch 20%",
        code: "LAUNCH20",
        discountType: "percent",
        amount: 20,
        currency: null,
        duration: "repeating",
        durationInMonths: 3
      })
    )
    expect(coupon).toEqual({ provider: "stripe", externalDiscountId: "cpn_launch20" })

    const checkout = await Effect.runPromise(
      adapter.createCheckoutSession({
        siteId: "site_1",
        siteUrl: SITE_URL,
        memberId: "mem_1",
        externalCustomerId: null,
        customerEmail: "reader@example.test",
        externalPriceId: "price_mo_1",
        tierId: "tier_pro",
        trialDays: 7,
        externalDiscountId: "cpn_launch20",
        offerId: "off_1",
        successUrl: `${SITE_URL}/?checkout=success`,
        cancelUrl: `${SITE_URL}/?checkout=cancel`,
        idempotencyKey: "chk:site_1:mem_1:price_mo_1:off_1:1"
      })
    )
    expect(checkout.sessionId).toBe("cs_test_001")
    expect(checkout.url).toBe("https://checkout.stripe.com/c/pay/cs_test_001")

    // Verify EVERY request pinned Stripe-Version: 2026-11-18.endive and Stripe-Account header
    expect(calls.length).toBe(5)
    for (const c of calls) {
      expect(c.headers["stripe-version"]).toBe(STRIPE_API_VERSION)
      expect(c.headers["stripe-account"]).toBe("acct_1PublisherConnect")
      if (c.method === "POST") {
        expect(c.headers["idempotency-key"]).toBeTruthy()
      }
    }

    // Verify checkout payload obeys Endive rules: NO payment_method_types, NO application_fee_percent, NO automatic_tax by default
    const checkoutCall = calls.find((c) => c.url.endsWith("/v1/checkout/sessions"))!
    const checkoutParams = new URLSearchParams(checkoutCall.body ?? "")
    expect(checkoutParams.has("payment_method_types[0]")).toBe(false)
    expect(checkoutParams.has("payment_method_types")).toBe(false)
    expect(checkoutParams.has("application_fee_percent")).toBe(false)
    expect(checkoutParams.has("subscription_data[application_fee_percent]")).toBe(false)
    expect(checkoutParams.has("automatic_tax[enabled]")).toBe(false)
    expect(checkoutParams.get("subscription_data[trial_period_days]")).toBe("7")
    expect(checkoutParams.get("subscription_data[metadata][spooky_site_id]")).toBe("site_1")
    expect(checkoutParams.get("discounts[0][coupon]")).toBe("cpn_launch20")
  })

  test("falls back from Billing Portal to mode=setup Checkout Session when Billing Portal is unconfigured", async () => {
    const { fetchImpl, calls } = makeStubFetch((req) => {
      if (req.url.endsWith("/v1/billing_portal/sessions")) {
        return {
          status: 400,
          body: {
            error: {
              type: "invalid_request_error",
              message: "No configuration provided and your test mode default configuration has not been created."
            }
          }
        }
      }
      if (req.url.endsWith("/v1/checkout/sessions")) {
        return {
          body: {
            id: "cs_setup_fallback_1",
            url: "https://checkout.stripe.com/c/pay/cs_setup_fallback_1"
          }
        }
      }
      return { status: 404, body: {} }
    })

    const adapter = new DirectStripePaymentAdapter({
      secretKey: "rk_test_byo",
      automaticTaxEnabled: true,
      fetchImpl
    })

    const res = await Effect.runPromise(
      adapter.createBillingPortalSession({
        externalCustomerId: "cus_123",
        returnUrl: `${SITE_URL}/account/`,
        flow: "payment_method_update",
        idempotencyKey: "portal:1"
      })
    )

    expect(res).toEqual({
      provider: "stripe",
      url: "https://checkout.stripe.com/c/pay/cs_setup_fallback_1",
      via: "stripe_setup_checkout"
    })

    expect(calls.length).toBe(2)
    expect(calls[0]!.url).toContain("/v1/billing_portal/sessions")
    expect(calls[1]!.url).toContain("/v1/checkout/sessions")
    const setupParams = new URLSearchParams(calls[1]!.body ?? "")
    expect(setupParams.get("mode")).toBe("setup")
    expect(setupParams.get("customer")).toBe("cus_123")
    expect(setupParams.has("payment_method_types")).toBe(false)
    expect(setupParams.has("payment_method_types[0]")).toBe(false)
    expect(calls[1]!.headers["stripe-version"]).toBe(STRIPE_API_VERSION)
    expect(calls[1]!.headers["idempotency-key"]).toBe("portal:1:setup")
  })

  test("updateSubscription reads period from items.data[0].current_period_end (post-Basil/Endive) and handles tier switch", async () => {
    const periodEndEpoch = 1_800_000_000
    const { fetchImpl, calls } = makeStubFetch((req) => {
      if (req.url.endsWith("/v1/subscriptions/sub_123") && req.method === "GET") {
        return {
          body: {
            id: "sub_123",
            status: "active",
            items: { data: [{ id: "si_abc", current_period_start: 1_797_408_000, current_period_end: periodEndEpoch }] }
          }
        }
      }
      if (req.url.endsWith("/v1/subscriptions/sub_123") && req.method === "POST") {
        return {
          body: {
            id: "sub_123",
            status: "active",
            cancel_at_period_end: true,
            // Intentionally omit top-level current_period_end to prove items.data[0] extraction!
            items: {
              data: [
                {
                  id: "si_abc",
                  current_period_start: 1_797_408_000,
                  current_period_end: periodEndEpoch
                }
              ]
            }
          }
        }
      }
      return { status: 404, body: {} }
    })

    const adapter = new DirectStripePaymentAdapter({ secretKey: "rk_test_1", fetchImpl })
    const updated = await Effect.runPromise(
      adapter.updateSubscription({
        externalSubscriptionId: "sub_123",
        cancelAtPeriodEnd: true,
        cancellationReason: "Too busy",
        newExternalPriceId: "price_yr_1",
        prorationMode: "prorate_immediately",
        idempotencyKey: "sub:upd:1"
      })
    )

    expect(updated).toEqual({
      provider: "stripe",
      externalSubscriptionId: "sub_123",
      status: "active",
      cancelAtPeriodEnd: true,
      currentPeriodEnd: new Date(periodEndEpoch * 1000).toISOString()
    })

    const postCall = calls.find((c) => c.method === "POST")!
    const params = new URLSearchParams(postCall.body ?? "")
    expect(params.get("items[0][id]")).toBe("si_abc")
    expect(params.get("items[0][price]")).toBe("price_yr_1")
    expect(params.get("cancel_at_period_end")).toBe("true")
    expect(params.get("cancellation_details[comment]")).toBe("Too busy")

    // Also test top-level fallback helper
    const legacyPeriod = extractStripeSubscriptionPeriod({
      current_period_start: 1_700_000_000,
      current_period_end: 1_702_592_000
    })
    expect(legacyPeriod.currentPeriodEnd).toBe(new Date(1_702_592_000 * 1000).toISOString())
  })

  test("verifyStripeWebhookSignature supports multi-v1 key rotation and rejects tampered or expired payloads", async () => {
    const secret = "whsec_test_rotation_secret"
    const body = JSON.stringify({ id: "evt_1", type: "customer.subscription.updated" })
    const now = 1_750_000_000
    const sigHex = toHex(await hmacSha256(new TextEncoder().encode(secret), `${now}.${body}`))

    // Multiple v1 values (old rotated key + active key)
    const rotatedHeader = `t=${now},v1=deadbeef00000000000000000000000000000000000000000000000000000000,v1=${sigHex}`
    expect(await verifyStripeWebhookSignature(body, rotatedHeader, secret, { nowSeconds: now + 10 })).toBe(true)
    expect(await verifyStripeWebhookSignature(`${body} `, rotatedHeader, secret, { nowSeconds: now + 10 })).toBe(false)
    expect(await verifyStripeWebhookSignature(body, rotatedHeader, secret, { nowSeconds: now + 500 })).toBe(false)
  })
})

describe("PaddleBillingPaymentAdapter (Paddle-Version: 1)", () => {
  test("pins Paddle-Version: 1, selects sandbox vs live URL, formats minor-unit strings for JPY=0 & USD=2", async () => {
    expect(getCurrencyDecimalPlaces("JPY")).toBe(0)
    expect(getCurrencyDecimalPlaces("USD")).toBe(2)
    expect(getCurrencyDecimalPlaces("KWD")).toBe(3)
    expect(majorUnitsToMinorUnits(1000, "JPY")).toBe(1000)
    expect(majorUnitsToMinorUnits(10, "USD")).toBe(1000)
    expect(toPaddleMinorUnitString(1000, "JPY")).toBe("1000")
    expect(toPaddleMinorUnitString(1500, "USD")).toBe("1500")

    const { fetchImpl, calls } = makeStubFetch((req) => {
      if (req.url.endsWith("/products") && req.method === "POST") {
        return { body: { data: { id: "pro_01jpy" } } }
      }
      if (req.url.endsWith("/prices") && req.method === "POST") {
        const body = JSON.parse(req.body ?? "{}") as { billing_cycle?: { interval?: string } }
        return { body: { data: { id: body.billing_cycle?.interval === "year" ? "pri_yr_jpy" : "pri_mo_jpy" } } }
      }
      return { status: 404, body: {} }
    })

    const sandboxAdapter = new PaddleBillingPaymentAdapter({
      apiKey: "pdl_sdbx_apikey_test",
      clientToken: "test_123456789012345678901234567",
      fetchImpl
    })

    const status = await Effect.runPromise(sandboxAdapter.getStatus())
    expect(status.provider).toBe("paddle")
    expect(status.livemode).toBe(false)
    expect(status.checkoutMode).toBe("overlay_or_redirect")

    const catalog = await Effect.runPromise(
      sandboxAdapter.syncTierCatalog({
        tierId: "tier_jp",
        siteId: "site_jp",
        name: "Tokyo Pro",
        description: "Japanese tier",
        currency: "jpy",
        monthlyPriceCents: 1000,
        yearlyPriceCents: 10000,
        trialDays: 14,
        taxCategory: "digital-goods",
        existingExternalProductId: null,
        existingExternalPriceMonthlyId: null,
        existingExternalPriceYearlyId: null
      })
    )

    expect(catalog).toEqual({
      provider: "paddle",
      externalProductId: "pro_01jpy",
      externalPriceMonthlyId: "pri_mo_jpy",
      externalPriceYearlyId: "pri_yr_jpy"
    })

    expect(calls.length).toBe(3)
    for (const c of calls) {
      expect(c.url.startsWith(PADDLE_SANDBOX_API_BASE_URL)).toBe(true)
      expect(c.headers["paddle-version"]).toBe(PADDLE_API_VERSION)
    }

    const prodBody = JSON.parse(calls[0]!.body ?? "{}")
    expect(prodBody.tax_category).toBe("digital-goods")
    const moPriceBody = JSON.parse(calls[1]!.body ?? "{}")
    expect(moPriceBody.unit_price).toEqual({ amount: "1000", currency_code: "JPY" })
    expect(moPriceBody.trial_period).toEqual({ interval: "day", frequency: 14 })
    const yrPriceBody = JSON.parse(calls[2]!.body ?? "{}")
    expect(yrPriceBody.unit_price).toEqual({ amount: "10000", currency_code: "JPY" })
  })

  test("recovers 409 customer_already_exists by reactivating archived customer, creates Transaction with custom_data & checkout.url", async () => {
    const { fetchImpl, calls } = makeStubFetch((req) => {
      if (req.url === `${PADDLE_LIVE_API_BASE_URL}/customers` && req.method === "POST") {
        return {
          status: 409,
          body: {
            error: {
              type: "request_error",
              code: "customer_already_exists",
              detail: "customer email conflicts with customer of id ctm_archived_1"
            }
          }
        }
      }
      if (req.url.includes("/customers?email=") && req.method === "GET") {
        return {
          body: {
            data: [{ id: "ctm_archived_1", email: "returning@example.test", status: "archived" }]
          }
        }
      }
      if (req.url === `${PADDLE_LIVE_API_BASE_URL}/customers/ctm_archived_1` && req.method === "PATCH") {
        return {
          body: {
            data: { id: "ctm_archived_1", email: "returning@example.test", status: "active" }
          }
        }
      }
      if (req.url === `${PADDLE_LIVE_API_BASE_URL}/transactions` && req.method === "POST") {
        return {
          body: {
            data: {
              id: "txn_01paddle",
              checkout: { url: `${SITE_URL}/_spooky/checkout?_ptxn=txn_01paddle` }
            }
          }
        }
      }
      return { status: 404, body: {} }
    })

    const liveAdapter = new PaddleBillingPaymentAdapter({
      apiKey: "pdl_live_apikey_123",
      clientToken: "live_123456789012345678901234567",
      fetchImpl
    })

    const checkout = await Effect.runPromise(
      liveAdapter.createCheckoutSession({
        siteId: "site_42",
        siteUrl: SITE_URL,
        memberId: "mem_99",
        externalCustomerId: null,
        customerEmail: "returning@example.test",
        customerName: "Returning Reader",
        externalPriceId: "pri_mo_usd",
        tierId: "tier_pro",
        trialDays: null,
        externalDiscountId: "dsc_launch",
        offerId: "off_launch",
        successUrl: `${SITE_URL}/?checkout=success`,
        cancelUrl: `${SITE_URL}/?checkout=cancel`,
        idempotencyKey: "chk:paddle:1"
      })
    )

    expect(checkout).toEqual({
      provider: "paddle",
      sessionId: "txn_01paddle",
      url: `${SITE_URL}/_spooky/checkout?_ptxn=txn_01paddle`,
      overlayTransactionId: "txn_01paddle",
      clientPublicKey: "live_123456789012345678901234567"
    })

    // Verify exact 4-step sequence: POST /customers (409) -> GET /customers?email=...&status=active,archived -> PATCH reactivate -> POST /transactions
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      "POST /customers",
      "GET /customers",
      "PATCH /customers/ctm_archived_1",
      "POST /transactions"
    ])
    expect(calls[1]!.url).toContain("status=active,archived")
    expect(JSON.parse(calls[2]!.body ?? "{}")).toEqual({ status: "active" })

    const txnBody = JSON.parse(calls[3]!.body ?? "{}")
    expect(txnBody.customer_id).toBe("ctm_archived_1")
    expect(txnBody.discount_id).toBe("dsc_launch")
    expect(txnBody.checkout).toEqual({ url: `${SITE_URL}/_spooky/checkout` })
    expect(txnBody.custom_data).toEqual({
      spooky_site_id: "site_42",
      spooky_member_id: "mem_99",
      spooky_tier_id: "tier_pro",
      spooky_offer_id: "off_launch"
    })
  })

  test("handles Customer Portal sessions, Discounts, and Subscription cancel/resume/switch", async () => {
    const { fetchImpl, calls } = makeStubFetch((req) => {
      if (req.url.endsWith("/customers/ctm_1/portal-sessions") && req.method === "POST") {
        return {
          body: {
            data: {
              id: "cpls_1",
              urls: {
                general: { overview: "https://customer-portal.paddle.com/overview" },
                subscriptions: [{ subscription_id: "sub_p1", url: "https://customer-portal.paddle.com/sub_p1?tok=abc" }]
              }
            }
          }
        }
      }
      if (req.url.endsWith("/subscriptions/sub_p1/cancel") && req.method === "POST") {
        return {
          body: {
            data: {
              id: "sub_p1",
              status: "active",
              scheduled_change: { action: "cancel", effective_at: "2027-01-01T00:00:00Z" },
              current_billing_period: { ends_at: "2027-01-01T00:00:00Z" }
            }
          }
        }
      }
      if (req.url.endsWith("/subscriptions/sub_p1") && req.method === "PATCH") {
        const body = JSON.parse(req.body ?? "{}") as { scheduled_change?: null; items?: unknown[] }
        return {
          body: {
            data: {
              id: "sub_p1",
              status: "active",
              scheduled_change: body.scheduled_change === null ? null : undefined,
              current_billing_period: { ends_at: "2027-01-01T00:00:00Z" }
            }
          }
        }
      }
      if (req.url.endsWith("/discounts") && req.method === "POST") {
        return { body: { data: { id: "dsc_01" } } }
      }
      return { status: 404, body: {} }
    })

    const adapter = new PaddleBillingPaymentAdapter({ apiKey: "pdl_live_apikey_x", fetchImpl })

    const portal = await Effect.runPromise(
      adapter.createBillingPortalSession({
        externalCustomerId: "ctm_1",
        externalSubscriptionIds: ["sub_p1"],
        returnUrl: `${SITE_URL}/`,
        flow: "manage",
        idempotencyKey: "p:1"
      })
    )
    expect(portal).toEqual({
      provider: "paddle",
      url: "https://customer-portal.paddle.com/sub_p1?tok=abc",
      via: "paddle_customer_portal"
    })

    const canceled = await Effect.runPromise(
      adapter.updateSubscription({
        externalSubscriptionId: "sub_p1",
        cancelAtPeriodEnd: true,
        idempotencyKey: "s:cancel"
      })
    )
    expect(canceled.cancelAtPeriodEnd).toBe(true)

    const resumed = await Effect.runPromise(
      adapter.updateSubscription({
        externalSubscriptionId: "sub_p1",
        cancelAtPeriodEnd: false,
        idempotencyKey: "s:resume"
      })
    )
    expect(resumed.cancelAtPeriodEnd).toBe(false)

    const switched = await Effect.runPromise(
      adapter.updateSubscription({
        externalSubscriptionId: "sub_p1",
        newExternalPriceId: "pri_yr_usd",
        prorationMode: "prorate_next_period",
        idempotencyKey: "s:switch"
      })
    )
    expect(switched.status).toBe("active")

    const discount = await Effect.runPromise(
      adapter.createOfferDiscount({
        offerId: "off_p1",
        name: "$5 Off Forever",
        code: "FIVEOFF",
        discountType: "fixed",
        amount: 500,
        currency: "usd",
        duration: "forever",
        durationInMonths: null,
        restrictToPriceIds: ["pri_mo_usd"]
      })
    )
    expect(discount).toEqual({ provider: "paddle", externalDiscountId: "dsc_01" })

    // Verify exact Paddle request bodies
    expect(JSON.parse(calls[1]!.body ?? "{}")).toEqual({ effective_from: "next_billing_period" })
    expect(JSON.parse(calls[2]!.body ?? "{}")).toEqual({ scheduled_change: null })
    expect(JSON.parse(calls[3]!.body ?? "{}")).toEqual({
      items: [{ price_id: "pri_yr_usd", quantity: 1 }],
      proration_billing_mode: "prorated_next_billing_period"
    })
    const discountBody = JSON.parse(calls[4]!.body ?? "{}")
    expect(discountBody.type).toBe("flat")
    expect(discountBody.amount).toBe("500")
    expect(discountBody.currency_code).toBe("USD")
    expect(discountBody.recur).toBe(true)
    expect(discountBody.maximum_recurring_intervals).toBeNull()
    expect(discountBody.restrict_to).toEqual(["pri_mo_usd"])
  })

  test("verifyPaddleWebhookSignature supports multi-h1 key rotation and rejects invalid signatures", async () => {
    const secret = "pdl_ntfset_test_secret"
    const body = JSON.stringify({ event_id: "evt_p1", event_type: "subscription.activated" })
    const now = 1_750_000_000
    const sigHex = toHex(await hmacSha256(new TextEncoder().encode(secret), `${now}:${body}`))

    const rotatedHeader = `ts=${now};h1=0000000000000000000000000000000000000000000000000000000000000000;h1=${sigHex}`
    expect(await verifyPaddleWebhookSignature(body, rotatedHeader, secret, { nowSeconds: now + 5 })).toBe(true)
    expect(await verifyPaddleWebhookSignature(body, rotatedHeader, secret, { nowSeconds: now + 400 })).toBe(false)
    expect(await verifyPaddleWebhookSignature(`${body}!`, rotatedHeader, secret, { nowSeconds: now + 5 })).toBe(false)
  })
})

describe("NoopPaymentLayer", () => {
  test("reports disconnected and fails mutations with NOT_CONFIGURED", async () => {
    const status = await Effect.runPromise(
      Effect.gen(function*() {
        const port = yield* PaymentPort
        return yield* port.getStatus()
      }).pipe(Effect.provide(NoopPaymentLayer))
    )
    expect(status.connected).toBe(false)
    expect(status.provider).toBeNull()

    const failRes = await Effect.runPromise(
      Effect.result(
        Effect.gen(function*() {
          const port = yield* PaymentPort
          return yield* port.createCheckoutSession({
            siteId: "s1",
            siteUrl: SITE_URL,
            memberId: null,
            externalCustomerId: null,
            customerEmail: "a@b.test",
            externalPriceId: "p1",
            tierId: "t1",
            trialDays: null,
            externalDiscountId: null,
            offerId: null,
            successUrl: `${SITE_URL}/ok`,
            cancelUrl: `${SITE_URL}/no`,
            idempotencyKey: "k1"
          })
        })
      ).pipe(Effect.provide(NoopPaymentLayer))
    )
    expect(Result.isFailure(failRes)).toBe(true)
    if (Result.isFailure(failRes)) {
      expect(failRes.failure.kind).toBe("NOT_CONFIGURED")
    }
  })
})

describe("Ghost 6.80 /members/api/* + SQLite Payment Repo + Export Parity", () => {
  const req = (path: string, init?: RequestInit) => new Request(`${SITE_URL}${path}`, init)

  test("degrades gracefully without PaymentPort (backwards compatible)", async () => {
    const { layer } = createTestHarness(SITE_URL)
    const handler = createPhantomHandler({ siteUrl: SITE_URL, title: "Free Only", layer })

    const siteRes = await handler(req("/members/api/site/"))
    expect(siteRes.status).toBe(200)
    const siteJson = (await siteRes.json()) as any
    expect(siteJson.site.paid_members_enabled).toBe(false)
    expect(siteJson.site.payment_provider).toBeNull()

    const chkRes = await handler(
      req("/members/api/create-checkout-session/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ tierId: "tier_pro", cadence: "month" })
      })
    )
    expect(chkRes.status).toBe(503)
  })

  test("full Ghost 6.80 Portal flow with Stripe MockPaymentLayer: integrity token, OTC, checkout, portal, subscription ownership, offers, feedback & exportSiteJson", async () => {
    const harness = createTestHarness(SITE_URL)
    const mockPayment = createMockPaymentAdapter({ provider: "stripe", livemode: false })
    const layer = Layer.merge(harness.layer, mockPayment.layer)

    const handler = createPhantomHandler({
      siteId: "site_stripe_1",
      siteUrl: SITE_URL,
      title: "Paid Press",
      jwtSecret: "test-integrity-secret",
      layer
    })

    // Bootstrap migrations via initial GET /members/api/site/
    const siteRes = await handler(req("/members/api/site/"))
    expect(siteRes.status).toBe(200)
    const siteBody = (await siteRes.json()) as any
    expect(siteBody.site.paid_members_enabled).toBe(true)
    expect(siteBody.site.payment_provider).toBe("stripe")
    expect(siteBody.site.checkout_mode).toBe("redirect")
    expect(siteBody.site.paddle_client_token).toBeNull()

    // Seed paid tiers + offer via repo helpers
    const { proTier, vipTier, launchOffer } = await Effect.runPromise(
      Effect.gen(function*() {
        const pro = yield* createTier({
          name: "Pro",
          type: "paid",
          monthly_price: 900,
          yearly_price: 9000,
          currency: "usd",
          trial_days: 7
        })
        const vip = yield* createTier({
          name: "VIP",
          type: "paid",
          monthly_price: 2500,
          yearly_price: 25000,
          currency: "usd"
        })
        const offer = yield* upsertOffer({
          name: "Launch 20%",
          code: "launch20",
          tier_id: pro.id,
          payment_provider: "stripe",
          external_discount_id: "cpn_launch20",
          cadence: "month",
          discount_type: "percent",
          discount_amount: 20,
          duration: "repeating",
          duration_in_months: 3,
          display_title: "20% off Pro",
          display_description: "First 3 months"
        })
        return { proTier: pro, vipTier: vip, launchOffer: offer }
      }).pipe(Effect.provide(layer))
    )

    // 1. Public offer endpoint
    const offerRes = await handler(req(`/members/api/offers/${launchOffer.id}/`))
    expect(offerRes.status).toBe(200)
    const offerJson = (await offerRes.json()) as any
    expect(offerJson.code).toBe("launch20")
    expect(offerJson.amount).toBe(20)
    expect(offerJson.tier.id).toBe(proTier.id)

    // 2. Integrity token + send-magic-link + OTC verification (with invalid attempt limit)
    const intRes = await handler(req("/members/api/integrity-token/"))
    expect(intRes.status).toBe(200)
    expect(intRes.headers.get("cache-control")).toBe("no-store")
    const integrityToken = await intRes.text()

    const badIntRes = await handler(
      req("/members/api/send-magic-link/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "alice@example.test", integrityToken: "forged.token" })
      })
    )
    expect(badIntRes.status).toBe(401)

    const magicRes = await handler(
      req("/members/api/send-magic-link/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "alice@example.test", name: "Alice", integrityToken })
      })
    )
    expect(magicRes.status).toBe(201)
    const magicJson = (await magicRes.json()) as any
    expect(magicJson.otcRef).toBeTruthy()
    const sentText = harness.spies.sentMails[harness.spies.sentMails.length - 1]!.text ?? ""
    const otcMatch = /Verification code:\s*(\d{6})/.exec(sentText)
    expect(otcMatch).not.toBeNull()
    const otcCode = otcMatch![1]!

    // Wrong OTC fails with 401
    const wrongOtcRes = await handler(
      req("/members/api/verify-otc/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ otc: "000000", otcRef: magicJson.otcRef })
      })
    )
    expect(wrongOtcRes.status).toBe(401)

    // Correct OTC succeeds and sets ghost-members-ssr cookie
    const okOtcRes = await handler(
      req("/members/api/verify-otc/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ otc: otcCode, otcRef: magicJson.otcRef })
      })
    )
    expect(okOtcRes.status).toBe(200)
    const setCookie = okOtcRes.headers.get("set-cookie") ?? ""
    expect(setCookie).toContain(`${MEMBER_SESSION_COOKIE}=`)
    const aliceCookie = setCookie.split(";")[0]!
    const aliceId = ((await okOtcRes.json()) as any).member.id as string

    // Legacy phantom-members-ssr cookie also accepted
    const rawToken = aliceCookie.split("=")[1]!
    const legacyMemberRes = await handler(
      req("/members/api/member/", { headers: { cookie: `${LEGACY_MEMBER_SESSION_COOKIE}=${rawToken}` } })
    )
    expect(legacyMemberRes.status).toBe(200)
    expect(((await legacyMemberRes.json()) as any).email).toBe("alice@example.test")

    // 3. Checkout session (same-origin validation + Ghost Stripe alias + auto catalog sync)
    const crossOriginChk = await handler(
      req("/members/api/create-stripe-checkout-session/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: aliceCookie },
        body: JSON.stringify({
          tierId: proTier.id,
          cadence: "month",
          successUrl: "https://evil.attacker.test/steal"
        })
      })
    )
    expect(crossOriginChk.status).toBe(400)

    const chkRes = await handler(
      req("/members/api/create-stripe-checkout-session/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: aliceCookie },
        body: JSON.stringify({
          tierId: proTier.id,
          cadence: "month",
          offerId: launchOffer.id,
          successUrl: `${SITE_URL}/welcome/`,
          cancelUrl: `${SITE_URL}/pricing/`
        })
      })
    )
    expect(chkRes.status).toBe(200)
    const chkJson = (await chkRes.json()) as any
    expect(chkJson.provider).toBe("stripe")
    expect(chkJson.sessionId).toMatch(/^cs_mock_/)
    expect(chkJson.url).toContain("checkout.stripe.com")
    expect(chkJson.publicKey).toBe("pk_test_mock_000001")

    // Verify catalog persisted in SQLite & exported bit-exact in exportSiteJson
    const { catalogRow, exported } = await Effect.runPromise(
      Effect.gen(function*() {
        const cat = yield* getTierCatalog(proTier.id, "stripe")
        const exp = yield* exportSiteJson(SITE_URL)
        return { catalogRow: cat, exported: exp }
      }).pipe(Effect.provide(layer))
    )
    expect(catalogRow?.external_product_id).toMatch(/^prod_mock_/)
    expect(exported.db[0]!.data.offers.length).toBe(1)
    expect((exported.db[0]!.data as any).stripe_products.length).toBe(1)
    expect((exported.db[0]!.data as any).stripe_prices.length).toBe(2)

    // 4. Create active subscription for Alice + verify another member (Bob) cannot touch it!
    await Effect.runPromise(
      upsertMemberSubscription({
        member_id: aliceId,
        payment_provider: "stripe",
        external_subscription_id: "sub_alice_1",
        external_customer_id: "cus_alice_1",
        external_price_id: catalogRow!.external_price_monthly_id,
        tier_id: proTier.id,
        status: "active",
        cancel_at_period_end: false,
        plan_amount: 900,
        plan_currency: "usd",
        plan_interval: "month",
        card_last4: "4242"
      }).pipe(Effect.provide(layer))
    )

    // Create Bob session
    const bobMagic = await handler(
      req("/members/api/send-magic-link/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "bob@example.test", name: "Bob" })
      })
    )
    const bobOtcRef = ((await bobMagic.json()) as any).otcRef as string
    const bobOtc = /Verification code:\s*(\d{6})/.exec(
      harness.spies.sentMails[harness.spies.sentMails.length - 1]!.text ?? ""
    )![1]!
    const bobAuth = await handler(
      req("/members/api/verify-otc/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ otc: bobOtc, otcRef: bobOtcRef })
      })
    )
    const bobCookie = bobAuth.headers.get("set-cookie")!.split(";")[0]!

    // Bob trying to open update session or cancel Alice's sub -> 403!
    const bobUpdateAttempt = await handler(
      req("/members/api/create-stripe-update-session/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: bobCookie },
        body: JSON.stringify({ subscription_id: "sub_alice_1" })
      })
    )
    expect(bobUpdateAttempt.status).toBe(403)

    const bobCancelAttempt = await handler(
      req("/members/api/subscriptions/sub_alice_1/", {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: bobCookie },
        body: JSON.stringify({ cancel_at_period_end: true })
      })
    )
    expect(bobCancelAttempt.status).toBe(403)

    // Alice opens update session -> 200
    const alicePortal = await handler(
      req("/members/api/create-update-session/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: aliceCookie },
        body: JSON.stringify({ subscription_id: "sub_alice_1", returnUrl: `${SITE_URL}/account/` })
      })
    )
    expect(alicePortal.status).toBe(200)
    expect(((await alicePortal.json()) as any).via).toBe("stripe_billing_portal")

    // Alice cancels, resumes, and switches to VIP yearly
    const cancelRes = await handler(
      req("/members/api/subscriptions/sub_alice_1/", {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: aliceCookie },
        body: JSON.stringify({ cancel_at_period_end: true, cancellation_reason: "Testing" })
      })
    )
    expect(cancelRes.status).toBe(200)
    expect(((await cancelRes.json()) as any).cancel_at_period_end).toBe(true)

    const switchRes = await handler(
      req("/members/api/subscriptions/sub_alice_1/", {
        method: "PUT",
        headers: { "content-type": "application/json", cookie: aliceCookie },
        body: JSON.stringify({ cancel_at_period_end: false, tierId: vipTier.id, cadence: "year" })
      })
    )
    expect(switchRes.status).toBe(200)
    const switchedJson = (await switchRes.json()) as any
    expect(switchedJson.cancel_at_period_end).toBe(false)
    expect(switchedJson.tier.id).toBe(vipTier.id)
    expect(switchedJson.plan.interval).toBe("year")
    expect(switchedJson.plan.amount).toBe(25000)

    // Alice GET /member includes hydrated subscriptions
    const aliceMemberRes = await handler(req("/members/api/member/", { headers: { cookie: aliceCookie } }))
    const aliceMember = (await aliceMemberRes.json()) as any
    expect(aliceMember.subscriptions.length).toBe(1)
    expect(aliceMember.subscriptions[0].default_payment_card_last4).toBe("4242")

    // Feedback endpoint
    const fbRes = await handler(
      req("/members/api/feedback/", {
        method: "POST",
        headers: { "content-type": "application/json", cookie: aliceCookie },
        body: JSON.stringify({ feedback: [{ post_id: "post_1", score: 1 }] })
      })
    )
    expect(fbRes.status).toBe(201)
    expect(((await fbRes.json()) as any).feedback[0].score).toBe(1)

    // Verify repo helpers directly
    const { offersList, foundOffer, subsList } = await Effect.runPromise(
      Effect.gen(function*() {
        return {
          offersList: yield* listOffers({ status: "active" }),
          foundOffer: yield* getOfferById("launch20"),
          subsList: yield* listMemberSubscriptions(aliceId)
        }
      }).pipe(Effect.provide(layer))
    )
    expect(offersList.length).toBe(1)
    expect(foundOffer?.id).toBe(launchOffer.id)
    expect(subsList.length).toBe(1)
    expect(subsList[0]!.tier_id).toBe(vipTier.id)

    // OTC brute-force lockout (5 failed attempts -> 429)
    const lockMagic = await handler(
      req("/members/api/send-magic-link/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "lock@example.test" })
      })
    )
    const lockRef = ((await lockMagic.json()) as any).otcRef as string
    for (let i = 0; i < 4; i++) {
      const r = await handler(
        req("/members/api/verify-otc/", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ otc: "999999", otcRef: lockRef })
        })
      )
      expect(r.status).toBe(401)
    }
    const fifth = await handler(
      req("/members/api/verify-otc/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ otc: "999999", otcRef: lockRef })
      })
    )
    expect(fifth.status).toBe(429)
  })

  test("Paddle MockPaymentLayer exposes Paddle site metadata & overlay transaction checkout via /members/api/*", async () => {
    const harness = createTestHarness(SITE_URL)
    const layer = Layer.merge(
      harness.layer,
      makeMockPaymentLayer({ provider: "paddle", livemode: false })
    )
    const handler = createPhantomHandler({ siteId: "site_paddle_1", siteUrl: SITE_URL, layer })

    const siteRes = await handler(req("/members/api/site/"))
    expect(siteRes.status).toBe(200)
    const siteJson = (await siteRes.json()) as any
    expect(siteJson.site.paid_members_enabled).toBe(true)
    expect(siteJson.site.payment_provider).toBe("paddle")
    expect(siteJson.site.paddle_client_token).toMatch(/^test_mock/)
    expect(siteJson.site.paddle_environment).toBe("sandbox")
    expect(siteJson.site.checkout_mode).toBe("overlay_or_redirect")

    const tier = await Effect.runPromise(
      Effect.gen(function*() {
        const t = yield* createTier({
          name: "Toolkit",
          type: "paid",
          monthly_price: 1500,
          yearly_price: 15000,
          currency: "usd"
        })
        yield* upsertTierCatalog({
          tier_id: t.id,
          payment_provider: "paddle",
          external_product_id: "pro_toolkit",
          external_price_monthly_id: "pri_toolkit_mo",
          external_price_yearly_id: "pri_toolkit_yr",
          tax_category: "saas"
        })
        return t
      }).pipe(Effect.provide(layer))
    )

    const chkRes = await handler(
      req("/members/api/create-checkout-session/", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tierId: tier.id,
          cadence: "month",
          customerEmail: "buyer@example.test"
        })
      })
    )
    expect(chkRes.status).toBe(200)
    const chkJson = (await chkRes.json()) as any
    expect(chkJson.provider).toBe("paddle")
    expect(chkJson.transactionId).toMatch(/^txn_mock_/)
    expect(chkJson.clientToken).toMatch(/^test_mock/)
    expect(chkJson.url).toContain("/_spooky/checkout?_ptxn=txn_mock_")
  })
})

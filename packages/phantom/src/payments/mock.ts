import { Effect, Layer } from "effect"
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
  type PaymentProvider,
  type PaymentProviderStatus,
  type SubscriptionStatus,
  type SyncTierCatalogInput,
  type SyncTierCatalogResult,
  type UpdateSubscriptionInput,
  type UpdateSubscriptionResult
} from "../ports/index.ts"

export interface MockPaymentOptions {
  readonly provider?: PaymentProvider
  readonly livemode?: boolean
  readonly clientPublicKey?: string | null
  readonly defaultCurrency?: string
  readonly checkoutReady?: boolean
}

export interface MockPaymentState {
  readonly provider: PaymentProvider
  readonly products: Map<string, { readonly tierId: string; readonly name: string; readonly currency: string }>
  readonly prices: Map<string, { readonly productId: string; readonly interval: "month" | "year"; readonly amount: number }>
  readonly discounts: Map<string, CreateOfferDiscountInput>
  readonly checkouts: Array<{ readonly input: CreateCheckoutSessionInput; readonly result: CreateCheckoutSessionResult }>
  readonly portalSessions: Array<{
    readonly input: CreateBillingPortalSessionInput
    readonly result: CreateBillingPortalSessionResult
  }>
  readonly subscriptions: Map<
    string,
    {
      status: SubscriptionStatus
      cancelAtPeriodEnd: boolean
      priceId: string | null
      currentPeriodEnd: string
      cancellationReason: string | null
    }
  >
}

export const createMockPaymentAdapter = (
  opts?: MockPaymentOptions
): {
  readonly adapter: PaymentPortShape
  readonly layer: Layer.Layer<PaymentPort>
  readonly state: MockPaymentState
} => {
  const provider: PaymentProvider = opts?.provider ?? "stripe"
  const livemode = opts?.livemode ?? false
  const clientPublicKey =
    opts?.clientPublicKey !== undefined
      ? opts.clientPublicKey
      : livemode
        ? "pk_live_mock_000001"
        : "pk_test_mock_000001"
  const defaultCurrency = (opts?.defaultCurrency ?? "usd").toLowerCase()
  const checkoutReady = opts?.checkoutReady ?? true

  let seq = 0
  const nextId = (prefix: string): string => {
    seq += 1
    return `${prefix}_mock_${String(seq).padStart(4, "0")}`
  }

  const state: MockPaymentState = {
    provider,
    products: new Map(),
    prices: new Map(),
    discounts: new Map(),
    checkouts: [],
    portalSessions: [],
    subscriptions: new Map()
  }

  const adapter: PaymentPortShape = {
    getStatus: () =>
      Effect.succeed({
        provider,
        connected: true,
        livemode,
        clientPublicKey,
        defaultCurrency,
        checkoutReady,
        checkoutMode: "redirect"
      } satisfies PaymentProviderStatus),

    syncTierCatalog: (input: SyncTierCatalogInput) =>
      Effect.sync(() => {
        const externalProductId = input.existingExternalProductId ?? nextId("prod")
        state.products.set(externalProductId, {
          tierId: input.tierId,
          name: input.name,
          currency: input.currency
        })

        let externalPriceMonthlyId: string | null = null
        if (input.monthlyPriceCents !== null && input.monthlyPriceCents > 0) {
          externalPriceMonthlyId = input.existingExternalPriceMonthlyId ?? nextId("price")
          state.prices.set(externalPriceMonthlyId, {
            productId: externalProductId,
            interval: "month",
            amount: input.monthlyPriceCents
          })
        }

        let externalPriceYearlyId: string | null = null
        if (input.yearlyPriceCents !== null && input.yearlyPriceCents > 0) {
          externalPriceYearlyId = input.existingExternalPriceYearlyId ?? nextId("price")
          state.prices.set(externalPriceYearlyId, {
            productId: externalProductId,
            interval: "year",
            amount: input.yearlyPriceCents
          })
        }

        return {
          provider,
          externalProductId,
          externalPriceMonthlyId,
          externalPriceYearlyId
        } satisfies SyncTierCatalogResult
      }),

    createOfferDiscount: (input: CreateOfferDiscountInput) =>
      Effect.sync(() => {
        const externalDiscountId = nextId("cpn")
        state.discounts.set(externalDiscountId, input)
        return {
          provider,
          externalDiscountId
        } satisfies CreateOfferDiscountResult
      }),

    createCheckoutSession: (input: CreateCheckoutSessionInput) =>
      Effect.sync(() => {
        const sessionId = nextId("cs")
        const url = `https://checkout.stripe.com/c/pay/${encodeURIComponent(sessionId)}`

        const result: CreateCheckoutSessionResult = {
          provider,
          sessionId,
          url,
          clientPublicKey
        }
        state.checkouts.push({ input, result })
        return result
      }),

    createBillingPortalSession: (input: CreateBillingPortalSessionInput) =>
      Effect.sync(() => {
        const portalId = nextId("bps")
        const result: CreateBillingPortalSessionResult = {
          provider,
          url: `https://billing.stripe.com/p/session/${portalId}`,
          via: "stripe_billing_portal"
        }
        state.portalSessions.push({ input, result })
        return result
      }),

    updateSubscription: (input: UpdateSubscriptionInput) =>
      Effect.sync(() => {
        const existing = state.subscriptions.get(input.externalSubscriptionId) ?? {
          status: "active" as SubscriptionStatus,
          cancelAtPeriodEnd: false,
          priceId: null,
          currentPeriodEnd: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          cancellationReason: null
        }
        if (input.cancelAtPeriodEnd !== undefined) {
          existing.cancelAtPeriodEnd = input.cancelAtPeriodEnd
        }
        if (input.cancellationReason !== undefined) {
          existing.cancellationReason = input.cancellationReason
        }
        if (input.newExternalPriceId) {
          existing.priceId = input.newExternalPriceId
        }
        state.subscriptions.set(input.externalSubscriptionId, existing)

        return {
          provider,
          externalSubscriptionId: input.externalSubscriptionId,
          status: existing.status,
          cancelAtPeriodEnd: existing.cancelAtPeriodEnd,
          currentPeriodEnd: existing.currentPeriodEnd
        } satisfies UpdateSubscriptionResult
      })
  }

  return {
    adapter,
    layer: Layer.succeed(PaymentPort, adapter),
    state
  }
}

export const makeMockPaymentLayer = (opts?: MockPaymentOptions): Layer.Layer<PaymentPort> =>
  createMockPaymentAdapter(opts).layer

const notConfiguredError = () =>
  Effect.fail(
    new PaymentError({
      kind: "NOT_CONFIGURED",
      message: "Payment provider is not configured for this site"
    })
  )

export const NoopPaymentAdapter: PaymentPortShape = {
  getStatus: () =>
    Effect.succeed({
      provider: null,
      connected: false,
      livemode: false,
      clientPublicKey: null,
      defaultCurrency: null,
      checkoutReady: false,
      checkoutMode: "redirect"
    }),
  syncTierCatalog: () => notConfiguredError(),
  createOfferDiscount: () => notConfiguredError(),
  createCheckoutSession: () => notConfiguredError(),
  createBillingPortalSession: () => notConfiguredError(),
  updateSubscription: () => notConfiguredError()
}

export const NoopPaymentLayer: Layer.Layer<PaymentPort> = Layer.succeed(PaymentPort, NoopPaymentAdapter)

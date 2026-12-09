import { Context, Data, type Effect } from "effect"

export class PortError extends Data.TaggedError("PortError")<{
  readonly kind: "NOT_FOUND" | "CONFLICT" | "QUOTA_EXCEEDED" | "IO_ERROR" | "VALIDATION_ERROR"
  readonly message: string
}> {}

export interface TextColumnCodecShape {
  readonly encode: (namespace: string, utf8: string) => Effect.Effect<Uint8Array | string, PortError>
  readonly decode: (raw: Uint8Array | string | null) => Effect.Effect<string | null, PortError>
}
export class TextColumnCodec extends Context.Service<TextColumnCodec, TextColumnCodecShape>()(
  "@spookysh/phantom/ports/TextColumnCodec"
) {}

export interface RevisionEntry {
  readonly revisionId: string
  readonly entityType: string
  readonly entityId: string
  readonly authorId: string | null
  readonly title: string
  readonly sourcePayload: string
  readonly createdAt: string
}
export interface RevisionStoreShape {
  readonly append: (entry: Omit<RevisionEntry, "revisionId">) => Effect.Effect<RevisionEntry, PortError>
  readonly list: (
    entityType: string,
    entityId: string,
    limit: number
  ) => Effect.Effect<ReadonlyArray<Omit<RevisionEntry, "sourcePayload">>, PortError>
  readonly get: (entityType: string, entityId: string, revisionId: string) => Effect.Effect<RevisionEntry, PortError>
}
export class RevisionStore extends Context.Service<RevisionStore, RevisionStoreShape>()(
  "@spookysh/phantom/ports/RevisionStore"
) {}

export interface BlobStoreShape {
  readonly put: (
    key: string,
    bytes: Uint8Array | ReadableStream<Uint8Array>,
    opts: { readonly contentType: string; readonly cacheControl?: string }
  ) => Effect.Effect<{ readonly publicUrl: string; readonly byteSize: number }, PortError>
  readonly get: (
    key: string
  ) => Effect.Effect<{ readonly stream: ReadableStream<Uint8Array>; readonly contentType: string; readonly byteSize: number } | null, PortError>
  readonly delete: (key: string) => Effect.Effect<void, PortError>
}
export class BlobStore extends Context.Service<BlobStore, BlobStoreShape>()("@spookysh/phantom/ports/BlobStore") {}

export interface KvStoreShape {
  readonly get: (key: string) => Effect.Effect<string | null, PortError>
  readonly set: (key: string, value: string, ttlSeconds?: number) => Effect.Effect<void, PortError>
  readonly delete: (key: string) => Effect.Effect<void, PortError>
}
export class KvStore extends Context.Service<KvStore, KvStoreShape>()("@spookysh/phantom/ports/KvStore") {}

export interface SearchDocument {
  readonly id: string
  readonly entityType: string
  readonly slug: string
  readonly urlPath: string
  readonly title: string
  readonly excerpt: string
  readonly plaintext: string
  readonly taxonomySlugs: ReadonlyArray<string>
  readonly locale: string | null
  readonly publishedAt: string | null
}
export interface SearchHit {
  readonly id: string
  readonly entityType: string
  readonly title: string
  readonly urlPath: string
  readonly snippet: string
  readonly score: number
}
export interface SearchPortShape {
  readonly upsertDocuments: (docs: ReadonlyArray<SearchDocument>) => Effect.Effect<void, PortError>
  readonly deleteDocuments: (ids: ReadonlyArray<string>) => Effect.Effect<void, PortError>
  readonly query: (q: {
    readonly text: string
    readonly entityTypes?: ReadonlyArray<string>
    readonly locale?: string
    readonly limit: number
  }) => Effect.Effect<ReadonlyArray<SearchHit>, PortError>
  readonly rebuildAll: (docs: ReadonlyArray<SearchDocument>) => Effect.Effect<void, PortError>
}
export class SearchPort extends Context.Service<SearchPort, SearchPortShape>()("@spookysh/phantom/ports/SearchPort") {}

export type CommentModerationStatus = "approved" | "pending" | "spam" | "trash"

export interface CanonicalComment {
  readonly id: string
  readonly postId: string
  readonly parentId: string | null
  readonly authorName: string
  readonly authorEmail: string
  readonly authorUrl: string | null
  readonly memberOrUserId: string | null
  readonly contentHtml: string
  readonly contentRaw: string
  readonly status: CommentModerationStatus
  readonly createdAt: string
}
export interface CommentPortShape {
  readonly listForPost: (
    postId: string,
    opts?: { readonly includePending?: boolean }
  ) => Effect.Effect<ReadonlyArray<CanonicalComment>, PortError>
  readonly listGlobalModeration: (opts: {
    readonly status?: CommentModerationStatus
    readonly limit: number
    readonly cursor?: string
  }) => Effect.Effect<
    {
      readonly items: ReadonlyArray<CanonicalComment>
      readonly counts: Record<CommentModerationStatus, number>
      readonly nextCursor: string | null
    },
    PortError
  >
  readonly create: (input: Omit<CanonicalComment, "id" | "createdAt">) => Effect.Effect<CanonicalComment, PortError>
  readonly moderate: (commentId: string, status: CommentModerationStatus) => Effect.Effect<CanonicalComment, PortError>
  readonly delete: (commentId: string) => Effect.Effect<void, PortError>
}
export class CommentPort extends Context.Service<CommentPort, CommentPortShape>()("@spookysh/phantom/ports/CommentPort") {}

export type PaymentProvider = "stripe" | "paddle"

export type SubscriptionStatus =
  | "active"
  | "trialing"
  | "past_due"
  | "paused"
  | "canceled"
  | "unpaid"
  | "incomplete"

export interface MemberSubscriptionView {
  readonly id: string
  readonly paymentProvider: PaymentProvider
  readonly externalSubscriptionId: string
  readonly externalCustomerId: string
  readonly externalPriceId: string | null
  readonly tierId: string | null
  readonly status: SubscriptionStatus
  readonly cancelAtPeriodEnd: boolean
  readonly currentPeriodStart: string | null
  readonly currentPeriodEnd: string | null
  readonly trialStartAt: string | null
  readonly trialEndAt: string | null
  readonly planAmount: number
  readonly planCurrency: string
  readonly planInterval: "month" | "year"
  readonly cardLast4: string | null
  readonly updatedAt: string
}

export interface AudienceMemberRecord {
  readonly id: string
  readonly email: string
  readonly name: string | null
  readonly status: "free" | "paid" | "comped" | "unsubscribed" | "blocked"
  readonly labels: ReadonlyArray<string>
  readonly tierIds: ReadonlyArray<string>
  readonly newsletterIds: ReadonlyArray<string>
  readonly createdAt: string
  readonly paymentProvider?: PaymentProvider | null
  readonly externalCustomerId?: string | null
  readonly stripeCustomerId?: string | null
  readonly subscriptions?: ReadonlyArray<MemberSubscriptionView>
}
export interface AudiencePortShape {
  readonly findByEmail: (email: string) => Effect.Effect<AudienceMemberRecord | null, PortError>
  readonly getById: (id: string) => Effect.Effect<AudienceMemberRecord | null, PortError>
  readonly upsert: (
    input: Partial<AudienceMemberRecord> & { readonly email: string }
  ) => Effect.Effect<AudienceMemberRecord, PortError>
  readonly delete: (id: string) => Effect.Effect<void, PortError>
  readonly list: (opts: {
    readonly status?: AudienceMemberRecord["status"]
    readonly limit: number
    readonly cursor?: string
  }) => Effect.Effect<
    { readonly items: ReadonlyArray<AudienceMemberRecord>; readonly total: number; readonly nextCursor: string | null },
    PortError
  >
}
export class AudiencePort extends Context.Service<AudiencePort, AudiencePortShape>()(
  "@spookysh/phantom/ports/AudiencePort"
) {}

export interface ExtensionStoragePortShape {
  readonly kvGet: (extSlug: string, key: string) => Effect.Effect<Uint8Array | null, PortError>
  readonly kvSet: (extSlug: string, key: string, value: Uint8Array) => Effect.Effect<void, PortError>
  readonly kvDelete: (extSlug: string, key: string) => Effect.Effect<void, PortError>
  readonly kvList: (extSlug: string, prefix: string, limit: number) => Effect.Effect<ReadonlyArray<string>, PortError>
  readonly verifyWasmBinary?: (
    extSlug: string,
    wasmBytes: Uint8Array,
    sealMeta: Record<string, string>
  ) => Effect.Effect<void, PortError>
}
export class ExtensionStoragePort extends Context.Service<ExtensionStoragePort, ExtensionStoragePortShape>()(
  "@spookysh/phantom/ports/ExtensionStoragePort"
) {}

export interface MailPortShape {
  readonly sendTransactional: (msg: {
    readonly to: string
    readonly fromName?: string
    readonly replyTo?: string
    readonly subject: string
    readonly html: string
    readonly text?: string
    readonly tags?: ReadonlyArray<string>
  }) => Effect.Effect<{ readonly messageId: string }, PortError>
  readonly dispatchBulkCampaign?: (
    campaignId: string,
    batch: ReadonlyArray<{
      readonly recipientEmail: string
      readonly renderedHtml: string
      readonly unsubscribeUrl: string
    }>
  ) => Effect.Effect<{ readonly queued: number }, PortError>
}
export class MailPort extends Context.Service<MailPort, MailPortShape>()("@spookysh/phantom/ports/MailPort") {}

export interface RouteLifecycleHookShape {
  readonly onPublicRoutesChanged: (summary: {
    readonly publishedPaths: ReadonlyArray<string>
    readonly redirects: ReadonlyArray<{ readonly from: string; readonly to: string; readonly permanent: boolean }>
  }) => Effect.Effect<void, never>
}
export class RouteLifecycleHook extends Context.Service<RouteLifecycleHook, RouteLifecycleHookShape>()(
  "@spookysh/phantom/ports/RouteLifecycleHook"
) {}

export class PaymentError extends Data.TaggedError("PaymentError")<{
  readonly kind:
    | "NOT_CONFIGURED"
    | "UNAUTHORIZED"
    | "VALIDATION_ERROR"
    | "STAGING_BLOCKED"
    | "DOMAIN_NOT_APPROVED"
    | "PROVIDER_ERROR"
    | "RATE_LIMITED"
  readonly provider?: PaymentProvider
  readonly message: string
  readonly providerCode?: string
}> {}

export type PaymentDomainApprovalStatus =
  | "approved"
  | "pending_review"
  | "in_review"
  | "action_required"
  | "rejected"
  | "not_submitted"

export interface PaymentProviderStatus {
  readonly provider: PaymentProvider | null
  readonly connected: boolean
  readonly livemode: boolean
  /** Stripe publishable key (pk_...) or Paddle client-side token (live_.../test_...) */
  readonly clientPublicKey: string | null
  readonly defaultCurrency: string | null
  /** Ready to accept live payments (Stripe charges_enabled; Paddle domain approved) */
  readonly checkoutReady: boolean
  /** Paddle-specific domain approval status; always "approved" for Stripe */
  readonly domainApprovalStatus: PaymentDomainApprovalStatus
  /** Checkout UX capability advertised to Portal */
  readonly checkoutMode: "redirect" | "overlay_or_redirect"
}

export interface SyncTierCatalogInput {
  readonly tierId: string
  readonly siteId?: string
  readonly name: string
  readonly description: string | null
  readonly currency: string
  readonly monthlyPriceCents: number | null
  readonly yearlyPriceCents: number | null
  readonly trialDays: number
  /** Paddle tax category (e.g. "saas" | "digital-goods" | "ebooks"); ignored by Stripe */
  readonly taxCategory?: string | null
  readonly existingExternalProductId: string | null
  readonly existingExternalPriceMonthlyId: string | null
  readonly existingExternalPriceYearlyId: string | null
}

export interface SyncTierCatalogResult {
  readonly provider: PaymentProvider
  readonly externalProductId: string
  readonly externalPriceMonthlyId: string | null
  readonly externalPriceYearlyId: string | null
}

export interface CreateOfferDiscountInput {
  readonly offerId: string
  readonly siteId?: string
  readonly name: string
  readonly code: string
  readonly discountType: "percent" | "fixed" | "trial"
  readonly amount: number
  readonly currency: string | null
  readonly duration: "once" | "repeating" | "forever"
  readonly durationInMonths: number | null
  readonly restrictToPriceIds?: ReadonlyArray<string>
}

export interface CreateOfferDiscountResult {
  readonly provider: PaymentProvider
  readonly externalDiscountId: string
}

export interface CreateCheckoutSessionInput {
  readonly siteId: string
  readonly siteUrl: string
  readonly memberId: string | null
  readonly externalCustomerId: string | null
  readonly customerEmail: string | null
  readonly customerName?: string | null
  readonly externalPriceId: string
  readonly tierId: string
  readonly trialDays: number | null
  readonly externalDiscountId: string | null
  readonly offerId: string | null
  readonly successUrl: string
  readonly cancelUrl: string
  readonly idempotencyKey: string
}

export interface CreateCheckoutSessionResult {
  readonly provider: PaymentProvider
  /** Stripe Checkout Session ID (cs_...) or Paddle Transaction ID (txn_...) */
  readonly sessionId: string
  /** Always populated: Stripe hosted URL OR https://<site>/_spooky/checkout?_ptxn=txn_... */
  readonly url: string
  /** Populated for Paddle overlay checkout (txn_...) */
  readonly overlayTransactionId?: string
  /** Public client token (Paddle live_/test_ or Stripe pk_) */
  readonly clientPublicKey?: string | null
}

export interface CreateBillingPortalSessionInput {
  readonly externalCustomerId: string
  readonly externalSubscriptionIds?: ReadonlyArray<string>
  readonly returnUrl: string
  readonly flow: "manage" | "payment_method_update"
  readonly idempotencyKey: string
}

export interface CreateBillingPortalSessionResult {
  readonly provider: PaymentProvider
  readonly url: string
  readonly via: "stripe_billing_portal" | "stripe_setup_checkout" | "paddle_customer_portal"
}

export interface UpdateSubscriptionInput {
  readonly externalSubscriptionId: string
  readonly cancelAtPeriodEnd?: boolean
  readonly cancellationReason?: string | null
  readonly newExternalPriceId?: string
  readonly prorationMode?: "prorate_immediately" | "prorate_next_period" | "none"
  readonly idempotencyKey: string
}

export interface UpdateSubscriptionResult {
  readonly provider: PaymentProvider
  readonly externalSubscriptionId: string
  readonly status: SubscriptionStatus
  readonly cancelAtPeriodEnd: boolean
  readonly currentPeriodEnd: string | null
}

export interface PaymentPortShape {
  readonly getStatus: () => Effect.Effect<PaymentProviderStatus, PaymentError>
  readonly syncTierCatalog: (input: SyncTierCatalogInput) => Effect.Effect<SyncTierCatalogResult, PaymentError>
  readonly createOfferDiscount: (
    input: CreateOfferDiscountInput
  ) => Effect.Effect<CreateOfferDiscountResult, PaymentError>
  readonly createCheckoutSession: (
    input: CreateCheckoutSessionInput
  ) => Effect.Effect<CreateCheckoutSessionResult, PaymentError>
  readonly createBillingPortalSession: (
    input: CreateBillingPortalSessionInput
  ) => Effect.Effect<CreateBillingPortalSessionResult, PaymentError>
  readonly updateSubscription: (
    input: UpdateSubscriptionInput
  ) => Effect.Effect<UpdateSubscriptionResult, PaymentError>
}

export class PaymentPort extends Context.Service<PaymentPort, PaymentPortShape>()(
  "@spookysh/phantom/ports/PaymentPort"
) {}

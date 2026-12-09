import type { Layer } from "effect"
import type { SqlClient } from "effect/sql"
import { escapeHtml, escapeXml, nowIso, slugify as coreSlugify } from "./utils.ts"
import type {
  AudiencePort,
  BlobStore,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  PaymentProvider,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  TextColumnCodec
} from "./ports/index.ts"

export type PhantomPorts =
  | SqlClient.SqlClient
  | TextColumnCodec
  | RevisionStore
  | BlobStore
  | KvStore
  | SearchPort
  | CommentPort
  | AudiencePort
  | ExtensionStoragePort
  | MailPort
  | RouteLifecycleHook

export interface PhantomHandlerOptions {
  readonly siteId?: string
  readonly siteUrl: string
  readonly adminEmail?: string
  readonly adminPassword?: string
  readonly adminName?: string
  readonly title?: string
  readonly jwtSecret?: string
  readonly layer: Layer.Layer<PhantomPorts, any, never>
}

export interface PhantomPostRow {
  readonly id: string
  readonly uuid: string
  readonly title: string
  readonly slug: string
  readonly mobiledoc: string | null
  readonly lexical: string | null
  readonly html: string | null
  readonly plaintext: string | null
  readonly feature_image: string | null
  readonly featured: number
  readonly type: "post" | "page"
  readonly status: "draft" | "published" | "scheduled" | "sent"
  readonly locale: string | null
  readonly visibility: "public" | "members" | "paid" | "tiers"
  readonly email_recipient_filter: string
  readonly custom_excerpt: string | null
  readonly codeinjection_head: string | null
  readonly codeinjection_foot: string | null
  readonly custom_template: string | null
  readonly canonical_url: string | null
  readonly newsletter_id: string | null
  readonly email_only: number
  readonly tier_ids: string | null
  readonly created_at: string
  readonly updated_at: string
  readonly published_at: string | null
}

export interface PhantomPostMetaRow {
  readonly id: string
  readonly post_id: string
  readonly og_image: string | null
  readonly og_title: string | null
  readonly og_description: string | null
  readonly twitter_image: string | null
  readonly twitter_title: string | null
  readonly twitter_description: string | null
  readonly meta_title: string | null
  readonly meta_description: string | null
  readonly feature_image_alt: string | null
  readonly feature_image_caption: string | null
  readonly email_subject: string | null
}

export interface PhantomTagRow {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly description: string | null
  readonly feature_image: string | null
  readonly visibility: string
  readonly meta_title: string | null
  readonly meta_description: string | null
  readonly accent_color: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomUserRow {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly email: string
  readonly password_hash: string
  readonly profile_image: string | null
  readonly cover_image: string | null
  readonly bio: string | null
  readonly website: string | null
  readonly location: string | null
  readonly status: string
  readonly role_id: string
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomRoleRow {
  readonly id: string
  readonly name: string
  readonly description: string
}

export interface PhantomSettingRow {
  readonly id: string
  readonly key: string
  readonly value: string | null
  readonly group_name: string
  readonly type: string
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomProductRow {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly description: string | null
  readonly type: "free" | "paid"
  readonly active: number
  readonly visibility: string
  readonly monthly_price: number | null
  readonly yearly_price: number | null
  readonly currency: string | null
  readonly welcome_page_url: string | null
  readonly trial_days?: number
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomBenefitRow {
  readonly id: string
  readonly product_id: string
  readonly name: string
  readonly slug: string
  readonly sort_order: number
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomPaymentTierCatalogRow {
  readonly tier_id: string
  readonly payment_provider: PaymentProvider
  readonly external_product_id: string
  readonly external_price_monthly_id: string | null
  readonly external_price_yearly_id: string | null
  readonly tax_category: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomOfferRow {
  readonly id: string
  readonly name: string
  readonly code: string
  readonly tier_id: string
  readonly payment_provider: PaymentProvider
  readonly external_discount_id: string | null
  readonly cadence: "month" | "year"
  readonly currency: string | null
  readonly discount_type: "percent" | "fixed" | "trial"
  readonly discount_amount: number
  readonly duration: "once" | "repeating" | "forever" | "trial"
  readonly duration_in_months: number | null
  readonly display_title: string | null
  readonly display_description: string | null
  readonly status: "active" | "archived"
  readonly redemption_count: number
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomMemberSubscriptionRow {
  readonly id: string
  readonly member_id: string
  readonly payment_provider: PaymentProvider
  readonly external_subscription_id: string
  readonly external_customer_id: string
  readonly external_price_id: string | null
  readonly tier_id: string | null
  readonly status: "active" | "trialing" | "past_due" | "paused" | "canceled" | "unpaid" | "incomplete"
  readonly cancel_at_period_end: number
  readonly current_period_start: string | null
  readonly current_period_end: string | null
  readonly trial_start_at: string | null
  readonly trial_end_at: string | null
  readonly plan_amount: number
  readonly plan_currency: string
  readonly plan_interval: "month" | "year"
  readonly card_last4: string | null
  readonly updated_at: string
}

export interface PhantomMemberFeedbackRow {
  readonly id: string
  readonly member_id: string
  readonly post_id: string
  readonly score: number
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomNewsletterRow {
  readonly id: string
  readonly uuid: string
  readonly name: string
  readonly description: string | null
  readonly slug: string
  readonly sender_name: string | null
  readonly sender_email: string | null
  readonly status: string
  readonly visibility: string
  readonly subscribe_on_signup: number
  readonly sort_order: number
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomApiKeyRow {
  readonly id: string
  readonly type: "content" | "admin"
  readonly secret: string
  readonly role_id: string | null
  readonly label: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomWebhookRow {
  readonly id: string
  readonly event: string
  readonly target_url: string
  readonly name: string | null
  readonly secret: string | null
  readonly status: string
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomSnippetRow {
  readonly id: string
  readonly name: string
  readonly mobiledoc: string | null
  readonly lexical: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomRedirectRow {
  readonly id: string
  readonly from_path: string
  readonly to_path: string
  readonly permanent: number
  readonly created_at: string
}

export interface PhantomMediaRow {
  readonly id: string
  readonly storage_key: string
  readonly public_url: string
  readonly filename: string
  readonly mime_type: string
  readonly byte_size: number
  readonly width: number | null
  readonly height: number | null
  readonly alt_text: string | null
  readonly caption: string | null
  readonly sha256: string | null
  readonly created_at: string
}

export interface PhantomThemeRow {
  readonly name: string
  readonly version: string
  readonly active: number
  readonly is_builtin: number
  readonly files_json: string
  readonly package_json: string
  readonly validation_json: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface PhantomPostHydrated {
  readonly id: string
  readonly uuid: string
  readonly title: string
  readonly slug: string
  readonly mobiledoc: string | null
  readonly lexical: string | null
  readonly html: string
  readonly plaintext: string
  readonly feature_image: string | null
  readonly feature_image_alt: string | null
  readonly feature_image_caption: string | null
  readonly featured: boolean
  readonly type: "post" | "page"
  readonly status: "draft" | "published" | "scheduled" | "sent"
  readonly locale: string | null
  readonly visibility: "public" | "members" | "paid" | "tiers"
  readonly email_recipient_filter: string
  readonly custom_excerpt: string | null
  readonly excerpt: string
  readonly codeinjection_head: string | null
  readonly codeinjection_foot: string | null
  readonly custom_template: string | null
  readonly canonical_url: string | null
  readonly newsletter_id: string | null
  readonly email_only: boolean
  readonly tier_ids: ReadonlyArray<string>
  readonly meta_title: string | null
  readonly meta_description: string | null
  readonly og_image: string | null
  readonly og_title: string | null
  readonly og_description: string | null
  readonly twitter_image: string | null
  readonly twitter_title: string | null
  readonly twitter_description: string | null
  readonly reading_time: number
  readonly access?: boolean
  readonly comments?: boolean
  readonly url: string
  readonly created_at: string
  readonly updated_at: string
  readonly published_at: string | null
  readonly tags: ReadonlyArray<PhantomTagApi>
  readonly primary_tag: PhantomTagApi | null
  readonly authors: ReadonlyArray<PhantomAuthorApi>
  readonly primary_author: PhantomAuthorApi | null
  readonly translation_group_id: string | null
}

export interface PhantomTagApi {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly description: string | null
  readonly feature_image: string | null
  readonly visibility: string
  readonly meta_title: string | null
  readonly meta_description: string | null
  readonly accent_color: string | null
  readonly url: string
  readonly count?: { readonly posts: number }
}

export interface PhantomAuthorApi {
  readonly id: string
  readonly name: string
  readonly slug: string
  readonly email?: string
  readonly profile_image: string | null
  readonly cover_image: string | null
  readonly bio: string | null
  readonly website: string | null
  readonly location: string | null
  readonly status?: string
  readonly roles?: ReadonlyArray<PhantomRoleRow>
  readonly url: string
  readonly count?: { readonly posts: number }
}

export const PHANTOM_VERSION = "6.80.0"

export { escapeHtml, escapeXml, nowIso }

export const slugify = (input: string): string => coreSlugify(input, { fallback: "untitled" })

export const normalizeSiteUrl = (url: string): string => url.replace(/\/+$/, "")

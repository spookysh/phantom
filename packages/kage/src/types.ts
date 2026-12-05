import type { Layer } from "effect"
import type { SqlClient } from "effect/sql"
import type {
  AudiencePort,
  BlobStore,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  TextColumnCodec
} from "@spookysh/core/ports"

export type KagePorts =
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

export interface KageHandlerOptions {
  readonly siteId?: string
  readonly siteUrl: string
  readonly adminEmail?: string
  readonly adminPassword?: string
  readonly adminName?: string
  readonly title?: string
  readonly jwtSecret?: string
  readonly layer: Layer.Layer<KagePorts, any, never>
}

export interface KagePostRow {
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

export interface KagePostMetaRow {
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

export interface KageTagRow {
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

export interface KageUserRow {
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

export interface KageRoleRow {
  readonly id: string
  readonly name: string
  readonly description: string
}

export interface KageSettingRow {
  readonly id: string
  readonly key: string
  readonly value: string | null
  readonly group_name: string
  readonly type: string
  readonly created_at: string
  readonly updated_at: string
}

export interface KageProductRow {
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
  readonly created_at: string
  readonly updated_at: string
}

export interface KageNewsletterRow {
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

export interface KageApiKeyRow {
  readonly id: string
  readonly type: "content" | "admin"
  readonly secret: string
  readonly role_id: string | null
  readonly label: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface KageWebhookRow {
  readonly id: string
  readonly event: string
  readonly target_url: string
  readonly name: string | null
  readonly secret: string | null
  readonly status: string
  readonly created_at: string
  readonly updated_at: string
}

export interface KageSnippetRow {
  readonly id: string
  readonly name: string
  readonly mobiledoc: string | null
  readonly lexical: string | null
  readonly created_at: string
  readonly updated_at: string
}

export interface KageRedirectRow {
  readonly id: string
  readonly from_path: string
  readonly to_path: string
  readonly permanent: number
  readonly created_at: string
}

export interface KageMediaRow {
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

export interface KageThemeRow {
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

export interface KagePostHydrated {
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
  readonly url: string
  readonly created_at: string
  readonly updated_at: string
  readonly published_at: string | null
  readonly tags: ReadonlyArray<KageTagApi>
  readonly primary_tag: KageTagApi | null
  readonly authors: ReadonlyArray<KageAuthorApi>
  readonly primary_author: KageAuthorApi | null
  readonly translation_group_id: string | null
}

export interface KageTagApi {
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

export interface KageAuthorApi {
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
  readonly roles?: ReadonlyArray<KageRoleRow>
  readonly url: string
  readonly count?: { readonly posts: number }
}

export const KAGE_VERSION = "6.80.0"

export const nowIso = (): string => new Date().toISOString()

export const slugify = (input: string): string => {
  const cleaned = input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
  return cleaned || "untitled"
}

export const escapeHtml = (input: string): string =>
  input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

export const escapeXml = (input: string): string =>
  input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")

export const normalizeSiteUrl = (url: string): string => url.replace(/\/+$/, "")

import { Schema } from "effect"

export const typedJson = <T>() =>
  Schema.declare<T>((u): u is T => u !== undefined && u !== null)

export const WpRenderedFieldSchema = Schema.Struct({
  raw: Schema.optional(Schema.String),
  rendered: Schema.String
})
export type WpRenderedField = typeof WpRenderedFieldSchema.Type

export const WpUserMeSchema = Schema.Struct({
  id: Schema.Number,
  username: Schema.optional(Schema.String),
  slug: Schema.optional(Schema.String),
  name: Schema.String,
  first_name: Schema.optional(Schema.String),
  last_name: Schema.optional(Schema.String),
  email: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  roles: Schema.optional(Schema.Array(Schema.String)),
  avatar_urls: Schema.optional(Schema.Record(Schema.String, Schema.String))
})
export type WpUserMe = typeof WpUserMeSchema.Type

export const SiteCountsSchema = Schema.Struct({
  posts: Schema.Number,
  pages: Schema.Number,
  comments: Schema.Number,
  pendingComments: Schema.Number,
  media: Schema.Number,
  categories: Schema.Number,
  tags: Schema.Number,
  users: Schema.Number
})
export type SiteCounts = typeof SiteCountsSchema.Type

export const SiteStatusSchema = Schema.Struct({
  installed: Schema.Boolean,
  siteTitle: Schema.String,
  siteUrl: Schema.String,
  activeTheme: Schema.String,
  authenticated: Schema.Boolean,
  user: Schema.NullOr(WpUserMeSchema),
  restNonce: Schema.NullOr(Schema.String),
  counts: SiteCountsSchema
})
export type SiteStatus = typeof SiteStatusSchema.Type

export interface WpPost {
  readonly id: number
  readonly date: string
  readonly date_gmt?: string | undefined
  readonly modified?: string | undefined
  readonly slug: string
  readonly status: "publish" | "future" | "draft" | "pending" | "private" | "trash" | string
  readonly type: string
  readonly link?: string | undefined
  readonly title: { readonly raw?: string | undefined; readonly rendered: string }
  readonly content: { readonly raw?: string | undefined; readonly rendered: string }
  readonly excerpt: { readonly raw?: string | undefined; readonly rendered: string }
  readonly author: number
  readonly featured_media: number
  readonly comment_status?: "open" | "closed" | string | undefined
  readonly ping_status?: "open" | "closed" | string | undefined
  readonly sticky?: boolean | undefined
  readonly template?: string | undefined
  readonly format?: string | undefined
  readonly categories?: ReadonlyArray<number> | undefined
  readonly tags?: ReadonlyArray<number> | undefined
  readonly parent?: number | undefined
  readonly menu_order?: number | undefined
  readonly acf?: Record<string, unknown> | undefined
}

export interface WpRevision {
  readonly id: number
  readonly author: number
  readonly date: string
  readonly parent: number
  readonly slug: string
  readonly title: { readonly raw?: string | undefined; readonly rendered: string }
  readonly content: { readonly raw?: string | undefined; readonly rendered: string }
  readonly excerpt?: { readonly raw?: string | undefined; readonly rendered: string } | undefined
}

export interface WpMediaItem {
  readonly id: number
  readonly date: string
  readonly slug: string
  readonly status: string
  readonly title: { readonly raw?: string | undefined; readonly rendered: string }
  readonly author: number
  readonly caption: { readonly raw?: string | undefined; readonly rendered: string }
  readonly description?: { readonly raw?: string | undefined; readonly rendered: string } | undefined
  readonly alt_text: string
  readonly media_type: string
  readonly mime_type: string
  readonly source_url: string
  readonly media_details?: {
    readonly width?: number | undefined
    readonly height?: number | undefined
    readonly file?: string | undefined
    readonly filesize?: number | undefined
  } | undefined
}

export interface WpTerm {
  readonly id: number
  readonly count: number
  readonly description: string
  readonly link?: string | undefined
  readonly name: string
  readonly slug: string
  readonly taxonomy: string
  readonly parent?: number | undefined
}

export interface WpComment {
  readonly id: number
  readonly post: number
  readonly parent: number
  readonly author: number
  readonly author_name: string
  readonly author_email?: string | undefined
  readonly author_url?: string | undefined
  readonly date: string
  readonly content: { readonly raw?: string | undefined; readonly rendered: string }
  readonly status: "approved" | "hold" | "spam" | "trash" | string
  readonly link?: string | undefined
}

export interface WpSettings {
  readonly title: string
  readonly description: string
  readonly url?: string | undefined
  readonly email: string
  readonly timezone: string
  readonly date_format: string
  readonly time_format: string
  readonly start_of_week: number
  readonly language?: string | undefined
  readonly use_smilies?: boolean | undefined
  readonly default_category: number
  readonly default_post_format: string
  readonly posts_per_page: number
  readonly show_on_front?: string | undefined
  readonly page_on_front?: number | undefined
  readonly page_for_posts?: number | undefined
  readonly default_ping_status: string
  readonly default_comment_status: string
  readonly site_logo?: number | null | undefined
  readonly site_icon?: number | undefined
  readonly permalink_structure?: string | undefined
  readonly blog_public?: number | string | undefined
}

export interface WpTheme {
  readonly stylesheet: string
  readonly template: string
  readonly name: { readonly raw?: string | undefined; readonly rendered: string } | string
  readonly description?: { readonly raw?: string | undefined; readonly rendered: string } | string | undefined
  readonly author?: { readonly raw?: string | undefined; readonly rendered: string } | string | undefined
  readonly version?: string | undefined
  readonly status: "active" | "inactive" | string
  readonly is_block_theme?: boolean | undefined
  readonly screenshot?: string | undefined
  readonly tags?: { readonly rendered?: string | undefined; readonly raw?: ReadonlyArray<string> | undefined } | undefined
}

export interface WpTemplate {
  readonly id: string
  readonly slug: string
  readonly theme: string
  readonly type: "wp_template" | "wp_template_part" | string
  readonly source?: string | undefined
  readonly status: string
  readonly area?: string | undefined
  readonly title: { readonly raw?: string | undefined; readonly rendered: string }
  readonly description?: string | undefined
  readonly content: { readonly raw?: string | undefined; readonly rendered: string } | string
}

export interface WpGlobalStyles {
  readonly id: string | number
  readonly title?: { readonly raw?: string | undefined; readonly rendered: string } | undefined
  readonly settings?: Record<string, unknown> | undefined
  readonly styles?: Record<string, unknown> | undefined
}

export interface WpNavigation {
  readonly id: number
  readonly slug: string
  readonly status: string
  readonly title: { readonly raw?: string | undefined; readonly rendered: string }
  readonly content: { readonly raw?: string | undefined; readonly rendered: string }
}

export interface WpApplicationPassword {
  readonly uuid: string
  readonly app_id?: string | undefined
  readonly name: string
  readonly created?: string | undefined
  readonly last_used?: string | null | undefined
  readonly last_ip?: string | null | undefined
  readonly password?: string | undefined
}

export interface ShardStats {
  readonly shard: string
  readonly tables: number
  readonly rows: Record<string, number>
  readonly healthy: boolean
}

export interface CommentsIndexShardStats extends ShardStats {
  readonly totalComments: number
  readonly pendingComments: number
  readonly activePostShards: number
}

export interface SubscribersShardStats extends ShardStats {
  readonly subscriberCount: number
  readonly idFloor: number
}

export interface StoragePolicySummary {
  readonly maxHotRevisions?: number | undefined
  readonly largeBodyThresholdBytes?: number | undefined
  readonly commentsIndexCap?: number | undefined
  readonly spamRetentionDays?: number | undefined
  readonly subscriberBucketSize?: number | undefined
  readonly telemetryPortBound?: boolean | undefined
}

export interface OffloadStatsSummary {
  readonly coldRevisionPacks?: number | undefined
  readonly offloadedBodies?: number | undefined
}

export interface ShardsOverview {
  readonly coordinator: ShardStats
  readonly search: ShardStats
  readonly commentsIndex: CommentsIndexShardStats
  readonly subscribers: SubscribersShardStats
  readonly sampleExtension: ShardStats
  readonly idEncoding?: {
    readonly commentSeqMod?: number | undefined
    readonly subscriberIdFloor?: number | undefined
  } | undefined
  readonly storagePolicy?: StoragePolicySummary | undefined
  readonly offloadStats?: OffloadStatsSummary | undefined
}

export interface ShardsResyncResult {
  readonly ok: boolean
  readonly indexedPosts: number
  readonly indexedTerms: number
  readonly syncedPostCommentShards: number
}

export interface PaginatedResult<T> {
  readonly items: ReadonlyArray<T>
  readonly total: number
  readonly totalPages: number
}

// ---------------------------------------------------------------------------
// ACF (Custom Post Types, Custom Taxonomies & Field Groups)
// ---------------------------------------------------------------------------

export type AcfFieldType =
  | "text"
  | "textarea"
  | "number"
  | "url"
  | "email"
  | "boolean"
  | "date"
  | "select"
  | "image"
  | "relationship"
  | "repeater"

export interface CustomPostTypeDef {
  readonly slug: string
  readonly singularLabel: string
  readonly pluralLabel: string
  readonly restBase: string
  readonly public: boolean
  readonly hasArchive: boolean
  readonly supports: ReadonlyArray<string>
  readonly taxonomies: ReadonlyArray<string>
  readonly icon?: string | undefined
}

export interface CustomTaxonomyDef {
  readonly slug: string
  readonly singularLabel: string
  readonly pluralLabel: string
  readonly restBase: string
  readonly hierarchical: boolean
  readonly postTypes: ReadonlyArray<string>
}

export interface AcfFieldDef {
  readonly key: string
  readonly name: string
  readonly label: string
  readonly type: AcfFieldType
  readonly required?: boolean | undefined
  readonly instructions?: string | undefined
  readonly defaultValue?: unknown | undefined
  readonly choices?: Readonly<Record<string, string>> | undefined
  readonly subFields?: ReadonlyArray<AcfFieldDef> | undefined
  readonly showInRest?: boolean | undefined
}

export interface AcfLocationRule {
  readonly param: "post_type" | "page_template"
  readonly operator: "==" | "!="
  readonly value: string
}

export interface AcfFieldGroupDef {
  readonly id: string
  readonly title: string
  readonly active: boolean
  readonly locationRules: ReadonlyArray<AcfLocationRule>
  readonly fields: ReadonlyArray<AcfFieldDef>
}

export interface AcfRegistry {
  readonly postTypes: ReadonlyArray<CustomPostTypeDef>
  readonly taxonomies: ReadonlyArray<CustomTaxonomyDef>
  readonly fieldGroups: ReadonlyArray<AcfFieldGroupDef>
}

// ---------------------------------------------------------------------------
// Tier-0 Edge Platform Extensions
// ---------------------------------------------------------------------------

export interface PlatformFeatureFlags {
  readonly seo: boolean
  readonly toc: boolean
  readonly externalLinks: boolean
  readonly forms: boolean
  readonly llmsTxt: boolean
  readonly redirects: boolean
  readonly security: boolean
}

export type RedirectMatchType = "exact" | "prefix" | "regex"
export type RedirectStatusCode = 301 | 302 | 307 | 308 | 410

export interface EdgeRedirectRule {
  readonly id: string
  readonly matchType: RedirectMatchType
  readonly sourcePattern: string
  readonly targetUrl: string
  readonly statusCode: RedirectStatusCode
  readonly preserveQuery: boolean
  readonly enabled: boolean
  readonly priority: number
  readonly note?: string | undefined
}

export type SecurityHeaderPreset = "balanced" | "strict" | "off"

export interface EdgeSecurityPolicy {
  readonly version: 1
  readonly headerPreset: SecurityHeaderPreset
  readonly blockXmlRpc: boolean
  readonly blockAiCrawlers: boolean
  readonly blockedIps: ReadonlyArray<string>
  readonly customRobotsTxt?: string | undefined
  readonly loginSlug?: string | undefined
  readonly disableComments?: boolean | undefined
}

export interface StoredFormSubmission {
  readonly id: string
  readonly slug: string
  readonly submittedAt: string
  readonly ipHash: string
  readonly referer: string
  readonly fields: Readonly<Record<string, string>>
  readonly deleted?: boolean | undefined
}

export interface PostSeoMeta {
  readonly seoTitle?: string | null | undefined
  readonly seoDescription?: string | null | undefined
  readonly ogImage?: string | null | undefined
  readonly canonicalUrl?: string | null | undefined
  readonly noindex?: boolean | undefined
}

export interface SiteCodeInjectionConfig {
  readonly head?: string | undefined
  readonly bodyOpen?: string | undefined
  readonly footer?: string | undefined
}

export interface SiteCookieBannerConfig {
  readonly enabled: boolean
  readonly message: string
  readonly acceptLabel: string
  readonly policyUrl?: string | undefined
}

export type EmailProvider = "none" | "resend" | "postmark" | "webhook"

export interface PublicEmailDeliveryConfig {
  readonly version: 1
  readonly provider: EmailProvider
  readonly fromEmail: string
  readonly fromName: string
  readonly hasApiKey: boolean
  readonly webhookUrl: string
  readonly notifyEmail: string
}

export interface SearchReplaceResult {
  readonly ok?: boolean | undefined
  readonly from: string
  readonly to: string
  readonly dryRun: boolean
  readonly updatedPosts: number
  readonly updatedFieldsJson: number
  readonly updatedPostMeta: number
  readonly updatedOptions: number
  readonly totalReplacements: number
}

export type DetectedSeoPlugin = "yoast" | "rankmath" | "aioseo" | "mixed" | "none"

export interface MigrationPreviewCounts {
  readonly posts: number
  readonly pages: number
  readonly customPostTypes: number
  readonly attachments: number
  readonly categories: number
  readonly tags: number
  readonly comments: number
  readonly authors: number
}

export interface MigrationAnalyzePreview {
  readonly siteTitle: string
  readonly sourceUrl: string
  readonly counts: MigrationPreviewCounts
  readonly customPostTypesDetected: ReadonlyArray<string>
  readonly detectedSeoPlugin: DetectedSeoPlugin
  readonly seoMappedPosts: number
  readonly acfFieldGroupsCount: number
  readonly acfMappedPosts: number
  readonly remoteMediaUrls: ReadonlyArray<string>
  readonly sampleTitles: ReadonlyArray<string>
  readonly warnings: ReadonlyArray<string>
}

export interface MigrationAnalyzeResponse {
  readonly ok: true
  readonly preview: MigrationAnalyzePreview
}

export interface MigrationExecuteOptions {
  readonly mapSeoMeta?: boolean | undefined
  readonly mapAcfFields?: boolean | undefined
  readonly pullRemoteMedia?: boolean | undefined
  readonly maxMediaCount?: number | undefined
  readonly rewriteSourceUrls?: boolean | undefined
}

export interface MigrationImportedCounts {
  readonly posts: number
  readonly pages: number
  readonly customPosts: number
  readonly categories: number
  readonly tags: number
  readonly comments: number
  readonly seoMappedPosts: number
  readonly acfFieldGroups: number
  readonly acfMappedPosts: number
  readonly mediaPulled: number
  readonly mediaSkipped: number
  readonly urlsRewritten: number
}

export interface MigrationExecuteResponse {
  readonly ok: true
  readonly imported: MigrationImportedCounts
  readonly warnings: ReadonlyArray<string>
}

export function extractRendered(
  field: { readonly raw?: string | undefined; readonly rendered: string } | string | undefined
): string {
  if (field === undefined) return ""
  if (typeof field === "string") return field
  return field.raw ?? field.rendered ?? ""
}

export function extractDisplayText(
  field: { readonly raw?: string | undefined; readonly rendered: string } | string | undefined
): string {
  if (field === undefined) return ""
  if (typeof field === "string") return field
  const text = field.raw ?? field.rendered ?? ""
  return text.replace(/<[^>]+>/g, "")
}

import { Data, Schema } from "effect"

export const ContentStatusSchema = Schema.Literals(["draft", "published", "scheduled", "private", "trashed"])
export type ContentStatus = typeof ContentStatusSchema.Type

export const CanonicalSeoMetaSchema = Schema.Struct({
  metaTitle: Schema.NullOr(Schema.String),
  metaDescription: Schema.NullOr(Schema.String),
  canonicalUrl: Schema.NullOr(Schema.String),
  ogTitle: Schema.NullOr(Schema.String),
  ogDescription: Schema.NullOr(Schema.String),
  ogImage: Schema.NullOr(Schema.String),
  twitterTitle: Schema.NullOr(Schema.String),
  twitterDescription: Schema.NullOr(Schema.String),
  twitterImage: Schema.NullOr(Schema.String)
})
export type CanonicalSeoMeta = typeof CanonicalSeoMetaSchema.Type

export const PhantomContentMetaSchema = Schema.Struct({
  lexical: Schema.NullOr(Schema.String),
  mobiledoc: Schema.NullOr(Schema.String),
  visibility: Schema.Literals(["public", "members", "paid", "tiers"]),
  tierIds: Schema.Array(Schema.String),
  newsletterId: Schema.NullOr(Schema.String),
  emailSegment: Schema.NullOr(Schema.String),
  emailOnly: Schema.Boolean,
  customTemplate: Schema.NullOr(Schema.String),
  codeInjectionHead: Schema.NullOr(Schema.String),
  codeInjectionFoot: Schema.NullOr(Schema.String),
  translationGroupId: Schema.NullOr(Schema.String),
  locale: Schema.NullOr(Schema.String)
})
export type PhantomContentMeta = typeof PhantomContentMetaSchema.Type

export const ContentItemSchema = Schema.Struct({
  id: Schema.String,
  uuid: Schema.String,
  contentType: Schema.String,
  slug: Schema.String,
  title: Schema.String,
  excerpt: Schema.NullOr(Schema.String),
  status: ContentStatusSchema,
  featured: Schema.Boolean,
  featureImageUrl: Schema.NullOr(Schema.String),
  featureImageAlt: Schema.NullOr(Schema.String),
  html: Schema.String,
  markdown: Schema.optional(Schema.NullOr(Schema.String)),
  authorIds: Schema.Array(Schema.String),
  taxonomyTerms: Schema.Array(
    Schema.Struct({
      taxonomy: Schema.String,
      termId: Schema.String,
      slug: Schema.String,
      name: Schema.String
    })
  ),
  seo: CanonicalSeoMetaSchema,
  publishedAt: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
  createdAt: Schema.String,
  engineMeta: PhantomContentMetaSchema
})
export type ContentItem = typeof ContentItemSchema.Type

export const TaxonomySchema = Schema.Struct({
  slug: Schema.String,
  label: Schema.String,
  hierarchical: Schema.Boolean,
  objectTypes: Schema.Array(Schema.String),
  isBuiltin: Schema.Boolean
})
export type Taxonomy = typeof TaxonomySchema.Type

export const TaxonomyTermSchema = Schema.Struct({
  id: Schema.String,
  taxonomy: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  parentId: Schema.NullOr(Schema.String),
  featureImageUrl: Schema.NullOr(Schema.String),
  count: Schema.Number
})
export type TaxonomyTerm = typeof TaxonomyTermSchema.Type

export const MediaAssetSchema = Schema.Struct({
  id: Schema.String,
  storageKey: Schema.String,
  publicUrl: Schema.String,
  mimeType: Schema.String,
  byteSize: Schema.Number,
  width: Schema.NullOr(Schema.Number),
  height: Schema.NullOr(Schema.Number),
  altText: Schema.NullOr(Schema.String),
  caption: Schema.NullOr(Schema.String),
  sha256: Schema.NullOr(Schema.String),
  variants: Schema.Record(Schema.String, Schema.String),
  createdAt: Schema.String
})
export type MediaAsset = typeof MediaAssetSchema.Type

export const ThemeDescriptorSchema = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  version: Schema.String,
  kind: Schema.Literal("phantom_handlebars"),
  active: Schema.Boolean,
  screenshotUrl: Schema.NullOr(Schema.String),
  templates: Schema.Array(Schema.String),
  validationWarnings: Schema.Array(Schema.String)
})
export type ThemeDescriptor = typeof ThemeDescriptorSchema.Type

export const CustomThemeSettingValueSchema = Schema.Union([
  Schema.String,
  Schema.Boolean,
  Schema.Number,
  Schema.Null
])
export type CustomThemeSettingValue = typeof CustomThemeSettingValueSchema.Type

export const SiteSettingsSchema = Schema.Struct({
  siteId: Schema.String,
  title: Schema.String,
  description: Schema.String,
  locale: Schema.String,
  timezone: Schema.String,
  siteUrl: Schema.String,
  logoUrl: Schema.NullOr(Schema.String),
  iconUrl: Schema.NullOr(Schema.String),
  coverImageUrl: Schema.NullOr(Schema.String),
  accentColor: Schema.NullOr(Schema.String),
  titleFont: Schema.optional(Schema.NullOr(Schema.String)),
  bodyFont: Schema.optional(Schema.NullOr(Schema.String)),
  customThemeSettings: Schema.optional(Schema.Record(Schema.String, CustomThemeSettingValueSchema)),
  navigationPrimary: Schema.Array(Schema.Struct({ label: Schema.String, url: Schema.String })),
  navigationSecondary: Schema.Array(Schema.Struct({ label: Schema.String, url: Schema.String })),
  codeInjectionHead: Schema.NullOr(Schema.String),
  codeInjectionFoot: Schema.NullOr(Schema.String),
  isPrivate: Schema.Boolean
})
export type SiteSettings = typeof SiteSettingsSchema.Type

export class CmsError extends Data.TaggedError("CmsError")<{
  readonly code:
    | "NOT_FOUND"
    | "VALIDATION_ERROR"
    | "CONFLICT"
    | "UNSUPPORTED_CAPABILITY"
    | "STORAGE_ERROR"
    | "UPSTREAM_ERROR"
  readonly message: string
  readonly details?: Record<string, unknown>
}> {}

export interface StarterThemeOption {
  readonly id: string
  readonly label: string
  readonly description: string
}

export const STARTER_THEMES: ReadonlyArray<StarterThemeOption> = [
  { id: "Source", label: "Source", description: "Editorial magazine & newsletter default" },
  { id: "Casper", label: "Casper", description: "Classic clean publication layout" },
  { id: "Edition", label: "Edition", description: "Minimal newsletter-first reading stream" },
  { id: "Headline", label: "Headline", description: "High-density multi-topic news grid" }
]

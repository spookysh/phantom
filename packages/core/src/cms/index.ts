import { Context, Data, type Effect, Schema, type Stream } from "effect"

export const EngineKindSchema = Schema.Literals(["kage", "fumi"])
export type EngineKind = typeof EngineKindSchema.Type

export const EngineCapabilitiesSchema = Schema.Struct({
  engine: EngineKindSchema,
  compatibilityTarget: Schema.Literals(["Ghost 6.80", "WordPress 7.1.5"]),
  engineVersion: Schema.String,
  nativeAdminBasePath: Schema.Literals(["/ghost", "/wp-admin"]),
  contentFormats: Schema.Array(Schema.Literals(["lexical", "gutenberg_blocks", "html", "markdown"])),
  supportsStagingReconcile: Schema.Boolean,
  supportsSchemaReconcileSlice: Schema.Boolean,
  supportsGithubThemeMultidev: Schema.Boolean,
  supportsTier0Extensions: Schema.Boolean,
  supportsTier1WasmPlugins: Schema.Boolean,
  supportsGlobalCommentsModeration: Schema.Boolean,
  supportsTransactionalEmail: Schema.Boolean,
  supportsBulkNewsletters: Schema.Boolean,
  supportsPaidMembershipTiers: Schema.Boolean,
  supportsActivityPub: Schema.Boolean,
  supportsBilingualPostGroups: Schema.Boolean,
  supportsRoutesYaml: Schema.Boolean,
  supportsCustomPostTypes: Schema.Boolean,
  supportsAcfFieldGroups: Schema.Boolean,
  supportsFseBlockTemplates: Schema.Boolean,
  supportsPhpSerializedSearchReplace: Schema.Boolean
})
export type EngineCapabilities = typeof EngineCapabilitiesSchema.Type

export const KAGE_CAPABILITIES: EngineCapabilities = {
  engine: "kage",
  compatibilityTarget: "Ghost 6.80",
  engineVersion: "6.80.0",
  nativeAdminBasePath: "/ghost",
  contentFormats: ["lexical", "html", "markdown"],
  supportsStagingReconcile: true,
  supportsSchemaReconcileSlice: false,
  supportsGithubThemeMultidev: true,
  supportsTier0Extensions: true,
  supportsTier1WasmPlugins: true,
  supportsGlobalCommentsModeration: true,
  supportsTransactionalEmail: true,
  supportsBulkNewsletters: true,
  supportsPaidMembershipTiers: true,
  supportsActivityPub: true,
  supportsBilingualPostGroups: true,
  supportsRoutesYaml: true,
  supportsCustomPostTypes: false,
  supportsAcfFieldGroups: false,
  supportsFseBlockTemplates: false,
  supportsPhpSerializedSearchReplace: false
}

export const FUMI_CAPABILITIES: EngineCapabilities = {
  engine: "fumi",
  compatibilityTarget: "WordPress 7.1.5",
  engineVersion: "7.1.5",
  nativeAdminBasePath: "/wp-admin",
  contentFormats: ["gutenberg_blocks", "html", "markdown"],
  supportsStagingReconcile: true,
  supportsSchemaReconcileSlice: true,
  supportsGithubThemeMultidev: true,
  supportsTier0Extensions: true,
  supportsTier1WasmPlugins: true,
  supportsGlobalCommentsModeration: true,
  supportsTransactionalEmail: true,
  supportsBulkNewsletters: false,
  supportsPaidMembershipTiers: false,
  supportsActivityPub: false,
  supportsBilingualPostGroups: false,
  supportsRoutesYaml: false,
  supportsCustomPostTypes: true,
  supportsAcfFieldGroups: true,
  supportsFseBlockTemplates: true,
  supportsPhpSerializedSearchReplace: true
}

export const getEngineCapabilities = (engine: EngineKind): EngineCapabilities =>
  engine === "fumi" ? FUMI_CAPABILITIES : KAGE_CAPABILITIES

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

export const KageContentMetaSchema = Schema.Struct({
  _engine: Schema.Literal("kage"),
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
export type KageContentMeta = typeof KageContentMetaSchema.Type

export const FumiContentMetaSchema = Schema.Struct({
  _engine: Schema.Literal("fumi"),
  fumiPostId: Schema.Number,
  parentId: Schema.Number,
  menuOrder: Schema.Number,
  commentStatus: Schema.Literals(["open", "closed"]),
  pingStatus: Schema.Literals(["open", "closed"]),
  sticky: Schema.Boolean,
  pageTemplate: Schema.String,
  postFormat: Schema.String,
  rawBlockMarkup: Schema.String,
  acf: Schema.Record(Schema.String, Schema.Unknown),
  publicMeta: Schema.Record(Schema.String, Schema.Unknown)
})
export type FumiContentMeta = typeof FumiContentMetaSchema.Type

export const ContentItemSchema = Schema.Struct({
  id: Schema.String,
  uuid: Schema.String,
  engine: EngineKindSchema,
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
  engineMeta: Schema.Union([KageContentMetaSchema, FumiContentMetaSchema])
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
  engine: EngineKindSchema,
  kind: Schema.Literals(["kage_handlebars", "fumi_fse_block", "fumi_hybrid"]),
  active: Schema.Boolean,
  screenshotUrl: Schema.NullOr(Schema.String),
  templates: Schema.Array(Schema.String),
  validationWarnings: Schema.Array(Schema.String)
})
export type ThemeDescriptor = typeof ThemeDescriptorSchema.Type

export const SiteSettingsSchema = Schema.Struct({
  siteId: Schema.String,
  engine: EngineKindSchema,
  title: Schema.String,
  description: Schema.String,
  locale: Schema.String,
  timezone: Schema.String,
  siteUrl: Schema.String,
  logoUrl: Schema.NullOr(Schema.String),
  iconUrl: Schema.NullOr(Schema.String),
  coverImageUrl: Schema.NullOr(Schema.String),
  accentColor: Schema.NullOr(Schema.String),
  navigationPrimary: Schema.Array(Schema.Struct({ label: Schema.String, url: Schema.String })),
  navigationSecondary: Schema.Array(Schema.Struct({ label: Schema.String, url: Schema.String })),
  codeInjectionHead: Schema.NullOr(Schema.String),
  codeInjectionFoot: Schema.NullOr(Schema.String),
  isPrivate: Schema.Boolean
})
export type SiteSettings = typeof SiteSettingsSchema.Type

export class CmsAdapterError extends Data.TaggedError("CmsAdapterError")<{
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

export interface FumiPostTypeSpec {
  readonly slug: string
  readonly label: string
  readonly singularLabel: string
  readonly public: boolean
  readonly hasArchive: boolean
  readonly hierarchical: boolean
  readonly menuIcon?: string
  readonly supports: ReadonlyArray<string>
}

export interface FumiCustomTaxonomySpec {
  readonly slug: string
  readonly label: string
  readonly hierarchical: boolean
  readonly postTypes: ReadonlyArray<string>
}

export interface FumiAcfFieldSpec {
  readonly key: string
  readonly name: string
  readonly label: string
  readonly type:
    | "text"
    | "textarea"
    | "number"
    | "email"
    | "url"
    | "wysiwyg"
    | "image"
    | "select"
    | "true_false"
    | "repeater"
    | "flexible_content"
    | "relationship"
    | "post_object"
    | "taxonomy"
  readonly required?: boolean
  readonly subFields?: ReadonlyArray<FumiAcfFieldSpec>
}

export interface FumiAcfFieldGroup {
  readonly key: string
  readonly title: string
  readonly postTypes: ReadonlyArray<string>
  readonly active: boolean
  readonly fields: ReadonlyArray<FumiAcfFieldSpec>
}

export interface KageEngineFacet {
  readonly listTranslationGroups: () => Effect.Effect<
    ReadonlyArray<{ readonly groupId: string; readonly locales: Record<string, string> }>,
    CmsAdapterError
  >
  readonly linkPostTranslation: (input: {
    readonly groupId: string
    readonly locale: string
    readonly postId: string
  }) => Effect.Effect<void, CmsAdapterError>
  readonly getRoutesYaml: () => Effect.Effect<string, CmsAdapterError>
  readonly putRoutesYaml: (yaml: string) => Effect.Effect<void, CmsAdapterError>
  readonly listNewsletters: () => Effect.Effect<
    ReadonlyArray<{ readonly id: string; readonly name: string; readonly slug: string; readonly status: string }>,
    CmsAdapterError
  >
  readonly listMembershipTiers: () => Effect.Effect<
    ReadonlyArray<{ readonly id: string; readonly name: string; readonly slug: string; readonly type: string }>,
    CmsAdapterError
  >
}

export interface FumiEngineFacet {
  readonly listPostTypes: () => Effect.Effect<ReadonlyArray<FumiPostTypeSpec>, CmsAdapterError>
  readonly upsertPostType: (spec: FumiPostTypeSpec) => Effect.Effect<FumiPostTypeSpec, CmsAdapterError>
  readonly deletePostType: (slug: string) => Effect.Effect<void, CmsAdapterError>
  readonly listCustomTaxonomies: () => Effect.Effect<ReadonlyArray<FumiCustomTaxonomySpec>, CmsAdapterError>
  readonly upsertCustomTaxonomy: (spec: FumiCustomTaxonomySpec) => Effect.Effect<FumiCustomTaxonomySpec, CmsAdapterError>
  readonly listAcfFieldGroups: () => Effect.Effect<ReadonlyArray<FumiAcfFieldGroup>, CmsAdapterError>
  readonly upsertAcfFieldGroup: (group: FumiAcfFieldGroup) => Effect.Effect<FumiAcfFieldGroup, CmsAdapterError>
  readonly getPostAcfValues: (postId: string) => Effect.Effect<Record<string, unknown>, CmsAdapterError>
  readonly updatePostAcfValues: (postId: string, values: Record<string, unknown>) => Effect.Effect<Record<string, unknown>, CmsAdapterError>
  readonly listFseTemplates: () => Effect.Effect<
    ReadonlyArray<{ readonly slug: string; readonly title: string; readonly type: "wp_template" | "wp_template_part"; readonly content: string }>,
    CmsAdapterError
  >
  readonly upsertFseTemplate: (input: {
    readonly slug: string
    readonly title: string
    readonly type: "wp_template" | "wp_template_part"
    readonly content: string
  }) => Effect.Effect<void, CmsAdapterError>
  readonly updateGlobalStyles: (themeJsonOverrides: Record<string, unknown>) => Effect.Effect<void, CmsAdapterError>
}

export interface CmsAdapterShape {
  readonly engine: EngineKind
  readonly capabilities: EngineCapabilities
  readonly bootstrapSite: (input: {
    readonly siteId: string
    readonly title: string
    readonly siteUrl: string
    readonly adminEmail: string
    readonly adminName: string
    readonly theme?: string
    readonly locale?: string
  }) => Effect.Effect<{ readonly adminPath: string }, CmsAdapterError>
  readonly listContent: (query: {
    readonly contentType?: string
    readonly status?: ContentStatus
    readonly termSlug?: string
    readonly search?: string
    readonly limit: number
    readonly cursor?: string
  }) => Effect.Effect<{ readonly items: ReadonlyArray<ContentItem>; readonly nextCursor: string | null; readonly total: number }, CmsAdapterError>
  readonly getContent: (query: { readonly id?: string; readonly slug?: string; readonly contentType?: string }) => Effect.Effect<ContentItem, CmsAdapterError>
  readonly createContent: (input: Partial<ContentItem> & { readonly title: string }) => Effect.Effect<ContentItem, CmsAdapterError>
  readonly updateContent: (id: string, patch: Partial<ContentItem>) => Effect.Effect<ContentItem, CmsAdapterError>
  readonly deleteContent: (id: string, opts?: { readonly force?: boolean }) => Effect.Effect<void, CmsAdapterError>
  readonly listTaxonomies: () => Effect.Effect<ReadonlyArray<Taxonomy>, CmsAdapterError>
  readonly listTerms: (taxonomy: string) => Effect.Effect<ReadonlyArray<TaxonomyTerm>, CmsAdapterError>
  readonly upsertTerm: (taxonomy: string, term: Partial<TaxonomyTerm> & { readonly name: string }) => Effect.Effect<TaxonomyTerm, CmsAdapterError>
  readonly listMedia: (opts: { readonly limit: number; readonly cursor?: string }) => Effect.Effect<{ readonly items: ReadonlyArray<MediaAsset>; readonly nextCursor: string | null }, CmsAdapterError>
  readonly uploadMedia: (input: { readonly filename: string; readonly mimeType: string; readonly bytes: Uint8Array; readonly altText?: string }) => Effect.Effect<MediaAsset, CmsAdapterError>
  readonly getSiteSettings: () => Effect.Effect<SiteSettings, CmsAdapterError>
  readonly updateSiteSettings: (patch: Partial<SiteSettings>) => Effect.Effect<SiteSettings, CmsAdapterError>
  readonly listThemes: () => Effect.Effect<ReadonlyArray<ThemeDescriptor>, CmsAdapterError>
  readonly activateTheme: (name: string) => Effect.Effect<ThemeDescriptor, CmsAdapterError>
  readonly searchReplaceUrls: (input: { readonly fromUrl: string; readonly toUrl: string; readonly dryRun?: boolean }) => Effect.Effect<{ readonly replacements: number; readonly tablesTouched: ReadonlyArray<string> }, CmsAdapterError>
  readonly streamPortableExportZip?: () => Stream.Stream<Uint8Array, CmsAdapterError>
  readonly engineFacet:
    | { readonly _engine: "kage"; readonly kage: KageEngineFacet }
    | { readonly _engine: "fumi"; readonly fumi: FumiEngineFacet }
}

export class CmsAdapter extends Context.Service<CmsAdapter, CmsAdapterShape>()(
  "@spookysh/core/cms/CmsAdapter"
) {}

export interface StarterThemeOption {
  readonly id: string
  readonly label: string
  readonly description: string
}

export const ENGINE_STARTER_THEMES: Record<EngineKind, ReadonlyArray<StarterThemeOption>> = {
  kage: [
    { id: "Source", label: "Source", description: "Editorial magazine & newsletter default" },
    { id: "Casper", label: "Casper", description: "Classic clean publication layout" },
    { id: "Edition", label: "Edition", description: "Minimal newsletter-first reading stream" },
    { id: "Headline", label: "Headline", description: "High-density multi-topic news grid" }
  ],
  fumi: [
    { id: "twentytwentyfive", label: "Twenty Twenty-Five", description: "Versatile Full-Site Editing block theme" },
    { id: "frost", label: "Frost", description: "Clean agency & portfolio block architecture" },
    { id: "ollie", label: "Ollie", description: "Modern SaaS, startup & creator block patterns" },
    { id: "spectra-one", label: "Spectra One", description: "High-speed marketing & editorial block system" }
  ]
}

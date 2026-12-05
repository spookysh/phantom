import { Effect, Layer } from "effect"
import {
  CmsAdapter,
  CmsAdapterError,
  type CmsAdapterShape,
  type ContentItem,
  type ContentStatus,
  KAGE_CAPABILITIES,
  type KageEngineFacet,
  type MediaAsset,
  type SiteSettings,
  type Taxonomy,
  type TaxonomyTerm,
  type ThemeDescriptor
} from "@spookysh/core/cms"
import { runKageMigrations } from "./db/migrations.ts"
import {
  activateTheme,
  createPost,
  deletePost,
  ensureOwnerUser,
  getAllSettingsMap,
  getPostByIdOrSlug,
  getRoutesYaml,
  getSiteContext,
  linkPostTranslation,
  listMedia,
  listNewsletters,
  listPosts,
  listTags,
  listThemes,
  listTiers,
  listTranslationGroups,
  putRoutesYaml,
  searchReplaceUrls,
  seedStarterThemes,
  updatePost,
  updateSettings,
  uploadMedia,
  upsertTag
} from "./repo.ts"
import { type KagePostHydrated, type KagePorts, normalizeSiteUrl } from "./types.ts"

export interface KageCmsAdapterConfig {
  readonly siteId?: string
  readonly siteUrl?: string
}

const mapError = (err: unknown): CmsAdapterError => {
  if (err instanceof CmsAdapterError) return err
  return new CmsAdapterError({
    code: "STORAGE_ERROR",
    message: err instanceof Error ? err.message : String(err)
  })
}

const postToContentItem = (p: KagePostHydrated): ContentItem => ({
  id: p.id,
  uuid: p.uuid,
  engine: "kage",
  contentType: p.type,
  slug: p.slug,
  title: p.title,
  excerpt: p.custom_excerpt ?? p.excerpt,
  status: (p.status === "sent" ? "published" : p.status) as ContentStatus,
  featured: p.featured,
  featureImageUrl: p.feature_image,
  featureImageAlt: p.feature_image_alt,
  html: p.html,
  authorIds: p.authors.map((a) => a.id),
  taxonomyTerms: p.tags.map((t) => ({
    taxonomy: "tag",
    termId: t.id,
    slug: t.slug,
    name: t.name
  })),
  seo: {
    metaTitle: p.meta_title,
    metaDescription: p.meta_description,
    canonicalUrl: p.canonical_url,
    ogTitle: p.og_title,
    ogDescription: p.og_description,
    ogImage: p.og_image,
    twitterTitle: p.twitter_title,
    twitterDescription: p.twitter_description,
    twitterImage: p.twitter_image
  },
  publishedAt: p.published_at,
  updatedAt: p.updated_at,
  createdAt: p.created_at,
  engineMeta: {
    _engine: "kage",
    lexical: p.lexical,
    mobiledoc: p.mobiledoc,
    visibility: p.visibility,
    tierIds: p.tier_ids,
    newsletterId: p.newsletter_id,
    emailSegment: p.email_recipient_filter,
    emailOnly: p.email_only,
    customTemplate: p.custom_template,
    codeInjectionHead: p.codeinjection_head,
    codeInjectionFoot: p.codeinjection_foot,
    translationGroupId: p.translation_group_id,
    locale: p.locale
  }
})

export const makeKageCmsAdapter = (
  config: KageCmsAdapterConfig = {}
): Effect.Effect<CmsAdapterShape, never, KagePorts> =>
  Effect.gen(function*() {
    const services = yield* Effect.context<KagePorts>()
    let currentSiteId = config.siteId ?? "default"
    let currentSiteUrl = normalizeSiteUrl(config.siteUrl ?? "http://localhost:2368")

    const run = <A, E>(eff: Effect.Effect<A, E, KagePorts>): Effect.Effect<A, CmsAdapterError> =>
      eff.pipe(Effect.provide(services), Effect.mapError(mapError))

    const kageFacet: KageEngineFacet = {
      listTranslationGroups: () => run(listTranslationGroups()),
      linkPostTranslation: (input) => run(linkPostTranslation(input)),
      getRoutesYaml: () => run(getRoutesYaml()),
      putRoutesYaml: (yaml) => run(putRoutesYaml(yaml)),
      listNewsletters: () =>
        run(
          listNewsletters().pipe(
            Effect.map((rows) => rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, status: r.status })))
          )
        ),
      listMembershipTiers: () =>
        run(
          listTiers().pipe(
            Effect.map((rows) => rows.map((r) => ({ id: r.id, name: r.name, slug: r.slug, type: r.type })))
          )
        )
    }

    const adapter: CmsAdapterShape = {
      engine: "kage",
      capabilities: KAGE_CAPABILITIES,

      bootstrapSite: (input) =>
        run(
          Effect.gen(function*() {
            currentSiteId = input.siteId
            currentSiteUrl = normalizeSiteUrl(input.siteUrl)
            yield* runKageMigrations({ title: input.title, locale: input.locale })
            yield* seedStarterThemes()
            yield* updateSettings([
              { key: "title", value: input.title },
              ...(input.locale ? [{ key: "locale", value: input.locale }] : [])
            ])
            if (input.theme) {
              yield* activateTheme(input.theme)
            }
            yield* ensureOwnerUser({
              email: input.adminEmail,
              name: input.adminName,
              password: crypto.randomUUID()
            })
            return { adminPath: "/ghost" }
          })
        ),

      listContent: (query) =>
        run(
          Effect.gen(function*() {
            const offset = query.cursor ? Math.max(0, Number.parseInt(query.cursor, 10) || 0) : 0
            const page = Math.floor(offset / Math.max(1, query.limit)) + 1
            const filterParts: string[] = []
            if (query.termSlug) filterParts.push(`tag:${query.termSlug}`)
            const type = query.contentType === "page" ? "page" : query.contentType === "post" ? "post" : "all"
            const status = query.status && query.status !== "trashed" && query.status !== "private" ? query.status : "all"
            const res = yield* listPosts({
              siteUrl: currentSiteUrl,
              type,
              status,
              filter: filterParts.length > 0 ? filterParts.join("+") : undefined,
              page,
              limit: query.limit,
              includePrivateAuthors: true
            })
            let items = res.posts.map(postToContentItem)
            if (query.search) {
              const q = query.search.toLowerCase()
              items = items.filter((i) => i.title.toLowerCase().includes(q) || i.html.toLowerCase().includes(q))
            }
            const nextOffset = offset + items.length
            return {
              items,
              total: res.pagination.total,
              nextCursor: nextOffset < res.pagination.total ? String(nextOffset) : null
            }
          })
        ),

      getContent: (query) =>
        run(
          Effect.gen(function*() {
            const type = query.contentType === "page" ? "page" : query.contentType === "post" ? "post" : undefined
            const post = yield* getPostByIdOrSlug({
              id: query.id,
              slug: query.slug,
              type,
              siteUrl: currentSiteUrl,
              includePrivateAuthors: true
            })
            if (!post) {
              return yield* Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: "Content not found" }))
            }
            return postToContentItem(post)
          })
        ),

      createContent: (input) =>
        run(
          Effect.gen(function*() {
            const kageMeta = input.engineMeta?._engine === "kage" ? input.engineMeta : undefined
            const post = yield* createPost(
              {
                title: input.title,
                slug: input.slug,
                type: input.contentType === "page" ? "page" : "post",
                status: input.status === "published" || input.status === "scheduled" ? input.status : "draft",
                featured: input.featured,
                feature_image: input.featureImageUrl,
                feature_image_alt: input.featureImageAlt,
                html: input.html,
                markdown: input.markdown,
                lexical: kageMeta?.lexical,
                mobiledoc: kageMeta?.mobiledoc,
                visibility: kageMeta?.visibility,
                tier_ids: kageMeta?.tierIds,
                newsletter_id: kageMeta?.newsletterId,
                email_only: kageMeta?.emailOnly,
                custom_template: kageMeta?.customTemplate,
                codeinjection_head: kageMeta?.codeInjectionHead,
                codeinjection_foot: kageMeta?.codeInjectionFoot,
                locale: kageMeta?.locale,
                custom_excerpt: input.excerpt,
                canonical_url: input.seo?.canonicalUrl,
                meta_title: input.seo?.metaTitle,
                meta_description: input.seo?.metaDescription,
                og_title: input.seo?.ogTitle,
                og_description: input.seo?.ogDescription,
                og_image: input.seo?.ogImage,
                twitter_title: input.seo?.twitterTitle,
                twitter_description: input.seo?.twitterDescription,
                twitter_image: input.seo?.twitterImage,
                published_at: input.publishedAt,
                tags: input.taxonomyTerms?.map((t) => ({ id: t.termId || undefined, slug: t.slug, name: t.name })),
                authors: input.authorIds
              },
              currentSiteUrl
            )
            return postToContentItem(post)
          })
        ),

      updateContent: (id, patch) =>
        run(
          Effect.gen(function*() {
            const kageMeta = patch.engineMeta?._engine === "kage" ? patch.engineMeta : undefined
            const updated = yield* updatePost(
              id,
              {
                title: patch.title,
                slug: patch.slug,
                status:
                  patch.status === "published" || patch.status === "scheduled" || patch.status === "draft"
                    ? patch.status
                    : undefined,
                featured: patch.featured,
                feature_image: patch.featureImageUrl,
                feature_image_alt: patch.featureImageAlt,
                html: patch.html,
                markdown: patch.markdown,
                lexical: kageMeta?.lexical,
                mobiledoc: kageMeta?.mobiledoc,
                visibility: kageMeta?.visibility,
                tier_ids: kageMeta?.tierIds,
                newsletter_id: kageMeta?.newsletterId,
                email_only: kageMeta?.emailOnly,
                custom_template: kageMeta?.customTemplate,
                codeinjection_head: kageMeta?.codeInjectionHead,
                codeinjection_foot: kageMeta?.codeInjectionFoot,
                locale: kageMeta?.locale,
                custom_excerpt: patch.excerpt,
                canonical_url: patch.seo?.canonicalUrl,
                meta_title: patch.seo?.metaTitle,
                meta_description: patch.seo?.metaDescription,
                og_title: patch.seo?.ogTitle,
                og_description: patch.seo?.ogDescription,
                og_image: patch.seo?.ogImage,
                twitter_title: patch.seo?.twitterTitle,
                twitter_description: patch.seo?.twitterDescription,
                twitter_image: patch.seo?.twitterImage,
                published_at: patch.publishedAt,
                tags: patch.taxonomyTerms?.map((t) => ({ id: t.termId || undefined, slug: t.slug, name: t.name })),
                authors: patch.authorIds
              },
              currentSiteUrl
            )
            if (!updated) {
              return yield* Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: `Content ${id} not found` }))
            }
            return postToContentItem(updated)
          })
        ),

      deleteContent: (id) =>
        run(
          Effect.gen(function*() {
            const deleted = yield* deletePost(id)
            if (!deleted) {
              return yield* Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: `Content ${id} not found` }))
            }
          })
        ),

      listTaxonomies: () =>
        Effect.succeed<ReadonlyArray<Taxonomy>>([
          { slug: "tag", label: "Tags", hierarchical: false, objectTypes: ["post", "page"], isBuiltin: true }
        ]),

      listTerms: (taxonomy) =>
        taxonomy !== "tag" && taxonomy !== "tags"
          ? Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: `Unknown taxonomy "${taxonomy}"` }))
          : run(
              listTags(currentSiteUrl).pipe(
                Effect.map((tags): ReadonlyArray<TaxonomyTerm> =>
                  tags.map((t) => ({
                    id: t.id,
                    taxonomy: "tag",
                    slug: t.slug,
                    name: t.name,
                    description: t.description,
                    parentId: null,
                    featureImageUrl: t.feature_image,
                    count: t.count?.posts ?? 0
                  }))
                )
              )
            ),

      upsertTerm: (taxonomy, term) =>
        taxonomy !== "tag" && taxonomy !== "tags"
          ? Effect.fail(new CmsAdapterError({ code: "VALIDATION_ERROR", message: `Unsupported taxonomy "${taxonomy}"` }))
          : run(
              upsertTag(
                {
                  id: term.id,
                  name: term.name,
                  slug: term.slug,
                  description: term.description,
                  feature_image: term.featureImageUrl
                },
                currentSiteUrl
              ).pipe(
                Effect.map(
                  (t): TaxonomyTerm => ({
                    id: t.id,
                    taxonomy: "tag",
                    slug: t.slug,
                    name: t.name,
                    description: t.description,
                    parentId: null,
                    featureImageUrl: t.feature_image,
                    count: t.count?.posts ?? 0
                  })
                )
              )
            ),

      listMedia: (opts) =>
        run(
          Effect.gen(function*() {
            const offset = opts.cursor ? Math.max(0, Number.parseInt(opts.cursor, 10) || 0) : 0
            const rows = yield* listMedia(opts.limit + 1, offset)
            const hasMore = rows.length > opts.limit
            const slice = hasMore ? rows.slice(0, opts.limit) : rows
            const items: MediaAsset[] = slice.map((m) => ({
              id: m.id,
              storageKey: m.storage_key,
              publicUrl: m.public_url,
              mimeType: m.mime_type,
              byteSize: m.byte_size,
              width: m.width,
              height: m.height,
              altText: m.alt_text,
              caption: m.caption,
              sha256: m.sha256,
              variants: {},
              createdAt: m.created_at
            }))
            return { items, nextCursor: hasMore ? String(offset + opts.limit) : null }
          })
        ),

      uploadMedia: (input) =>
        run(
          uploadMedia(input).pipe(
            Effect.map(
              (m): MediaAsset => ({
                id: m.id,
                storageKey: m.storage_key,
                publicUrl: m.public_url,
                mimeType: m.mime_type,
                byteSize: m.byte_size,
                width: m.width,
                height: m.height,
                altText: m.alt_text,
                caption: m.caption,
                sha256: m.sha256,
                variants: {},
                createdAt: m.created_at
              })
            )
          )
        ),

      getSiteSettings: () =>
        run(
          Effect.gen(function*() {
            const ctx = yield* getSiteContext(currentSiteUrl)
            const raw = yield* getAllSettingsMap()
            const settings: SiteSettings = {
              siteId: currentSiteId,
              engine: "kage",
              title: ctx.title,
              description: ctx.description,
              locale: ctx.locale,
              timezone: ctx.timezone,
              siteUrl: ctx.url,
              logoUrl: ctx.logo,
              iconUrl: ctx.icon,
              coverImageUrl: ctx.cover_image,
              accentColor: ctx.accent_color,
              navigationPrimary: [...ctx.navigation],
              navigationSecondary: [...ctx.secondary_navigation],
              codeInjectionHead: raw.codeinjection_head ?? null,
              codeInjectionFoot: raw.codeinjection_foot ?? null,
              isPrivate: raw.is_private === "true"
            }
            return settings
          })
        ),

      updateSiteSettings: (patch) =>
        run(
          Effect.gen(function*() {
            const entries: Array<{ readonly key: string; readonly value: string | null }> = []
            if (patch.title !== undefined) entries.push({ key: "title", value: patch.title })
            if (patch.description !== undefined) entries.push({ key: "description", value: patch.description })
            if (patch.locale !== undefined) entries.push({ key: "locale", value: patch.locale })
            if (patch.timezone !== undefined) entries.push({ key: "timezone", value: patch.timezone })
            if (patch.logoUrl !== undefined) entries.push({ key: "logo", value: patch.logoUrl })
            if (patch.iconUrl !== undefined) entries.push({ key: "icon", value: patch.iconUrl })
            if (patch.coverImageUrl !== undefined) entries.push({ key: "cover_image", value: patch.coverImageUrl })
            if (patch.accentColor !== undefined) entries.push({ key: "accent_color", value: patch.accentColor })
            if (patch.navigationPrimary !== undefined)
              entries.push({ key: "navigation", value: JSON.stringify(patch.navigationPrimary) })
            if (patch.navigationSecondary !== undefined)
              entries.push({ key: "secondary_navigation", value: JSON.stringify(patch.navigationSecondary) })
            if (patch.codeInjectionHead !== undefined)
              entries.push({ key: "codeinjection_head", value: patch.codeInjectionHead })
            if (patch.codeInjectionFoot !== undefined)
              entries.push({ key: "codeinjection_foot", value: patch.codeInjectionFoot })
            if (patch.isPrivate !== undefined) entries.push({ key: "is_private", value: String(patch.isPrivate) })
            if (patch.siteUrl !== undefined) currentSiteUrl = normalizeSiteUrl(patch.siteUrl)
            if (entries.length > 0) yield* updateSettings(entries)
            return yield* adapter.getSiteSettings()
          })
        ),

      listThemes: () =>
        run(
          listThemes().pipe(
            Effect.map((themes): ReadonlyArray<ThemeDescriptor> =>
              themes.map((t) => ({
                name: t.name,
                label: typeof t.package?.displayName === "string" ? t.package.displayName : t.name,
                version: t.version,
                engine: "kage",
                kind: "kage_handlebars",
                active: t.active,
                screenshotUrl: null,
                templates: [...t.templates],
                validationWarnings: t.warnings.map((w) => w.message)
              }))
            )
          )
        ),

      activateTheme: (name) =>
        run(
          Effect.gen(function*() {
            const activated = yield* activateTheme(name)
            if (!activated) {
              return yield* Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: `Theme "${name}" not found` }))
            }
            const desc: ThemeDescriptor = {
              name: activated.name,
              label: typeof activated.package?.displayName === "string" ? activated.package.displayName : activated.name,
              version: activated.version,
              engine: "kage",
              kind: "kage_handlebars",
              active: activated.active,
              screenshotUrl: null,
              templates: [...activated.templates],
              validationWarnings: activated.warnings.map((w) => w.message)
            }
            return desc
          })
        ),

      searchReplaceUrls: (input) => run(searchReplaceUrls(input)),

      engineFacet: { _engine: "kage", kage: kageFacet }
    }

    return adapter
  })

export const KageCmsAdapterLive = Layer.effect(CmsAdapter, makeKageCmsAdapter())

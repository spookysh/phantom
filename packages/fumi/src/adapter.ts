/**
 * `FumiCmsAdapterLive` & `makeFumiCmsAdapter` implementing `@spookysh/core/cms` (`CmsAdapter` + `FumiEngineFacet`).
 */
import { Effect, Layer, Stream } from "effect"
import { zipSync, strToU8 } from "fflate"
import {
  CmsAdapter,
  CmsAdapterError,
  FUMI_CAPABILITIES,
  type CanonicalSeoMeta,
  type CmsAdapterShape,
  type ContentItem,
  type FumiEngineFacet,
  type SiteSettings
} from "@spookysh/core/cms"
import { SqlClient } from "effect/sql"
import {
  BlobStore,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  SubscriberPort,
  TextColumnCodec
} from "@spookysh/core/ports"
import { renderBlocksMarkup } from "./blocks/renderer.ts"
import { runFumiMigrations } from "./db/migrations.ts"
import type { FumiPorts } from "./ports.ts"
import { safeJsonParse, wpDateToIso } from "./ports.ts"
import {
  activateThemeBySlug,
  bootstrapFumiSite,
  canonicalStatusToWp,
  createPostRecord,
  deleteCustomPostType,
  deletePostRecord,
  exportSiteWxr,
  getAllOptions,
  getOption,
  getPostAcfValues,
  getPostById,
  getPostBySlug,
  getPostMetaMap,
  getPostTerms,
  listAcfGroups,
  listAllTaxonomies,
  listCustomPostTypes,
  listCustomTaxonomies,
  listFseTemplates,
  listMediaAssets,
  listPosts,
  listTermsForTaxonomy,
  listThemeDescriptors,
  runFumiSearchReplace,
  setOption,
  setPostMeta,
  updateGlobalStylesOverrides,
  updatePostAcfValues,
  updatePostRecord,
  uploadMediaAsset,
  upsertAcfGroup,
  upsertCustomPostType,
  upsertCustomTaxonomy,
  upsertFseTemplate,
  upsertTermRecord,
  wpStatusToCanonical,
  type DecodedWpPost
} from "./store/data.ts"

export interface FumiCmsAdapterConfig {
  readonly siteId?: string
  readonly siteUrl?: string
}

const mapError = (e: unknown, fallbackCode: CmsAdapterError["code"] = "STORAGE_ERROR"): CmsAdapterError => {
  if (e instanceof CmsAdapterError) return e
  const message = e instanceof Error ? e.message : String(e)
  return new CmsAdapterError({ code: fallbackCode, message })
}

const buildCanonicalSeo = (meta: Record<string, string>): CanonicalSeoMeta => ({
  metaTitle: meta["_fumi_seo_title"] || null,
  metaDescription: meta["_fumi_seo_description"] || null,
  canonicalUrl: meta["_fumi_seo_canonical"] || null,
  ogTitle: meta["_fumi_og_title"] || null,
  ogDescription: meta["_fumi_og_description"] || null,
  ogImage: meta["_fumi_og_image"] || null,
  twitterTitle: meta["_fumi_twitter_title"] || null,
  twitterDescription: meta["_fumi_twitter_description"] || null,
  twitterImage: meta["_fumi_twitter_image"] || null
})

const persistCanonicalSeo = (postId: number, seo?: Partial<CanonicalSeoMeta>) =>
  Effect.gen(function* () {
    if (!seo) return
    const pairs: ReadonlyArray<readonly [string, string | null | undefined]> = [
      ["_fumi_seo_title", seo.metaTitle],
      ["_fumi_seo_description", seo.metaDescription],
      ["_fumi_seo_canonical", seo.canonicalUrl],
      ["_fumi_og_title", seo.ogTitle],
      ["_fumi_og_description", seo.ogDescription],
      ["_fumi_og_image", seo.ogImage],
      ["_fumi_twitter_title", seo.twitterTitle],
      ["_fumi_twitter_description", seo.twitterDescription],
      ["_fumi_twitter_image", seo.twitterImage]
    ]
    for (const [key, val] of pairs) {
      if (val !== undefined) {
        yield* setPostMeta(postId, key, val ?? "")
      }
    }
  })

const postToContentItem = (
  post: DecodedWpPost,
  siteUrl: string,
  siteTitle: string
): Effect.Effect<ContentItem, CmsAdapterError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const meta = yield* getPostMetaMap(post.ID).pipe(Effect.mapError((e) => mapError(e)))
    const terms = yield* getPostTerms(post.ID).pipe(Effect.mapError((e) => mapError(e)))
    const acf = yield* getPostAcfValues(post.ID).pipe(Effect.mapError((e) => mapError(e)))

    const renderedHtml = yield* Effect.promise(() =>
      renderBlocksMarkup(
        post.post_content,
        {},
        { site: { title: siteTitle, tagline: "", siteUrl } }
      )
    )

    const publicMeta: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(meta)) {
      if (!k.startsWith("_")) publicMeta[k] = v
    }

    const createdAt = wpDateToIso(post.post_date_gmt || post.post_date)
    const updatedAt = wpDateToIso(post.post_modified_gmt || post.post_modified || post.post_date)
    const status = wpStatusToCanonical(post.post_status)

    return {
      id: String(post.ID),
      uuid: meta["_fumi_uuid"] || `fumi-post-${post.ID}`,
      engine: "fumi" as const,
      contentType: post.post_type,
      slug: post.post_name,
      title: post.post_title,
      excerpt: post.post_excerpt || null,
      status,
      featured: meta["_fumi_sticky"] === "1",
      featureImageUrl: meta["_fumi_feature_image_url"] || null,
      featureImageAlt: meta["_fumi_feature_image_alt"] || null,
      html: renderedHtml,
      markdown: meta["_fumi_markdown"] || null,
      authorIds: [String(post.post_author)],
      taxonomyTerms: terms.map((t) => ({
        taxonomy: t.taxonomy,
        termId: t.termId,
        slug: t.slug,
        name: t.name
      })),
      seo: buildCanonicalSeo(meta),
      publishedAt: status === "published" ? createdAt : null,
      updatedAt,
      createdAt,
      engineMeta: {
        _engine: "fumi" as const,
        fumiPostId: post.ID,
        parentId: post.post_parent,
        menuOrder: post.menu_order,
        commentStatus: post.comment_status === "closed" ? "closed" : "open",
        pingStatus: post.ping_status === "closed" ? "closed" : "open",
        sticky: meta["_fumi_sticky"] === "1",
        pageTemplate: meta["_wp_page_template"] || "",
        postFormat: meta["_fumi_post_format"] || "standard",
        rawBlockMarkup: post.post_content,
        acf,
        publicMeta
      }
    }
  })

export const makeFumiCmsAdapter = (
  config?: FumiCmsAdapterConfig
): Effect.Effect<CmsAdapterShape, never, FumiPorts> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const codec = yield* TextColumnCodec
    const revisions = yield* RevisionStore
    const blob = yield* BlobStore
    const kv = yield* KvStore
    const search = yield* SearchPort
    const comments = yield* CommentPort
    const subscribers = yield* SubscriberPort
    const extStorage = yield* ExtensionStoragePort
    const mail = yield* MailPort
    const routeHook = yield* RouteLifecycleHook

    const portsLayer = Layer.mergeAll(
      Layer.succeed(SqlClient.SqlClient, sql),
      Layer.succeed(TextColumnCodec, codec),
      Layer.succeed(RevisionStore, revisions),
      Layer.succeed(BlobStore, blob),
      Layer.succeed(KvStore, kv),
      Layer.succeed(SearchPort, search),
      Layer.succeed(CommentPort, comments),
      Layer.succeed(SubscriberPort, subscribers),
      Layer.succeed(ExtensionStoragePort, extStorage),
      Layer.succeed(MailPort, mail),
      Layer.succeed(RouteLifecycleHook, routeHook)
    )

    const provide = <A, E>(eff: Effect.Effect<A, E, FumiPorts>): Effect.Effect<A, CmsAdapterError, never> =>
      eff.pipe(Effect.provide(portsLayer), Effect.mapError((e) => mapError(e)))

    const defaultSiteUrl = config?.siteUrl ?? "http://localhost:3000"

    const fumiFacet: FumiEngineFacet = {
      listPostTypes: () =>
        provide(
          listCustomPostTypes().pipe(
            Effect.map((list) =>
              list.map(({ restBase: _rb, ...spec }) => spec)
            )
          )
        ),

      upsertPostType: (spec) =>
        provide(
          upsertCustomPostType(spec).pipe(
            Effect.map(({ restBase: _rb, ...saved }) => saved)
          )
        ),

      deletePostType: (slug) =>
        provide(
          deleteCustomPostType(slug).pipe(
            Effect.flatMap((deleted) =>
              deleted
                ? Effect.void
                : Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: `Post type '${slug}' not found.` }))
            )
          )
        ),

      listCustomTaxonomies: () =>
        provide(
          listCustomTaxonomies().pipe(
            Effect.map((list) =>
              list.map(({ restBase: _rb, ...spec }) => spec)
            )
          )
        ),

      upsertCustomTaxonomy: (spec) =>
        provide(
          upsertCustomTaxonomy(spec).pipe(
            Effect.map(({ restBase: _rb, ...saved }) => saved)
          )
        ),

      listAcfFieldGroups: () => provide(listAcfGroups()),

      upsertAcfFieldGroup: (group) => provide(upsertAcfGroup(group)),

      getPostAcfValues: (postId) =>
        provide(
          Effect.gen(function* () {
            const numId = Number.parseInt(postId, 10)
            if (!Number.isFinite(numId)) {
              return yield* Effect.fail(
                new CmsAdapterError({ code: "VALIDATION_ERROR", message: `Invalid postId '${postId}'.` })
              )
            }
            return yield* getPostAcfValues(numId)
          })
        ),

      updatePostAcfValues: (postId, values) =>
        provide(
          Effect.gen(function* () {
            const numId = Number.parseInt(postId, 10)
            if (!Number.isFinite(numId)) {
              return yield* Effect.fail(
                new CmsAdapterError({ code: "VALIDATION_ERROR", message: `Invalid postId '${postId}'.` })
              )
            }
            return yield* updatePostAcfValues(numId, values)
          })
        ),

      listFseTemplates: () =>
        provide(
          listFseTemplates().pipe(
            Effect.map((list) =>
              list.map((t) => ({
                slug: t.slug,
                title: t.title,
                type: t.type,
                content: t.content
              }))
            )
          )
        ),

      upsertFseTemplate: (input) =>
        provide(upsertFseTemplate(input).pipe(Effect.asVoid)),

      updateGlobalStyles: (themeJsonOverrides) =>
        provide(updateGlobalStylesOverrides(themeJsonOverrides).pipe(Effect.asVoid))
    }

    const adapter: CmsAdapterShape = {
      engine: "fumi",
      capabilities: FUMI_CAPABILITIES,

      bootstrapSite: (input) =>
        provide(
          Effect.gen(function* () {
            yield* runFumiMigrations
            const res = yield* bootstrapFumiSite({
              siteId: input.siteId,
              title: input.title,
              siteUrl: input.siteUrl,
              adminEmail: input.adminEmail,
              adminName: input.adminName,
              ...(input.theme ? { theme: input.theme } : {}),
              ...(input.locale ? { locale: input.locale } : {})
            })
            return { adminPath: res.adminPath }
          })
        ),

      listContent: (query) =>
        provide(
          Effect.gen(function* () {
            const page = query.cursor ? Math.max(1, Number.parseInt(query.cursor, 10) || 1) : 1
            const res = yield* listPosts({
              postType: query.contentType ?? "post",
              status: query.status ? canonicalStatusToWp(query.status) : "any",
              ...(query.termSlug ? { termSlug: query.termSlug } : {}),
              ...(query.search ? { search: query.search } : {}),
              page,
              perPage: query.limit
            })
            const siteUrl = yield* getOption("siteurl", defaultSiteUrl)
            const siteTitle = yield* getOption("blogname", "Fumi Site")
            const items: ContentItem[] = []
            for (const p of res.items) {
              items.push(yield* postToContentItem(p, siteUrl, siteTitle))
            }
            return {
              items,
              nextCursor: page < res.totalPages ? String(page + 1) : null,
              total: res.total
            }
          })
        ),

      getContent: (query) =>
        provide(
          Effect.gen(function* () {
            const post = query.id
              ? yield* getPostById(Number.parseInt(query.id, 10))
              : query.slug
                ? yield* getPostBySlug(query.slug, query.contentType)
                : null
            if (!post) {
              return yield* Effect.fail(
                new CmsAdapterError({ code: "NOT_FOUND", message: "Content item not found." })
              )
            }
            const siteUrl = yield* getOption("siteurl", defaultSiteUrl)
            const siteTitle = yield* getOption("blogname", "Fumi Site")
            return yield* postToContentItem(post, siteUrl, siteTitle)
          })
        ),

      createContent: (input) =>
        provide(
          Effect.gen(function* () {
            const siteUrl = yield* getOption("siteurl", defaultSiteUrl)
            const siteTitle = yield* getOption("blogname", "Fumi Site")
            const fumiMeta = input.engineMeta?._engine === "fumi" ? input.engineMeta : undefined
            const termIdsByTaxonomy: Record<string, number[]> = {}
            if (input.taxonomyTerms) {
              for (const t of input.taxonomyTerms) {
                const ensured = yield* upsertTermRecord(t.taxonomy, { name: t.name, slug: t.slug })
                const arr = termIdsByTaxonomy[t.taxonomy] ?? []
                arr.push(Number.parseInt(ensured.id, 10))
                termIdsByTaxonomy[t.taxonomy] = arr
              }
            }
            const created = yield* createPostRecord(
              {
                title: input.title,
                content: fumiMeta?.rawBlockMarkup ?? input.html,
                markdown: input.markdown,
                excerpt: input.excerpt ?? "",
                slug: input.slug,
                status: input.status ?? "draft",
                postType: input.contentType ?? "post",
                authorId: input.authorIds?.[0] ? Number.parseInt(input.authorIds[0], 10) || 1 : 1,
                parentId: fumiMeta?.parentId ?? 0,
                menuOrder: fumiMeta?.menuOrder ?? 0,
                commentStatus: fumiMeta?.commentStatus ?? "open",
                pingStatus: fumiMeta?.pingStatus ?? "open",
                sticky: input.featured ?? fumiMeta?.sticky ?? false,
                pageTemplate: fumiMeta?.pageTemplate,
                acf: fumiMeta?.acf,
                termIdsByTaxonomy
              },
              siteUrl
            )
            if (input.uuid) yield* setPostMeta(created.ID, "_fumi_uuid", input.uuid)
            if (input.featureImageUrl) yield* setPostMeta(created.ID, "_fumi_feature_image_url", input.featureImageUrl)
            if (input.featureImageAlt) yield* setPostMeta(created.ID, "_fumi_feature_image_alt", input.featureImageAlt)
            if (input.markdown) yield* setPostMeta(created.ID, "_fumi_markdown", input.markdown)
            if (input.seo) yield* persistCanonicalSeo(created.ID, input.seo)
            return yield* postToContentItem(created, siteUrl, siteTitle)
          })
        ),

      updateContent: (id, patch) =>
        provide(
          Effect.gen(function* () {
            const numId = Number.parseInt(id, 10)
            const siteUrl = yield* getOption("siteurl", defaultSiteUrl)
            const siteTitle = yield* getOption("blogname", "Fumi Site")
            const fumiMeta = patch.engineMeta?._engine === "fumi" ? patch.engineMeta : undefined
            const termIdsByTaxonomy: Record<string, number[]> | undefined = patch.taxonomyTerms ? {} : undefined
            if (patch.taxonomyTerms && termIdsByTaxonomy) {
              for (const t of patch.taxonomyTerms) {
                const ensured = yield* upsertTermRecord(t.taxonomy, { name: t.name, slug: t.slug })
                const arr = termIdsByTaxonomy[t.taxonomy] ?? []
                arr.push(Number.parseInt(ensured.id, 10))
                termIdsByTaxonomy[t.taxonomy] = arr
              }
            }
            const updated = yield* updatePostRecord(numId, {
              ...(patch.title !== undefined ? { title: patch.title } : {}),
              ...(fumiMeta?.rawBlockMarkup !== undefined
                ? { content: fumiMeta.rawBlockMarkup }
                : patch.html !== undefined
                  ? { content: patch.html }
                  : {}),
              ...(patch.markdown !== undefined ? { markdown: patch.markdown } : {}),
              ...(patch.excerpt !== undefined ? { excerpt: patch.excerpt ?? "" } : {}),
              ...(patch.slug !== undefined ? { slug: patch.slug } : {}),
              ...(patch.status !== undefined ? { status: patch.status } : {}),
              ...(patch.featured !== undefined ? { sticky: patch.featured } : {}),
              ...(fumiMeta?.acf ? { acf: fumiMeta.acf } : {}),
              ...(fumiMeta?.pageTemplate !== undefined ? { pageTemplate: fumiMeta.pageTemplate } : {}),
              ...(termIdsByTaxonomy ? { termIdsByTaxonomy } : {})
            })
            if (!updated) {
              return yield* Effect.fail(
                new CmsAdapterError({ code: "NOT_FOUND", message: `Content '${id}' not found.` })
              )
            }
            if (patch.featureImageUrl !== undefined) {
              yield* setPostMeta(numId, "_fumi_feature_image_url", patch.featureImageUrl ?? "")
            }
            if (patch.featureImageAlt !== undefined) {
              yield* setPostMeta(numId, "_fumi_feature_image_alt", patch.featureImageAlt ?? "")
            }
            if (patch.seo) yield* persistCanonicalSeo(numId, patch.seo)
            return yield* postToContentItem(updated, siteUrl, siteTitle)
          })
        ),

      deleteContent: (id, opts) =>
        provide(
          Effect.gen(function* () {
            const numId = Number.parseInt(id, 10)
            const deleted = yield* deletePostRecord(numId, opts?.force === true)
            if (!deleted) {
              return yield* Effect.fail(
                new CmsAdapterError({ code: "NOT_FOUND", message: `Content '${id}' not found.` })
              )
            }
          })
        ),

      listTaxonomies: () => provide(listAllTaxonomies()),

      listTerms: (taxonomy) => provide(listTermsForTaxonomy(taxonomy)),

      upsertTerm: (taxonomy, term) =>
        provide(
          upsertTermRecord(taxonomy, {
            ...(term.id ? { id: term.id } : {}),
            name: term.name,
            ...(term.slug ? { slug: term.slug } : {}),
            ...(term.description !== undefined ? { description: term.description } : {}),
            ...(term.parentId !== undefined ? { parentId: term.parentId } : {})
          })
        ),

      listMedia: (opts) =>
        provide(
          Effect.gen(function* () {
            const offset = opts.cursor ? Math.max(0, Number.parseInt(opts.cursor, 10) || 0) : 0
            const res = yield* listMediaAssets({ limit: opts.limit, offset })
            const nextOffset = offset + res.items.length
            return {
              items: res.items.map(({ postId: _p, filename: _f, ...asset }) => asset),
              nextCursor: nextOffset < res.total ? String(nextOffset) : null
            }
          })
        ),

      uploadMedia: (input) =>
        provide(
          uploadMediaAsset({
            filename: input.filename,
            mimeType: input.mimeType,
            bytes: input.bytes,
            ...(input.altText ? { altText: input.altText } : {})
          }).pipe(Effect.map(({ postId: _p, filename: _f, ...asset }) => asset))
        ),

      getSiteSettings: () =>
        provide(
          Effect.gen(function* () {
            const opts = yield* getAllOptions()
            const settings: SiteSettings = {
              siteId: opts["fumi_site_id"] || config?.siteId || "default",
              engine: "fumi",
              title: opts["blogname"] || "Fumi Site",
              description: opts["blogdescription"] || "",
              locale: opts["WPLANG"] || "en_US",
              timezone: opts["timezone_string"] || "UTC",
              siteUrl: opts["siteurl"] || defaultSiteUrl,
              logoUrl: opts["fumi_logo_url"] || null,
              iconUrl: opts["fumi_icon_url"] || null,
              coverImageUrl: opts["fumi_cover_image_url"] || null,
              accentColor: opts["fumi_accent_color"] || null,
              navigationPrimary: safeJsonParse(opts["fumi_navigation_primary"], []),
              navigationSecondary: safeJsonParse(opts["fumi_navigation_secondary"], []),
              codeInjectionHead: opts["fumi_code_injection_head"] || null,
              codeInjectionFoot: opts["fumi_code_injection_foot"] || null,
              isPrivate: opts["fumi_is_private"] === "1"
            }
            return settings
          })
        ),

      updateSiteSettings: (patch) =>
        provide(
          Effect.gen(function* () {
            if (patch.title !== undefined) yield* setOption("blogname", patch.title)
            if (patch.description !== undefined) yield* setOption("blogdescription", patch.description)
            if (patch.locale !== undefined) yield* setOption("WPLANG", patch.locale)
            if (patch.timezone !== undefined) yield* setOption("timezone_string", patch.timezone)
            if (patch.siteUrl !== undefined) {
              const clean = patch.siteUrl.replace(/\/+$/, "")
              yield* setOption("siteurl", clean)
              yield* setOption("home", clean)
            }
            if (patch.logoUrl !== undefined) yield* setOption("fumi_logo_url", patch.logoUrl ?? "")
            if (patch.iconUrl !== undefined) yield* setOption("fumi_icon_url", patch.iconUrl ?? "")
            if (patch.coverImageUrl !== undefined) yield* setOption("fumi_cover_image_url", patch.coverImageUrl ?? "")
            if (patch.accentColor !== undefined) yield* setOption("fumi_accent_color", patch.accentColor ?? "")
            if (patch.navigationPrimary !== undefined) {
              yield* setOption("fumi_navigation_primary", JSON.stringify(patch.navigationPrimary))
            }
            if (patch.navigationSecondary !== undefined) {
              yield* setOption("fumi_navigation_secondary", JSON.stringify(patch.navigationSecondary))
            }
            if (patch.codeInjectionHead !== undefined) {
              yield* setOption("fumi_code_injection_head", patch.codeInjectionHead ?? "")
            }
            if (patch.codeInjectionFoot !== undefined) {
              yield* setOption("fumi_code_injection_foot", patch.codeInjectionFoot ?? "")
            }
            if (patch.isPrivate !== undefined) {
              yield* setOption("fumi_is_private", patch.isPrivate ? "1" : "0")
            }
            const opts = yield* getAllOptions()
            return {
              siteId: opts["fumi_site_id"] || config?.siteId || "default",
              engine: "fumi" as const,
              title: opts["blogname"] || "Fumi Site",
              description: opts["blogdescription"] || "",
              locale: opts["WPLANG"] || "en_US",
              timezone: opts["timezone_string"] || "UTC",
              siteUrl: opts["siteurl"] || defaultSiteUrl,
              logoUrl: opts["fumi_logo_url"] || null,
              iconUrl: opts["fumi_icon_url"] || null,
              coverImageUrl: opts["fumi_cover_image_url"] || null,
              accentColor: opts["fumi_accent_color"] || null,
              navigationPrimary: safeJsonParse(opts["fumi_navigation_primary"], []),
              navigationSecondary: safeJsonParse(opts["fumi_navigation_secondary"], []),
              codeInjectionHead: opts["fumi_code_injection_head"] || null,
              codeInjectionFoot: opts["fumi_code_injection_foot"] || null,
              isPrivate: opts["fumi_is_private"] === "1"
            }
          })
        ),

      listThemes: () => provide(listThemeDescriptors()),

      activateTheme: (name) =>
        provide(
          activateThemeBySlug(name).pipe(
            Effect.flatMap((res) =>
              res
                ? Effect.succeed(res)
                : Effect.fail(new CmsAdapterError({ code: "NOT_FOUND", message: `Theme '${name}' not found.` }))
            )
          )
        ),

      searchReplaceUrls: (input) => provide(runFumiSearchReplace(input)),

      streamPortableExportZip: () =>
        Stream.fromEffect(
          provide(
            Effect.gen(function* () {
              const wxrXml = yield* exportSiteWxr(defaultSiteUrl)
              const manifest = JSON.stringify(
                {
                  engine: "fumi",
                  version: FUMI_CAPABILITIES.engineVersion,
                  exportedAt: new Date().toISOString()
                },
                null,
                2
              )
              return zipSync({
                "export.wxr.xml": strToU8(wxrXml),
                "fumi-manifest.json": strToU8(manifest)
              })
            })
          )
        ),

      engineFacet: {
        _engine: "fumi",
        fumi: fumiFacet
      }
    }

    return adapter
  })

export const FumiCmsAdapterLive: Layer.Layer<CmsAdapter, never, FumiPorts> = Layer.effect(
  CmsAdapter,
  makeFumiCmsAdapter()
)

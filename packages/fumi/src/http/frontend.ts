/**
 * Public FSE Block Theme SSR Frontend, RSS Feed, Sitemap, Robots, and oEmbed.
 */
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { BlobStore, CommentPort, SearchPort } from "@spookysh/core/ports"
import { renderBlocksMarkup, type BlockRenderProvider, type RenderPostItem } from "../blocks/renderer.ts"
import type { FumiHookRegistry } from "../extensions/hooks.ts"
import { escapeAttr, escapeHtml, escUrl, type FumiPorts, safeJsonParse, wpDateToIso } from "../ports.ts"
import {
  getActiveThemeBundle,
  getAllOptions,
  getGlobalStylesOverrides,
  getPostBySlug,
  getPostMetaMap,
  getPostTerms,
  getStaffUserById,
  listCustomPostTypes,
  listCustomTaxonomies,
  listFseTemplates,
  listPosts,
  listTermsForTaxonomy,
  matchRedirect,
  type DecodedWpPost,
  type StoreError
} from "../store/data.ts"
import {
  resolveFseTemplate,
  resolveFseTemplatePart,
  type FseHierarchyInput
} from "../theme/hierarchy.ts"
import { compileThemeJsonCss } from "../theme/style-engine.ts"
import { wpJson } from "./rest-wp.ts"

const toRenderPost = (
  post: DecodedWpPost,
  siteUrl: string
): Effect.Effect<RenderPostItem, StoreError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const cleanUrl = siteUrl.replace(/\/+$/, "")
    const terms = yield* getPostTerms(post.ID)
    const meta = yield* getPostMetaMap(post.ID)
    const author = yield* getStaffUserById(post.post_author)

    const permalink =
      post.post_type === "post" || post.post_type === "page"
        ? `${cleanUrl}/${post.post_name}/`
        : `${cleanUrl}/${post.post_type}/${post.post_name}/`

    const termsByTaxonomy: Record<
      string,
      Array<{ readonly name: string; readonly slug: string; readonly url: string }>
    > = {}
    for (const t of terms) {
      const base = t.taxonomy === "category" ? "category" : t.taxonomy === "post_tag" ? "tag" : t.taxonomy
      const list = termsByTaxonomy[t.taxonomy] ?? []
      list.push({ name: t.name, slug: t.slug, url: `${cleanUrl}/${base}/${t.slug}/` })
      termsByTaxonomy[t.taxonomy] = list
    }

    return {
      id: post.ID,
      slug: post.post_name,
      title: post.post_title,
      content: post.post_content,
      excerpt: post.post_excerpt,
      type: post.post_type,
      status: post.post_status,
      date: wpDateToIso(post.post_date),
      modified: wpDateToIso(post.post_modified || post.post_date),
      permalink,
      authorName: author?.displayName ?? "Admin",
      authorUrl: `${cleanUrl}/author/${author?.nicename ?? "admin"}/`,
      featuredImageUrl: meta["_fumi_feature_image_url"] || null,
      featuredImageAlt: meta["_fumi_feature_image_alt"] || null,
      categories: termsByTaxonomy["category"] ?? [],
      tags: termsByTaxonomy["post_tag"] ?? [],
      termsByTaxonomy
    }
  })

const buildHtmlDocument = (opts: {
  readonly title: string
  readonly description: string
  readonly lang: string
  readonly themeCss: string
  readonly themeSlug: string
  readonly templateSlug: string
  readonly bodyHtml: string
  readonly headExtra: string
  readonly footerExtra: string
  readonly siteUrl: string
}): string => `<!DOCTYPE html>
<html lang="${escapeAttr(opts.lang)}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeAttr(opts.description)}" />
  <link rel="alternate" type="application/rss+xml" title="${escapeAttr(opts.title)} Feed" href="${escUrl(`${opts.siteUrl}/feed/`)}" />
  <style id="fumi-theme-json-css">${opts.themeCss}</style>
  ${opts.headExtra}
</head>
<body class="wp-embed-responsive fumi-theme-${escapeAttr(opts.themeSlug)} fumi-template-${escapeAttr(opts.templateSlug)}">
  <div class="wp-site-blocks">${opts.bodyHtml}</div>
  ${opts.footerExtra}
</body>
</html>`

export const handleFrontendRequest = (
  request: Request,
  url: URL,
  opts: { readonly defaultSiteUrl: string; readonly hookRegistry: FumiHookRegistry }
): Effect.Effect<Response, StoreError, FumiPorts> =>
  Effect.gen(function* () {
    const pathname = url.pathname
    const options = yield* getAllOptions()
    const siteUrl = (options["siteurl"] || opts.defaultSiteUrl).replace(/\/+$/, "")
    const siteTitle = options["blogname"] || "Fumi Site"
    const siteDesc = options["blogdescription"] || ""
    const lang = (options["WPLANG"] || "en-US").replace("_", "-")
    const postsPerPage = Number.parseInt(options["posts_per_page"] ?? "10", 10) || 10
    const navigation = safeJsonParse<ReadonlyArray<{ readonly label: string; readonly url: string }>>(
      options["fumi_navigation_primary"],
      [{ label: "Home", url: "/" }]
    )

    // 1. Check active redirects
    const redirect = yield* matchRedirect(pathname)
    if (redirect) {
      return Response.redirect(
        redirect.targetUrl.startsWith("http") ? redirect.targetUrl : `${siteUrl}${redirect.targetUrl}`,
        redirect.statusCode
      )
    }

    // 2. robots.txt
    if (pathname === "/robots.txt") {
      const body = `User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\nSitemap: ${siteUrl}/sitemap.xml\n`
      return new Response(body, {
        status: 200,
        headers: { "content-type": "text/plain; charset=utf-8" }
      })
    }

    // 3. RSS 2.0 Feed (/feed or /feed/)
    if (pathname === "/feed" || pathname === "/feed/") {
      const posts = yield* listPosts({ postType: "post", status: "publish", perPage: 20, page: 1 })
      const itemsXml = posts.items
        .map((p) => {
          const link = `${siteUrl}/${p.post_name}/`
          const pubDate = new Date(wpDateToIso(p.post_date)).toUTCString()
          return `    <item>
      <title>${escapeHtml(p.post_title)}</title>
      <link>${escapeHtml(link)}</link>
      <guid isPermaLink="true">${escapeHtml(link)}</guid>
      <pubDate>${pubDate}</pubDate>
      <description><![CDATA[${p.post_excerpt || p.post_content.slice(0, 300)}]]></description>
    </item>`
        })
        .join("\n")

      const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeHtml(siteTitle)}</title>
    <link>${escapeHtml(siteUrl)}</link>
    <description>${escapeHtml(siteDesc)}</description>
    <language>${escapeHtml(lang)}</language>
    <atom:link href="${escapeHtml(`${siteUrl}/feed/`)}" rel="self" type="application/rss+xml" />
${itemsXml}
  </channel>
</rss>`
      return new Response(rss, {
        status: 200,
        headers: { "content-type": "application/rss+xml; charset=utf-8" }
      })
    }

    // 4. XML Sitemap (/sitemap.xml)
    if (pathname === "/sitemap.xml") {
      const posts = yield* listPosts({ postType: "post", status: "publish", perPage: 100, page: 1 })
      const pages = yield* listPosts({ postType: "page", status: "publish", perPage: 100, page: 1 })
      const urls = [
        `<url><loc>${escapeHtml(`${siteUrl}/`)}</loc></url>`,
        ...posts.items.map(
          (p) =>
            `<url><loc>${escapeHtml(`${siteUrl}/${p.post_name}/`)}</loc><lastmod>${wpDateToIso(p.post_modified || p.post_date)}</lastmod></url>`
        ),
        ...pages.items.map(
          (p) =>
            `<url><loc>${escapeHtml(`${siteUrl}/${p.post_name}/`)}</loc><lastmod>${wpDateToIso(p.post_modified || p.post_date)}</lastmod></url>`
        )
      ].join("\n  ")
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  ${urls}\n</urlset>`
      return new Response(xml, {
        status: 200,
        headers: { "content-type": "application/xml; charset=utf-8" }
      })
    }

    // 5. oEmbed (/oembed/1.0/embed or /wp-json/oembed/1.0/embed)
    if (pathname === "/oembed/1.0/embed" || pathname === "/wp-json/oembed/1.0/embed") {
      const targetUrl = url.searchParams.get("url") ?? ""
      let slug = ""
      try {
        const parsed = new URL(targetUrl)
        slug = parsed.pathname.replace(/^\/+|\/+$/g, "")
      } catch {
        slug = ""
      }
      const post = slug ? yield* getPostBySlug(slug) : null
      if (!post) {
        return wpJson({ code: "oembed_invalid_url", message: "No embed found.", data: { status: 404 } }, { status: 404 })
      }
      return wpJson({
        version: "1.0",
        provider_name: siteTitle,
        provider_url: siteUrl,
        title: post.post_title,
        type: "rich",
        width: 600,
        height: 338,
        html: `<blockquote class="wp-embedded-content"><a href="${escUrl(`${siteUrl}/${post.post_name}/`)}">${escapeHtml(post.post_title)}</a></blockquote>`
      })
    }

    // 6. Serve local media blobs if path starts with /uploads/
    if (pathname.startsWith("/uploads/")) {
      const blobStore = yield* BlobStore
      const key = pathname.slice(1)
      const obj = yield* blobStore.get(key)
      if (obj) {
        return new Response(obj.stream, {
          status: 200,
          headers: {
            "content-type": obj.contentType,
            "content-length": String(obj.byteSize),
            "cache-control": "public, max-age=31536000, immutable"
          }
        })
      }
    }

    // 7. Resolve active FSE theme + DB template overrides + Global Styles CSS
    const activeTheme = yield* getActiveThemeBundle()
    const globalOverrides = yield* getGlobalStylesOverrides()
    const themeCss = compileThemeJsonCss(activeTheme.themeJson, globalOverrides)
    const dbTemplatesList = yield* listFseTemplates("wp_template")
    const dbPartsList = yield* listFseTemplates("wp_template_part")
    const dbTemplates = new Map(dbTemplatesList.map((t) => [t.slug, t.content]))
    const dbParts = new Map(dbPartsList.map((t) => [t.slug, t.content]))

    // Determine route kind & load content
    const segments = pathname.split("/").filter(Boolean)
    const searchQuery = url.searchParams.get("s")
    const pageNum = Math.max(1, Number.parseInt(url.searchParams.get("paged") ?? "1", 10) || 1)

    let hierarchyInput: FseHierarchyInput = { kind: "404" }
    let statusCode = 200
    let pageTitle = siteTitle
    let singlePost: RenderPostItem | null = null
    let queryPostsList: ReadonlyArray<RenderPostItem> = []
    let totalPages = 1
    let archiveTitle: string | undefined

    if (searchQuery !== null) {
      hierarchyInput = { kind: "search" }
      pageTitle = `Search: ${searchQuery} - ${siteTitle}`
      const searchPort = yield* SearchPort
      const hits = yield* searchPort.query({ text: searchQuery, limit: postsPerPage })
      if (hits.length > 0) {
        const res = yield* listPosts({ postType: "post", status: "publish", search: searchQuery, perPage: postsPerPage, page: pageNum })
        const rendered: RenderPostItem[] = []
        for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
        queryPostsList = rendered
        totalPages = res.totalPages
      } else {
        const res = yield* listPosts({ postType: "post", status: "publish", search: searchQuery, perPage: postsPerPage, page: pageNum })
        const rendered: RenderPostItem[] = []
        for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
        queryPostsList = rendered
        totalPages = res.totalPages
      }
    } else if (segments.length === 0) {
      hierarchyInput = { kind: "front-page" }
      const res = yield* listPosts({ postType: "post", status: "publish", perPage: postsPerPage, page: pageNum })
      const rendered: RenderPostItem[] = []
      for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
      queryPostsList = rendered
      totalPages = res.totalPages
    } else if (segments[0] === "category" && segments[1]) {
      const catSlug = decodeURIComponent(segments[1])
      const terms = yield* listTermsForTaxonomy("category")
      const term = terms.find((t) => t.slug === catSlug)
      if (term) {
        hierarchyInput = { kind: "category", slug: catSlug }
        archiveTitle = `Category: ${term.name}`
        pageTitle = `${term.name} - ${siteTitle}`
        const res = yield* listPosts({ postType: "post", status: "publish", taxonomy: "category", termSlug: catSlug, perPage: postsPerPage, page: pageNum })
        const rendered: RenderPostItem[] = []
        for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
        queryPostsList = rendered
        totalPages = res.totalPages
      } else {
        statusCode = 404
        hierarchyInput = { kind: "404" }
        pageTitle = `Page Not Found - ${siteTitle}`
      }
    } else if (segments[0] === "tag" && segments[1]) {
      const tagSlug = decodeURIComponent(segments[1])
      const terms = yield* listTermsForTaxonomy("post_tag")
      const term = terms.find((t) => t.slug === tagSlug)
      if (term) {
        hierarchyInput = { kind: "tag", slug: tagSlug }
        archiveTitle = `Tag: ${term.name}`
        pageTitle = `${term.name} - ${siteTitle}`
        const res = yield* listPosts({ postType: "post", status: "publish", taxonomy: "post_tag", termSlug: tagSlug, perPage: postsPerPage, page: pageNum })
        const rendered: RenderPostItem[] = []
        for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
        queryPostsList = rendered
        totalPages = res.totalPages
      } else {
        statusCode = 404
        hierarchyInput = { kind: "404" }
        pageTitle = `Page Not Found - ${siteTitle}`
      }
    } else if (segments.length === 1) {
      const slug = decodeURIComponent(segments[0]!)
      const cpts = yield* listCustomPostTypes()
      const matchedCpt = cpts.find((c) => c.slug === slug || c.restBase === slug)
      const post = yield* getPostBySlug(slug)
      if (post && post.post_status === "publish") {
        const meta = yield* getPostMetaMap(post.ID)
        singlePost = yield* toRenderPost(post, siteUrl)
        pageTitle = `${post.post_title} - ${siteTitle}`
        hierarchyInput = {
          kind: post.post_type === "page" ? "page" : "single",
          postType: post.post_type,
          slug: post.post_name,
          customPageTemplate: meta["_wp_page_template"] || null
        }
      } else if (matchedCpt && matchedCpt.hasArchive) {
        hierarchyInput = { kind: "archive-post-type", postType: matchedCpt.slug }
        archiveTitle = matchedCpt.label
        pageTitle = `${matchedCpt.label} - ${siteTitle}`
        const res = yield* listPosts({ postType: matchedCpt.slug, status: "publish", perPage: postsPerPage, page: pageNum })
        const rendered: RenderPostItem[] = []
        for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
        queryPostsList = rendered
        totalPages = res.totalPages
      } else {
        statusCode = 404
        hierarchyInput = { kind: "404" }
        pageTitle = `Page Not Found - ${siteTitle}`
      }
    } else if (segments.length === 2) {
      const first = decodeURIComponent(segments[0]!)
      const second = decodeURIComponent(segments[1]!)
      const customTaxes = yield* listCustomTaxonomies()
      const matchedTax = customTaxes.find((t) => t.slug === first || t.restBase === first)
      if (matchedTax) {
        hierarchyInput = { kind: "taxonomy", taxonomy: matchedTax.slug, slug: second }
        archiveTitle = `${matchedTax.label}: ${second}`
        pageTitle = `${second} - ${siteTitle}`
        const res = yield* listPosts({ postType: matchedTax.postTypes[0] ?? "post", status: "publish", taxonomy: matchedTax.slug, termSlug: second, perPage: postsPerPage, page: pageNum })
        const rendered: RenderPostItem[] = []
        for (const p of res.items) rendered.push(yield* toRenderPost(p, siteUrl))
        queryPostsList = rendered
        totalPages = res.totalPages
      } else {
        const post = yield* getPostBySlug(second, first)
        if (post && post.post_status === "publish") {
          singlePost = yield* toRenderPost(post, siteUrl)
          pageTitle = `${post.post_title} - ${siteTitle}`
          hierarchyInput = { kind: "single", postType: post.post_type, slug: post.post_name }
        } else {
          statusCode = 404
          hierarchyInput = { kind: "404" }
          pageTitle = `Page Not Found - ${siteTitle}`
        }
      }
    } else {
      statusCode = 404
      hierarchyInput = { kind: "404" }
      pageTitle = `Page Not Found - ${siteTitle}`
    }

    // Preload comments for singlePost if present
    const commentsPort = yield* CommentPort
    const preloadedComments = singlePost
      ? yield* commentsPort.listForPost(String(singlePost.id), { includePending: false })
      : []

    // Preload latest posts for dynamic blocks (`core/latest-posts`, non-inherited `core/query`)
    const latestPostsRaw = yield* listPosts({ postType: "post", status: "publish", perPage: 10, page: 1 })
    const latestPosts: RenderPostItem[] = []
    for (const lp of latestPostsRaw.items) {
      latestPosts.push(yield* toRenderPost(lp, siteUrl))
    }

    const resolvedTemplate = resolveFseTemplate(hierarchyInput, activeTheme, dbTemplates)

    const provider: BlockRenderProvider = {
      site: {
        title: siteTitle,
        tagline: siteDesc,
        siteUrl,
        postsPerPage,
        navigation
      },
      queryPosts: async (q) => {
        const slice = latestPosts.slice(0, q.perPage ?? 5)
        return { posts: slice, total: slice.length, totalPages: 1, page: 1 }
      },
      getTemplatePart: async (slug) => resolveFseTemplatePart(slug, activeTheme, dbParts),
      getPattern: async (slug) => activeTheme.patterns.find((p) => p.name === slug)?.content ?? null,
      getCommentsForPost: async (postId) => {
        if (!singlePost || singlePost.id !== postId) return []
        return preloadedComments.map((c) => ({
          id: c.id,
          parentId: c.parentId,
          authorName: c.authorName,
          authorUrl: c.authorUrl,
          contentHtml: c.contentHtml,
          createdAt: c.createdAt
        }))
      },
      applyContentFilter: async (html, post) =>
        opts.hookRegistry.applyTheContent(html, {
          postId: post?.id,
          postType: post?.type,
          slug: post?.slug,
          siteUrl
        }),
      applyTitleFilter: async (title, post) =>
        opts.hookRegistry.applyTheTitle(title, {
          postId: post?.id,
          postType: post?.type,
          slug: post?.slug,
          siteUrl
        })
    }

    const bodyHtml = yield* Effect.promise(() =>
      renderBlocksMarkup(
        resolvedTemplate.content,
        {
          post: singlePost,
          posts: queryPostsList,
          page: pageNum,
          totalPages,
          archiveTitle,
          searchQuery: searchQuery ?? undefined,
          basePath: pathname
        },
        provider
      )
    )

    const hookSnippets = yield* Effect.promise(() =>
      opts.hookRegistry.collectHeadFooter({
        postId: singlePost?.id,
        postType: singlePost?.type,
        slug: singlePost?.slug,
        siteUrl
      })
    )

    const headExtra = [options["fumi_code_injection_head"] || "", hookSnippets.head].filter(Boolean).join("\n")
    const footerExtra = [options["fumi_code_injection_foot"] || "", hookSnippets.footer].filter(Boolean).join("\n")

    const docHtml = buildHtmlDocument({
      title: pageTitle,
      description: siteDesc,
      lang,
      themeCss,
      themeSlug: activeTheme.slug,
      templateSlug: resolvedTemplate.slug,
      bodyHtml,
      headExtra,
      footerExtra,
      siteUrl
    })

    return new Response(docHtml, {
      status: statusCode,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-fumi-theme": activeTheme.slug,
        "x-fumi-template": resolvedTemplate.slug
      }
    })
  })

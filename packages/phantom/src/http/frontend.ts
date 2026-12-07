import { Effect } from "effect"
import { BlobStore } from "../ports/index.ts"
import type { PhantomHookRegistry } from "../extensions/hooks.ts"
import {
  getActiveTheme,
  getAllSettingsMap,
  getPostByIdOrSlug,
  getSiteContext,
  getTagByIdOrSlug,
  getUserByIdOrSlug,
  listPosts,
  listRedirects,
  listTags,
  listUsers
} from "../repo.ts"
import { compilePostNqlPredicate } from "../nql/index.ts"
import {
  collectRoutesManifestPaths,
  computeHreflangAlternates,
  detectRouteLocale,
  matchCollectionIndex,
  matchCollectionPost,
  matchStaticRoute,
  normalizeRoutePath,
  parseRoutesYamlOrDefault,
  resolvePostUrlPath
} from "../routes/index.ts"
import { buildGhostHeadHtml, renderThemeTemplate, resolveGhostTemplate } from "../theme/index.ts"
import { type PhantomPostHydrated, normalizeSiteUrl } from "../types.ts"
import { htmlResponse, trimSlashes } from "./utils.ts"

const MIME_BY_EXT: Record<string, string> = {
  css: "text/css; charset=utf-8",
  js: "application/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8"
}

const buildHeadFoot = (opts: {
  readonly path: string
  readonly siteTitle: string
  readonly siteUrl: string
  readonly title: string
  readonly description: string
  readonly canonicalUrl: string
  readonly ogType?: "website" | "article"
  readonly ogImage?: string | null
  readonly twitterTitle?: string | null
  readonly twitterDescription?: string | null
  readonly twitterImage?: string | null
  readonly alternates?: ReadonlyArray<{ readonly hreflang: string; readonly href: string }>
  readonly siteHead: string | null
  readonly siteFoot: string | null
  readonly postHead?: string | null
  readonly postFoot?: string | null
  readonly hooks: PhantomHookRegistry
}) =>
  Effect.promise(() => {
    const defaultHead = buildGhostHeadHtml({
      siteTitle: opts.siteTitle,
      siteUrl: opts.siteUrl,
      title: opts.title,
      description: opts.description,
      canonicalUrl: opts.canonicalUrl,
      ogType: opts.ogType,
      ogImage: opts.ogImage,
      twitterTitle: opts.twitterTitle,
      twitterDescription: opts.twitterDescription,
      twitterImage: opts.twitterImage,
      alternates: opts.alternates,
      siteHead: opts.siteHead,
      postHead: opts.postHead
    })
    const defaultFoot = [opts.siteFoot ?? "", opts.postFoot ?? ""].filter(Boolean).join("\n")
    return opts.hooks.runHeadFoot({ path: opts.path, head: defaultHead, foot: defaultFoot })
  })

export const handlePublicFrontend = (
  req: Request,
  url: URL,
  siteUrl: string,
  hooks: PhantomHookRegistry
) =>
  Effect.gen(function*() {
    const baseUrl = normalizeSiteUrl(siteUrl)
    const pathname = url.pathname

    // 1. Check redirects
    const redirects = yield* listRedirects()
    for (const r of redirects) {
      if (r.from_path === pathname || r.from_path.replace(/\/+$/, "") === pathname.replace(/\/+$/, "")) {
        const rawTo = r.to_path.trim()
        if (!rawTo || /[\u0000-\u001f\u007f]/.test(rawTo)) continue
        let target: string
        if (/^https?:\/\//i.test(rawTo)) {
          target = rawTo
        } else if (rawTo.startsWith("/") && !rawTo.startsWith("//") && !rawTo.includes("\\")) {
          target = `${baseUrl}${rawTo}`
        } else if (!rawTo.includes(":") && !rawTo.startsWith("//") && !rawTo.includes("\\")) {
          target = `${baseUrl}/${rawTo}`
        } else {
          continue
        }
        return Response.redirect(target, r.permanent === 1 ? 301 : 302)
      }
    }

    // 2. Serve theme assets under /assets/*
    if (pathname.startsWith("/assets/")) {
      const theme = yield* getActiveTheme()
      const assetPath = pathname.slice(1) // "assets/css/screen.css"
      if (assetPath.includes("..") || assetPath.includes("\\") || assetPath.includes("\0")) {
        return new Response("Invalid asset path", { status: 400 })
      }
      const content = Object.prototype.hasOwnProperty.call(theme.files, assetPath)
        ? theme.files[assetPath]
        : undefined
      if (content !== undefined) {
        const ext = assetPath.split(".").pop()?.toLowerCase() ?? ""
        const contentType = MIME_BY_EXT[ext] ?? "application/octet-stream"
        const headers: Record<string, string> = {
          "content-type": contentType,
          "cache-control": "public, max-age=3600",
          "x-content-type-options": "nosniff"
        }
        if (ext === "svg" || contentType.startsWith("image/svg")) {
          headers["content-security-policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        }
        return new Response(content, { status: 200, headers })
      }
      return new Response("Asset not found", { status: 404 })
    }

    // 3. Serve uploaded media blobs under /content/images/*
    if (pathname.startsWith("/content/images/")) {
      let decodedPath = pathname
      try {
        decodedPath = decodeURIComponent(pathname)
      } catch {
        return new Response("Invalid media path", { status: 400 })
      }
      if (
        !decodedPath.startsWith("/content/images/") ||
        decodedPath.includes("..") ||
        decodedPath.includes("\\") ||
        decodedPath.includes("\0")
      ) {
        return new Response("Invalid media path", { status: 400 })
      }
      const blobs = yield* BlobStore
      const key = decodedPath.slice(1)
      const blob = yield* blobs.get(key)
      if (blob) {
        const headers: Record<string, string> = {
          "content-type": blob.contentType,
          "cache-control": "public, max-age=31536000, immutable",
          "x-content-type-options": "nosniff"
        }
        if (blob.contentType.toLowerCase().startsWith("image/svg") || key.toLowerCase().endsWith(".svg")) {
          headers["content-security-policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
        }
        return new Response(blob.stream, { status: 200, headers })
      }
      return new Response("Media not found", { status: 404 })
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      return new Response("Method Not Allowed", { status: 405 })
    }

    const [site, settingsMap, theme, allPublishedRes, allTags, allAuthors] = yield* Effect.all([
      getSiteContext(baseUrl),
      getAllSettingsMap(),
      getActiveTheme(),
      listPosts({ siteUrl: baseUrl, type: "all", status: "published", limit: 100 }),
      listTags(baseUrl),
      listUsers(baseUrl, false)
    ])

    const routesConfig = parseRoutesYamlOrDefault(settingsMap.routes_yaml)
    const allPosts: ReadonlyArray<PhantomPostHydrated> = allPublishedRes.posts.map((p) => ({
      ...p,
      url: `${baseUrl}${resolvePostUrlPath(routesConfig, p)}`
    }))
    const publishedPostsOnly = allPosts.filter((p) => p.type === "post")
    const knownPaths = new Set<string>(
      collectRoutesManifestPaths(routesConfig, publishedPostsOnly, 12).map(normalizeRoutePath)
    )
    for (const p of allPosts) {
      knownPaths.add(normalizeRoutePath(resolvePostUrlPath(routesConfig, p)))
    }
    const routeLocale = detectRouteLocale(pathname, site.locale)
    const alternates = computeHreflangAlternates(baseUrl, pathname, knownPaths)
    const rel = trimSlashes(pathname)
    const segments = rel ? rel.split("/") : []

    // 4a. routes.yaml static routes (e.g. /, /ja/, /pricing/, /ja/pricing/)
    const staticRoute = matchStaticRoute(routesConfig, pathname)
    if (staticRoute) {
      let boundPage: PhantomPostHydrated | undefined
      if (staticRoute.data?.startsWith("page.")) {
        const slug = staticRoute.data.slice("page.".length)
        const foundPage = allPosts.find((p) => p.type === "page" && p.slug === slug)
        if (foundPage) {
          const transformedHtml = yield* Effect.promise(() =>
            hooks.runPostHtml({
              postId: foundPage.id,
              slug: foundPage.slug,
              title: foundPage.title,
              html: foundPage.html
            })
          )
          boundPage = { ...foundPage, html: transformedHtml }
        }
      }
      const metaTitle = boundPage ? (boundPage.meta_title ?? boundPage.title) : site.title
      const metaDescription = boundPage
        ? (boundPage.meta_description ?? boundPage.excerpt ?? site.description)
        : site.description
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: metaTitle,
        description: metaDescription,
        canonicalUrl: boundPage?.canonical_url ?? `${baseUrl}${staticRoute.path}`,
        ogType: "website",
        ogImage: boundPage?.og_image ?? boundPage?.feature_image ?? site.cover_image,
        alternates,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        postHead: boundPage?.codeinjection_head,
        postFoot: boundPage?.codeinjection_foot,
        hooks
      })
      const tpl = resolveGhostTemplate(theme.files, [
        staticRoute.template,
        boundPage?.custom_template,
        boundPage ? `page-${boundPage.slug}` : undefined,
        staticRoute.path === "/" || staticRoute.path === "/ja/" ? "home" : "page",
        "index"
      ])
      const contexts =
        staticRoute.path === "/" || staticRoute.path === "/ja/"
          ? ["home", "index", ...(boundPage ? ["page"] : [])]
          : ["page"]
      const html = renderThemeTemplate(theme.files, tpl, {
        site,
        locale: routeLocale,
        contexts,
        metaTitle,
        metaDescription,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        ...(boundPage ? { page: boundPage } : {}),
        posts: publishedPostsOnly.slice(0, staticRoute.limit ?? 12),
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    // 4b. routes.yaml collection index (e.g. /blog/, /ja/blog/, /docs/, /compare/)
    const collectionIndex = matchCollectionIndex(routesConfig, pathname)
    if (collectionIndex) {
      const { collection, page: pageNum } = collectionIndex
      let filtered = publishedPostsOnly
      if (collection.filter) {
        try {
          const pred = compilePostNqlPredicate(collection.filter)
          filtered = publishedPostsOnly.filter(pred)
        } catch {
          filtered = []
        }
      }
      const perPage = collection.limit ?? 12
      const totalPages = Math.max(1, Math.ceil(filtered.length / perPage))
      if (pageNum > totalPages && filtered.length > 0) {
        return htmlResponse("<h1>404 Not Found</h1>", 404)
      }
      const startIdx = (pageNum - 1) * perPage
      const pagePosts = filtered.slice(startIdx, startIdx + perPage)
      const canonicalUrl =
        pageNum > 1
          ? `${baseUrl}${collection.path.replace(/\/+$/, "")}/page/${pageNum}/`
          : `${baseUrl}${collection.path}`
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: site.title,
        description: site.description,
        canonicalUrl,
        ogType: "website",
        alternates,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        hooks
      })
      const tpl = resolveGhostTemplate(theme.files, [collection.template, "index"])
      const contexts = pageNum > 1 ? ["index", "paged"] : ["index"]
      const html = renderThemeTemplate(theme.files, tpl, {
        site,
        locale: routeLocale,
        paginationBasePath: collection.path,
        contexts,
        metaTitle: site.title,
        metaDescription: site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        posts: pagePosts,
        pagination: {
          page: pageNum,
          prev: pageNum > 1 ? pageNum - 1 : null,
          next: pageNum < totalPages ? pageNum + 1 : null,
          pages: totalPages,
          total: filtered.length,
          limit: perPage
        },
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    // 4c. routes.yaml collection-prefixed post (e.g. /blog/{slug}/, /ja/docs/{slug}/)
    const collectionPost = matchCollectionPost(routesConfig, pathname, publishedPostsOnly)
    if (collectionPost) {
      const found = collectionPost.post
      const transformedHtml = yield* Effect.promise(() =>
        hooks.runPostHtml({
          postId: found.id,
          slug: found.slug,
          title: found.title,
          html: found.html
        })
      )
      const postWithHooks: PhantomPostHydrated = { ...found, html: transformedHtml }
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: found.meta_title ?? found.title,
        description: found.meta_description ?? found.excerpt,
        canonicalUrl: found.canonical_url ?? found.url,
        ogType: "article",
        ogImage: found.og_image ?? found.feature_image,
        twitterTitle: found.twitter_title,
        twitterDescription: found.twitter_description,
        twitterImage: found.twitter_image,
        alternates,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        postHead: found.codeinjection_head,
        postFoot: found.codeinjection_foot,
        hooks
      })
      const tpl = resolveGhostTemplate(
        theme.files,
        [found.custom_template, `post-${found.slug}`, "post"],
        "post"
      )
      const html = renderThemeTemplate(theme.files, tpl, {
        site,
        locale: routeLocale,
        contexts: ["post"],
        metaTitle: found.meta_title ?? found.title,
        metaDescription: found.meta_description ?? found.excerpt,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        post: postWithHooks,
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    // Homepage or /page/:num/
    if (segments.length === 0 || (segments[0] === "page" && segments[1] && /^\d+$/.test(segments[1]))) {
      const pageNum = segments[0] === "page" ? Math.max(1, Number.parseInt(segments[1]!, 10)) : 1
      const pageRes = yield* listPosts({ siteUrl: baseUrl, type: "post", status: "published", page: pageNum, limit: 12 })
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: site.title,
        description: site.description,
        canonicalUrl: pageNum > 1 ? `${baseUrl}/page/${pageNum}/` : `${baseUrl}/`,
        alternates,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        hooks
      })
      const contexts = pageNum > 1 ? ["index", "paged"] : ["home", "index"]
      const tpl = pageNum === 1 ? resolveGhostTemplate(theme.files, ["home", "index"]) : "index"
      const html = renderThemeTemplate(theme.files, tpl, {
        site,
        locale: routeLocale,
        contexts,
        metaTitle: site.title,
        metaDescription: site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        posts: pageRes.posts.map((p) => ({ ...p, url: `${baseUrl}${resolvePostUrlPath(routesConfig, p)}` })),
        pagination: pageRes.pagination,
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    // Tag archive: /tag/:slug/
    if (segments[0] === "tag" && segments[1]) {
      const tag = yield* getTagByIdOrSlug({ slug: segments[1], siteUrl: baseUrl })
      if (!tag) return htmlResponse("<h1>404 Tag Not Found</h1>", 404)
      const pageRes = yield* listPosts({
        siteUrl: baseUrl,
        type: "post",
        status: "published",
        filter: `tag:${tag.slug}`,
        limit: 12
      })
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: `${tag.name} — ${site.title}`,
        description: tag.description ?? site.description,
        canonicalUrl: tag.url,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        hooks
      })
      const tagTpl = resolveGhostTemplate(theme.files, [`tag-${tag.slug}`, "tag", "index"])
      const html = renderThemeTemplate(theme.files, tagTpl, {
        site,
        locale: routeLocale,
        contexts: ["tag"],
        metaTitle: `${tag.name} — ${site.title}`,
        metaDescription: tag.description ?? site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        tag,
        posts: pageRes.posts.map((p) => ({ ...p, url: `${baseUrl}${resolvePostUrlPath(routesConfig, p)}` })),
        pagination: pageRes.pagination,
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    // Author archive: /author/:slug/
    if (segments[0] === "author" && segments[1]) {
      const author = yield* getUserByIdOrSlug({ slug: segments[1], siteUrl: baseUrl, includePrivate: false })
      if (!author) return htmlResponse("<h1>404 Author Not Found</h1>", 404)
      const pageRes = yield* listPosts({
        siteUrl: baseUrl,
        type: "post",
        status: "published",
        filter: `author:${author.slug}`,
        limit: 12
      })
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: `${author.name} — ${site.title}`,
        description: author.bio ?? site.description,
        canonicalUrl: author.url,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        hooks
      })
      const authorTpl = resolveGhostTemplate(theme.files, [`author-${author.slug}`, "author", "index"])
      const html = renderThemeTemplate(theme.files, authorTpl, {
        site,
        locale: routeLocale,
        contexts: ["author"],
        metaTitle: `${author.name} — ${site.title}`,
        metaDescription: author.bio ?? site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        author,
        posts: pageRes.posts.map((p) => ({ ...p, url: `${baseUrl}${resolvePostUrlPath(routesConfig, p)}` })),
        pagination: pageRes.pagination,
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    // Single post or page: /:slug/
    if (segments.length === 1) {
      const found = yield* getPostByIdOrSlug({ slug: segments[0], siteUrl: baseUrl })
      if (!found || found.status !== "published") {
        return htmlResponse("<h1>404 Not Found</h1>", 404)
      }
      const transformedHtml = yield* Effect.promise(() =>
        hooks.runPostHtml({
          postId: found.id,
          slug: found.slug,
          title: found.title,
          html: found.html
        })
      )
      const postWithHooks: PhantomPostHydrated = {
        ...found,
        url: `${baseUrl}${resolvePostUrlPath(routesConfig, found)}`,
        html: transformedHtml
      }
      const hf = yield* buildHeadFoot({
        path: pathname,
        siteTitle: site.title,
        siteUrl: baseUrl,
        title: found.meta_title ?? found.title,
        description: found.meta_description ?? found.excerpt,
        canonicalUrl: found.canonical_url ?? postWithHooks.url,
        ogType: found.type === "page" ? "website" : "article",
        ogImage: found.og_image ?? found.feature_image,
        twitterTitle: found.twitter_title,
        twitterDescription: found.twitter_description,
        twitterImage: found.twitter_image,
        alternates,
        siteHead: settingsMap.codeinjection_head ?? null,
        siteFoot: settingsMap.codeinjection_foot ?? null,
        postHead: found.codeinjection_head,
        postFoot: found.codeinjection_foot,
        hooks
      })
      const isPage = found.type === "page"
      const tpl = resolveGhostTemplate(
        theme.files,
        [found.custom_template, `${isPage ? "page" : "post"}-${found.slug}`, isPage ? "page" : "post"],
        isPage ? "page" : "post"
      )
      const html = renderThemeTemplate(theme.files, tpl, {
        site,
        locale: routeLocale,
        contexts: [isPage ? "page" : "post"],
        metaTitle: found.meta_title ?? found.title,
        metaDescription: found.meta_description ?? found.excerpt,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        ...(isPage ? { page: postWithHooks } : { post: postWithHooks }),
        allPosts,
        allTags,
        allAuthors
      })
      return htmlResponse(html)
    }

    return htmlResponse("<h1>404 Not Found</h1>", 404)
  })

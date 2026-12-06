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
import { renderThemeTemplate } from "../theme/index.ts"
import { escapeHtml, type PhantomPostHydrated, normalizeSiteUrl } from "../types.ts"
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

const buildHeadFoot = async (opts: {
  readonly path: string
  readonly siteTitle: string
  readonly description: string
  readonly canonicalUrl: string
  readonly siteHead: string | null
  readonly siteFoot: string | null
  readonly postHead?: string | null
  readonly postFoot?: string | null
  readonly hooks: PhantomHookRegistry
}): Promise<{ readonly head: string; readonly foot: string }> => {
  const defaultHead = [
    `<meta name="description" content="${escapeHtml(opts.description)}">`,
    `<link rel="canonical" href="${escapeHtml(opts.canonicalUrl)}">`,
    `<meta property="og:site_name" content="${escapeHtml(opts.siteTitle)}">`,
    `<meta name="generator" content="Phantom 6.80">`,
    opts.siteHead ?? "",
    opts.postHead ?? ""
  ]
    .filter(Boolean)
    .join("\n")

  const defaultFoot = [opts.siteFoot ?? "", opts.postFoot ?? ""].filter(Boolean).join("\n")
  return opts.hooks.runHeadFoot({ path: opts.path, head: defaultHead, foot: defaultFoot })
}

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

    const allPosts = allPublishedRes.posts
    const rel = trimSlashes(pathname)
    const segments = rel ? rel.split("/") : []

    // Homepage or /page/:num/
    if (segments.length === 0 || (segments[0] === "page" && segments[1] && /^\d+$/.test(segments[1]))) {
      const pageNum = segments[0] === "page" ? Math.max(1, Number.parseInt(segments[1]!, 10)) : 1
      const pageRes = yield* listPosts({ siteUrl: baseUrl, type: "post", status: "published", page: pageNum, limit: 12 })
      const hf = yield* Effect.promise(() =>
        buildHeadFoot({
          path: pathname,
          siteTitle: site.title,
          description: site.description,
          canonicalUrl: pageNum > 1 ? `${baseUrl}/page/${pageNum}/` : `${baseUrl}/`,
          siteHead: settingsMap.codeinjection_head ?? null,
          siteFoot: settingsMap.codeinjection_foot ?? null,
          hooks
        })
      )
      const contexts = pageNum > 1 ? ["index", "paged"] : ["home", "index"]
      const html = renderThemeTemplate(theme.files, "index.hbs", {
        site,
        contexts,
        metaTitle: site.title,
        metaDescription: site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        posts: pageRes.posts,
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
      const hf = yield* Effect.promise(() =>
        buildHeadFoot({
          path: pathname,
          siteTitle: site.title,
          description: tag.description ?? site.description,
          canonicalUrl: tag.url,
          siteHead: settingsMap.codeinjection_head ?? null,
          siteFoot: settingsMap.codeinjection_foot ?? null,
          hooks
        })
      )
      const html = renderThemeTemplate(theme.files, "tag.hbs", {
        site,
        contexts: ["tag"],
        metaTitle: `${tag.name} — ${site.title}`,
        metaDescription: tag.description ?? site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        tag,
        posts: pageRes.posts,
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
      const hf = yield* Effect.promise(() =>
        buildHeadFoot({
          path: pathname,
          siteTitle: site.title,
          description: author.bio ?? site.description,
          canonicalUrl: author.url,
          siteHead: settingsMap.codeinjection_head ?? null,
          siteFoot: settingsMap.codeinjection_foot ?? null,
          hooks
        })
      )
      const html = renderThemeTemplate(theme.files, "author.hbs", {
        site,
        contexts: ["author"],
        metaTitle: `${author.name} — ${site.title}`,
        metaDescription: author.bio ?? site.description,
        ghostHeadHtml: hf.head,
        ghostFootHtml: hf.foot,
        author,
        posts: pageRes.posts,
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
      const postWithHooks: PhantomPostHydrated = { ...found, html: transformedHtml }
      const hf = yield* Effect.promise(() =>
        buildHeadFoot({
          path: pathname,
          siteTitle: site.title,
          description: found.meta_description ?? found.excerpt,
          canonicalUrl: found.canonical_url ?? found.url,
          siteHead: settingsMap.codeinjection_head ?? null,
          siteFoot: settingsMap.codeinjection_foot ?? null,
          postHead: found.codeinjection_head,
          postFoot: found.codeinjection_foot,
          hooks
        })
      )
      const isPage = found.type === "page"
      const tpl = found.custom_template
        ? `${found.custom_template}.hbs`
        : isPage
          ? "page.hbs"
          : "post.hbs"
      const html = renderThemeTemplate(theme.files, theme.files[tpl] ? tpl : isPage ? "page.hbs" : "post.hbs", {
        site,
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

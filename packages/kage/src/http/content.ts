import { Effect } from "effect"
import { SearchPort } from "@spookysh/core/ports"
import {
  getPostByIdOrSlug,
  getSiteContext,
  getTagByIdOrSlug,
  getUserByIdOrSlug,
  listPosts,
  listTags,
  listTiers,
  listUsers,
  verifyContentApiKey
} from "../repo.ts"
import { ghostError, jsonResponse, parseLimit, parsePage, trimSlashes } from "./utils.ts"

export const handleContentApi = (req: Request, url: URL, siteUrl: string) =>
  Effect.gen(function*() {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return ghostError("Method not allowed", 405, "MethodNotAllowedError")
    }

    const key = url.searchParams.get("key")
    if (!key) {
      return ghostError("Unknown Content API Key", 401, "UnauthorizedError")
    }
    const keyRow = yield* verifyContentApiKey(key)
    if (!keyRow) {
      return ghostError("Unknown Content API Key", 401, "UnauthorizedError")
    }

    const rel = trimSlashes(url.pathname.slice("/ghost/api/content".length))
    const segments = rel ? rel.split("/") : []
    const resource = segments[0] ?? ""

    if (resource === "posts" || resource === "pages") {
      const contentType = resource === "pages" ? "page" : "post"
      if (segments.length === 1) {
        try {
          const res = yield* listPosts({
            siteUrl,
            type: contentType,
            status: "published",
            filter: url.searchParams.get("filter") ?? undefined,
            page: parsePage(url.searchParams.get("page")),
            limit: parseLimit(url.searchParams.get("limit"), 15),
            order: url.searchParams.get("order") ?? undefined,
            includePrivateAuthors: false
          })
          return jsonResponse({ [resource]: res.posts, meta: { pagination: res.pagination } })
        } catch (err) {
          return ghostError(err instanceof Error ? err.message : "Invalid filter", 400, "ValidationError")
        }
      }
      if (segments[1] === "slug" && segments[2]) {
        const post = yield* getPostByIdOrSlug({ slug: segments[2], type: contentType, siteUrl })
        if (!post || post.status !== "published") {
          return ghostError(`${contentType} not found`, 404, "NotFoundError")
        }
        return jsonResponse({ [resource]: [post] })
      }
      if (segments[1]) {
        const post = yield* getPostByIdOrSlug({ id: segments[1], type: contentType, siteUrl })
        if (!post || post.status !== "published") {
          return ghostError(`${contentType} not found`, 404, "NotFoundError")
        }
        return jsonResponse({ [resource]: [post] })
      }
    }

    if (resource === "tags") {
      if (segments.length === 1) {
        const tags = yield* listTags(siteUrl)
        const pub = tags.filter((t) => t.visibility === "public")
        return jsonResponse({
          tags: pub,
          meta: { pagination: { page: 1, limit: pub.length || 15, pages: 1, total: pub.length, next: null, prev: null } }
        })
      }
      const tag =
        segments[1] === "slug" && segments[2]
          ? yield* getTagByIdOrSlug({ slug: segments[2], siteUrl })
          : yield* getTagByIdOrSlug({ id: segments[1], siteUrl })
      if (!tag) return ghostError("Tag not found", 404, "NotFoundError")
      return jsonResponse({ tags: [tag] })
    }

    if (resource === "authors") {
      if (segments.length === 1) {
        const authors = yield* listUsers(siteUrl, false)
        return jsonResponse({
          authors,
          meta: {
            pagination: { page: 1, limit: authors.length || 15, pages: 1, total: authors.length, next: null, prev: null }
          }
        })
      }
      const author =
        segments[1] === "slug" && segments[2]
          ? yield* getUserByIdOrSlug({ slug: segments[2], siteUrl, includePrivate: false })
          : yield* getUserByIdOrSlug({ id: segments[1], siteUrl, includePrivate: false })
      if (!author) return ghostError("Author not found", 404, "NotFoundError")
      return jsonResponse({ authors: [author] })
    }

    if (resource === "settings") {
      const ctx = yield* getSiteContext(siteUrl)
      return jsonResponse({ settings: ctx })
    }

    if (resource === "tiers") {
      const tiers = yield* listTiers()
      return jsonResponse({
        tiers: tiers.filter((t) => t.active === 1),
        meta: { pagination: { page: 1, limit: tiers.length || 15, pages: 1, total: tiers.length, next: null, prev: null } }
      })
    }

    if (resource === "search") {
      const q = (url.searchParams.get("q") ?? "").trim()
      const limit = parseLimit(url.searchParams.get("limit"), 10)
      const locale = url.searchParams.get("locale") ?? undefined
      const search = yield* SearchPort
      const hits = q ? yield* search.query({ text: q, locale, limit }) : []
      return jsonResponse({ results: hits, meta: { query: q, total: hits.length } })
    }

    return ghostError("Content API resource not found", 404, "NotFoundError")
  })

/**
 * WordPress 7.1.5 REST API (`/wp-json/wp/v2/*`) route handlers.
 */
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import {
  CommentPort,
  RevisionStore,
  SearchPort,
  SubscriberPort,
  type CommentModerationStatus
} from "@spookysh/core/ports"
import { renderBlocksMarkup } from "../blocks/renderer.ts"
import { type FumiPorts, isRecord, wpDateToIso } from "../ports.ts"
import {
  createPostRecord,
  createUserRecord,
  deleteMediaAsset,
  deletePostRecord,
  deleteTermRecord,
  getActiveThemeBundle,
  getAllOptions,
  getGlobalStylesOverrides,
  getMediaAsset,
  getOption,
  getPostAcfValues,
  getPostById,
  getPostMetaMap,
  getPostTerms,
  getTermById,
  listAllTaxonomies,
  listAllUsers,
  listCustomPostTypes,
  listCustomTaxonomies,
  listFseTemplates,
  listMediaAssets,
  listPosts,
  listTermsForTaxonomy,
  listThemeBundles,
  setOption,
  updateGlobalStylesOverrides,
  updatePostRecord,
  uploadMediaAsset,
  upsertFseTemplate,
  upsertTermRecord,
  type DecodedWpPost,
  type FumiAuthContext,
  type FumiUserRecord,
  type StoreError
} from "../store/data.ts"
import { compileThemeJsonCss, deepMergeThemeJson } from "../theme/style-engine.ts"

export const wpJson = (
  data: unknown,
  opts?: { readonly status?: number; readonly headers?: Record<string, string> }
): Response =>
  new Response(JSON.stringify(data), {
    status: opts?.status ?? 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      ...(opts?.headers ?? {})
    }
  })

export const wpError = (code: string, message: string, status: number): Response =>
  wpJson({ code, message, data: { status } }, { status })

export const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  try {
    const text = await request.text()
    if (!text.trim()) return {}
    const parsed = JSON.parse(text) as unknown
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

export const requireAuthCheck = (
  auth: FumiAuthContext,
  opts?: { readonly adminOnly?: boolean; readonly requireNonceForCookie?: boolean }
): Response | null => {
  if (!auth.authenticated || !auth.user) {
    return wpError("rest_not_logged_in", "You are not currently logged in.", 401)
  }
  if (opts?.requireNonceForCookie !== false && auth.method === "cookie" && !auth.nonceValid) {
    return wpError("rest_cookie_invalid_nonce", "Cookie check failed.", 403)
  }
  if (opts?.adminOnly && !auth.user.roles.includes("administrator") && !auth.user.roles.includes("editor")) {
    return wpError("rest_forbidden", "Sorry, you are not allowed to do that.", 403)
  }
  return null
}

const serializeUserWp = (u: FumiUserRecord, siteUrl: string, includePrivate: boolean): Record<string, unknown> => ({
  id: u.numericId || u.id,
  name: u.displayName,
  slug: u.nicename,
  url: u.url,
  description: u.description,
  link: `${siteUrl.replace(/\/+$/, "")}/author/${encodeURIComponent(u.nicename)}/`,
  avatar_urls: {},
  ...(includePrivate
    ? {
        username: u.login,
        email: u.email,
        roles: u.roles,
        registered_date: u.registeredAt,
        is_subscriber: u.isSubscriber
      }
    : {})
})

export const serializePostWp = (
  post: DecodedWpPost,
  opts: { readonly siteUrl: string; readonly siteTitle: string; readonly context: string }
): Effect.Effect<Record<string, unknown>, StoreError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const meta = yield* getPostMetaMap(post.ID)
    const acf = yield* getPostAcfValues(post.ID)
    const terms = yield* getPostTerms(post.ID)
    const cleanUrl = opts.siteUrl.replace(/\/+$/, "")
    const link =
      post.post_type === "post" || post.post_type === "page"
        ? `${cleanUrl}/${post.post_name}/`
        : `${cleanUrl}/${post.post_type}/${post.post_name}/`

    const renderedContent = yield* Effect.promise(() =>
      renderBlocksMarkup(
        post.post_content,
        {},
        { site: { title: opts.siteTitle, tagline: "", siteUrl: cleanUrl } }
      )
    )

    const categories = terms
      .filter((t) => t.taxonomy === "category")
      .map((t) => Number.parseInt(t.termId, 10))
      .filter((n) => Number.isFinite(n))
    const tags = terms
      .filter((t) => t.taxonomy === "post_tag")
      .map((t) => Number.parseInt(t.termId, 10))
      .filter((n) => Number.isFinite(n))

    const includeRaw = opts.context === "edit"
    const dateIso = wpDateToIso(post.post_date)
    const dateGmtIso = wpDateToIso(post.post_date_gmt || post.post_date)
    const modIso = wpDateToIso(post.post_modified || post.post_date)

    const base: Record<string, unknown> = {
      id: post.ID,
      date: dateIso,
      date_gmt: dateGmtIso,
      guid: { rendered: post.guid || `${cleanUrl}/?p=${post.ID}`, ...(includeRaw ? { raw: post.guid } : {}) },
      modified: modIso,
      modified_gmt: modIso,
      slug: post.post_name,
      status: post.post_status,
      type: post.post_type,
      link,
      title: { rendered: post.post_title, ...(includeRaw ? { raw: post.post_title } : {}) },
      content: { rendered: renderedContent, ...(includeRaw ? { raw: post.post_content } : {}), protected: false },
      excerpt: { rendered: post.post_excerpt, ...(includeRaw ? { raw: post.post_excerpt } : {}), protected: false },
      author: post.post_author,
      featured_media: Number.parseInt(meta["_thumbnail_id"] ?? "0", 10) || 0,
      comment_status: post.comment_status,
      ping_status: post.ping_status,
      sticky: meta["_fumi_sticky"] === "1",
      template: meta["_wp_page_template"] ?? "",
      parent: post.post_parent,
      menu_order: post.menu_order,
      categories,
      tags,
      acf,
      meta: Object.fromEntries(Object.entries(meta).filter(([k]) => !k.startsWith("_")))
    }

    return base
  })

const handlePostCollection = (
  postType: string,
  method: string,
  rest: ReadonlyArray<string>,
  request: Request,
  url: URL,
  auth: FumiAuthContext,
  defaultSiteUrl: string
): Effect.Effect<Response, StoreError, FumiPorts> =>
  Effect.gen(function* () {
    const siteUrl = yield* getOption("siteurl", defaultSiteUrl)
    const siteTitle = yield* getOption("blogname", "Fumi Site")
    const context = url.searchParams.get("context") ?? (auth.authenticated ? "edit" : "view")

    // Revisions subroute: /wp/v2/{posts|pages|cpt}/:id/revisions(/:revId)
    if (rest.length >= 2 && rest[1] === "revisions") {
      const postId = Number.parseInt(rest[0]!, 10)
      const revisions = yield* RevisionStore
      if (rest.length === 2 && method === "GET") {
        const list = yield* revisions.list(postType, String(postId), 50)
        return wpJson(
          list.map((r) => ({
            id: r.revisionId,
            parent: postId,
            author: Number.parseInt(r.authorId ?? "1", 10) || 1,
            date: r.createdAt,
            date_gmt: r.createdAt,
            title: { rendered: r.title }
          }))
        )
      }
      if (rest.length === 3 && method === "GET") {
        const rev = yield* revisions.get(postType, String(postId), rest[2]!).pipe(
          Effect.catch(() => Effect.succeed(null))
        )
        if (!rev) return wpError("rest_post_invalid_id", "Revision not found.", 404)
        return wpJson({
          id: rev.revisionId,
          parent: postId,
          author: Number.parseInt(rev.authorId ?? "1", 10) || 1,
          date: rev.createdAt,
          title: { rendered: rev.title, raw: rev.title },
          content: { rendered: rev.sourcePayload, raw: rev.sourcePayload }
        })
      }
    }

    // Collection GET / POST
    if (rest.length === 0) {
      if (method === "GET") {
        const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1)
        const perPage = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("per_page") ?? "10", 10) || 10))
        const statusParam = url.searchParams.get("status") ?? (auth.authenticated ? "any" : "publish")
        const searchParam = url.searchParams.get("search") ?? undefined
        const slugParam = url.searchParams.get("slug") ?? undefined
        const catParam = url.searchParams.get("categories")
        const tagParam = url.searchParams.get("tags")
        const orderParam = url.searchParams.get("order")?.toLowerCase() === "asc" ? "asc" : "desc"

        const res = yield* listPosts({
          postType,
          status: auth.authenticated ? statusParam : "publish",
          search: searchParam,
          slug: slugParam,
          categoryId: catParam ? Number.parseInt(catParam, 10) || undefined : undefined,
          tagId: tagParam ? Number.parseInt(tagParam, 10) || undefined : undefined,
          page,
          perPage,
          order: orderParam
        })

        const items = []
        for (const p of res.items) {
          items.push(yield* serializePostWp(p, { siteUrl, siteTitle, context }))
        }
        return wpJson(items, {
          headers: {
            "x-wp-total": String(res.total),
            "x-wp-totalpages": String(res.totalPages)
          }
        })
      }

      if (method === "POST") {
        const denied = requireAuthCheck(auth)
        if (denied) return denied
        const body = yield* Effect.promise(() => readJson(request))
        const rawTitle = isRecord(body["title"]) ? String(body["title"]["raw"] ?? "") : String(body["title"] ?? "")
        const rawContent = isRecord(body["content"])
          ? String(body["content"]["raw"] ?? "")
          : typeof body["content"] === "string"
            ? body["content"]
            : undefined
        const rawExcerpt = isRecord(body["excerpt"])
          ? String(body["excerpt"]["raw"] ?? "")
          : typeof body["excerpt"] === "string"
            ? body["excerpt"]
            : ""

        const created = yield* createPostRecord(
          {
            title: rawTitle || "(no title)",
            content: rawContent,
            markdown: typeof body["markdown"] === "string" ? body["markdown"] : undefined,
            excerpt: rawExcerpt,
            slug: typeof body["slug"] === "string" ? body["slug"] : undefined,
            status: typeof body["status"] === "string" ? body["status"] : "draft",
            postType,
            authorId: auth.user?.numericId || 1,
            parentId: typeof body["parent"] === "number" ? body["parent"] : 0,
            menuOrder: typeof body["menu_order"] === "number" ? body["menu_order"] : 0,
            commentStatus: body["comment_status"] === "closed" ? "closed" : "open",
            featuredMediaId: typeof body["featured_media"] === "number" ? body["featured_media"] : undefined,
            pageTemplate: typeof body["template"] === "string" ? body["template"] : undefined,
            sticky: typeof body["sticky"] === "boolean" ? body["sticky"] : undefined,
            acf: isRecord(body["acf"]) ? body["acf"] : undefined,
            meta: isRecord(body["meta"]) ? body["meta"] : undefined,
            categories: Array.isArray(body["categories"])
              ? body["categories"].map((n) => Number(n)).filter((n) => Number.isFinite(n))
              : undefined,
            tags: Array.isArray(body["tags"])
              ? body["tags"].map((n) => Number(n)).filter((n) => Number.isFinite(n))
              : undefined
          },
          siteUrl
        )
        const serialized = yield* serializePostWp(created, { siteUrl, siteTitle, context: "edit" })
        return wpJson(serialized, { status: 201 })
      }
    }

    // Single item GET / PUT / PATCH / POST / DELETE
    if (rest.length === 1) {
      const id = Number.parseInt(rest[0]!, 10)
      if (!Number.isFinite(id)) {
        return wpError("rest_post_invalid_id", "Invalid post ID.", 404)
      }

      if (method === "GET") {
        const post = yield* getPostById(id)
        if (!post || post.post_type !== postType) {
          return wpError("rest_post_invalid_id", "Invalid post ID.", 404)
        }
        if (post.post_status !== "publish" && !auth.authenticated) {
          return wpError("rest_forbidden", "Sorry, you are not allowed to view this post.", 403)
        }
        return wpJson(yield* serializePostWp(post, { siteUrl, siteTitle, context }))
      }

      if (method === "POST" || method === "PUT" || method === "PATCH") {
        const denied = requireAuthCheck(auth)
        if (denied) return denied
        const body = yield* Effect.promise(() => readJson(request))
        const titleVal =
          body["title"] !== undefined
            ? isRecord(body["title"])
              ? String(body["title"]["raw"] ?? "")
              : String(body["title"])
            : undefined
        const contentVal =
          body["content"] !== undefined
            ? isRecord(body["content"])
              ? String(body["content"]["raw"] ?? "")
              : String(body["content"])
            : undefined
        const excerptVal =
          body["excerpt"] !== undefined
            ? isRecord(body["excerpt"])
              ? String(body["excerpt"]["raw"] ?? "")
              : String(body["excerpt"])
            : undefined

        const updated = yield* updatePostRecord(id, {
          ...(titleVal !== undefined ? { title: titleVal } : {}),
          ...(contentVal !== undefined ? { content: contentVal } : {}),
          ...(typeof body["markdown"] === "string" ? { markdown: body["markdown"] } : {}),
          ...(excerptVal !== undefined ? { excerpt: excerptVal } : {}),
          ...(typeof body["slug"] === "string" ? { slug: body["slug"] } : {}),
          ...(typeof body["status"] === "string" ? { status: body["status"] } : {}),
          ...(typeof body["parent"] === "number" ? { parentId: body["parent"] } : {}),
          ...(typeof body["menu_order"] === "number" ? { menuOrder: body["menu_order"] } : {}),
          ...(typeof body["featured_media"] === "number" ? { featuredMediaId: body["featured_media"] } : {}),
          ...(typeof body["template"] === "string" ? { pageTemplate: body["template"] } : {}),
          ...(typeof body["sticky"] === "boolean" ? { sticky: body["sticky"] } : {}),
          ...(isRecord(body["acf"]) ? { acf: body["acf"] } : {}),
          ...(isRecord(body["meta"]) ? { meta: body["meta"] } : {}),
          ...(Array.isArray(body["categories"])
            ? { categories: body["categories"].map((n) => Number(n)).filter((n) => Number.isFinite(n)) }
            : {}),
          ...(Array.isArray(body["tags"])
            ? { tags: body["tags"].map((n) => Number(n)).filter((n) => Number.isFinite(n)) }
            : {})
        })
        if (!updated) return wpError("rest_post_invalid_id", "Invalid post ID.", 404)
        return wpJson(yield* serializePostWp(updated, { siteUrl, siteTitle, context: "edit" }))
      }

      if (method === "DELETE") {
        const denied = requireAuthCheck(auth)
        if (denied) return denied
        const force = url.searchParams.get("force") === "true" || url.searchParams.get("force") === "1"
        const deleted = yield* deletePostRecord(id, force)
        if (!deleted) return wpError("rest_post_invalid_id", "Invalid post ID.", 404)
        const serialized = yield* serializePostWp(deleted, { siteUrl, siteTitle, context: "edit" })
        return wpJson(force ? { deleted: true, previous: serialized } : serialized)
      }
    }

    return wpError("rest_no_route", `No route matched /wp/v2/${postType}.`, 404)
  })

const handleTermsCollection = (
  taxonomy: string,
  method: string,
  rest: ReadonlyArray<string>,
  request: Request,
  url: URL,
  auth: FumiAuthContext,
  defaultSiteUrl: string
): Effect.Effect<Response, StoreError, FumiPorts> =>
  Effect.gen(function* () {
    const siteUrl = (yield* getOption("siteurl", defaultSiteUrl)).replace(/\/+$/, "")
    const formatTerm = (t: {
      readonly id: string
      readonly name: string
      readonly slug: string
      readonly description: string | null
      readonly parentId: string | null
      readonly count: number
    }) => ({
      id: Number.parseInt(t.id, 10) || t.id,
      count: t.count,
      description: t.description ?? "",
      link: `${siteUrl}/${taxonomy === "category" ? "category" : taxonomy === "post_tag" ? "tag" : taxonomy}/${t.slug}/`,
      name: t.name,
      slug: t.slug,
      taxonomy,
      parent: t.parentId ? Number.parseInt(t.parentId, 10) || 0 : 0
    })

    if (rest.length === 0) {
      if (method === "GET") {
        const terms = yield* listTermsForTaxonomy(taxonomy)
        return wpJson(terms.map(formatTerm), {
          headers: { "x-wp-total": String(terms.length), "x-wp-totalpages": "1" }
        })
      }
      if (method === "POST") {
        const denied = requireAuthCheck(auth)
        if (denied) return denied
        const body = yield* Effect.promise(() => readJson(request))
        const name = String(body["name"] ?? "").trim()
        if (!name) return wpError("rest_missing_callback_param", "Missing parameter: name", 400)
        const created = yield* upsertTermRecord(taxonomy, {
          name,
          slug: typeof body["slug"] === "string" ? body["slug"] : undefined,
          description: typeof body["description"] === "string" ? body["description"] : "",
          parentId: typeof body["parent"] === "number" && body["parent"] > 0 ? String(body["parent"]) : null
        })
        return wpJson(formatTerm(created), { status: 201 })
      }
    }

    if (rest.length === 1) {
      const termId = Number.parseInt(rest[0]!, 10)
      if (!Number.isFinite(termId)) return wpError("rest_term_invalid", "Term does not exist.", 404)

      if (method === "GET") {
        const term = yield* getTermById(taxonomy, termId)
        if (!term) return wpError("rest_term_invalid", "Term does not exist.", 404)
        return wpJson(formatTerm(term))
      }

      if (method === "POST" || method === "PUT" || method === "PATCH") {
        const denied = requireAuthCheck(auth)
        if (denied) return denied
        const existing = yield* getTermById(taxonomy, termId)
        if (!existing) return wpError("rest_term_invalid", "Term does not exist.", 404)
        const body = yield* Effect.promise(() => readJson(request))
        const updated = yield* upsertTermRecord(taxonomy, {
          id: String(termId),
          name: typeof body["name"] === "string" ? body["name"] : existing.name,
          slug: typeof body["slug"] === "string" ? body["slug"] : existing.slug,
          description: typeof body["description"] === "string" ? body["description"] : existing.description,
          parentId: typeof body["parent"] === "number" ? String(body["parent"]) : existing.parentId
        })
        return wpJson(formatTerm(updated))
      }

      if (method === "DELETE") {
        const denied = requireAuthCheck(auth)
        if (denied) return denied
        const deleted = yield* deleteTermRecord(taxonomy, termId)
        if (!deleted) return wpError("rest_term_invalid", "Term does not exist.", 404)
        return wpJson({ deleted: true, id: termId })
      }
    }

    return wpError("rest_no_route", `No route matched /wp/v2/${taxonomy}.`, 404)
  })

export const handleWpV2Route = (
  method: string,
  parts: ReadonlyArray<string>,
  request: Request,
  url: URL,
  auth: FumiAuthContext,
  defaultSiteUrl: string
): Effect.Effect<Response, StoreError, FumiPorts> =>
  Effect.gen(function* () {
    const resource = parts[0] ?? ""
    const rest = parts.slice(1)
    const siteUrl = (yield* getOption("siteurl", defaultSiteUrl)).replace(/\/+$/, "")

    switch (resource) {
      case "posts":
        return yield* handlePostCollection("post", method, rest, request, url, auth, defaultSiteUrl)
      case "pages":
        return yield* handlePostCollection("page", method, rest, request, url, auth, defaultSiteUrl)
      case "categories":
        return yield* handleTermsCollection("category", method, rest, request, url, auth, defaultSiteUrl)
      case "tags":
        return yield* handleTermsCollection("post_tag", method, rest, request, url, auth, defaultSiteUrl)

      case "media": {
        const formatMedia = (m: {
          readonly id: string
          readonly postId: number
          readonly filename: string
          readonly publicUrl: string
          readonly mimeType: string
          readonly byteSize: number
          readonly altText: string | null
          readonly caption: string | null
          readonly createdAt: string
        }) => ({
          id: m.postId || m.id,
          fumi_id: m.id,
          date: m.createdAt,
          slug: m.filename,
          type: "attachment",
          mime_type: m.mimeType,
          source_url: m.publicUrl,
          title: { rendered: m.filename },
          alt_text: m.altText ?? "",
          caption: { rendered: m.caption ?? "" },
          media_details: { filesize: m.byteSize, file: m.filename }
        })

        if (rest.length === 0) {
          if (method === "GET") {
            const perPage = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("per_page") ?? "20", 10) || 20))
            const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1)
            const res = yield* listMediaAssets({ limit: perPage, offset: (page - 1) * perPage })
            const totalPages = Math.max(1, Math.ceil(res.total / perPage))
            return wpJson(res.items.map(formatMedia), {
              headers: { "x-wp-total": String(res.total), "x-wp-totalpages": String(totalPages) }
            })
          }
          if (method === "POST") {
            const denied = requireAuthCheck(auth)
            if (denied) return denied
            const ct = (request.headers.get("content-type") ?? "").toLowerCase()
            let filename = "upload.bin"
            let mimeType = "application/octet-stream"
            let bytes: Uint8Array
            let altText: string | undefined

            if (ct.includes("multipart/form-data")) {
              const form = yield* Effect.promise(() => request.formData())
              let file: File | null = null
              for (const [k, v] of form.entries()) {
                if (v instanceof File) {
                  file = v
                } else if (k === "alt_text" && typeof v === "string") {
                  altText = v
                }
              }
              if (!file) return wpError("rest_upload_no_data", "No file provided.", 400)
              filename = file.name || filename
              mimeType = file.type || mimeType
              bytes = new Uint8Array(yield* Effect.promise(() => file!.arrayBuffer()))
            } else {
              const disp = request.headers.get("content-disposition") ?? ""
              const fnMatch = disp.match(/filename="?([^";]+)"?/i)
              if (fnMatch?.[1]) filename = fnMatch[1]
              mimeType = ct.split(";")[0]?.trim() || mimeType
              bytes = new Uint8Array(yield* Effect.promise(() => request.arrayBuffer()))
            }

            const asset = yield* uploadMediaAsset({
              filename,
              mimeType,
              bytes,
              altText,
              authorId: auth.user?.numericId || 1,
              siteUrl
            })
            return wpJson(formatMedia(asset), { status: 201 })
          }
        }
        if (rest.length === 1) {
          const targetId = rest[0]!
          if (method === "GET") {
            const m = yield* getMediaAsset(targetId)
            if (!m) return wpError("rest_post_invalid_id", "Media item not found.", 404)
            return wpJson(formatMedia(m))
          }
          if (method === "DELETE") {
            const denied = requireAuthCheck(auth)
            if (denied) return denied
            const ok = yield* deleteMediaAsset(targetId)
            if (!ok) return wpError("rest_post_invalid_id", "Media item not found.", 404)
            return wpJson({ deleted: true, id: targetId })
          }
        }
        return wpError("rest_no_route", "No route matched /wp/v2/media.", 404)
      }

      case "comments": {
        const commentPort = yield* CommentPort
        const formatComment = (c: {
          readonly id: string
          readonly postId: string
          readonly parentId: string | null
          readonly authorName: string
          readonly authorEmail: string
          readonly authorUrl: string | null
          readonly contentHtml: string
          readonly contentRaw: string
          readonly status: CommentModerationStatus
          readonly createdAt: string
        }) => ({
          id: c.id,
          post: Number.parseInt(c.postId, 10) || c.postId,
          parent: c.parentId ? Number.parseInt(c.parentId, 10) || c.parentId : 0,
          author_name: c.authorName,
          author_url: c.authorUrl ?? "",
          date: c.createdAt,
          content: { rendered: c.contentHtml, raw: c.contentRaw },
          status: c.status === "approved" ? "approved" : c.status === "pending" ? "hold" : c.status
        })

        if (rest.length === 0) {
          if (method === "GET") {
            const postParam = url.searchParams.get("post")
            const statusParam = url.searchParams.get("status")
            if (postParam) {
              const list = yield* commentPort.listForPost(postParam, { includePending: auth.authenticated })
              return wpJson(list.map(formatComment), {
                headers: { "x-wp-total": String(list.length), "x-wp-totalpages": "1" }
              })
            }
            const statusFilter: CommentModerationStatus | undefined =
              statusParam === "approved" || statusParam === "approve"
                ? "approved"
                : statusParam === "hold" || statusParam === "pending"
                  ? "pending"
                  : statusParam === "spam"
                    ? "spam"
                    : statusParam === "trash"
                      ? "trash"
                      : undefined
            const page = yield* commentPort.listGlobalModeration({ status: statusFilter, limit: 50 })
            return wpJson(page.items.map(formatComment), {
              headers: { "x-wp-total": String(page.items.length), "x-wp-totalpages": "1" }
            })
          }
          if (method === "POST") {
            const body = yield* Effect.promise(() => readJson(request))
            const postId = String(body["post"] ?? "")
            const contentRaw = isRecord(body["content"])
              ? String(body["content"]["raw"] ?? "")
              : String(body["content"] ?? "")
            if (!postId || !contentRaw.trim()) {
              return wpError("rest_comment_content_invalid", "Comment post and content are required.", 400)
            }
            const created = yield* commentPort.create({
              postId,
              parentId: body["parent"] ? String(body["parent"]) : null,
              authorName: String(body["author_name"] ?? auth.user?.displayName ?? "Anonymous"),
              authorEmail: String(body["author_email"] ?? auth.user?.email ?? ""),
              authorUrl: typeof body["author_url"] === "string" ? body["author_url"] : null,
              memberOrUserId: auth.user?.id ?? null,
              contentHtml: `<p>${contentRaw}</p>`,
              contentRaw,
              status: auth.authenticated ? "approved" : "pending"
            })
            return wpJson(formatComment(created), { status: 201 })
          }
        }

        if (rest.length === 1) {
          const commentId = rest[0]!
          if (method === "PUT" || method === "PATCH" || method === "POST") {
            const denied = requireAuthCheck(auth)
            if (denied) return denied
            const body = yield* Effect.promise(() => readJson(request))
            const rawStatus = String(body["status"] ?? "approved")
            const mappedStatus: CommentModerationStatus =
              rawStatus === "approve" || rawStatus === "approved"
                ? "approved"
                : rawStatus === "spam"
                  ? "spam"
                  : rawStatus === "trash"
                    ? "trash"
                    : "pending"
            const updated = yield* commentPort.moderate(commentId, mappedStatus)
            return wpJson(formatComment(updated))
          }
          if (method === "DELETE") {
            const denied = requireAuthCheck(auth)
            if (denied) return denied
            yield* commentPort.delete(commentId)
            return wpJson({ deleted: true, id: commentId })
          }
        }
        return wpError("rest_no_route", "No route matched /wp/v2/comments.", 404)
      }

      case "users": {
        if (rest.length === 1 && rest[0] === "me" && method === "GET") {
          const denied = requireAuthCheck(auth, { requireNonceForCookie: false })
          if (denied) return denied
          return wpJson(serializeUserWp(auth.user!, siteUrl, true))
        }
        if (rest.length === 0) {
          if (method === "GET") {
            const role = url.searchParams.get("roles") ?? undefined
            const users = yield* listAllUsers({ role, limit: 200 })
            return wpJson(
              users.map((u) => serializeUserWp(u, siteUrl, auth.authenticated)),
              { headers: { "x-wp-total": String(users.length), "x-wp-totalpages": "1" } }
            )
          }
          if (method === "POST") {
            const denied = requireAuthCheck(auth, { adminOnly: true })
            if (denied) return denied
            const body = yield* Effect.promise(() => readJson(request))
            const username = String(body["username"] ?? "").trim()
            const email = String(body["email"] ?? "").trim()
            const password = String(body["password"] ?? "")
            if (!username || !email || !password) {
              return wpError("rest_missing_callback_param", "username, email, and password are required.", 400)
            }
            const roles = Array.isArray(body["roles"])
              ? body["roles"].filter((r): r is string => typeof r === "string")
              : ["subscriber"]
            const created = yield* createUserRecord({
              login: username,
              email,
              password,
              displayName: typeof body["name"] === "string" ? body["name"] : username,
              roles
            })
            return wpJson(serializeUserWp(created, siteUrl, true), { status: 201 })
          }
        }
        if (rest.length === 1 && method === "GET") {
          const target = rest[0]!
          const users = yield* listAllUsers({ limit: 500 })
          const found = users.find((u) => u.id === target || String(u.numericId) === target)
          if (!found) return wpError("rest_user_invalid_id", "Invalid user ID.", 404)
          return wpJson(serializeUserWp(found, siteUrl, auth.authenticated))
        }
        return wpError("rest_no_route", "No route matched /wp/v2/users.", 404)
      }

      case "types": {
        const cpts = yield* listCustomPostTypes()
        const allTypes: Record<string, Record<string, unknown>> = {
          post: { name: "Posts", slug: "post", rest_base: "posts", hierarchical: false },
          page: { name: "Pages", slug: "page", rest_base: "pages", hierarchical: true },
          attachment: { name: "Media", slug: "attachment", rest_base: "media", hierarchical: false },
          wp_template: { name: "Templates", slug: "wp_template", rest_base: "templates", hierarchical: false },
          wp_template_part: { name: "Template Parts", slug: "wp_template_part", rest_base: "template-parts", hierarchical: false }
        }
        for (const cpt of cpts) {
          allTypes[cpt.slug] = {
            name: cpt.label,
            slug: cpt.slug,
            rest_base: cpt.restBase,
            hierarchical: cpt.hierarchical,
            supports: cpt.supports
          }
        }
        if (rest.length === 1) {
          const item = allTypes[rest[0]!]
          return item ? wpJson(item) : wpError("rest_type_invalid", "Invalid post type.", 404)
        }
        return wpJson(allTypes)
      }

      case "taxonomies": {
        const taxes = yield* listAllTaxonomies()
        const map: Record<string, Record<string, unknown>> = {}
        for (const t of taxes) {
          map[t.slug] = {
            name: t.label,
            slug: t.slug,
            rest_base: t.slug === "category" ? "categories" : t.slug === "post_tag" ? "tags" : t.slug,
            hierarchical: t.hierarchical,
            types: t.objectTypes
          }
        }
        if (rest.length === 1) {
          const item = map[rest[0]!]
          return item ? wpJson(item) : wpError("rest_taxonomy_invalid", "Invalid taxonomy.", 404)
        }
        return wpJson(map)
      }

      case "statuses": {
        const statuses: Record<string, Record<string, unknown>> = {
          publish: { name: "Published", slug: "publish", public: true, queryable: true },
          draft: { name: "Draft", slug: "draft", public: false, queryable: false },
          pending: { name: "Pending", slug: "pending", public: false, queryable: false },
          future: { name: "Scheduled", slug: "future", public: false, queryable: false },
          private: { name: "Private", slug: "private", public: false, queryable: false },
          trash: { name: "Trash", slug: "trash", public: false, queryable: false }
        }
        if (rest.length === 1) {
          const item = statuses[rest[0]!]
          return item ? wpJson(item) : wpError("rest_status_invalid", "Invalid status.", 404)
        }
        return wpJson(statuses)
      }

      case "settings": {
        const denied = requireAuthCheck(auth, { adminOnly: true, requireNonceForCookie: method !== "GET" })
        if (denied) return denied
        if (method === "POST" || method === "PUT" || method === "PATCH") {
          const body = yield* Effect.promise(() => readJson(request))
          if (typeof body["title"] === "string") yield* setOption("blogname", body["title"])
          if (typeof body["description"] === "string") yield* setOption("blogdescription", body["description"])
          if (typeof body["url"] === "string") {
            const clean = body["url"].replace(/\/+$/, "")
            yield* setOption("siteurl", clean)
            yield* setOption("home", clean)
          }
          if (typeof body["language"] === "string") yield* setOption("WPLANG", body["language"])
          if (typeof body["timezone"] === "string") yield* setOption("timezone_string", body["timezone"])
          if (typeof body["posts_per_page"] === "number") {
            yield* setOption("posts_per_page", String(body["posts_per_page"]))
          }
        }
        const opts = yield* getAllOptions()
        return wpJson({
          title: opts["blogname"] || "Fumi Site",
          description: opts["blogdescription"] || "",
          url: opts["siteurl"] || defaultSiteUrl,
          language: opts["WPLANG"] || "en_US",
          timezone: opts["timezone_string"] || "UTC",
          posts_per_page: Number.parseInt(opts["posts_per_page"] ?? "10", 10) || 10,
          default_category: Number.parseInt(opts["default_category"] ?? "1", 10) || 1
        })
      }

      case "themes": {
        const list = yield* listThemeBundles()
        const statusFilter = url.searchParams.get("status")
        const filtered = statusFilter === "active" ? list.filter((t) => t.active) : list
        return wpJson(
          filtered.map(({ bundle, active }) => ({
            stylesheet: bundle.slug,
            template: bundle.slug,
            name: { rendered: bundle.name, raw: bundle.name },
            description: { rendered: bundle.description, raw: bundle.description },
            author: { rendered: bundle.author, raw: bundle.author },
            version: bundle.version,
            status: active ? "active" : "inactive",
            is_block_theme: bundle.kind === "fumi_fse_block"
          }))
        )
      }

      case "templates":
      case "template-parts": {
        const templateType = resource === "templates" ? "wp_template" : "wp_template_part"
        const activeTheme = yield* getActiveThemeBundle()
        if (method === "GET") {
          const dbList = yield* listFseTemplates(templateType)
          const dbMap = new Map(dbList.map((t) => [t.slug, t]))
          const sourceMap = templateType === "wp_template" ? activeTheme.templates : activeTheme.parts
          const allSlugs = new Set([...Object.keys(sourceMap), ...dbMap.keys()])
          const items = [...allSlugs].map((slug) => {
            const dbRec = dbMap.get(slug)
            const rawContent = dbRec?.content ?? sourceMap[slug] ?? ""
            return {
              id: `${activeTheme.slug}//${slug}`,
              slug,
              theme: activeTheme.slug,
              type: templateType,
              source: dbRec ? "custom" : "theme",
              title: { rendered: dbRec?.title ?? slug, raw: dbRec?.title ?? slug },
              content: { raw: rawContent }
            }
          })
          if (rest.length === 1) {
            const target = decodeURIComponent(rest[0]!)
            const slugOnly = target.includes("//") ? target.split("//")[1]! : target
            const found = items.find((i) => i.id === target || i.slug === slugOnly)
            return found ? wpJson(found) : wpError("rest_template_not_found", "Template not found.", 404)
          }
          return wpJson(items)
        }
        if (method === "POST" || method === "PUT" || method === "PATCH") {
          const denied = requireAuthCheck(auth, { adminOnly: true })
          if (denied) return denied
          const body = yield* Effect.promise(() => readJson(request))
          const rawSlug = rest[0]
            ? decodeURIComponent(rest[0]!).split("//").pop()!
            : String(body["slug"] ?? "").trim()
          if (!rawSlug) return wpError("rest_missing_callback_param", "Template slug is required.", 400)
          const title = isRecord(body["title"])
            ? String(body["title"]["raw"] ?? rawSlug)
            : String(body["title"] ?? rawSlug)
          const content = isRecord(body["content"])
            ? String(body["content"]["raw"] ?? "")
            : String(body["content"] ?? "")
          const saved = yield* upsertFseTemplate({ slug: rawSlug, title, type: templateType, content })
          return wpJson(
            {
              id: `${activeTheme.slug}//${saved.slug}`,
              slug: saved.slug,
              theme: activeTheme.slug,
              type: templateType,
              source: "custom",
              title: { rendered: saved.title, raw: saved.title },
              content: { raw: saved.content }
            },
            { status: rest.length === 0 ? 201 : 200 }
          )
        }
        return wpError("rest_no_route", `No route matched /wp/v2/${resource}.`, 404)
      }

      case "block-patterns": {
        if (rest[0] === "patterns" && method === "GET") {
          const activeTheme = yield* getActiveThemeBundle()
          return wpJson(
            activeTheme.patterns.map((p) => ({
              name: p.name,
              title: p.title,
              description: p.description,
              categories: p.categories,
              content: p.content
            }))
          )
        }
        return wpJson([])
      }

      case "global-styles": {
        const activeTheme = yield* getActiveThemeBundle()
        if (method === "GET") {
          const overrides = yield* getGlobalStylesOverrides()
          const merged = deepMergeThemeJson(
            activeTheme.themeJson as unknown as Record<string, unknown>,
            overrides
          )
          return wpJson({
            id: activeTheme.slug,
            title: { rendered: "Custom Styles", raw: "Custom Styles" },
            settings: merged["settings"] ?? {},
            styles: merged["styles"] ?? {},
            css: compileThemeJsonCss(activeTheme.themeJson, overrides)
          })
        }
        if (method === "POST" || method === "PUT" || method === "PATCH") {
          const denied = requireAuthCheck(auth, { adminOnly: true })
          if (denied) return denied
          const body = yield* Effect.promise(() => readJson(request))
          const saved = yield* updateGlobalStylesOverrides(body)
          return wpJson({
            id: activeTheme.slug,
            settings: saved["settings"] ?? {},
            styles: saved["styles"] ?? {},
            css: compileThemeJsonCss(activeTheme.themeJson, saved)
          })
        }
        return wpError("rest_no_route", "No route matched /wp/v2/global-styles.", 404)
      }

      case "search": {
        const searchPort = yield* SearchPort
        const q = url.searchParams.get("search") ?? ""
        const subtype = url.searchParams.get("subtype")
        const perPage = Math.max(1, Math.min(100, Number.parseInt(url.searchParams.get("per_page") ?? "10", 10) || 10))
        const hits = yield* searchPort.query({
          text: q,
          ...(subtype && subtype !== "any" ? { entityTypes: [subtype] } : {}),
          limit: perPage
        })
        return wpJson(
          hits.map((h) => ({
            id: Number.parseInt(h.id, 10) || h.id,
            title: h.title,
            url: `${siteUrl}${h.urlPath.startsWith("/") ? h.urlPath : `/${h.urlPath}`}`,
            type: "post",
            subtype: h.entityType
          })),
          { headers: { "x-wp-total": String(hits.length), "x-wp-totalpages": "1" } }
        )
      }

      default: {
        // Dynamic Custom Post Types & Custom Taxonomies
        const cpts = yield* listCustomPostTypes()
        const matchedCpt = cpts.find((c) => c.restBase === resource || c.slug === resource)
        if (matchedCpt) {
          return yield* handlePostCollection(matchedCpt.slug, method, rest, request, url, auth, defaultSiteUrl)
        }
        const customTaxes = yield* listCustomTaxonomies()
        const matchedTax = customTaxes.find((t) => t.restBase === resource || t.slug === resource)
        if (matchedTax) {
          return yield* handleTermsCollection(matchedTax.slug, method, rest, request, url, auth, defaultSiteUrl)
        }
        return wpError("rest_no_route", `No route found for /wp/v2/${resource}.`, 404)
      }
    }
  })

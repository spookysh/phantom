import { Effect } from "effect"
import { AudiencePort, RevisionStore } from "../ports/index.ts"
import type { InstalledWasmPluginManifest } from "../extensions/schema.ts"
import {
  parseCookies,
  parseGhostJwtUnverified,
  verifyGhostAdminJwt
} from "../crypto.ts"
import {
  deleteInstalledPlugin,
  listInstalledPlugins,
  upsertInstalledPlugin
} from "../extensions/hooks.ts"
import {
  activateTheme,
  authenticateUser,
  createNewsletter,
  createPost,
  createSession,
  createSnippet,
  createTier,
  createWebhook,
  deletePost,
  deleteSession,
  deleteSnippet,
  deleteTag,
  deleteWebhook,
  ensureOwnerUser,
  exportSiteJson,
  getApiKeyById,
  getPostByIdOrSlug,
  getRoutesYaml,
  getSettingsList,
  getSiteContext,
  getTagByIdOrSlug,
  getUserByIdOrSlug,
  hasAnyUsers,
  linkPostTranslation,
  listApiKeys,
  listNewsletters,
  listPosts,
  listRedirects,
  listSnippets,
  listTags,
  listThemes,
  listTiers,
  listTranslationGroups,
  listUsers,
  listWebhooks,
  putRoutesYaml,
  replaceRedirects,
  resolveSessionUser,
  searchReplaceUrls,
  updatePost,
  updateSettings,
  uploadMedia,
  uploadThemeZip,
  upsertTag,
  type UpsertPostInput
} from "../repo.ts"
import { escapeHtml, PHANTOM_VERSION, type PhantomUserRow, normalizeSiteUrl } from "../types.ts"
import { ghostError, htmlResponse, jsonResponse, parseLimit, parsePage, readJsonBody, trimSlashes } from "./utils.ts"

export const ADMIN_SESSION_COOKIE = "ghost-admin-api-session"

interface AdminAuthContext {
  readonly kind: "session" | "jwt" | "header"
  readonly user: PhantomUserRow | null
}

const authenticateAdminRequest = (req: Request, jwtSecret?: string) =>
  Effect.gen(function*() {
    // 1. Ghost Admin API HS256 JWT: `Authorization: Ghost <jwt>`
    const authHeader = req.headers.get("authorization")
    if (authHeader && /^ghost\s+/i.test(authHeader)) {
      const token = authHeader.replace(/^ghost\s+/i, "").trim()
      const unverified = parseGhostJwtUnverified(token)
      const kid = unverified?.header.kid
      if (!kid) return null
      const keyRow = yield* getApiKeyById(kid, "admin")
      if (!keyRow) return null
      const verified = yield* Effect.promise(() => verifyGhostAdminJwt(token, keyRow.secret))
      if (!verified.valid) return null
      return { kind: "jwt" as const, user: null } satisfies AdminAuthContext
    }

    // 2. Cookie session: `ghost-admin-api-session=<token>`
    const cookies = parseCookies(req.headers.get("cookie"))
    const sessionToken = cookies[ADMIN_SESSION_COOKIE]
    if (sessionToken) {
      const user = yield* resolveSessionUser(sessionToken)
      if (user) return { kind: "session" as const, user } satisfies AdminAuthContext
    }

    // 3. Optional standalone / test convenience header (`X-Spooky-Admin-Auth`)
    const altAuth = req.headers.get("x-spooky-admin-auth")
    if (altAuth && jwtSecret && altAuth === jwtSecret) {
      return { kind: "header" as const, user: null } satisfies AdminAuthContext
    }

    return null
  })

export const renderAdminShellHtml = (siteTitle: string, siteUrl: string): Response => {
  const safeTitle = escapeHtml(siteTitle)
  const safeUrl = escapeHtml(normalizeSiteUrl(siteUrl))
  return htmlResponse(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Phantom Admin — ${safeTitle}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, sans-serif; background: #f8fafc; color: #0f172a; margin: 0; }
    .shell { max-width: 960px; margin: 48px auto; padding: 32px; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; }
    h1 { margin-top: 0; font-size: 1.75rem; }
    code { background: #f1f5f9; padding: 2px 6px; border-radius: 4px; font-size: 0.9em; }
    .meta { color: #64748b; font-size: 0.92rem; }
  </style>
</head>
<body>
  <div class="shell" data-phantom-admin="true" data-site-url="${safeUrl}" data-version="${PHANTOM_VERSION}">
    <h1>${safeTitle} — Phantom Admin</h1>
    <p class="meta">Ghost ${PHANTOM_VERSION}-compatible headless &amp; SSR CMS Admin API ready at <code>/ghost/api/admin/</code>.</p>
    <ul>
      <li>Admin API: <code>${safeUrl}/ghost/api/admin/site/</code></li>
      <li>Content API: <code>${safeUrl}/ghost/api/content/posts/?key=...</code></li>
      <li>Members API: <code>${safeUrl}/members/api/site/</code></li>
      <li>Public Site: <a href="${safeUrl}/">${safeUrl}/</a></li>
    </ul>
  </div>
</body>
</html>`)
}

export const handleAdminApi = (req: Request, url: URL, opts: { readonly siteUrl: string; readonly jwtSecret?: string }) =>
  Effect.gen(function*() {
    const baseUrl = normalizeSiteUrl(opts.siteUrl)
    const rel = trimSlashes(url.pathname.slice("/ghost/api/admin".length))
    const segments = rel ? rel.split("/") : []
    const resource = segments[0] ?? ""

    // Public admin endpoints: authentication/setup, session (POST/DELETE), site (GET)
    if (resource === "authentication" && segments[1] === "setup") {
      if (req.method === "GET") {
        const completed = yield* hasAnyUsers()
        return jsonResponse({ setup: [{ status: completed }] })
      }
      if (req.method === "POST") {
        const already = yield* hasAnyUsers()
        if (already) return ghostError("Setup has already been completed", 403, "NoPermissionError")
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const setupEntry = Array.isArray(body?.setup) ? (body.setup[0] as Record<string, unknown>) : (body ?? {})
        const email = typeof setupEntry.email === "string" ? setupEntry.email.trim() : ""
        const password = typeof setupEntry.password === "string" ? setupEntry.password : ""
        const name = typeof setupEntry.name === "string" ? setupEntry.name.trim() : "Owner"
        const blogTitle = typeof setupEntry.blogTitle === "string" ? setupEntry.blogTitle.trim() : undefined
        if (!email || !password) {
          return ghostError("email and password are required", 400, "ValidationError")
        }
        const user = yield* ensureOwnerUser({ email, password, name })
        if (blogTitle) {
          yield* updateSettings([{ key: "title", value: blogTitle }])
        }
        const session = yield* createSession(user.id)
        return jsonResponse(
          { users: [{ id: user.id, name: user.name, slug: user.slug, email: user.email, status: user.status }] },
          201,
          {
            "set-cookie": `${ADMIN_SESSION_COOKIE}=${session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${86400 * 7}`
          }
        )
      }
    }

    if (resource === "session") {
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const username = typeof body?.username === "string" ? body.username.trim() : ""
        const password = typeof body?.password === "string" ? body.password : ""
        if (!username || !password) {
          return ghostError("Username and password are required", 400, "ValidationError")
        }
        const user = yield* authenticateUser(username, password)
        if (!user) {
          return ghostError("Invalid email or password", 401, "UnauthorizedError")
        }
        const session = yield* createSession(user.id)
        return new Response(null, {
          status: 201,
          headers: {
            "set-cookie": `${ADMIN_SESSION_COOKIE}=${session.token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${86400 * 7}`
          }
        })
      }
      if (req.method === "DELETE") {
        const cookies = parseCookies(req.headers.get("cookie"))
        const token = cookies[ADMIN_SESSION_COOKIE]
        if (token) yield* deleteSession(token)
        return new Response(null, {
          status: 204,
          headers: {
            "set-cookie": `${ADMIN_SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
          }
        })
      }
    }

    if (resource === "site" && req.method === "GET") {
      const site = yield* getSiteContext(baseUrl)
      return jsonResponse({
        site: {
          title: site.title,
          description: site.description,
          logo: site.logo,
          icon: site.icon,
          accent_color: site.accent_color,
          url: site.url,
          version: PHANTOM_VERSION
        }
      })
    }

    // All remaining admin routes require authentication.
    const auth = yield* authenticateAdminRequest(req, opts.jwtSecret)
    if (!auth) {
      return ghostError("Authorization failed", 401, "UnauthorizedError")
    }

    if (resource === "config" && req.method === "GET") {
      return jsonResponse({
        config: {
          version: PHANTOM_VERSION,
          environment: "production",
          database: "sqlite",
          mail: "Port",
          useGravatar: false,
          labs: { activitypub: true, translations: true },
          clientExtensions: {}
        }
      })
    }

    if (resource === "api-keys" && req.method === "GET") {
      const keys = yield* listApiKeys()
      return jsonResponse({ api_keys: keys })
    }

    if (resource === "posts" || resource === "pages") {
      const contentType = resource === "pages" ? "page" : "post"

      if (segments.length === 1 && req.method === "GET") {
        try {
          const res = yield* listPosts({
            siteUrl: baseUrl,
            type: contentType,
            status: url.searchParams.get("status") ?? "all",
            filter: url.searchParams.get("filter") ?? undefined,
            page: parsePage(url.searchParams.get("page")),
            limit: parseLimit(url.searchParams.get("limit"), 15),
            order: url.searchParams.get("order") ?? undefined,
            includePrivateAuthors: true
          })
          return jsonResponse({ [resource]: res.posts, meta: { pagination: res.pagination } })
        } catch (err) {
          return ghostError(err instanceof Error ? err.message : "Invalid query", 400, "ValidationError")
        }
      }

      if (segments.length === 1 && req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const arr = body?.[resource]
        const raw = Array.isArray(arr) ? (arr[0] as UpsertPostInput) : (body as UpsertPostInput)
        if (!raw || typeof raw !== "object") {
          return ghostError(`Expected ${resource} payload`, 400, "ValidationError")
        }
        const created = yield* createPost(
          { ...raw, type: contentType, author_id: auth.user?.id ?? raw.author_id },
          baseUrl
        )
        return jsonResponse({ [resource]: [created] }, 201)
      }

      if (segments[1] === "slug" && segments[2] && req.method === "GET") {
        const post = yield* getPostByIdOrSlug({ slug: segments[2], type: contentType, siteUrl: baseUrl, includePrivateAuthors: true })
        if (!post) return ghostError(`${contentType} not found`, 404, "NotFoundError")
        return jsonResponse({ [resource]: [post] })
      }

      if (segments[1] && segments[2] === "revisions" && req.method === "GET") {
        const revisions = yield* RevisionStore
        const list = yield* revisions.list(contentType, segments[1], parseLimit(url.searchParams.get("limit"), 25))
        return jsonResponse({ revisions: list })
      }

      if (segments[1]) {
        const id = segments[1]
        if (req.method === "GET") {
          const post = yield* getPostByIdOrSlug({ id, type: contentType, siteUrl: baseUrl, includePrivateAuthors: true })
          if (!post) return ghostError(`${contentType} not found`, 404, "NotFoundError")
          return jsonResponse({ [resource]: [post] })
        }
        if (req.method === "PUT") {
          const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
          const arr = body?.[resource]
          const raw = Array.isArray(arr) ? (arr[0] as UpsertPostInput) : (body as UpsertPostInput)
          const updated = yield* updatePost(id, { ...raw, author_id: auth.user?.id ?? raw?.author_id }, baseUrl)
          if (!updated) return ghostError(`${contentType} not found`, 404, "NotFoundError")
          return jsonResponse({ [resource]: [updated] })
        }
        if (req.method === "DELETE") {
          const ok = yield* deletePost(id)
          if (!ok) return ghostError(`${contentType} not found`, 404, "NotFoundError")
          return new Response(null, { status: 204 })
        }
      }
    }

    if (resource === "tags") {
      if (segments.length === 1 && req.method === "GET") {
        const tags = yield* listTags(baseUrl)
        return jsonResponse({
          tags,
          meta: { pagination: { page: 1, limit: tags.length || 15, pages: 1, total: tags.length, next: null, prev: null } }
        })
      }
      if (segments.length === 1 && req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const raw = (Array.isArray(body?.tags) ? body.tags[0] : body) as Record<string, unknown> | undefined
        if (!raw || typeof raw.name !== "string" || !raw.name.trim()) {
          return ghostError("Tag name is required", 400, "ValidationError")
        }
        const tag = yield* upsertTag(
          {
            name: raw.name,
            slug: typeof raw.slug === "string" ? raw.slug : undefined,
            description: typeof raw.description === "string" ? raw.description : null,
            feature_image: typeof raw.feature_image === "string" ? raw.feature_image : null,
            visibility: typeof raw.visibility === "string" ? raw.visibility : undefined,
            meta_title: typeof raw.meta_title === "string" ? raw.meta_title : null,
            meta_description: typeof raw.meta_description === "string" ? raw.meta_description : null,
            accent_color: typeof raw.accent_color === "string" ? raw.accent_color : null
          },
          baseUrl
        )
        return jsonResponse({ tags: [tag] }, 201)
      }
      if (segments[1] === "slug" && segments[2] && req.method === "GET") {
        const tag = yield* getTagByIdOrSlug({ slug: segments[2], siteUrl: baseUrl })
        if (!tag) return ghostError("Tag not found", 404, "NotFoundError")
        return jsonResponse({ tags: [tag] })
      }
      if (segments[1]) {
        const id = segments[1]
        if (req.method === "GET") {
          const tag = yield* getTagByIdOrSlug({ id, siteUrl: baseUrl })
          if (!tag) return ghostError("Tag not found", 404, "NotFoundError")
          return jsonResponse({ tags: [tag] })
        }
        if (req.method === "PUT") {
          const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
          const raw = (Array.isArray(body?.tags) ? body.tags[0] : body) as Record<string, unknown> | undefined
          const existing = yield* getTagByIdOrSlug({ id, siteUrl: baseUrl })
          if (!existing) return ghostError("Tag not found", 404, "NotFoundError")
          const updated = yield* upsertTag(
            {
              id,
              name: typeof raw?.name === "string" ? raw.name : existing.name,
              slug: typeof raw?.slug === "string" ? raw.slug : existing.slug,
              description: raw?.description !== undefined ? (raw.description as string | null) : existing.description,
              feature_image: raw?.feature_image !== undefined ? (raw.feature_image as string | null) : existing.feature_image,
              visibility: typeof raw?.visibility === "string" ? raw.visibility : existing.visibility
            },
            baseUrl
          )
          return jsonResponse({ tags: [updated] })
        }
        if (req.method === "DELETE") {
          const ok = yield* deleteTag(id)
          if (!ok) return ghostError("Tag not found", 404, "NotFoundError")
          return new Response(null, { status: 204 })
        }
      }
    }

    if (resource === "users") {
      if (segments.length === 1 && req.method === "GET") {
        const users = yield* listUsers(baseUrl, true)
        return jsonResponse({ users })
      }
      if (segments[1] === "me" && req.method === "GET") {
        const users = yield* listUsers(baseUrl, true)
        const me = auth.user ? users.find((u) => u.id === auth.user!.id) : users[0]
        if (!me) return ghostError("User not found", 404, "NotFoundError")
        return jsonResponse({ users: [me] })
      }
      if (segments[1] && req.method === "GET") {
        const u = yield* getUserByIdOrSlug({ id: segments[1], siteUrl: baseUrl, includePrivate: true })
        if (!u) return ghostError("User not found", 404, "NotFoundError")
        return jsonResponse({ users: [u] })
      }
    }

    if (resource === "settings") {
      if (req.method === "GET") {
        const list = yield* getSettingsList()
        return jsonResponse({ settings: list })
      }
      if (req.method === "PUT") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const rawList = Array.isArray(body?.settings) ? (body.settings as ReadonlyArray<Record<string, unknown>>) : []
        const entries = rawList
          .filter((s) => typeof s?.key === "string")
          .map((s) => ({
            key: s.key as string,
            value: s.value === null || s.value === undefined ? null : typeof s.value === "string" ? s.value : JSON.stringify(s.value)
          }))
        const updated = yield* updateSettings(entries)
        return jsonResponse({ settings: updated })
      }
    }

    if (resource === "themes") {
      if (segments.length === 1 && req.method === "GET") {
        const themes = yield* listThemes()
        return jsonResponse({
          themes: themes.map((t) => ({
            name: t.name,
            package: t.package,
            active: t.active,
            templates: t.templates,
            warnings: t.warnings
          }))
        })
      }
      if (segments[1] === "upload" && req.method === "POST") {
        const ct = req.headers.get("content-type") ?? ""
        let zipBytes: Uint8Array
        let fileName: string | undefined
        if (ct.includes("multipart/form-data")) {
          const form = yield* Effect.promise(() => req.formData())
          const file = form.get("file")
          if (!(file instanceof File)) {
            return ghostError("Missing multipart `file` zip field", 400, "ValidationError")
          }
          fileName = file.name
          zipBytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()))
        } else {
          zipBytes = new Uint8Array(yield* Effect.promise(() => req.arrayBuffer()))
        }
        const res = yield* uploadThemeZip(zipBytes, fileName)
        if (!res.ok) {
          return jsonResponse(
            {
              errors: res.report.errors.map((e) => ({ message: e.message, type: "ThemeValidationError", code: e.code }))
            },
            422
          )
        }
        return jsonResponse({ themes: [res.theme] }, 201)
      }
      if (segments[1] && segments[2] === "activate" && req.method === "PUT") {
        const activated = yield* activateTheme(decodeURIComponent(segments[1]))
        if (!activated) return ghostError("Theme not found", 404, "NotFoundError")
        return jsonResponse({
          themes: [
            {
              name: activated.name,
              package: activated.package,
              active: activated.active,
              templates: activated.templates,
              warnings: activated.warnings
            }
          ]
        })
      }
    }

    if (resource === "tiers") {
      if (req.method === "GET") {
        const tiers = yield* listTiers()
        return jsonResponse({ tiers })
      }
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const raw = (Array.isArray(body?.tiers) ? body.tiers[0] : body) as Record<string, unknown> | undefined
        if (!raw || typeof raw.name !== "string") return ghostError("Tier name is required", 400, "ValidationError")
        const created = yield* createTier({
          name: raw.name,
          slug: typeof raw.slug === "string" ? raw.slug : undefined,
          description: typeof raw.description === "string" ? raw.description : null,
          type: raw.type === "free" ? "free" : "paid",
          monthly_price: typeof raw.monthly_price === "number" ? raw.monthly_price : null,
          yearly_price: typeof raw.yearly_price === "number" ? raw.yearly_price : null,
          currency: typeof raw.currency === "string" ? raw.currency : "usd"
        })
        return jsonResponse({ tiers: [created] }, 201)
      }
    }

    if (resource === "newsletters") {
      if (req.method === "GET") {
        const newsletters = yield* listNewsletters()
        return jsonResponse({ newsletters })
      }
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const raw = (Array.isArray(body?.newsletters) ? body.newsletters[0] : body) as Record<string, unknown> | undefined
        if (!raw || typeof raw.name !== "string") return ghostError("Newsletter name is required", 400, "ValidationError")
        const created = yield* createNewsletter({
          name: raw.name,
          description: typeof raw.description === "string" ? raw.description : null,
          sender_name: typeof raw.sender_name === "string" ? raw.sender_name : null,
          sender_email: typeof raw.sender_email === "string" ? raw.sender_email : null
        })
        return jsonResponse({ newsletters: [created] }, 201)
      }
    }

    if (resource === "members") {
      const audience = yield* AudiencePort
      if (segments.length === 1 && req.method === "GET") {
        const status = url.searchParams.get("status") as "free" | "paid" | "comped" | "unsubscribed" | "blocked" | null
        const res = yield* audience.list({
          status: status ?? undefined,
          limit: parseLimit(url.searchParams.get("limit"), 50),
          cursor: url.searchParams.get("cursor") ?? undefined
        })
        return jsonResponse({
          members: res.items,
          meta: { pagination: { page: 1, limit: 50, pages: 1, total: res.total, next: res.nextCursor, prev: null } }
        })
      }
      if (segments.length === 1 && req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const raw = (Array.isArray(body?.members) ? body.members[0] : body) as Record<string, unknown> | undefined
        if (!raw || typeof raw.email !== "string" || !raw.email.includes("@")) {
          return ghostError("Valid member email is required", 400, "ValidationError")
        }
        const member = yield* audience.upsert({
          email: raw.email.trim().toLowerCase(),
          name: typeof raw.name === "string" ? raw.name : null,
          status: (typeof raw.status === "string" ? raw.status : "free") as "free" | "paid" | "comped" | "unsubscribed" | "blocked",
          labels: Array.isArray(raw.labels) ? raw.labels.map((l) => (typeof l === "string" ? l : String((l as { name?: string })?.name ?? ""))) : []
        })
        return jsonResponse({ members: [member] }, 201)
      }
      if (segments[1]) {
        const id = segments[1]
        if (req.method === "GET") {
          const member = yield* audience.getById(id)
          if (!member) return ghostError("Member not found", 404, "NotFoundError")
          return jsonResponse({ members: [member] })
        }
        if (req.method === "PUT") {
          const existing = yield* audience.getById(id)
          if (!existing) return ghostError("Member not found", 404, "NotFoundError")
          const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
          const raw = (Array.isArray(body?.members) ? body.members[0] : body) as Record<string, unknown> | undefined
          const updated = yield* audience.upsert({
            ...existing,
            id,
            email: typeof raw?.email === "string" ? raw.email : existing.email,
            name: raw?.name !== undefined ? (raw.name as string | null) : existing.name,
            status: (typeof raw?.status === "string" ? raw.status : existing.status) as "free" | "paid" | "comped" | "unsubscribed" | "blocked"
          })
          return jsonResponse({ members: [updated] })
        }
        if (req.method === "DELETE") {
          yield* audience.delete(id)
          return new Response(null, { status: 204 })
        }
      }
    }

    if (resource === "images" && segments[1] === "upload" && req.method === "POST") {
      const ct = req.headers.get("content-type") ?? ""
      let filename = "image.bin"
      let mimeType = "application/octet-stream"
      let bytes: Uint8Array
      if (ct.includes("multipart/form-data")) {
        const form = yield* Effect.promise(() => req.formData())
        const file = form.get("file")
        if (!(file instanceof File)) {
          return ghostError("Missing multipart `file` field", 400, "ValidationError")
        }
        filename = file.name || "image.png"
        mimeType = file.type || "image/png"
        bytes = new Uint8Array(yield* Effect.promise(() => file.arrayBuffer()))
      } else {
        filename = url.searchParams.get("filename") ?? "upload.png"
        mimeType = ct || "image/png"
        bytes = new Uint8Array(yield* Effect.promise(() => req.arrayBuffer()))
      }
      const media = yield* uploadMedia({ filename, mimeType, bytes })
      return jsonResponse({ images: [{ url: media.public_url, ref: media.id, key: media.storage_key }] }, 201)
    }

    if (resource === "snippets") {
      if (req.method === "GET") {
        const snippets = yield* listSnippets()
        return jsonResponse({ snippets })
      }
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const raw = (Array.isArray(body?.snippets) ? body.snippets[0] : body) as Record<string, unknown> | undefined
        if (!raw || typeof raw.name !== "string") return ghostError("Snippet name is required", 400, "ValidationError")
        const created = yield* createSnippet({
          name: raw.name,
          lexical: typeof raw.lexical === "string" ? raw.lexical : null,
          mobiledoc: typeof raw.mobiledoc === "string" ? raw.mobiledoc : null
        })
        return jsonResponse({ snippets: [created] }, 201)
      }
      if (req.method === "DELETE" && segments[1]) {
        yield* deleteSnippet(segments[1])
        return new Response(null, { status: 204 })
      }
    }

    if (resource === "webhooks") {
      if (req.method === "GET") {
        const webhooks = yield* listWebhooks()
        return jsonResponse({ webhooks })
      }
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const raw = (Array.isArray(body?.webhooks) ? body.webhooks[0] : body) as Record<string, unknown> | undefined
        if (!raw || typeof raw.event !== "string" || typeof raw.target_url !== "string") {
          return ghostError("Webhook event and target_url are required", 400, "ValidationError")
        }
        const created = yield* createWebhook({
          event: raw.event,
          target_url: raw.target_url,
          name: typeof raw.name === "string" ? raw.name : null,
          secret: typeof raw.secret === "string" ? raw.secret : null
        })
        return jsonResponse({ webhooks: [created] }, 201)
      }
      if (req.method === "DELETE" && segments[1]) {
        yield* deleteWebhook(segments[1])
        return new Response(null, { status: 204 })
      }
    }

    if (resource === "redirects") {
      if (req.method === "GET") {
        const rows = yield* listRedirects()
        return jsonResponse({
          redirects: rows.map((r) => ({ from: r.from_path, to: r.to_path, permanent: r.permanent === 1 }))
        })
      }
      if (req.method === "POST" || req.method === "PUT") {
        const body = yield* Effect.promise(() => readJsonBody<unknown>(req))
        const arr = Array.isArray(body)
          ? body
          : Array.isArray((body as Record<string, unknown>)?.redirects)
            ? ((body as Record<string, unknown>).redirects as unknown[])
            : []
        const entries = arr
          .filter((x): x is { from: string; to: string; permanent?: boolean } =>
            typeof (x as { from?: unknown })?.from === "string" && typeof (x as { to?: unknown })?.to === "string"
          )
        const updated = yield* replaceRedirects(entries)
        return jsonResponse({
          redirects: updated.map((r) => ({ from: r.from_path, to: r.to_path, permanent: r.permanent === 1 }))
        })
      }
    }

    if (resource === "translations") {
      if (req.method === "GET") {
        const groups = yield* listTranslationGroups()
        return jsonResponse({ translations: groups })
      }
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
        const groupId = typeof body?.groupId === "string" ? body.groupId : typeof body?.group_id === "string" ? body.group_id : ""
        const locale = typeof body?.locale === "string" ? body.locale : ""
        const postId = typeof body?.postId === "string" ? body.postId : typeof body?.post_id === "string" ? body.post_id : ""
        if (!groupId || !locale || !postId) {
          return ghostError("groupId, locale, and postId are required", 400, "ValidationError")
        }
        yield* linkPostTranslation({ groupId, locale, postId })
        const groups = yield* listTranslationGroups()
        return jsonResponse({ translations: groups }, 201)
      }
    }

    if (resource === "routes") {
      if (req.method === "GET") {
        const yaml = yield* getRoutesYaml()
        return new Response(yaml, { status: 200, headers: { "content-type": "text/yaml; charset=utf-8" } })
      }
      if (req.method === "PUT") {
        const ct = req.headers.get("content-type") ?? ""
        let yaml: string
        if (ct.includes("application/json")) {
          const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
          yaml = typeof body?.yaml === "string" ? body.yaml : ""
        } else {
          yaml = yield* Effect.promise(() => req.text())
        }
        yield* putRoutesYaml(yaml)
        return jsonResponse({ ok: true, yaml })
      }
    }

    if (resource === "db" && req.method === "GET") {
      const exported = yield* exportSiteJson(baseUrl)
      return jsonResponse(exported)
    }

    if (resource === "search-replace" && req.method === "POST") {
      const body = yield* Effect.promise(() => readJsonBody<Record<string, unknown>>(req))
      const fromUrl = typeof body?.fromUrl === "string" ? body.fromUrl : ""
      const toUrl = typeof body?.toUrl === "string" ? body.toUrl : ""
      if (!fromUrl || !toUrl) return ghostError("fromUrl and toUrl are required", 400, "ValidationError")
      const result = yield* searchReplaceUrls({ fromUrl, toUrl, dryRun: Boolean(body?.dryRun) })
      return jsonResponse(result)
    }

    if (resource === "plugins") {
      if (req.method === "GET") {
        const plugins = yield* listInstalledPlugins()
        return jsonResponse({ plugins })
      }
      if (req.method === "POST") {
        const body = yield* Effect.promise(() => readJsonBody<InstalledWasmPluginManifest>(req))
        if (!body || typeof body.slug !== "string" || !body.slug.trim()) {
          return ghostError("Plugin manifest slug is required", 400, "ValidationError")
        }
        const saved = yield* upsertInstalledPlugin({
          slug: body.slug,
          name: body.name || body.slug,
          version: body.version || "0.1.0",
          description: body.description || "",
          walrusBlobId: body.walrusBlobId ?? null,
          sha256Hex: body.sha256Hex || "",
          enabled: body.enabled !== false,
          hooks: Array.isArray(body.hooks) ? body.hooks : [],
          fuelBudget: typeof body.fuelBudget === "number" ? body.fuelBudget : 1_000_000
        })
        return jsonResponse({ plugins: [saved] }, 201)
      }
      if (req.method === "DELETE" && segments[1]) {
        yield* deleteInstalledPlugin(segments[1])
        return new Response(null, { status: 204 })
      }
    }

    return ghostError("Admin API route not found", 404, "NotFoundError")
  })

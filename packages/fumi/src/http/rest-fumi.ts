/**
 * Fumi native & compatibility REST API (`/wp-json/fumi/v1/*` and `/wp-json/wp-cf/v1/*`).
 */
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { FumiAcfFieldGroup } from "@spookysh/core/cms"
import { CommentPort, SubscriberPort } from "@spookysh/core/ports"
import type { FumiHookRegistry } from "../extensions/hooks.ts"
import {
  deleteWasmPlugin,
  dispatchPluginUiAction,
  installWasmPlugin,
  listWasmPlugins,
  renderPluginUiScreen,
  toggleWasmPlugin
} from "../extensions/plugins.ts"
import { type FumiPorts, isRecord, nowIso, randomHex, slugify, verifyPassword } from "../ports.ts"
import {
  activateThemeBySlug,
  bootstrapFumiSite,
  createRestNonce,
  createSessionForUser,
  deleteAcfGroup,
  deleteCustomPostType,
  deleteCustomTaxonomy,
  deleteRedirect,
  deleteWebhook,
  destroySession,
  exportSiteWxr,
  findUserWithPassword,
  getOption,
  importSiteWxr,
  installThemeBundle,
  listAcfGroups,
  listCustomPostTypes,
  listCustomTaxonomies,
  listRedirects,
  listThemeDescriptors,
  listWebhooks,
  runFumiSearchReplace,
  upsertAcfGroup,
  upsertCustomPostType,
  upsertCustomTaxonomy,
  upsertRedirect,
  upsertWebhook,
  type FumiAuthContext,
  type StoreError
} from "../store/data.ts"
import type { FseThemeBundle } from "../theme/types.ts"
import { readJson, requireAuthCheck, wpError, wpJson } from "./rest-wp.ts"

export const handleFumiV1Route = (
  method: string,
  subpath: string,
  request: Request,
  url: URL,
  auth: FumiAuthContext,
  opts: {
    readonly defaultSiteUrl: string
    readonly authSecret: string
    readonly hookRegistry: FumiHookRegistry
  }
): Effect.Effect<Response, StoreError, FumiPorts> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const siteUrl = (yield* getOption("siteurl", opts.defaultSiteUrl)).replace(/\/+$/, "")

    // ---- Auth Endpoints ----

    // POST /auth/login or /login
    if ((subpath === "/auth/login" || subpath === "/login") && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      const username = String(body["username"] ?? body["email"] ?? "").trim()
      const password = String(body["password"] ?? "")
      const remember = body["remember"] === true
      if (!username || !password) {
        return wpError("empty_credentials", "Username and password are required.", 400)
      }
      const found = yield* findUserWithPassword(username)
      if (!found || !(yield* Effect.promise(() => verifyPassword(password, found.passwordHash)))) {
        return wpError("incorrect_password", "Invalid username or password.", 401)
      }
      const session = yield* createSessionForUser(found.user, {
        siteUrl,
        authSecret: opts.authSecret,
        remember,
        userAgent: request.headers.get("user-agent") ?? "",
        secure: url.protocol === "https:"
      })
      return wpJson(
        {
          ok: true,
          token: session.token,
          restNonce: session.restNonce,
          user: {
            id: found.user.numericId || found.user.id,
            username: found.user.login,
            email: found.user.email,
            name: found.user.displayName,
            roles: found.user.roles
          }
        },
        { headers: { "set-cookie": session.cookieHeader } }
      )
    }

    // POST /auth/logout or /logout
    if ((subpath === "/auth/logout" || subpath === "/logout") && method === "POST") {
      const clearCookie = yield* destroySession(auth.sessionToken, siteUrl)
      return wpJson({ ok: true }, { headers: { "set-cookie": clearCookie } })
    }

    // GET /auth/session or /status
    if ((subpath === "/auth/session" || subpath === "/status") && method === "GET") {
      const installed = (yield* getOption("fumi_installed", "")) === "1"
      const siteTitle = yield* getOption("blogname", "Fumi Site")
      const activeTheme = yield* getOption("stylesheet", "twentytwentyfive")
      const restNonce =
        auth.authenticated && auth.user
          ? yield* Effect.promise(() => createRestNonce(auth.user!.id, auth.sessionToken, opts.authSecret))
          : null

      const [postsRow] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM wp_posts WHERE post_type = 'post' AND post_status != 'trash'`
      const [pagesRow] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM wp_posts WHERE post_type = 'page' AND post_status != 'trash'`
      const [mediaRow] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM fumi_media`
      const [usersRow] = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM wp_users`
      const commentPort = yield* CommentPort
      const mod = yield* commentPort.listGlobalModeration({ limit: 1 })
      const subPort = yield* SubscriberPort
      const subs = yield* subPort.list({ limit: 1 })

      return wpJson({
        installed,
        siteTitle,
        siteUrl,
        activeTheme,
        authenticated: auth.authenticated,
        restNonce,
        user:
          auth.authenticated && auth.user
            ? {
                id: auth.user.numericId || auth.user.id,
                username: auth.user.login,
                email: auth.user.email,
                name: auth.user.displayName,
                roles: auth.user.roles
              }
            : null,
        counts: {
          posts: Number(postsRow?.n ?? 0),
          pages: Number(pagesRow?.n ?? 0),
          media: Number(mediaRow?.n ?? 0),
          comments: mod.counts.approved + mod.counts.pending,
          pendingComments: mod.counts.pending,
          users: Number(usersRow?.n ?? 0) + subs.total
        }
      })
    }

    // GET /auth/nonce
    if (subpath === "/auth/nonce" && method === "GET") {
      const denied = requireAuthCheck(auth, { requireNonceForCookie: false })
      if (denied) return denied
      const nonce = yield* Effect.promise(() =>
        createRestNonce(auth.user!.id, auth.sessionToken, opts.authSecret)
      )
      return wpJson({ ok: true, nonce })
    }

    // POST /install (compat bootstrap)
    if (subpath === "/install" && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      yield* bootstrapFumiSite({
        title: String(body["siteTitle"] ?? "Fumi Site"),
        siteUrl,
        adminEmail: String(body["email"] ?? "admin@example.com"),
        adminName: String(body["username"] ?? "admin"),
        adminPassword: String(body["password"] ?? "password")
      })
      return wpJson({ ok: true }, { status: 201 })
    }

    // POST /forms/submit (public form submission endpoint)
    if (subpath === "/forms/submit" && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      const formId = String(body["formId"] ?? "default")
      const id = `sub_${randomHex(8)}`
      const now = nowIso()
      yield* sql`
        INSERT INTO fumi_forms_submissions (id, form_id, payload_json, submitter_ip, status, created_at)
        VALUES (${id}, ${formId}, ${JSON.stringify(body)}, '', 'unread', ${now})
      `
      return wpJson({ ok: true, id, formId, createdAt: now }, { status: 201 })
    }

    // ---- Protected Admin Endpoints Below ----
    const denied = requireAuthCheck(auth, {
      adminOnly: true,
      requireNonceForCookie: method !== "GET" && method !== "HEAD"
    })
    if (denied) return denied

    // ---- Custom Post Types (`/post-types` and `/acf/post-types`) ----
    if (subpath === "/post-types" || subpath === "/acf/post-types") {
      if (method === "GET") {
        return wpJson({ postTypes: yield* listCustomPostTypes() })
      }
      if (method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const slug = String(body["slug"] ?? "").trim()
        const label = String(body["label"] ?? slug).trim()
        if (!slug) return wpError("invalid_post_type", "slug is required.", 400)
        const saved = yield* upsertCustomPostType({
          slug,
          label,
          singularLabel: String(body["singularLabel"] ?? label),
          restBase: typeof body["restBase"] === "string" ? body["restBase"] : undefined,
          public: body["public"] !== false,
          hasArchive: body["hasArchive"] !== false,
          hierarchical: body["hierarchical"] === true,
          menuIcon: typeof body["menuIcon"] === "string" ? body["menuIcon"] : undefined,
          supports: Array.isArray(body["supports"])
            ? body["supports"].filter((s): s is string => typeof s === "string")
            : ["title", "editor"]
        })
        return wpJson({ ok: true, postType: saved }, { status: 201 })
      }
    }

    const cptDeleteMatch = /^\/(?:acf\/)?post-types\/([^/]+)$/.exec(subpath)
    if (cptDeleteMatch) {
      const slug = decodeURIComponent(cptDeleteMatch[1]!)
      if (method === "PUT" || method === "PATCH") {
        const body = yield* Effect.promise(() => readJson(request))
        const saved = yield* upsertCustomPostType({
          slug,
          label: String(body["label"] ?? slug),
          singularLabel: String(body["singularLabel"] ?? body["label"] ?? slug),
          restBase: typeof body["restBase"] === "string" ? body["restBase"] : undefined,
          public: body["public"] !== false,
          hasArchive: body["hasArchive"] !== false,
          hierarchical: body["hierarchical"] === true,
          supports: Array.isArray(body["supports"])
            ? body["supports"].filter((s): s is string => typeof s === "string")
            : ["title", "editor"]
        })
        return wpJson({ ok: true, postType: saved })
      }
      if (method === "DELETE") {
        const ok = yield* deleteCustomPostType(slug)
        return ok ? wpJson({ ok: true, deleted: slug }) : wpError("not_found", "Post type not found.", 404)
      }
    }

    // ---- Custom Taxonomies (`/taxonomies` and `/acf/taxonomies`) ----
    if (subpath === "/taxonomies" || subpath === "/acf/taxonomies") {
      if (method === "GET") {
        return wpJson({ taxonomies: yield* listCustomTaxonomies() })
      }
      if (method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const slug = String(body["slug"] ?? "").trim()
        if (!slug) return wpError("invalid_taxonomy", "slug is required.", 400)
        const saved = yield* upsertCustomTaxonomy({
          slug,
          label: String(body["label"] ?? slug),
          restBase: typeof body["restBase"] === "string" ? body["restBase"] : undefined,
          hierarchical: body["hierarchical"] === true,
          postTypes: Array.isArray(body["postTypes"])
            ? body["postTypes"].filter((s): s is string => typeof s === "string")
            : ["post"]
        })
        return wpJson({ ok: true, taxonomy: saved }, { status: 201 })
      }
    }

    const taxDeleteMatch = /^\/(?:acf\/)?taxonomies\/([^/]+)$/.exec(subpath)
    if (taxDeleteMatch) {
      const slug = decodeURIComponent(taxDeleteMatch[1]!)
      if (method === "DELETE") {
        const ok = yield* deleteCustomTaxonomy(slug)
        return ok ? wpJson({ ok: true, deleted: slug }) : wpError("not_found", "Taxonomy not found.", 404)
      }
    }

    // ---- ACF Field Groups & Registry (`/acf/groups`, `/acf/field-groups`, `/acf/registry`) ----
    if (subpath === "/acf/registry" && method === "GET") {
      return wpJson({
        postTypes: yield* listCustomPostTypes(),
        taxonomies: yield* listCustomTaxonomies(),
        fieldGroups: yield* listAcfGroups()
      })
    }

    if (subpath === "/acf/groups" || subpath === "/acf/field-groups") {
      if (method === "GET") {
        return wpJson({ groups: yield* listAcfGroups() })
      }
      if (method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const group: FumiAcfFieldGroup = {
          key: typeof body["key"] === "string" && body["key"] ? body["key"] : `group_${randomHex(6)}`,
          title: String(body["title"] ?? "Custom Fields"),
          postTypes: Array.isArray(body["postTypes"])
            ? body["postTypes"].filter((s): s is string => typeof s === "string")
            : ["post"],
          active: body["active"] !== false,
          fields: Array.isArray(body["fields"]) ? (body["fields"] as FumiAcfFieldGroup["fields"]) : []
        }
        const saved = yield* upsertAcfGroup(group)
        return wpJson({ ok: true, group: saved, fieldGroup: saved }, { status: 201 })
      }
    }

    const acfGroupMatch = /^\/acf\/(?:groups|field-groups)\/([^/]+)$/.exec(subpath)
    if (acfGroupMatch) {
      const key = decodeURIComponent(acfGroupMatch[1]!)
      if (method === "PUT" || method === "PATCH" || method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const saved = yield* upsertAcfGroup({
          key,
          title: String(body["title"] ?? "Custom Fields"),
          postTypes: Array.isArray(body["postTypes"])
            ? body["postTypes"].filter((s): s is string => typeof s === "string")
            : ["post"],
          active: body["active"] !== false,
          fields: Array.isArray(body["fields"]) ? (body["fields"] as FumiAcfFieldGroup["fields"]) : []
        })
        return wpJson({ ok: true, group: saved, fieldGroup: saved })
      }
      if (method === "DELETE") {
        const ok = yield* deleteAcfGroup(key)
        return ok ? wpJson({ ok: true, deleted: key }) : wpError("not_found", "Field group not found.", 404)
      }
    }

    // ---- Plugins (`/plugins`, `/plugins/install`, `/plugins/:slug/toggle|activate|deactivate|screen|ui|action`) ----
    if (subpath === "/plugins" && method === "GET") {
      const installed = yield* listWasmPlugins()
      return wpJson({ plugins: installed, installed })
    }

    if ((subpath === "/plugins" || subpath === "/plugins/install") && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      const name = String(body["name"] ?? body["slug"] ?? "").trim()
      if (!name) return wpError("invalid_plugin", "Plugin name or slug is required.", 400)
      const plugin = yield* installWasmPlugin({
        slug: typeof body["slug"] === "string" ? body["slug"] : undefined,
        name,
        version: typeof body["version"] === "string" ? body["version"] : "1.0.0",
        description: typeof body["description"] === "string" ? body["description"] : "",
        walrusBlobId: typeof body["walrusBlobId"] === "string" ? body["walrusBlobId"] : null,
        sha256Hex: typeof body["sha256Hex"] === "string" ? body["sha256Hex"] : undefined,
        enabled: body["enabled"] === true,
        hooks: Array.isArray(body["hooks"])
          ? body["hooks"].filter((h): h is string => typeof h === "string")
          : undefined,
        fuelBudget: typeof body["fuelBudget"] === "number" ? body["fuelBudget"] : undefined
      })
      return wpJson({ ok: true, plugin }, { status: 201 })
    }

    const pluginSubMatch = /^\/plugins\/([^/]+)(?:\/([^/]+))?$/.exec(subpath)
    if (pluginSubMatch) {
      const slug = decodeURIComponent(pluginSubMatch[1]!)
      const action = pluginSubMatch[2] ?? ""

      if (!action && method === "DELETE") {
        const ok = yield* deleteWasmPlugin(slug)
        return ok ? wpJson({ ok: true, deleted: slug }) : wpError("not_found", "Plugin not found.", 404)
      }
      if (action === "toggle" && method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const enabledOpt = typeof body["enabled"] === "boolean" ? body["enabled"] : undefined
        const updated = yield* toggleWasmPlugin(slug, enabledOpt)
        return updated ? wpJson({ ok: true, plugin: updated }) : wpError("not_found", "Plugin not found.", 404)
      }
      if (action === "activate" && method === "POST") {
        const updated = yield* toggleWasmPlugin(slug, true)
        return updated ? wpJson({ ok: true, plugin: updated }) : wpError("not_found", "Plugin not found.", 404)
      }
      if (action === "deactivate" && method === "POST") {
        const updated = yield* toggleWasmPlugin(slug, false)
        return updated ? wpJson({ ok: true, plugin: updated }) : wpError("not_found", "Plugin not found.", 404)
      }
      if ((action === "screen" || action === "ui") && method === "GET") {
        const screen = yield* renderPluginUiScreen(slug)
        return screen ? wpJson({ ok: true, screen }) : wpError("not_found", "Plugin not found.", 404)
      }
      if (action === "action" && method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const actionId = String(body["actionId"] ?? body["action"] ?? "save_settings")
        const payload = isRecord(body["payload"]) ? body["payload"] : body
        const res = yield* dispatchPluginUiAction(slug, actionId, payload, opts.hookRegistry)
        return res ? wpJson(res) : wpError("not_found", "Plugin not found.", 404)
      }
    }

    // ---- Themes (`/themes`, `/themes/install`, `/themes/:slug/activate`, `/themes/activate`) ----
    if (subpath === "/themes" && method === "GET") {
      return wpJson({ themes: yield* listThemeDescriptors() })
    }

    if (subpath === "/themes/install" && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      const slug = slugify(String(body["slug"] ?? body["name"] ?? ""), "custom-theme")
      const bundle: FseThemeBundle = {
        slug,
        name: String(body["name"] ?? slug),
        version: String(body["version"] ?? "1.0.0"),
        description: String(body["description"] ?? ""),
        author: String(body["author"] ?? "Custom"),
        kind: "fumi_fse_block",
        screenshotUrl: null,
        themeJson: isRecord(body["themeJson"])
          ? (body["themeJson"] as unknown as FseThemeBundle["themeJson"])
          : { version: 3, settings: {}, styles: {} },
        templates: isRecord(body["templates"])
          ? (body["templates"] as Record<string, string>)
          : { index: "<!-- wp:post-content /-->" },
        parts: isRecord(body["parts"]) ? (body["parts"] as Record<string, string>) : {},
        patterns: []
      }
      const desc = yield* installThemeBundle(bundle)
      return wpJson({ ok: true, theme: desc }, { status: 201 })
    }

    if (subpath === "/themes/activate" && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      const slug = String(body["slug"] ?? body["stylesheet"] ?? "").trim()
      const theme = yield* activateThemeBySlug(slug)
      return theme ? wpJson({ ok: true, theme }) : wpError("theme_not_found", "Theme not found.", 404)
    }

    const themeActivateMatch = /^\/themes\/([^/]+)\/activate$/.exec(subpath)
    if (themeActivateMatch && method === "POST") {
      const slug = decodeURIComponent(themeActivateMatch[1]!)
      const theme = yield* activateThemeBySlug(slug)
      return theme ? wpJson({ ok: true, theme }) : wpError("theme_not_found", "Theme not found.", 404)
    }

    // ---- Tools: PHP-Serialization-Safe Search/Replace & WXR 1.2 Import/Export ----
    if (subpath === "/tools/search-replace" && method === "POST") {
      const body = yield* Effect.promise(() => readJson(request))
      const fromUrl = String(body["fromUrl"] ?? body["from"] ?? "")
      const toUrl = String(body["toUrl"] ?? body["to"] ?? "")
      const dryRun = body["dryRun"] === true
      if (!fromUrl) return wpError("invalid_params", "fromUrl is required.", 400)
      const res = yield* runFumiSearchReplace({ fromUrl, toUrl, dryRun })
      return wpJson({ ok: true, dryRun, ...res })
    }

    if ((subpath === "/tools/wxr-export" || subpath === "/wxr/export") && method === "GET") {
      const xml = yield* exportSiteWxr(siteUrl)
      return new Response(xml, {
        status: 200,
        headers: {
          "content-type": "application/xml; charset=utf-8",
          "content-disposition": 'attachment; filename="fumi-export.wxr.xml"'
        }
      })
    }

    if ((subpath === "/tools/wxr-import" || subpath === "/wxr/import") && method === "POST") {
      const ct = (request.headers.get("content-type") ?? "").toLowerCase()
      let xml = ""
      if (ct.includes("application/json")) {
        const body = yield* Effect.promise(() => readJson(request))
        xml = String(body["xml"] ?? "")
      } else {
        xml = yield* Effect.promise(() => request.text())
      }
      if (!xml.trim()) return wpError("empty_wxr", "WXR XML body is required.", 400)
      const result = yield* importSiteWxr(xml, siteUrl, auth.user?.numericId || 1)
      return wpJson({ ok: true, ...result }, { status: 201 })
    }

    // ---- Webhooks (`/webhooks`, `/webhooks/:id`) ----
    if (subpath === "/webhooks") {
      if (method === "GET") return wpJson({ webhooks: yield* listWebhooks() })
      if (method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const event = String(body["event"] ?? "").trim()
        const targetUrl = String(body["targetUrl"] ?? "").trim()
        if (!event || !targetUrl) return wpError("invalid_webhook", "event and targetUrl are required.", 400)
        const saved = yield* upsertWebhook({
          id: typeof body["id"] === "string" ? body["id"] : undefined,
          name: typeof body["name"] === "string" ? body["name"] : undefined,
          event,
          targetUrl,
          secret: typeof body["secret"] === "string" ? body["secret"] : undefined,
          enabled: body["enabled"] !== false
        })
        return wpJson({ ok: true, webhook: saved }, { status: 201 })
      }
    }

    const whMatch = /^\/webhooks\/([^/]+)$/.exec(subpath)
    if (whMatch && method === "DELETE") {
      const ok = yield* deleteWebhook(decodeURIComponent(whMatch[1]!))
      return ok ? wpJson({ ok: true }) : wpError("not_found", "Webhook not found.", 404)
    }

    // ---- Redirects (`/redirects`, `/redirects/:id`) ----
    if (subpath === "/redirects") {
      if (method === "GET") return wpJson({ redirects: yield* listRedirects() })
      if (method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const sourcePath = String(body["sourcePath"] ?? body["from"] ?? "").trim()
        const targetUrl = String(body["targetUrl"] ?? body["to"] ?? "").trim()
        if (!sourcePath || !targetUrl) {
          return wpError("invalid_redirect", "sourcePath and targetUrl are required.", 400)
        }
        const saved = yield* upsertRedirect({
          id: typeof body["id"] === "string" ? body["id"] : undefined,
          sourcePath,
          targetUrl,
          statusCode: typeof body["statusCode"] === "number" ? body["statusCode"] : 301,
          enabled: body["enabled"] !== false,
          note: typeof body["note"] === "string" ? body["note"] : ""
        })
        return wpJson({ ok: true, redirect: saved }, { status: 201 })
      }
    }

    const redirMatch = /^\/redirects\/([^/]+)$/.exec(subpath)
    if (redirMatch && method === "DELETE") {
      const ok = yield* deleteRedirect(decodeURIComponent(redirMatch[1]!))
      return ok ? wpJson({ ok: true }) : wpError("not_found", "Redirect not found.", 404)
    }

    return wpError("rest_no_route", `No route matched ${method} ${subpath}.`, 404)
  })

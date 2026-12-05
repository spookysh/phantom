/**
 * Unified HTTP Router & `createFumiHandler(options)` entrypoint.
 *
 * Handles:
 * - Lazy idempotent migrations + optional initial site/admin bootstrap on first request
 * - `/wp-json/` discovery index, `/wp-json/batch/v1` (`207 Multi-Status`), `?rest_route=*`, `_method`, `OPTIONS`
 * - `/wp-json/wp/v2/*` WordPress 7.1.5 REST API
 * - `/wp-json/fumi/v1/*` and `/wp-json/wp-cf/v1/*` compat alias
 * - `/wp-admin`, `/wp-admin/*`, `/wp-login.php`
 * - Public FSE SSR frontend, RSS, Sitemap, Robots, oEmbed, Redirects
 */
import { Effect } from "effect"
import { tryLoadFumiWasm } from "../blocks/wasm-loader.ts"
import { runFumiMigrations } from "../db/migrations.ts"
import { FumiHookRegistry } from "../extensions/hooks.ts"
import {
  FUMI_ENGINE_VERSION,
  type FumiHandlerOptions,
  type FumiPorts
} from "../ports.ts"
import {
  bootstrapFumiSite,
  getOption,
  resolveRequestAuth,
  type StoreError
} from "../store/data.ts"
import { handleAdminRequest } from "./admin.ts"
import { handleFrontendRequest } from "./frontend.ts"
import { handleFumiV1Route } from "./rest-fumi.ts"
import { handleWpV2Route, readJson, wpError, wpJson } from "./rest-wp.ts"

const extractRestRoute = (url: URL): string | null => {
  const path = url.pathname
  if (path === "/wp-json" || path === "/wp-json/") return "/"
  if (path.startsWith("/wp-json/")) {
    const rest = path.slice("/wp-json".length)
    if (rest.startsWith("/oembed/")) return null
    return rest
  }
  const param = url.searchParams.get("rest_route")
  if (param !== null) {
    const normalized = param.startsWith("/") ? param : `/${param}`
    if (normalized.startsWith("/oembed/")) return null
    return normalized
  }
  return null
}

const getEffectiveMethod = (request: Request, url: URL): string => {
  const override = url.searchParams.get("_method") ?? request.headers.get("x-http-method-override")
  if (override && request.method.toUpperCase() === "POST") {
    const up = override.trim().toUpperCase()
    if (up === "PUT" || up === "PATCH" || up === "DELETE") return up
  }
  return request.method.toUpperCase()
}

const buildDiscoveryIndex = (siteName: string, siteDesc: string, siteUrl: string) => ({
  name: siteName,
  description: siteDesc,
  url: siteUrl,
  home: siteUrl,
  gmt_offset: 0,
  timezone_string: "UTC",
  namespaces: ["wp/v2", "fumi/v1", "wp-cf/v1", "oembed/1.0"],
  authentication: {
    "application-passwords": { endpoints: { authorization: `${siteUrl}/wp-admin/authorize-application.php` } }
  },
  routes: {
    "/": { namespace: "", methods: ["GET"] },
    "/batch/v1": { namespace: "", methods: ["POST"] },
    "/wp/v2/posts": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/pages": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/categories": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/tags": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/media": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/comments": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/users": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/types": { namespace: "wp/v2", methods: ["GET"] },
    "/wp/v2/taxonomies": { namespace: "wp/v2", methods: ["GET"] },
    "/wp/v2/statuses": { namespace: "wp/v2", methods: ["GET"] },
    "/wp/v2/settings": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/themes": { namespace: "wp/v2", methods: ["GET"] },
    "/wp/v2/templates": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/template-parts": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/block-patterns/patterns": { namespace: "wp/v2", methods: ["GET"] },
    "/wp/v2/global-styles": { namespace: "wp/v2", methods: ["GET", "POST"] },
    "/wp/v2/search": { namespace: "wp/v2", methods: ["GET"] },
    "/fumi/v1/auth/login": { namespace: "fumi/v1", methods: ["POST"] },
    "/fumi/v1/auth/logout": { namespace: "fumi/v1", methods: ["POST"] },
    "/fumi/v1/auth/session": { namespace: "fumi/v1", methods: ["GET"] },
    "/fumi/v1/auth/nonce": { namespace: "fumi/v1", methods: ["GET"] },
    "/fumi/v1/post-types": { namespace: "fumi/v1", methods: ["GET", "POST"] },
    "/fumi/v1/taxonomies": { namespace: "fumi/v1", methods: ["GET", "POST"] },
    "/fumi/v1/acf/groups": { namespace: "fumi/v1", methods: ["GET", "POST"] },
    "/fumi/v1/plugins": { namespace: "fumi/v1", methods: ["GET", "POST"] },
    "/fumi/v1/tools/search-replace": { namespace: "fumi/v1", methods: ["POST"] },
    "/fumi/v1/tools/wxr-import": { namespace: "fumi/v1", methods: ["POST"] },
    "/fumi/v1/tools/wxr-export": { namespace: "fumi/v1", methods: ["GET"] },
    "/fumi/v1/webhooks": { namespace: "fumi/v1", methods: ["GET", "POST"] },
    "/fumi/v1/redirects": { namespace: "fumi/v1", methods: ["GET", "POST"] }
  },
  fumi_version: FUMI_ENGINE_VERSION
})

export interface FumiHandlerExtra {
  readonly hookRegistry?: FumiHookRegistry
}

export const createFumiHandler = (
  options: FumiHandlerOptions & FumiHandlerExtra
): ((req: Request) => Promise<Response>) => {
  const defaultSiteUrl = options.siteUrl.replace(/\/+$/, "")
  const authSecret = options.authSecret || `fumi-default-secret-${options.siteId ?? "site"}`
  const hookRegistry = options.hookRegistry ?? new FumiHookRegistry()

  let initializedPromise: Promise<void> | null = null

  const ensureInitialized = (): Promise<void> => {
    if (!initializedPromise) {
      initializedPromise = (async () => {
        await tryLoadFumiWasm()
        const initEff = Effect.gen(function* () {
          yield* runFumiMigrations
          if (options.adminEmail || options.title) {
            yield* bootstrapFumiSite({
              siteId: options.siteId,
              title: options.title ?? "Fumi Site",
              siteUrl: defaultSiteUrl,
              adminEmail: options.adminEmail ?? "admin@example.com",
              adminName: options.adminName ?? "admin",
              adminPassword: options.adminPassword
            })
          }
        })
        await Effect.runPromise(initEff.pipe(Effect.provide(options.layer)))
      })()
    }
    return initializedPromise
  }

  const dispatchRestRoute = (
    restRoute: string,
    request: Request,
    url: URL
  ): Effect.Effect<Response, StoreError, FumiPorts> =>
    Effect.gen(function* () {
      const method = getEffectiveMethod(request, url)
      const normalized = restRoute.length > 1 ? restRoute.replace(/\/+$/, "") : "/"

      if (method === "OPTIONS") {
        const allow = "GET, POST, PUT, PATCH, DELETE, OPTIONS"
        return wpJson(
          {
            namespace: normalized.startsWith("/fumi/v1")
              ? "fumi/v1"
              : normalized.startsWith("/wp-cf/v1")
                ? "wp-cf/v1"
                : "wp/v2",
            methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
            endpoints: [{ methods: ["GET", "POST", "PUT", "PATCH", "DELETE"], args: {} }]
          },
          { headers: { allow } }
        )
      }

      if (normalized === "/" && method === "GET") {
        const siteName = yield* getOption("blogname", options.title ?? "Fumi Site")
        const siteDesc = yield* getOption("blogdescription", "")
        const siteUrl = (yield* getOption("siteurl", defaultSiteUrl)).replace(/\/+$/, "")
        return wpJson(buildDiscoveryIndex(siteName, siteDesc, siteUrl))
      }

      // Batch v1 (`207 Multi-Status`)
      if (normalized === "/batch/v1" && method === "POST") {
        const body = yield* Effect.promise(() => readJson(request))
        const requests = Array.isArray(body["requests"]) ? body["requests"] : []
        if (requests.length > 25) {
          return wpError("rest_batch_limit_exceeded", "Maximum 25 requests per batch.", 400)
        }
        const responses: Array<{ status: number; headers: Record<string, string>; body: unknown }> = []
        for (const item of requests) {
          if (!item || typeof item !== "object") continue
          const rec = item as Record<string, unknown>
          const subMethod = typeof rec["method"] === "string" ? rec["method"].toUpperCase() : "GET"
          const rawPath = typeof rec["path"] === "string" ? rec["path"] : "/"
          const subRest = rawPath.startsWith("/wp-json") ? rawPath.slice("/wp-json".length) : rawPath
          const subUrl = new URL(
            `/wp-json${subRest.startsWith("/") ? subRest : `/${subRest}`}`,
            url.origin
          )
          const subHeaders = new Headers()
          for (const h of ["cookie", "authorization", "x-wp-nonce", "user-agent"]) {
            const v = request.headers.get(h)
            if (v) subHeaders.set(h, v)
          }
          if (rec["headers"] && typeof rec["headers"] === "object") {
            for (const [k, v] of Object.entries(rec["headers"] as Record<string, unknown>)) {
              if (typeof v === "string") subHeaders.set(k, v)
            }
          }
          let subBody: string | undefined
          if (rec["body"] !== undefined && subMethod !== "GET" && subMethod !== "HEAD") {
            subBody = typeof rec["body"] === "string" ? rec["body"] : JSON.stringify(rec["body"])
            if (!subHeaders.has("content-type")) subHeaders.set("content-type", "application/json")
          }
          const subReq = new Request(subUrl.toString(), {
            method: subMethod,
            headers: subHeaders,
            ...(subBody !== undefined ? { body: subBody } : {})
          })
          const subRes = yield* dispatchRestRoute(subRest || "/", subReq, subUrl)
          const resHeaders: Record<string, string> = {}
          subRes.headers.forEach((v, k) => {
            resHeaders[k] = v
          })
          const text = yield* Effect.promise(() => subRes.text())
          let parsed: unknown = text
          try {
            parsed = JSON.parse(text)
          } catch {
            // Keep raw string
          }
          responses.push({ status: subRes.status, headers: resHeaders, body: parsed })
        }
        return wpJson({ responses }, { status: 207 })
      }

      const siteUrl = (yield* getOption("siteurl", defaultSiteUrl)).replace(/\/+$/, "")
      const auth = yield* resolveRequestAuth(request, siteUrl, authSecret)

      // /wp-json/fumi/v1/* AND /wp-json/wp-cf/v1/* compat alias
      if (normalized === "/fumi/v1" || normalized.startsWith("/fumi/v1/")) {
        const subpath = normalized.slice("/fumi/v1".length) || "/"
        return yield* handleFumiV1Route(method, subpath, request, url, auth, {
          defaultSiteUrl,
          authSecret,
          hookRegistry
        })
      }
      if (normalized === "/wp-cf/v1" || normalized.startsWith("/wp-cf/v1/")) {
        const subpath = normalized.slice("/wp-cf/v1".length) || "/"
        return yield* handleFumiV1Route(method, subpath, request, url, auth, {
          defaultSiteUrl,
          authSecret,
          hookRegistry
        })
      }

      // /wp-json/wp/v2/*
      if (normalized.startsWith("/wp/v2/")) {
        const parts = normalized.slice("/wp/v2/".length).split("/").filter(Boolean)
        return yield* handleWpV2Route(method, parts, request, url, auth, defaultSiteUrl)
      }

      return wpError("rest_no_route", `No route was found matching ${method} ${normalized}.`, 404)
    })

  return async (request: Request): Promise<Response> => {
    await ensureInitialized()
    const url = new URL(request.url)

    const program: Effect.Effect<Response, StoreError, FumiPorts> = Effect.gen(function* () {
      // 1. REST API (/wp-json/* or ?rest_route=*)
      const restRoute = extractRestRoute(url)
      if (restRoute !== null) {
        return yield* dispatchRestRoute(restRoute, request, url)
      }

      // 2. Admin SPA / Login (/wp-admin, /wp-admin/*, /wp-login.php)
      if (
        url.pathname === "/wp-admin" ||
        url.pathname.startsWith("/wp-admin/") ||
        url.pathname === "/wp-login.php"
      ) {
        const siteTitle = yield* getOption("blogname", options.title ?? "Fumi Site")
        const siteUrl = yield* getOption("siteurl", defaultSiteUrl)
        return yield* Effect.promise(() =>
          handleAdminRequest(url, {
            siteTitle,
            siteUrl,
            adminDistDir: options.adminDistDir,
            adminAssets: options.adminAssets
          })
        )
      }

      // 3. Public FSE SSR frontend, RSS, Sitemap, Robots, oEmbed, Redirects
      return yield* handleFrontendRequest(request, url, { defaultSiteUrl, hookRegistry })
    })

    try {
      return await Effect.runPromise(program.pipe(Effect.provide(options.layer)))
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      return wpError("fumi_internal_error", msg, 500)
    }
  }
}

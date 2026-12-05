/**
 * Fumi core data store backed strictly by `effect/sql` (`SqlClient.SqlClient`)
 * and `@spookysh/core/ports` (`TextColumnCodec`, `RevisionStore`, `BlobStore`,
 * `KvStore`, `SearchPort`, `CommentPort`, `SubscriberPort`, `RouteLifecycleHook`).
 */
import { Effect } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import type {
  FumiAcfFieldGroup,
  FumiCustomTaxonomySpec,
  FumiPostTypeSpec,
  MediaAsset,
  Taxonomy,
  TaxonomyTerm,
  ThemeDescriptor
} from "@spookysh/core/cms"
import {
  BlobStore,
  CommentPort,
  KvStore,
  PortError,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  SubscriberPort,
  TextColumnCodec
} from "@spookysh/core/ports"
import { markdownToGutenbergBlocks, stripHtmlTags } from "../blocks/parser.ts"
import { phpSearchReplaceUrls } from "../portable/php-serialize.ts"
import { exportWxr, parseWxr, type WxrDocument } from "../portable/wxr.ts"
import {
  FUMI_ENGINE_VERSION,
  hashPassword,
  hmacSha256Hex,
  isRecord,
  isoToWpDate,
  nowIso,
  randomHex,
  safeJsonParse,
  sha256Hex,
  slugify,
  timingSafeEqual,
  toWpDate,
  verifyPassword,
  wpDateToIso
} from "../ports.ts"
import { getStarterTheme, STARTER_THEMES } from "../theme/starters.ts"
import type { FseThemeBundle } from "../theme/types.ts"

export type StoreError = SqlError.SqlError | PortError

// ---- Status mapping between WordPress and Canonical ContentStatus ----

export const wpStatusToCanonical = (
  status: string
): "draft" | "published" | "scheduled" | "private" | "trashed" => {
  switch (status) {
    case "publish":
    case "published":
      return "published"
    case "future":
    case "scheduled":
      return "scheduled"
    case "private":
      return "private"
    case "trash":
    case "trashed":
      return "trashed"
    default:
      return "draft"
  }
}

export const canonicalStatusToWp = (status?: string): string => {
  switch (status) {
    case "published":
    case "publish":
      return "publish"
    case "scheduled":
    case "future":
      return "future"
    case "private":
      return "private"
    case "trashed":
    case "trash":
      return "trash"
    case "pending":
      return "pending"
    case "auto-draft":
      return "auto-draft"
    default:
      return "draft"
  }
}

// ---- Row Interfaces ----

export interface WpPostRow {
  readonly ID: number
  readonly post_author: number
  readonly post_date: string
  readonly post_date_gmt: string
  readonly post_content: Uint8Array | string | null
  readonly post_title: string
  readonly post_excerpt: string
  readonly post_status: string
  readonly comment_status: string
  readonly ping_status: string
  readonly post_password: string
  readonly post_name: string
  readonly post_modified: string
  readonly post_modified_gmt: string
  readonly post_parent: number
  readonly guid: string
  readonly menu_order: number
  readonly post_type: string
  readonly post_mime_type: string
  readonly comment_count: number
}

export interface DecodedWpPost extends Omit<WpPostRow, "post_content"> {
  readonly post_content: string
}

export interface WpUserRow {
  readonly ID: number
  readonly user_login: string
  readonly user_pass: string
  readonly user_nicename: string
  readonly user_email: string
  readonly user_url: string
  readonly user_registered: string
  readonly user_status: number
  readonly display_name: string
}

export interface FumiUserRecord {
  readonly id: string
  readonly numericId: number
  readonly login: string
  readonly email: string
  readonly displayName: string
  readonly nicename: string
  readonly url: string
  readonly roles: ReadonlyArray<string>
  readonly description: string
  readonly isSubscriber: boolean
  readonly registeredAt: string
}

export interface FumiAuthContext {
  readonly authenticated: boolean
  readonly user: FumiUserRecord | null
  readonly sessionToken: string
  readonly method: "none" | "cookie" | "basic" | "bearer"
  readonly nonceValid: boolean
}

export interface FumiWebhookRecord {
  readonly id: string
  readonly name: string
  readonly event: string
  readonly targetUrl: string
  readonly secret: string
  readonly enabled: boolean
  readonly createdAt: string
  readonly updatedAt: string
}

export interface FumiRedirectRecord {
  readonly id: string
  readonly sourcePath: string
  readonly targetUrl: string
  readonly statusCode: number
  readonly enabled: boolean
  readonly note: string
  readonly createdAt: string
  readonly updatedAt: string
}

// ---- Options ----

export const getOption = (
  name: string,
  fallback = ""
): Effect.Effect<string, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ option_value: string }>`
      SELECT option_value FROM wp_options WHERE option_name = ${name} LIMIT 1
    `
    return rows[0]?.option_value ?? fallback
  })

export const setOption = (
  name: string,
  value: string,
  autoload = "yes"
): Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql`
      INSERT INTO wp_options (option_name, option_value, autoload)
      VALUES (${name}, ${value}, ${autoload})
      ON CONFLICT(option_name) DO UPDATE SET
        option_value = excluded.option_value,
        autoload = excluded.autoload
    `
  })

export const getAllOptions = (): Effect.Effect<
  Record<string, string>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ option_name: string; option_value: string }>`
      SELECT option_name, option_value FROM wp_options
    `
    const map: Record<string, string> = {}
    for (const r of rows) {
      map[r.option_name] = r.option_value
    }
    return map
  })

// ---- Route Lifecycle Notification ----

export const notifyRouteLifecycle = (): Effect.Effect<
  void,
  SqlError.SqlError,
  SqlClient.SqlClient | RouteLifecycleHook
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const hook = yield* RouteLifecycleHook
    const postRows = yield* sql<{ post_type: string; post_name: string }>`
      SELECT post_type, post_name FROM wp_posts
      WHERE post_status = 'publish'
        AND post_type NOT IN ('attachment', 'revision', 'wp_template', 'wp_template_part', 'wp_global_styles')
      ORDER BY ID ASC
    `
    const redirectRows = yield* sql<{ source_path: string; target_url: string; status_code: number }>`
      SELECT source_path, target_url, status_code FROM fumi_redirects WHERE enabled = 1
    `
    const publishedPaths: string[] = ["/"]
    for (const row of postRows) {
      if (!row.post_name) continue
      if (row.post_type === "post" || row.post_type === "page") {
        publishedPaths.push(`/${row.post_name}/`)
      } else {
        publishedPaths.push(`/${row.post_type}/${row.post_name}/`)
      }
    }
    const redirects = redirectRows.map((r) => ({
      from: r.source_path,
      to: r.target_url,
      permanent: Number(r.status_code) === 301 || Number(r.status_code) === 308
    }))
    yield* hook.onPublicRoutesChanged({ publishedPaths, redirects })
  })

// ---- Starter Themes & Themes Store ----

export const ensureStarterThemes = (): Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    for (const theme of STARTER_THEMES) {
      const existing = yield* sql<{ slug: string }>`
        SELECT slug FROM fumi_themes WHERE slug = ${theme.slug} LIMIT 1
      `
      if (existing.length === 0) {
        yield* sql`
          INSERT INTO fumi_themes (
            slug, name, version, description, author, kind, screenshot_url, bundle_json, updated_at
          ) VALUES (
            ${theme.slug}, ${theme.name}, ${theme.version}, ${theme.description},
            ${theme.author}, ${theme.kind}, ${theme.screenshotUrl}, ${JSON.stringify(theme)}, ${now}
          )
        `
      }
    }
  })

export const listThemeBundles = (): Effect.Effect<
  ReadonlyArray<{ readonly bundle: FseThemeBundle; readonly active: boolean }>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    yield* ensureStarterThemes()
    const sql = yield* SqlClient.SqlClient
    const activeSlug = yield* getOption("stylesheet", "twentytwentyfive")
    const rows = yield* sql<{ slug: string; bundle_json: string }>`
      SELECT slug, bundle_json FROM fumi_themes ORDER BY slug ASC
    `
    return rows.map((row) => {
      const fallback = getStarterTheme(row.slug) ?? STARTER_THEMES[0]!
      const bundle = safeJsonParse<FseThemeBundle>(row.bundle_json, fallback)
      return { bundle, active: bundle.slug === activeSlug }
    })
  })

export const listThemeDescriptors = (): Effect.Effect<
  ReadonlyArray<ThemeDescriptor>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const list = yield* listThemeBundles()
    return list.map(({ bundle, active }) => ({
      name: bundle.slug,
      label: bundle.name,
      version: bundle.version,
      engine: "fumi" as const,
      kind: bundle.kind,
      active,
      screenshotUrl: bundle.screenshotUrl,
      templates: Object.keys(bundle.templates),
      validationWarnings: []
    }))
  })

export const getActiveThemeBundle = (): Effect.Effect<
  FseThemeBundle,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    yield* ensureStarterThemes()
    const sql = yield* SqlClient.SqlClient
    const activeSlug = yield* getOption("stylesheet", "twentytwentyfive")
    const rows = yield* sql<{ bundle_json: string }>`
      SELECT bundle_json FROM fumi_themes WHERE slug = ${activeSlug} LIMIT 1
    `
    if (rows[0]) {
      return safeJsonParse<FseThemeBundle>(rows[0].bundle_json, STARTER_THEMES[0]!)
    }
    return getStarterTheme(activeSlug) ?? STARTER_THEMES[0]!
  })

export const installThemeBundle = (
  bundle: FseThemeBundle
): Effect.Effect<ThemeDescriptor, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`
      INSERT INTO fumi_themes (
        slug, name, version, description, author, kind, screenshot_url, bundle_json, updated_at
      ) VALUES (
        ${bundle.slug}, ${bundle.name}, ${bundle.version}, ${bundle.description},
        ${bundle.author}, ${bundle.kind}, ${bundle.screenshotUrl}, ${JSON.stringify(bundle)}, ${now}
      )
      ON CONFLICT(slug) DO UPDATE SET
        name = excluded.name,
        version = excluded.version,
        description = excluded.description,
        author = excluded.author,
        kind = excluded.kind,
        screenshot_url = excluded.screenshot_url,
        bundle_json = excluded.bundle_json,
        updated_at = excluded.updated_at
    `
    const activeSlug = yield* getOption("stylesheet", "twentytwentyfive")
    return {
      name: bundle.slug,
      label: bundle.name,
      version: bundle.version,
      engine: "fumi",
      kind: bundle.kind,
      active: bundle.slug === activeSlug,
      screenshotUrl: bundle.screenshotUrl,
      templates: Object.keys(bundle.templates),
      validationWarnings: []
    }
  })

export const activateThemeBySlug = (
  slug: string
): Effect.Effect<ThemeDescriptor | null, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    yield* ensureStarterThemes()
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ slug: string; bundle_json: string }>`
      SELECT slug, bundle_json FROM fumi_themes WHERE slug = ${slug} LIMIT 1
    `
    if (!rows[0]) return null
    yield* setOption("stylesheet", slug)
    yield* setOption("template", slug)
    const bundle = safeJsonParse<FseThemeBundle>(rows[0].bundle_json, STARTER_THEMES[0]!)
    return {
      name: bundle.slug,
      label: bundle.name,
      version: bundle.version,
      engine: "fumi",
      kind: bundle.kind,
      active: true,
      screenshotUrl: bundle.screenshotUrl,
      templates: Object.keys(bundle.templates),
      validationWarnings: []
    }
  })

// ---- Users & Auth ----

export const getUserMetaMap = (
  userId: number
): Effect.Effect<Record<string, string>, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ meta_key: string | null; meta_value: string | null }>`
      SELECT meta_key, meta_value FROM wp_usermeta WHERE user_id = ${userId}
    `
    const out: Record<string, string> = {}
    for (const r of rows) {
      if (r.meta_key) out[r.meta_key] = r.meta_value ?? ""
    }
    return out
  })

export const setUserMeta = (
  userId: number,
  key: string,
  value: string
): Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<{ umeta_id: number }>`
      SELECT umeta_id FROM wp_usermeta WHERE user_id = ${userId} AND meta_key = ${key} LIMIT 1
    `
    if (existing[0]) {
      yield* sql`UPDATE wp_usermeta SET meta_value = ${value} WHERE umeta_id = ${existing[0].umeta_id}`
    } else {
      yield* sql`INSERT INTO wp_usermeta (user_id, meta_key, meta_value) VALUES (${userId}, ${key}, ${value})`
    }
  })

const parseUserRoles = (raw: string | undefined): ReadonlyArray<string> => {
  if (!raw) return ["subscriber"]
  const parsed = safeJsonParse<unknown>(raw, null)
  if (Array.isArray(parsed)) {
    const list = parsed.filter((x): x is string => typeof x === "string")
    return list.length > 0 ? list : ["subscriber"]
  }
  if (isRecord(parsed)) {
    const list = Object.entries(parsed)
      .filter(([, v]) => Boolean(v))
      .map(([k]) => k)
    return list.length > 0 ? list : ["subscriber"]
  }
  return ["subscriber"]
}

const staffRowToUser = (row: WpUserRow, meta: Record<string, string>): FumiUserRecord => ({
  id: String(row.ID),
  numericId: Number(row.ID),
  login: row.user_login,
  email: row.user_email,
  displayName: row.display_name || row.user_login,
  nicename: row.user_nicename || slugify(row.user_login),
  url: row.user_url,
  roles: parseUserRoles(meta["wp_capabilities"] ?? meta["fumi_roles"]),
  description: meta["description"] ?? "",
  isSubscriber: false,
  registeredAt: wpDateToIso(row.user_registered)
})

export const getStaffUserById = (
  id: number
): Effect.Effect<FumiUserRecord | null, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<WpUserRow>`SELECT * FROM wp_users WHERE ID = ${id} LIMIT 1`
    if (!rows[0]) return null
    const meta = yield* getUserMetaMap(Number(rows[0].ID))
    return staffRowToUser(rows[0], meta)
  })

export const findUserWithPassword = (
  identifier: string
): Effect.Effect<
  { readonly user: FumiUserRecord; readonly passwordHash: string } | null,
  StoreError,
  SqlClient.SqlClient | SubscriberPort
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const trimmed = identifier.trim()
    const rows = yield* sql<WpUserRow>`
      SELECT * FROM wp_users
      WHERE lower(user_login) = lower(${trimmed}) OR lower(user_email) = lower(${trimmed})
      LIMIT 1
    `
    if (rows[0]) {
      const meta = yield* getUserMetaMap(Number(rows[0].ID))
      return { user: staffRowToUser(rows[0], meta), passwordHash: rows[0].user_pass }
    }
    const subscribers = yield* SubscriberPort
    const sub = yield* subscribers.findByEmailOrLogin(trimmed)
    if (!sub) return null
    return {
      user: {
        id: sub.id,
        numericId: 0,
        login: sub.login,
        email: sub.email,
        displayName: sub.displayName,
        nicename: slugify(sub.login),
        url: "",
        roles: sub.roles.length > 0 ? sub.roles : ["subscriber"],
        description: sub.meta["description"] ?? "",
        isSubscriber: true,
        registeredAt: sub.createdAt
      },
      passwordHash: sub.passwordHash
    }
  })

export const listAllUsers = (opts?: {
  readonly role?: string
  readonly limit?: number
}): Effect.Effect<ReadonlyArray<FumiUserRecord>, StoreError, SqlClient.SqlClient | SubscriberPort> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const subscribers = yield* SubscriberPort
    const staffRows = yield* sql<WpUserRow>`SELECT * FROM wp_users ORDER BY ID ASC`
    const result: FumiUserRecord[] = []
    for (const row of staffRows) {
      const meta = yield* getUserMetaMap(Number(row.ID))
      const u = staffRowToUser(row, meta)
      if (!opts?.role || u.roles.includes(opts.role)) {
        result.push(u)
      }
    }
    const subPage = yield* subscribers.list({
      ...(opts?.role ? { role: opts.role } : {}),
      limit: opts?.limit ?? 100
    })
    for (const s of subPage.items) {
      result.push({
        id: s.id,
        numericId: 0,
        login: s.login,
        email: s.email,
        displayName: s.displayName,
        nicename: slugify(s.login),
        url: "",
        roles: s.roles.length > 0 ? s.roles : ["subscriber"],
        description: s.meta["description"] ?? "",
        isSubscriber: true,
        registeredAt: s.createdAt
      })
    }
    return result
  })

export const createUserRecord = (input: {
  readonly login: string
  readonly email: string
  readonly password: string
  readonly displayName?: string
  readonly roles?: ReadonlyArray<string>
  readonly url?: string
  readonly description?: string
}): Effect.Effect<FumiUserRecord, StoreError, SqlClient.SqlClient | SubscriberPort> =>
  Effect.gen(function* () {
    const roles = input.roles && input.roles.length > 0 ? input.roles : ["subscriber"]
    const isSubscriberOnly = roles.every((r) => r === "subscriber")
    const passHash = yield* Effect.promise(() => hashPassword(input.password))

    if (isSubscriberOnly) {
      const subscribers = yield* SubscriberPort
      const created = yield* subscribers.create({
        login: input.login,
        email: input.email,
        displayName: input.displayName || input.login,
        passwordHash: passHash,
        roles,
        meta: input.description ? { description: input.description } : {}
      })
      return {
        id: created.id,
        numericId: 0,
        login: created.login,
        email: created.email,
        displayName: created.displayName,
        nicename: slugify(created.login),
        url: "",
        roles: created.roles,
        description: created.meta["description"] ?? "",
        isSubscriber: true,
        registeredAt: created.createdAt
      }
    }

    const sql = yield* SqlClient.SqlClient
    const nowWp = toWpDate()
    const nicename = slugify(input.login, "user")
    const displayName = input.displayName || input.login
    const inserted = yield* sql<{ ID: number }>`
      INSERT INTO wp_users (
        user_login, user_pass, user_nicename, user_email, user_url, user_registered, display_name
      ) VALUES (
        ${input.login}, ${passHash}, ${nicename}, ${input.email}, ${input.url ?? ""}, ${nowWp}, ${displayName}
      )
      RETURNING ID
    `
    const userId = Number(inserted[0]!.ID)
    yield* setUserMeta(userId, "wp_capabilities", JSON.stringify(roles))
    if (input.description) {
      yield* setUserMeta(userId, "description", input.description)
    }
    return (yield* getStaffUserById(userId))!
  })

// ---- Sessions, Cookies & Nonces ----

export const getLoggedInCookieName = (siteUrl: string): string => {
  const normalized = siteUrl.replace(/\/+$/, "")
  let hash = 0
  for (let i = 0; i < normalized.length; i++) {
    hash = ((hash << 5) - hash + normalized.charCodeAt(i)) | 0
  }
  return `wordpress_logged_in_${Math.abs(hash).toString(16)}`
}

export const createRestNonce = async (
  userId: string,
  sessionToken: string,
  authSecret: string
): Promise<string> => {
  const tick = Math.floor(Date.now() / (12 * 3600 * 1000))
  const sig = await hmacSha256Hex(authSecret, `${tick}|wp_rest|${userId}|${sessionToken}`)
  return sig.slice(0, 10)
}

export const verifyRestNonce = async (
  nonce: string,
  userId: string,
  sessionToken: string,
  authSecret: string
): Promise<boolean> => {
  if (!nonce) return false
  const tick = Math.floor(Date.now() / (12 * 3600 * 1000))
  for (const t of [tick, tick - 1]) {
    const expected = (await hmacSha256Hex(authSecret, `${t}|wp_rest|${userId}|${sessionToken}`)).slice(0, 10)
    if (timingSafeEqual(nonce.trim(), expected)) return true
  }
  return false
}

export const createSessionForUser = (
  user: FumiUserRecord,
  opts: {
    readonly siteUrl: string
    readonly authSecret: string
    readonly remember?: boolean
    readonly ip?: string
    readonly userAgent?: string
    readonly secure?: boolean
  }
): Effect.Effect<
  { readonly token: string; readonly cookieHeader: string; readonly restNonce: string; readonly expiresAt: number },
  StoreError,
  SqlClient.SqlClient | KvStore
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const kv = yield* KvStore
    const token = randomHex(24)
    const tokenHash = yield* Effect.promise(() => sha256Hex(token))
    const ttlSeconds = opts.remember ? 14 * 86400 : 2 * 86400
    const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds
    const now = nowIso()

    yield* sql`
      INSERT INTO fumi_sessions (token_hash, user_id, user_login, expires_at, ip, user_agent, created_at)
      VALUES (${tokenHash}, ${user.numericId}, ${user.login}, ${expiresAt}, ${opts.ip ?? ""}, ${opts.userAgent ?? ""}, ${now})
    `

    yield* kv.set(
      `session:${tokenHash}`,
      JSON.stringify({ userId: user.id, numericId: user.numericId, login: user.login, expiresAt }),
      ttlSeconds
    )

    const hmac = yield* Effect.promise(() =>
      hmacSha256Hex(opts.authSecret, `${user.login}|${expiresAt}|${token}`)
    )
    const cookieName = getLoggedInCookieName(opts.siteUrl)
    const cookieVal = encodeURIComponent(`${user.login}|${expiresAt}|${token}|${hmac}`)
    const secureFlag = opts.secure ? "; Secure" : ""
    const cookieHeader = `${cookieName}=${cookieVal}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${ttlSeconds}${secureFlag}`
    const restNonce = yield* Effect.promise(() => createRestNonce(user.id, token, opts.authSecret))

    return { token, cookieHeader, restNonce, expiresAt }
  })

export const destroySession = (
  token: string,
  siteUrl: string
): Effect.Effect<string, StoreError, SqlClient.SqlClient | KvStore> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const kv = yield* KvStore
    if (token) {
      const tokenHash = yield* Effect.promise(() => sha256Hex(token))
      yield* sql`DELETE FROM fumi_sessions WHERE token_hash = ${tokenHash}`
      yield* kv.delete(`session:${tokenHash}`)
    }
    const cookieName = getLoggedInCookieName(siteUrl)
    return `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  })

const parseCookieHeader = (header: string | null): Map<string, string> => {
  const map = new Map<string, string>()
  if (!header) return map
  for (const part of header.split(";")) {
    const eq = part.indexOf("=")
    if (eq === -1) continue
    const k = part.slice(0, eq).trim()
    const v = part.slice(eq + 1).trim()
    if (k) map.set(k, v)
  }
  return map
}

export const resolveRequestAuth = (
  request: Request,
  siteUrl: string,
  authSecret: string
): Effect.Effect<FumiAuthContext, StoreError, SqlClient.SqlClient | KvStore | SubscriberPort> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const kv = yield* KvStore

    const authHeader = request.headers.get("authorization") ?? ""

    // 1. Basic Auth (Application Passwords or user password)
    if (authHeader.toLowerCase().startsWith("basic ")) {
      const b64 = authHeader.slice(6).trim()
      let decoded = ""
      try {
        decoded = atob(b64)
      } catch {
        decoded = ""
      }
      const colon = decoded.indexOf(":")
      if (colon > 0) {
        const username = decoded.slice(0, colon)
        const password = decoded.slice(colon + 1)
        const found = yield* findUserWithPassword(username)
        if (found) {
          let ok = yield* Effect.promise(() => verifyPassword(password, found.passwordHash))
          if (!ok && found.user.numericId > 0) {
            // Also check application passwords in wp_usermeta
            const meta = yield* getUserMetaMap(found.user.numericId)
            const appPasses = safeJsonParse<ReadonlyArray<{ readonly hash: string }>>(
              meta["fumi_application_passwords"],
              []
            )
            for (const ap of appPasses) {
              if (yield* Effect.promise(() => verifyPassword(password.replace(/\s+/g, ""), ap.hash))) {
                ok = true
                break
              }
            }
          }
          if (ok) {
            return {
              authenticated: true,
              user: found.user,
              sessionToken: "",
              method: "basic",
              nonceValid: true
            }
          }
        }
      }
    }

    // 2. Bearer token (session token)
    if (authHeader.toLowerCase().startsWith("bearer ")) {
      const token = authHeader.slice(7).trim()
      if (token) {
        const tokenHash = yield* Effect.promise(() => sha256Hex(token))
        const cached = yield* kv.get(`session:${tokenHash}`)
        let login: string | null = null
        let expiresAt = 0
        if (cached) {
          const parsed = safeJsonParse<{ login?: string; expiresAt?: number }>(cached, {})
          login = parsed.login ?? null
          expiresAt = parsed.expiresAt ?? 0
        } else {
          const rows = yield* sql<{ user_login: string; expires_at: number }>`
            SELECT user_login, expires_at FROM fumi_sessions WHERE token_hash = ${tokenHash} LIMIT 1
          `
          if (rows[0]) {
            login = rows[0].user_login
            expiresAt = Number(rows[0].expires_at)
          }
        }
        if (login && expiresAt > Math.floor(Date.now() / 1000)) {
          const found = yield* findUserWithPassword(login)
          if (found) {
            return {
              authenticated: true,
              user: found.user,
              sessionToken: token,
              method: "bearer",
              nonceValid: true
            }
          }
        }
      }
    }

    // 3. WordPress Cookie (`wordpress_logged_in_*`)
    const cookies = parseCookieHeader(request.headers.get("cookie"))
    let rawCookieVal: string | undefined = cookies.get(getLoggedInCookieName(siteUrl))
    if (!rawCookieVal) {
      for (const [k, v] of cookies.entries()) {
        if (k.startsWith("wordpress_logged_in_")) {
          rawCookieVal = v
          break
        }
      }
    }
    if (rawCookieVal) {
      let decodedCookie = ""
      try {
        decodedCookie = decodeURIComponent(rawCookieVal)
      } catch {
        decodedCookie = rawCookieVal
      }
      const parts = decodedCookie.split("|")
      if (parts.length === 4) {
        const [login, expStr, token, hmac] = parts as [string, string, string, string]
        const exp = Number.parseInt(expStr, 10)
        if (Number.isFinite(exp) && exp > Math.floor(Date.now() / 1000)) {
          const expectedHmac = yield* Effect.promise(() =>
            hmacSha256Hex(authSecret, `${login}|${exp}|${token}`)
          )
          if (timingSafeEqual(hmac, expectedHmac)) {
            const tokenHash = yield* Effect.promise(() => sha256Hex(token))
            const cached = yield* kv.get(`session:${tokenHash}`)
            let activeSession = Boolean(cached)
            if (!activeSession) {
              const rows = yield* sql<{ token_hash: string }>`
                SELECT token_hash FROM fumi_sessions
                WHERE token_hash = ${tokenHash} AND expires_at > ${Math.floor(Date.now() / 1000)}
                LIMIT 1
              `
              activeSession = rows.length > 0
            }
            if (activeSession) {
              const found = yield* findUserWithPassword(login)
              if (found) {
                const nonceHeader =
                  request.headers.get("x-wp-nonce") ??
                  new URL(request.url).searchParams.get("_wpnonce") ??
                  ""
                const nonceValid = nonceHeader
                  ? yield* Effect.promise(() => verifyRestNonce(nonceHeader, found.user.id, token, authSecret))
                  : false
                return {
                  authenticated: true,
                  user: found.user,
                  sessionToken: token,
                  method: "cookie",
                  nonceValid
                }
              }
            }
          }
        }
      }
    }

    return {
      authenticated: false,
      user: null,
      sessionToken: "",
      method: "none",
      nonceValid: false
    }
  })

// ---- Taxonomies & Terms ----

export const listCustomTaxonomies = (): Effect.Effect<
  ReadonlyArray<FumiCustomTaxonomySpec & { readonly restBase: string }>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      slug: string
      label: string
      rest_base: string
      hierarchical: number
      post_types_json: string
    }>`SELECT * FROM fumi_taxonomies ORDER BY slug ASC`
    return rows.map((r) => ({
      slug: r.slug,
      label: r.label,
      restBase: r.rest_base || r.slug,
      hierarchical: r.hierarchical === 1,
      postTypes: safeJsonParse<ReadonlyArray<string>>(r.post_types_json, ["post"])
    }))
  })

export const upsertCustomTaxonomy = (
  spec: FumiCustomTaxonomySpec & { readonly restBase?: string }
): Effect.Effect<FumiCustomTaxonomySpec & { readonly restBase: string }, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const slug = slugify(spec.slug, "taxonomy").replace(/-/g, "_")
    const restBase = spec.restBase ? slugify(spec.restBase) : slug
    const now = nowIso()
    yield* sql`
      INSERT INTO fumi_taxonomies (slug, label, rest_base, hierarchical, post_types_json, created_at, updated_at)
      VALUES (${slug}, ${spec.label}, ${restBase}, ${spec.hierarchical ? 1 : 0}, ${JSON.stringify(spec.postTypes)}, ${now}, ${now})
      ON CONFLICT(slug) DO UPDATE SET
        label = excluded.label,
        rest_base = excluded.rest_base,
        hierarchical = excluded.hierarchical,
        post_types_json = excluded.post_types_json,
        updated_at = excluded.updated_at
    `
    return {
      slug,
      label: spec.label,
      restBase,
      hierarchical: spec.hierarchical,
      postTypes: spec.postTypes
    }
  })

export const deleteCustomTaxonomy = (
  slug: string
): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<{ slug: string }>`SELECT slug FROM fumi_taxonomies WHERE slug = ${slug} LIMIT 1`
    if (existing.length === 0) return false
    yield* sql`DELETE FROM fumi_taxonomies WHERE slug = ${slug}`
    return true
  })

export const listAllTaxonomies = (): Effect.Effect<
  ReadonlyArray<Taxonomy>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const custom = yield* listCustomTaxonomies()
    const builtins: Taxonomy[] = [
      { slug: "category", label: "Categories", hierarchical: true, objectTypes: ["post"], isBuiltin: true },
      { slug: "post_tag", label: "Tags", hierarchical: false, objectTypes: ["post"], isBuiltin: true }
    ]
    return [
      ...builtins,
      ...custom.map((c) => ({
        slug: c.slug,
        label: c.label,
        hierarchical: c.hierarchical,
        objectTypes: c.postTypes,
        isBuiltin: false
      }))
    ]
  })

export const listTermsForTaxonomy = (
  taxonomy: string
): Effect.Effect<ReadonlyArray<TaxonomyTerm>, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      term_id: number
      term_taxonomy_id: number
      name: string
      slug: string
      description: string
      parent: number
      count: number
    }>`
      SELECT t.term_id, tt.term_taxonomy_id, t.name, t.slug, tt.description, tt.parent, tt.count
      FROM wp_terms t
      JOIN wp_term_taxonomy tt ON tt.term_id = t.term_id
      WHERE tt.taxonomy = ${taxonomy}
      ORDER BY t.name ASC
    `
    return rows.map((r) => ({
      id: String(r.term_id),
      taxonomy,
      slug: r.slug,
      name: r.name,
      description: r.description || null,
      parentId: Number(r.parent) > 0 ? String(r.parent) : null,
      featureImageUrl: null,
      count: Number(r.count)
    }))
  })

export const getTermById = (
  taxonomy: string,
  termId: number
): Effect.Effect<TaxonomyTerm | null, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      term_id: number
      name: string
      slug: string
      description: string
      parent: number
      count: number
    }>`
      SELECT t.term_id, t.name, t.slug, tt.description, tt.parent, tt.count
      FROM wp_terms t
      JOIN wp_term_taxonomy tt ON tt.term_id = t.term_id
      WHERE tt.taxonomy = ${taxonomy} AND t.term_id = ${termId}
      LIMIT 1
    `
    const r = rows[0]
    if (!r) return null
    return {
      id: String(r.term_id),
      taxonomy,
      slug: r.slug,
      name: r.name,
      description: r.description || null,
      parentId: Number(r.parent) > 0 ? String(r.parent) : null,
      featureImageUrl: null,
      count: Number(r.count)
    }
  })

export const upsertTermRecord = (
  taxonomy: string,
  input: {
    readonly id?: string
    readonly name: string
    readonly slug?: string
    readonly description?: string | null
    readonly parentId?: string | null
  }
): Effect.Effect<TaxonomyTerm, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const termSlug = slugify(input.slug || input.name, "term")
    const parentNum = input.parentId ? Number.parseInt(input.parentId, 10) || 0 : 0
    const desc = input.description ?? ""

    if (input.id) {
      const numId = Number.parseInt(input.id, 10)
      if (Number.isFinite(numId) && numId > 0) {
        yield* sql`UPDATE wp_terms SET name = ${input.name}, slug = ${termSlug} WHERE term_id = ${numId}`
        yield* sql`
          UPDATE wp_term_taxonomy SET description = ${desc}, parent = ${parentNum}
          WHERE term_id = ${numId} AND taxonomy = ${taxonomy}
        `
        const updated = yield* getTermById(taxonomy, numId)
        if (updated) return updated
      }
    }

    const existing = yield* sql<{ term_id: number }>`
      SELECT t.term_id
      FROM wp_terms t
      JOIN wp_term_taxonomy tt ON tt.term_id = t.term_id
      WHERE tt.taxonomy = ${taxonomy} AND t.slug = ${termSlug}
      LIMIT 1
    `
    if (existing[0]) {
      const termId = Number(existing[0].term_id)
      yield* sql`UPDATE wp_terms SET name = ${input.name} WHERE term_id = ${termId}`
      yield* sql`
        UPDATE wp_term_taxonomy SET description = ${desc}, parent = ${parentNum}
        WHERE term_id = ${termId} AND taxonomy = ${taxonomy}
      `
      return (yield* getTermById(taxonomy, termId))!
    }

    const inserted = yield* sql<{ term_id: number }>`
      INSERT INTO wp_terms (name, slug) VALUES (${input.name}, ${termSlug}) RETURNING term_id
    `
    const termId = Number(inserted[0]!.term_id)
    yield* sql`
      INSERT INTO wp_term_taxonomy (term_id, taxonomy, description, parent, count)
      VALUES (${termId}, ${taxonomy}, ${desc}, ${parentNum}, 0)
    `
    return (yield* getTermById(taxonomy, termId))!
  })

export const deleteTermRecord = (
  taxonomy: string,
  termId: number
): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const ttRows = yield* sql<{ term_taxonomy_id: number }>`
      SELECT term_taxonomy_id FROM wp_term_taxonomy WHERE term_id = ${termId} AND taxonomy = ${taxonomy}
    `
    if (ttRows.length === 0) return false
    for (const row of ttRows) {
      yield* sql`DELETE FROM wp_term_relationships WHERE term_taxonomy_id = ${row.term_taxonomy_id}`
      yield* sql`DELETE FROM wp_term_taxonomy WHERE term_taxonomy_id = ${row.term_taxonomy_id}`
    }
    yield* sql`DELETE FROM wp_termmeta WHERE term_id = ${termId}`
    yield* sql`DELETE FROM wp_terms WHERE term_id = ${termId}`
    return true
  })

export const setPostTermIds = (
  postId: number,
  taxonomy: string,
  termIds: ReadonlyArray<number>
): Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    // Remove previous relationships for this taxonomy
    yield* sql`
      DELETE FROM wp_term_relationships
      WHERE object_id = ${postId}
        AND term_taxonomy_id IN (
          SELECT term_taxonomy_id FROM wp_term_taxonomy WHERE taxonomy = ${taxonomy}
        )
    `
    for (const tid of termIds) {
      const ttRows = yield* sql<{ term_taxonomy_id: number }>`
        SELECT term_taxonomy_id FROM wp_term_taxonomy WHERE term_id = ${tid} AND taxonomy = ${taxonomy} LIMIT 1
      `
      if (ttRows[0]) {
        yield* sql`
          INSERT OR IGNORE INTO wp_term_relationships (object_id, term_taxonomy_id, term_order)
          VALUES (${postId}, ${ttRows[0].term_taxonomy_id}, 0)
        `
      }
    }
    // Refresh term counts for this taxonomy
    yield* sql`
      UPDATE wp_term_taxonomy
      SET count = (
        SELECT COUNT(*) FROM wp_term_relationships tr WHERE tr.term_taxonomy_id = wp_term_taxonomy.term_taxonomy_id
      )
      WHERE taxonomy = ${taxonomy}
    `
  })

export const getPostTerms = (
  postId: number
): Effect.Effect<
  ReadonlyArray<{ readonly taxonomy: string; readonly termId: string; readonly slug: string; readonly name: string }>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ taxonomy: string; term_id: number; slug: string; name: string }>`
      SELECT tt.taxonomy, t.term_id, t.slug, t.name
      FROM wp_term_relationships tr
      JOIN wp_term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
      JOIN wp_terms t ON t.term_id = tt.term_id
      WHERE tr.object_id = ${postId}
      ORDER BY tt.taxonomy ASC, t.name ASC
    `
    return rows.map((r) => ({
      taxonomy: r.taxonomy,
      termId: String(r.term_id),
      slug: r.slug,
      name: r.name
    }))
  })

// ---- Custom Post Types & ACF Field Groups ----

export const listCustomPostTypes = (): Effect.Effect<
  ReadonlyArray<FumiPostTypeSpec & { readonly restBase: string }>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      slug: string
      label: string
      singular_label: string
      rest_base: string
      is_public: number
      has_archive: number
      hierarchical: number
      menu_icon: string | null
      supports_json: string
    }>`SELECT * FROM fumi_post_types ORDER BY slug ASC`
    return rows.map((r) => ({
      slug: r.slug,
      label: r.label,
      singularLabel: r.singular_label,
      restBase: r.rest_base || r.slug,
      public: r.is_public === 1,
      hasArchive: r.has_archive === 1,
      hierarchical: r.hierarchical === 1,
      ...(r.menu_icon ? { menuIcon: r.menu_icon } : {}),
      supports: safeJsonParse<ReadonlyArray<string>>(r.supports_json, ["title", "editor"])
    }))
  })

export const upsertCustomPostType = (
  spec: FumiPostTypeSpec & { readonly restBase?: string }
): Effect.Effect<FumiPostTypeSpec & { readonly restBase: string }, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const slug = slugify(spec.slug, "custom_type").replace(/-/g, "_")
    const restBase = spec.restBase ? slugify(spec.restBase) : slug
    const now = nowIso()
    yield* sql`
      INSERT INTO fumi_post_types (
        slug, label, singular_label, rest_base, is_public, has_archive, hierarchical, menu_icon, supports_json, created_at, updated_at
      ) VALUES (
        ${slug}, ${spec.label}, ${spec.singularLabel}, ${restBase},
        ${spec.public ? 1 : 0}, ${spec.hasArchive ? 1 : 0}, ${spec.hierarchical ? 1 : 0},
        ${spec.menuIcon ?? null}, ${JSON.stringify(spec.supports)}, ${now}, ${now}
      )
      ON CONFLICT(slug) DO UPDATE SET
        label = excluded.label,
        singular_label = excluded.singular_label,
        rest_base = excluded.rest_base,
        is_public = excluded.is_public,
        has_archive = excluded.has_archive,
        hierarchical = excluded.hierarchical,
        menu_icon = excluded.menu_icon,
        supports_json = excluded.supports_json,
        updated_at = excluded.updated_at
    `
    return {
      slug,
      label: spec.label,
      singularLabel: spec.singularLabel,
      restBase,
      public: spec.public,
      hasArchive: spec.hasArchive,
      hierarchical: spec.hierarchical,
      ...(spec.menuIcon ? { menuIcon: spec.menuIcon } : {}),
      supports: spec.supports
    }
  })

export const deleteCustomPostType = (
  slug: string
): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<{ slug: string }>`SELECT slug FROM fumi_post_types WHERE slug = ${slug} LIMIT 1`
    if (existing.length === 0) return false
    yield* sql`DELETE FROM fumi_post_types WHERE slug = ${slug}`
    return true
  })

export const listAcfGroups = (): Effect.Effect<
  ReadonlyArray<FumiAcfFieldGroup>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      group_key: string
      title: string
      post_types_json: string
      active: number
      fields_json: string
    }>`SELECT * FROM fumi_acf_field_groups ORDER BY created_at ASC`
    return rows.map((r) => ({
      key: r.group_key,
      title: r.title,
      postTypes: safeJsonParse<ReadonlyArray<string>>(r.post_types_json, ["post"]),
      active: r.active === 1,
      fields: safeJsonParse<FumiAcfFieldGroup["fields"]>(r.fields_json, [])
    }))
  })

export const upsertAcfGroup = (
  group: FumiAcfFieldGroup
): Effect.Effect<FumiAcfFieldGroup, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const key = group.key || `group_${randomHex(6)}`
    const now = nowIso()
    yield* sql`
      INSERT INTO fumi_acf_field_groups (
        group_key, title, post_types_json, active, fields_json, created_at, updated_at
      ) VALUES (
        ${key}, ${group.title}, ${JSON.stringify(group.postTypes)},
        ${group.active ? 1 : 0}, ${JSON.stringify(group.fields)}, ${now}, ${now}
      )
      ON CONFLICT(group_key) DO UPDATE SET
        title = excluded.title,
        post_types_json = excluded.post_types_json,
        active = excluded.active,
        fields_json = excluded.fields_json,
        updated_at = excluded.updated_at
    `
    return { ...group, key }
  })

export const deleteAcfGroup = (
  key: string
): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<{ group_key: string }>`
      SELECT group_key FROM fumi_acf_field_groups WHERE group_key = ${key} LIMIT 1
    `
    if (existing.length === 0) return false
    yield* sql`DELETE FROM fumi_acf_field_groups WHERE group_key = ${key}`
    return true
  })

// ---- Post Meta & ACF Values ----

export const getPostMetaMap = (
  postId: number
): Effect.Effect<Record<string, string>, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ meta_key: string | null; meta_value: string | null }>`
      SELECT meta_key, meta_value FROM wp_postmeta WHERE post_id = ${postId}
    `
    const out: Record<string, string> = {}
    for (const r of rows) {
      if (r.meta_key) out[r.meta_key] = r.meta_value ?? ""
    }
    return out
  })

export const setPostMeta = (
  postId: number,
  key: string,
  value: string
): Effect.Effect<void, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<{ meta_id: number }>`
      SELECT meta_id FROM wp_postmeta WHERE post_id = ${postId} AND meta_key = ${key} LIMIT 1
    `
    if (existing[0]) {
      yield* sql`UPDATE wp_postmeta SET meta_value = ${value} WHERE meta_id = ${existing[0].meta_id}`
    } else {
      yield* sql`INSERT INTO wp_postmeta (post_id, meta_key, meta_value) VALUES (${postId}, ${key}, ${value})`
    }
  })

export const getPostAcfValues = (
  postId: number
): Effect.Effect<Record<string, unknown>, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const meta = yield* getPostMetaMap(postId)
    const raw = meta["_fumi_acf"]
    const parsed = safeJsonParse<unknown>(raw, {})
    return isRecord(parsed) ? { ...parsed } : {}
  })

export const updatePostAcfValues = (
  postId: number,
  values: Record<string, unknown>
): Effect.Effect<Record<string, unknown>, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const current = yield* getPostAcfValues(postId)
    const merged: Record<string, unknown> = { ...current, ...values }
    yield* setPostMeta(postId, "_fumi_acf", JSON.stringify(merged))
    // Mirror flat keys into wp_postmeta for WP compatibility
    for (const [k, v] of Object.entries(values)) {
      if (!k.startsWith("_")) {
        yield* setPostMeta(postId, k, typeof v === "string" ? v : JSON.stringify(v))
      }
    }
    return merged
  })

// ---- Posts / Pages / CPTs ----

const decodePostRow = (
  row: WpPostRow
): Effect.Effect<DecodedWpPost, PortError, TextColumnCodec> =>
  Effect.gen(function* () {
    const codec = yield* TextColumnCodec
    const decoded = yield* codec.decode(row.post_content)
    return {
      ...row,
      ID: Number(row.ID),
      post_author: Number(row.post_author),
      post_parent: Number(row.post_parent),
      menu_order: Number(row.menu_order),
      comment_count: Number(row.comment_count),
      post_content: decoded ?? ""
    }
  })

export const getPostById = (
  id: number
): Effect.Effect<DecodedWpPost | null, StoreError, SqlClient.SqlClient | TextColumnCodec> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<WpPostRow>`SELECT * FROM wp_posts WHERE ID = ${id} LIMIT 1`
    if (!rows[0]) return null
    return yield* decodePostRow(rows[0])
  })

export const getPostBySlug = (
  slug: string,
  postType?: string
): Effect.Effect<DecodedWpPost | null, StoreError, SqlClient.SqlClient | TextColumnCodec> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = postType
      ? yield* sql<WpPostRow>`
          SELECT * FROM wp_posts
          WHERE post_name = ${slug} AND post_type = ${postType} AND post_status != 'trash'
          ORDER BY ID DESC LIMIT 1
        `
      : yield* sql<WpPostRow>`
          SELECT * FROM wp_posts
          WHERE post_name = ${slug} AND post_status != 'trash'
            AND post_type NOT IN ('revision', 'wp_template', 'wp_template_part', 'wp_global_styles')
          ORDER BY ID DESC LIMIT 1
        `
    if (!rows[0]) return null
    return yield* decodePostRow(rows[0])
  })

export interface ListPostsQuery {
  readonly postType?: string
  readonly status?: string
  readonly search?: string
  readonly termSlug?: string
  readonly taxonomy?: string
  readonly categoryId?: number
  readonly tagId?: number
  readonly authorId?: number
  readonly slug?: string
  readonly page?: number
  readonly perPage?: number
  readonly order?: "asc" | "desc"
}

export const listPosts = (
  query: ListPostsQuery
): Effect.Effect<
  { readonly items: ReadonlyArray<DecodedWpPost>; readonly total: number; readonly totalPages: number; readonly page: number },
  StoreError,
  SqlClient.SqlClient | TextColumnCodec
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const postType = query.postType ?? "post"
    const page = Math.max(1, query.page ?? 1)
    const perPage = Math.max(1, Math.min(100, query.perPage ?? 20))
    const offset = (page - 1) * perPage
    const orderDir = query.order === "asc" ? "ASC" : "DESC"

    const conditions: string[] = ["p.post_type = ?"]
    const params: Array<string | number> = [postType]

    if (query.status && query.status !== "any") {
      conditions.push("p.post_status = ?")
      params.push(query.status)
    } else {
      conditions.push("p.post_status != 'trash' AND p.post_status != 'auto-draft'")
    }

    if (query.slug) {
      conditions.push("p.post_name = ?")
      params.push(query.slug)
    }

    if (query.authorId !== undefined) {
      conditions.push("p.post_author = ?")
      params.push(query.authorId)
    }

    if (query.search && query.search.trim() !== "") {
      const like = `%${query.search.trim()}%`
      conditions.push("(p.post_title LIKE ? OR p.post_excerpt LIKE ? OR CAST(p.post_content AS TEXT) LIKE ?)")
      params.push(like, like, like)
    }

    if (query.termSlug) {
      if (query.taxonomy) {
        conditions.push(
          `EXISTS (
            SELECT 1 FROM wp_term_relationships tr
            JOIN wp_term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
            JOIN wp_terms t ON t.term_id = tt.term_id
            WHERE tr.object_id = p.ID AND tt.taxonomy = ? AND t.slug = ?
          )`
        )
        params.push(query.taxonomy, query.termSlug)
      } else {
        conditions.push(
          `EXISTS (
            SELECT 1 FROM wp_term_relationships tr
            JOIN wp_term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
            JOIN wp_terms t ON t.term_id = tt.term_id
            WHERE tr.object_id = p.ID AND t.slug = ?
          )`
        )
        params.push(query.termSlug)
      }
    }

    if (query.categoryId !== undefined) {
      conditions.push(
        `EXISTS (
          SELECT 1 FROM wp_term_relationships tr
          JOIN wp_term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
          WHERE tr.object_id = p.ID AND tt.taxonomy = 'category' AND tt.term_id = ?
        )`
      )
      params.push(query.categoryId)
    }

    if (query.tagId !== undefined) {
      conditions.push(
        `EXISTS (
          SELECT 1 FROM wp_term_relationships tr
          JOIN wp_term_taxonomy tt ON tt.term_taxonomy_id = tr.term_taxonomy_id
          WHERE tr.object_id = p.ID AND tt.taxonomy = 'post_tag' AND tt.term_id = ?
        )`
      )
      params.push(query.tagId)
    }

    const whereSql = conditions.join(" AND ")
    const countRows = yield* sql.unsafe<{ n: number }>(
      `SELECT COUNT(*) AS n FROM wp_posts p WHERE ${whereSql}`,
      params
    )
    const total = Number(countRows[0]?.n ?? 0)
    const totalPages = Math.max(1, Math.ceil(total / perPage))

    const rows = yield* sql.unsafe<WpPostRow>(
      `SELECT p.* FROM wp_posts p WHERE ${whereSql} ORDER BY p.post_date ${orderDir}, p.ID ${orderDir} LIMIT ? OFFSET ?`,
      [...params, perPage, offset]
    )

    const decoded: DecodedWpPost[] = []
    for (const r of rows) {
      decoded.push(yield* decodePostRow(r))
    }

    return { items: decoded, total, totalPages, page }
  })

const syncPostToSearchPort = (
  post: DecodedWpPost
): Effect.Effect<void, StoreError, SqlClient.SqlClient | SearchPort> =>
  Effect.gen(function* () {
    const search = yield* SearchPort
    const skipTypes = new Set(["revision", "attachment", "wp_template", "wp_template_part", "wp_global_styles"])
    if (skipTypes.has(post.post_type)) return

    if (post.post_status !== "publish") {
      yield* search.deleteDocuments([String(post.ID)])
      return
    }
    const terms = yield* getPostTerms(post.ID)
    const urlPath =
      post.post_type === "post" || post.post_type === "page"
        ? `/${post.post_name}/`
        : `/${post.post_type}/${post.post_name}/`
    yield* search.upsertDocuments([
      {
        id: String(post.ID),
        entityType: post.post_type,
        slug: post.post_name,
        urlPath,
        title: post.post_title,
        excerpt: post.post_excerpt || stripHtmlTags(post.post_content).slice(0, 200),
        plaintext: stripHtmlTags(post.post_content),
        taxonomySlugs: terms.map((t) => t.slug),
        locale: null,
        publishedAt: wpDateToIso(post.post_date_gmt || post.post_date)
      }
    ])
  })

export interface UpsertPostInput {
  readonly title: string
  readonly content?: string
  readonly markdown?: string | null
  readonly excerpt?: string
  readonly slug?: string
  readonly status?: string
  readonly postType?: string
  readonly authorId?: number
  readonly parentId?: number
  readonly menuOrder?: number
  readonly commentStatus?: "open" | "closed"
  readonly pingStatus?: "open" | "closed"
  readonly password?: string
  readonly date?: string
  readonly pageTemplate?: string
  readonly featuredMediaId?: number
  readonly sticky?: boolean
  readonly acf?: Record<string, unknown>
  readonly meta?: Record<string, unknown>
  readonly categories?: ReadonlyArray<number>
  readonly tags?: ReadonlyArray<number>
  readonly termIdsByTaxonomy?: Readonly<Record<string, ReadonlyArray<number>>>
}

export const createPostRecord = (
  input: UpsertPostInput,
  siteUrl: string
): Effect.Effect<
  DecodedWpPost,
  StoreError,
  SqlClient.SqlClient | TextColumnCodec | RevisionStore | SearchPort | RouteLifecycleHook
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const codec = yield* TextColumnCodec
    const revisions = yield* RevisionStore

    const postType = input.postType || "post"
    const status = canonicalStatusToWp(input.status ?? "draft")
    const baseSlug = slugify(input.slug || input.title, postType)
    let uniqueSlug = baseSlug
    const existingSlug = yield* sql<{ ID: number }>`
      SELECT ID FROM wp_posts WHERE post_name = ${uniqueSlug} AND post_type = ${postType} LIMIT 1
    `
    if (existingSlug.length > 0) {
      uniqueSlug = `${baseSlug}-${randomHex(2)}`
    }

    const rawContent =
      input.content !== undefined
        ? input.content
        : input.markdown
          ? markdownToGutenbergBlocks(input.markdown)
          : ""
    const encodedContent = yield* codec.encode("wp_posts.post_content", rawContent)

    const nowWp = input.date ? isoToWpDate(input.date) : toWpDate()
    const authorId = input.authorId ?? 1
    const guid = `${siteUrl.replace(/\/+$/, "")}/?p=${uniqueSlug}`

    const inserted = yield* sql<{ ID: number }>`
      INSERT INTO wp_posts (
        post_author, post_date, post_date_gmt, post_content, post_title, post_excerpt,
        post_status, comment_status, ping_status, post_password, post_name,
        post_modified, post_modified_gmt, post_parent, guid, menu_order, post_type
      ) VALUES (
        ${authorId}, ${nowWp}, ${nowWp}, ${encodedContent}, ${input.title}, ${input.excerpt ?? ""},
        ${status}, ${input.commentStatus ?? "open"}, ${input.pingStatus ?? "open"}, ${input.password ?? ""}, ${uniqueSlug},
        ${nowWp}, ${nowWp}, ${input.parentId ?? 0}, ${guid}, ${input.menuOrder ?? 0}, ${postType}
      )
      RETURNING ID
    `
    const postId = Number(inserted[0]!.ID)
    yield* sql`UPDATE wp_posts SET guid = ${`${siteUrl.replace(/\/+$/, "")}/?p=${postId}`} WHERE ID = ${postId}`

    if (input.pageTemplate) {
      yield* setPostMeta(postId, "_wp_page_template", input.pageTemplate)
    }
    if (input.featuredMediaId !== undefined) {
      yield* setPostMeta(postId, "_thumbnail_id", String(input.featuredMediaId))
    }
    if (input.sticky !== undefined) {
      yield* setPostMeta(postId, "_fumi_sticky", input.sticky ? "1" : "0")
    }
    if (input.acf && Object.keys(input.acf).length > 0) {
      yield* updatePostAcfValues(postId, input.acf)
    }
    if (input.meta) {
      for (const [k, v] of Object.entries(input.meta)) {
        yield* setPostMeta(postId, k, typeof v === "string" ? v : JSON.stringify(v))
      }
    }
    if (input.categories) {
      yield* setPostTermIds(postId, "category", input.categories)
    }
    if (input.tags) {
      yield* setPostTermIds(postId, "post_tag", input.tags)
    }
    if (input.termIdsByTaxonomy) {
      for (const [tax, ids] of Object.entries(input.termIdsByTaxonomy)) {
        yield* setPostTermIds(postId, tax, ids)
      }
    }

    const created = (yield* getPostById(postId))!
    yield* revisions.append({
      entityType: created.post_type,
      entityId: String(created.ID),
      authorId: String(created.post_author),
      title: created.post_title,
      sourcePayload: created.post_content,
      createdAt: nowIso()
    })
    yield* syncPostToSearchPort(created)
    if (created.post_status === "publish") {
      yield* notifyRouteLifecycle()
    }
    return created
  })

export const updatePostRecord = (
  postId: number,
  patch: Partial<UpsertPostInput>
): Effect.Effect<
  DecodedWpPost | null,
  StoreError,
  SqlClient.SqlClient | TextColumnCodec | RevisionStore | SearchPort | RouteLifecycleHook
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const codec = yield* TextColumnCodec
    const revisions = yield* RevisionStore
    const existing = yield* getPostById(postId)
    if (!existing) return null

    const nextTitle = patch.title !== undefined ? patch.title : existing.post_title
    const nextContent =
      patch.content !== undefined
        ? patch.content
        : patch.markdown !== undefined && patch.markdown !== null
          ? markdownToGutenbergBlocks(patch.markdown)
          : existing.post_content
    const nextExcerpt = patch.excerpt !== undefined ? patch.excerpt : existing.post_excerpt
    const nextSlug = patch.slug !== undefined ? slugify(patch.slug, existing.post_name) : existing.post_name
    const nextStatus = patch.status !== undefined ? canonicalStatusToWp(patch.status) : existing.post_status
    const nextAuthor = patch.authorId !== undefined ? patch.authorId : existing.post_author
    const nextParent = patch.parentId !== undefined ? patch.parentId : existing.post_parent
    const nextMenuOrder = patch.menuOrder !== undefined ? patch.menuOrder : existing.menu_order
    const nextCommentStatus = patch.commentStatus ?? existing.comment_status
    const nextPingStatus = patch.pingStatus ?? existing.ping_status
    const nextPassword = patch.password ?? existing.post_password
    const nextDate = patch.date ? isoToWpDate(patch.date) : existing.post_date
    const nowWp = toWpDate()

    const encodedContent = yield* codec.encode("wp_posts.post_content", nextContent)

    yield* sql`
      UPDATE wp_posts SET
        post_author = ${nextAuthor},
        post_date = ${nextDate},
        post_date_gmt = ${nextDate},
        post_content = ${encodedContent},
        post_title = ${nextTitle},
        post_excerpt = ${nextExcerpt},
        post_status = ${nextStatus},
        comment_status = ${nextCommentStatus},
        ping_status = ${nextPingStatus},
        post_password = ${nextPassword},
        post_name = ${nextSlug},
        post_modified = ${nowWp},
        post_modified_gmt = ${nowWp},
        post_parent = ${nextParent},
        menu_order = ${nextMenuOrder}
      WHERE ID = ${postId}
    `

    if (patch.pageTemplate !== undefined) {
      yield* setPostMeta(postId, "_wp_page_template", patch.pageTemplate)
    }
    if (patch.featuredMediaId !== undefined) {
      yield* setPostMeta(postId, "_thumbnail_id", String(patch.featuredMediaId))
    }
    if (patch.sticky !== undefined) {
      yield* setPostMeta(postId, "_fumi_sticky", patch.sticky ? "1" : "0")
    }
    if (patch.acf) {
      yield* updatePostAcfValues(postId, patch.acf)
    }
    if (patch.meta) {
      for (const [k, v] of Object.entries(patch.meta)) {
        yield* setPostMeta(postId, k, typeof v === "string" ? v : JSON.stringify(v))
      }
    }
    if (patch.categories) {
      yield* setPostTermIds(postId, "category", patch.categories)
    }
    if (patch.tags) {
      yield* setPostTermIds(postId, "post_tag", patch.tags)
    }
    if (patch.termIdsByTaxonomy) {
      for (const [tax, ids] of Object.entries(patch.termIdsByTaxonomy)) {
        yield* setPostTermIds(postId, tax, ids)
      }
    }

    const updated = (yield* getPostById(postId))!
    yield* revisions.append({
      entityType: updated.post_type,
      entityId: String(updated.ID),
      authorId: String(updated.post_author),
      title: updated.post_title,
      sourcePayload: updated.post_content,
      createdAt: nowIso()
    })
    yield* syncPostToSearchPort(updated)
    yield* notifyRouteLifecycle()
    return updated
  })

export const deletePostRecord = (
  postId: number,
  force = false
): Effect.Effect<
  DecodedWpPost | null,
  StoreError,
  SqlClient.SqlClient | TextColumnCodec | SearchPort | RouteLifecycleHook
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const search = yield* SearchPort
    const existing = yield* getPostById(postId)
    if (!existing) return null

    if (!force && existing.post_status !== "trash") {
      yield* sql`UPDATE wp_posts SET post_status = 'trash', post_modified = ${toWpDate()} WHERE ID = ${postId}`
      yield* search.deleteDocuments([String(postId)])
      yield* notifyRouteLifecycle()
      return (yield* getPostById(postId))!
    }

    yield* sql`DELETE FROM wp_term_relationships WHERE object_id = ${postId}`
    yield* sql`DELETE FROM wp_postmeta WHERE post_id = ${postId}`
    yield* sql`DELETE FROM wp_posts WHERE ID = ${postId}`
    yield* search.deleteDocuments([String(postId)])
    yield* notifyRouteLifecycle()
    return existing
  })

// ---- Media (via BlobStore) ----

interface MediaRow {
  readonly id: string
  readonly post_id: number
  readonly storage_key: string
  readonly public_url: string
  readonly filename: string
  readonly mime_type: string
  readonly byte_size: number
  readonly width: number | null
  readonly height: number | null
  readonly alt_text: string | null
  readonly caption: string | null
  readonly sha256: string | null
  readonly variants_json: string
  readonly created_at: string
}

const rowToMediaAsset = (row: MediaRow): MediaAsset & { readonly postId: number; readonly filename: string } => ({
  id: row.id,
  postId: Number(row.post_id),
  filename: row.filename,
  storageKey: row.storage_key,
  publicUrl: row.public_url,
  mimeType: row.mime_type,
  byteSize: Number(row.byte_size),
  width: row.width !== null ? Number(row.width) : null,
  height: row.height !== null ? Number(row.height) : null,
  altText: row.alt_text,
  caption: row.caption,
  sha256: row.sha256,
  variants: safeJsonParse<Record<string, string>>(row.variants_json, {}),
  createdAt: row.created_at
})

export const uploadMediaAsset = (input: {
  readonly filename: string
  readonly mimeType: string
  readonly bytes: Uint8Array
  readonly altText?: string
  readonly caption?: string
  readonly authorId?: number
  readonly siteUrl?: string
}): Effect.Effect<
  MediaAsset & { readonly postId: number; readonly filename: string },
  StoreError,
  SqlClient.SqlClient | BlobStore
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const blob = yield* BlobStore
    const id = `media_${randomHex(8)}`
    const safeName = input.filename.replace(/[^a-zA-Z0-9._-]+/g, "-") || "upload.bin"
    const now = new Date()
    const storageKey = `uploads/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${id}-${safeName}`
    const putRes = yield* blob.put(storageKey, input.bytes, { contentType: input.mimeType })
    const hashHex = yield* Effect.promise(() => sha256Hex(input.bytes))
    const nowWp = toWpDate(now)
    const createdIso = now.toISOString()

    // Create matching WordPress attachment row in wp_posts
    const insertedPost = yield* sql<{ ID: number }>`
      INSERT INTO wp_posts (
        post_author, post_date, post_date_gmt, post_content, post_title, post_excerpt,
        post_status, comment_status, ping_status, post_name, post_modified, post_modified_gmt,
        guid, post_type, post_mime_type
      ) VALUES (
        ${input.authorId ?? 1}, ${nowWp}, ${nowWp}, '', ${safeName}, ${input.caption ?? ""},
        'inherit', 'open', 'closed', ${slugify(safeName, id)}, ${nowWp}, ${nowWp},
        ${putRes.publicUrl}, 'attachment', ${input.mimeType}
      )
      RETURNING ID
    `
    const postId = Number(insertedPost[0]!.ID)
    yield* setPostMeta(postId, "_wp_attached_file", storageKey)
    if (input.altText) {
      yield* setPostMeta(postId, "_wp_attachment_image_alt", input.altText)
    }

    yield* sql`
      INSERT INTO fumi_media (
        id, post_id, storage_key, public_url, filename, mime_type, byte_size,
        alt_text, caption, sha256, variants_json, created_at
      ) VALUES (
        ${id}, ${postId}, ${storageKey}, ${putRes.publicUrl}, ${safeName}, ${input.mimeType},
        ${putRes.byteSize}, ${input.altText ?? null}, ${input.caption ?? null}, ${hashHex}, '{}', ${createdIso}
      )
    `
    const rows = yield* sql<MediaRow>`SELECT * FROM fumi_media WHERE id = ${id} LIMIT 1`
    return rowToMediaAsset(rows[0]!)
  })

export const listMediaAssets = (opts: {
  readonly limit: number
  readonly offset?: number
}): Effect.Effect<
  { readonly items: ReadonlyArray<MediaAsset & { readonly postId: number; readonly filename: string }>; readonly total: number },
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const limit = Math.max(1, Math.min(100, opts.limit))
    const offset = Math.max(0, opts.offset ?? 0)
    const countRows = yield* sql<{ n: number }>`SELECT COUNT(*) AS n FROM fumi_media`
    const rows = yield* sql<MediaRow>`
      SELECT * FROM fumi_media ORDER BY created_at DESC, post_id DESC LIMIT ${limit} OFFSET ${offset}
    `
    return {
      items: rows.map(rowToMediaAsset),
      total: Number(countRows[0]?.n ?? 0)
    }
  })

export const getMediaAsset = (
  idOrPostId: string
): Effect.Effect<
  (MediaAsset & { readonly postId: number; readonly filename: string }) | null,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const asNum = Number.parseInt(idOrPostId, 10)
    const rows = Number.isFinite(asNum) && String(asNum) === idOrPostId
      ? yield* sql<MediaRow>`SELECT * FROM fumi_media WHERE post_id = ${asNum} OR id = ${idOrPostId} LIMIT 1`
      : yield* sql<MediaRow>`SELECT * FROM fumi_media WHERE id = ${idOrPostId} LIMIT 1`
    return rows[0] ? rowToMediaAsset(rows[0]) : null
  })

export const deleteMediaAsset = (
  idOrPostId: string
): Effect.Effect<boolean, StoreError, SqlClient.SqlClient | BlobStore> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const blob = yield* BlobStore
    const media = yield* getMediaAsset(idOrPostId)
    if (!media) return false
    yield* blob.delete(media.storageKey)
    yield* sql`DELETE FROM fumi_media WHERE id = ${media.id}`
    if (media.postId > 0) {
      yield* sql`DELETE FROM wp_postmeta WHERE post_id = ${media.postId}`
      yield* sql`DELETE FROM wp_posts WHERE ID = ${media.postId}`
    }
    return true
  })

// ---- FSE Templates & Global Styles (in wp_posts) ----

export interface FseTemplateRecord {
  readonly id: number
  readonly slug: string
  readonly title: string
  readonly type: "wp_template" | "wp_template_part"
  readonly content: string
  readonly area?: string
}

export const listFseTemplates = (
  type?: "wp_template" | "wp_template_part"
): Effect.Effect<ReadonlyArray<FseTemplateRecord>, StoreError, SqlClient.SqlClient | TextColumnCodec> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = type
      ? yield* sql<WpPostRow>`
          SELECT * FROM wp_posts WHERE post_type = ${type} AND post_status != 'trash' ORDER BY post_name ASC
        `
      : yield* sql<WpPostRow>`
          SELECT * FROM wp_posts WHERE post_type IN ('wp_template', 'wp_template_part') AND post_status != 'trash' ORDER BY post_type ASC, post_name ASC
        `
    const out: FseTemplateRecord[] = []
    for (const r of rows) {
      const dec = yield* decodePostRow(r)
      out.push({
        id: dec.ID,
        slug: dec.post_name,
        title: dec.post_title,
        type: dec.post_type as "wp_template" | "wp_template_part",
        content: dec.post_content
      })
    }
    return out
  })

export const upsertFseTemplate = (input: {
  readonly slug: string
  readonly title: string
  readonly type: "wp_template" | "wp_template_part"
  readonly content: string
}): Effect.Effect<FseTemplateRecord, StoreError, SqlClient.SqlClient | TextColumnCodec> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const codec = yield* TextColumnCodec
    const encoded = yield* codec.encode("wp_posts.post_content", input.content)
    const nowWp = toWpDate()
    const existing = yield* sql<{ ID: number }>`
      SELECT ID FROM wp_posts WHERE post_type = ${input.type} AND post_name = ${input.slug} LIMIT 1
    `
    if (existing[0]) {
      yield* sql`
        UPDATE wp_posts
        SET post_title = ${input.title}, post_content = ${encoded}, post_status = 'publish',
            post_modified = ${nowWp}, post_modified_gmt = ${nowWp}
        WHERE ID = ${existing[0].ID}
      `
      return {
        id: Number(existing[0].ID),
        slug: input.slug,
        title: input.title,
        type: input.type,
        content: input.content
      }
    }
    const inserted = yield* sql<{ ID: number }>`
      INSERT INTO wp_posts (
        post_author, post_date, post_date_gmt, post_content, post_title, post_status,
        post_name, post_modified, post_modified_gmt, post_type
      ) VALUES (
        1, ${nowWp}, ${nowWp}, ${encoded}, ${input.title}, 'publish',
        ${input.slug}, ${nowWp}, ${nowWp}, ${input.type}
      )
      RETURNING ID
    `
    return {
      id: Number(inserted[0]!.ID),
      slug: input.slug,
      title: input.title,
      type: input.type,
      content: input.content
    }
  })

export const getGlobalStylesOverrides = (): Effect.Effect<
  Record<string, unknown>,
  StoreError,
  SqlClient.SqlClient | TextColumnCodec
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const activeSlug = yield* getOption("stylesheet", "twentytwentyfive")
    const postName = `wp-global-styles-${activeSlug}`
    const rows = yield* sql<WpPostRow>`
      SELECT * FROM wp_posts WHERE post_type = 'wp_global_styles' AND post_name = ${postName} LIMIT 1
    `
    if (!rows[0]) return {}
    const dec = yield* decodePostRow(rows[0])
    const parsed = safeJsonParse<unknown>(dec.post_content, {})
    return isRecord(parsed) ? parsed : {}
  })

export const updateGlobalStylesOverrides = (
  overrides: Record<string, unknown>
): Effect.Effect<Record<string, unknown>, StoreError, SqlClient.SqlClient | TextColumnCodec> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const codec = yield* TextColumnCodec
    const activeSlug = yield* getOption("stylesheet", "twentytwentyfive")
    const postName = `wp-global-styles-${activeSlug}`
    const encoded = yield* codec.encode("wp_posts.post_content", JSON.stringify(overrides))
    const nowWp = toWpDate()
    const existing = yield* sql<{ ID: number }>`
      SELECT ID FROM wp_posts WHERE post_type = 'wp_global_styles' AND post_name = ${postName} LIMIT 1
    `
    if (existing[0]) {
      yield* sql`
        UPDATE wp_posts SET post_content = ${encoded}, post_modified = ${nowWp}, post_modified_gmt = ${nowWp}
        WHERE ID = ${existing[0].ID}
      `
    } else {
      yield* sql`
        INSERT INTO wp_posts (
          post_author, post_date, post_date_gmt, post_content, post_title, post_status,
          post_name, post_modified, post_modified_gmt, post_type
        ) VALUES (
          1, ${nowWp}, ${nowWp}, ${encoded}, 'Custom Styles', 'publish',
          ${postName}, ${nowWp}, ${nowWp}, 'wp_global_styles'
        )
      `
    }
    return overrides
  })

// ---- PHP-Serialization-Safe URL Search & Replace ----

export const runFumiSearchReplace = (input: {
  readonly fromUrl: string
  readonly toUrl: string
  readonly dryRun?: boolean
}): Effect.Effect<
  { readonly replacements: number; readonly tablesTouched: ReadonlyArray<string> },
  StoreError,
  SqlClient.SqlClient | TextColumnCodec
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const codec = yield* TextColumnCodec
    const { fromUrl, toUrl, dryRun } = input
    if (!fromUrl || fromUrl === toUrl) {
      return { replacements: 0, tablesTouched: [] }
    }

    let totalReplacements = 0
    const touched = new Set<string>()

    // 1. wp_options
    const options = yield* sql<{ option_id: number; option_value: string }>`
      SELECT option_id, option_value FROM wp_options
    `
    for (const row of options) {
      const res = phpSearchReplaceUrls(row.option_value, fromUrl, toUrl)
      if (res.replacements > 0) {
        totalReplacements += res.replacements
        touched.add("wp_options")
        if (!dryRun) {
          yield* sql`UPDATE wp_options SET option_value = ${res.value} WHERE option_id = ${row.option_id}`
        }
      }
    }

    // 2. wp_posts (post_content via TextColumnCodec, guid, post_excerpt)
    const posts = yield* sql<WpPostRow>`SELECT * FROM wp_posts`
    for (const row of posts) {
      const dec = yield* decodePostRow(row)
      const cRes = phpSearchReplaceUrls(dec.post_content, fromUrl, toUrl)
      const gRes = phpSearchReplaceUrls(dec.guid, fromUrl, toUrl)
      const eRes = phpSearchReplaceUrls(dec.post_excerpt, fromUrl, toUrl)
      const sum = cRes.replacements + gRes.replacements + eRes.replacements
      if (sum > 0) {
        totalReplacements += sum
        touched.add("wp_posts")
        if (!dryRun) {
          const enc = yield* codec.encode("wp_posts.post_content", cRes.value)
          yield* sql`
            UPDATE wp_posts SET post_content = ${enc}, guid = ${gRes.value}, post_excerpt = ${eRes.value}
            WHERE ID = ${dec.ID}
          `
        }
      }
    }

    // 3. wp_postmeta
    const postmeta = yield* sql<{ meta_id: number; meta_value: string | null }>`
      SELECT meta_id, meta_value FROM wp_postmeta WHERE meta_value IS NOT NULL
    `
    for (const row of postmeta) {
      if (!row.meta_value) continue
      const res = phpSearchReplaceUrls(row.meta_value, fromUrl, toUrl)
      if (res.replacements > 0) {
        totalReplacements += res.replacements
        touched.add("wp_postmeta")
        if (!dryRun) {
          yield* sql`UPDATE wp_postmeta SET meta_value = ${res.value} WHERE meta_id = ${row.meta_id}`
        }
      }
    }

    // 4. wp_termmeta
    const termmeta = yield* sql<{ meta_id: number; meta_value: string | null }>`
      SELECT meta_id, meta_value FROM wp_termmeta WHERE meta_value IS NOT NULL
    `
    for (const row of termmeta) {
      if (!row.meta_value) continue
      const res = phpSearchReplaceUrls(row.meta_value, fromUrl, toUrl)
      if (res.replacements > 0) {
        totalReplacements += res.replacements
        touched.add("wp_termmeta")
        if (!dryRun) {
          yield* sql`UPDATE wp_termmeta SET meta_value = ${res.value} WHERE meta_id = ${row.meta_id}`
        }
      }
    }

    // 5. wp_usermeta
    const usermeta = yield* sql<{ umeta_id: number; meta_value: string | null }>`
      SELECT umeta_id, meta_value FROM wp_usermeta WHERE meta_value IS NOT NULL
    `
    for (const row of usermeta) {
      if (!row.meta_value) continue
      const res = phpSearchReplaceUrls(row.meta_value, fromUrl, toUrl)
      if (res.replacements > 0) {
        totalReplacements += res.replacements
        touched.add("wp_usermeta")
        if (!dryRun) {
          yield* sql`UPDATE wp_usermeta SET meta_value = ${res.value} WHERE umeta_id = ${row.umeta_id}`
        }
      }
    }

    // 6. fumi_redirects
    const redirects = yield* sql<{ id: string; target_url: string }>`
      SELECT id, target_url FROM fumi_redirects
    `
    for (const row of redirects) {
      const res = phpSearchReplaceUrls(row.target_url, fromUrl, toUrl)
      if (res.replacements > 0) {
        totalReplacements += res.replacements
        touched.add("fumi_redirects")
        if (!dryRun) {
          yield* sql`UPDATE fumi_redirects SET target_url = ${res.value} WHERE id = ${row.id}`
        }
      }
    }

    return { replacements: totalReplacements, tablesTouched: [...touched] }
  })

// ---- WXR 1.2 DB Import / Export ----

export const exportSiteWxr = (
  fallbackSiteUrl: string
): Effect.Effect<
  string,
  StoreError,
  SqlClient.SqlClient | TextColumnCodec | CommentPort | SubscriberPort
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const commentsPort = yield* CommentPort
    const siteUrl = (yield* getOption("siteurl", fallbackSiteUrl)).replace(/\/+$/, "")
    const title = yield* getOption("blogname", "Fumi Site")
    const description = yield* getOption("blogdescription", "")
    const language = (yield* getOption("WPLANG", "en-US")).replace("_", "-")

    const users = yield* listAllUsers({ limit: 500 })
    const userByNumeric = new Map<number, string>()
    const authors = users.map((u, idx) => {
      const id = u.numericId || idx + 1
      if (u.numericId > 0) userByNumeric.set(u.numericId, u.login)
      return { id, login: u.login, email: u.email, displayName: u.displayName }
    })

    const termRows = yield* sql<{
      term_id: number
      taxonomy: string
      slug: string
      name: string
      parent: number
      description: string
    }>`
      SELECT t.term_id, tt.taxonomy, t.slug, t.name, tt.parent, tt.description
      FROM wp_terms t
      JOIN wp_term_taxonomy tt ON tt.term_id = t.term_id
      ORDER BY t.term_id ASC
    `
    const slugById = new Map<number, string>(termRows.map((t) => [Number(t.term_id), t.slug]))
    const categories = termRows
      .filter((t) => t.taxonomy === "category")
      .map((t) => ({
        termId: Number(t.term_id),
        taxonomy: "category",
        slug: t.slug,
        name: t.name,
        parentSlug: t.parent ? slugById.get(Number(t.parent)) ?? "" : "",
        description: t.description
      }))
    const tags = termRows
      .filter((t) => t.taxonomy === "post_tag")
      .map((t) => ({
        termId: Number(t.term_id),
        taxonomy: "post_tag",
        slug: t.slug,
        name: t.name,
        parentSlug: "",
        description: t.description
      }))
    const customTerms = termRows
      .filter((t) => t.taxonomy !== "category" && t.taxonomy !== "post_tag")
      .map((t) => ({
        termId: Number(t.term_id),
        taxonomy: t.taxonomy,
        slug: t.slug,
        name: t.name,
        parentSlug: t.parent ? slugById.get(Number(t.parent)) ?? "" : "",
        description: t.description
      }))

    const postRows = yield* sql<WpPostRow>`
      SELECT * FROM wp_posts
      WHERE post_type NOT IN ('revision')
      ORDER BY ID ASC
    `
    const items = []
    for (const row of postRows) {
      const p = yield* decodePostRow(row)
      const postTerms = yield* getPostTerms(p.ID)
      const postMetaMap = yield* getPostMetaMap(p.ID)
      const postComments = yield* commentsPort.listForPost(String(p.ID), { includePending: true })

      items.push({
        id: p.ID,
        title: p.post_title,
        link: `${siteUrl}/${p.post_name}/`,
        creator: userByNumeric.get(p.post_author) ?? "admin",
        guid: p.guid || `${siteUrl}/?p=${p.ID}`,
        content: p.post_content,
        excerpt: p.post_excerpt,
        postDate: p.post_date,
        postDateGmt: p.post_date_gmt,
        commentStatus: p.comment_status,
        pingStatus: p.ping_status,
        slug: p.post_name,
        status: p.post_status,
        parentId: p.post_parent,
        menuOrder: p.menu_order,
        postType: p.post_type,
        postPassword: p.post_password,
        terms: postTerms.map((pt) => ({ taxonomy: pt.taxonomy, slug: pt.slug, name: pt.name })),
        meta: Object.entries(postMetaMap).map(([key, value]) => ({ key, value })),
        comments: postComments.map((c, idx) => ({
          id: Number.parseInt(c.id, 10) || idx + 1,
          author: c.authorName,
          authorEmail: c.authorEmail,
          authorUrl: c.authorUrl ?? "",
          date: isoToWpDate(c.createdAt),
          dateGmt: isoToWpDate(c.createdAt),
          content: c.contentRaw,
          approved: c.status === "approved" ? "1" : c.status === "pending" ? "0" : c.status,
          parent: c.parentId ? Number.parseInt(c.parentId, 10) || 0 : 0
        }))
      })
    }

    const doc: WxrDocument = {
      title,
      link: siteUrl,
      description,
      language,
      baseSiteUrl: siteUrl,
      baseBlogUrl: siteUrl,
      authors,
      categories,
      tags,
      terms: customTerms,
      items
    }
    return exportWxr(doc)
  })

export const importSiteWxr = (
  xml: string,
  siteUrl: string,
  defaultAuthorId = 1
): Effect.Effect<
  { readonly postsImported: number; readonly pagesImported: number; readonly termsImported: number; readonly commentsImported: number },
  StoreError,
  SqlClient.SqlClient | TextColumnCodec | RevisionStore | SearchPort | CommentPort | RouteLifecycleHook
> =>
  Effect.gen(function* () {
    const doc = parseWxr(xml)
    const commentsPort = yield* CommentPort
    let termsImported = 0
    let postsImported = 0
    let pagesImported = 0
    let commentsImported = 0

    for (const term of [...doc.categories, ...doc.tags, ...doc.terms]) {
      yield* upsertTermRecord(term.taxonomy, {
        name: term.name,
        slug: term.slug,
        description: term.description
      })
      termsImported++
    }

    for (const item of doc.items) {
      const termIdsByTaxonomy: Record<string, number[]> = {}
      for (const t of item.terms) {
        const createdTerm = yield* upsertTermRecord(t.taxonomy, { name: t.name, slug: t.slug })
        const list = termIdsByTaxonomy[t.taxonomy] ?? []
        list.push(Number.parseInt(createdTerm.id, 10))
        termIdsByTaxonomy[t.taxonomy] = list
      }

      const metaRecord: Record<string, string> = {}
      for (const m of item.meta) {
        metaRecord[m.key] = m.value
      }

      const created = yield* createPostRecord(
        {
          title: item.title || "(no title)",
          content: item.content,
          excerpt: item.excerpt,
          slug: item.slug || undefined,
          status: item.status,
          postType: item.postType || "post",
          authorId: defaultAuthorId,
          parentId: item.parentId,
          menuOrder: item.menuOrder,
          commentStatus: item.commentStatus === "closed" ? "closed" : "open",
          pingStatus: item.pingStatus === "closed" ? "closed" : "open",
          password: item.postPassword,
          date: item.postDate && !item.postDate.startsWith("0000-00-00") ? wpDateToIso(item.postDate) : undefined,
          meta: metaRecord,
          termIdsByTaxonomy
        },
        siteUrl
      )

      if (created.post_type === "page") pagesImported++
      else postsImported++

      for (const c of item.comments) {
        yield* commentsPort.create({
          postId: String(created.ID),
          parentId: c.parent > 0 ? String(c.parent) : null,
          authorName: c.author || "Anonymous",
          authorEmail: c.authorEmail || "",
          authorUrl: c.authorUrl || null,
          memberOrUserId: null,
          contentHtml: `<p>${c.content}</p>`,
          contentRaw: c.content,
          status:
            c.approved === "1" || c.approved === "approve"
              ? "approved"
              : c.approved === "spam"
                ? "spam"
                : c.approved === "trash"
                  ? "trash"
                  : "pending"
        })
        commentsImported++
      }
    }

    return { postsImported, pagesImported, termsImported, commentsImported }
  })

// ---- Webhooks & Redirects & Form Submissions ----

export const listWebhooks = (): Effect.Effect<
  ReadonlyArray<FumiWebhookRecord>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      id: string
      name: string
      event: string
      target_url: string
      secret: string
      enabled: number
      created_at: string
      updated_at: string
    }>`SELECT * FROM fumi_webhooks ORDER BY created_at DESC`
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      event: r.event,
      targetUrl: r.target_url,
      secret: r.secret,
      enabled: r.enabled === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }))
  })

export const upsertWebhook = (input: {
  readonly id?: string
  readonly name?: string
  readonly event: string
  readonly targetUrl: string
  readonly secret?: string
  readonly enabled?: boolean
}): Effect.Effect<FumiWebhookRecord, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const id = input.id || `wh_${randomHex(8)}`
    const now = nowIso()
    yield* sql`
      INSERT INTO fumi_webhooks (id, name, event, target_url, secret, enabled, created_at, updated_at)
      VALUES (
        ${id}, ${input.name ?? input.event}, ${input.event}, ${input.targetUrl},
        ${input.secret ?? ""}, ${input.enabled === false ? 0 : 1}, ${now}, ${now}
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        event = excluded.event,
        target_url = excluded.target_url,
        secret = excluded.secret,
        enabled = excluded.enabled,
        updated_at = excluded.updated_at
    `
    return {
      id,
      name: input.name ?? input.event,
      event: input.event,
      targetUrl: input.targetUrl,
      secret: input.secret ?? "",
      enabled: input.enabled !== false,
      createdAt: now,
      updatedAt: now
    }
  })

export const deleteWebhook = (id: string): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ id: string }>`SELECT id FROM fumi_webhooks WHERE id = ${id} LIMIT 1`
    if (rows.length === 0) return false
    yield* sql`DELETE FROM fumi_webhooks WHERE id = ${id}`
    return true
  })

export const listRedirects = (): Effect.Effect<
  ReadonlyArray<FumiRedirectRecord>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{
      id: string
      source_path: string
      target_url: string
      status_code: number
      enabled: number
      note: string
      created_at: string
      updated_at: string
    }>`SELECT * FROM fumi_redirects ORDER BY created_at DESC`
    return rows.map((r) => ({
      id: r.id,
      sourcePath: r.source_path,
      targetUrl: r.target_url,
      statusCode: Number(r.status_code),
      enabled: r.enabled === 1,
      note: r.note,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }))
  })

export const upsertRedirect = (input: {
  readonly id?: string
  readonly sourcePath: string
  readonly targetUrl: string
  readonly statusCode?: number
  readonly enabled?: boolean
  readonly note?: string
}): Effect.Effect<FumiRedirectRecord, SqlError.SqlError, SqlClient.SqlClient | RouteLifecycleHook> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const id = input.id || `redir_${randomHex(8)}`
    const sourcePath = input.sourcePath.startsWith("/") ? input.sourcePath : `/${input.sourcePath}`
    const statusCode = input.statusCode ?? 301
    const enabled = input.enabled !== false
    const now = nowIso()

    yield* sql`
      INSERT INTO fumi_redirects (id, source_path, target_url, status_code, enabled, note, created_at, updated_at)
      VALUES (${id}, ${sourcePath}, ${input.targetUrl}, ${statusCode}, ${enabled ? 1 : 0}, ${input.note ?? ""}, ${now}, ${now})
      ON CONFLICT(source_path) DO UPDATE SET
        target_url = excluded.target_url,
        status_code = excluded.status_code,
        enabled = excluded.enabled,
        note = excluded.note,
        updated_at = excluded.updated_at
    `
    yield* notifyRouteLifecycle()
    return {
      id,
      sourcePath,
      targetUrl: input.targetUrl,
      statusCode,
      enabled,
      note: input.note ?? "",
      createdAt: now,
      updatedAt: now
    }
  })

export const deleteRedirect = (
  id: string
): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient | RouteLifecycleHook> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ id: string }>`SELECT id FROM fumi_redirects WHERE id = ${id} LIMIT 1`
    if (rows.length === 0) return false
    yield* sql`DELETE FROM fumi_redirects WHERE id = ${id}`
    yield* notifyRouteLifecycle()
    return true
  })

export const matchRedirect = (
  pathname: string
): Effect.Effect<FumiRedirectRecord | null, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname
    const rows = yield* sql<{
      id: string
      source_path: string
      target_url: string
      status_code: number
      enabled: number
      note: string
      created_at: string
      updated_at: string
    }>`
      SELECT * FROM fumi_redirects
      WHERE enabled = 1 AND (source_path = ${pathname} OR source_path = ${normalized})
      LIMIT 1
    `
    const r = rows[0]
    if (!r) return null
    return {
      id: r.id,
      sourcePath: r.source_path,
      targetUrl: r.target_url,
      statusCode: Number(r.status_code),
      enabled: true,
      note: r.note,
      createdAt: r.created_at,
      updatedAt: r.updated_at
    }
  })

// ---- Site Bootstrap ----

export const bootstrapFumiSite = (input: {
  readonly siteId?: string
  readonly title: string
  readonly siteUrl: string
  readonly adminEmail: string
  readonly adminName: string
  readonly adminPassword?: string
  readonly theme?: string
  readonly locale?: string
}): Effect.Effect<
  { readonly adminPath: string; readonly alreadyBootstrapped: boolean },
  StoreError,
  SqlClient.SqlClient | TextColumnCodec | RevisionStore | SearchPort | SubscriberPort | RouteLifecycleHook
> =>
  Effect.gen(function* () {
    yield* ensureStarterThemes()
    const installed = yield* getOption("fumi_installed", "")
    const cleanUrl = input.siteUrl.replace(/\/+$/, "")

    if (installed === "1") {
      return { adminPath: "/wp-admin", alreadyBootstrapped: true }
    }

    const themeSlug = input.theme && getStarterTheme(input.theme) ? input.theme : "twentytwentyfive"
    yield* setOption("fumi_site_id", input.siteId ?? "default")
    yield* setOption("siteurl", cleanUrl)
    yield* setOption("home", cleanUrl)
    yield* setOption("blogname", input.title || "Fumi Site")
    yield* setOption("blogdescription", "Just another Fumi site")
    yield* setOption("WPLANG", input.locale ?? "en_US")
    yield* setOption("timezone_string", "UTC")
    yield* setOption("stylesheet", themeSlug)
    yield* setOption("template", themeSlug)
    yield* setOption("posts_per_page", "10")
    yield* setOption("permalink_structure", "/%postname%/")
    yield* setOption("fumi_version", FUMI_ENGINE_VERSION)
    yield* setOption("fumi_navigation_primary", JSON.stringify([{ label: "Home", url: "/" }, { label: "Sample Page", url: "/sample-page/" }]))
    yield* setOption("fumi_navigation_secondary", JSON.stringify([]))
    yield* setOption("fumi_is_private", "0")

    // Default admin user
    const sql = yield* SqlClient.SqlClient
    const existingUsers = yield* sql<{ ID: number }>`SELECT ID FROM wp_users LIMIT 1`
    let adminId = 1
    if (existingUsers.length === 0) {
      const login = slugify(input.adminName || input.adminEmail.split("@")[0] || "admin", "admin")
      const createdAdmin = yield* createUserRecord({
        login,
        email: input.adminEmail,
        password: input.adminPassword || randomHex(12),
        displayName: input.adminName || "Administrator",
        roles: ["administrator"]
      })
      adminId = createdAdmin.numericId || 1
    } else {
      adminId = Number(existingUsers[0]!.ID)
    }

    // Default Uncategorized category
    const uncategorized = yield* upsertTermRecord("category", {
      name: "Uncategorized",
      slug: "uncategorized",
      description: "Default category"
    })
    yield* setOption("default_category", uncategorized.id)

    // Default Hello World post & Sample Page (if no posts exist)
    const existingPosts = yield* sql<{ ID: number }>`SELECT ID FROM wp_posts WHERE post_type = 'post' LIMIT 1`
    if (existingPosts.length === 0) {
      yield* createPostRecord(
        {
          title: "Hello world!",
          slug: "hello-world",
          status: "publish",
          postType: "post",
          authorId: adminId,
          content: `<!-- wp:paragraph -->\n<p>Welcome to Fumi. This is your first post. Edit or delete it, then start writing!</p>\n<!-- /wp:paragraph -->`,
          categories: [Number.parseInt(uncategorized.id, 10)]
        },
        cleanUrl
      )
      yield* createPostRecord(
        {
          title: "Sample Page",
          slug: "sample-page",
          status: "publish",
          postType: "page",
          authorId: adminId,
          content: `<!-- wp:paragraph -->\n<p>This is an example page built with Gutenberg blocks.</p>\n<!-- /wp:paragraph -->`
        },
        cleanUrl
      )
    }

    yield* setOption("fumi_installed", "1")
    yield* notifyRouteLifecycle()
    return { adminPath: "/wp-admin", alreadyBootstrapped: false }
  })

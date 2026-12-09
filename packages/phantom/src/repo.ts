import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import { unzipSync } from "fflate"
import {
  BlobStore,
  type PaymentProvider,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  TextColumnCodec
} from "./ports/index.ts"
import {
  hashPassword,
  randomHex,
  randomObjectId,
  randomUuid,
  sha256Hex,
  verifyPassword
} from "./crypto.ts"
import { DEFAULT_ROUTES_YAML } from "./db/migrations.ts"
import {
  estimateReadingTime,
  extractExcerpt,
  htmlToLexical,
  htmlToPlaintext,
  markdownToLexical,
  renderLexical,
  renderMobiledoc,
  rewriteLexicalUrls
} from "./lexical/index.ts"
import { compilePostNqlToSql } from "./nql/index.ts"
import { getStarterTheme, STARTER_THEMES, type ThemeSiteContext, validateTheme } from "./theme/index.ts"
import {
  type PhantomApiKeyRow,
  type PhantomAuthorApi,
  type PhantomBenefitRow,
  type PhantomMediaRow,
  type PhantomMemberFeedbackRow,
  type PhantomMemberSubscriptionRow,
  type PhantomNewsletterRow,
  type PhantomOfferRow,
  type PhantomPaymentTierCatalogRow,
  type PhantomPostHydrated,
  type PhantomPostMetaRow,
  type PhantomPostRow,
  type PhantomProductRow,
  type PhantomRedirectRow,
  type PhantomRoleRow,
  type PhantomSettingRow,
  type PhantomSnippetRow,
  type PhantomTagApi,
  type PhantomTagRow,
  type PhantomThemeRow,
  type PhantomUserRow,
  type PhantomWebhookRow,
  normalizeSiteUrl,
  nowIso,
  slugify
} from "./types.ts"

const toDbText = (encoded: Uint8Array | string): string =>
  typeof encoded === "string" ? encoded : new TextDecoder().decode(encoded)

const encodeTextCol = (namespace: string, value: string | null | undefined) =>
  Effect.gen(function*() {
    if (value === null || value === undefined) return null
    const codec = yield* TextColumnCodec
    const encoded = yield* codec.encode(namespace, value)
    return toDbText(encoded)
  })

const decodeTextCol = (raw: Uint8Array | string | null | undefined) =>
  Effect.gen(function*() {
    if (raw === null || raw === undefined) return null
    const codec = yield* TextColumnCodec
    return yield* codec.decode(raw)
  })

export const seedStarterThemes = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const existing = yield* sql<{ readonly name: string }>`SELECT name FROM phantom_themes`
    const existingNames = new Set(existing.map((r) => r.name.toLowerCase()))
    const hasAnyActive =
      (yield* sql<{ readonly c: number }>`SELECT COUNT(*) AS c FROM phantom_themes WHERE active = 1`)[0]?.c ?? 0

    for (const starter of STARTER_THEMES) {
      if (existingNames.has(starter.name.toLowerCase())) continue
      const report = validateTheme(starter.files)
      const isActive = hasAnyActive === 0 && starter.name === "Source" ? 1 : 0
      yield* sql`
        INSERT OR IGNORE INTO phantom_themes (
          name, version, active, is_builtin, files_json, package_json, validation_json, created_at, updated_at
        )
        VALUES (
          ${starter.name}, ${starter.version}, ${isActive}, 1,
          ${JSON.stringify(starter.files)}, ${starter.files["package.json"] ?? "{}"},
          ${JSON.stringify(report)}, ${now}, ${now}
        )
      `
    }
  })

export const ensureOwnerUser = (input: {
  readonly email: string
  readonly password: string
  readonly name: string
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<PhantomUserRow>`SELECT * FROM users ORDER BY created_at ASC LIMIT 1`
    if (existing.length > 0) return existing[0]!
    const now = nowIso()
    const id = randomObjectId()
    const passwordHash = yield* Effect.promise(() => hashPassword(input.password))
    const slug = slugify(input.name)
    yield* sql`
      INSERT INTO users (
        id, name, slug, email, password_hash, status, role_id, created_at, updated_at
      )
      VALUES (
        ${id}, ${input.name}, ${slug}, ${input.email.toLowerCase()}, ${passwordHash}, 'active', 'role_owner', ${now}, ${now}
      )
    `
    const rows = yield* sql<PhantomUserRow>`SELECT * FROM users WHERE id = ${id}`
    return rows[0]!
  })

export const hasAnyUsers = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ readonly c: number }>`SELECT COUNT(*) AS c FROM users`
    return (rows[0]?.c ?? 0) > 0
  })

export const authenticateUser = (email: string, password: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomUserRow>`SELECT * FROM users WHERE LOWER(email) = ${email.toLowerCase()} LIMIT 1`
    const user = rows[0]
    if (!user) return null
    const ok = yield* Effect.promise(() => verifyPassword(password, user.password_hash))
    return ok ? user : null
  })

export const createSession = (userId: string, ttlSeconds = 86400 * 7) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const token = randomHex(32)
    const tokenHash = yield* Effect.promise(() => sha256Hex(token))
    const now = nowIso()
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString()
    yield* sql`
      INSERT INTO phantom_sessions (id, user_id, token_hash, expires_at, created_at)
      VALUES (${randomObjectId()}, ${userId}, ${tokenHash}, ${expiresAt}, ${now})
    `
    return { token, expiresAt }
  })

export const resolveSessionUser = (token: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const tokenHash = yield* Effect.promise(() => sha256Hex(token))
    const rows = yield* sql<{ readonly user_id: string; readonly expires_at: string }>`
      SELECT user_id, expires_at FROM phantom_sessions WHERE token_hash = ${tokenHash} LIMIT 1
    `
    const sess = rows[0]
    if (!sess) return null
    if (sess.expires_at < nowIso()) {
      yield* sql`DELETE FROM phantom_sessions WHERE token_hash = ${tokenHash}`
      return null
    }
    const users = yield* sql<PhantomUserRow>`SELECT * FROM users WHERE id = ${sess.user_id} LIMIT 1`
    return users[0] ?? null
  })

export const deleteSession = (token: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const tokenHash = yield* Effect.promise(() => sha256Hex(token))
    yield* sql`DELETE FROM phantom_sessions WHERE token_hash = ${tokenHash}`
  })

export const getApiKeyById = (id: string, type?: "content" | "admin") =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = type
      ? yield* sql<PhantomApiKeyRow>`SELECT * FROM api_keys WHERE id = ${id} AND type = ${type} LIMIT 1`
      : yield* sql<PhantomApiKeyRow>`SELECT * FROM api_keys WHERE id = ${id} LIMIT 1`
    return rows[0] ?? null
  })

export const verifyContentApiKey = (secret: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomApiKeyRow>`
      SELECT * FROM api_keys WHERE type = 'content' AND secret = ${secret} LIMIT 1
    `
    return rows[0] ?? null
  })

export const listApiKeys = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomApiKeyRow>`SELECT * FROM api_keys ORDER BY created_at ASC`
  })

export const getAllSettingsMap = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomSettingRow>`SELECT * FROM settings`
    const map: Record<string, string | null> = {}
    for (const r of rows) map[r.key] = r.value
    return map
  })

export const getSettingsList = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomSettingRow>`SELECT * FROM settings ORDER BY key ASC`
  })

export const updateSettings = (entries: ReadonlyArray<{ readonly key: string; readonly value: string | null }>) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    for (const entry of entries) {
      yield* sql`
        INSERT INTO settings (id, key, value, group_name, type, created_at, updated_at)
        VALUES (${randomObjectId()}, ${entry.key}, ${entry.value}, 'site', 'string', ${now}, ${now})
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `
    }
    return yield* getSettingsList()
  })

export const getSiteContext = (siteUrl: string) =>
  Effect.gen(function*() {
    const map = yield* getAllSettingsMap()
    const parseNav = (raw: string | null | undefined): ReadonlyArray<{ readonly label: string; readonly url: string }> => {
      if (!raw) return []
      try {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) {
          return parsed
            .filter((x): x is { label: string; url: string } => typeof x?.label === "string" && typeof x?.url === "string")
            .map((x) => ({ label: x.label, url: x.url }))
        }
      } catch {
        // ignore invalid JSON
      }
      return []
    }
    const ctx: ThemeSiteContext = {
      title: map.title || "Phantom Publication",
      description: map.description || "",
      url: normalizeSiteUrl(siteUrl),
      logo: map.logo ?? null,
      icon: map.icon ?? null,
      cover_image: map.cover_image ?? null,
      accent_color: map.accent_color ?? "#FF1A75",
      locale: map.locale || "en",
      timezone: map.timezone || "Etc/UTC",
      navigation: parseNav(map.navigation),
      secondary_navigation: parseNav(map.secondary_navigation),
      twitter: map.twitter ?? null,
      facebook: map.facebook ?? null
    }
    return ctx
  })

export const notifyRoutesChanged = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const hook = yield* RouteLifecycleHook
    const published = yield* sql<{ readonly slug: string }>`
      SELECT slug FROM posts WHERE status = 'published' ORDER BY published_at DESC
    `
    const redirects = yield* sql<PhantomRedirectRow>`SELECT * FROM phantom_redirects`
    yield* hook.onPublicRoutesChanged({
      publishedPaths: ["/", ...published.map((p) => `/${p.slug}/`)],
      redirects: redirects.map((r) => ({ from: r.from_path, to: r.to_path, permanent: r.permanent === 1 }))
    })
  })

const hydrateUser = (
  row: PhantomUserRow,
  rolesMap: Map<string, PhantomRoleRow>,
  siteUrl: string,
  includePrivate = false
): PhantomAuthorApi => {
  const role = rolesMap.get(row.role_id)
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    ...(includePrivate ? { email: row.email, status: row.status, roles: role ? [role] : [] } : {}),
    profile_image: row.profile_image,
    cover_image: row.cover_image,
    bio: row.bio,
    website: row.website,
    location: row.location,
    url: `${normalizeSiteUrl(siteUrl)}/author/${row.slug}/`
  }
}

const hydrateTag = (row: PhantomTagRow, siteUrl: string, count?: number): PhantomTagApi => ({
  id: row.id,
  name: row.name,
  slug: row.slug,
  description: row.description,
  feature_image: row.feature_image,
  visibility: row.visibility,
  meta_title: row.meta_title,
  meta_description: row.meta_description,
  accent_color: row.accent_color,
  url: `${normalizeSiteUrl(siteUrl)}/tag/${row.slug}/`,
  ...(count !== undefined ? { count: { posts: count } } : {})
})

export const hydratePostRow = (row: PhantomPostRow, siteUrl: string, includePrivateAuthors = false) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const [decodedLexical, decodedHtml, decodedPlaintext] = yield* Effect.all([
      decodeTextCol(row.lexical),
      decodeTextCol(row.html),
      decodeTextCol(row.plaintext)
    ])
    const metaRows = yield* sql<PhantomPostMetaRow>`SELECT * FROM posts_meta WHERE post_id = ${row.id} LIMIT 1`
    const meta = metaRows[0]

    const tagRows = yield* sql<PhantomTagRow>`
      SELECT t.* FROM tags t
      INNER JOIN posts_tags pt ON pt.tag_id = t.id
      WHERE pt.post_id = ${row.id}
      ORDER BY pt.sort_order ASC
    `
    const tags = tagRows.map((t) => hydrateTag(t, siteUrl))

    const authorRows = yield* sql<PhantomUserRow>`
      SELECT u.* FROM users u
      INNER JOIN posts_authors pa ON pa.author_id = u.id
      WHERE pa.post_id = ${row.id}
      ORDER BY pa.sort_order ASC
    `
    const rolesRows = yield* sql<PhantomRoleRow>`SELECT * FROM roles`
    const rolesMap = new Map(rolesRows.map((r) => [r.id, r]))
    const authors = authorRows.map((u) => hydrateUser(u, rolesMap, siteUrl, includePrivateAuthors))

    const transRows = yield* sql<{ readonly group_id: string }>`
      SELECT group_id FROM phantom_post_translations WHERE post_id = ${row.id} LIMIT 1
    `

    const html = decodedHtml ?? ""
    const plaintext = decodedPlaintext ?? htmlToPlaintext(html)
    const excerpt = row.custom_excerpt || extractExcerpt(plaintext)
    let tierIds: string[] = []
    if (row.tier_ids) {
      try {
        const parsed = JSON.parse(row.tier_ids)
        if (Array.isArray(parsed)) tierIds = parsed.map(String)
      } catch {
        tierIds = []
      }
    }

    const hydrated: PhantomPostHydrated = {
      id: row.id,
      uuid: row.uuid,
      title: row.title,
      slug: row.slug,
      mobiledoc: row.mobiledoc,
      lexical: decodedLexical,
      html,
      plaintext,
      feature_image: row.feature_image,
      feature_image_alt: meta?.feature_image_alt ?? null,
      feature_image_caption: meta?.feature_image_caption ?? null,
      featured: row.featured === 1,
      type: row.type,
      status: row.status,
      locale: row.locale,
      visibility: row.visibility,
      email_recipient_filter: row.email_recipient_filter,
      custom_excerpt: row.custom_excerpt,
      excerpt,
      codeinjection_head: row.codeinjection_head,
      codeinjection_foot: row.codeinjection_foot,
      custom_template: row.custom_template,
      canonical_url: row.canonical_url,
      newsletter_id: row.newsletter_id,
      email_only: row.email_only === 1,
      tier_ids: tierIds,
      meta_title: meta?.meta_title ?? null,
      meta_description: meta?.meta_description ?? null,
      og_image: meta?.og_image ?? null,
      og_title: meta?.og_title ?? null,
      og_description: meta?.og_description ?? null,
      twitter_image: meta?.twitter_image ?? null,
      twitter_title: meta?.twitter_title ?? null,
      twitter_description: meta?.twitter_description ?? null,
      reading_time: estimateReadingTime(plaintext),
      url: `${normalizeSiteUrl(siteUrl)}/${row.slug}/`,
      created_at: row.created_at,
      updated_at: row.updated_at,
      published_at: row.published_at,
      tags,
      primary_tag: tags[0] ?? null,
      authors,
      primary_author: authors[0] ?? null,
      translation_group_id: transRows[0]?.group_id ?? null
    }
    return hydrated
  })

const ensureUniquePostSlug = (desired: string, excludeId?: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const base = slugify(desired)
    let candidate = base
    let n = 2
    for (;;) {
      const existing = excludeId
        ? yield* sql<{ readonly id: string }>`SELECT id FROM posts WHERE slug = ${candidate} AND id != ${excludeId} LIMIT 1`
        : yield* sql<{ readonly id: string }>`SELECT id FROM posts WHERE slug = ${candidate} LIMIT 1`
      if (existing.length === 0) return candidate
      candidate = `${base}-${n++}`
    }
  })

export interface UpsertPostInput {
  readonly title?: string
  readonly slug?: string
  readonly lexical?: string | null
  readonly mobiledoc?: string | null
  readonly html?: string | null
  readonly markdown?: string | null
  readonly feature_image?: string | null
  readonly feature_image_alt?: string | null
  readonly feature_image_caption?: string | null
  readonly featured?: boolean
  readonly type?: "post" | "page"
  readonly status?: "draft" | "published" | "scheduled" | "sent"
  readonly locale?: string | null
  readonly visibility?: "public" | "members" | "paid" | "tiers"
  readonly custom_excerpt?: string | null
  readonly codeinjection_head?: string | null
  readonly codeinjection_foot?: string | null
  readonly custom_template?: string | null
  readonly canonical_url?: string | null
  readonly newsletter_id?: string | null
  readonly email_only?: boolean
  readonly tier_ids?: ReadonlyArray<string>
  readonly meta_title?: string | null
  readonly meta_description?: string | null
  readonly og_image?: string | null
  readonly og_title?: string | null
  readonly og_description?: string | null
  readonly twitter_image?: string | null
  readonly twitter_title?: string | null
  readonly twitter_description?: string | null
  readonly published_at?: string | null
  readonly tags?: ReadonlyArray<string | { readonly id?: string; readonly name?: string; readonly slug?: string }>
  readonly authors?: ReadonlyArray<string | { readonly id?: string; readonly email?: string; readonly slug?: string }>
  readonly author_id?: string | null
}

const syncPostTags = (
  postId: string,
  tagsInput: ReadonlyArray<string | { readonly id?: string; readonly name?: string; readonly slug?: string }>
) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`DELETE FROM posts_tags WHERE post_id = ${postId}`
    let order = 0
    for (const item of tagsInput) {
      let tagId: string | null = null
      if (typeof item === "string") {
        const slug = slugify(item)
        const found = yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE id = ${item} OR slug = ${slug} LIMIT 1`
        if (found[0]) {
          tagId = found[0].id
        } else {
          tagId = randomObjectId()
          yield* sql`
            INSERT INTO tags (id, name, slug, visibility, created_at, updated_at)
            VALUES (${tagId}, ${item}, ${slug}, ${item.startsWith("#") ? "internal" : "public"}, ${now}, ${now})
          `
        }
      } else if (item.id) {
        const found = yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE id = ${item.id} LIMIT 1`
        tagId = found[0]?.id ?? null
      } else if (item.slug || item.name) {
        const slug = slugify(item.slug || item.name || "tag")
        const found = yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE slug = ${slug} LIMIT 1`
        if (found[0]) {
          tagId = found[0].id
        } else {
          tagId = randomObjectId()
          const name = item.name || slug
          yield* sql`
            INSERT INTO tags (id, name, slug, visibility, created_at, updated_at)
            VALUES (${tagId}, ${name}, ${slug}, ${name.startsWith("#") ? "internal" : "public"}, ${now}, ${now})
          `
        }
      }
      if (tagId) {
        yield* sql`
          INSERT INTO posts_tags (id, post_id, tag_id, sort_order)
          VALUES (${randomObjectId()}, ${postId}, ${tagId}, ${order++})
        `
      }
    }
  })

const syncPostAuthors = (
  postId: string,
  authorsInput: ReadonlyArray<string | { readonly id?: string; readonly email?: string; readonly slug?: string }> | undefined,
  fallbackAuthorId?: string | null
) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const resolvedIds: string[] = []
    if (authorsInput && authorsInput.length > 0) {
      for (const item of authorsInput) {
        if (typeof item === "string") {
          const found = yield* sql<PhantomUserRow>`SELECT * FROM users WHERE id = ${item} OR slug = ${item} OR LOWER(email) = ${item.toLowerCase()} LIMIT 1`
          if (found[0]) resolvedIds.push(found[0].id)
        } else if (item.id) {
          resolvedIds.push(item.id)
        } else if (item.slug) {
          const found = yield* sql<PhantomUserRow>`SELECT * FROM users WHERE slug = ${item.slug} LIMIT 1`
          if (found[0]) resolvedIds.push(found[0].id)
        } else if (item.email) {
          const found = yield* sql<PhantomUserRow>`SELECT * FROM users WHERE LOWER(email) = ${item.email.toLowerCase()} LIMIT 1`
          if (found[0]) resolvedIds.push(found[0].id)
        }
      }
    }
    if (resolvedIds.length === 0 && fallbackAuthorId) {
      resolvedIds.push(fallbackAuthorId)
    }
    if (resolvedIds.length === 0) {
      const first = yield* sql<PhantomUserRow>`SELECT * FROM users ORDER BY created_at ASC LIMIT 1`
      if (first[0]) resolvedIds.push(first[0].id)
    }
    if (resolvedIds.length > 0) {
      yield* sql`DELETE FROM posts_authors WHERE post_id = ${postId}`
      let order = 0
      for (const authorId of resolvedIds) {
        yield* sql`
          INSERT INTO posts_authors (id, post_id, author_id, sort_order)
          VALUES (${randomObjectId()}, ${postId}, ${authorId}, ${order++})
        `
      }
    }
  })

const syncPostSearchIndex = (post: PhantomPostHydrated) =>
  Effect.gen(function*() {
    const search = yield* SearchPort
    if (post.status === "published") {
      yield* search.upsertDocuments([
        {
          id: post.id,
          entityType: post.type,
          slug: post.slug,
          urlPath: `/${post.slug}/`,
          title: post.title,
          excerpt: post.excerpt,
          plaintext: post.plaintext,
          taxonomySlugs: post.tags.map((t) => t.slug),
          locale: post.locale,
          publishedAt: post.published_at
        }
      ])
    } else {
      yield* search.deleteDocuments([post.id])
    }
  })

export const listPosts = (opts: {
  readonly siteUrl: string
  readonly type?: "post" | "page" | "all"
  readonly status?: string
  readonly filter?: string
  readonly page?: number
  readonly limit?: number
  readonly order?: string
  readonly includePrivateAuthors?: boolean
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const clauses: string[] = []
    const params: unknown[] = []

    if (opts.type && opts.type !== "all") {
      clauses.push("p.type = ?")
      params.push(opts.type)
    }
    if (opts.status && opts.status !== "all") {
      clauses.push("p.status = ?")
      params.push(opts.status)
    }
    if (opts.filter && opts.filter.trim()) {
      const compiled = compilePostNqlToSql(opts.filter)
      clauses.push(compiled.sql)
      params.push(...compiled.params)
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : ""
    const countRows = yield* sql.unsafe<{ readonly c: number }>(
      `SELECT COUNT(*) AS c FROM posts p ${where}`,
      params
    )
    const total = countRows[0]?.c ?? 0

    const limit = opts.limit && opts.limit > 0 ? opts.limit : 15
    const page = opts.page && opts.page > 0 ? opts.page : 1
    const offset = (page - 1) * limit
    const pages = Math.max(1, Math.ceil(total / limit))

    let orderBy = "COALESCE(p.published_at, p.created_at) DESC"
    if (opts.order) {
      const [colRaw, dirRaw] = opts.order.trim().split(/\s+/)
      const allowedCols = new Set(["published_at", "created_at", "updated_at", "title", "slug"])
      if (colRaw && allowedCols.has(colRaw)) {
        const dir = dirRaw?.toUpperCase() === "ASC" ? "ASC" : "DESC"
        orderBy = `p.${colRaw} ${dir}`
      }
    }

    const rows = yield* sql.unsafe<PhantomPostRow>(
      `SELECT p.* FROM posts p ${where} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    )

    const items: PhantomPostHydrated[] = []
    for (const row of rows) {
      items.push(yield* hydratePostRow(row, opts.siteUrl, opts.includePrivateAuthors))
    }

    return {
      posts: items,
      pagination: {
        page,
        limit,
        pages,
        total,
        next: page < pages ? page + 1 : null,
        prev: page > 1 ? page - 1 : null
      }
    }
  })

export const getPostByIdOrSlug = (opts: {
  readonly id?: string
  readonly slug?: string
  readonly type?: "post" | "page"
  readonly siteUrl: string
  readonly includePrivateAuthors?: boolean
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    let rows: ReadonlyArray<PhantomPostRow> = []
    if (opts.id) {
      rows = opts.type
        ? yield* sql<PhantomPostRow>`SELECT * FROM posts WHERE id = ${opts.id} AND type = ${opts.type} LIMIT 1`
        : yield* sql<PhantomPostRow>`SELECT * FROM posts WHERE id = ${opts.id} LIMIT 1`
    } else if (opts.slug) {
      rows = opts.type
        ? yield* sql<PhantomPostRow>`SELECT * FROM posts WHERE slug = ${opts.slug} AND type = ${opts.type} LIMIT 1`
        : yield* sql<PhantomPostRow>`SELECT * FROM posts WHERE slug = ${opts.slug} LIMIT 1`
    }
    if (!rows[0]) return null
    return yield* hydratePostRow(rows[0], opts.siteUrl, opts.includePrivateAuthors)
  })

export const createPost = (input: UpsertPostInput, siteUrl: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const revisions = yield* RevisionStore
    const now = nowIso()
    const id = randomObjectId()
    const uuid = randomUuid()
    const title = input.title?.trim() || "(Untitled)"
    const slug = yield* ensureUniquePostSlug(input.slug || title)
    const type = input.type ?? "post"
    const status = input.status ?? "draft"
    const publishedAt = status === "published" ? input.published_at ?? now : input.published_at ?? null

    let lexical = input.lexical ?? null
    let html = input.html ?? null
    if (!lexical && input.markdown) {
      lexical = markdownToLexical(input.markdown)
    } else if (!lexical && html) {
      lexical = htmlToLexical(html)
    }
    if (!html && lexical) {
      const rendered = yield* Effect.promise(() => renderLexical(lexical!, { siteUrl }))
      html = rendered.html
    } else if (!html && input.mobiledoc) {
      html = renderMobiledoc(input.mobiledoc)
    }
    const finalHtml = html ?? ""
    const plaintext = htmlToPlaintext(finalHtml)

    const [encLexical, encHtml, encPlaintext] = yield* Effect.all([
      encodeTextCol("posts.lexical", lexical),
      encodeTextCol("posts.html", finalHtml),
      encodeTextCol("posts.plaintext", plaintext)
    ])

    yield* sql`
      INSERT INTO posts (
        id, uuid, title, slug, mobiledoc, lexical, html, plaintext, feature_image,
        featured, type, status, locale, visibility, email_recipient_filter, custom_excerpt,
        codeinjection_head, codeinjection_foot, custom_template, canonical_url,
        newsletter_id, email_only, tier_ids, created_at, updated_at, published_at
      )
      VALUES (
        ${id}, ${uuid}, ${title}, ${slug}, ${input.mobiledoc ?? null}, ${encLexical}, ${encHtml}, ${encPlaintext},
        ${input.feature_image ?? null}, ${input.featured ? 1 : 0}, ${type}, ${status},
        ${input.locale ?? null}, ${input.visibility ?? "public"}, 'all', ${input.custom_excerpt ?? null},
        ${input.codeinjection_head ?? null}, ${input.codeinjection_foot ?? null},
        ${input.custom_template ?? null}, ${input.canonical_url ?? null},
        ${input.newsletter_id ?? null}, ${input.email_only ? 1 : 0},
        ${input.tier_ids ? JSON.stringify(input.tier_ids) : null}, ${now}, ${now}, ${publishedAt}
      )
    `

    yield* sql`
      INSERT INTO posts_meta (
        id, post_id, og_image, og_title, og_description,
        twitter_image, twitter_title, twitter_description,
        meta_title, meta_description, feature_image_alt, feature_image_caption
      )
      VALUES (
        ${randomObjectId()}, ${id}, ${input.og_image ?? null}, ${input.og_title ?? null}, ${input.og_description ?? null},
        ${input.twitter_image ?? null}, ${input.twitter_title ?? null}, ${input.twitter_description ?? null},
        ${input.meta_title ?? null}, ${input.meta_description ?? null},
        ${input.feature_image_alt ?? null}, ${input.feature_image_caption ?? null}
      )
    `

    if (input.tags) {
      yield* syncPostTags(id, input.tags)
    }
    yield* syncPostAuthors(id, input.authors, input.author_id)

    yield* revisions.append({
      entityType: type,
      entityId: id,
      authorId: input.author_id ?? null,
      title,
      sourcePayload: lexical ?? finalHtml,
      createdAt: now
    })

    const hydrated = (yield* getPostByIdOrSlug({ id, siteUrl, includePrivateAuthors: true }))!
    yield* syncPostSearchIndex(hydrated)
    if (status === "published") {
      yield* notifyRoutesChanged()
    }
    return hydrated
  })

export const updatePost = (id: string, patch: UpsertPostInput, siteUrl: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const revisions = yield* RevisionStore
    const existing = yield* getPostByIdOrSlug({ id, siteUrl, includePrivateAuthors: true })
    if (!existing) return null

    const now = nowIso()
    const title = patch.title !== undefined ? patch.title : existing.title
    const slug = patch.slug !== undefined && patch.slug !== existing.slug
      ? yield* ensureUniquePostSlug(patch.slug, id)
      : existing.slug
    const status = patch.status ?? existing.status
    const publishedAt =
      patch.published_at !== undefined
        ? patch.published_at
        : status === "published" && !existing.published_at
          ? now
          : existing.published_at

    let lexical = patch.lexical !== undefined ? patch.lexical : existing.lexical
    let html = patch.html !== undefined ? patch.html : existing.html
    if (patch.markdown !== undefined && patch.markdown !== null) {
      lexical = markdownToLexical(patch.markdown)
      const rendered = yield* Effect.promise(() => renderLexical(lexical!, { siteUrl }))
      html = rendered.html
    } else if (patch.lexical !== undefined && patch.lexical !== null && patch.html === undefined) {
      const rendered = yield* Effect.promise(() => renderLexical(patch.lexical!, { siteUrl }))
      html = rendered.html
    } else if (patch.html !== undefined && patch.html !== null && patch.lexical === undefined) {
      lexical = htmlToLexical(patch.html)
    }
    const finalHtml = html ?? ""
    const plaintext = htmlToPlaintext(finalHtml)

    const [encLexical, encHtml, encPlaintext] = yield* Effect.all([
      encodeTextCol("posts.lexical", lexical),
      encodeTextCol("posts.html", finalHtml),
      encodeTextCol("posts.plaintext", plaintext)
    ])

    yield* sql`
      UPDATE posts SET
        title = ${title},
        slug = ${slug},
        mobiledoc = ${patch.mobiledoc !== undefined ? patch.mobiledoc : existing.mobiledoc},
        lexical = ${encLexical},
        html = ${encHtml},
        plaintext = ${encPlaintext},
        feature_image = ${patch.feature_image !== undefined ? patch.feature_image : existing.feature_image},
        featured = ${(patch.featured !== undefined ? patch.featured : existing.featured) ? 1 : 0},
        status = ${status},
        locale = ${patch.locale !== undefined ? patch.locale : existing.locale},
        visibility = ${patch.visibility ?? existing.visibility},
        custom_excerpt = ${patch.custom_excerpt !== undefined ? patch.custom_excerpt : existing.custom_excerpt},
        codeinjection_head = ${patch.codeinjection_head !== undefined ? patch.codeinjection_head : existing.codeinjection_head},
        codeinjection_foot = ${patch.codeinjection_foot !== undefined ? patch.codeinjection_foot : existing.codeinjection_foot},
        custom_template = ${patch.custom_template !== undefined ? patch.custom_template : existing.custom_template},
        canonical_url = ${patch.canonical_url !== undefined ? patch.canonical_url : existing.canonical_url},
        newsletter_id = ${patch.newsletter_id !== undefined ? patch.newsletter_id : existing.newsletter_id},
        email_only = ${(patch.email_only !== undefined ? patch.email_only : existing.email_only) ? 1 : 0},
        tier_ids = ${patch.tier_ids !== undefined ? JSON.stringify(patch.tier_ids) : JSON.stringify(existing.tier_ids)},
        updated_at = ${now},
        published_at = ${publishedAt}
      WHERE id = ${id}
    `

    yield* sql`
      INSERT INTO posts_meta (
        id, post_id, og_image, og_title, og_description,
        twitter_image, twitter_title, twitter_description,
        meta_title, meta_description, feature_image_alt, feature_image_caption
      )
      VALUES (
        ${randomObjectId()}, ${id},
        ${patch.og_image !== undefined ? patch.og_image : existing.og_image},
        ${patch.og_title !== undefined ? patch.og_title : existing.og_title},
        ${patch.og_description !== undefined ? patch.og_description : existing.og_description},
        ${patch.twitter_image !== undefined ? patch.twitter_image : existing.twitter_image},
        ${patch.twitter_title !== undefined ? patch.twitter_title : existing.twitter_title},
        ${patch.twitter_description !== undefined ? patch.twitter_description : existing.twitter_description},
        ${patch.meta_title !== undefined ? patch.meta_title : existing.meta_title},
        ${patch.meta_description !== undefined ? patch.meta_description : existing.meta_description},
        ${patch.feature_image_alt !== undefined ? patch.feature_image_alt : existing.feature_image_alt},
        ${patch.feature_image_caption !== undefined ? patch.feature_image_caption : existing.feature_image_caption}
      )
      ON CONFLICT(post_id) DO UPDATE SET
        og_image = excluded.og_image,
        og_title = excluded.og_title,
        og_description = excluded.og_description,
        twitter_image = excluded.twitter_image,
        twitter_title = excluded.twitter_title,
        twitter_description = excluded.twitter_description,
        meta_title = excluded.meta_title,
        meta_description = excluded.meta_description,
        feature_image_alt = excluded.feature_image_alt,
        feature_image_caption = excluded.feature_image_caption
    `

    if (patch.tags !== undefined) {
      yield* syncPostTags(id, patch.tags)
    }
    if (patch.authors !== undefined) {
      yield* syncPostAuthors(id, patch.authors, patch.author_id)
    }

    yield* revisions.append({
      entityType: existing.type,
      entityId: id,
      authorId: patch.author_id ?? existing.primary_author?.id ?? null,
      title,
      sourcePayload: lexical ?? finalHtml,
      createdAt: now
    })

    const updated = (yield* getPostByIdOrSlug({ id, siteUrl, includePrivateAuthors: true }))!
    yield* syncPostSearchIndex(updated)
    yield* notifyRoutesChanged()
    return updated
  })

export const deletePost = (id: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const search = yield* SearchPort
    const rows = yield* sql<{ readonly id: string }>`SELECT id FROM posts WHERE id = ${id} LIMIT 1`
    if (rows.length === 0) return false
    yield* sql`DELETE FROM posts_tags WHERE post_id = ${id}`
    yield* sql`DELETE FROM posts_authors WHERE post_id = ${id}`
    yield* sql`DELETE FROM posts_meta WHERE post_id = ${id}`
    yield* sql`DELETE FROM phantom_post_translations WHERE post_id = ${id}`
    yield* sql`DELETE FROM posts WHERE id = ${id}`
    yield* search.deleteDocuments([id])
    yield* notifyRoutesChanged()
    return true
  })

export const listTags = (siteUrl: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomTagRow & { readonly post_count: number }>`
      SELECT t.*, (SELECT COUNT(*) FROM posts_tags pt WHERE pt.tag_id = t.id) AS post_count
      FROM tags t
      ORDER BY t.name ASC
    `
    return rows.map((r) => hydrateTag(r, siteUrl, Number(r.post_count ?? 0)))
  })

export const getTagByIdOrSlug = (opts: { readonly id?: string; readonly slug?: string; readonly siteUrl: string }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = opts.id
      ? yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE id = ${opts.id} LIMIT 1`
      : opts.slug
        ? yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE slug = ${opts.slug} LIMIT 1`
        : []
    if (!rows[0]) return null
    const countRows = yield* sql<{ readonly c: number }>`SELECT COUNT(*) AS c FROM posts_tags WHERE tag_id = ${rows[0].id}`
    return hydrateTag(rows[0], opts.siteUrl, countRows[0]?.c ?? 0)
  })

export const upsertTag = (
  input: {
    readonly id?: string
    readonly name: string
    readonly slug?: string
    readonly description?: string | null
    readonly feature_image?: string | null
    readonly visibility?: string
    readonly meta_title?: string | null
    readonly meta_description?: string | null
    readonly accent_color?: string | null
  },
  siteUrl: string
) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const slug = slugify(input.slug || input.name)
    const existing = input.id
      ? (yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE id = ${input.id} LIMIT 1`)[0]
      : (yield* sql<PhantomTagRow>`SELECT * FROM tags WHERE slug = ${slug} LIMIT 1`)[0]

    if (existing) {
      yield* sql`
        UPDATE tags SET
          name = ${input.name},
          slug = ${slug},
          description = ${input.description !== undefined ? input.description : existing.description},
          feature_image = ${input.feature_image !== undefined ? input.feature_image : existing.feature_image},
          visibility = ${input.visibility ?? existing.visibility},
          meta_title = ${input.meta_title !== undefined ? input.meta_title : existing.meta_title},
          meta_description = ${input.meta_description !== undefined ? input.meta_description : existing.meta_description},
          accent_color = ${input.accent_color !== undefined ? input.accent_color : existing.accent_color},
          updated_at = ${now}
        WHERE id = ${existing.id}
      `
      return (yield* getTagByIdOrSlug({ id: existing.id, siteUrl }))!
    }

    const id = randomObjectId()
    yield* sql`
      INSERT INTO tags (
        id, name, slug, description, feature_image, visibility,
        meta_title, meta_description, accent_color, created_at, updated_at
      )
      VALUES (
        ${id}, ${input.name}, ${slug}, ${input.description ?? null}, ${input.feature_image ?? null},
        ${input.visibility ?? (input.name.startsWith("#") ? "internal" : "public")},
        ${input.meta_title ?? null}, ${input.meta_description ?? null}, ${input.accent_color ?? null},
        ${now}, ${now}
      )
    `
    return (yield* getTagByIdOrSlug({ id, siteUrl }))!
  })

export const deleteTag = (id: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* sql<{ readonly id: string }>`SELECT id FROM tags WHERE id = ${id} LIMIT 1`
    if (!existing[0]) return false
    yield* sql`DELETE FROM posts_tags WHERE tag_id = ${id}`
    yield* sql`DELETE FROM tags WHERE id = ${id}`
    return true
  })

export const listUsers = (siteUrl: string, includePrivate = false) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomUserRow>`SELECT * FROM users ORDER BY created_at ASC`
    const roles = yield* sql<PhantomRoleRow>`SELECT * FROM roles`
    const rolesMap = new Map(roles.map((r) => [r.id, r]))
    return rows.map((u) => hydrateUser(u, rolesMap, siteUrl, includePrivate))
  })

export const getUserByIdOrSlug = (opts: {
  readonly id?: string
  readonly slug?: string
  readonly siteUrl: string
  readonly includePrivate?: boolean
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = opts.id
      ? yield* sql<PhantomUserRow>`SELECT * FROM users WHERE id = ${opts.id} LIMIT 1`
      : opts.slug
        ? yield* sql<PhantomUserRow>`SELECT * FROM users WHERE slug = ${opts.slug} LIMIT 1`
        : []
    if (!rows[0]) return null
    const roles = yield* sql<PhantomRoleRow>`SELECT * FROM roles`
    const rolesMap = new Map(roles.map((r) => [r.id, r]))
    return hydrateUser(rows[0], rolesMap, opts.siteUrl, opts.includePrivate)
  })

export const listTiers = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomProductRow>`SELECT * FROM products ORDER BY created_at ASC`
  })

export const getTierById = (tierId: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomProductRow>`SELECT * FROM products WHERE id = ${tierId} OR slug = ${tierId} LIMIT 1`
    return rows[0] ?? null
  })

export const listTierBenefits = (productId?: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    if (productId) {
      return yield* sql<PhantomBenefitRow>`
        SELECT * FROM benefits WHERE product_id = ${productId} ORDER BY sort_order ASC, created_at ASC
      `
    }
    return yield* sql<PhantomBenefitRow>`SELECT * FROM benefits ORDER BY sort_order ASC, created_at ASC`
  })

export const createTier = (input: {
  readonly id?: string
  readonly name: string
  readonly slug?: string
  readonly description?: string | null
  readonly type?: "free" | "paid"
  readonly visibility?: string
  readonly monthly_price?: number | null
  readonly yearly_price?: number | null
  readonly currency?: string | null
  readonly welcome_page_url?: string | null
  readonly trial_days?: number | null
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = input.id ?? randomObjectId()
    const slug = slugify(input.slug || input.name)
    yield* sql`
      INSERT INTO products (
        id, name, slug, description, type, active, visibility,
        monthly_price, yearly_price, currency, welcome_page_url, trial_days, created_at, updated_at
      )
      VALUES (
        ${id}, ${input.name}, ${slug}, ${input.description ?? null}, ${input.type ?? "paid"},
        1, ${input.visibility ?? "public"}, ${input.monthly_price ?? null}, ${input.yearly_price ?? null},
        ${input.currency ?? "usd"}, ${input.welcome_page_url ?? null}, ${input.trial_days ?? 0}, ${now}, ${now}
      )
    `
    return (yield* sql<PhantomProductRow>`SELECT * FROM products WHERE id = ${id}`)[0]!
  })

export const getTierCatalog = (tierId: string, provider?: PaymentProvider) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = provider
      ? yield* sql<PhantomPaymentTierCatalogRow>`
          SELECT * FROM payment_tier_catalog
          WHERE tier_id = ${tierId} AND payment_provider = ${provider}
          LIMIT 1
        `
      : yield* sql<PhantomPaymentTierCatalogRow>`
          SELECT * FROM payment_tier_catalog
          WHERE tier_id = ${tierId}
          ORDER BY updated_at DESC
          LIMIT 1
        `
    return rows[0] ?? null
  })

export const listTierCatalogs = (provider?: PaymentProvider) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    if (provider) {
      return yield* sql<PhantomPaymentTierCatalogRow>`
        SELECT * FROM payment_tier_catalog WHERE payment_provider = ${provider} ORDER BY tier_id ASC
      `
    }
    return yield* sql<PhantomPaymentTierCatalogRow>`
      SELECT * FROM payment_tier_catalog ORDER BY tier_id ASC, payment_provider ASC
    `
  })

export const upsertTierCatalog = (input: {
  readonly tier_id: string
  readonly payment_provider: PaymentProvider
  readonly external_product_id: string
  readonly external_price_monthly_id?: string | null
  readonly external_price_yearly_id?: string | null
  readonly tax_category?: string | null
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`
      INSERT INTO payment_tier_catalog (
        tier_id, payment_provider, external_product_id,
        external_price_monthly_id, external_price_yearly_id, tax_category,
        created_at, updated_at
      )
      VALUES (
        ${input.tier_id}, ${input.payment_provider}, ${input.external_product_id},
        ${input.external_price_monthly_id ?? null}, ${input.external_price_yearly_id ?? null},
        ${input.tax_category ?? null}, ${now}, ${now}
      )
      ON CONFLICT(tier_id, payment_provider) DO UPDATE SET
        external_product_id = excluded.external_product_id,
        external_price_monthly_id = excluded.external_price_monthly_id,
        external_price_yearly_id = excluded.external_price_yearly_id,
        tax_category = excluded.tax_category,
        updated_at = excluded.updated_at
    `
    return (yield* getTierCatalog(input.tier_id, input.payment_provider))!
  })

export const listOffers = (opts?: { readonly status?: "active" | "archived"; readonly tierId?: string }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    if (opts?.status && opts?.tierId) {
      return yield* sql<PhantomOfferRow>`
        SELECT * FROM offers WHERE status = ${opts.status} AND tier_id = ${opts.tierId} ORDER BY created_at DESC
      `
    }
    if (opts?.status) {
      return yield* sql<PhantomOfferRow>`
        SELECT * FROM offers WHERE status = ${opts.status} ORDER BY created_at DESC
      `
    }
    if (opts?.tierId) {
      return yield* sql<PhantomOfferRow>`
        SELECT * FROM offers WHERE tier_id = ${opts.tierId} ORDER BY created_at DESC
      `
    }
    return yield* sql<PhantomOfferRow>`SELECT * FROM offers ORDER BY created_at DESC`
  })

export const getOfferById = (idOrCode: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomOfferRow>`
      SELECT * FROM offers WHERE id = ${idOrCode} OR LOWER(code) = ${idOrCode.toLowerCase()} LIMIT 1
    `
    return rows[0] ?? null
  })

export const upsertOffer = (input: {
  readonly id?: string
  readonly name: string
  readonly code: string
  readonly tier_id: string
  readonly payment_provider?: PaymentProvider
  readonly external_discount_id?: string | null
  readonly cadence?: "month" | "year"
  readonly currency?: string | null
  readonly discount_type?: "percent" | "fixed" | "trial"
  readonly discount_amount?: number
  readonly duration?: "once" | "repeating" | "forever" | "trial"
  readonly duration_in_months?: number | null
  readonly display_title?: string | null
  readonly display_description?: string | null
  readonly status?: "active" | "archived"
  readonly redemption_count?: number
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = input.id ?? randomObjectId()
    yield* sql`
      INSERT INTO offers (
        id, name, code, tier_id, payment_provider, external_discount_id,
        cadence, currency, discount_type, discount_amount, duration, duration_in_months,
        display_title, display_description, status, redemption_count, created_at, updated_at
      )
      VALUES (
        ${id}, ${input.name}, ${input.code}, ${input.tier_id},
        ${input.payment_provider ?? "stripe"}, ${input.external_discount_id ?? null},
        ${input.cadence ?? "month"}, ${input.currency ?? null},
        ${input.discount_type ?? "percent"}, ${input.discount_amount ?? 0},
        ${input.duration ?? "once"}, ${input.duration_in_months ?? null},
        ${input.display_title ?? null}, ${input.display_description ?? null},
        ${input.status ?? "active"}, ${input.redemption_count ?? 0}, ${now}, ${now}
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        code = excluded.code,
        tier_id = excluded.tier_id,
        payment_provider = excluded.payment_provider,
        external_discount_id = excluded.external_discount_id,
        cadence = excluded.cadence,
        currency = excluded.currency,
        discount_type = excluded.discount_type,
        discount_amount = excluded.discount_amount,
        duration = excluded.duration,
        duration_in_months = excluded.duration_in_months,
        display_title = excluded.display_title,
        display_description = excluded.display_description,
        status = excluded.status,
        redemption_count = excluded.redemption_count,
        updated_at = excluded.updated_at
    `
    return (yield* sql<PhantomOfferRow>`SELECT * FROM offers WHERE id = ${id} LIMIT 1`)[0]!
  })

export const listMemberSubscriptions = (memberId: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomMemberSubscriptionRow>`
      SELECT * FROM member_subscriptions WHERE member_id = ${memberId} ORDER BY updated_at DESC
    `
  })

export const getMemberSubscriptionByIdOrExternal = (idOrExternalId: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PhantomMemberSubscriptionRow>`
      SELECT * FROM member_subscriptions
      WHERE id = ${idOrExternalId} OR external_subscription_id = ${idOrExternalId}
      LIMIT 1
    `
    return rows[0] ?? null
  })

export const upsertMemberSubscription = (input: {
  readonly id?: string
  readonly member_id: string
  readonly payment_provider: PaymentProvider
  readonly external_subscription_id: string
  readonly external_customer_id: string
  readonly external_price_id?: string | null
  readonly tier_id?: string | null
  readonly status: PhantomMemberSubscriptionRow["status"]
  readonly cancel_at_period_end?: boolean | number
  readonly current_period_start?: string | null
  readonly current_period_end?: string | null
  readonly trial_start_at?: string | null
  readonly trial_end_at?: string | null
  readonly plan_amount?: number
  readonly plan_currency?: string
  readonly plan_interval?: "month" | "year"
  readonly card_last4?: string | null
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = input.id ?? randomObjectId()
    const cancelFlag = input.cancel_at_period_end === true || input.cancel_at_period_end === 1 ? 1 : 0
    yield* sql`
      INSERT INTO member_subscriptions (
        id, member_id, payment_provider, external_subscription_id, external_customer_id,
        external_price_id, tier_id, status, cancel_at_period_end,
        current_period_start, current_period_end, trial_start_at, trial_end_at,
        plan_amount, plan_currency, plan_interval, card_last4, updated_at
      )
      VALUES (
        ${id}, ${input.member_id}, ${input.payment_provider}, ${input.external_subscription_id},
        ${input.external_customer_id}, ${input.external_price_id ?? null}, ${input.tier_id ?? null},
        ${input.status}, ${cancelFlag}, ${input.current_period_start ?? null}, ${input.current_period_end ?? null},
        ${input.trial_start_at ?? null}, ${input.trial_end_at ?? null},
        ${input.plan_amount ?? 0}, ${(input.plan_currency ?? "usd").toLowerCase()},
        ${input.plan_interval ?? "month"}, ${input.card_last4 ?? null}, ${now}
      )
      ON CONFLICT(payment_provider, external_subscription_id) DO UPDATE SET
        member_id = excluded.member_id,
        external_customer_id = excluded.external_customer_id,
        external_price_id = excluded.external_price_id,
        tier_id = excluded.tier_id,
        status = excluded.status,
        cancel_at_period_end = excluded.cancel_at_period_end,
        current_period_start = excluded.current_period_start,
        current_period_end = excluded.current_period_end,
        trial_start_at = excluded.trial_start_at,
        trial_end_at = excluded.trial_end_at,
        plan_amount = excluded.plan_amount,
        plan_currency = excluded.plan_currency,
        plan_interval = excluded.plan_interval,
        card_last4 = excluded.card_last4,
        updated_at = excluded.updated_at
    `
    return (yield* sql<PhantomMemberSubscriptionRow>`
      SELECT * FROM member_subscriptions
      WHERE payment_provider = ${input.payment_provider}
        AND external_subscription_id = ${input.external_subscription_id}
      LIMIT 1
    `)[0]!
  })

export const recordMemberFeedback = (input: {
  readonly member_id: string
  readonly post_id: string
  readonly score: 0 | 1
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = randomObjectId()
    yield* sql`
      INSERT INTO member_feedback (id, member_id, post_id, score, created_at, updated_at)
      VALUES (${id}, ${input.member_id}, ${input.post_id}, ${input.score}, ${now}, ${now})
      ON CONFLICT(member_id, post_id) DO UPDATE SET
        score = excluded.score,
        updated_at = excluded.updated_at
    `
    return (yield* sql<PhantomMemberFeedbackRow>`
      SELECT * FROM member_feedback WHERE member_id = ${input.member_id} AND post_id = ${input.post_id} LIMIT 1
    `)[0]!
  })

export const listNewsletters = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomNewsletterRow>`SELECT * FROM newsletters ORDER BY sort_order ASC, created_at ASC`
  })

export const createNewsletter = (input: {
  readonly name: string
  readonly description?: string | null
  readonly sender_name?: string | null
  readonly sender_email?: string | null
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = randomObjectId()
    const slug = slugify(input.name)
    yield* sql`
      INSERT INTO newsletters (
        id, uuid, name, description, slug, sender_name, sender_email,
        status, visibility, subscribe_on_signup, sort_order, created_at, updated_at
      )
      VALUES (
        ${id}, ${randomUuid()}, ${input.name}, ${input.description ?? null}, ${slug},
        ${input.sender_name ?? input.name}, ${input.sender_email ?? null},
        'active', 'members', 1, 0, ${now}, ${now}
      )
    `
    return (yield* sql<PhantomNewsletterRow>`SELECT * FROM newsletters WHERE id = ${id}`)[0]!
  })

export const listSnippets = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomSnippetRow>`SELECT * FROM snippets ORDER BY name ASC`
  })

export const createSnippet = (input: { readonly name: string; readonly lexical?: string | null; readonly mobiledoc?: string | null }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = randomObjectId()
    yield* sql`
      INSERT INTO snippets (id, name, mobiledoc, lexical, created_at, updated_at)
      VALUES (${id}, ${input.name}, ${input.mobiledoc ?? null}, ${input.lexical ?? null}, ${now}, ${now})
    `
    return (yield* sql<PhantomSnippetRow>`SELECT * FROM snippets WHERE id = ${id}`)[0]!
  })

export const deleteSnippet = (id: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM snippets WHERE id = ${id}`
  })

export const listWebhooks = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomWebhookRow>`SELECT * FROM webhooks ORDER BY created_at DESC`
  })

export const createWebhook = (input: {
  readonly event: string
  readonly target_url: string
  readonly name?: string | null
  readonly secret?: string | null
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    const id = randomObjectId()
    yield* sql`
      INSERT INTO webhooks (id, event, target_url, name, secret, status, created_at, updated_at)
      VALUES (${id}, ${input.event}, ${input.target_url}, ${input.name ?? null}, ${input.secret ?? null}, 'available', ${now}, ${now})
    `
    return (yield* sql<PhantomWebhookRow>`SELECT * FROM webhooks WHERE id = ${id}`)[0]!
  })

export const deleteWebhook = (id: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM webhooks WHERE id = ${id}`
  })

export const listRedirects = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomRedirectRow>`SELECT * FROM phantom_redirects ORDER BY created_at ASC`
  })

export const replaceRedirects = (
  entries: ReadonlyArray<{ readonly from: string; readonly to: string; readonly permanent?: boolean }>
) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`DELETE FROM phantom_redirects`
    for (const r of entries) {
      yield* sql`
        INSERT INTO phantom_redirects (id, from_path, to_path, permanent, created_at)
        VALUES (${randomObjectId()}, ${r.from}, ${r.to}, ${r.permanent === false ? 0 : 1}, ${now})
      `
    }
    yield* notifyRoutesChanged()
    return yield* listRedirects()
  })

export const listTranslationGroups = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ readonly group_id: string; readonly locale: string; readonly post_id: string }>`
      SELECT group_id, locale, post_id FROM phantom_post_translations ORDER BY group_id ASC, locale ASC
    `
    const map = new Map<string, Record<string, string>>()
    for (const r of rows) {
      const locales = map.get(r.group_id) ?? {}
      locales[r.locale] = r.post_id
      map.set(r.group_id, locales)
    }
    return [...map.entries()].map(([groupId, locales]) => ({ groupId, locales }))
  })

export const linkPostTranslation = (input: { readonly groupId: string; readonly locale: string; readonly postId: string }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`DELETE FROM phantom_post_translations WHERE post_id = ${input.postId}`
    yield* sql`
      INSERT INTO phantom_post_translations (id, group_id, locale, post_id, created_at)
      VALUES (${randomObjectId()}, ${input.groupId}, ${input.locale}, ${input.postId}, ${now})
      ON CONFLICT(group_id, locale) DO UPDATE SET post_id = excluded.post_id
    `
    yield* sql`UPDATE posts SET locale = ${input.locale} WHERE id = ${input.postId}`
  })

export const getRoutesYaml = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<{ readonly yaml: string }>`SELECT yaml FROM phantom_routes WHERE id = 'default' LIMIT 1`
    return rows[0]?.yaml ?? DEFAULT_ROUTES_YAML
  })

export const putRoutesYaml = (yaml: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`
      INSERT INTO phantom_routes (id, yaml, updated_at)
      VALUES ('default', ${yaml}, ${now})
      ON CONFLICT(id) DO UPDATE SET yaml = excluded.yaml, updated_at = excluded.updated_at
    `
    yield* notifyRoutesChanged()
  })

export const listThemes = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* seedStarterThemes()
    const rows = yield* sql<PhantomThemeRow>`SELECT * FROM phantom_themes ORDER BY active DESC, name ASC`
    return rows.map((r) => {
      const files = JSON.parse(r.files_json) as Record<string, string>
      const pkg = JSON.parse(r.package_json) as Record<string, unknown>
      const validation = r.validation_json ? (JSON.parse(r.validation_json) as ReturnType<typeof validateTheme>) : validateTheme(files)
      return {
        name: r.name,
        version: r.version,
        active: r.active === 1,
        isBuiltin: r.is_builtin === 1,
        package: pkg,
        templates: validation.templates,
        warnings: validation.warnings,
        errors: validation.errors,
        files
      }
    })
  })

export const getActiveTheme = () =>
  Effect.gen(function*() {
    const themes = yield* listThemes()
    return themes.find((t) => t.active) ?? themes[0]!
  })

export const activateTheme = (name: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* seedStarterThemes()
    const rows = yield* sql<PhantomThemeRow>`SELECT * FROM phantom_themes WHERE LOWER(name) = ${name.toLowerCase()} LIMIT 1`
    const target = rows[0]
    if (!target) return null
    const now = nowIso()
    yield* sql`UPDATE phantom_themes SET active = 0`
    yield* sql`UPDATE phantom_themes SET active = 1, updated_at = ${now} WHERE name = ${target.name}`
    yield* updateSettings([{ key: "active_theme", value: target.name }])
    const themes = yield* listThemes()
    return themes.find((t) => t.name === target.name) ?? null
  })

export const uploadThemeZip = (zipBytes: Uint8Array, fallbackName?: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const unzipped = unzipSync(zipBytes)
    const rawFiles: Record<string, string> = {}
    const dec = new TextDecoder()

    // Detect single top-level directory prefix inside zip (standard Ghost theme zip packaging).
    const paths = Object.keys(unzipped).filter((p) => !p.endsWith("/") && !p.startsWith("__MACOSX/"))
    const firstParts = new Set(paths.map((p) => p.split("/")[0]))
    const stripPrefix =
      firstParts.size === 1 && paths.every((p) => p.includes("/")) ? `${[...firstParts][0]}/` : ""

    for (const p of paths) {
      const rel = stripPrefix && p.startsWith(stripPrefix) ? p.slice(stripPrefix.length) : p
      if (!rel || rel.includes("..")) continue
      rawFiles[rel] = dec.decode(unzipped[p]!)
    }

    const report = validateTheme(rawFiles)
    if (!report.valid) {
      return { ok: false as const, report }
    }

    const pkg = report.packageJson ?? {}
    const name =
      (typeof pkg.name === "string" && pkg.name.trim()) ||
      (fallbackName ? slugify(fallbackName.replace(/\.zip$/i, "")) : `theme-${randomHex(4)}`)
    const version = typeof pkg.version === "string" ? pkg.version : "1.0.0"
    const now = nowIso()

    yield* sql`
      INSERT INTO phantom_themes (
        name, version, active, is_builtin, files_json, package_json, validation_json, created_at, updated_at
      )
      VALUES (
        ${name}, ${version}, 0, 0,
        ${JSON.stringify(rawFiles)}, ${rawFiles["package.json"] ?? "{}"},
        ${JSON.stringify(report)}, ${now}, ${now}
      )
      ON CONFLICT(name) DO UPDATE SET
        version = excluded.version,
        files_json = excluded.files_json,
        package_json = excluded.package_json,
        validation_json = excluded.validation_json,
        updated_at = excluded.updated_at
    `

    return {
      ok: true as const,
      theme: {
        name,
        version,
        active: false,
        package: pkg,
        templates: report.templates,
        warnings: report.warnings,
        errors: report.errors
      },
      report
    }
  })

export const uploadMedia = (input: {
  readonly filename: string
  readonly mimeType: string
  readonly bytes: Uint8Array
  readonly altText?: string | null
  readonly caption?: string | null
}) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const blobs = yield* BlobStore
    const now = nowIso()
    const id = randomObjectId()
    const safeName = input.filename.replace(/[^a-zA-Z0-9._-]/g, "-") || "upload.bin"
    const storageKey = `content/images/${now.slice(0, 7)}/${id}-${safeName}`
    const sha = yield* Effect.promise(() => sha256Hex(input.bytes))
    const stored = yield* blobs.put(storageKey, input.bytes, {
      contentType: input.mimeType,
      cacheControl: "public, max-age=31536000, immutable"
    })
    yield* sql`
      INSERT INTO phantom_media (
        id, storage_key, public_url, filename, mime_type, byte_size, width, height, alt_text, caption, sha256, created_at
      )
      VALUES (
        ${id}, ${storageKey}, ${stored.publicUrl}, ${safeName}, ${input.mimeType}, ${stored.byteSize},
        NULL, NULL, ${input.altText ?? null}, ${input.caption ?? null}, ${sha}, ${now}
      )
    `
    return (yield* sql<PhantomMediaRow>`SELECT * FROM phantom_media WHERE id = ${id}`)[0]!
  })

export const listMedia = (limit = 50, offset = 0) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    return yield* sql<PhantomMediaRow>`
      SELECT * FROM phantom_media ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}
    `
  })

export const searchReplaceUrls = (input: { readonly fromUrl: string; readonly toUrl: string; readonly dryRun?: boolean }) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const { fromUrl, toUrl, dryRun } = input
    if (!fromUrl || fromUrl === toUrl) return { replacements: 0, tablesTouched: [] as ReadonlyArray<string> }

    let replacements = 0
    const touched = new Set<string>()
    const replaceStr = (val: string | null): { readonly next: string | null; readonly n: number } => {
      if (!val || !val.includes(fromUrl)) return { next: val, n: 0 }
      const parts = val.split(fromUrl)
      return { next: parts.join(toUrl), n: parts.length - 1 }
    }

    const postRows = yield* sql<PhantomPostRow>`SELECT * FROM posts`
    for (const p of postRows) {
      const decLex = yield* decodeTextCol(p.lexical)
      const decHtml = yield* decodeTextCol(p.html)
      const lexRes = decLex ? rewriteLexicalUrls(decLex, fromUrl, toUrl) : { result: null, count: 0 }
      const htmlRes = replaceStr(decHtml)
      const imgRes = replaceStr(p.feature_image)
      const canonRes = replaceStr(p.canonical_url)
      const totalRow = lexRes.count + htmlRes.n + imgRes.n + canonRes.n
      if (totalRow > 0) {
        replacements += totalRow
        touched.add("posts")
        if (!dryRun) {
          const encLex = yield* encodeTextCol("posts.lexical", lexRes.result)
          const encHtml = yield* encodeTextCol("posts.html", htmlRes.next)
          yield* sql`
            UPDATE posts SET
              lexical = ${encLex},
              html = ${encHtml},
              feature_image = ${imgRes.next},
              canonical_url = ${canonRes.next},
              updated_at = ${nowIso()}
            WHERE id = ${p.id}
          `
        }
      }
    }

    const settingRows = yield* sql<PhantomSettingRow>`SELECT * FROM settings`
    for (const s of settingRows) {
      const res = replaceStr(s.value)
      if (res.n > 0) {
        replacements += res.n
        touched.add("settings")
        if (!dryRun) {
          yield* sql`UPDATE settings SET value = ${res.next}, updated_at = ${nowIso()} WHERE id = ${s.id}`
        }
      }
    }

    const mediaRows = yield* sql<PhantomMediaRow>`SELECT * FROM phantom_media`
    for (const m of mediaRows) {
      const res = replaceStr(m.public_url)
      if (res.n > 0) {
        replacements += res.n
        touched.add("phantom_media")
        if (!dryRun) {
          yield* sql`UPDATE phantom_media SET public_url = ${res.next!} WHERE id = ${m.id}`
        }
      }
    }

    return { replacements, tablesTouched: [...touched] }
  })

export const exportSiteJson = (siteUrl: string) =>
  Effect.gen(function*() {
    const [
      postsRes,
      tags,
      users,
      settings,
      tiers,
      benefits,
      catalogs,
      offers,
      newsletters,
      snippets,
      redirects,
      translations,
      routesYaml
    ] = yield* Effect.all([
      listPosts({ siteUrl, type: "all", status: "all", limit: 10000, includePrivateAuthors: true }),
      listTags(siteUrl),
      listUsers(siteUrl, true),
      getSettingsList(),
      listTiers(),
      listTierBenefits(),
      listTierCatalogs(),
      listOffers(),
      listNewsletters(),
      listSnippets(),
      listRedirects(),
      listTranslationGroups(),
      getRoutesYaml()
    ])

    const benefitsByProduct = new Map<string, Array<PhantomBenefitRow>>()
    for (const b of benefits) {
      const list = benefitsByProduct.get(b.product_id) ?? []
      list.push(b)
      benefitsByProduct.set(b.product_id, list)
    }

    const stripeCatalogByTier = new Map<string, PhantomPaymentTierCatalogRow>()
    for (const c of catalogs) {
      if (c.payment_provider === "stripe") {
        stripeCatalogByTier.set(c.tier_id, c)
      }
    }

    const exportedProducts = tiers.map((tier) => {
      const stripeCat = stripeCatalogByTier.get(tier.id)
      const tierBenefits = (benefitsByProduct.get(tier.id) ?? []).map((b) => b.name)
      return {
        ...tier,
        trial_days: tier.trial_days ?? 0,
        benefits: tierBenefits,
        ...(stripeCat
          ? {
              monthly_price_id: stripeCat.external_price_monthly_id,
              yearly_price_id: stripeCat.external_price_yearly_id
            }
          : {})
      }
    })

    const stripeProducts: Array<{
      readonly id: string
      readonly product_id: string
      readonly stripe_product_id: string
    }> = []
    const stripePrices: Array<{
      readonly id: string
      readonly stripe_price_id: string
      readonly stripe_product_id: string
      readonly active: boolean
      readonly nickname: string
      readonly currency: string
      readonly amount: number
      readonly type: "recurring"
      readonly interval: "month" | "year"
    }> = []

    for (const tier of tiers) {
      const stripeCat = stripeCatalogByTier.get(tier.id)
      if (!stripeCat) continue
      stripeProducts.push({
        id: `sp_${tier.id}`,
        product_id: tier.id,
        stripe_product_id: stripeCat.external_product_id
      })
      const currency = (tier.currency ?? "usd").toLowerCase()
      if (stripeCat.external_price_monthly_id && tier.monthly_price !== null) {
        stripePrices.push({
          id: `spr_${tier.id}_month`,
          stripe_price_id: stripeCat.external_price_monthly_id,
          stripe_product_id: stripeCat.external_product_id,
          active: true,
          nickname: "Monthly",
          currency,
          amount: tier.monthly_price,
          type: "recurring",
          interval: "month"
        })
      }
      if (stripeCat.external_price_yearly_id && tier.yearly_price !== null) {
        stripePrices.push({
          id: `spr_${tier.id}_year`,
          stripe_price_id: stripeCat.external_price_yearly_id,
          stripe_product_id: stripeCat.external_product_id,
          active: true,
          nickname: "Yearly",
          currency,
          amount: tier.yearly_price,
          type: "recurring",
          interval: "year"
        })
      }
    }

    const exportedOffers = offers.map((o) => ({
      id: o.id,
      name: o.name,
      code: o.code,
      product_id: o.tier_id,
      ...(o.payment_provider === "stripe" ? { stripe_coupon_id: o.external_discount_id } : {}),
      payment_provider: o.payment_provider,
      external_discount_id: o.external_discount_id,
      interval: o.cadence,
      currency: o.currency,
      discount_type: o.discount_type,
      discount_amount: o.discount_amount,
      duration: o.duration,
      duration_in_months: o.duration_in_months,
      portal_title: o.display_title,
      portal_description: o.display_description,
      status: o.status,
      redemption_count: o.redemption_count,
      created_at: o.created_at,
      updated_at: o.updated_at
    }))

    return {
      db: [
        {
          meta: {
            exported_on: Date.now(),
            version: "6.80.0"
          },
          data: {
            posts: postsRes.posts,
            tags,
            users,
            settings,
            products: exportedProducts,
            offers: exportedOffers,
            ...(stripeProducts.length > 0
              ? {
                  stripe_products: stripeProducts,
                  stripe_prices: stripePrices
                }
              : {}),
            newsletters,
            snippets,
            redirects,
            translations,
            routes_yaml: routesYaml
          }
        }
      ]
    }
  })

export { getStarterTheme }

import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, normalize, resolve } from "node:path"
import { randomUUID } from "node:crypto"
import { Effect, Layer } from "effect"
import { SqlClient } from "effect/sql"
import {
  AudiencePort,
  BlobStore,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  PortError,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  SubscriberPort,
  TextColumnCodec,
  type AudienceMemberRecord,
  type CanonicalComment,
  type CommentModerationStatus,
  type RevisionEntry,
  type SearchDocument,
  type SearchHit,
  type SubscriberRecord
} from "@spookysh/core/ports"
import {
  makeBunSqliteClientLayer,
  type BunSqliteClientConfig
} from "./bun-sqlite-client.ts"

export {
  makeBunSqliteClientEffect,
  makeBunSqliteClientLayer,
  type BunSqliteClientConfig
} from "./bun-sqlite-client.ts"

const textDecoder = new TextDecoder()

function mapSqlError(err: unknown, context: string): PortError {
  const causeMsg =
    err && typeof err === "object" && "reason" in err && (err as { reason?: { cause?: unknown } }).reason?.cause
      ? String((err as { reason: { cause: unknown } }).reason.cause)
      : err instanceof Error
        ? err.message
        : String(err)
  const kind = /UNIQUE constraint failed/i.test(causeMsg) ? "CONFLICT" : "IO_ERROR"
  return new PortError({ kind, message: `${context}: ${causeMsg}` })
}

async function readStreamBytes(input: Uint8Array | ReadableStream<Uint8Array>): Promise<Uint8Array> {
  if (input instanceof Uint8Array) return input
  const reader = input.getReader()
  const chunks: Array<Uint8Array> = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      total += value.byteLength
    }
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return merged
}

function safeResolveUnder(rootDir: string, key: string): string {
  const root = resolve(rootDir)
  const cleaned = normalize(key).replace(/^(\.\.(\/|\\|$))+/, "").replace(/^\/+/, "")
  const target = resolve(root, cleaned)
  if (target !== root && !target.startsWith(`${root}/`) && !target.startsWith(`${root}\\`)) {
    throw new Error(`Blob key escapes root directory: ${key}`)
  }
  return target
}

// ---- 1. PlainTextColumnCodecLive ----

export const PlainTextColumnCodecLive: Layer.Layer<TextColumnCodec> = Layer.succeed(TextColumnCodec, {
  encode: (_namespace, utf8) => Effect.succeed(utf8),
  decode: (raw) => {
    if (raw === null) return Effect.succeed(null)
    if (typeof raw === "string") return Effect.succeed(raw)
    return Effect.succeed(textDecoder.decode(raw))
  }
})

// ---- 2. SqliteRevisionStoreLive ----

export const SqliteRevisionStoreLive: Layer.Layer<RevisionStore, PortError, SqlClient.SqlClient> =
  Layer.effect(
    RevisionStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE IF NOT EXISTS entity_revisions (
          revision_id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          author_id TEXT,
          title TEXT NOT NULL,
          source_payload TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_entity_revisions_lookup
          ON entity_revisions(entity_type, entity_id, created_at DESC);
      `).pipe(Effect.mapError((e) => mapSqlError(e, "init entity_revisions")))

      return {
        append: (entry) =>
          Effect.gen(function* () {
            const revisionId = randomUUID()
            yield* sql`
              INSERT INTO entity_revisions (revision_id, entity_type, entity_id, author_id, title, source_payload, created_at)
              VALUES (${revisionId}, ${entry.entityType}, ${entry.entityId}, ${entry.authorId}, ${entry.title}, ${entry.sourcePayload}, ${entry.createdAt})
            `.pipe(Effect.mapError((e) => mapSqlError(e, "RevisionStore.append")))
            return { ...entry, revisionId }
          }),
        list: (entityType, entityId, limit) =>
          sql<{
            revision_id: string
            entity_type: string
            entity_id: string
            author_id: string | null
            title: string
            created_at: string
          }>`
            SELECT revision_id, entity_type, entity_id, author_id, title, created_at
            FROM entity_revisions
            WHERE entity_type = ${entityType} AND entity_id = ${entityId}
            ORDER BY created_at DESC, rowid DESC
            LIMIT ${limit}
          `.pipe(
            Effect.map((rows) =>
              rows.map((r) => ({
                revisionId: r.revision_id,
                entityType: r.entity_type,
                entityId: r.entity_id,
                authorId: r.author_id,
                title: r.title,
                createdAt: r.created_at
              }))
            ),
            Effect.mapError((e) => mapSqlError(e, "RevisionStore.list"))
          ),
        get: (entityType, entityId, revisionId) =>
          Effect.gen(function* () {
            const rows = yield* sql<{
              revision_id: string
              entity_type: string
              entity_id: string
              author_id: string | null
              title: string
              source_payload: string
              created_at: string
            }>`
              SELECT revision_id, entity_type, entity_id, author_id, title, source_payload, created_at
              FROM entity_revisions
              WHERE entity_type = ${entityType} AND entity_id = ${entityId} AND revision_id = ${revisionId}
              LIMIT 1
            `.pipe(Effect.mapError((e) => mapSqlError(e, "RevisionStore.get")))
            const r = rows[0]
            if (!r) {
              return yield* new PortError({
                kind: "NOT_FOUND",
                message: `Revision ${revisionId} not found for ${entityType}/${entityId}`
              })
            }
            const entry: RevisionEntry = {
              revisionId: r.revision_id,
              entityType: r.entity_type,
              entityId: r.entity_id,
              authorId: r.author_id,
              title: r.title,
              sourcePayload: r.source_payload,
              createdAt: r.created_at
            }
            return entry
          })
      }
    })
  )

// ---- 3. LocalFsBlobStoreLive ----

export interface LocalFsBlobStoreOptions {
  readonly baseDir: string
  readonly publicUrlPrefix?: string
}

export function makeLocalFsBlobStoreLayer(opts: LocalFsBlobStoreOptions): Layer.Layer<BlobStore> {
  const baseDir = resolve(opts.baseDir)
  const publicPrefix = (opts.publicUrlPrefix ?? "/media").replace(/\/+$/, "")

  return Layer.succeed(BlobStore, {
    put: (key, bytes, putOpts) =>
      Effect.tryPromise({
        try: async () => {
          const targetPath = safeResolveUnder(baseDir, key)
          const metaPath = `${targetPath}.spooky-meta.json`
          const data = await readStreamBytes(bytes)
          await mkdir(dirname(targetPath), { recursive: true })
          await writeFile(targetPath, data)
          await writeFile(
            metaPath,
            JSON.stringify({
              contentType: putOpts.contentType,
              cacheControl: putOpts.cacheControl ?? null,
              byteSize: data.byteLength
            })
          )
          const cleanKey = key.replace(/^\/+/, "")
          return {
            publicUrl: `${publicPrefix}/${cleanKey}`,
            byteSize: data.byteLength
          }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `LocalFsBlobStore.put(${key}): ${err instanceof Error ? err.message : String(err)}`
          })
      }),
    get: (key) =>
      Effect.tryPromise({
        try: async () => {
          const targetPath = safeResolveUnder(baseDir, key)
          const metaPath = `${targetPath}.spooky-meta.json`
          let data: Buffer
          try {
            data = await readFile(targetPath)
          } catch (err) {
            if ((err as NodeJS.ErrnoException).code === "ENOENT") return null
            throw err
          }
          let contentType = "application/octet-stream"
          try {
            const meta = JSON.parse(await readFile(metaPath, "utf8")) as { contentType?: string }
            if (typeof meta.contentType === "string") contentType = meta.contentType
          } catch {
            // Optional metadata sidecar
          }
          const copy = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(copy))
              controller.close()
            }
          })
          return {
            stream,
            contentType,
            byteSize: data.byteLength
          }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `LocalFsBlobStore.get(${key}): ${err instanceof Error ? err.message : String(err)}`
          })
      }),
    delete: (key) =>
      Effect.tryPromise({
        try: async () => {
          const targetPath = safeResolveUnder(baseDir, key)
          await rm(targetPath, { force: true })
          await rm(`${targetPath}.spooky-meta.json`, { force: true })
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `LocalFsBlobStore.delete(${key}): ${err instanceof Error ? err.message : String(err)}`
          })
      })
  })
}

export const LocalFsBlobStoreLive = (opts: LocalFsBlobStoreOptions) => makeLocalFsBlobStoreLayer(opts)

// ---- 4. SqliteKvStoreLive ----

export const SqliteKvStoreLive: Layer.Layer<KvStore, PortError, SqlClient.SqlClient> = Layer.effect(
  KvStore,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe(`
      CREATE TABLE IF NOT EXISTS spooky_kv (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL,
        expires_at INTEGER
      );
    `).pipe(Effect.mapError((e) => mapSqlError(e, "init spooky_kv")))

    return {
      get: (key) =>
        Effect.gen(function* () {
          const rows = yield* sql<{ value: string; expires_at: number | null }>`
            SELECT value, expires_at FROM spooky_kv WHERE key = ${key} LIMIT 1
          `.pipe(Effect.mapError((e) => mapSqlError(e, "KvStore.get")))
          const row = rows[0]
          if (!row) return null
          if (row.expires_at !== null && row.expires_at <= Date.now()) {
            yield* sql`DELETE FROM spooky_kv WHERE key = ${key}`.pipe(
              Effect.mapError((e) => mapSqlError(e, "KvStore.expire"))
            )
            return null
          }
          return row.value
        }),
      set: (key, value, ttlSeconds) => {
        const expiresAt = ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : null
        return sql`
          INSERT INTO spooky_kv (key, value, expires_at)
          VALUES (${key}, ${value}, ${expiresAt})
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at
        `.pipe(
          Effect.asVoid,
          Effect.mapError((e) => mapSqlError(e, "KvStore.set"))
        )
      },
      delete: (key) =>
        sql`DELETE FROM spooky_kv WHERE key = ${key}`.pipe(
          Effect.asVoid,
          Effect.mapError((e) => mapSqlError(e, "KvStore.delete"))
        )
    }
  })
)

// ---- 5. SqliteFts5SearchPortLive ----

function buildFts5Query(raw: string): string {
  const tokens = raw
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/["'*^():-]/g, "").trim())
    .filter(Boolean)
  if (tokens.length === 0) return ""
  return tokens.map((t) => `"${t}"*`).join(" ")
}

export const SqliteFts5SearchPortLive: Layer.Layer<SearchPort, PortError, SqlClient.SqlClient> =
  Layer.effect(
    SearchPort,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE IF NOT EXISTS spooky_search_docs (
          id TEXT PRIMARY KEY,
          entity_type TEXT NOT NULL,
          slug TEXT NOT NULL,
          url_path TEXT NOT NULL,
          title TEXT NOT NULL,
          excerpt TEXT NOT NULL,
          plaintext TEXT NOT NULL,
          taxonomy_slugs TEXT NOT NULL,
          locale TEXT,
          published_at TEXT
        );
        CREATE VIRTUAL TABLE IF NOT EXISTS spooky_search_fts USING fts5(
          id UNINDEXED,
          title,
          excerpt,
          plaintext,
          taxonomy_slugs,
          tokenize = 'unicode61'
        );
      `).pipe(Effect.mapError((e) => mapSqlError(e, "init spooky_search_fts")))

      const upsertBatch = (docs: ReadonlyArray<SearchDocument>) =>
        Effect.gen(function* () {
          for (const d of docs) {
            const taxText = d.taxonomySlugs.join(" ")
            yield* sql`
              INSERT INTO spooky_search_docs
                (id, entity_type, slug, url_path, title, excerpt, plaintext, taxonomy_slugs, locale, published_at)
              VALUES
                (${d.id}, ${d.entityType}, ${d.slug}, ${d.urlPath}, ${d.title}, ${d.excerpt}, ${d.plaintext}, ${taxText}, ${d.locale}, ${d.publishedAt})
              ON CONFLICT(id) DO UPDATE SET
                entity_type = excluded.entity_type,
                slug = excluded.slug,
                url_path = excluded.url_path,
                title = excluded.title,
                excerpt = excluded.excerpt,
                plaintext = excluded.plaintext,
                taxonomy_slugs = excluded.taxonomy_slugs,
                locale = excluded.locale,
                published_at = excluded.published_at
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SearchPort.upsertDoc")))
            yield* sql`DELETE FROM spooky_search_fts WHERE id = ${d.id}`.pipe(
              Effect.mapError((e) => mapSqlError(e, "SearchPort.deleteFts"))
            )
            yield* sql`
              INSERT INTO spooky_search_fts (id, title, excerpt, plaintext, taxonomy_slugs)
              VALUES (${d.id}, ${d.title}, ${d.excerpt}, ${d.plaintext}, ${taxText})
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SearchPort.insertFts")))
          }
        })

      return {
        upsertDocuments: (docs) => upsertBatch(docs),
        deleteDocuments: (ids) =>
          Effect.gen(function* () {
            for (const id of ids) {
              yield* sql`DELETE FROM spooky_search_docs WHERE id = ${id}`.pipe(
                Effect.mapError((e) => mapSqlError(e, "SearchPort.deleteDoc"))
              )
              yield* sql`DELETE FROM spooky_search_fts WHERE id = ${id}`.pipe(
                Effect.mapError((e) => mapSqlError(e, "SearchPort.deleteFts"))
              )
            }
          }),
        query: (q) =>
          Effect.gen(function* () {
            const ftsExpr = buildFts5Query(q.text)
            if (!ftsExpr) return []
            const rows = yield* sql<{
              id: string
              entity_type: string
              title: string
              url_path: string
              excerpt: string
              locale: string | null
              snippet: string | null
              rank: number
            }>`
              SELECT
                d.id,
                d.entity_type,
                d.title,
                d.url_path,
                d.excerpt,
                d.locale,
                snippet(spooky_search_fts, 3, '<mark>', '</mark>', '…', 24) AS snippet,
                bm25(spooky_search_fts) AS rank
              FROM spooky_search_fts
              JOIN spooky_search_docs d ON d.id = spooky_search_fts.id
              WHERE spooky_search_fts MATCH ${ftsExpr}
              ORDER BY rank ASC
              LIMIT ${Math.max(q.limit * 3, q.limit)}
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SearchPort.query")))

            const filtered = rows.filter((r) => {
              if (q.entityTypes && q.entityTypes.length > 0 && !q.entityTypes.includes(r.entity_type)) {
                return false
              }
              if (q.locale !== undefined && r.locale !== q.locale) {
                return false
              }
              return true
            })

            return filtered.slice(0, q.limit).map(
              (r): SearchHit => ({
                id: r.id,
                entityType: r.entity_type,
                title: r.title,
                urlPath: r.url_path,
                snippet: r.snippet || r.excerpt,
                score: Math.abs(r.rank)
              })
            )
          }),
        rebuildAll: (docs) =>
          Effect.gen(function* () {
            yield* sql`DELETE FROM spooky_search_docs`.pipe(
              Effect.mapError((e) => mapSqlError(e, "SearchPort.clearDocs"))
            )
            yield* sql`DELETE FROM spooky_search_fts`.pipe(
              Effect.mapError((e) => mapSqlError(e, "SearchPort.clearFts"))
            )
            yield* upsertBatch(docs)
          })
      }
    })
  )

// ---- 6. SqliteCommentPortLive (Standard AUTOINCREMENT SQLite table) ----

interface CommentRow {
  readonly id: number
  readonly post_id: string
  readonly parent_id: string | null
  readonly author_name: string
  readonly author_email: string
  readonly author_url: string | null
  readonly member_or_user_id: string | null
  readonly content_html: string
  readonly content_raw: string
  readonly status: CommentModerationStatus
  readonly created_at: string
}

function mapCommentRow(r: CommentRow): CanonicalComment {
  return {
    id: String(r.id),
    postId: r.post_id,
    parentId: r.parent_id,
    authorName: r.author_name,
    authorEmail: r.author_email,
    authorUrl: r.author_url,
    memberOrUserId: r.member_or_user_id,
    contentHtml: r.content_html,
    contentRaw: r.content_raw,
    status: r.status,
    createdAt: r.created_at
  }
}

export const SqliteCommentPortLive: Layer.Layer<CommentPort, PortError, SqlClient.SqlClient> =
  Layer.effect(
    CommentPort,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE IF NOT EXISTS spooky_comments (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          post_id TEXT NOT NULL,
          parent_id TEXT,
          author_name TEXT NOT NULL,
          author_email TEXT NOT NULL,
          author_url TEXT,
          member_or_user_id TEXT,
          content_html TEXT NOT NULL,
          content_raw TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'pending',
          created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_spooky_comments_post
          ON spooky_comments(post_id, status, id);
        CREATE INDEX IF NOT EXISTS idx_spooky_comments_status
          ON spooky_comments(status, id DESC);
      `).pipe(Effect.mapError((e) => mapSqlError(e, "init spooky_comments")))

      return {
        listForPost: (postId, opts) => {
          const query = opts?.includePending
            ? sql<CommentRow>`
                SELECT * FROM spooky_comments
                WHERE post_id = ${postId} AND status IN ('approved', 'pending')
                ORDER BY id ASC
              `
            : sql<CommentRow>`
                SELECT * FROM spooky_comments
                WHERE post_id = ${postId} AND status = 'approved'
                ORDER BY id ASC
              `
          return query.pipe(
            Effect.map((rows) => rows.map(mapCommentRow)),
            Effect.mapError((e) => mapSqlError(e, "CommentPort.listForPost"))
          )
        },
        listGlobalModeration: (opts) =>
          Effect.gen(function* () {
            const countRows = yield* sql<{ status: CommentModerationStatus; cnt: number }>`
              SELECT status, COUNT(*) AS cnt FROM spooky_comments GROUP BY status
            `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.counts")))

            const counts: Record<CommentModerationStatus, number> = {
              approved: 0,
              pending: 0,
              spam: 0,
              trash: 0
            }
            for (const row of countRows) {
              if (row.status in counts) {
                counts[row.status] = Number(row.cnt)
              }
            }

            const cursorId = opts.cursor ? Number(opts.cursor) : null
            const fetchLimit = opts.limit + 1
            let rows: ReadonlyArray<CommentRow>
            if (opts.status !== undefined && cursorId !== null && Number.isFinite(cursorId)) {
              rows = yield* sql<CommentRow>`
                SELECT * FROM spooky_comments
                WHERE status = ${opts.status} AND id < ${cursorId}
                ORDER BY id DESC
                LIMIT ${fetchLimit}
              `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.listGlobalModeration")))
            } else if (opts.status !== undefined) {
              rows = yield* sql<CommentRow>`
                SELECT * FROM spooky_comments
                WHERE status = ${opts.status}
                ORDER BY id DESC
                LIMIT ${fetchLimit}
              `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.listGlobalModeration")))
            } else if (cursorId !== null && Number.isFinite(cursorId)) {
              rows = yield* sql<CommentRow>`
                SELECT * FROM spooky_comments
                WHERE id < ${cursorId}
                ORDER BY id DESC
                LIMIT ${fetchLimit}
              `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.listGlobalModeration")))
            } else {
              rows = yield* sql<CommentRow>`
                SELECT * FROM spooky_comments
                ORDER BY id DESC
                LIMIT ${fetchLimit}
              `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.listGlobalModeration")))
            }

            const hasMore = rows.length > opts.limit
            const page = hasMore ? rows.slice(0, opts.limit) : rows
            const last = page[page.length - 1]
            return {
              items: page.map(mapCommentRow),
              counts,
              nextCursor: hasMore && last ? String(last.id) : null
            }
          }),
        create: (input) =>
          Effect.gen(function* () {
            const createdAt = new Date().toISOString()
            const rows = yield* sql<CommentRow>`
              INSERT INTO spooky_comments
                (post_id, parent_id, author_name, author_email, author_url, member_or_user_id, content_html, content_raw, status, created_at)
              VALUES
                (${input.postId}, ${input.parentId}, ${input.authorName}, ${input.authorEmail}, ${input.authorUrl}, ${input.memberOrUserId}, ${input.contentHtml}, ${input.contentRaw}, ${input.status}, ${createdAt})
              RETURNING *
            `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.create")))
            const created = rows[0]
            if (!created) {
              return yield* new PortError({ kind: "IO_ERROR", message: "Failed to insert comment" })
            }
            return mapCommentRow(created)
          }),
        moderate: (commentId, status) =>
          Effect.gen(function* () {
            const idNum = Number(commentId)
            const rows = yield* sql<CommentRow>`
              UPDATE spooky_comments
              SET status = ${status}
              WHERE id = ${idNum}
              RETURNING *
            `.pipe(Effect.mapError((e) => mapSqlError(e, "CommentPort.moderate")))
            const updated = rows[0]
            if (!updated) {
              return yield* new PortError({ kind: "NOT_FOUND", message: `Comment ${commentId} not found` })
            }
            return mapCommentRow(updated)
          }),
        delete: (commentId) =>
          sql`DELETE FROM spooky_comments WHERE id = ${Number(commentId)}`.pipe(
            Effect.asVoid,
            Effect.mapError((e) => mapSqlError(e, "CommentPort.delete"))
          )
      }
    })
  )

// ---- 7. SqliteSubscriberPortLive ----

interface SubscriberRow {
  readonly id: string
  readonly login: string
  readonly email: string
  readonly display_name: string
  readonly password_hash: string
  readonly roles_json: string
  readonly meta_json: string
  readonly created_at: string
}

function mapSubscriberRow(r: SubscriberRow): SubscriberRecord {
  return {
    id: r.id,
    login: r.login,
    email: r.email,
    displayName: r.display_name,
    passwordHash: r.password_hash,
    roles: JSON.parse(r.roles_json) as ReadonlyArray<string>,
    meta: JSON.parse(r.meta_json) as Record<string, string>,
    createdAt: r.created_at
  }
}

export const SqliteSubscriberPortLive: Layer.Layer<SubscriberPort, PortError, SqlClient.SqlClient> =
  Layer.effect(
    SubscriberPort,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE IF NOT EXISTS spooky_subscribers (
          id TEXT PRIMARY KEY,
          login TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL,
          password_hash TEXT NOT NULL,
          roles_json TEXT NOT NULL,
          meta_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `).pipe(Effect.mapError((e) => mapSqlError(e, "init spooky_subscribers")))

      return {
        findByEmailOrLogin: (identifier) =>
          sql<SubscriberRow>`
            SELECT * FROM spooky_subscribers
            WHERE LOWER(email) = LOWER(${identifier}) OR LOWER(login) = LOWER(${identifier})
            LIMIT 1
          `.pipe(
            Effect.map((rows) => (rows[0] ? mapSubscriberRow(rows[0]) : null)),
            Effect.mapError((e) => mapSqlError(e, "SubscriberPort.findByEmailOrLogin"))
          ),
        getById: (id) =>
          sql<SubscriberRow>`SELECT * FROM spooky_subscribers WHERE id = ${id} LIMIT 1`.pipe(
            Effect.map((rows) => (rows[0] ? mapSubscriberRow(rows[0]) : null)),
            Effect.mapError((e) => mapSqlError(e, "SubscriberPort.getById"))
          ),
        create: (input) =>
          Effect.gen(function* () {
            const id = randomUUID()
            const createdAt = new Date().toISOString()
            yield* sql`
              INSERT INTO spooky_subscribers
                (id, login, email, display_name, password_hash, roles_json, meta_json, created_at)
              VALUES
                (${id}, ${input.login}, ${input.email}, ${input.displayName}, ${input.passwordHash}, ${JSON.stringify(input.roles)}, ${JSON.stringify(input.meta)}, ${createdAt})
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SubscriberPort.create")))
            return { ...input, id, createdAt }
          }),
        update: (id, patch) =>
          Effect.gen(function* () {
            const existingRows = yield* sql<SubscriberRow>`
              SELECT * FROM spooky_subscribers WHERE id = ${id} LIMIT 1
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SubscriberPort.updateLookup")))
            const existingRow = existingRows[0]
            if (!existingRow) {
              return yield* new PortError({ kind: "NOT_FOUND", message: `Subscriber ${id} not found` })
            }
            const existing = mapSubscriberRow(existingRow)
            const merged: SubscriberRecord = {
              ...existing,
              ...patch,
              id: existing.id,
              createdAt: existing.createdAt
            }
            yield* sql`
              UPDATE spooky_subscribers
              SET login = ${merged.login},
                  email = ${merged.email},
                  display_name = ${merged.displayName},
                  password_hash = ${merged.passwordHash},
                  roles_json = ${JSON.stringify(merged.roles)},
                  meta_json = ${JSON.stringify(merged.meta)}
              WHERE id = ${id}
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SubscriberPort.update")))
            return merged
          }),
        list: (opts) =>
          Effect.gen(function* () {
            const allRows = yield* sql<SubscriberRow>`
              SELECT * FROM spooky_subscribers ORDER BY created_at DESC, id DESC
            `.pipe(Effect.mapError((e) => mapSqlError(e, "SubscriberPort.list")))
            const mapped = allRows.map(mapSubscriberRow)
            const filtered = opts.role ? mapped.filter((s) => s.roles.includes(opts.role!)) : mapped
            const offset = opts.cursor ? Number(opts.cursor) : 0
            const start = Number.isFinite(offset) && offset >= 0 ? offset : 0
            const items = filtered.slice(start, start + opts.limit)
            const nextCursor = start + items.length < filtered.length ? String(start + items.length) : null
            return {
              items,
              total: filtered.length,
              nextCursor
            }
          })
      }
    })
  )

// ---- 8. SqliteAudiencePortLive ----

interface AudienceRow {
  readonly id: string
  readonly email: string
  readonly name: string | null
  readonly status: AudienceMemberRecord["status"]
  readonly labels_json: string
  readonly tier_ids_json: string
  readonly newsletter_ids_json: string
  readonly created_at: string
}

function mapAudienceRow(r: AudienceRow): AudienceMemberRecord {
  return {
    id: r.id,
    email: r.email,
    name: r.name,
    status: r.status,
    labels: JSON.parse(r.labels_json) as ReadonlyArray<string>,
    tierIds: JSON.parse(r.tier_ids_json) as ReadonlyArray<string>,
    newsletterIds: JSON.parse(r.newsletter_ids_json) as ReadonlyArray<string>,
    createdAt: r.created_at
  }
}

export const SqliteAudiencePortLive: Layer.Layer<AudiencePort, PortError, SqlClient.SqlClient> =
  Layer.effect(
    AudiencePort,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient
      yield* sql.unsafe(`
        CREATE TABLE IF NOT EXISTS spooky_audience (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT,
          status TEXT NOT NULL DEFAULT 'free',
          labels_json TEXT NOT NULL,
          tier_ids_json TEXT NOT NULL,
          newsletter_ids_json TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `).pipe(Effect.mapError((e) => mapSqlError(e, "init spooky_audience")))

      return {
        findByEmail: (email) =>
          sql<AudienceRow>`
            SELECT * FROM spooky_audience WHERE LOWER(email) = LOWER(${email}) LIMIT 1
          `.pipe(
            Effect.map((rows) => (rows[0] ? mapAudienceRow(rows[0]) : null)),
            Effect.mapError((e) => mapSqlError(e, "AudiencePort.findByEmail"))
          ),
        getById: (id) =>
          sql<AudienceRow>`SELECT * FROM spooky_audience WHERE id = ${id} LIMIT 1`.pipe(
            Effect.map((rows) => (rows[0] ? mapAudienceRow(rows[0]) : null)),
            Effect.mapError((e) => mapSqlError(e, "AudiencePort.getById"))
          ),
        upsert: (input) =>
          Effect.gen(function* () {
            const existingRows = yield* sql<AudienceRow>`
              SELECT * FROM spooky_audience WHERE LOWER(email) = LOWER(${input.email}) LIMIT 1
            `.pipe(Effect.mapError((e) => mapSqlError(e, "AudiencePort.upsertLookup")))
            const existing = existingRows[0] ? mapAudienceRow(existingRows[0]) : null
            const record: AudienceMemberRecord = {
              id: existing?.id ?? input.id ?? randomUUID(),
              email: input.email,
              name: input.name !== undefined ? input.name : (existing?.name ?? null),
              status: input.status ?? existing?.status ?? "free",
              labels: input.labels ?? existing?.labels ?? [],
              tierIds: input.tierIds ?? existing?.tierIds ?? [],
              newsletterIds: input.newsletterIds ?? existing?.newsletterIds ?? [],
              createdAt: existing?.createdAt ?? input.createdAt ?? new Date().toISOString()
            }
            yield* sql`
              INSERT INTO spooky_audience
                (id, email, name, status, labels_json, tier_ids_json, newsletter_ids_json, created_at)
              VALUES
                (${record.id}, ${record.email}, ${record.name}, ${record.status}, ${JSON.stringify(record.labels)}, ${JSON.stringify(record.tierIds)}, ${JSON.stringify(record.newsletterIds)}, ${record.createdAt})
              ON CONFLICT(email) DO UPDATE SET
                name = excluded.name,
                status = excluded.status,
                labels_json = excluded.labels_json,
                tier_ids_json = excluded.tier_ids_json,
                newsletter_ids_json = excluded.newsletter_ids_json
            `.pipe(Effect.mapError((e) => mapSqlError(e, "AudiencePort.upsert")))
            return record
          }),
        delete: (id) =>
          sql`DELETE FROM spooky_audience WHERE id = ${id}`.pipe(
            Effect.asVoid,
            Effect.mapError((e) => mapSqlError(e, "AudiencePort.delete"))
          ),
        list: (opts) =>
          Effect.gen(function* () {
            const rows =
              opts.status !== undefined
                ? yield* sql<AudienceRow>`
                    SELECT * FROM spooky_audience WHERE status = ${opts.status} ORDER BY created_at DESC, id DESC
                  `.pipe(Effect.mapError((e) => mapSqlError(e, "AudiencePort.list")))
                : yield* sql<AudienceRow>`
                    SELECT * FROM spooky_audience ORDER BY created_at DESC, id DESC
                  `.pipe(Effect.mapError((e) => mapSqlError(e, "AudiencePort.list")))
            const mapped = rows.map(mapAudienceRow)
            const offset = opts.cursor ? Number(opts.cursor) : 0
            const start = Number.isFinite(offset) && offset >= 0 ? offset : 0
            const items = mapped.slice(start, start + opts.limit)
            const nextCursor = start + items.length < mapped.length ? String(start + items.length) : null
            return { items, total: mapped.length, nextCursor }
          })
      }
    })
  )

// ---- 9. SqliteExtensionStoragePortLive ----

export const SqliteExtensionStoragePortLive: Layer.Layer<
  ExtensionStoragePort,
  PortError,
  SqlClient.SqlClient
> = Layer.effect(
  ExtensionStoragePort,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    yield* sql.unsafe(`
      CREATE TABLE IF NOT EXISTS spooky_ext_kv (
        ext_slug TEXT NOT NULL,
        key TEXT NOT NULL,
        value BLOB NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (ext_slug, key)
      );
    `).pipe(Effect.mapError((e) => mapSqlError(e, "init spooky_ext_kv")))

    return {
      kvGet: (extSlug, key) =>
        sql<{ value: Uint8Array | Buffer }>`
          SELECT value FROM spooky_ext_kv WHERE ext_slug = ${extSlug} AND key = ${key} LIMIT 1
        `.pipe(
          Effect.map((rows) => {
            const val = rows[0]?.value
            if (!val) return null
            return val instanceof Uint8Array ? new Uint8Array(val) : new Uint8Array(val)
          }),
          Effect.mapError((e) => mapSqlError(e, "ExtensionStoragePort.kvGet"))
        ),
      kvSet: (extSlug, key, value) =>
        sql`
          INSERT INTO spooky_ext_kv (ext_slug, key, value, updated_at)
          VALUES (${extSlug}, ${key}, ${value}, ${new Date().toISOString()})
          ON CONFLICT(ext_slug, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
        `.pipe(
          Effect.asVoid,
          Effect.mapError((e) => mapSqlError(e, "ExtensionStoragePort.kvSet"))
        ),
      kvDelete: (extSlug, key) =>
        sql`DELETE FROM spooky_ext_kv WHERE ext_slug = ${extSlug} AND key = ${key}`.pipe(
          Effect.asVoid,
          Effect.mapError((e) => mapSqlError(e, "ExtensionStoragePort.kvDelete"))
        ),
      kvList: (extSlug, prefix, limit) => {
        const likePattern = `${prefix.replace(/[!%_]/g, "!$&")}%`
        return sql<{ key: string }>`
          SELECT key FROM spooky_ext_kv
          WHERE ext_slug = ${extSlug} AND key LIKE ${likePattern} ESCAPE '!'
          ORDER BY key ASC
          LIMIT ${limit}
        `.pipe(
          Effect.map((rows) => rows.map((r) => r.key)),
          Effect.mapError((e) => mapSqlError(e, "ExtensionStoragePort.kvList"))
        )
      }
    }
  })
)

// ---- 10. LocalMailPortLive ----

export interface LocalMailOutboxEntry {
  readonly messageId: string
  readonly kind: "transactional" | "campaign"
  readonly to: string
  readonly subject: string
  readonly html: string
  readonly text?: string
  readonly sentAt: string
}

export interface LocalMailPortOptions {
  readonly outbox?: Array<LocalMailOutboxEntry>
  readonly onSend?: (entry: LocalMailOutboxEntry) => void
}

export function makeLocalMailPortLayer(opts: LocalMailPortOptions = {}): Layer.Layer<MailPort> {
  return Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.sync(() => {
        const entry: LocalMailOutboxEntry = {
          messageId: `local-${randomUUID()}`,
          kind: "transactional",
          to: msg.to,
          subject: msg.subject,
          html: msg.html,
          ...(msg.text !== undefined ? { text: msg.text } : {}),
          sentAt: new Date().toISOString()
        }
        opts.outbox?.push(entry)
        opts.onSend?.(entry)
        return { messageId: entry.messageId }
      }),
    dispatchBulkCampaign: (campaignId, batch) =>
      Effect.sync(() => {
        for (const item of batch) {
          const entry: LocalMailOutboxEntry = {
            messageId: `local-${campaignId}-${randomUUID()}`,
            kind: "campaign",
            to: item.recipientEmail,
            subject: `Campaign ${campaignId}`,
            html: item.renderedHtml,
            sentAt: new Date().toISOString()
          }
          opts.outbox?.push(entry)
          opts.onSend?.(entry)
        }
        return { queued: batch.length }
      })
  })
}

export const LocalMailPortLive: Layer.Layer<MailPort> = makeLocalMailPortLayer()

// ---- 11. NoopRouteLifecycleHookLive ----

export const NoopRouteLifecycleHookLive: Layer.Layer<RouteLifecycleHook> = Layer.succeed(
  RouteLifecycleHook,
  {
    onPublicRoutesChanged: () => Effect.void
  }
)

// ---- Combined Self-Hosted Single-Node Layer ----

export interface SqliteLocalOptions {
  readonly dbPath: string
  readonly mediaDir: string
  readonly publicMediaUrlPrefix?: string
  readonly enableWal?: boolean
  readonly busyTimeoutMs?: number
  readonly mail?: LocalMailPortOptions
}

/**
 * Composes a complete self-hosted single-node Effect v4 Layer providing `SqlClient.SqlClient`
 * and ALL 11 `@spookysh/core/ports` services backed by a single SQLite file + local filesystem.
 */
export function makeSqliteLocalLayer(opts: SqliteLocalOptions) {
  const sqlLayer = makeBunSqliteClientLayer({
    filename: opts.dbPath,
    ...(opts.enableWal !== undefined ? { enableWal: opts.enableWal } : {}),
    ...(opts.busyTimeoutMs !== undefined ? { busyTimeoutMs: opts.busyTimeoutMs } : {})
  })

  const sqlBackedPorts = Layer.mergeAll(
    SqliteRevisionStoreLive,
    SqliteKvStoreLive,
    SqliteFts5SearchPortLive,
    SqliteCommentPortLive,
    SqliteSubscriberPortLive,
    SqliteAudiencePortLive,
    SqliteExtensionStoragePortLive
  ).pipe(Layer.provideMerge(sqlLayer))

  const standalonePorts = Layer.mergeAll(
    PlainTextColumnCodecLive,
    makeLocalFsBlobStoreLayer({
      baseDir: opts.mediaDir,
      ...(opts.publicMediaUrlPrefix !== undefined
        ? { publicUrlPrefix: opts.publicMediaUrlPrefix }
        : {})
    }),
    opts.mail ? makeLocalMailPortLayer(opts.mail) : LocalMailPortLive,
    NoopRouteLifecycleHookLive
  )

  return Layer.mergeAll(sqlBackedPorts, standalonePorts)
}

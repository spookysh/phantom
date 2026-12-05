import { Database } from "bun:sqlite"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { Effect, Layer, Semaphore, Stream } from "effect"
import { Reactivity } from "effect/reactivity"
import { SqlClient, type SqlConnection, SqlError, Statement } from "effect/sql"
import {
  type AudienceMemberRecord,
  AudiencePort,
  BlobStore,
  type CanonicalComment,
  type CommentModerationStatus,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  PortError,
  type RevisionEntry,
  RevisionStore,
  RouteLifecycleHook,
  type SearchDocument,
  type SearchHit,
  SearchPort,
  SubscriberPort,
  type SubscriberRecord,
  TextColumnCodec
} from "@spookysh/core/ports"

export interface StandaloneSqliteLayerOptions {
  readonly dbPath: string
  readonly mediaDir: string
  readonly siteUrl: string
  readonly mailWebhookUrl?: string
  readonly onRoutesChanged?: (summary: {
    readonly publishedPaths: ReadonlyArray<string>
    readonly redirects: ReadonlyArray<{ readonly from: string; readonly to: string; readonly permanent: boolean }>
  }) => void
}

export interface StandaloneRuntimeResources {
  readonly db: Database
  readonly layer: Layer.Layer<
    | SqlClient.SqlClient
    | TextColumnCodec
    | RevisionStore
    | BlobStore
    | KvStore
    | SearchPort
    | CommentPort
    | SubscriberPort
    | AudiencePort
    | ExtensionStoragePort
    | MailPort
    | RouteLifecycleHook,
    never,
    never
  >
  readonly close: () => void
}

const normalizeParam = (value: unknown): unknown => {
  if (value === undefined) return null
  if (typeof value === "boolean") return value ? 1 : 0
  if (value instanceof Date) return value.toISOString()
  return value
}

const runStatement = (
  db: Database,
  sqlText: string,
  params: ReadonlyArray<unknown>,
  mode: "all" | "values" | "raw"
): unknown => {
  const trimmed = sqlText.trim()
  if (trimmed.length === 0) return []
  const bound = params.map(normalizeParam)
  const stmt = db.query(trimmed)
  if (mode === "values") {
    return stmt.values(...bound)
  }
  const upper = trimmed.toUpperCase()
  const returnsRows =
    upper.startsWith("SELECT") ||
    upper.startsWith("PRAGMA") ||
    upper.startsWith("WITH") ||
    upper.startsWith("EXPLAIN") ||
    upper.includes("RETURNING")
  if (mode === "raw") {
    return returnsRows ? stmt.all(...bound) : stmt.run(...bound)
  }
  if (returnsRows) {
    return stmt.all(...bound)
  }
  stmt.run(...bound)
  return []
}

const makeSqlError = (cause: unknown, operation: string): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: SqlError.classifySqliteError(cause, {
      operation,
      message: cause instanceof Error ? cause.message : String(cause)
    })
  })

const initLocalPortTables = (db: Database): void => {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS spooky_revisions (
      revision_id TEXT PRIMARY KEY,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      author_id TEXT,
      title TEXT NOT NULL,
      source_payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_spooky_revisions_entity
      ON spooky_revisions(entity_type, entity_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS spooky_kv (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      expires_at INTEGER
    );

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
      ON spooky_comments(post_id, created_at ASC);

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

    CREATE TABLE IF NOT EXISTS spooky_audience_members (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT,
      status TEXT NOT NULL DEFAULT 'free',
      labels_json TEXT NOT NULL DEFAULT '[]',
      tier_ids_json TEXT NOT NULL DEFAULT '[]',
      newsletter_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS spooky_ext_kv (
      ext_slug TEXT NOT NULL,
      key TEXT NOT NULL,
      value BLOB NOT NULL,
      PRIMARY KEY (ext_slug, key)
    );

    CREATE TABLE IF NOT EXISTS spooky_blob_meta (
      key TEXT PRIMARY KEY,
      content_type TEXT NOT NULL,
      byte_size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
  `)
}

const safeBlobFilePath = (mediaDir: string, key: string): string => {
  const cleaned = key.replace(/^\/+/, "").replace(/\.\.(\/|\\|$)/g, "")
  const base = resolve(mediaDir)
  const target = resolve(base, cleaned)
  if (!target.startsWith(base)) {
    throw new Error(`Invalid blob key: ${key}`)
  }
  return target
}

const readBytesFromInput = async (input: Uint8Array | ReadableStream<Uint8Array>): Promise<Uint8Array> => {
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

export const createBunSqlClientLayer = (db: Database): Layer.Layer<SqlClient.SqlClient, never, never> => {
  const connection: SqlConnection.Connection = {
    execute: (sqlText, params, transformRows) =>
      Effect.try({
        try: () => {
          const rows = runStatement(db, sqlText, params, "all") as ReadonlyArray<any>
          return transformRows ? transformRows(rows) : rows
        },
        catch: (cause) => makeSqlError(cause, "execute")
      }),
    executeRaw: (sqlText, params) =>
      Effect.try({
        try: () => runStatement(db, sqlText, params, "raw"),
        catch: (cause) => makeSqlError(cause, "executeRaw")
      }),
    executeStream: (sqlText, params, transformRows) =>
      Stream.fromIterableEffect(
        Effect.try({
          try: () => {
            const rows = runStatement(db, sqlText, params, "all") as ReadonlyArray<any>
            return transformRows ? transformRows(rows) : rows
          },
          catch: (cause) => makeSqlError(cause, "executeStream")
        })
      ),
    executeValues: (sqlText, params) =>
      Effect.try({
        try: () => runStatement(db, sqlText, params, "values") as ReadonlyArray<ReadonlyArray<unknown>>,
        catch: (cause) => makeSqlError(cause, "executeValues")
      }),
    executeValuesUnprepared: (sqlText, params) =>
      Effect.try({
        try: () => runStatement(db, sqlText, params, "values") as ReadonlyArray<ReadonlyArray<unknown>>,
        catch: (cause) => makeSqlError(cause, "executeValuesUnprepared")
      }),
    executeUnprepared: (sqlText, params, transformRows) =>
      Effect.try({
        try: () => {
          const rows = runStatement(db, sqlText, params, "all") as ReadonlyArray<any>
          return transformRows ? transformRows(rows) : rows
        },
        catch: (cause) => makeSqlError(cause, "executeUnprepared")
      })
  }

  const clientLayer = Layer.effect(
    SqlClient.SqlClient,
    Effect.gen(function*() {
      const semaphore = Semaphore.makeUnsafe(1)
      const acquirers = SqlClient.makeSqliteAcquirers({
        connection: Effect.succeed(connection),
        semaphore,
        isTransaction: () => db.inTransaction
      })
      return yield* SqlClient.make({
        acquirer: acquirers.acquirer,
        borrower: acquirers.borrower,
        transactionAcquirer: acquirers.transactionAcquirer,
        onCommitFailure: acquirers.onCommitFailure,
        isTransaction: acquirers.isTransaction,
        compiler: Statement.makeCompilerSqlite(),
        driver: "sqlite-bun-standalone",
        spanAttributes: [["db.system.name", "sqlite"]]
      })
    })
  )

  return clientLayer.pipe(Layer.provide(Reactivity.layer))
}

export const makeStandaloneSqliteLayer = (
  options: StandaloneSqliteLayerOptions
): StandaloneRuntimeResources => {
  const db = new Database(options.dbPath, { create: true })
  initLocalPortTables(db)

  const baseSiteUrl = options.siteUrl.replace(/\/+$/, "")
  const memoryBlobs = new Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>()
  const useMemoryFs = options.dbPath === ":memory:" && options.mediaDir === ":memory:"

  const sqlLayer = createBunSqlClientLayer(db)

  const textCodecLayer = Layer.succeed(TextColumnCodec, {
    encode: (_namespace, utf8) => Effect.succeed(utf8),
    decode: (raw) => {
      if (raw === null || raw === undefined) return Effect.succeed(null)
      if (typeof raw === "string") return Effect.succeed(raw)
      return Effect.succeed(new TextDecoder().decode(raw))
    }
  })

  const revisionStoreLayer = Layer.succeed(RevisionStore, {
    append: (entry) =>
      Effect.try({
        try: () => {
          const revisionId = crypto.randomUUID()
          db.query(
            `INSERT INTO spooky_revisions
             (revision_id, entity_type, entity_id, author_id, title, source_payload, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(
            revisionId,
            entry.entityType,
            entry.entityId,
            entry.authorId,
            entry.title,
            entry.sourcePayload,
            entry.createdAt
          )
          return { ...entry, revisionId }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    list: (entityType, entityId, limit) =>
      Effect.try({
        try: () => {
          const rows = db
            .query(
              `SELECT revision_id, entity_type, entity_id, author_id, title, created_at
               FROM spooky_revisions
               WHERE entity_type = ? AND entity_id = ?
               ORDER BY created_at DESC
               LIMIT ?`
            )
            .all(entityType, entityId, limit)
          return rows.map((r) => ({
            revisionId: String(r.revision_id),
            entityType: String(r.entity_type),
            entityId: String(r.entity_id),
            authorId: r.author_id === null ? null : String(r.author_id),
            title: String(r.title),
            createdAt: String(r.created_at)
          }))
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    get: (entityType, entityId, revisionId) =>
      Effect.try({
        try: () => {
          const row = db
            .query(
              `SELECT revision_id, entity_type, entity_id, author_id, title, source_payload, created_at
               FROM spooky_revisions
               WHERE entity_type = ? AND entity_id = ? AND revision_id = ?
               LIMIT 1`
            )
            .get(entityType, entityId, revisionId)
          if (!row) {
            throw new PortError({ kind: "NOT_FOUND", message: `Revision ${revisionId} not found` })
          }
          const entry: RevisionEntry = {
            revisionId: String(row.revision_id),
            entityType: String(row.entity_type),
            entityId: String(row.entity_id),
            authorId: row.author_id === null ? null : String(row.author_id),
            title: String(row.title),
            sourcePayload: String(row.source_payload),
            createdAt: String(row.created_at)
          }
          return entry
        },
        catch: (e) => (e instanceof PortError ? e : new PortError({ kind: "IO_ERROR", message: String(e) }))
      })
  })

  const blobStoreLayer = Layer.succeed(BlobStore, {
    put: (key, input, opts) =>
      Effect.tryPromise({
        try: async () => {
          const bytes = await readBytesFromInput(input)
          const normalizedKey = key.replace(/^\/+/, "")
          if (useMemoryFs) {
            memoryBlobs.set(normalizedKey, { bytes, contentType: opts.contentType })
          } else {
            const fullPath = safeBlobFilePath(options.mediaDir, normalizedKey)
            await mkdir(dirname(fullPath), { recursive: true })
            await writeFile(fullPath, bytes)
          }
          db.query(
            `INSERT INTO spooky_blob_meta (key, content_type, byte_size, created_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET content_type = excluded.content_type, byte_size = excluded.byte_size`
          ).run(normalizedKey, opts.contentType, bytes.byteLength, new Date().toISOString())
          return {
            publicUrl: `${baseSiteUrl}/content/media/${normalizedKey}`,
            byteSize: bytes.byteLength
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    get: (key) =>
      Effect.tryPromise({
        try: async () => {
          const normalizedKey = key.replace(/^\/+/, "")
          const meta = db
            .query(`SELECT content_type, byte_size FROM spooky_blob_meta WHERE key = ? LIMIT 1`)
            .get(normalizedKey)
          let bytes: Uint8Array | null = null
          let contentType = meta ? String(meta.content_type) : "application/octet-stream"
          if (useMemoryFs) {
            const entry = memoryBlobs.get(normalizedKey)
            if (!entry) return null
            bytes = entry.bytes
            contentType = entry.contentType
          } else {
            const fullPath = safeBlobFilePath(options.mediaDir, normalizedKey)
            try {
              const buf = await readFile(fullPath)
              bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
            } catch {
              return null
            }
          }
          const copy = new Uint8Array(bytes)
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(copy)
              controller.close()
            }
          })
          return {
            stream,
            contentType,
            byteSize: copy.byteLength
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    delete: (key) =>
      Effect.tryPromise({
        try: async () => {
          const normalizedKey = key.replace(/^\/+/, "")
          db.query(`DELETE FROM spooky_blob_meta WHERE key = ?`).run(normalizedKey)
          if (useMemoryFs) {
            memoryBlobs.delete(normalizedKey)
          } else {
            const fullPath = safeBlobFilePath(options.mediaDir, normalizedKey)
            await rm(fullPath, { force: true })
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const kvStoreLayer = Layer.succeed(KvStore, {
    get: (key) =>
      Effect.try({
        try: () => {
          const row = db.query(`SELECT value, expires_at FROM spooky_kv WHERE key = ? LIMIT 1`).get(key)
          if (!row) return null
          if (row.expires_at !== null && Number(row.expires_at) <= Date.now()) {
            db.query(`DELETE FROM spooky_kv WHERE key = ?`).run(key)
            return null
          }
          return String(row.value)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    set: (key, value, ttlSeconds) =>
      Effect.try({
        try: () => {
          const expiresAt = ttlSeconds !== undefined ? Date.now() + ttlSeconds * 1000 : null
          db.query(
            `INSERT INTO spooky_kv (key, value, expires_at) VALUES (?, ?, ?)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at`
          ).run(key, value, expiresAt)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    delete: (key) =>
      Effect.try({
        try: () => {
          db.query(`DELETE FROM spooky_kv WHERE key = ?`).run(key)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const upsertSearchDoc = (doc: SearchDocument): void => {
    db.query(
      `INSERT INTO spooky_search_docs
       (id, entity_type, slug, url_path, title, excerpt, plaintext, taxonomy_slugs, locale, published_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         entity_type = excluded.entity_type,
         slug = excluded.slug,
         url_path = excluded.url_path,
         title = excluded.title,
         excerpt = excluded.excerpt,
         plaintext = excluded.plaintext,
         taxonomy_slugs = excluded.taxonomy_slugs,
         locale = excluded.locale,
         published_at = excluded.published_at`
    ).run(
      doc.id,
      doc.entityType,
      doc.slug,
      doc.urlPath,
      doc.title,
      doc.excerpt,
      doc.plaintext,
      JSON.stringify(doc.taxonomySlugs),
      doc.locale,
      doc.publishedAt
    )
  }

  const searchPortLayer = Layer.succeed(SearchPort, {
    upsertDocuments: (docs) =>
      Effect.try({
        try: () => {
          for (const doc of docs) upsertSearchDoc(doc)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    deleteDocuments: (ids) =>
      Effect.try({
        try: () => {
          for (const id of ids) {
            db.query(`DELETE FROM spooky_search_docs WHERE id = ?`).run(id)
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    query: (q) =>
      Effect.try({
        try: () => {
          const term = q.text.trim().toLowerCase()
          const rows = db.query(`SELECT * FROM spooky_search_docs`).all()
          const hits: Array<SearchHit> = []
          for (const r of rows) {
            const entityType = String(r.entity_type)
            if (q.entityTypes && q.entityTypes.length > 0 && !q.entityTypes.includes(entityType)) continue
            if (q.locale && r.locale && String(r.locale) !== q.locale) continue
            const title = String(r.title)
            const excerpt = String(r.excerpt)
            const plaintext = String(r.plaintext)
            const titleLower = title.toLowerCase()
            const bodyLower = `${excerpt} ${plaintext}`.toLowerCase()
            let score = 0
            if (term.length === 0) {
              score = 1
            } else {
              if (titleLower.includes(term)) score += 10
              if (bodyLower.includes(term)) score += 4
              const tokens = term.split(/\s+/).filter(Boolean)
              for (const tok of tokens) {
                if (titleLower.includes(tok)) score += 3
                if (bodyLower.includes(tok)) score += 1
              }
            }
            if (score > 0) {
              hits.push({
                id: String(r.id),
                entityType,
                title,
                urlPath: String(r.url_path),
                snippet: excerpt || plaintext.slice(0, 160),
                score
              })
            }
          }
          hits.sort((a, b) => b.score - a.score)
          return hits.slice(0, q.limit)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    rebuildAll: (docs) =>
      Effect.try({
        try: () => {
          db.query(`DELETE FROM spooky_search_docs`).run()
          for (const doc of docs) upsertSearchDoc(doc)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const rowToComment = (r: Record<string, unknown>): CanonicalComment => ({
    id: String(r.id),
    postId: String(r.post_id),
    parentId: r.parent_id === null ? null : String(r.parent_id),
    authorName: String(r.author_name),
    authorEmail: String(r.author_email),
    authorUrl: r.author_url === null ? null : String(r.author_url),
    memberOrUserId: r.member_or_user_id === null ? null : String(r.member_or_user_id),
    contentHtml: String(r.content_html),
    contentRaw: String(r.content_raw),
    status: String(r.status) as CommentModerationStatus,
    createdAt: String(r.created_at)
  })

  const commentPortLayer = Layer.succeed(CommentPort, {
    listForPost: (postId, opts) =>
      Effect.try({
        try: () => {
          const rows = opts?.includePending
            ? db
                .query(`SELECT * FROM spooky_comments WHERE post_id = ? AND status IN ('approved', 'pending') ORDER BY created_at ASC`)
                .all(postId)
            : db
                .query(`SELECT * FROM spooky_comments WHERE post_id = ? AND status = 'approved' ORDER BY created_at ASC`)
                .all(postId)
          return rows.map(rowToComment)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    listGlobalModeration: (opts) =>
      Effect.try({
        try: () => {
          const offset = opts.cursor ? Number.parseInt(opts.cursor, 10) || 0 : 0
          const rows = opts.status
            ? db
                .query(`SELECT * FROM spooky_comments WHERE status = ? ORDER BY id DESC LIMIT ? OFFSET ?`)
                .all(opts.status, opts.limit, offset)
            : db
                .query(`SELECT * FROM spooky_comments ORDER BY id DESC LIMIT ? OFFSET ?`)
                .all(opts.limit, offset)
          const countRows = db
            .query(`SELECT status, COUNT(*) as cnt FROM spooky_comments GROUP BY status`)
            .all()
          const counts: Record<CommentModerationStatus, number> = {
            approved: 0,
            pending: 0,
            spam: 0,
            trash: 0
          }
          for (const cr of countRows) {
            const st = String(cr.status) as CommentModerationStatus
            if (st in counts) counts[st] = Number(cr.cnt)
          }
          return {
            items: rows.map(rowToComment),
            counts,
            nextCursor: rows.length === opts.limit ? String(offset + rows.length) : null
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    create: (input) =>
      Effect.try({
        try: () => {
          const createdAt = new Date().toISOString()
          const res = db
            .query(
              `INSERT INTO spooky_comments
               (post_id, parent_id, author_name, author_email, author_url, member_or_user_id, content_html, content_raw, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
              input.postId,
              input.parentId,
              input.authorName,
              input.authorEmail,
              input.authorUrl,
              input.memberOrUserId,
              input.contentHtml,
              input.contentRaw,
              input.status,
              createdAt
            )
          return { ...input, id: String(res.lastInsertRowid), createdAt }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    moderate: (commentId, status) =>
      Effect.try({
        try: () => {
          db.query(`UPDATE spooky_comments SET status = ? WHERE id = ?`).run(status, commentId)
          const row = db.query(`SELECT * FROM spooky_comments WHERE id = ? LIMIT 1`).get(commentId)
          if (!row) throw new PortError({ kind: "NOT_FOUND", message: `Comment ${commentId} not found` })
          return rowToComment(row)
        },
        catch: (e) => (e instanceof PortError ? e : new PortError({ kind: "IO_ERROR", message: String(e) }))
      }),
    delete: (commentId) =>
      Effect.try({
        try: () => {
          db.query(`DELETE FROM spooky_comments WHERE id = ?`).run(commentId)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const rowToSubscriber = (r: Record<string, unknown>): SubscriberRecord => ({
    id: String(r.id),
    login: String(r.login),
    email: String(r.email),
    displayName: String(r.display_name),
    passwordHash: String(r.password_hash),
    roles: JSON.parse(String(r.roles_json || "[]")) as ReadonlyArray<string>,
    meta: JSON.parse(String(r.meta_json || "{}")) as Record<string, string>,
    createdAt: String(r.created_at)
  })

  const subscriberPortLayer = Layer.succeed(SubscriberPort, {
    findByEmailOrLogin: (identifier) =>
      Effect.try({
        try: () => {
          const row = db
            .query(`SELECT * FROM spooky_subscribers WHERE lower(email) = lower(?) OR lower(login) = lower(?) LIMIT 1`)
            .get(identifier, identifier)
          return row ? rowToSubscriber(row) : null
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    getById: (id) =>
      Effect.try({
        try: () => {
          const row = db.query(`SELECT * FROM spooky_subscribers WHERE id = ? LIMIT 1`).get(id)
          return row ? rowToSubscriber(row) : null
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    create: (input) =>
      Effect.try({
        try: () => {
          const id = crypto.randomUUID()
          const createdAt = new Date().toISOString()
          db.query(
            `INSERT INTO spooky_subscribers
             (id, login, email, display_name, password_hash, roles_json, meta_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            id,
            input.login,
            input.email,
            input.displayName,
            input.passwordHash,
            JSON.stringify(input.roles),
            JSON.stringify(input.meta),
            createdAt
          )
          return { ...input, id, createdAt }
        },
        catch: (e) => new PortError({ kind: "CONFLICT", message: String(e) })
      }),
    update: (id, patch) =>
      Effect.try({
        try: () => {
          const existing = db.query(`SELECT * FROM spooky_subscribers WHERE id = ? LIMIT 1`).get(id)
          if (!existing) throw new PortError({ kind: "NOT_FOUND", message: `Subscriber ${id} not found` })
          const cur = rowToSubscriber(existing)
          const next: SubscriberRecord = {
            ...cur,
            ...patch,
            id: cur.id,
            createdAt: cur.createdAt
          }
          db.query(
            `UPDATE spooky_subscribers
             SET login = ?, email = ?, display_name = ?, password_hash = ?, roles_json = ?, meta_json = ?
             WHERE id = ?`
          ).run(
            next.login,
            next.email,
            next.displayName,
            next.passwordHash,
            JSON.stringify(next.roles),
            JSON.stringify(next.meta),
            id
          )
          return next
        },
        catch: (e) => (e instanceof PortError ? e : new PortError({ kind: "IO_ERROR", message: String(e) }))
      }),
    list: (opts) =>
      Effect.try({
        try: () => {
          const offset = opts.cursor ? Number.parseInt(opts.cursor, 10) || 0 : 0
          const all = db
            .query(`SELECT * FROM spooky_subscribers ORDER BY created_at DESC`)
            .all()
            .map(rowToSubscriber)
          const filtered = opts.role ? all.filter((s) => s.roles.includes(opts.role!)) : all
          const items = filtered.slice(offset, offset + opts.limit)
          return {
            items,
            total: filtered.length,
            nextCursor: offset + items.length < filtered.length ? String(offset + items.length) : null
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const rowToMember = (r: Record<string, unknown>): AudienceMemberRecord => ({
    id: String(r.id),
    email: String(r.email),
    name: r.name === null ? null : String(r.name),
    status: String(r.status) as AudienceMemberRecord["status"],
    labels: JSON.parse(String(r.labels_json || "[]")) as ReadonlyArray<string>,
    tierIds: JSON.parse(String(r.tier_ids_json || "[]")) as ReadonlyArray<string>,
    newsletterIds: JSON.parse(String(r.newsletter_ids_json || "[]")) as ReadonlyArray<string>,
    createdAt: String(r.created_at)
  })

  const audiencePortLayer = Layer.succeed(AudiencePort, {
    findByEmail: (email) =>
      Effect.try({
        try: () => {
          const row = db
            .query(`SELECT * FROM spooky_audience_members WHERE lower(email) = lower(?) LIMIT 1`)
            .get(email)
          return row ? rowToMember(row) : null
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    getById: (id) =>
      Effect.try({
        try: () => {
          const row = db.query(`SELECT * FROM spooky_audience_members WHERE id = ? LIMIT 1`).get(id)
          return row ? rowToMember(row) : null
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    upsert: (input) =>
      Effect.try({
        try: () => {
          const existing = db
            .query(`SELECT * FROM spooky_audience_members WHERE lower(email) = lower(?) LIMIT 1`)
            .get(input.email)
          if (existing) {
            const cur = rowToMember(existing)
            const next: AudienceMemberRecord = {
              ...cur,
              name: input.name !== undefined ? input.name : cur.name,
              status: input.status ?? cur.status,
              labels: input.labels ?? cur.labels,
              tierIds: input.tierIds ?? cur.tierIds,
              newsletterIds: input.newsletterIds ?? cur.newsletterIds
            }
            db.query(
              `UPDATE spooky_audience_members
               SET name = ?, status = ?, labels_json = ?, tier_ids_json = ?, newsletter_ids_json = ?
               WHERE id = ?`
            ).run(
              next.name,
              next.status,
              JSON.stringify(next.labels),
              JSON.stringify(next.tierIds),
              JSON.stringify(next.newsletterIds),
              cur.id
            )
            return next
          }
          const id = input.id ?? crypto.randomUUID()
          const createdAt = input.createdAt ?? new Date().toISOString()
          const record: AudienceMemberRecord = {
            id,
            email: input.email,
            name: input.name ?? null,
            status: input.status ?? "free",
            labels: input.labels ?? [],
            tierIds: input.tierIds ?? [],
            newsletterIds: input.newsletterIds ?? [],
            createdAt
          }
          db.query(
            `INSERT INTO spooky_audience_members
             (id, email, name, status, labels_json, tier_ids_json, newsletter_ids_json, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            record.id,
            record.email,
            record.name,
            record.status,
            JSON.stringify(record.labels),
            JSON.stringify(record.tierIds),
            JSON.stringify(record.newsletterIds),
            record.createdAt
          )
          return record
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    delete: (id) =>
      Effect.try({
        try: () => {
          db.query(`DELETE FROM spooky_audience_members WHERE id = ?`).run(id)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    list: (opts) =>
      Effect.try({
        try: () => {
          const offset = opts.cursor ? Number.parseInt(opts.cursor, 10) || 0 : 0
          const all = opts.status
            ? db
                .query(`SELECT * FROM spooky_audience_members WHERE status = ? ORDER BY created_at DESC`)
                .all(opts.status)
                .map(rowToMember)
            : db
                .query(`SELECT * FROM spooky_audience_members ORDER BY created_at DESC`)
                .all()
                .map(rowToMember)
          const items = all.slice(offset, offset + opts.limit)
          return {
            items,
            total: all.length,
            nextCursor: offset + items.length < all.length ? String(offset + items.length) : null
          }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const extensionStorageLayer = Layer.succeed(ExtensionStoragePort, {
    kvGet: (extSlug, key) =>
      Effect.try({
        try: () => {
          const row = db
            .query(`SELECT value FROM spooky_ext_kv WHERE ext_slug = ? AND key = ? LIMIT 1`)
            .get(extSlug, key)
          if (!row || row.value === null) return null
          return row.value instanceof Uint8Array
            ? new Uint8Array(row.value)
            : new TextEncoder().encode(String(row.value))
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    kvSet: (extSlug, key, value) =>
      Effect.try({
        try: () => {
          db.query(
            `INSERT INTO spooky_ext_kv (ext_slug, key, value) VALUES (?, ?, ?)
             ON CONFLICT(ext_slug, key) DO UPDATE SET value = excluded.value`
          ).run(extSlug, key, value)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    kvDelete: (extSlug, key) =>
      Effect.try({
        try: () => {
          db.query(`DELETE FROM spooky_ext_kv WHERE ext_slug = ? AND key = ?`).run(extSlug, key)
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    kvList: (extSlug, prefix, limit) =>
      Effect.try({
        try: () => {
          const rows = db
            .query(
              `SELECT key FROM spooky_ext_kv WHERE ext_slug = ? AND key LIKE ? ORDER BY key ASC LIMIT ?`
            )
            .all(extSlug, `${prefix}%`, limit)
          return rows.map((r) => String(r.key))
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      })
  })

  const mailPortLayer = Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.tryPromise({
        try: async () => {
          const messageId = `local-${crypto.randomUUID()}`
          if (options.mailWebhookUrl) {
            await fetch(options.mailWebhookUrl, {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ messageId, ...msg })
            })
          }
          return { messageId }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    dispatchBulkCampaign: (_campaignId, batch) =>
      Effect.succeed({ queued: batch.length })
  })

  const routeHookLayer = Layer.succeed(RouteLifecycleHook, {
    onPublicRoutesChanged: (summary) =>
      Effect.sync(() => {
        options.onRoutesChanged?.(summary)
      })
  })

  const layer = Layer.mergeAll(
    sqlLayer,
    textCodecLayer,
    revisionStoreLayer,
    blobStoreLayer,
    kvStoreLayer,
    searchPortLayer,
    commentPortLayer,
    subscriberPortLayer,
    audiencePortLayer,
    extensionStorageLayer,
    mailPortLayer,
    routeHookLayer
  )

  return {
    db,
    layer,
    close: () => {
      try {
        db.close()
      } catch {
        // ignore double-close
      }
    }
  }
}

export const defaultMediaDirForDb = (dbPath: string): string => {
  if (dbPath === ":memory:") return ":memory:"
  return join(dirname(resolve(dbPath)), "media")
}

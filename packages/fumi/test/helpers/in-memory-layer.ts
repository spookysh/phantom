import { Database } from "bun:sqlite"
import { Effect, Layer, Stream } from "effect"
import * as Reactivity from "effect/reactivity/Reactivity"
import { SqlClient, SqlError, Statement, type SqlConnection } from "effect/sql"
import {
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
  type CanonicalComment,
  type CommentModerationStatus,
  type RevisionEntry,
  type SearchDocument,
  type SubscriberRecord
} from "@spookysh/core/ports"
import type { FumiPorts } from "../../src/ports.ts"

const toSqlError = (err: unknown): SqlError.SqlError =>
  new SqlError.SqlError({
    reason: new SqlError.UnknownError({
      cause: err,
      message: err instanceof Error ? err.message : String(err)
    })
  })

const normalizeParams = (params: ReadonlyArray<unknown>): Array<any> =>
  params.map((p) => {
    if (p === undefined) return null
    if (typeof p === "boolean") return p ? 1 : 0
    return p
  })

const makeBunSqliteClient = (db: Database): Effect.Effect<SqlClient.SqlClient> => {
  const compiler = Statement.makeCompilerSqlite()

  const runStatement = (
    sqlText: string,
    params: ReadonlyArray<unknown>,
    transformRows?: (<A extends object>(row: ReadonlyArray<A>) => ReadonlyArray<A>) | undefined
  ): Effect.Effect<ReadonlyArray<any>, SqlError.SqlError> =>
    Effect.try({
      try: () => {
        const stmt = db.query(sqlText)
        const trimmed = sqlText.trimStart().toUpperCase()
        const returnsRows =
          trimmed.startsWith("SELECT") ||
          trimmed.startsWith("PRAGMA") ||
          trimmed.startsWith("WITH") ||
          /\bRETURNING\b/i.test(sqlText)
        const norm = normalizeParams(params)
        if (returnsRows) {
          const rows = stmt.all(...norm) as ReadonlyArray<any>
          return transformRows ? transformRows(rows) : rows
        }
        stmt.run(...norm)
        return []
      },
      catch: toSqlError
    })

  const connection: SqlConnection.Connection = {
    execute: (sql, params, transformRows) => runStatement(sql, params, transformRows),
    executeRaw: (sql, params) => runStatement(sql, params),
    executeStream: (sql, params, transformRows) =>
      Stream.fromIterableEffect(runStatement(sql, params, transformRows)),
    executeValues: (sql, params) =>
      Effect.try({
        try: () => db.query(sql).values(...normalizeParams(params)),
        catch: toSqlError
      }),
    executeValuesUnprepared: (sql, params) =>
      Effect.try({
        try: () => db.query(sql).values(...normalizeParams(params)),
        catch: toSqlError
      }),
    executeUnprepared: (sql, params, transformRows) => runStatement(sql, params, transformRows)
  }

  return SqlClient.make({
    acquirer: Effect.succeed(connection),
    compiler,
    driver: "bun-sqlite-test",
    spanAttributes: []
  })
}

export interface TestFumiEnv {
  readonly db: Database
  readonly layer: Layer.Layer<FumiPorts, never, never>
  readonly routeChanges: Array<{
    readonly publishedPaths: ReadonlyArray<string>
    readonly redirects: ReadonlyArray<{ readonly from: string; readonly to: string; readonly permanent: boolean }>
  }>
  readonly blobs: Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>
  readonly kvMap: Map<string, string>
  readonly extKvMap: Map<string, Uint8Array>
  readonly sentEmails: Array<{ readonly to: string; readonly subject: string }>
}

export const createTestFumiEnv = (baseUrl = "https://example.test"): TestFumiEnv => {
  const db = new Database(":memory:")
  const cleanBase = baseUrl.replace(/\/+$/, "")

  const revisionsMap = new Map<string, RevisionEntry[]>()
  let revSeq = 0

  const blobs = new Map<string, { readonly bytes: Uint8Array; readonly contentType: string }>()
  const kvMap = new Map<string, string>()
  const searchDocs = new Map<string, SearchDocument>()
  const commentsMap = new Map<string, CanonicalComment>()
  let commentSeq = 0
  const subscribersMap = new Map<string, SubscriberRecord>()
  let subSeq = 0
  const extKvMap = new Map<string, Uint8Array>()
  const sentEmails: Array<{ readonly to: string; readonly subject: string }> = []
  const routeChanges: TestFumiEnv["routeChanges"] = []

  const sqlLayer = Layer.effect(SqlClient.SqlClient, makeBunSqliteClient(db)).pipe(
    Layer.provide(Reactivity.layer)
  )

  const textCodecLayer = Layer.succeed(TextColumnCodec, {
    encode: (_ns, utf8) => Effect.succeed(new TextEncoder().encode(utf8)),
    decode: (raw) => {
      if (raw === null || raw === undefined) return Effect.succeed(null)
      if (typeof raw === "string") return Effect.succeed(raw)
      return Effect.succeed(new TextDecoder().decode(raw))
    }
  })

  const revisionLayer = Layer.succeed(RevisionStore, {
    append: (entry) =>
      Effect.sync(() => {
        const revisionId = `rev_${++revSeq}`
        const full: RevisionEntry = { ...entry, revisionId }
        const key = `${entry.entityType}:${entry.entityId}`
        const list = revisionsMap.get(key) ?? []
        list.push(full)
        revisionsMap.set(key, list)
        return full
      }),
    list: (entityType, entityId, limit) =>
      Effect.sync(() => {
        const list = revisionsMap.get(`${entityType}:${entityId}`) ?? []
        return list
          .slice(-limit)
          .reverse()
          .map(({ sourcePayload: _s, ...meta }) => meta)
      }),
    get: (entityType, entityId, revisionId) =>
      Effect.suspend(() => {
        const list = revisionsMap.get(`${entityType}:${entityId}`) ?? []
        const found = list.find((r) => r.revisionId === revisionId)
        return found
          ? Effect.succeed(found)
          : Effect.fail(new PortError({ kind: "NOT_FOUND", message: `Revision ${revisionId} not found` }))
      })
  })

  const blobLayer = Layer.succeed(BlobStore, {
    put: (key, bytesOrStream, opts) =>
      Effect.tryPromise({
        try: async () => {
          let bytes: Uint8Array
          if (bytesOrStream instanceof Uint8Array) {
            bytes = bytesOrStream
          } else {
            const chunks: Uint8Array[] = []
            const reader = bytesOrStream.getReader()
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              if (value) chunks.push(value)
            }
            const total = chunks.reduce((s, c) => s + c.byteLength, 0)
            bytes = new Uint8Array(total)
            let off = 0
            for (const c of chunks) {
              bytes.set(c, off)
              off += c.byteLength
            }
          }
          blobs.set(key, { bytes, contentType: opts.contentType })
          return { publicUrl: `${cleanBase}/${key}`, byteSize: bytes.byteLength }
        },
        catch: (e) => new PortError({ kind: "IO_ERROR", message: String(e) })
      }),
    get: (key) =>
      Effect.sync(() => {
        const found = blobs.get(key)
        if (!found) return null
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(found.bytes)
            controller.close()
          }
        })
        return { stream, contentType: found.contentType, byteSize: found.bytes.byteLength }
      }),
    delete: (key) =>
      Effect.sync(() => {
        blobs.delete(key)
      })
  })

  const kvLayer = Layer.succeed(KvStore, {
    get: (key) => Effect.sync(() => kvMap.get(key) ?? null),
    set: (key, value) =>
      Effect.sync(() => {
        kvMap.set(key, value)
      }),
    delete: (key) =>
      Effect.sync(() => {
        kvMap.delete(key)
      })
  })

  const searchLayer = Layer.succeed(SearchPort, {
    upsertDocuments: (docs) =>
      Effect.sync(() => {
        for (const d of docs) searchDocs.set(d.id, d)
      }),
    deleteDocuments: (ids) =>
      Effect.sync(() => {
        for (const id of ids) searchDocs.delete(id)
      }),
    query: (q) =>
      Effect.sync(() => {
        const needle = q.text.trim().toLowerCase()
        const hits = []
        for (const doc of searchDocs.values()) {
          if (q.entityTypes && q.entityTypes.length > 0 && !q.entityTypes.includes(doc.entityType)) {
            continue
          }
          const haystack = `${doc.title} ${doc.excerpt} ${doc.plaintext}`.toLowerCase()
          if (!needle || haystack.includes(needle)) {
            hits.push({
              id: doc.id,
              entityType: doc.entityType,
              title: doc.title,
              urlPath: doc.urlPath,
              snippet: doc.excerpt || doc.plaintext.slice(0, 120),
              score: doc.title.toLowerCase().includes(needle) ? 2 : 1
            })
          }
        }
        return hits.slice(0, q.limit)
      }),
    rebuildAll: (docs) =>
      Effect.sync(() => {
        searchDocs.clear()
        for (const d of docs) searchDocs.set(d.id, d)
      })
  })

  const commentLayer = Layer.succeed(CommentPort, {
    listForPost: (postId, opts) =>
      Effect.sync(() => {
        const list: CanonicalComment[] = []
        for (const c of commentsMap.values()) {
          if (c.postId !== postId) continue
          if (!opts?.includePending && c.status !== "approved") continue
          list.push(c)
        }
        return list
      }),
    listGlobalModeration: (opts) =>
      Effect.sync(() => {
        const counts: Record<CommentModerationStatus, number> = {
          approved: 0,
          pending: 0,
          spam: 0,
          trash: 0
        }
        const items: CanonicalComment[] = []
        for (const c of commentsMap.values()) {
          counts[c.status]++
          if (!opts.status || c.status === opts.status) {
            items.push(c)
          }
        }
        return { items: items.slice(0, opts.limit), counts, nextCursor: null }
      }),
    create: (input) =>
      Effect.sync(() => {
        const id = String(++commentSeq)
        const rec: CanonicalComment = { ...input, id, createdAt: new Date().toISOString() }
        commentsMap.set(id, rec)
        return rec
      }),
    moderate: (commentId, status) =>
      Effect.suspend(() => {
        const existing = commentsMap.get(commentId)
        if (!existing) {
          return Effect.fail(new PortError({ kind: "NOT_FOUND", message: `Comment ${commentId} not found` }))
        }
        const next: CanonicalComment = { ...existing, status }
        commentsMap.set(commentId, next)
        return Effect.succeed(next)
      }),
    delete: (commentId) =>
      Effect.sync(() => {
        commentsMap.delete(commentId)
      })
  })

  const subscriberLayer = Layer.succeed(SubscriberPort, {
    findByEmailOrLogin: (identifier) =>
      Effect.sync(() => {
        const low = identifier.toLowerCase()
        for (const s of subscribersMap.values()) {
          if (s.email.toLowerCase() === low || s.login.toLowerCase() === low) return s
        }
        return null
      }),
    getById: (id) => Effect.sync(() => subscribersMap.get(id) ?? null),
    create: (input) =>
      Effect.sync(() => {
        const id = `sub_${++subSeq}`
        const rec: SubscriberRecord = { ...input, id, createdAt: new Date().toISOString() }
        subscribersMap.set(id, rec)
        return rec
      }),
    update: (id, patch) =>
      Effect.suspend(() => {
        const existing = subscribersMap.get(id)
        if (!existing) {
          return Effect.fail(new PortError({ kind: "NOT_FOUND", message: `Subscriber ${id} not found` }))
        }
        const next: SubscriberRecord = { ...existing, ...patch, id }
        subscribersMap.set(id, next)
        return Effect.succeed(next)
      }),
    list: (opts) =>
      Effect.sync(() => {
        const all = [...subscribersMap.values()].filter((s) => !opts.role || s.roles.includes(opts.role))
        return { items: all.slice(0, opts.limit), total: all.length, nextCursor: null }
      })
  })

  const extStorageLayer = Layer.succeed(ExtensionStoragePort, {
    kvGet: (extSlug, key) => Effect.sync(() => extKvMap.get(`${extSlug}:${key}`) ?? null),
    kvSet: (extSlug, key, value) =>
      Effect.sync(() => {
        extKvMap.set(`${extSlug}:${key}`, value)
      }),
    kvDelete: (extSlug, key) =>
      Effect.sync(() => {
        extKvMap.delete(`${extSlug}:${key}`)
      }),
    kvList: (extSlug, prefix, limit) =>
      Effect.sync(() => {
        const fullPrefix = `${extSlug}:${prefix}`
        const keys: string[] = []
        for (const k of extKvMap.keys()) {
          if (k.startsWith(fullPrefix)) {
            keys.push(k.slice(extSlug.length + 1))
          }
        }
        return keys.slice(0, limit)
      })
  })

  const mailLayer = Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.sync(() => {
        sentEmails.push({ to: msg.to, subject: msg.subject })
        return { messageId: `msg_${sentEmails.length}` }
      })
  })

  const routeHookLayer = Layer.succeed(RouteLifecycleHook, {
    onPublicRoutesChanged: (summary) =>
      Effect.sync(() => {
        routeChanges.push(summary)
      })
  })

  const layer = Layer.mergeAll(
    sqlLayer,
    textCodecLayer,
    revisionLayer,
    blobLayer,
    kvLayer,
    searchLayer,
    commentLayer,
    subscriberLayer,
    extStorageLayer,
    mailLayer,
    routeHookLayer
  )

  return { db, layer, routeChanges, blobs, kvMap, extKvMap, sentEmails }
}

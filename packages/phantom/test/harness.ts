import { Database } from "bun:sqlite"
import { Effect, Layer, Stream } from "effect"
import * as Reactivity from "effect/reactivity/Reactivity"
import { SqlClient, SqlError, Statement } from "effect/sql"
import type { SqlConnection } from "effect/sql"
import {
  AudiencePort,
  type AudienceMemberRecord,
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
  SearchPort,
  TextColumnCodec
} from "../src/ports/index.ts"
import type { PhantomPorts } from "../src/types.ts"

export interface TestSpies {
  readonly db: Database
  readonly sentMails: Array<{ readonly to: string; readonly subject: string; readonly html: string; readonly text?: string }>
  readonly routeNotifications: Array<{
    readonly publishedPaths: ReadonlyArray<string>
    readonly redirects: ReadonlyArray<{ readonly from: string; readonly to: string; readonly permanent: boolean }>
  }>
  readonly revisions: Map<string, RevisionEntry[]>
  readonly blobs: Map<string, { readonly bytes: Uint8Array; readonly contentType: string; readonly publicUrl: string }>
  readonly kv: Map<string, string>
  readonly searchDocs: Map<string, SearchDocument>
  readonly comments: Map<string, CanonicalComment>
  readonly members: Map<string, AudienceMemberRecord>
  readonly extKv: Map<string, Uint8Array>
}

const makeBunSqliteClient = (db: Database): Layer.Layer<SqlClient.SqlClient> => {
  const compiler = Statement.makeCompilerSqlite()

  const runQuery = (sql: string, params: ReadonlyArray<unknown>): ReadonlyArray<any> => {
    const stmt = db.query(sql)
    const trimmed = sql.trim().toUpperCase()
    const binds = params.map((p) => (p === undefined ? null : p)) as any[]
    if (trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA") || trimmed.startsWith("WITH")) {
      return stmt.all(...binds) as ReadonlyArray<any>
    }
    stmt.run(...binds)
    return []
  }

  const wrap = <A>(fn: () => A): Effect.Effect<A, SqlError.SqlError> =>
    Effect.try({
      try: fn,
      catch: (cause) =>
        new SqlError.SqlError({
          reason: SqlError.classifySqliteError(cause)
        })
    })

  const conn: SqlConnection.Connection = {
    execute: (sql, params, transformRows) =>
      wrap(() => {
        const rows = runQuery(sql, params)
        return transformRows ? transformRows(rows) : rows
      }),
    executeRaw: (sql, params) => wrap(() => runQuery(sql, params)),
    executeStream: (sql, params, transformRows) =>
      Stream.fromIterableEffect(
        wrap(() => {
          const rows = runQuery(sql, params)
          return transformRows ? transformRows(rows) : rows
        })
      ),
    executeValues: (sql, params) =>
      wrap(() => {
        const stmt = db.query(sql)
        return stmt.values(...(params as any[])) as ReadonlyArray<ReadonlyArray<unknown>>
      }),
    executeValuesUnprepared: (sql, params) =>
      wrap(() => {
        const stmt = db.query(sql)
        return stmt.values(...(params as any[])) as ReadonlyArray<ReadonlyArray<unknown>>
      }),
    executeUnprepared: (sql, params, transformRows) =>
      wrap(() => {
        const rows = runQuery(sql, params)
        return transformRows ? transformRows(rows) : rows
      })
  }

  const acquirer = Effect.succeed(conn)

  return Layer.effect(
    SqlClient.SqlClient,
    SqlClient.make({
      acquirer,
      compiler,
      driver: "sqlite-bun-test",
      spanAttributes: [["db.system.name", "sqlite"]]
    })
  ).pipe(Layer.provide(Reactivity.layer))
}

export const createTestHarness = (siteUrl = "https://blog.example.test"): {
  readonly layer: Layer.Layer<PhantomPorts, never, never>
  readonly spies: TestSpies
} => {
  const db = new Database(":memory:")
  const sentMails: TestSpies["sentMails"] = []
  const routeNotifications: TestSpies["routeNotifications"] = []
  const revisions = new Map<string, RevisionEntry[]>()
  const blobs = new Map<string, { readonly bytes: Uint8Array; readonly contentType: string; readonly publicUrl: string }>()
  const kv = new Map<string, string>()
  const searchDocs = new Map<string, SearchDocument>()
  const comments = new Map<string, CanonicalComment>()
  const members = new Map<string, AudienceMemberRecord>()
  const extKv = new Map<string, Uint8Array>()

  const textCodecLayer = Layer.succeed(TextColumnCodec, {
    encode: (_ns, utf8) => Effect.succeed(utf8),
    decode: (raw) =>
      Effect.succeed(
        raw === null ? null : typeof raw === "string" ? raw : new TextDecoder().decode(raw)
      )
  })

  const revisionLayer = Layer.succeed(RevisionStore, {
    append: (entry) =>
      Effect.sync(() => {
        const key = `${entry.entityType}:${entry.entityId}`
        const list = revisions.get(key) ?? []
        const rev: RevisionEntry = { ...entry, revisionId: `rev_${list.length + 1}` }
        list.push(rev)
        revisions.set(key, list)
        return rev
      }),
    list: (entityType, entityId, limit) =>
      Effect.sync(() => {
        const list = revisions.get(`${entityType}:${entityId}`) ?? []
        return list
          .slice(-limit)
          .reverse()
          .map(({ sourcePayload: _sp, ...rest }) => rest)
      }),
    get: (entityType, entityId, revisionId) =>
      Effect.gen(function*() {
        const list = revisions.get(`${entityType}:${entityId}`) ?? []
        const found = list.find((r) => r.revisionId === revisionId)
        if (!found) {
          return yield* Effect.fail(new PortError({ kind: "NOT_FOUND", message: "Revision not found" }))
        }
        return found
      })
  })

  const blobLayer = Layer.succeed(BlobStore, {
    put: (key, bytes, opts) =>
      Effect.promise(async () => {
        let buf: Uint8Array
        if (bytes instanceof Uint8Array) {
          buf = bytes
        } else {
          const reader = bytes.getReader()
          const chunks: Uint8Array[] = []
          let total = 0
          for (;;) {
            const { done, value } = await reader.read()
            if (done) break
            chunks.push(value)
            total += value.byteLength
          }
          buf = new Uint8Array(total)
          let offset = 0
          for (const c of chunks) {
            buf.set(c, offset)
            offset += c.byteLength
          }
        }
        const publicUrl = `${siteUrl.replace(/\/+$/, "")}/${key.replace(/^\/+/, "")}`
        blobs.set(key, { bytes: buf, contentType: opts.contentType, publicUrl })
        return { publicUrl, byteSize: buf.byteLength }
      }),
    get: (key) =>
      Effect.sync(() => {
        const item = blobs.get(key)
        if (!item) return null
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(item.bytes)
            controller.close()
          }
        })
        return { stream, contentType: item.contentType, byteSize: item.bytes.byteLength }
      }),
    delete: (key) =>
      Effect.sync(() => {
        blobs.delete(key)
      })
  })

  const kvLayer = Layer.succeed(KvStore, {
    get: (key) => Effect.sync(() => kv.get(key) ?? null),
    set: (key, value) =>
      Effect.sync(() => {
        kv.set(key, value)
      }),
    delete: (key) =>
      Effect.sync(() => {
        kv.delete(key)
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
        const needle = q.text.toLowerCase()
        const hits = [...searchDocs.values()]
          .filter((d) => {
            if (q.locale && d.locale !== q.locale) return false
            if (q.entityTypes && !q.entityTypes.includes(d.entityType)) return false
            return (
              d.title.toLowerCase().includes(needle) ||
              d.plaintext.toLowerCase().includes(needle) ||
              d.taxonomySlugs.some((t) => t.toLowerCase().includes(needle))
            )
          })
          .slice(0, q.limit)
          .map((d) => ({
            id: d.id,
            entityType: d.entityType,
            title: d.title,
            urlPath: d.urlPath,
            snippet: d.excerpt,
            score: d.title.toLowerCase().includes(needle) ? 2 : 1
          }))
        return hits
      }),
    rebuildAll: (docs) =>
      Effect.sync(() => {
        searchDocs.clear()
        for (const d of docs) searchDocs.set(d.id, d)
      })
  })

  const commentLayer = Layer.succeed(CommentPort, {
    listForPost: (postId, opts) =>
      Effect.sync(() =>
        [...comments.values()].filter(
          (c) => c.postId === postId && (opts?.includePending ? true : c.status === "approved")
        )
      ),
    listGlobalModeration: (opts) =>
      Effect.sync(() => {
        const all = [...comments.values()]
        const counts: Record<CommentModerationStatus, number> = {
          approved: 0,
          pending: 0,
          spam: 0,
          trash: 0
        }
        for (const c of all) counts[c.status]++
        const filtered = opts.status ? all.filter((c) => c.status === opts.status) : all
        return { items: filtered.slice(0, opts.limit), counts, nextCursor: null }
      }),
    create: (input) =>
      Effect.sync(() => {
        const created: CanonicalComment = {
          ...input,
          id: `cmt_${comments.size + 1}`,
          createdAt: new Date().toISOString()
        }
        comments.set(created.id, created)
        return created
      }),
    moderate: (commentId, status) =>
      Effect.gen(function*() {
        const existing = comments.get(commentId)
        if (!existing) return yield* Effect.fail(new PortError({ kind: "NOT_FOUND", message: "Comment not found" }))
        const updated = { ...existing, status }
        comments.set(commentId, updated)
        return updated
      }),
    delete: (commentId) =>
      Effect.sync(() => {
        comments.delete(commentId)
      })
  })

  const audienceLayer = Layer.succeed(AudiencePort, {
    findByEmail: (email) =>
      Effect.sync(() => [...members.values()].find((m) => m.email.toLowerCase() === email.toLowerCase()) ?? null),
    getById: (id) => Effect.sync(() => members.get(id) ?? null),
    upsert: (input) =>
      Effect.sync(() => {
        const byId = input.id ? members.get(input.id) : undefined
        const byEmail = [...members.values()].find((m) => m.email.toLowerCase() === input.email.toLowerCase())
        const prev = byId ?? byEmail
        const record: AudienceMemberRecord = {
          id: prev?.id ?? input.id ?? `mem_${members.size + 1}`,
          email: input.email.toLowerCase(),
          name: input.name !== undefined ? input.name : (prev?.name ?? null),
          status: input.status ?? prev?.status ?? "free",
          labels: input.labels ?? prev?.labels ?? [],
          tierIds: input.tierIds ?? prev?.tierIds ?? ["tier_free"],
          newsletterIds: input.newsletterIds ?? prev?.newsletterIds ?? ["newsletter_default"],
          createdAt: prev?.createdAt ?? new Date().toISOString()
        }
        members.set(record.id, record)
        return record
      }),
    delete: (id) =>
      Effect.sync(() => {
        members.delete(id)
      }),
    list: (opts) =>
      Effect.sync(() => {
        const all = [...members.values()].filter((m) => (!opts.status ? true : m.status === opts.status))
        return { items: all.slice(0, opts.limit), total: all.length, nextCursor: null }
      })
  })

  const extLayer = Layer.succeed(ExtensionStoragePort, {
    kvGet: (slug, key) => Effect.sync(() => extKv.get(`${slug}:${key}`) ?? null),
    kvSet: (slug, key, value) =>
      Effect.sync(() => {
        extKv.set(`${slug}:${key}`, value)
      }),
    kvDelete: (slug, key) =>
      Effect.sync(() => {
        extKv.delete(`${slug}:${key}`)
      }),
    kvList: (slug, prefix, limit) =>
      Effect.sync(() =>
        [...extKv.keys()]
          .filter((k) => k.startsWith(`${slug}:${prefix}`))
          .map((k) => k.slice(slug.length + 1))
          .slice(0, limit)
      )
  })

  const mailLayer = Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.sync(() => {
        sentMails.push({ to: msg.to, subject: msg.subject, html: msg.html, text: msg.text })
        return { messageId: `msg_${sentMails.length}` }
      })
  })

  const routeHookLayer = Layer.succeed(RouteLifecycleHook, {
    onPublicRoutesChanged: (summary) =>
      Effect.sync(() => {
        routeNotifications.push(summary)
      })
  })

  const layer = Layer.mergeAll(
    makeBunSqliteClient(db),
    textCodecLayer,
    revisionLayer,
    blobLayer,
    kvLayer,
    searchLayer,
    commentLayer,
    audienceLayer,
    extLayer,
    mailLayer,
    routeHookLayer
  )

  return {
    layer,
    spies: {
      db,
      sentMails,
      routeNotifications,
      revisions,
      blobs,
      kv,
      searchDocs,
      comments,
      members,
      extKv
    }
  }
}

import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import {
  AudiencePort,
  BlobStore,
  CommentPort,
  ExtensionStoragePort,
  KvStore,
  MailPort,
  RevisionStore,
  RouteLifecycleHook,
  SearchPort,
  TextColumnCodec
} from "@spookysh/phantom/ports"
import {
  createStandaloneHandler,
  makeStandaloneSqliteLayer,
  parseCliArgs,
  startStandaloneServer
} from "../src/index.ts"

describe("spooky-phantom standalone CLI & runtime", () => {
  test("parses CLI arguments cleanly", () => {
    const parsed = parseCliArgs(
      ["--port", "4010", "--db", "/tmp/phantom.db", "--site-url", "https://blog.example.com"],
      {}
    )
    expect(parsed.help).toBe(false)
    expect(parsed.config.port).toBe(4010)
    expect(parsed.config.dbPath).toBe("/tmp/phantom.db")
    expect(parsed.config.siteUrl).toBe("https://blog.example.com")

    const mem = parseCliArgs(["--port=4020", "--db=:memory:"], {})
    expect(mem.config.port).toBe(4020)
    expect(mem.config.dbPath).toBe(":memory:")
    expect(mem.config.mediaDir).toBe(":memory:")

    const help = parseCliArgs(["--help"], {})
    expect(help.help).toBe(true)

    expect(() => parseCliArgs(["--port", "invalid"], {})).toThrow(/Invalid --port/)
  })

  test("standalone SQLite layer implements SqlClient and all @spookysh/phantom/ports", async () => {
    const routesObserved: Array<number> = []
    const runtime = makeStandaloneSqliteLayer({
      dbPath: ":memory:",
      mediaDir: ":memory:",
      siteUrl: "http://localhost:3000",
      onRoutesChanged: (summary) => routesObserved.push(summary.publishedPaths.length)
    })

    try {
      const result = await Effect.runPromise(
        Effect.gen(function*() {
          const sql = yield* SqlClient.SqlClient
          yield* sql`CREATE TABLE sample (id INTEGER PRIMARY KEY, name TEXT)`
          yield* sql`INSERT INTO sample (name) VALUES (${"spooky"})`
          const rows = yield* sql<{ name: string }>`SELECT name FROM sample`

          const codec = yield* TextColumnCodec
          const encoded = yield* codec.encode("body", "hello world")
          const decoded = yield* codec.decode(encoded)

          const revStore = yield* RevisionStore
          const rev = yield* revStore.append({
            entityType: "post",
            entityId: "p1",
            authorId: "u1",
            title: "First",
            sourcePayload: '{"root":{}}',
            createdAt: new Date().toISOString()
          })
          const revs = yield* revStore.list("post", "p1", 10)
          const fetchedRev = yield* revStore.get("post", "p1", rev.revisionId)

          const blobs = yield* BlobStore
          const putRes = yield* blobs.put("uploads/hello.txt", new TextEncoder().encode("hi-blob"), {
            contentType: "text/plain"
          })
          const gotBlob = yield* blobs.get("uploads/hello.txt")

          const kv = yield* KvStore
          yield* kv.set("k1", "v1", 60)
          const kvVal = yield* kv.get("k1")

          const search = yield* SearchPort
          yield* search.upsertDocuments([
            {
              id: "doc-1",
              entityType: "post",
              slug: "hello-spooky",
              urlPath: "/hello-spooky/",
              title: "Hello Spooky",
              excerpt: "Clean OSS engine",
              plaintext: "Clean OSS engine running on SQLite",
              taxonomySlugs: ["news"],
              locale: "en",
              publishedAt: new Date().toISOString()
            }
          ])
          const hits = yield* search.query({ text: "Spooky", limit: 5 })

          const comments = yield* CommentPort
          const createdComment = yield* comments.create({
            postId: "p1",
            parentId: null,
            authorName: "Alice",
            authorEmail: "alice@example.com",
            authorUrl: null,
            memberOrUserId: null,
            contentHtml: "<p>Nice post!</p>",
            contentRaw: "Nice post!",
            status: "pending"
          })
          const approved = yield* comments.moderate(createdComment.id, "approved")
          const postComments = yield* comments.listForPost("p1")

          const audience = yield* AudiencePort
          const member = yield* audience.upsert({ email: "reader@example.com", name: "Reader", status: "free" })
          const membersList = yield* audience.list({ limit: 10 })

          const extKv = yield* ExtensionStoragePort
          yield* extKv.kvSet("seo-plugin", "meta:title", new TextEncoder().encode("SEO"))
          const extVal = yield* extKv.kvGet("seo-plugin", "meta:title")
          const extKeys = yield* extKv.kvList("seo-plugin", "meta:", 10)

          const mail = yield* MailPort
          const sent = yield* mail.sendTransactional({
            to: "reader@example.com",
            subject: "Welcome",
            html: "<p>Welcome</p>"
          })

          const routeHook = yield* RouteLifecycleHook
          yield* routeHook.onPublicRoutesChanged({ publishedPaths: ["/", "/hello-spooky/"], redirects: [] })

          return {
            sqlName: rows[0]?.name,
            decoded,
            revCount: revs.length,
            revTitle: fetchedRev.title,
            blobUrl: putRes.publicUrl,
            blobBytes: gotBlob?.byteSize,
            kvVal,
            hitCount: hits.length,
            commentStatus: approved.status,
            postCommentCount: postComments.length,
            memberId: member.id,
            membersTotal: membersList.total,
            extText: extVal ? new TextDecoder().decode(extVal) : null,
            extKeys,
            messageId: sent.messageId
          }
        }).pipe(Effect.provide(runtime.layer))
      )

      expect(result.sqlName).toBe("spooky")
      expect(result.decoded).toBe("hello world")
      expect(result.revCount).toBe(1)
      expect(result.revTitle).toBe("First")
      expect(result.blobUrl).toBe("http://localhost:3000/content/media/uploads/hello.txt")
      expect(result.blobBytes).toBe(7)
      expect(result.kvVal).toBe("v1")
      expect(result.hitCount).toBe(1)
      expect(result.commentStatus).toBe("approved")
      expect(result.postCommentCount).toBe(1)
      expect(result.membersTotal).toBe(1)
      expect(result.extText).toBe("SEO")
      expect(result.extKeys).toEqual(["meta:title"])
      expect(result.messageId).toMatch(/^local-/)
      expect(routesObserved).toEqual([2])
    } finally {
      runtime.close()
    }
  })

  test("serves live Phantom (Ghost 6.80-compatible) HTTP routes via standalone handler", async () => {
    const { config } = parseCliArgs(
      ["--port", "0", "--db", ":memory:", "--site-url", "http://localhost:4321", "--title", "Phantom Standalone"],
      {}
    )
    const instance = await createStandaloneHandler(config)
    try {
      const healthRes = await instance.fetch(new Request("http://localhost:4321/healthz"))
      expect(healthRes.status).toBe(200)
      const health = (await healthRes.json()) as { ok: boolean; siteId: string }
      expect(health.ok).toBe(true)
      expect(health.siteId).toBe("standalone")

      const homeRes = await instance.fetch(new Request("http://localhost:4321/"))
      expect(homeRes.status).toBe(200)
      expect(homeRes.headers.get("content-type")).toContain("text/html")

      const adminRes = await instance.fetch(new Request("http://localhost:4321/ghost/"))
      expect(adminRes.status).toBe(200)

      const rssRes = await instance.fetch(new Request("http://localhost:4321/rss/"))
      expect(rssRes.status).toBe(200)
      expect(await rssRes.text()).toContain("<rss")

      const sitemapRes = await instance.fetch(new Request("http://localhost:4321/sitemap.xml"))
      expect(sitemapRes.status).toBe(200)
      expect(await sitemapRes.text()).toContain("sitemap")
    } finally {
      instance.close()
    }
  })

  test("serves live Phantom HTTP server via startStandaloneServer", async () => {
    const { config } = parseCliArgs(
      ["--port", "0", "--db", ":memory:", "--title", "Phantom Live Server"],
      {}
    )
    const server = await startStandaloneServer(config)
    try {
      const healthRes = await fetch(`${server.url}/healthz`)
      expect(healthRes.status).toBe(200)
      const health = (await healthRes.json()) as { ok: boolean }
      expect(health.ok).toBe(true)

      const homeRes = await fetch(`${server.url}/`)
      expect(homeRes.status).toBe(200)
      expect(await homeRes.text()).toContain("Phantom Live Server")

      const adminRes = await fetch(`${server.url}/ghost/`)
      expect(adminRes.status).toBe(200)
    } finally {
      await server.stop()
    }
  })
})

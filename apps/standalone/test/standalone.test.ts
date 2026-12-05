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
  SubscriberPort,
  TextColumnCodec
} from "@spookysh/core/ports"
import {
  createStandaloneHandler,
  makeStandaloneSqliteLayer,
  parseCliArgs,
  startStandaloneServer
} from "../src/index.ts"

describe("spooky-cms standalone CLI & runtime", () => {
  test("parses CLI arguments for kage and fumi engines", () => {
    const kage = parseCliArgs(
      ["--engine", "kage", "--port", "4010", "--db", "/tmp/kage.db", "--site-url", "https://blog.example.com"],
      {}
    )
    expect(kage.help).toBe(false)
    expect(kage.config.engine).toBe("kage")
    expect(kage.config.port).toBe(4010)
    expect(kage.config.dbPath).toBe("/tmp/kage.db")
    expect(kage.config.siteUrl).toBe("https://blog.example.com")

    const fumi = parseCliArgs(["--engine=fumi", "--port=4020", "--db=:memory:"], {})
    expect(fumi.config.engine).toBe("fumi")
    expect(fumi.config.port).toBe(4020)
    expect(fumi.config.dbPath).toBe(":memory:")
    expect(fumi.config.mediaDir).toBe(":memory:")

    const help = parseCliArgs(["--help"], {})
    expect(help.help).toBe(true)

    expect(() => parseCliArgs(["--engine", "invalid"], {})).toThrow(/Invalid --engine/)
  })

  test("standalone SQLite layer implements SqlClient and all @spookysh/core/ports", async () => {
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

          const subscribers = yield* SubscriberPort
          const sub = yield* subscribers.create({
            login: "bob",
            email: "bob@example.com",
            displayName: "Bob",
            passwordHash: "hash",
            roles: ["subscriber"],
            meta: {}
          })
          const foundSub = yield* subscribers.findByEmailOrLogin("bob@example.com")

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
            subEmail: foundSub?.email,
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
      expect(result.subEmail).toBe("bob@example.com")
      expect(result.membersTotal).toBe(1)
      expect(result.extText).toBe("SEO")
      expect(result.extKeys).toEqual(["meta:title"])
      expect(result.messageId).toMatch(/^local-/)
      expect(routesObserved).toEqual([2])
    } finally {
      runtime.close()
    }
  })

  test("serves live Kage (Ghost 6.80-compatible) HTTP routes via standalone handler", async () => {
    const { config } = parseCliArgs(
      ["--engine", "kage", "--port", "0", "--db", ":memory:", "--site-url", "http://localhost:4321", "--title", "Kage Standalone"],
      {}
    )
    const instance = await createStandaloneHandler(config)
    try {
      const healthRes = await instance.fetch(new Request("http://localhost:4321/healthz"))
      expect(healthRes.status).toBe(200)
      const health = (await healthRes.json()) as { ok: boolean; engine: string }
      expect(health.ok).toBe(true)
      expect(health.engine).toBe("kage")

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

  test("serves live Fumi (WordPress 7.1.5-compatible) HTTP server via startStandaloneServer", async () => {
    const { config } = parseCliArgs(
      ["--engine", "fumi", "--port", "0", "--db", ":memory:", "--title", "Fumi Standalone"],
      {}
    )
    const server = await startStandaloneServer(config)
    try {
      const healthRes = await fetch(`${server.url}/healthz`)
      expect(healthRes.status).toBe(200)
      const health = (await healthRes.json()) as { ok: boolean; engine: string }
      expect(health.ok).toBe(true)
      expect(health.engine).toBe("fumi")

      const discoveryRes = await fetch(`${server.url}/wp-json/`)
      expect(discoveryRes.status).toBe(200)
      const discovery = (await discoveryRes.json()) as { namespaces: ReadonlyArray<string> }
      expect(discovery.namespaces).toContain("wp/v2")

      const postsRes = await fetch(`${server.url}/wp-json/wp/v2/posts`)
      expect(postsRes.status).toBe(200)
      expect(Array.isArray(await postsRes.json())).toBe(true)

      const adminRes = await fetch(`${server.url}/wp-admin/`)
      expect(adminRes.status).toBe(200)
      expect(adminRes.headers.get("content-type")).toContain("text/html")

      const loginRes = await fetch(`${server.url}/wp-login.php`)
      expect(loginRes.status).toBe(200)
    } finally {
      await server.stop()
    }
  })
})

import { afterAll, describe, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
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
import { makeSqliteLocalLayer, type LocalMailOutboxEntry } from "../src/index.ts"

const tempDir = mkdtempSync(join(tmpdir(), "spooky-sqlite-local-test-"))
afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

describe("@spookysh/adapter-sqlite-local", () => {
  test("exercises SqlClient + all 11 @spookysh/core/ports on a single SQLite file & local FS", async () => {
    const outbox: Array<LocalMailOutboxEntry> = []
    const layer = makeSqliteLocalLayer({
      dbPath: join(tempDir, "site.db"),
      mediaDir: join(tempDir, "media"),
      publicMediaUrlPrefix: "https://cms.local/media",
      mail: { outbox }
    })

    const summary = await Effect.runPromise(
      Effect.gen(function* () {
        // 0. SqlClient + transactions
        const sql = yield* SqlClient.SqlClient
        yield* sql.unsafe("CREATE TABLE IF NOT EXISTS tx_demo (id INTEGER PRIMARY KEY, name TEXT NOT NULL);")
        yield* sql.withTransaction(
          sql`INSERT INTO tx_demo (name) VALUES (${"committed"})`
        )
        const txRows = yield* sql<{ name: string }>`SELECT name FROM tx_demo`

        // 1. TextColumnCodec
        const codec = yield* TextColumnCodec
        const encoded = yield* codec.encode("posts.html", "<p>Plain UTF-8</p>")
        const decoded = yield* codec.decode(encoded)

        // 2. RevisionStore
        const revisions = yield* RevisionStore
        const rev1 = yield* revisions.append({
          entityType: "post",
          entityId: "p-1",
          authorId: "u-1",
          title: "Draft 1",
          sourcePayload: "{\"v\":1}",
          createdAt: "2026-12-05T00:00:00.000Z"
        })
        const revList = yield* revisions.list("post", "p-1", 10)
        const revLoaded = yield* revisions.get("post", "p-1", rev1.revisionId)

        // 3. BlobStore
        const blobs = yield* BlobStore
        const putRes = yield* blobs.put("2026/12/hello.txt", new TextEncoder().encode("Hello blob!"), {
          contentType: "text/plain; charset=utf-8"
        })
        const gotBlob = yield* blobs.get("2026/12/hello.txt")
        const blobText = gotBlob ? yield* Effect.promise(() => new Response(gotBlob.stream).text()) : null
        yield* blobs.delete("2026/12/hello.txt")
        const deletedBlob = yield* blobs.get("2026/12/hello.txt")

        // 4. KvStore
        const kv = yield* KvStore
        yield* kv.set("theme:active", "Source", 60)
        const kvVal = yield* kv.get("theme:active")
        yield* kv.delete("theme:active")
        const kvAfterDel = yield* kv.get("theme:active")

        // 5. SearchPort (FTS5)
        const search = yield* SearchPort
        yield* search.upsertDocuments([
          {
            id: "doc-1",
            entityType: "post",
            slug: "effect-v4-cms",
            urlPath: "/effect-v4-cms/",
            title: "Effect v4 Host-Agnostic CMS",
            excerpt: "Zero Cloudflare coupling in OSS",
            plaintext: "Spooky CMS runs cleanly on local SQLite with FTS5 search.",
            taxonomySlugs: ["engineering"],
            locale: "en",
            publishedAt: "2026-12-05T00:00:00.000Z"
          }
        ])
        const hits = yield* search.query({ text: "SQLite FTS5", limit: 5 })

        // 6. CommentPort (standard AUTOINCREMENT IDs)
        const comments = yield* CommentPort
        const c1 = yield* comments.create({
          postId: "p-1",
          parentId: null,
          authorName: "Alice",
          authorEmail: "alice@example.com",
          authorUrl: null,
          memberOrUserId: null,
          contentHtml: "<p>Great post!</p>",
          contentRaw: "Great post!",
          status: "pending"
        })
        const c1Approved = yield* comments.moderate(c1.id, "approved")
        const postComments = yield* comments.listForPost("p-1")
        const modQueue = yield* comments.listGlobalModeration({ limit: 10 })

        // 7. SubscriberPort
        const subs = yield* SubscriberPort
        const sub = yield* subs.create({
          login: "ada",
          email: "ada@example.com",
          displayName: "Ada Lovelace",
          passwordHash: "$wp$2y$10$demo",
          roles: ["administrator"],
          meta: { locale: "en_US" }
        })
        const foundSub = yield* subs.findByEmailOrLogin("ADA@example.com")
        const updatedSub = yield* subs.update(sub.id, { displayName: "Ada Byron" })
        const subList = yield* subs.list({ role: "administrator", limit: 10 })

        // 8. AudiencePort
        const audience = yield* AudiencePort
        const member = yield* audience.upsert({
          email: "reader@example.com",
          name: "Reader One",
          status: "paid",
          labels: ["vip"],
          tierIds: ["tier-pro"],
          newsletterIds: ["nl-main"]
        })
        const foundMember = yield* audience.findByEmail("reader@example.com")
        const audienceList = yield* audience.list({ status: "paid", limit: 10 })

        // 9. ExtensionStoragePort
        const extStore = yield* ExtensionStoragePort
        yield* extStore.kvSet("spooky.forms", "submission:1", new TextEncoder().encode("ok"))
        yield* extStore.kvSet("spooky.forms", "submission:2", new TextEncoder().encode("ok2"))
        const extKeys = yield* extStore.kvList("spooky.forms", "submission:", 10)
        const extVal = yield* extStore.kvGet("spooky.forms", "submission:1")

        // 10. MailPort
        const mail = yield* MailPort
        const mailRes = yield* mail.sendTransactional({
          to: "user@example.com",
          subject: "Welcome",
          html: "<p>Hello!</p>"
        })

        // 11. RouteLifecycleHook
        const routeHook = yield* RouteLifecycleHook
        yield* routeHook.onPublicRoutesChanged({ publishedPaths: ["/"], redirects: [] })

        return {
          txRows,
          decoded,
          revCount: revList.length,
          revPayload: revLoaded.sourcePayload,
          putUrl: putRes.publicUrl,
          blobText,
          deletedBlob,
          kvVal,
          kvAfterDel,
          hits,
          commentId: c1.id,
          c1Status: c1Approved.status,
          postCommentsCount: postComments.length,
          approvedCount: modQueue.counts.approved,
          foundSubLogin: foundSub?.login,
          updatedSubName: updatedSub.displayName,
          subTotal: subList.total,
          memberId: member.id,
          foundMemberStatus: foundMember?.status,
          audienceTotal: audienceList.total,
          extKeys,
          extValText: extVal ? new TextDecoder().decode(extVal) : null,
          mailId: mailRes.messageId
        }
      }).pipe(Effect.provide(layer))
    )

    expect(summary.txRows).toEqual([{ name: "committed" }])
    expect(summary.decoded).toBe("<p>Plain UTF-8</p>")
    expect(summary.revCount).toBe(1)
    expect(summary.revPayload).toBe("{\"v\":1}")
    expect(summary.putUrl).toBe("https://cms.local/media/2026/12/hello.txt")
    expect(summary.blobText).toBe("Hello blob!")
    expect(summary.deletedBlob).toBeNull()
    expect(summary.kvVal).toBe("Source")
    expect(summary.kvAfterDel).toBeNull()
    expect(summary.hits.length).toBe(1)
    expect(summary.hits[0]?.id).toBe("doc-1")
    expect(summary.commentId).toBe("1")
    expect(summary.c1Status).toBe("approved")
    expect(summary.postCommentsCount).toBe(1)
    expect(summary.approvedCount).toBe(1)
    expect(summary.foundSubLogin).toBe("ada")
    expect(summary.updatedSubName).toBe("Ada Byron")
    expect(summary.subTotal).toBe(1)
    expect(summary.foundMemberStatus).toBe("paid")
    expect(summary.audienceTotal).toBe(1)
    expect(summary.extKeys).toEqual(["submission:1", "submission:2"])
    expect(summary.extValText).toBe("ok")
    expect(summary.mailId).toMatch(/^local-/)
    expect(outbox.length).toBe(1)
  })
})

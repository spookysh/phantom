import { describe, expect, test } from "bun:test"
import { createServer } from "node:net"
import { Effect } from "effect"
import { BlobStore, MailPort } from "@spookysh/phantom/ports"
import {
  makeS3BlobStoreLayer,
  makeS3SmtpLayer,
  makeSmtpMailPortLayer,
  makeWebhookMailPortLayer,
  signAwsV4Request
} from "../src/index.ts"

describe("@spookysh/adapter-s3-smtp", () => {
  test("signAwsV4Request produces deterministic AWS4-HMAC-SHA256 signature matching official AWS S3 vector", async () => {
    // Official AWS SigV4 GET Object test vector
    const signed = await signAwsV4Request({
      method: "GET",
      url: "https://examplebucket.s3.amazonaws.com/test.txt",
      region: "us-east-1",
      service: "s3",
      credentials: {
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY"
      },
      headers: {
        Range: "bytes=0-9"
      },
      date: new Date("2013-05-24T00:00:00.000Z")
    })

    expect(signed.amzDate).toBe("20130524T000000Z")
    expect(signed.payloadHash).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
    expect(signed.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41"
    )
  })

  test("S3BlobStore signs and executes PUT, GET, and DELETE requests", async () => {
    const store = new Map<string, { bytes: Uint8Array; contentType: string }>()
    const seenAuthHeaders: Array<string> = []

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url
      const headers = new Headers(init?.headers)
      const auth = headers.get("authorization") ?? ""
      seenAuthHeaders.push(auth)
      const method = (init?.method ?? "GET").toUpperCase()

      if (method === "PUT") {
        const body = init?.body instanceof Uint8Array ? init.body : new Uint8Array(0)
        store.set(url, {
          bytes: new Uint8Array(body),
          contentType: headers.get("content-type") ?? "application/octet-stream"
        })
        return new Response(null, { status: 200 })
      }
      if (method === "GET") {
        const item = store.get(url)
        if (!item) return new Response("Not Found", { status: 404 })
        return new Response(item.bytes, {
          status: 200,
          headers: {
            "content-type": item.contentType,
            "content-length": String(item.bytes.byteLength)
          }
        })
      }
      if (method === "DELETE") {
        store.delete(url)
        return new Response(null, { status: 204 })
      }
      return new Response(null, { status: 405 })
    }) as typeof globalThis.fetch

    const layer = makeS3BlobStoreLayer({
      endpoint: "https://s3.local.example",
      region: "us-east-1",
      bucket: "spooky-media",
      credentials: { accessKeyId: "test-key", secretAccessKey: "test-secret" },
      publicUrlBase: "https://cdn.example.com",
      fetch: mockFetch
    })

    const res = await Effect.runPromise(
      Effect.gen(function* () {
        const blobs = yield* BlobStore
        const put = yield* blobs.put("uploads/logo.txt", new TextEncoder().encode("spooky"), {
          contentType: "text/plain",
          cacheControl: "public, max-age=31536000"
        })
        const got = yield* blobs.get("uploads/logo.txt")
        const text = got ? yield* Effect.promise(() => new Response(got.stream).text()) : null
        yield* blobs.delete("uploads/logo.txt")
        const afterDel = yield* blobs.get("uploads/logo.txt")
        return { put, text, afterDel }
      }).pipe(Effect.provide(layer))
    )

    expect(res.put.publicUrl).toBe("https://cdn.example.com/uploads/logo.txt")
    expect(res.put.byteSize).toBe(6)
    expect(res.text).toBe("spooky")
    expect(res.afterDel).toBeNull()
    expect(seenAuthHeaders.every((h) => h.startsWith("AWS4-HMAC-SHA256 "))).toBe(true)
  })

  test("WebhookMailPort delivers transactional & bulk campaign payloads", async () => {
    const received: Array<Record<string, unknown>> = []
    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      received.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>)
      return new Response(JSON.stringify({ messageId: `msg-${received.length}` }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    }) as typeof globalThis.fetch

    const layer = makeS3SmtpLayer({
      s3: {
        endpoint: "https://s3.local.example",
        region: "us-east-1",
        bucket: "media",
        credentials: { accessKeyId: "k", secretAccessKey: "s" },
        fetch: mockFetch
      },
      mail: {
        mode: "webhook",
        endpoint: "https://mail.local.example/send",
        fromEmail: "noreply@spooky.local",
        defaultFromName: "Spooky",
        apiKey: "secret-key",
        fetch: mockFetch
      }
    })

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const mail = yield* MailPort
        const tx = yield* mail.sendTransactional({
          to: "reader@example.com",
          subject: "Hello",
          html: "<p>Welcome</p>"
        })
        const bulk = mail.dispatchBulkCampaign
          ? yield* mail.dispatchBulkCampaign("camp-1", [
              {
                recipientEmail: "a@example.com",
                renderedHtml: "<p>Issue 1</p>",
                unsubscribeUrl: "https://spooky.local/unsub/a"
              }
            ])
          : { queued: 0 }
        return { tx, bulk }
      }).pipe(Effect.provide(layer))
    )

    expect(result.tx.messageId).toBe("msg-1")
    expect(result.bulk.queued).toBe(1)
    expect(received.length).toBe(2)
    expect(received[0]?.to).toBe("reader@example.com")
  })

  test("SmtpMailPort executes RFC 5321 SMTP session against loopback TCP server", async () => {
    const commands: Array<string> = []
    const server = createServer((socket) => {
      let inData = false
      socket.write("220 mock-smtp.local ESMTP ready\r\n")
      socket.on("data", (chunk) => {
        const text = chunk.toString("utf8")
        if (inData) {
          if (text.includes("\r\n.\r\n")) {
            inData = false
            commands.push("DATA_BODY")
            socket.write("250 2.0.0 OK queued\r\n")
          }
          return
        }
        for (const line of text.split("\r\n").filter(Boolean)) {
          commands.push(line.split(" ")[0] ?? line)
          if (line.startsWith("EHLO")) socket.write("250-mock-smtp.local\r\n250 AUTH PLAIN\r\n")
          else if (line.startsWith("AUTH")) socket.write("235 Authentication succeeded\r\n")
          else if (line.startsWith("MAIL FROM")) socket.write("250 OK\r\n")
          else if (line.startsWith("RCPT TO")) socket.write("250 OK\r\n")
          else if (line === "DATA") {
            inData = true
            socket.write("354 Start mail input\r\n")
          } else if (line === "QUIT") {
            socket.write("221 Bye\r\n")
            socket.end()
          }
        }
      })
    })

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()))
    const addr = server.address()
    const port = typeof addr === "object" && addr ? addr.port : 0

    try {
      const layer = makeSmtpMailPortLayer({
        host: "127.0.0.1",
        port,
        username: "spooky",
        password: "secret",
        fromEmail: "noreply@spooky.local"
      })
      const res = await Effect.runPromise(
        Effect.gen(function* () {
          const mail = yield* MailPort
          return yield* mail.sendTransactional({
            to: "dest@example.com",
            subject: "SMTP Test",
            html: "<p>Direct SMTP works!</p>"
          })
        }).pipe(Effect.provide(layer))
      )
      expect(res.messageId).toContain("@spooky.local>")
      expect(commands).toContain("EHLO")
      expect(commands).toContain("AUTH")
      expect(commands).toContain("MAIL")
      expect(commands).toContain("RCPT")
      expect(commands).toContain("DATA")
      expect(commands).toContain("DATA_BODY")
    } finally {
      server.close()
    }
  })
})

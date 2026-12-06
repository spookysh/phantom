import { Effect, Layer } from "effect"
import { BlobStore, PortError } from "@spookysh/phantom/ports"
import { signAwsV4Request, type AwsV4Credentials } from "./sigv4.ts"

export interface S3BlobStoreConfig {
  readonly endpoint: string
  readonly region: string
  readonly bucket: string
  readonly credentials: AwsV4Credentials
  readonly forcePathStyle?: boolean
  readonly publicUrlBase?: string
  readonly keyPrefix?: string
  readonly fetch?: typeof globalThis.fetch
}

async function toBytes(input: Uint8Array | ReadableStream<Uint8Array>): Promise<Uint8Array> {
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

function buildObjectUrl(config: S3BlobStoreConfig, rawKey: string): { readonly objectUrl: URL; readonly cleanKey: string } {
  const prefix = (config.keyPrefix ?? "").replace(/^\/+|\/+$/g, "")
  const normalizedKey = rawKey.replace(/^\/+/, "")
  const cleanKey = prefix ? `${prefix}/${normalizedKey}` : normalizedKey
  const encodedKey = cleanKey
    .split("/")
    .map((seg) => encodeURIComponent(seg))
    .join("/")

  const base = new URL(config.endpoint)
  if (config.forcePathStyle ?? true) {
    const basePath = base.pathname.replace(/\/+$/, "")
    base.pathname = `${basePath}/${encodeURIComponent(config.bucket)}/${encodedKey}`
    return { objectUrl: base, cleanKey }
  }
  base.hostname = `${config.bucket}.${base.hostname}`
  base.pathname = `/${encodedKey}`
  return { objectUrl: base, cleanKey }
}

/**
 * Pure Web Crypto AWS SigV4 S3-compatible `BlobStore` layer.
 * Zero AWS SDK dependencies; works across Bun, Node, and WinterCG runtimes.
 */
export function makeS3BlobStoreLayer(config: S3BlobStoreConfig): Layer.Layer<BlobStore> {
  const fetchFn = config.fetch ?? globalThis.fetch

  return Layer.succeed(BlobStore, {
    put: (key, bytes, opts) =>
      Effect.tryPromise({
        try: async () => {
          const data = await toBytes(bytes)
          const { objectUrl, cleanKey } = buildObjectUrl(config, key)
          const headers: Record<string, string> = {
            "content-type": opts.contentType
          }
          if (opts.cacheControl) {
            headers["cache-control"] = opts.cacheControl
          }
          const signed = await signAwsV4Request({
            method: "PUT",
            url: objectUrl,
            region: config.region,
            service: "s3",
            credentials: config.credentials,
            headers,
            body: data
          })
          const bodyBuffer = new Uint8Array(data.byteLength)
          bodyBuffer.set(data)
          const res = await fetchFn(signed.url, {
            method: "PUT",
            headers: signed.headers,
            body: bodyBuffer
          })
          if (!res.ok) {
            const text = await res.text().catch(() => "")
            throw new Error(`S3 PUT ${res.status}: ${text.slice(0, 200)}`)
          }
          const publicUrl = config.publicUrlBase
            ? `${config.publicUrlBase.replace(/\/+$/, "")}/${cleanKey}`
            : objectUrl.toString()
          return { publicUrl, byteSize: data.byteLength }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `S3BlobStore.put(${key}): ${err instanceof Error ? err.message : String(err)}`
          })
      }),

    get: (key) =>
      Effect.tryPromise({
        try: async () => {
          const { objectUrl } = buildObjectUrl(config, key)
          const signed = await signAwsV4Request({
            method: "GET",
            url: objectUrl,
            region: config.region,
            service: "s3",
            credentials: config.credentials
          })
          const res = await fetchFn(signed.url, {
            method: "GET",
            headers: signed.headers
          })
          if (res.status === 404) return null
          if (!res.ok) {
            const text = await res.text().catch(() => "")
            throw new Error(`S3 GET ${res.status}: ${text.slice(0, 200)}`)
          }
          const contentType = res.headers.get("content-type") ?? "application/octet-stream"
          const contentLenHeader = res.headers.get("content-length")
          if (res.body && contentLenHeader !== null && Number.isFinite(Number(contentLenHeader))) {
            return {
              stream: res.body,
              contentType,
              byteSize: Number(contentLenHeader)
            }
          }
          const buf = new Uint8Array(await res.arrayBuffer())
          const stream = new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(buf)
              controller.close()
            }
          })
          return {
            stream,
            contentType,
            byteSize: buf.byteLength
          }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `S3BlobStore.get(${key}): ${err instanceof Error ? err.message : String(err)}`
          })
      }),

    delete: (key) =>
      Effect.tryPromise({
        try: async () => {
          const { objectUrl } = buildObjectUrl(config, key)
          const signed = await signAwsV4Request({
            method: "DELETE",
            url: objectUrl,
            region: config.region,
            service: "s3",
            credentials: config.credentials
          })
          const res = await fetchFn(signed.url, {
            method: "DELETE",
            headers: signed.headers
          })
          if (!res.ok && res.status !== 404) {
            const text = await res.text().catch(() => "")
            throw new Error(`S3 DELETE ${res.status}: ${text.slice(0, 200)}`)
          }
        },
        catch: (err) =>
          new PortError({
            kind: "IO_ERROR",
            message: `S3BlobStore.delete(${key}): ${err instanceof Error ? err.message : String(err)}`
          })
      })
  })
}

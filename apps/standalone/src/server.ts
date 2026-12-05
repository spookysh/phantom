import { existsSync } from "node:fs"
import { mkdir } from "node:fs/promises"
import { createServer, type IncomingMessage, type ServerResponse } from "node:http"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect } from "effect"
import { makeSqliteLocalLayer } from "@spookysh/adapter-sqlite-local"
import type { EngineKind } from "@spookysh/core/cms"
import { BlobStore } from "@spookysh/core/ports"
import { createFumiHandler } from "@spookysh/fumi"
import { createKageHandler } from "@spookysh/kage"
import { defaultMediaDirForDb, makeStandaloneSqliteLayer } from "./bun-sqlite-layer.ts"

export interface StandaloneConfig {
  readonly engine: EngineKind
  readonly port: number
  readonly host: string
  readonly dbPath: string
  readonly mediaDir: string
  readonly siteUrl: string
  readonly siteId: string
  readonly title: string
  readonly adminEmail: string
  readonly adminPassword: string
  readonly adminName: string
  readonly adminDistDir?: string
  readonly mailWebhookUrl?: string
}

export const CLI_HELP_TEXT = `spooky-cms — Self-hosted Spooky CMS server (Apache-2.0)

Usage:
  spooky-cms [options]

Options:
  --engine <kage|fumi>     Engine to run: kage (Ghost 6.80 compat) or fumi (WordPress 7.1.5 compat) [default: kage]
  --port <number>          HTTP listen port [default: 3000]
  --host <address>         HTTP listen host [default: 0.0.0.0]
  --db <path>              SQLite database file path (or :memory:) [default: ./data/spooky.db]
  --media-dir <path>       Directory for uploaded media blobs [default: <db-dir>/media]
  --site-url <url>         Public site URL [default: http://localhost:<port>]
  --site-id <id>           Site identifier [default: standalone]
  --title <title>          Initial site title [default: Spooky CMS]
  --admin-email <email>    Initial admin email [default: admin@localhost.test]
  --admin-password <pass>  Initial admin password [default: spooky-admin-dev]
  --admin-name <name>      Initial admin display name [default: Site Owner]
  --admin-dist <path>      Optional path to built @spookysh/fumi-admin dist directory
  -h, --help               Show this help message
`

export const parseCliArgs = (
  argv: ReadonlyArray<string>,
  env: Record<string, string | undefined> = process.env
): { readonly help: boolean; readonly config: StandaloneConfig } => {
  let help = false
  let engineRaw = env.SPOOKY_ENGINE ?? "kage"
  let portRaw = env.PORT ?? "3000"
  let host = env.HOST ?? "0.0.0.0"
  let dbPath = env.SPOOKY_DB ?? "./data/spooky.db"
  let mediaDir = env.SPOOKY_MEDIA_DIR ?? ""
  let siteUrl = env.SPOOKY_SITE_URL ?? ""
  let siteId = env.SPOOKY_SITE_ID ?? "standalone"
  let title = env.SPOOKY_SITE_TITLE ?? "Spooky CMS"
  let adminEmail = env.SPOOKY_ADMIN_EMAIL ?? "admin@localhost.test"
  let adminPassword = env.SPOOKY_ADMIN_PASSWORD ?? "spooky-admin-dev"
  let adminName = env.SPOOKY_ADMIN_NAME ?? "Site Owner"
  let adminDistDir = env.SPOOKY_ADMIN_DIST

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    const next = () => argv[++i] ?? ""
    if (arg === "-h" || arg === "--help") {
      help = true
    } else if (arg === "--engine") {
      engineRaw = next()
    } else if (arg.startsWith("--engine=")) {
      engineRaw = arg.slice("--engine=".length)
    } else if (arg === "--port") {
      portRaw = next()
    } else if (arg.startsWith("--port=")) {
      portRaw = arg.slice("--port=".length)
    } else if (arg === "--host") {
      host = next()
    } else if (arg.startsWith("--host=")) {
      host = arg.slice("--host=".length)
    } else if (arg === "--db") {
      dbPath = next()
    } else if (arg.startsWith("--db=")) {
      dbPath = arg.slice("--db=".length)
    } else if (arg === "--media-dir") {
      mediaDir = next()
    } else if (arg.startsWith("--media-dir=")) {
      mediaDir = arg.slice("--media-dir=".length)
    } else if (arg === "--site-url") {
      siteUrl = next()
    } else if (arg.startsWith("--site-url=")) {
      siteUrl = arg.slice("--site-url=".length)
    } else if (arg === "--site-id") {
      siteId = next()
    } else if (arg.startsWith("--site-id=")) {
      siteId = arg.slice("--site-id=".length)
    } else if (arg === "--title") {
      title = next()
    } else if (arg.startsWith("--title=")) {
      title = arg.slice("--title=".length)
    } else if (arg === "--admin-email") {
      adminEmail = next()
    } else if (arg.startsWith("--admin-email=")) {
      adminEmail = arg.slice("--admin-email=".length)
    } else if (arg === "--admin-password") {
      adminPassword = next()
    } else if (arg.startsWith("--admin-password=")) {
      adminPassword = arg.slice("--admin-password=".length)
    } else if (arg === "--admin-name") {
      adminName = next()
    } else if (arg.startsWith("--admin-name=")) {
      adminName = arg.slice("--admin-name=".length)
    } else if (arg === "--admin-dist") {
      adminDistDir = next()
    } else if (arg.startsWith("--admin-dist=")) {
      adminDistDir = arg.slice("--admin-dist=".length)
    }
  }

  if (engineRaw !== "kage" && engineRaw !== "fumi") {
    throw new Error(`Invalid --engine '${engineRaw}'. Expected 'kage' or 'fumi'.`)
  }
  const port = Number.parseInt(portRaw, 10)
  if (!Number.isFinite(port) || port < 0 || port > 65535) {
    throw new Error(`Invalid --port '${portRaw}'.`)
  }

  const resolvedSiteUrl = (siteUrl || `http://localhost:${port || 3000}`).replace(/\/+$/, "")
  const resolvedMediaDir = mediaDir || defaultMediaDirForDb(dbPath)

  return {
    help,
    config: {
      engine: engineRaw,
      port,
      host,
      dbPath,
      mediaDir: resolvedMediaDir,
      siteUrl: resolvedSiteUrl,
      siteId,
      title,
      adminEmail,
      adminPassword,
      adminName,
      adminDistDir,
      mailWebhookUrl: env.SPOOKY_MAIL_WEBHOOK_URL
    }
  }
}

const resolveDefaultFumiAdminDist = (): string | undefined => {
  const here = dirname(fileURLToPath(import.meta.url))
  const candidate = resolve(here, "../../../packages/fumi/admin/dist")
  return existsSync(candidate) ? candidate : undefined
}

export interface StandaloneInstance {
  readonly config: StandaloneConfig
  readonly fetch: (request: Request) => Promise<Response>
  readonly close: () => void
}

export const createStandaloneHandler = async (config: StandaloneConfig): Promise<StandaloneInstance> => {
  if (config.dbPath !== ":memory:") {
    await mkdir(dirname(resolve(config.dbPath)), { recursive: true })
  }
  if (config.mediaDir !== ":memory:") {
    await mkdir(resolve(config.mediaDir), { recursive: true })
  }

  const useInMemoryMedia = config.dbPath === ":memory:" && config.mediaDir === ":memory:"
  const memoryRuntime = useInMemoryMedia
    ? makeStandaloneSqliteLayer({
        dbPath: config.dbPath,
        mediaDir: config.mediaDir,
        siteUrl: config.siteUrl,
        mailWebhookUrl: config.mailWebhookUrl
      })
    : null

  const runtimeLayer = memoryRuntime
    ? memoryRuntime.layer
    : makeSqliteLocalLayer({
        dbPath: config.dbPath,
        mediaDir: config.mediaDir,
        publicMediaUrlPrefix: `${config.siteUrl}/content/media`
      })

  const engineHandler =
    config.engine === "kage"
      ? createKageHandler({
          siteId: config.siteId,
          siteUrl: config.siteUrl,
          title: config.title,
          adminEmail: config.adminEmail,
          adminPassword: config.adminPassword,
          adminName: config.adminName,
          layer: runtimeLayer
        })
      : createFumiHandler({
          siteId: config.siteId,
          siteUrl: config.siteUrl,
          title: config.title,
          adminEmail: config.adminEmail,
          adminPassword: config.adminPassword,
          adminName: config.adminName,
          adminDistDir: config.adminDistDir ?? resolveDefaultFumiAdminDist(),
          layer: runtimeLayer
        })

  const fetchHandler = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)

    if (url.pathname === "/healthz") {
      return Response.json({
        ok: true,
        engine: config.engine,
        siteId: config.siteId,
        siteUrl: config.siteUrl
      })
    }

    if (url.pathname.startsWith("/content/media/") && (request.method === "GET" || request.method === "HEAD")) {
      const key = decodeURIComponent(url.pathname.slice("/content/media/".length))
      const blob = await Effect.runPromise(
        Effect.gen(function*() {
          const store = yield* BlobStore
          return yield* store.get(key)
        }).pipe(Effect.provide(runtimeLayer))
      )
      if (!blob) {
        return new Response("Not Found", { status: 404 })
      }
      return new Response(request.method === "HEAD" ? null : blob.stream, {
        status: 200,
        headers: {
          "content-type": blob.contentType,
          "content-length": String(blob.byteSize),
          "cache-control": "public, max-age=31536000, immutable"
        }
      })
    }

    return engineHandler(request)
  }

  return {
    config,
    fetch: fetchHandler,
    close: () => memoryRuntime?.close()
  }
}

export interface RunningStandaloneServer {
  readonly port: number
  readonly host: string
  readonly url: string
  readonly stop: () => Promise<void>
}

const toWebRequest = (req: IncomingMessage, fallbackOrigin: string): Request => {
  const host = req.headers.host ?? new URL(fallbackOrigin).host
  const url = `http://${host}${req.url ?? "/"}`
  const headers = new Headers()
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item)
    } else if (v !== undefined) {
      headers.set(k, v)
    }
  }
  const method = req.method ?? "GET"
  const hasBody = method !== "GET" && method !== "HEAD"
  const body = hasBody
    ? new ReadableStream<Uint8Array>({
        start(controller) {
          req.on("data", (chunk: Buffer) => controller.enqueue(new Uint8Array(chunk)))
          req.on("end", () => controller.close())
          req.on("error", (err) => controller.error(err))
        }
      })
    : undefined
  return new Request(url, {
    method,
    headers,
    body,
    // @ts-expect-error duplex is required by Node fetch Request streams
    duplex: hasBody ? "half" : undefined
  })
}

const sendNodeResponse = async (res: ServerResponse, webRes: Response): Promise<void> => {
  res.statusCode = webRes.status
  webRes.headers.forEach((value, key) => {
    res.setHeader(key, value)
  })
  if (!webRes.body) {
    res.end()
    return
  }
  const reader = webRes.body.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) res.write(value)
  }
  res.end()
}

export const startStandaloneServer = async (config: StandaloneConfig): Promise<RunningStandaloneServer> => {
  const instance = await createStandaloneHandler(config)

  if (typeof Bun !== "undefined" && typeof Bun.serve === "function") {
    const server = Bun.serve({
      port: config.port,
      hostname: config.host,
      fetch: instance.fetch
    })
    return {
      port: server.port,
      host: server.hostname,
      url: `http://${server.hostname === "0.0.0.0" ? "localhost" : server.hostname}:${server.port}`,
      stop: async () => {
        server.stop(true)
        instance.close()
      }
    }
  }

  const nodeServer = createServer((req, res) => {
    void instance
      .fetch(toWebRequest(req, config.siteUrl))
      .then((webRes) => sendNodeResponse(res, webRes))
      .catch((err) => {
        res.statusCode = 500
        res.end(err instanceof Error ? err.message : "Internal Server Error")
      })
  })

  await new Promise<void>((resolveListen, rejectListen) => {
    nodeServer.once("error", rejectListen)
    nodeServer.listen(config.port, config.host, () => resolveListen())
  })

  const addr = nodeServer.address()
  const actualPort = typeof addr === "object" && addr ? addr.port : config.port
  return {
    port: actualPort,
    host: config.host,
    url: `http://${config.host === "0.0.0.0" ? "localhost" : config.host}:${actualPort}`,
    stop: async () => {
      await new Promise<void>((r) => nodeServer.close(() => r()))
      instance.close()
    }
  }
}

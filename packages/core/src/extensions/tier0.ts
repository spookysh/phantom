import { Context, Data, Effect, Layer } from "effect"
import type { ContentItem, EngineKind } from "../cms/index.ts"
import {
  ExtensionStoragePort,
  MailPort,
  PortError,
  SearchPort,
  type SearchDocument
} from "../ports/index.ts"
import type { PluginUiScreen } from "./index.ts"

export class ExtensionHostError extends Data.TaggedError("ExtensionHostError")<{
  readonly extensionId: string
  readonly message: string
}> {}

export interface ExtensionHtmlContext {
  readonly engine: EngineKind
  readonly siteUrl: string
  readonly contentId?: string
  readonly slug?: string
  readonly title?: string
  readonly urlPath?: string
}

export interface ExtensionRouteContext {
  readonly engine: EngineKind
  readonly siteUrl: string
  readonly request: Request
  readonly pathname: string
  readonly listPublishedContent?: () => Effect.Effect<ReadonlyArray<ContentItem>, PortError>
}

export interface Tier0ExtensionHooks {
  readonly transformHtml?: (
    html: string,
    ctx: ExtensionHtmlContext
  ) => Effect.Effect<string, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort | MailPort>
  readonly renderHead?: (
    ctx: ExtensionHtmlContext
  ) => Effect.Effect<string, ExtensionHostError | PortError, ExtensionStoragePort>
  readonly renderFoot?: (
    ctx: ExtensionHtmlContext
  ) => Effect.Effect<string, ExtensionHostError | PortError, ExtensionStoragePort>
  readonly onContentUpsert?: (
    item: ContentItem,
    siteUrl: string
  ) => Effect.Effect<void, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort>
  readonly onContentDelete?: (
    contentId: string
  ) => Effect.Effect<void, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort>
  readonly handleRoute?: (
    ctx: ExtensionRouteContext
  ) => Effect.Effect<Response | null, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort | MailPort>
  readonly adminScreen?: () => Effect.Effect<PluginUiScreen, ExtensionHostError | PortError, ExtensionStoragePort>
}

export interface Tier0Extension {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly engines: ReadonlyArray<EngineKind>
  readonly defaultEnabled?: boolean
  readonly hooks: Tier0ExtensionHooks
}

/**
 * Defines a host-agnostic Tier-0 Effect extension usable on both `kage` and `fumi`.
 */
export function defineExtension(ext: Tier0Extension): Tier0Extension {
  return Object.freeze({
    ...ext,
    defaultEnabled: ext.defaultEnabled ?? true
  })
}

// ---- Utility Helpers for Built-In Extensions ----

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

function stripHtmlToPlaintext(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim()
}

function slugifyHeading(text: string): string {
  const base = text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
  return base || "section"
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\"", "&quot;")
    .replaceAll("'", "&#39;")
}

// ---- 6 Built-In Host-Agnostic Tier-0 Extensions ----

export const spookySearchExtension = defineExtension({
  id: "spooky.search",
  name: "Spooky Search",
  version: "0.1.0",
  description: "Host-agnostic full-text search indexing and /search.json endpoint powered by SearchPort.",
  engines: ["kage", "fumi"],
  hooks: {
    onContentUpsert: (item) =>
      Effect.gen(function* () {
        const search = yield* SearchPort
        if (item.status !== "published") {
          yield* search.deleteDocuments([item.id])
          return
        }
        const doc: SearchDocument = {
          id: item.id,
          entityType: item.contentType,
          slug: item.slug,
          urlPath: `/${item.slug}/`,
          title: item.title,
          excerpt: item.excerpt ?? stripHtmlToPlaintext(item.html).slice(0, 220),
          plaintext: stripHtmlToPlaintext(item.html),
          taxonomySlugs: item.taxonomyTerms.map((t) => t.slug),
          locale: item.engineMeta._engine === "kage" ? item.engineMeta.locale : null,
          publishedAt: item.publishedAt
        }
        yield* search.upsertDocuments([doc])
      }),
    onContentDelete: (contentId) =>
      Effect.gen(function* () {
        const search = yield* SearchPort
        yield* search.deleteDocuments([contentId])
      }),
    handleRoute: (ctx) =>
      Effect.gen(function* () {
        if (ctx.pathname !== "/search.json" || ctx.request.method !== "GET") {
          return null
        }
        const url = new URL(ctx.request.url)
        const q = (url.searchParams.get("q") ?? "").trim()
        const limitRaw = Number(url.searchParams.get("limit") ?? "10")
        const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 10
        const locale = url.searchParams.get("locale") ?? undefined
        if (!q) {
          return new Response(JSON.stringify({ query: "", hits: [] }), {
            headers: { "content-type": "application/json; charset=utf-8" }
          })
        }
        const search = yield* SearchPort
        const hits = yield* search.query({
          text: q,
          ...(locale ? { locale } : {}),
          limit
        })
        return new Response(JSON.stringify({ query: q, hits }), {
          headers: { "content-type": "application/json; charset=utf-8" }
        })
      })
  }
})

export const spookyFormsExtension = defineExtension({
  id: "spooky.forms",
  name: "Spooky Forms",
  version: "0.1.0",
  description: "Host-agnostic form submission handler persisted via ExtensionStoragePort with optional MailPort alerts.",
  engines: ["kage", "fumi"],
  hooks: {
    handleRoute: (ctx) =>
      Effect.gen(function* () {
        const match = ctx.pathname.match(/^\/_forms\/([a-z0-9_-]{1,64})$/i)
        if (!match || ctx.request.method !== "POST") {
          return null
        }
        const formId = match[1] ?? "default"
        const rawBody = yield* Effect.tryPromise({
          try: async () => {
            const contentType = ctx.request.headers.get("content-type") ?? ""
            if (contentType.includes("application/json")) {
              return (await ctx.request.json()) as Record<string, unknown>
            }
            const fd = await ctx.request.formData()
            const obj: Record<string, unknown> = {}
            fd.forEach((v, k) => {
              obj[k] = typeof v === "string" ? v : v.name
            })
            return obj
          },
          catch: (e) =>
            new ExtensionHostError({
              extensionId: "spooky.forms",
              message: `Invalid form payload: ${String(e)}`
            })
        })

        // Basic honeypot protection
        if (typeof rawBody._gotcha === "string" && rawBody._gotcha.trim().length > 0) {
          return new Response(JSON.stringify({ ok: true, id: "ignored" }), {
            status: 202,
            headers: { "content-type": "application/json; charset=utf-8" }
          })
        }

        const storage = yield* ExtensionStoragePort
        const submissionId = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
        const record = {
          id: submissionId,
          formId,
          submittedAt: new Date().toISOString(),
          fields: rawBody
        }
        yield* storage.kvSet(
          "spooky.forms",
          `submission:${formId}:${submissionId}`,
          textEncoder.encode(JSON.stringify(record))
        )

        const notifyBytes = yield* storage.kvGet("spooky.forms", `notify:${formId}`)
        if (notifyBytes && notifyBytes.byteLength > 0) {
          const notifyTo = textDecoder.decode(notifyBytes).trim()
          if (notifyTo) {
            const mail = yield* MailPort
            yield* mail.sendTransactional({
              to: notifyTo,
              subject: `[Spooky Forms] New submission on ${formId}`,
              html: `<pre>${escapeHtmlAttr(JSON.stringify(rawBody, null, 2))}</pre>`,
              text: JSON.stringify(rawBody, null, 2),
              tags: ["spooky-forms", formId]
            })
          }
        }

        return new Response(JSON.stringify({ ok: true, id: submissionId, formId }), {
          status: 201,
          headers: { "content-type": "application/json; charset=utf-8" }
        })
      }),
    adminScreen: () =>
      Effect.gen(function* () {
        const storage = yield* ExtensionStoragePort
        const keys = yield* storage.kvList("spooky.forms", "submission:", 100)
        return {
          pluginSlug: "spooky.forms",
          title: "Spooky Forms",
          subtitle: "Host-agnostic form submissions stored in ExtensionStoragePort",
          root: {
            kind: "stack",
            direction: "vertical",
            children: [
              {
                kind: "stat_row",
                stats: [{ label: "Stored Submissions", value: String(keys.length) }]
              },
              {
                kind: "text",
                text: "POST JSON or form-data to /_forms/<form-id> to capture submissions."
              }
            ]
          }
        }
      })
  }
})

export const spookyTocExtension = defineExtension({
  id: "spooky.toc",
  name: "Table of Contents",
  version: "0.1.0",
  description: "Injects deterministic heading anchors and replaces <!-- spooky:toc --> with a semantic navigation list.",
  engines: ["kage", "fumi"],
  hooks: {
    transformHtml: (html) =>
      Effect.sync(() => {
        const seen = new Map<string, number>()
        const headings: Array<{ level: number; id: string; text: string }> = []

        const withIds = html.replace(
          /<h([2-4])([^>]*)>([\s\S]*?)<\/h\1>/gi,
          (_match, levelStr: string, attrs: string, inner: string) => {
            const level = Number(levelStr)
            const plain = stripHtmlToPlaintext(inner)
            const existingIdMatch = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i)
            let id: string
            if (existingIdMatch && existingIdMatch[1]) {
              id = existingIdMatch[1]
            } else {
              const base = slugifyHeading(plain)
              const count = seen.get(base) ?? 0
              seen.set(base, count + 1)
              id = count === 0 ? base : `${base}-${count + 1}`
            }
            headings.push({ level, id, text: plain })
            if (existingIdMatch) {
              return `<h${level}${attrs}>${inner}</h${level}>`
            }
            return `<h${level}${attrs} id="${escapeHtmlAttr(id)}">${inner}</h${level}>`
          }
        )

        if (headings.length === 0 || !withIds.includes("<!-- spooky:toc -->")) {
          return withIds
        }

        const listItems = headings
          .map(
            (h) =>
              `<li class="spooky-toc-item spooky-toc-level-${h.level}"><a href="#${escapeHtmlAttr(h.id)}">${escapeHtmlAttr(h.text)}</a></li>`
          )
          .join("")
        const nav = `<nav class="spooky-toc" aria-label="Table of Contents"><ol>${listItems}</ol></nav>`
        return withIds.replace("<!-- spooky:toc -->", nav)
      })
  }
})

export const spookyReadingTimeExtension = defineExtension({
  id: "spooky.reading-time",
  name: "Reading Time",
  version: "0.1.0",
  description: "Computes reading minutes (265 WPM) and injects a lightweight reading-time comment & marker.",
  engines: ["kage", "fumi"],
  hooks: {
    transformHtml: (html) =>
      Effect.sync(() => {
        const plain = stripHtmlToPlaintext(html)
        const words = plain.length === 0 ? 0 : plain.split(/\s+/).filter(Boolean).length
        const images = (html.match(/<img\b/gi) ?? []).length
        const wordSeconds = (words / 265) * 60
        const imgSeconds = images > 0 ? Math.min(images, 10) * 10 : 0
        const minutes = Math.max(1, Math.round((wordSeconds + imgSeconds) / 60))
        const metaTag = `<!-- spooky:reading-time minutes=${minutes} words=${words} -->`
        if (html.includes("<!-- spooky:reading-time -->")) {
          return html.replace(
            "<!-- spooky:reading-time -->",
            `<span class="spooky-reading-time" data-minutes="${minutes}" data-words="${words}">${minutes} min read</span>`
          )
        }
        return `${metaTag}\n${html}`
      })
  }
})

export const spookyLlmsTxtExtension = defineExtension({
  id: "spooky.llms-txt",
  name: "LLMs.txt Directory",
  version: "0.1.0",
  description: "Serves a clean /llms.txt markdown index of published site content for AI agents.",
  engines: ["kage", "fumi"],
  hooks: {
    handleRoute: (ctx) =>
      Effect.gen(function* () {
        if (ctx.pathname !== "/llms.txt" || ctx.request.method !== "GET") {
          return null
        }
        const items = ctx.listPublishedContent ? yield* ctx.listPublishedContent() : []
        const base = ctx.siteUrl.replace(/\/+$/, "")
        const lines: Array<string> = [
          `# ${base}`,
          "",
          `> Engine: ${ctx.engine}`,
          "",
          "## Published Content",
          ""
        ]
        for (const item of items) {
          if (item.status !== "published") continue
          const url = `${base}/${item.slug.replace(/^\/+/, "")}/`
          const summary = item.excerpt ? `: ${item.excerpt.replace(/\s+/g, " ").trim()}` : ""
          lines.push(`- [${item.title}](${url})${summary}`)
        }
        return new Response(lines.join("\n") + "\n", {
          headers: { "content-type": "text/plain; charset=utf-8" }
        })
      })
  }
})

export const spookyBrokenLinksExtension = defineExtension({
  id: "spooky.broken-links",
  name: "Broken Links Scanner",
  version: "0.1.0",
  description: "Audits outbound & internal anchor hrefs on content saves and flags malformed or placeholder links in ExtensionStoragePort.",
  engines: ["kage", "fumi"],
  hooks: {
    onContentUpsert: (item) =>
      Effect.gen(function* () {
        const storage = yield* ExtensionStoragePort
        const suspects: Array<{ href: string; reason: string }> = []
        const hrefRegex = /<a\b[^>]*\bhref\s*=\s*["']([^"']*)["']/gi
        let match: RegExpExecArray | null
        while ((match = hrefRegex.exec(item.html)) !== null) {
          const href = (match[1] ?? "").trim()
          if (!href || href === "#" || href.toLowerCase().startsWith("javascript:")) {
            suspects.push({ href, reason: "empty_or_unsafe_href" })
          } else if (href.includes("localhost:") || href.includes("127.0.0.1")) {
            suspects.push({ href, reason: "local_dev_url" })
          } else if (/^https?:\/\//i.test(href)) {
            try {
              new URL(href)
            } catch {
              suspects.push({ href, reason: "malformed_url" })
            }
          }
        }
        const key = `report:${item.id}`
        if (suspects.length === 0) {
          yield* storage.kvDelete("spooky.broken-links", key)
        } else {
          yield* storage.kvSet(
            "spooky.broken-links",
            key,
            textEncoder.encode(
              JSON.stringify({
                contentId: item.id,
                slug: item.slug,
                updatedAt: new Date().toISOString(),
                suspects
              })
            )
          )
        }
      }),
    onContentDelete: (contentId) =>
      Effect.gen(function* () {
        const storage = yield* ExtensionStoragePort
        yield* storage.kvDelete("spooky.broken-links", `report:${contentId}`)
      })
  }
})

export const BUILTIN_TIER0_EXTENSIONS: ReadonlyArray<Tier0Extension> = [
  spookySearchExtension,
  spookyFormsExtension,
  spookyTocExtension,
  spookyReadingTimeExtension,
  spookyLlmsTxtExtension,
  spookyBrokenLinksExtension
]

// ---- Tier-0 Extension Host Service ----

export interface ExtensionHostShape {
  readonly list: (engine?: EngineKind) => ReadonlyArray<Tier0Extension & { readonly enabled: boolean }>
  readonly register: (ext: Tier0Extension) => void
  readonly setEnabled: (extensionId: string, enabled: boolean) => void
  readonly runTransformHtml: (
    html: string,
    ctx: ExtensionHtmlContext
  ) => Effect.Effect<string, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort | MailPort>
  readonly runRenderHead: (
    ctx: ExtensionHtmlContext
  ) => Effect.Effect<string, ExtensionHostError | PortError, ExtensionStoragePort>
  readonly runRenderFoot: (
    ctx: ExtensionHtmlContext
  ) => Effect.Effect<string, ExtensionHostError | PortError, ExtensionStoragePort>
  readonly runOnContentUpsert: (
    item: ContentItem,
    siteUrl: string
  ) => Effect.Effect<void, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort>
  readonly runOnContentDelete: (
    contentId: string,
    engine: EngineKind
  ) => Effect.Effect<void, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort>
  readonly runHandleRoute: (
    ctx: ExtensionRouteContext
  ) => Effect.Effect<Response | null, ExtensionHostError | PortError, ExtensionStoragePort | SearchPort | MailPort>
}

export class ExtensionHost extends Context.Service<ExtensionHost, ExtensionHostShape>()(
  "@spookysh/core/extensions/ExtensionHost"
) {}

export function makeExtensionHost(
  initialExtensions: ReadonlyArray<Tier0Extension> = BUILTIN_TIER0_EXTENSIONS
): ExtensionHostShape {
  const extensions = new Map<string, Tier0Extension>()
  const enabledState = new Map<string, boolean>()

  for (const ext of initialExtensions) {
    extensions.set(ext.id, ext)
    enabledState.set(ext.id, ext.defaultEnabled ?? true)
  }

  const activeForEngine = (engine: EngineKind): Array<Tier0Extension> => {
    const active: Array<Tier0Extension> = []
    for (const [id, ext] of extensions) {
      if (enabledState.get(id) !== false && ext.engines.includes(engine)) {
        active.push(ext)
      }
    }
    return active
  }

  return {
    list: (engine) => {
      const out: Array<Tier0Extension & { readonly enabled: boolean }> = []
      for (const [id, ext] of extensions) {
        if (engine !== undefined && !ext.engines.includes(engine)) continue
        out.push({ ...ext, enabled: enabledState.get(id) !== false })
      }
      return out
    },
    register: (ext) => {
      extensions.set(ext.id, ext)
      if (!enabledState.has(ext.id)) {
        enabledState.set(ext.id, ext.defaultEnabled ?? true)
      }
    },
    setEnabled: (extensionId, enabled) => {
      if (extensions.has(extensionId)) {
        enabledState.set(extensionId, enabled)
      }
    },
    runTransformHtml: (html, ctx) =>
      Effect.gen(function* () {
        let current = html
        for (const ext of activeForEngine(ctx.engine)) {
          if (ext.hooks.transformHtml) {
            current = yield* ext.hooks.transformHtml(current, ctx)
          }
        }
        return current
      }),
    runRenderHead: (ctx) =>
      Effect.gen(function* () {
        const chunks: Array<string> = []
        for (const ext of activeForEngine(ctx.engine)) {
          if (ext.hooks.renderHead) {
            const chunk = yield* ext.hooks.renderHead(ctx)
            if (chunk) chunks.push(chunk)
          }
        }
        return chunks.join("\n")
      }),
    runRenderFoot: (ctx) =>
      Effect.gen(function* () {
        const chunks: Array<string> = []
        for (const ext of activeForEngine(ctx.engine)) {
          if (ext.hooks.renderFoot) {
            const chunk = yield* ext.hooks.renderFoot(ctx)
            if (chunk) chunks.push(chunk)
          }
        }
        return chunks.join("\n")
      }),
    runOnContentUpsert: (item, siteUrl) =>
      Effect.gen(function* () {
        for (const ext of activeForEngine(item.engine)) {
          if (ext.hooks.onContentUpsert) {
            yield* ext.hooks.onContentUpsert(item, siteUrl)
          }
        }
      }),
    runOnContentDelete: (contentId, engine) =>
      Effect.gen(function* () {
        for (const ext of activeForEngine(engine)) {
          if (ext.hooks.onContentDelete) {
            yield* ext.hooks.onContentDelete(contentId)
          }
        }
      }),
    runHandleRoute: (ctx) =>
      Effect.gen(function* () {
        for (const ext of activeForEngine(ctx.engine)) {
          if (ext.hooks.handleRoute) {
            const res = yield* ext.hooks.handleRoute(ctx)
            if (res !== null) return res
          }
        }
        return null
      })
  }
}

export const ExtensionHostLive = Layer.sync(ExtensionHost, () => makeExtensionHost())

import { describe, expect, test } from "bun:test"
import { Effect, Layer } from "effect"
import {
  BUILTIN_TIER0_EXTENSIONS,
  ExtensionHost,
  ExtensionHostLive,
  ExtensionStoragePort,
  MailPort,
  PluginUiBuilders,
  PortError,
  RocketGhostMark,
  SearchPort,
  SPOOKY_BRAND_PALETTE,
  computePluginWalrusBlobId,
  countPluginUiNodes,
  defineExtension,
  dispatchTier1Plugin,
  extractPluginFormActions,
  isValidPluginUiScreen,
  loadFumiWasm,
  loadKageWasm,
  makeExtensionHost,
  validateTier1Plugin,
  type ContentItem,
  type SearchDocument
} from "../src/index.ts"

function makeInMemoryPortsLayer() {
  const kv = new Map<string, Uint8Array>()
  const docs = new Map<string, SearchDocument>()
  const sentEmails: Array<{ to: string; subject: string }> = []

  const extStorage = Layer.succeed(ExtensionStoragePort, {
    kvGet: (extSlug, key) => Effect.succeed(kv.get(`${extSlug}:${key}`) ?? null),
    kvSet: (extSlug, key, value) =>
      Effect.sync(() => {
        kv.set(`${extSlug}:${key}`, value)
      }),
    kvDelete: (extSlug, key) =>
      Effect.sync(() => {
        kv.delete(`${extSlug}:${key}`)
      }),
    kvList: (extSlug, prefix, limit) =>
      Effect.sync(() => {
        const out: Array<string> = []
        const fullPrefix = `${extSlug}:${prefix}`
        for (const k of kv.keys()) {
          if (k.startsWith(fullPrefix)) {
            out.push(k.slice(extSlug.length + 1))
            if (out.length >= limit) break
          }
        }
        return out
      })
  })

  const search = Layer.succeed(SearchPort, {
    upsertDocuments: (list) =>
      Effect.sync(() => {
        for (const d of list) docs.set(d.id, d)
      }),
    deleteDocuments: (ids) =>
      Effect.sync(() => {
        for (const id of ids) docs.delete(id)
      }),
    query: (q) =>
      Effect.sync(() => {
        const needle = q.text.toLowerCase()
        return Array.from(docs.values())
          .filter(
            (d) =>
              d.title.toLowerCase().includes(needle) || d.plaintext.toLowerCase().includes(needle)
          )
          .slice(0, q.limit)
          .map((d) => ({
            id: d.id,
            entityType: d.entityType,
            title: d.title,
            urlPath: d.urlPath,
            snippet: d.excerpt,
            score: 1
          }))
      }),
    rebuildAll: (list) =>
      Effect.sync(() => {
        docs.clear()
        for (const d of list) docs.set(d.id, d)
      })
  })

  const mail = Layer.succeed(MailPort, {
    sendTransactional: (msg) =>
      Effect.sync(() => {
        sentEmails.push({ to: msg.to, subject: msg.subject })
        return { messageId: `test-${sentEmails.length}` }
      })
  })

  return {
    layer: Layer.mergeAll(extStorage, search, mail, ExtensionHostLive),
    kv,
    docs,
    sentEmails
  }
}

/**
 * Hand-assembled minimal ABI v1 WASM plugin that imports `spooky_host::wp_kv_put`,
 * writes `"k" -> "v"`, and returns `"ok"` from `wp_dispatch`.
 */
function buildMinimalKvPluginWasm(): Uint8Array {
  const w: Array<number> = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]
  const pushSection = (id: number, payload: Array<number>) => {
    w.push(id, payload.length, ...payload)
  }

  pushSection(1, [
    5,
    0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f,
    0x60, 0, 1, 0x7f,
    0x60, 1, 0x7f, 1, 0x7f,
    0x60, 2, 0x7f, 0x7f, 0,
    0x60, 2, 0x7f, 0x7f, 1, 0x7e
  ])

  const modName = Array.from(new TextEncoder().encode("spooky_host"))
  const fnName = Array.from(new TextEncoder().encode("wp_kv_put"))
  pushSection(2, [1, modName.length, ...modName, fnName.length, ...fnName, 0x00, 0x00])
  pushSection(3, [4, 1, 2, 3, 4])
  pushSection(5, [1, 0x00, 1])

  const enc = new TextEncoder()
  const exps: Array<number> = [5]
  const addExp = (name: string, kind: number, idx: number) => {
    const b = Array.from(enc.encode(name))
    exps.push(b.length, ...b, kind, idx)
  }
  addExp("memory", 0x02, 0)
  addExp("wp_abi_version", 0x00, 1)
  addExp("wp_alloc", 0x00, 2)
  addExp("wp_dealloc", 0x00, 3)
  addExp("wp_dispatch", 0x00, 4)
  pushSection(7, exps)

  // Signed LEB128 for (24n << 32n) | 2n
  const packed = (24n << 32n) | 2n
  const leb: Array<number> = []
  let v = packed
  while (true) {
    const byte = Number(v & 0x7fn)
    v >>= 7n
    if ((v === 0n && (byte & 0x40) === 0) || (v === -1n && (byte & 0x40) !== 0)) {
      leb.push(byte)
      break
    }
    leb.push(byte | 0x80)
  }

  const bodies: Array<Array<number>> = [
    [0, 0x41, 0x01, 0x0b],
    [0, 0x41, 0x80, 0x08, 0x0b],
    [0, 0x0b],
    [0, 0x41, 16, 0x41, 1, 0x41, 20, 0x41, 1, 0x10, 0, 0x1a, 0x42, ...leb, 0x0b]
  ]
  const code: Array<number> = [4]
  for (const body of bodies) {
    code.push(body.length, ...body)
  }
  pushSection(10, code)

  pushSection(11, [
    1,
    0x00,
    0x41, 16, 0x0b,
    10,
    0x6b, 0, 0, 0, // "k" at 16
    0x76, 0, 0, 0, // "v" at 20
    0x6f, 0x6b // "ok" at 24
  ])

  return new Uint8Array(w)
}

describe("@spookysh/core WASM bridges", () => {
  test("kage-wasm renders Koenig Lexical, Markdown, HTML & Zstd kernels", async () => {
    const kage = await loadKageWasm()
    const mdHtml = kage.renderMarkdown("# Hello Kage\n\n**Fast** SIMD Rust.")
    expect(mdHtml).toContain("<h1")
    expect(mdHtml).toContain("<strong>Fast</strong>")

    const lexical = JSON.stringify({
      root: {
        type: "root",
        version: 1,
        direction: "ltr",
        format: "",
        indent: 0,
        children: [
          {
            type: "callout",
            version: 1,
            calloutText: "Powered by kage-koenig",
            calloutEmoji: "👻",
            backgroundColor: "purple"
          }
        ]
      }
    })
    const html = kage.renderLexicalFull(lexical, "https://example.com")
    expect(html).toContain("kg-callout-card")
    expect(html).toContain("Powered by kage-koenig")

    const input = new TextEncoder().encode("Spooky Zstd payload ".repeat(100))
    const encoded = kage.zstdBlobEncode(input)
    const decoded = kage.zstdBlobDecode(encoded)
    expect(new TextDecoder().decode(decoded)).toBe(new TextDecoder().decode(input))
  })

  test("fumi-wasm parses Gutenberg blocks, rewrites PHP-serialized URLs, compiles theme CSS, and runs Walrus", async () => {
    const fumi = await loadFumiWasm()
    const blocks = fumi.parseBlocks("<!-- wp:paragraph --><p>Hello Fumi</p><!-- /wp:paragraph -->")
    expect(blocks.length).toBe(1)
    expect(blocks[0]?.blockName).toBe("core/paragraph")

    const phpInput =
      'a:1:{s:4:"site";s:23:"https://old.example.com";}'
    const rewritten = fumi.phpRewriteUrls(
      phpInput,
      "https://old.example.com",
      "https://new.spooky.host"
    )
    expect(rewritten.replacements).toBe(1)
    expect(fumi.phpIsSerialized(rewritten.value, true)).toBe(true)
    expect(fumi.phpUnserializeJson(rewritten.value)).toEqual({
      site: "https://new.spooky.host"
    })

    const resolvedVar = fumi.resolveWpCssVar("var:preset|color|primary")
    expect(resolvedVar).toBe("var(--wp--preset--color--primary)")

    const walrusId = fumi.walrusBlobId(new TextEncoder().encode("spooky walrus test"), 1000)
    expect(walrusId.length).toBe(43)
  })
})

describe("@spookysh/core Tier-0 & Tier-1 Extensions", () => {
  test("all 6 built-in Tier-0 extensions work across both kage and fumi", async () => {
    expect(BUILTIN_TIER0_EXTENSIONS.map((e) => e.id)).toEqual([
      "spooky.search",
      "spooky.forms",
      "spooky.toc",
      "spooky.reading-time",
      "spooky.llms-txt",
      "spooky.broken-links"
    ])

    const env = makeInMemoryPortsLayer()
    const samplePost: ContentItem = {
      id: "post-1",
      uuid: "uuid-1",
      engine: "kage",
      contentType: "post",
      slug: "hello-spooky",
      title: "Hello Spooky",
      excerpt: "An OSS CMS built with Effect v4",
      status: "published",
      featured: false,
      featureImageUrl: null,
      featureImageAlt: null,
      html: '<!-- spooky:toc --><h2>Overview</h2><p>Read <a href="http://localhost:3000/bad">local link</a></p><h3>Details</h3><p>More words here.</p>',
      authorIds: ["author-1"],
      taxonomyTerms: [],
      seo: {
        metaTitle: null,
        metaDescription: null,
        canonicalUrl: null,
        ogTitle: null,
        ogDescription: null,
        ogImage: null,
        twitterTitle: null,
        twitterDescription: null,
        twitterImage: null
      },
      publishedAt: "2026-12-05T00:00:00.000Z",
      updatedAt: "2026-12-05T00:00:00.000Z",
      createdAt: "2026-12-05T00:00:00.000Z",
      engineMeta: {
        _engine: "kage",
        lexical: null,
        mobiledoc: null,
        visibility: "public",
        tierIds: [],
        newsletterId: null,
        emailSegment: null,
        emailOnly: false,
        customTemplate: null,
        codeInjectionHead: null,
        codeInjectionFoot: null,
        translationGroupId: null,
        locale: "en"
      }
    }

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const host = yield* ExtensionHost
        yield* host.runOnContentUpsert(samplePost, "https://demo.spooky.sh")

        const transformed = yield* host.runTransformHtml(samplePost.html, {
          engine: "kage",
          siteUrl: "https://demo.spooky.sh",
          contentId: samplePost.id,
          slug: samplePost.slug
        })

        const searchRes = yield* host.runHandleRoute({
          engine: "kage",
          siteUrl: "https://demo.spooky.sh",
          request: new Request("https://demo.spooky.sh/search.json?q=Spooky"),
          pathname: "/search.json"
        })

        const llmsRes = yield* host.runHandleRoute({
          engine: "kage",
          siteUrl: "https://demo.spooky.sh",
          request: new Request("https://demo.spooky.sh/llms.txt"),
          pathname: "/llms.txt",
          listPublishedContent: () => Effect.succeed([samplePost])
        })

        const storage = yield* ExtensionStoragePort
        yield* storage.kvSet("spooky.forms", "notify:contact", new TextEncoder().encode("ops@spooky.sh"))
        const formRes = yield* host.runHandleRoute({
          engine: "fumi",
          siteUrl: "https://demo.spooky.sh",
          request: new Request("https://demo.spooky.sh/_forms/contact", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ name: "Ada", message: "Hi!" })
          }),
          pathname: "/_forms/contact"
        })

        const brokenReport = yield* storage.kvGet("spooky.broken-links", "report:post-1")
        return {
          transformed,
          searchRes,
          llmsRes,
          formStatus: formRes?.status ?? 0,
          brokenReport: brokenReport ? JSON.parse(new TextDecoder().decode(brokenReport)) : null
        }
      }).pipe(Effect.provide(env.layer))
    )

    const searchJson = result.searchRes ? ((await result.searchRes.json()) as { hits: Array<unknown> }) : null
    const llmsText = result.llmsRes ? await result.llmsRes.text() : ""

    expect(result.transformed).toContain('<nav class="spooky-toc"')
    expect(result.transformed).toContain('id="overview"')
    expect(result.transformed).toContain("<!-- spooky:reading-time")
    expect(searchJson?.hits.length).toBe(1)
    expect(llmsText).toContain("[Hello Spooky](https://demo.spooky.sh/hello-spooky/)")
    expect(result.formStatus).toBe(201)
    expect(env.sentEmails.length).toBe(1)
    expect(result.brokenReport.suspects[0].reason).toBe("local_dev_url")
  })

  test("defineExtension registers custom extension on makeExtensionHost", () => {
    const custom = defineExtension({
      id: "acme.banner",
      name: "Banner",
      version: "1.0.0",
      description: "Test custom extension",
      engines: ["fumi"],
      hooks: {}
    })
    const host = makeExtensionHost([custom])
    expect(host.list("fumi").length).toBe(1)
    expect(host.list("kage").length).toBe(0)
    host.setEnabled("acme.banner", false)
    expect(host.list("fumi")[0]?.enabled).toBe(false)
  })

  test("Tier-1 WASM plugin runner validates, runs fuel-metered dispatch, and syncs ExtensionStoragePort", async () => {
    const wasmBytes = buildMinimalKvPluginWasm()
    const env = makeInMemoryPortsLayer()

    const { validation, dispatchRes, storedVal, blobId } = await Effect.runPromise(
      Effect.gen(function* () {
        const blobId = yield* computePluginWalrusBlobId(wasmBytes)
        const validation = yield* validateTier1Plugin("demo-plugin", wasmBytes)
        const dispatchRes = yield* dispatchTier1Plugin(
          { slug: "demo-plugin", fuelBudget: 100_000 },
          wasmBytes,
          { kind: "test" },
          { allowKv: true }
        )
        const storage = yield* ExtensionStoragePort
        const storedBytes = yield* storage.kvGet("demo-plugin", "k")
        return {
          blobId,
          validation,
          dispatchRes,
          storedVal: storedBytes ? new TextDecoder().decode(storedBytes) : null
        }
      }).pipe(Effect.provide(env.layer))
    )

    expect(blobId.length).toBe(43)
    expect(validation.abiVersion).toBe(1)
    expect(validation.hasDispatch).toBe(true)
    expect(dispatchRes.output).toBe("ok")
    expect(dispatchRes.fuelUsed).toBeGreaterThan(0)
    expect(storedVal).toBe("v")
  })
})

describe("@spookysh/core ui-kit helpers", () => {
  test("PluginUiBuilders & validation utilities verify declarative screens", () => {
    const screen = PluginUiBuilders.screen(
      "demo-plugin",
      "Demo Settings",
      PluginUiBuilders.stack([
        PluginUiBuilders.heading("Overview", 2),
        PluginUiBuilders.badge("Healthy", "ok"),
        PluginUiBuilders.form("save_settings", "Save", [
          { name: "enabled", label: "Enabled", kind: "checkbox", defaultValue: true }
        ])
      ])
    )

    expect(isValidPluginUiScreen(screen)).toBe(true)
    expect(isValidPluginUiScreen({ pluginSlug: "bad", root: { kind: "raw_html", html: "<script>" } })).toBe(
      false
    )
    expect(countPluginUiNodes(screen.root)).toBe(4)
    expect(extractPluginFormActions(screen)).toEqual(["save_settings"])
    expect(SPOOKY_BRAND_PALETTE.spectralViolet).toBe("#8B5CF6")
    expect(typeof RocketGhostMark).toBe("function")
  })
})

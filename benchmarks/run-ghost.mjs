import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { parse as csvParseSync } from "csv-parse/sync"
import { measureAsync, measureSync, wordCount } from "./lib/stats.mjs"

const require = createRequire(import.meta.url)
const { LexicalHTMLRenderer } = require("@tryghost/kg-lexical-html-renderer")
const { DEFAULT_NODES } = require("@tryghost/kg-default-nodes")
const htmlToPlaintext = require("@tryghost/html-to-plaintext")
const markdownRenderer = require("@tryghost/kg-markdown-html-renderer")
const { MobiledocHtmlRenderer } = require("@tryghost/kg-mobiledoc-html-renderer")
const { cards: defaultCards } = require("@tryghost/kg-default-cards")
const nql = require("@tryghost/nql")
const downsize = require("downsize")
const Handlebars = require("handlebars")
const SimpleDOM = require("simple-dom")

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const fixturesDir = process.argv[2] ? resolve(process.argv[2]) : join(THIS_DIR, ".cache", "fixtures")
const SITE_URL = "https://bench.spooky.sh"

function readText(name) {
  return readFileSync(join(fixturesDir, name), "utf8")
}

function byteLen(str) {
  return Buffer.byteLength(str, "utf8")
}

function pkgVersion(pkgName) {
  const pkgPath = join(THIS_DIR, "node_modules", ...pkgName.split("/"), "package.json")
  return JSON.parse(readFileSync(pkgPath, "utf8")).version
}

// Ghost-compatible Handlebars setup (precompiled templates + Ghost helpers,
// representing Ghost's express-hbs JIT-compiled hot path)
function createGhostHandlebarsHarness(themeData) {
  const hbs = Handlebars.create()

  hbs.registerHelper("foreach", function (items, options) {
    if (!Array.isArray(items) || items.length === 0) {
      return options.inverse ? options.inverse(this) : ""
    }
    let out = ""
    const len = items.length
    for (let i = 0; i < len; i++) {
      const data = Handlebars.createFrame(options.data)
      data.index = i
      data.number = i + 1
      data.first = i === 0
      data.last = i === len - 1
      data.even = i % 2 === 1
      data.odd = i % 2 === 0
      out += options.fn(items[i], { data })
    }
    return out
  })

  hbs.registerHelper("date", function (ctx, opts) {
    const options = opts ?? ctx
    const fmt = options?.hash?.format ?? "YYYY-MM-DD"
    const raw = typeof ctx === "string" ? ctx : this?.published_at ?? "2026-03-15T12:00:00.000Z"
    const d = new Date(raw)
    if (fmt === "YYYY") return String(d.getUTCFullYear())
    if (fmt === "YYYY-MM-DD") return d.toISOString().slice(0, 10)
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
    return `${String(d.getUTCDate()).padStart(2, "0")} ${months[d.getUTCMonth()]} ${d.getUTCFullYear()}`
  })

  hbs.registerHelper("excerpt", function (options) {
    const words = Number(options?.hash?.words ?? 50)
    const source = this?.custom_excerpt || this?.excerpt || htmlToPlaintext.excerpt(this?.html || "")
    const parts = String(source).trim().split(/\s+/)
    return parts.slice(0, words).join(" ")
  })

  hbs.registerHelper("reading_time", function () {
    const mins = Number(this?.reading_time ?? 1)
    return mins <= 1 ? "1 min read" : `${mins} min read`
  })

  hbs.registerHelper("navigation", function (options) {
    const nav = options?.data?.site?.navigation ?? []
    const items = nav
      .map((item) => `<li class="nav-${item.label.toLowerCase()}"><a href="${Handlebars.escapeExpression(item.url)}">${Handlebars.escapeExpression(item.label)}</a></li>`)
      .join("")
    return new Handlebars.SafeString(`<ul class="nav">${items}</ul>`)
  })

  hbs.registerHelper("ghost_head", function (options) {
    return new Handlebars.SafeString(options?.data?.root?.ghostHeadHtml ?? "")
  })

  hbs.registerHelper("ghost_foot", function (options) {
    return new Handlebars.SafeString(options?.data?.root?.ghostFootHtml ?? "")
  })

  hbs.registerHelper("body_class", function (options) {
    const ctxs = options?.data?.root?.contexts ?? []
    return ctxs.map((c) => `${c}-template`).join(" ")
  })

  hbs.registerHelper("post_class", function () {
    const classes = ["post"]
    if (this?.featured) classes.push("featured")
    if (Array.isArray(this?.tags)) {
      for (const t of this.tags) classes.push(`tag-${t.slug}`)
    }
    return classes.join(" ")
  })

  hbs.registerHelper("img_url", function (url, options) {
    if (!url) return ""
    const size = options?.hash?.size
    return size ? `${url}?w=${size}` : String(url)
  })

  hbs.registerHelper("asset", function (path) {
    return `/assets/${String(path).replace(/^\/+/, "")}`
  })

  hbs.registerHelper("url", function () {
    return this?.url ?? "/"
  })

  hbs.registerHelper("content", function () {
    return new Handlebars.SafeString(this?.html ?? "")
  })

  hbs.registerHelper("tags", function (options) {
    const tags = this?.tags ?? []
    if (!tags.length) return ""
    const prefix = options?.hash?.prefix ?? ""
    const sep = options?.hash?.separator ?? ", "
    const links = tags
      .map((t) => `<a href="${Handlebars.escapeExpression(t.url)}">${Handlebars.escapeExpression(t.name)}</a>`)
      .join(sep)
    return new Handlebars.SafeString(`${prefix}${links}`)
  })

  hbs.registerHelper("pagination", function (options) {
    const p = this?.pagination ?? options?.data?.root?.pagination
    if (!p) return ""
    return new Handlebars.SafeString(`<nav class="pagination"><span class="page-number">Page ${p.page} of ${p.pages}</span></nav>`)
  })

  hbs.registerPartial("post-card", themeData.themeFiles["partials/post-card.hbs"])

  // Strip Ghost's `{{!< default}}` layout pragma for raw Handlebars compilation (like express-hbs)
  const stripLayout = (src) => src.replace(/^\{\{!<\s*[^}]+\}\}\s*/, "")
  const layoutTpl = hbs.compile(themeData.themeFiles["default.hbs"])
  const indexTpl = hbs.compile(stripLayout(themeData.themeFiles["index.hbs"]))
  const postTpl = hbs.compile(stripLayout(themeData.themeFiles["post.hbs"]))

  return {
    renderIndex() {
      const ctx = {
        meta_title: themeData.site.title,
        meta_description: themeData.site.description,
        posts: themeData.indexPosts,
        pagination: themeData.pagination,
        contexts: ["home", "index"],
        ghostHeadHtml: `<meta name="generator" content="Ghost 6.82">`,
        ghostFootHtml: ""
      }
      const data = { site: themeData.site }
      const body = indexTpl(ctx, { data })
      return layoutTpl({ ...ctx, body }, { data })
    },
    renderPost() {
      const ctx = {
        meta_title: themeData.singlePost.title,
        meta_description: themeData.singlePost.excerpt,
        post: themeData.singlePost,
        contexts: ["post"],
        ghostHeadHtml: `<meta name="generator" content="Ghost 6.82">`,
        ghostFootHtml: ""
      }
      const data = { site: themeData.site }
      const body = postTpl(ctx, { data })
      return layoutTpl({ ...ctx, body }, { data })
    }
  }
}

async function main() {
  const lexicalSmall = readText("lexical-small.json")
  const lexicalMedium = readText("lexical-medium.json")
  const lexicalLarge = readText("lexical-large.json")
  const htmlMedium = readText("doc-medium.html")
  const htmlLarge = readText("doc-large.html")
  const mdMedium = readText("doc-medium.md")
  const mdLarge = readText("doc-large.md")
  const mobiledocMedium = readText("mobiledoc-medium.json")
  const csv10k = readText("members-10k.csv")
  const csv50k = readText("members-50k.csv")
  const nqlData = JSON.parse(readText("nql-data.json"))
  const themeData = JSON.parse(readText("theme-data.json"))

  const results = []

  // 1. Lexical JSON -> HTML (Small / Medium / Large)
  const lexRenderer = new LexicalHTMLRenderer({ nodes: DEFAULT_NODES })
  {
    const out = await lexRenderer.render(lexicalSmall, { siteUrl: SITE_URL })
    assert.ok(out.includes("<h1") && out.includes("<ul") && out.includes("<blockquote"), "Ghost lexical_small invalid")
    results.push(
      await measureAsync({
        id: "lexical_small",
        inputBytes: byteLen(lexicalSmall),
        outputBytes: byteLen(out),
        warmup: 15,
        samples: 60,
        batchSize: 2,
        check: `html=${byteLen(out)}B`,
        fn: async () => (await lexRenderer.render(lexicalSmall, { siteUrl: SITE_URL })).length
      })
    )
  }
  {
    const out = await lexRenderer.render(lexicalMedium, { siteUrl: SITE_URL })
    assert.ok(
      out.includes("kg-callout-card") && out.includes("kg-bookmark-card") && out.includes("kg-toggle-card"),
      "Ghost lexical_medium missing Koenig cards"
    )
    results.push(
      await measureAsync({
        id: "lexical_medium",
        inputBytes: byteLen(lexicalMedium),
        outputBytes: byteLen(out),
        warmup: 8,
        samples: 40,
        batchSize: 1,
        check: `html=${byteLen(out)}B, cards=ok`,
        fn: async () => (await lexRenderer.render(lexicalMedium, { siteUrl: SITE_URL })).length
      })
    )
  }
  {
    const out = await lexRenderer.render(lexicalLarge, { siteUrl: SITE_URL })
    assert.ok(
      out.includes("kg-callout-card") && out.includes("kg-bookmark-card") && out.length > 25_000,
      "Ghost lexical_large missing Koenig cards"
    )
    results.push(
      await measureAsync({
        id: "lexical_large",
        inputBytes: byteLen(lexicalLarge),
        outputBytes: byteLen(out),
        warmup: 5,
        samples: 25,
        batchSize: 1,
        check: `html=${byteLen(out)}B, cards=ok`,
        fn: async () => (await lexRenderer.render(lexicalLarge, { siteUrl: SITE_URL })).length
      })
    )
  }

  // 2. Full Post Render Bundle (Sequential Ghost pipeline: Lexical -> HTML -> Plaintext -> 50-word Excerpt)
  {
    const html = await lexRenderer.render(lexicalMedium, { siteUrl: SITE_URL })
    const plain = htmlToPlaintext.excerpt(html)
    const excerpt = downsize(html, { words: 50 })
    assert.ok(html.length > 0 && plain.length > 0 && excerpt.length > 0)
    const outBytes = byteLen(html) + byteLen(plain) + byteLen(excerpt)
    results.push(
      await measureAsync({
        id: "post_bundle_medium",
        inputBytes: byteLen(lexicalMedium),
        outputBytes: outBytes,
        warmup: 8,
        samples: 35,
        batchSize: 1,
        check: `html=${byteLen(html)}B, plain=${byteLen(plain)}B, excerpt=${byteLen(excerpt)}B`,
        fn: async () => {
          const h = await lexRenderer.render(lexicalMedium, { siteUrl: SITE_URL })
          const p = htmlToPlaintext.excerpt(h)
          const ex = downsize(h, { words: 50 })
          return h.length + p.length + ex.length
        }
      })
    )
  }
  {
    const html = await lexRenderer.render(lexicalLarge, { siteUrl: SITE_URL })
    const plain = htmlToPlaintext.excerpt(html)
    const excerpt = downsize(html, { words: 50 })
    assert.ok(html.length > 25_000 && plain.length > 5_000 && excerpt.length > 0)
    const outBytes = byteLen(html) + byteLen(plain) + byteLen(excerpt)
    results.push(
      await measureAsync({
        id: "post_bundle_large",
        inputBytes: byteLen(lexicalLarge),
        outputBytes: outBytes,
        warmup: 4,
        samples: 20,
        batchSize: 1,
        check: `html=${byteLen(html)}B, plain=${byteLen(plain)}B, excerpt=${byteLen(excerpt)}B`,
        fn: async () => {
          const h = await lexRenderer.render(lexicalLarge, { siteUrl: SITE_URL })
          const p = htmlToPlaintext.excerpt(h)
          const ex = downsize(h, { words: 50 })
          return h.length + p.length + ex.length
        }
      })
    )
  }

  // 3. HTML -> Plaintext (Medium & Large)
  {
    const plain = htmlToPlaintext.excerpt(htmlMedium)
    assert.ok(plain.includes("Engineering High-Throughput Publishing Engines"))
    assert.ok(!plain.includes("__bench_ignored") && !plain.includes(".hidden-preview"))
    results.push(
      measureSync({
        id: "html_to_plaintext_medium",
        inputBytes: byteLen(htmlMedium),
        outputBytes: byteLen(plain),
        warmup: 15,
        samples: 80,
        batchSize: 2,
        check: `plain=${byteLen(plain)}B, words=${wordCount(plain)}`,
        fn: () => htmlToPlaintext.excerpt(htmlMedium).length
      })
    )
  }
  {
    const plain = htmlToPlaintext.excerpt(htmlLarge)
    assert.ok(plain.includes("Chapter 60") && !plain.includes("__bench_ignored"))
    results.push(
      measureSync({
        id: "html_to_plaintext_large",
        inputBytes: byteLen(htmlLarge),
        outputBytes: byteLen(plain),
        warmup: 8,
        samples: 50,
        batchSize: 1,
        check: `plain=${byteLen(plain)}B, words=${wordCount(plain)}`,
        fn: () => htmlToPlaintext.excerpt(htmlLarge).length
      })
    )
  }

  // 4. HTML Downsize / 50-word Excerpt Truncation (Medium & Large)
  {
    const ex = downsize(htmlMedium, { words: 50 })
    assert.ok(ex.includes("<article") && ex.endsWith("</article>"))
    const wc = wordCount(htmlToPlaintext.excerpt(ex))
    assert.ok(wc >= 45 && wc <= 55, `Ghost downsize_medium word count out of range: ${wc}`)
    results.push(
      measureSync({
        id: "html_downsize_medium",
        inputBytes: byteLen(htmlMedium),
        outputBytes: byteLen(ex),
        warmup: 20,
        samples: 100,
        batchSize: 5,
        check: `excerpt=${byteLen(ex)}B, words=${wc}`,
        fn: () => downsize(htmlMedium, { words: 50 }).length
      })
    )
  }
  {
    const ex = downsize(htmlLarge, { words: 50 })
    assert.ok(ex.includes("<article") && ex.endsWith("</article>"))
    const wc = wordCount(htmlToPlaintext.excerpt(ex))
    assert.ok(wc >= 45 && wc <= 55, `Ghost downsize_large word count out of range: ${wc}`)
    results.push(
      measureSync({
        id: "html_downsize_large",
        inputBytes: byteLen(htmlLarge),
        outputBytes: byteLen(ex),
        warmup: 15,
        samples: 80,
        batchSize: 2,
        check: `excerpt=${byteLen(ex)}B, words=${wc}`,
        fn: () => downsize(htmlLarge, { words: 50 }).length
      })
    )
  }

  // 5. Markdown -> HTML (Medium & Large)
  {
    const html = markdownRenderer.render(mdMedium)
    assert.ok(html.includes("<h1") && html.includes("<table>") && html.includes("language-typescript"))
    results.push(
      measureSync({
        id: "markdown_medium",
        inputBytes: byteLen(mdMedium),
        outputBytes: byteLen(html),
        warmup: 15,
        samples: 80,
        batchSize: 2,
        check: `html=${byteLen(html)}B, tables=ok`,
        fn: () => markdownRenderer.render(mdMedium).length
      })
    )
  }
  {
    const html = markdownRenderer.render(mdLarge)
    assert.ok(html.includes("<h1") && html.includes("<table>") && html.length > 50_000)
    results.push(
      measureSync({
        id: "markdown_large",
        inputBytes: byteLen(mdLarge),
        outputBytes: byteLen(html),
        warmup: 8,
        samples: 50,
        batchSize: 1,
        check: `html=${byteLen(html)}B, tables=ok`,
        fn: () => markdownRenderer.render(mdLarge).length
      })
    )
  }

  // 6. Mobiledoc -> HTML (Legacy Ghost 4.x/5.x post)
  {
    const renderMob = () => {
      const renderer = new MobiledocHtmlRenderer({ cards: defaultCards, dom: new SimpleDOM.Document() })
      return renderer.render(JSON.parse(mobiledocMedium))
    }
    const html = renderMob()
    assert.ok(html.includes("Legacy Mobiledoc 0.3.1") && html.includes("kg-image-card") && html.includes("<pre><code"))
    results.push(
      measureSync({
        id: "mobiledoc_medium",
        inputBytes: byteLen(mobiledocMedium),
        outputBytes: byteLen(html),
        warmup: 15,
        samples: 80,
        batchSize: 2,
        check: `html=${byteLen(html)}B, cards=ok`,
        fn: () => renderMob().length
      })
    )
  }

  // 7. Member CSV Import Parsing (10,000 rows & 50,000 rows)
  {
    const rows = csvParseSync(csv10k, { columns: false, relax_quotes: false })
    assert.equal(rows.length, 10_001)
    assert.equal(rows[0][0], "email")
    assert.ok(rows[2][1].includes("Søren") || rows[1][1].includes("Søren"))
    assert.ok(rows[1][2].includes('"Launch Day"') || rows[2][2].includes('"Launch Day"') || rows[6][2].includes('"Launch Day"'))
    results.push(
      measureSync({
        id: "csv_10k",
        inputBytes: byteLen(csv10k),
        outputBytes: rows.length * 8,
        warmup: 5,
        samples: 30,
        batchSize: 1,
        check: `rows=${rows.length}, cols=${rows[0].length}`,
        fn: () => csvParseSync(csv10k, { columns: false, relax_quotes: false }).length
      })
    )
  }
  {
    const rows = csvParseSync(csv50k, { columns: false, relax_quotes: false })
    assert.equal(rows.length, 50_001)
    assert.equal(rows[0][0], "email")
    results.push(
      measureSync({
        id: "csv_50k",
        inputBytes: byteLen(csv50k),
        outputBytes: rows.length * 8,
        warmup: 3,
        samples: 12,
        batchSize: 1,
        check: `rows=${rows.length}, cols=${rows[0].length}`,
        fn: () => csvParseSync(csv50k, { columns: false, relax_quotes: false }).length
      })
    )
  }

  // 8. NQL Filter Parsing & Evaluation
  const expansions = [
    { key: "tag", replacement: "tags.slug" },
    { key: "primary_tag", replacement: "primary_tag.slug" },
    { key: "author", replacement: "authors.slug" },
    { key: "primary_author", replacement: "primary_author.slug" }
  ]
  const nqlFilterBytes = nqlData.filters.reduce((acc, f) => acc + byteLen(f), 0)
  {
    const asts = nqlData.filters.map((f) => nql(f, { expansions }).parse())
    assert.equal(asts.length, 4)
    assert.ok(asts.every((a) => Array.isArray(a.$and) && a.$and.length >= 3))
    results.push(
      measureSync({
        id: "nql_parse",
        inputBytes: nqlFilterBytes,
        outputBytes: byteLen(JSON.stringify(asts)),
        warmup: 30,
        samples: 120,
        batchSize: 10,
        check: `filters=${asts.length}, clauses=${asts.map((a) => a.$and.length).join(",")}`,
        fn: () => {
          let total = 0
          for (const f of nqlData.filters) {
            total += nql(f, { expansions }).parse().$and.length
          }
          return total
        }
      })
    )
  }
  {
    const compiled = nqlData.filters.map((f) => {
      const q = nql(f, { expansions })
      q.queryJSON(nqlData.posts[0]) // pre-compile mingo Query
      return q
    })
    const counts = compiled.map((q) => {
      let c = 0
      for (const p of nqlData.posts) if (q.queryJSON(p)) c++
      return c
    })
    assert.ok(counts.every((c) => c > 0), `Expected positive NQL matches, got ${counts}`)
    results.push(
      measureSync({
        id: "nql_eval_200",
        inputBytes: byteLen(JSON.stringify(nqlData.posts)),
        outputBytes: counts.reduce((a, b) => a + b, 0),
        warmup: 20,
        samples: 100,
        batchSize: 5,
        check: `matches=[${counts.join(",")}]`,
        fn: () => {
          let matches = 0
          for (const q of compiled) {
            for (const p of nqlData.posts) {
              if (q.queryJSON(p)) matches++
            }
          }
          return matches
        }
      })
    )
  }

  // 9. Handlebars Theme Template Rendering (Index 15 posts & Single Post)
  const themeHarness = createGhostHandlebarsHarness(themeData)
  {
    const html = themeHarness.renderIndex()
    const cardCount = (html.match(/<article class="/g) || []).length
    assert.ok(html.includes("<!DOCTYPE html>") && cardCount === 15, `Expected 15 post cards, got ${cardCount}`)
    results.push(
      measureSync({
        id: "theme_index_15",
        inputBytes: byteLen(themeData.themeFiles["index.hbs"] + themeData.themeFiles["default.hbs"] + themeData.themeFiles["partials/post-card.hbs"]),
        outputBytes: byteLen(html),
        warmup: 30,
        samples: 120,
        batchSize: 5,
        check: `html=${byteLen(html)}B, cards=${cardCount}`,
        fn: () => themeHarness.renderIndex().length
      })
    )
  }
  {
    const html = themeHarness.renderPost()
    assert.ok(html.includes("<!DOCTYPE html>") && html.includes("Inside Phantom: Rust") && html.includes("Chapter 6"))
    results.push(
      measureSync({
        id: "theme_post",
        inputBytes: byteLen(themeData.themeFiles["post.hbs"] + themeData.themeFiles["default.hbs"]) + byteLen(themeData.singlePost.html),
        outputBytes: byteLen(html),
        warmup: 30,
        samples: 120,
        batchSize: 10,
        check: `html=${byteLen(html)}B, singlePost=ok`,
        fn: () => themeHarness.renderPost().length
      })
    )
  }

  const output = {
    runtime: `ghost-node-${process.version}`,
    nodeVersion: process.version,
    packages: {
      "@tryghost/kg-lexical-html-renderer": pkgVersion("@tryghost/kg-lexical-html-renderer"),
      "@tryghost/kg-default-nodes": pkgVersion("@tryghost/kg-default-nodes"),
      "@tryghost/html-to-plaintext": pkgVersion("@tryghost/html-to-plaintext"),
      "@tryghost/kg-markdown-html-renderer": pkgVersion("@tryghost/kg-markdown-html-renderer"),
      "@tryghost/kg-mobiledoc-html-renderer": pkgVersion("@tryghost/kg-mobiledoc-html-renderer"),
      "@tryghost/kg-default-cards": pkgVersion("@tryghost/kg-default-cards"),
      "@tryghost/nql": pkgVersion("@tryghost/nql"),
      "csv-parse": pkgVersion("csv-parse"),
      "downsize": pkgVersion("downsize"),
      "handlebars": pkgVersion("handlebars"),
      "simple-dom": pkgVersion("simple-dom")
    },
    results
  }

  process.stdout.write(JSON.stringify(output) + "\n")
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import {
  CsvInputBuffer,
  csv_parse_owned_input,
  downsize_html,
  html_to_plaintext,
  initSync,
  render_lexical_full,
  render_markdown,
  render_mobiledoc,
  render_post_bundle
} from "../crates/phantom-wasm/pkg/phantom_wasm.js"
import { compilePostNqlPredicate, parseNql } from "../packages/phantom/src/nql/index.ts"
import { renderThemeTemplate } from "../packages/phantom/src/theme/index.ts"
import { measureSync, wordCount } from "./lib/stats.mjs"

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(THIS_DIR, "..")
const fixturesDir = process.argv[2] ? resolve(process.argv[2]) : join(THIS_DIR, ".cache", "fixtures")
const SITE_URL = "https://bench.spooky.sh"

const wasmBytes = readFileSync(join(REPO_ROOT, "crates", "phantom-wasm", "pkg", "phantom_wasm_bg.wasm"))
const wasmExports = initSync({ module: wasmBytes })
const wasmMemory = wasmExports.memory

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

const ESCAPED_FLAG = 0x80000000
const LEN_MASK = 0x7fffffff

function readText(name) {
  return readFileSync(join(fixturesDir, name), "utf8")
}

function byteLen(str) {
  return Buffer.byteLength(str, "utf8")
}

/**
 * Full apples-to-apples WASM CSV parser returning JS `string[][]` rows
 * using Phantom's zero-copy hybrid `CsvInputBuffer` + `csv_parse_owned_input` path:
 * - Writes UTF-8 directly into WASM linear memory via `TextEncoder.encodeInto`
 * - Slices verbatim fields directly from the original JS string via UTF-16 coordinates
 * - Decodes escaped/multiline fields in a single contiguous `TextDecoder.decode` call
 */
function parseCsvWasmToRows(csvText) {
  const estCap = csvText.length + (csvText.length >> 2) + 64
  const inputBuf = new CsvInputBuffer(estCap)
  let ptr = inputBuf.ptr()
  let cap = inputBuf.cap()
  let written = 0
  let readIdx = 0

  while (readIdx < csvText.length) {
    let view = new Uint8Array(wasmMemory.buffer, ptr + written, cap - written)
    const { read, written: w } = textEncoder.encodeInto(csvText.slice(readIdx), view)
    readIdx += read
    written += w
    if (readIdx < csvText.length) {
      const nextCap = Math.max(cap * 2, written + (csvText.length - readIdx) * 3 + 64)
      ptr = inputBuf.reserve_total(written, nextCap)
      cap = inputBuf.cap()
    }
  }

  const res = csv_parse_owned_input(inputBuf, written)
  try {
    if (res.status !== 0) {
      throw new Error(`CSV parse error status=${res.status}`)
    }
    const rowCount = res.rows
    const metaPtr = res.meta_ptr()
    const metaLen = res.meta_len()
    const dataPtr = res.data_ptr()
    const dataLen = res.data_len()

    const meta = new Uint32Array(wasmMemory.buffer, metaPtr, metaLen)
    const escapedText = dataLen > 0 ? textDecoder.decode(new Uint8Array(wasmMemory.buffer, dataPtr, dataLen)) : ""

    const rows = new Array(rowCount)
    let m = 0
    let escPos = 0
    for (let r = 0; r < rowCount; r++) {
      const ncols = meta[m++]
      const row = new Array(ncols)
      for (let c = 0; c < ncols; c++) {
        const start = meta[m++]
        const rawLen = meta[m++]
        const len = rawLen & LEN_MASK
        if ((rawLen & ESCAPED_FLAG) !== 0) {
          row[c] = escapedText.slice(escPos, escPos + len)
          escPos += len
        } else if (len === 0) {
          row[c] = ""
        } else {
          row[c] = csvText.slice(start, start + len)
        }
      }
      rows[r] = row
    }
    return rows
  } finally {
    res.free()
  }
}

function main() {
  const isBun = typeof Bun !== "undefined"
  const runtimeName = isBun ? `phantom-wasm-bun-${Bun.version}` : `phantom-wasm-node-${process.version}`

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
  {
    const out = render_lexical_full(lexicalSmall, SITE_URL)
    assert.ok(out.startsWith("[]\n"), `lexical_small render errors: ${out.slice(0, 120)}`)
    const html = out.slice(3)
    assert.ok(html.includes("<h1") && html.includes("<ul") && html.includes("<blockquote"))
    results.push(
      measureSync({
        id: "lexical_small",
        inputBytes: byteLen(lexicalSmall),
        outputBytes: byteLen(html),
        warmup: 30,
        samples: 120,
        batchSize: 10,
        check: `html=${byteLen(html)}B, errs=0`,
        fn: () => render_lexical_full(lexicalSmall, SITE_URL).length
      })
    )
  }
  {
    const out = render_lexical_full(lexicalMedium, SITE_URL)
    assert.ok(out.startsWith("[]\n"), "lexical_medium render errors")
    const html = out.slice(3)
    assert.ok(html.includes("kg-callout-card") && html.includes("kg-bookmark-card") && html.includes("kg-toggle-card"))
    results.push(
      measureSync({
        id: "lexical_medium",
        inputBytes: byteLen(lexicalMedium),
        outputBytes: byteLen(html),
        warmup: 25,
        samples: 120,
        batchSize: 5,
        check: `html=${byteLen(html)}B, cards=ok, errs=0`,
        fn: () => render_lexical_full(lexicalMedium, SITE_URL).length
      })
    )
  }
  {
    const out = render_lexical_full(lexicalLarge, SITE_URL)
    assert.ok(out.startsWith("[]\n"), "lexical_large render errors")
    const html = out.slice(3)
    assert.ok(html.includes("kg-callout-card") && html.includes("kg-bookmark-card") && html.length > 25_000)
    results.push(
      measureSync({
        id: "lexical_large",
        inputBytes: byteLen(lexicalLarge),
        outputBytes: byteLen(html),
        warmup: 15,
        samples: 80,
        batchSize: 2,
        check: `html=${byteLen(html)}B, cards=ok, errs=0`,
        fn: () => render_lexical_full(lexicalLarge, SITE_URL).length
      })
    )
  }

  // 2. Full Post Render Bundle (Single-pass WASM render_post_bundle + 50-word downsize_html)
  {
    const runBundle = (lex) => {
      const payload = JSON.stringify({ lexical: lex, siteUrl: SITE_URL, additionalImages: 0, sandbox: false })
      const bundle = JSON.parse(render_post_bundle(payload))
      const excerpt = downsize_html(bundle.html, 50, 0)
      return { bundle, excerpt }
    }
    const { bundle, excerpt } = runBundle(lexicalMedium)
    assert.equal(bundle.errors.length, 0)
    assert.ok(bundle.html.length > 0 && bundle.plaintext.length > 0 && excerpt.length > 0 && bundle.mediaUrls.length > 0)
    const outBytes = byteLen(bundle.html) + byteLen(bundle.plaintext) + byteLen(excerpt)
    results.push(
      measureSync({
        id: "post_bundle_medium",
        inputBytes: byteLen(lexicalMedium),
        outputBytes: outBytes,
        warmup: 15,
        samples: 100,
        batchSize: 2,
        check: `html=${byteLen(bundle.html)}B, plain=${byteLen(bundle.plaintext)}B, excerpt=${byteLen(excerpt)}B, media=${bundle.mediaUrls.length}`,
        fn: () => {
          const r = runBundle(lexicalMedium)
          return r.bundle.html.length + r.bundle.plaintext.length + r.excerpt.length
        }
      })
    )
  }
  {
    const runBundle = (lex) => {
      const payload = JSON.stringify({ lexical: lex, siteUrl: SITE_URL, additionalImages: 0, sandbox: false })
      const bundle = JSON.parse(render_post_bundle(payload))
      const excerpt = downsize_html(bundle.html, 50, 0)
      return { bundle, excerpt }
    }
    const { bundle, excerpt } = runBundle(lexicalLarge)
    assert.equal(bundle.errors.length, 0)
    assert.ok(bundle.mediaUrls.length >= 16)
    const outBytes = byteLen(bundle.html) + byteLen(bundle.plaintext) + byteLen(excerpt)
    results.push(
      measureSync({
        id: "post_bundle_large",
        inputBytes: byteLen(lexicalLarge),
        outputBytes: outBytes,
        warmup: 8,
        samples: 60,
        batchSize: 1,
        check: `html=${byteLen(bundle.html)}B, plain=${byteLen(bundle.plaintext)}B, excerpt=${byteLen(excerpt)}B, media=${bundle.mediaUrls.length}`,
        fn: () => {
          const r = runBundle(lexicalLarge)
          return r.bundle.html.length + r.bundle.plaintext.length + r.excerpt.length
        }
      })
    )
  }

  // 3. HTML -> Plaintext (Medium & Large)
  {
    const plain = html_to_plaintext(htmlMedium)
    assert.ok(plain.includes("Engineering High-Throughput Publishing Engines"))
    assert.ok(!plain.includes("__bench_ignored") && !plain.includes(".hidden-preview"))
    results.push(
      measureSync({
        id: "html_to_plaintext_medium",
        inputBytes: byteLen(htmlMedium),
        outputBytes: byteLen(plain),
        warmup: 30,
        samples: 120,
        batchSize: 10,
        check: `plain=${byteLen(plain)}B, words=${wordCount(plain)}`,
        fn: () => html_to_plaintext(htmlMedium).length
      })
    )
  }
  {
    const plain = html_to_plaintext(htmlLarge)
    assert.ok(plain.includes("Chapter 60") && !plain.includes("__bench_ignored"))
    results.push(
      measureSync({
        id: "html_to_plaintext_large",
        inputBytes: byteLen(htmlLarge),
        outputBytes: byteLen(plain),
        warmup: 20,
        samples: 100,
        batchSize: 3,
        check: `plain=${byteLen(plain)}B, words=${wordCount(plain)}`,
        fn: () => html_to_plaintext(htmlLarge).length
      })
    )
  }

  // 4. HTML Downsize / 50-word Excerpt Truncation (Medium & Large)
  {
    const ex = downsize_html(htmlMedium, 50, 0)
    assert.ok(ex.includes("<article") && ex.endsWith("</article>"))
    const wc = wordCount(html_to_plaintext(ex))
    assert.ok(wc >= 45 && wc <= 55, `Phantom downsize_medium word count out of range: ${wc}`)
    results.push(
      measureSync({
        id: "html_downsize_medium",
        inputBytes: byteLen(htmlMedium),
        outputBytes: byteLen(ex),
        warmup: 30,
        samples: 120,
        batchSize: 20,
        check: `excerpt=${byteLen(ex)}B, words=${wc}`,
        fn: () => downsize_html(htmlMedium, 50, 0).length
      })
    )
  }
  {
    const ex = downsize_html(htmlLarge, 50, 0)
    assert.ok(ex.includes("<article") && ex.endsWith("</article>"))
    const wc = wordCount(html_to_plaintext(ex))
    assert.ok(wc >= 45 && wc <= 55, `Phantom downsize_large word count out of range: ${wc}`)
    results.push(
      measureSync({
        id: "html_downsize_large",
        inputBytes: byteLen(htmlLarge),
        outputBytes: byteLen(ex),
        warmup: 30,
        samples: 120,
        batchSize: 10,
        check: `excerpt=${byteLen(ex)}B, words=${wc}`,
        fn: () => downsize_html(htmlLarge, 50, 0).length
      })
    )
  }

  // 5. Markdown -> HTML (Medium & Large)
  {
    const html = render_markdown(mdMedium)
    assert.ok(html.includes("<h1") && html.includes("<table>") && html.includes("language-typescript"))
    results.push(
      measureSync({
        id: "markdown_medium",
        inputBytes: byteLen(mdMedium),
        outputBytes: byteLen(html),
        warmup: 20,
        samples: 100,
        batchSize: 5,
        check: `html=${byteLen(html)}B, tables=ok`,
        fn: () => render_markdown(mdMedium).length
      })
    )
  }
  {
    const html = render_markdown(mdLarge)
    assert.ok(html.includes("<h1") && html.includes("<table>") && html.length > 50_000)
    results.push(
      measureSync({
        id: "markdown_large",
        inputBytes: byteLen(mdLarge),
        outputBytes: byteLen(html),
        warmup: 10,
        samples: 60,
        batchSize: 1,
        check: `html=${byteLen(html)}B, tables=ok`,
        fn: () => render_markdown(mdLarge).length
      })
    )
  }

  // 6. Mobiledoc -> HTML (Legacy Ghost 4.x/5.x post)
  {
    const html = render_mobiledoc(mobiledocMedium)
    assert.ok(html.includes("Legacy Mobiledoc 0.3.1") && html.includes("kg-image-card") && html.includes("<pre><code"))
    results.push(
      measureSync({
        id: "mobiledoc_medium",
        inputBytes: byteLen(mobiledocMedium),
        outputBytes: byteLen(html),
        warmup: 25,
        samples: 120,
        batchSize: 5,
        check: `html=${byteLen(html)}B, cards=ok`,
        fn: () => render_mobiledoc(mobiledocMedium).length
      })
    )
  }

  // 7. Member CSV Import Parsing (10,000 rows & 50,000 rows -> full JS string[][] materialization)
  {
    const rows = parseCsvWasmToRows(csv10k)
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
        samples: 40,
        batchSize: 1,
        check: `rows=${rows.length}, cols=${rows[0].length}`,
        fn: () => parseCsvWasmToRows(csv10k).length
      })
    )
  }
  {
    const rows = parseCsvWasmToRows(csv50k)
    assert.equal(rows.length, 50_001)
    assert.equal(rows[0][0], "email")
    results.push(
      measureSync({
        id: "csv_50k",
        inputBytes: byteLen(csv50k),
        outputBytes: rows.length * 8,
        warmup: 3,
        samples: 15,
        batchSize: 1,
        check: `rows=${rows.length}, cols=${rows[0].length}`,
        fn: () => parseCsvWasmToRows(csv50k).length
      })
    )
  }

  // 8. NQL Filter Parsing & Evaluation
  const nqlFilterBytes = nqlData.filters.reduce((acc, f) => acc + byteLen(f), 0)
  {
    const asts = nqlData.filters.map((f) => parseNql(f))
    assert.equal(asts.length, 4)
    assert.ok(asts.every((a) => Array.isArray(a.$and) && a.$and.length >= 3))
    results.push(
      measureSync({
        id: "nql_parse",
        inputBytes: nqlFilterBytes,
        outputBytes: byteLen(JSON.stringify(asts)),
        warmup: 40,
        samples: 120,
        batchSize: 20,
        check: `filters=${asts.length}, clauses=${asts.map((a) => a.$and.length).join(",")}`,
        fn: () => {
          let total = 0
          for (const f of nqlData.filters) {
            total += parseNql(f).$and.length
          }
          return total
        }
      })
    )
  }
  {
    const preds = nqlData.filters.map((f) => compilePostNqlPredicate(f))
    const counts = preds.map((pred) => {
      let c = 0
      for (const p of nqlData.posts) if (pred(p)) c++
      return c
    })
    assert.ok(counts.every((c) => c > 0), `Expected positive NQL matches, got ${counts}`)
    results.push(
      measureSync({
        id: "nql_eval_200",
        inputBytes: byteLen(JSON.stringify(nqlData.posts)),
        outputBytes: counts.reduce((a, b) => a + b, 0),
        warmup: 30,
        samples: 120,
        batchSize: 10,
        check: `matches=[${counts.join(",")}]`,
        fn: () => {
          let matches = 0
          for (const pred of preds) {
            for (const p of nqlData.posts) {
              if (pred(p)) matches++
            }
          }
          return matches
        }
      })
    )
  }

  // 9. Handlebars Theme Template Rendering (CSP-safe AST interpreter, zero eval/new Function)
  const indexRenderData = {
    site: themeData.site,
    contexts: ["home", "index"],
    metaTitle: themeData.site.title,
    metaDescription: themeData.site.description,
    ghostHeadHtml: `<meta name="generator" content="Phantom 0.1">`,
    ghostFootHtml: "",
    posts: themeData.indexPosts,
    pagination: themeData.pagination
  }
  const postRenderData = {
    site: themeData.site,
    contexts: ["post"],
    metaTitle: themeData.singlePost.title,
    metaDescription: themeData.singlePost.excerpt,
    ghostHeadHtml: `<meta name="generator" content="Phantom 0.1">`,
    ghostFootHtml: "",
    post: themeData.singlePost
  }
  {
    const html = renderThemeTemplate(themeData.themeFiles, "index.hbs", indexRenderData)
    const cardCount = (html.match(/<article class="/g) || []).length
    assert.ok(html.includes("<!DOCTYPE html>") && cardCount === 15, `Expected 15 post cards, got ${cardCount}`)
    results.push(
      measureSync({
        id: "theme_index_15",
        inputBytes: byteLen(
          themeData.themeFiles["index.hbs"] + themeData.themeFiles["default.hbs"] + themeData.themeFiles["partials/post-card.hbs"]
        ),
        outputBytes: byteLen(html),
        warmup: 25,
        samples: 100,
        batchSize: 3,
        check: `html=${byteLen(html)}B, cards=${cardCount}`,
        fn: () => renderThemeTemplate(themeData.themeFiles, "index.hbs", indexRenderData).length
      })
    )
  }
  {
    const html = renderThemeTemplate(themeData.themeFiles, "post.hbs", postRenderData)
    assert.ok(html.includes("<!DOCTYPE html>") && html.includes("Inside Phantom: Rust") && html.includes("Chapter 6"))
    results.push(
      measureSync({
        id: "theme_post",
        inputBytes: byteLen(themeData.themeFiles["post.hbs"] + themeData.themeFiles["default.hbs"]) + byteLen(themeData.singlePost.html),
        outputBytes: byteLen(html),
        warmup: 25,
        samples: 100,
        batchSize: 5,
        check: `html=${byteLen(html)}B, singlePost=ok`,
        fn: () => renderThemeTemplate(themeData.themeFiles, "post.hbs", postRenderData).length
      })
    )
  }

  const output = {
    runtime: runtimeName,
    engine: isBun ? "bun" : "node",
    version: isBun ? Bun.version : process.version,
    wasmBytes: wasmBytes.byteLength,
    results
  }

  process.stdout.write(JSON.stringify(output) + "\n")
}

main()

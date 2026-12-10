import { createHash } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const THIS_DIR = dirname(fileURLToPath(import.meta.url))
export const BENCHMARKS_ROOT = resolve(THIS_DIR, "..")
export const DEFAULT_FIXTURES_DIR = join(BENCHMARKS_ROOT, ".cache", "fixtures")
export const SITE_URL = "https://bench.spooky.sh"

// ============================================================================
// Deterministic Lexical JSON Builder (Ghost 6.x Koenig format)
// ============================================================================

interface LexicalTextNode {
  readonly type: "extended-text"
  readonly version: 1
  readonly text: string
  readonly format: number
  readonly style: string
  readonly mode: "normal"
  readonly detail: 0
}

function textNode(text: string, format = 0): LexicalTextNode {
  return {
    type: "extended-text",
    version: 1,
    text,
    format,
    style: "",
    mode: "normal",
    detail: 0
  }
}

function headingNode(tag: "h1" | "h2" | "h3", text: string): Record<string, unknown> {
  return {
    type: "extended-heading",
    version: 1,
    tag,
    direction: "ltr",
    format: "",
    indent: 0,
    children: [textNode(text)]
  }
}

function paragraphNode(children: ReadonlyArray<Record<string, unknown>>): Record<string, unknown> {
  return {
    type: "paragraph",
    version: 1,
    direction: "ltr",
    format: "",
    indent: 0,
    children
  }
}

function linkNode(url: string, label: string): Record<string, unknown> {
  return {
    type: "link",
    version: 1,
    url,
    rel: "noopener noreferrer",
    target: "_blank",
    title: label,
    direction: "ltr",
    format: "",
    indent: 0,
    children: [textNode(label)]
  }
}

function listNode(listType: "bullet" | "number", items: ReadonlyArray<string>): Record<string, unknown> {
  return {
    type: "list",
    version: 1,
    listType,
    start: 1,
    tag: listType === "number" ? "ol" : "ul",
    direction: "ltr",
    format: "",
    indent: 0,
    children: items.map((item, idx) => ({
      type: "listitem",
      version: 1,
      value: idx + 1,
      direction: "ltr",
      format: "",
      indent: 0,
      children: [
        textNode(`Step ${idx + 1}: `, 1),
        textNode(item, 0),
        textNode(` (ref_${idx + 1})`, 16)
      ]
    }))
  }
}

function quoteNode(text: string): Record<string, unknown> {
  return {
    type: "extended-quote",
    version: 1,
    direction: "ltr",
    format: "",
    indent: 0,
    children: [textNode(text, 2)]
  }
}

function codeBlockNode(language: string, code: string, caption: string): Record<string, unknown> {
  return {
    type: "codeblock",
    version: 1,
    code,
    language,
    caption
  }
}

function calloutNode(text: string, emoji: string, backgroundColor: string): Record<string, unknown> {
  return {
    type: "callout",
    version: 1,
    calloutText: text,
    calloutEmoji: emoji,
    backgroundColor
  }
}

function imageNode(idx: number): Record<string, unknown> {
  return {
    type: "image",
    version: 1,
    src: `${SITE_URL}/content/images/2026/04/diagram-${idx}.webp`,
    width: 1600,
    height: 900,
    title: `Architecture diagram ${idx}`,
    alt: `Latency breakdown diagram ${idx}`,
    caption: `Figure ${idx}: End-to-end rendering latency profile with SIMD scanning.`,
    cardWidth: idx % 2 === 0 ? "wide" : "regular",
    href: ""
  }
}

function bookmarkNode(idx: number): Record<string, unknown> {
  return {
    type: "bookmark",
    version: 1,
    url: `${SITE_URL}/articles/architecture-part-${idx}/`,
    icon: `${SITE_URL}/favicon.ico`,
    metadata: {
      url: `${SITE_URL}/articles/architecture-part-${idx}/`,
      title: `Publishing Engine Deep Dive — Part ${idx}`,
      description: `Detailed engineering breakdown of AST serialization, SIMD HTML extraction, and zero-copy rendering in iteration ${idx}.`,
      author: "Spooky Engineering",
      publisher: "Spooky Bench",
      thumbnail: `${SITE_URL}/content/images/2026/04/og-${idx}.png`,
      icon: `${SITE_URL}/favicon.ico`
    },
    caption: `Related technical report #${idx}`
  }
}

function toggleNode(idx: number): Record<string, unknown> {
  return {
    type: "toggle",
    version: 1,
    heading: `Implementation notes for section ${idx}`,
    content: `<p>Each rendering pass validates UTF-8 boundaries, strips unsafe attributes, and emits canonical HTML markup for section <strong>${idx}</strong>.</p>`
  }
}

function buildLexicalSection(idx: number, includeRichCards: boolean): Array<Record<string, unknown>> {
  const blocks: Array<Record<string, unknown>> = [
    headingNode("h2", `Section ${idx}: Deterministic Rendering Pipeline`),
    paragraphNode([
      textNode(`Modern digital publications rely on structured document formats like `),
      textNode("Lexical JSON", 1),
      textNode(` to preserve rich interactive cards, semantic typography, and `),
      textNode("lossless round-trip editing", 2),
      textNode(`. In section ${idx}, we analyze how single-pass parsing eliminates redundant DOM allocations across `),
      linkNode(`${SITE_URL}/docs/section-${idx}`, `benchmark specification #${idx}`),
      textNode(` while keeping output strictly compatible with Ghost 6.x themes and `),
      textNode("render_lexical_full()", 16),
      textNode(`.`)
    ]),
    listNode(idx % 2 === 0 ? "bullet" : "number", [
      `Scan UTF-8 input spans using SIMD byte classifiers for angle brackets and entities.`,
      `Serialize Koenig card HTML directly into a pre-sized output buffer without intermediate DOM trees.`,
      `Extract plaintext, word count, reading time, and media URLs during the same lifecycle pass.`
    ]),
    quoteNode(
      `Section ${idx} takeaway: avoiding virtual DOM construction during server-side rendering cuts tail latency by an order of magnitude under burst traffic.`
    ),
    codeBlockNode(
      "rust",
      `pub fn render_section_${idx}(input: &str, site_url: &str) -> String {\n    let html = phantom_lexical::render_lexical_full(input, site_url);\n    assert!(html.starts_with("[]\\n"));\n    html\n}`,
      `Listing ${idx}: Native Rust invocation`
    )
  ]

  if (includeRichCards) {
    blocks.push(
      calloutNode(
        `Performance Note #${idx}: Always warm JIT caches and verify output parity before measuring p50/p95/p99 latencies.`,
        "⚡",
        idx % 2 === 0 ? "purple" : "blue"
      ),
      imageNode(idx),
      bookmarkNode(idx),
      toggleNode(idx),
      { type: "horizontalrule", version: 1 }
    )
  }

  return blocks
}

function buildLexicalSmallFixture(): string {
  const children: Array<Record<string, unknown>> = [
    headingNode("h1", "Quick Release Announcement"),
    paragraphNode([
      textNode("Today we are shipping "),
      textNode("Phantom v0.1", 1),
      textNode(" with deterministic "),
      textNode("Rust & WebAssembly", 2),
      textNode(" rendering kernels. Read the "),
      linkNode(`${SITE_URL}/docs/changelog`, "full changelog"),
      textNode(" or inspect "),
      textNode("render_lexical_full()", 16),
      textNode(".")
    ]),
    listNode("bullet", [
      "Zero-copy SIMD byte scanning for HTML and CSV.",
      "100% Ghost 6.x Koenig card compatibility."
    ]),
    quoteNode("Fast server-side rendering keeps p99 latencies flat even on cold edge workers.")
  ]
  return JSON.stringify({
    root: {
      children,
      direction: "ltr",
      format: "",
      indent: 0,
      type: "root",
      version: 1
    }
  })
}

function buildLexicalFixture(sections: number, includeRichCards: boolean): string {
  const children: Array<Record<string, unknown>> = [
    headingNode("h1", `Phantom Hot Compute Benchmark Document (${sections} Sections)`),
    paragraphNode([
      textNode("This deterministic fixture models a real-world Ghost 6.x publication article with "),
      textNode("inline formatting", 1),
      textNode(", "),
      textNode("semantic links", 2),
      textNode(", "),
      textNode("inline code", 16),
      textNode(", lists, blockquotes, code blocks, and Koenig cards.")
    ])
  ]
  for (let i = 1; i <= sections; i++) {
    children.push(...buildLexicalSection(i, includeRichCards))
  }
  return JSON.stringify({
    root: {
      children,
      direction: "ltr",
      format: "",
      indent: 0,
      type: "root",
      version: 1
    }
  })
}

// ============================================================================
// Deterministic Rich HTML Fixture Builder (for HTML->Plaintext & Downsize)
// ============================================================================

function buildHtmlFixture(sections: number): string {
  const parts: Array<string> = [
    `<article class="gh-content">`,
    `<h1 id="benchmark-article">Engineering High-Throughput Publishing Engines</h1>`,
    `<p>Digital publications serve millions of readers who expect instant page loads, clean RSS feeds, and accurate search excerpts &mdash; even when articles include rich embeds, code snippets, &amp; nested typography.</p>`,
    `<p>By separating structured document compilation from template rendering, modern engines deliver predictable single-digit millisecond responses across both edge runtimes and self-hosted servers.</p>`
  ]
  for (let i = 1; i <= sections; i++) {
    parts.push(
      `<h2 id="chapter-${i}">Chapter ${i}: Streaming HTML Normalization &amp; Entity Decoding</h2>`,
      `<p>In chapter <strong>${i}</strong>, we examine how <em>single-pass scanners</em> decode named entities like &ldquo;smart quotes&rdquo;, &copy; notices, &hellip; ellipses, and numeric references &#39;safely&#39; without backtracking regular expressions. Visit <a href="${SITE_URL}/chapter-${i}">Chapter ${i} Documentation</a> for full traces.</p>`,
      `<blockquote><p>&ldquo;Fast HTML-to-plaintext extraction is foundational for search indexing, email previews, and meta descriptions.&rdquo; &mdash; Section ${i}</p></blockquote>`,
      `<ul><li>Item ${i}.1: Preserve paragraph breaks across <code>&lt;p&gt;</code> and <code>&lt;h2&gt;</code> tags.</li><li>Item ${i}.2: Collapse redundant tabs\t\tand   spaces cleanly.<br>Respect explicit line breaks.</li><li>Item ${i}.3: Drop <code>&lt;script&gt;</code> and <code>&lt;style&gt;</code> blocks completely.</li></ul>`,
      `<figure class="kg-card kg-image-card"><img src="${SITE_URL}/content/images/fig-${i}.webp" alt="Figure ${i}"><figcaption>Figure ${i}: Throughput comparison across document sizes &amp; nesting depths.</figcaption></figure>`,
      `<pre><code class="language-ts">export const chapter${i} = (html: string) =&gt; html.length &gt; 0 &amp;&amp; html.includes("&amp;");</code></pre>`
    )
  }
  parts.push(
    `<!-- internal editor metadata comment that must be stripped -->`,
    `<style>.hidden-preview { display: none; }</style>`,
    `<script>window.__bench_ignored = "must not appear in plaintext";</script>`,
    `</article>`
  )
  return parts.join("\n")
}

// ============================================================================
// Deterministic Technical Markdown Fixture Builder
// ============================================================================

function buildMarkdownFixture(sections: number): string {
  const parts: Array<string> = [
    `# Distributed Content Engine Architecture`,
    `This technical specification evaluates **CommonMark** and *GitHub Flavored Markdown* rendering performance across realistic long-form articles containing tables, fenced code blocks, links, blockquotes, and nested lists.`
  ]
  for (let i = 1; i <= sections; i++) {
    parts.push(
      `## ${i}. Pipeline Stage & Throughput Analysis`,
      `Stage **${i}** processes incoming author drafts with *inline emphasis*, ~~deprecated syntax~~, \`inline_symbol_${i}\`, and reference links to [the architecture guide](${SITE_URL}/guides/stage-${i} "Stage ${i}"). Autolinked endpoints like https://bench.spooky.sh/api/v${i} are also normalized consistently.`,
      `> Key invariant for stage ${i}: deterministic output across native Rust, WebAssembly, and JavaScript runtimes ensures cache keys remain portable.`,
      `- Primary kernel: **SIMD scanner** for stage ${i}\n  - Handles UTF-8 multi-byte sequences cleanly\n  - Avoids quadratic regex backtracking\n- Secondary stage: *AST serialization* with \`zero-copy\` slices\n- Verification: automated parity checks against reference HTML`,
      `1. Parse block structure for section ${i}\n2. Resolve link definitions and inline spans\n3. Emit canonical HTML5 output`,
      `| Metric | Stage ${i} Baseline | Target | Notes |\n| :--- | :---: | ---: | :--- |\n| Parse Latency | \`${(0.4 + (i % 5) * 0.1).toFixed(1)} ms\` | \`< 0.1 ms\` | Single-pass |\n| Allocations | Medium | **Minimal** | Arena / pre-sized buffer |\n| Compatibility | Ghost 6.x | **100%** | GFM tables + footnotes |`,
      `\`\`\`typescript\nexport function processStage${i}(source: string): number {\n  const lines = source.split("\\n");\n  return lines.filter((line) => line.trim().length > 0).length;\n}\n\`\`\``,
      `---`
    )
  }
  return parts.join("\n\n")
}

// ============================================================================
// Deterministic Mobiledoc v0.3.1 Fixture Builder (Ghost 4.x / 5.x Legacy)
// ============================================================================

function buildMobiledocFixture(sections: number): string {
  const markups: Array<Array<unknown>> = [
    ["strong"],
    ["em"],
    ["code"],
    ["a", ["href", `${SITE_URL}/migration-guide/`]]
  ]
  const cards: Array<[string, Record<string, unknown>]> = []
  const sectionsArr: Array<unknown> = [
    [1, "h1", [[0, [], 0, "Legacy Mobiledoc 0.3.1 Publication Migration"]]],
    [
      1,
      "p",
      [
        [0, [], 0, "Ghost 4.x and early 5.x installations stored posts in "],
        [0, [0], 1, "Mobiledoc JSON"],
        [0, [], 0, " with inline markups and Koenig cards. See the "],
        [0, [3], 1, "migration guide"],
        [0, [], 0, " for details."]
      ]
    ]
  ]

  for (let i = 1; i <= sections; i++) {
    sectionsArr.push(
      [1, "h2", [[0, [], 0, `Legacy Section ${i}: Card & Marker Rendering`]]],
      [
        1,
        "p",
        [
          [0, [], 0, `Paragraph ${i} combines `],
          [0, [0], 1, "bold emphasis"],
          [0, [], 0, ", "],
          [0, [1], 1, "italic commentary"],
          [0, [], 0, ", and "],
          [0, [2], 1, `mobiledoc_card_${i}()`],
          [0, [], 0, " inside a single section."]
        ]
      ],
      [
        3,
        i % 2 === 0 ? "ul" : "ol",
        [
          [[0, [], 0, `First legacy bullet in section ${i} with `], [0, [0], 1, "strong text"]],
          [[0, [], 0, `Second legacy bullet in section ${i} referencing `], [0, [3], 1, "external docs"]],
          [[0, [], 0, `Third legacy bullet in section ${i} using `], [0, [2], 1, "inline_code"]]
        ]
      ],
      [
        1,
        "blockquote",
        [[0, [], 0, `Quoted excerpt ${i} preserved verbatim from a legacy Ghost 4.x archive.`]]
      ]
    )

    const imgIdx = cards.length
    cards.push([
      "image",
      {
        src: `${SITE_URL}/content/images/legacy-${i}.jpg`,
        alt: `Legacy archive figure ${i}`,
        caption: `Archive photo <strong>#${i}</strong>`
      }
    ])
    sectionsArr.push([10, imgIdx])

    const codeIdx = cards.length
    cards.push([
      "code",
      {
        language: "javascript",
        code: `const section${i} = (doc) => doc.sections.length + ${i};`
      }
    ])
    sectionsArr.push([10, codeIdx])

    const mdIdx = cards.length
    cards.push([
      "markdown",
      {
        markdown: `### Embedded Markdown Card ${i}\n\nSupports **bold**, *italic*, and \`code\` inside Mobiledoc.`
      }
    ])
    sectionsArr.push([10, mdIdx])

    if (i % 3 === 0) {
      const hrIdx = cards.length
      cards.push(["hr", {}])
      sectionsArr.push([10, hrIdx])
    }
  }

  return JSON.stringify({
    version: "0.3.1",
    atoms: [],
    cards,
    markups,
    sections: sectionsArr
  })
}

// ============================================================================
// Deterministic Member CSV Fixture Builder (10k & 50k rows with quotes & UTF-8)
// ============================================================================

const FIRST_NAMES = [
  "Alice",
  "Søren",
  "José",
  "Chloé",
  "田中",
  "Priya",
  "Lukas",
  "Amélie",
  "Mateo",
  "Nadia",
  "Björn",
  "Yuki"
] as const

const LAST_NAMES = [
  "Anderson",
  "Østergaard",
  "García",
  "Dubois",
  "太郎",
  "Patel",
  "Müller",
  "Laurent",
  "Silva",
  "Al-Mansoor",
  "Lindqvist",
  "Takahashi"
] as const

const LABEL_SETS = [
  "newsletter",
  `"vip, early-adopter"`,
  `"engineering, rust, wasm"`,
  "free-tier",
  `"annual, founder-circle"`,
  ""
] as const

const NOTES = [
  "Imported from Substack archive",
  `"Subscribed via ""Launch Day"" banner, requested weekly digest"`,
  `"Enterprise reader, team seat #4 — café & résumé UTF-8 note"`,
  "Organic signup from homepage",
  `"VIP supporter, spoke at conference (2026), prefers ""plain"" emails"`,
  ""
] as const

function buildMembersCsv(rowCount: number): string {
  const lines: Array<string> = [
    "email,name,note,subscribed_to_emails,complimentary_plan,stripe_customer_id,created_at,labels"
  ]
  for (let i = 0; i < rowCount; i++) {
    const fn = FIRST_NAMES[i % FIRST_NAMES.length]!
    const ln = LAST_NAMES[(i * 7 + 3) % LAST_NAMES.length]!
    const note = NOTES[(i * 5 + 1) % NOTES.length]!
    const labels = LABEL_SETS[(i * 3 + 2) % LABEL_SETS.length]!
    const subscribed = i % 9 === 0 ? "false" : "true"
    const comp = i % 25 === 0 ? "true" : "false"
    const stripe = i % 4 === 0 ? `cus_bench_${String(i).padStart(7, "0")}` : ""
    const day = String((i % 28) + 1).padStart(2, "0")
    const hour = String(i % 24).padStart(2, "0")
    const createdAt = `2026-03-${day}T${hour}:15:00.000Z`
    lines.push(`member.${i}@bench-readers.example,${fn} ${ln},${note},${subscribed},${comp},${stripe},${createdAt},${labels}`)
  }
  return lines.join("\n") + "\n"
}

// ============================================================================
// Deterministic NQL Filters & Hydrated Posts Fixture Builder
// ============================================================================

export interface BenchNqlFixture {
  readonly filters: ReadonlyArray<string>
  readonly posts: ReadonlyArray<Record<string, unknown>>
}

const TAG_POOL = [
  { id: "t-news", name: "News", slug: "news", url: `${SITE_URL}/tag/news/`, visibility: "public" },
  { id: "t-tech", name: "Tech", slug: "tech", url: `${SITE_URL}/tag/tech/`, visibility: "public" },
  { id: "t-rust", name: "Rust", slug: "rust", url: `${SITE_URL}/tag/rust/`, visibility: "public" },
  { id: "t-eng", name: "Engineering", slug: "engineering", url: `${SITE_URL}/tag/engineering/`, visibility: "public" },
  { id: "t-internal", name: "Internal", slug: "internal", url: `${SITE_URL}/tag/internal/`, visibility: "internal" },
  { id: "t-draft", name: "Draft", slug: "draft", url: `${SITE_URL}/tag/draft/`, visibility: "internal" },
  { id: "t-archived", name: "Archived", slug: "archived", url: `${SITE_URL}/tag/archived/`, visibility: "public" }
] as const

const AUTHOR_POOL = [
  { id: "a-alice", name: "Alice Rivera", slug: "alice", url: `${SITE_URL}/author/alice/`, bio: "Systems engineer", profile_image: null },
  { id: "a-bob", name: "Bob Chen", slug: "bob", url: `${SITE_URL}/author/bob/`, bio: "WebAssembly architect", profile_image: null },
  { id: "a-claire", name: "Claire Okafor", slug: "claire", url: `${SITE_URL}/author/claire/`, bio: "Editor in chief", profile_image: null }
] as const

function buildNqlFixture(postCount: number): BenchNqlFixture {
  const filters = [
    "tag:[news,tech]+featured:true+status:published+tag:-internal",
    "status:published+(featured:true,tag:engineering)+visibility:public+tag:-draft",
    "primary_tag:rust+status:published+published_at:>='2026-01-01T00:00:00.000Z'",
    "author:[alice,bob]+status:published+visibility:[public,members]+tag:-archived"
  ]

  const posts: Array<Record<string, unknown>> = []
  for (let i = 0; i < postCount; i++) {
    const primaryTag = TAG_POOL[i % 4]!
    const secondaryTag = TAG_POOL[(i * 3 + 1) % TAG_POOL.length]!
    const tags = primaryTag.slug === secondaryTag.slug ? [primaryTag] : [primaryTag, secondaryTag]
    const primaryAuthor = AUTHOR_POOL[i % AUTHOR_POOL.length]!
    const status = i % 10 === 0 ? "draft" : "published"
    const featured = i % 3 === 0
    const visibility = i % 7 === 0 ? "paid" : i % 5 === 0 ? "members" : "public"
    const year = i % 4 === 0 ? 2025 : 2026
    const month = String((i % 12) + 1).padStart(2, "0")
    const day = String((i % 28) + 1).padStart(2, "0")
    const publishedAt = `${year}-${month}-${day}T12:00:00.000Z`

    posts.push({
      id: `post-${String(i).padStart(4, "0")}`,
      uuid: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      title: `Article #${i}: High-Performance Publishing Patterns`,
      slug: `article-${i}-high-performance-publishing`,
      html: `<p>Article #${i} explores deterministic rendering pipelines, zero-copy parsing, and predictable p99 latencies in modern publishing systems.</p>`,
      excerpt: `Article #${i} explores deterministic rendering pipelines, zero-copy parsing, and predictable p99 latencies.`,
      custom_excerpt: null,
      feature_image: `${SITE_URL}/content/images/post-${i % 10}.webp`,
      feature_image_alt: `Cover image for article ${i}`,
      featured,
      visibility,
      status,
      type: "post",
      url: `${SITE_URL}/article-${i}-high-performance-publishing/`,
      reading_time: (i % 8) + 2,
      created_at: publishedAt,
      updated_at: publishedAt,
      published_at: publishedAt,
      tags,
      primary_tag: primaryTag,
      authors: [primaryAuthor],
      primary_author: primaryAuthor
    })
  }

  return { filters, posts }
}

// ============================================================================
// Deterministic Handlebars Theme Fixture Builder
// ============================================================================

function buildThemeFixture(nqlFixture: BenchNqlFixture): Record<string, unknown> {
  const themeFiles: Record<string, string> = {
    "package.json": JSON.stringify(
      {
        name: "phantom-bench-theme",
        version: "1.0.0",
        engines: { ghost: ">=5.0.0" },
        config: {
          posts_per_page: 15,
          custom: {
            navigation_layout: { type: "select", options: ["Logo on the left", "Logo in the middle"], default: "Logo on the left" },
            show_publication_cover: { type: "boolean", default: true }
          }
        }
      },
      null,
      2
    ),
    "default.hbs": `<!DOCTYPE html>
<html lang="{{@site.locale}}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>{{meta_title}}</title>
  <link rel="stylesheet" href="{{asset "css/screen.css"}}">
  {{ghost_head}}
</head>
<body class="{{body_class}}">
  <header class="site-header">
    <div class="container">
      <a class="site-title" href="{{@site.url}}">{{@site.title}}</a>
      <nav class="site-nav">{{navigation}}</nav>
    </div>
  </header>
  <main class="site-main">
    {{{body}}}
  </main>
  <footer class="site-footer">
    <p>&copy; {{date format="YYYY"}} {{@site.title}} &mdash; {{@site.description}}</p>
  </footer>
  {{ghost_foot}}
</body>
</html>`,
    "partials/post-card.hbs": `<article class="{{post_class}}">
  {{#if feature_image}}
  <a class="post-card-image-link" href="{{url}}">
    <img class="post-card-image" src="{{img_url feature_image size="m"}}" alt="{{#if feature_image_alt}}{{feature_image_alt}}{{else}}{{title}}{{/if}}" loading="lazy">
  </a>
  {{/if}}
  <div class="post-card-content">
    {{#primary_tag}}
    <a class="post-card-tag" href="{{url}}">{{name}}</a>
    {{/primary_tag}}
    <h2 class="post-card-title"><a href="{{url}}">{{title}}</a></h2>
    <p class="post-card-excerpt">{{excerpt words="24"}}</p>
    <footer class="post-card-meta">
      {{#primary_author}}<span class="post-card-author">{{name}}</span>{{/primary_author}}
      <time datetime="{{date format="YYYY-MM-DD"}}">{{date format="DD MMM YYYY"}}</time>
      <span class="reading-time">{{reading_time}}</span>
    </footer>
  </div>
</article>`,
    "index.hbs": `{{!< default}}
<section class="hero">
  <h1>{{@site.title}}</h1>
  <p>{{@site.description}}</p>
</section>
<section class="post-feed">
  {{#foreach posts}}
    {{> "post-card"}}
  {{/foreach}}
</section>
{{pagination}}`,
    "post.hbs": `{{!< default}}
{{#post}}
<article class="{{post_class}} single-post">
  <header class="article-header">
    {{#primary_tag}}
    <a class="article-tag" href="{{url}}">{{name}}</a>
    {{/primary_tag}}
    <h1 class="article-title">{{title}}</h1>
    <div class="article-byline">
      {{#primary_author}}
      <a class="author-link" href="{{url}}">{{name}}</a>
      {{/primary_author}}
      <time datetime="{{date format="YYYY-MM-DD"}}">{{date format="DD MMM YYYY"}}</time>
      <span class="reading-time">{{reading_time}}</span>
    </div>
    {{#if feature_image}}
    <figure class="article-image">
      <img src="{{img_url feature_image size="l"}}" alt="{{title}}">
    </figure>
    {{/if}}
  </header>
  <section class="article-content">
    {{content}}
  </section>
  {{#if tags}}
  <footer class="article-tags">
    {{tags prefix="Tagged in: " separator=", "}}
  </footer>
  {{/if}}
</article>
{{/post}}`
  }

  const indexPosts = nqlFixture.posts.slice(0, 15)
  const singlePostHtml = buildHtmlFixture(6)
  const singlePost = {
    ...indexPosts[0]!,
    title: "Inside Phantom: Rust & WebAssembly Compute Kernels for Modern Publishing",
    slug: "inside-phantom-rust-wasm-kernels",
    html: singlePostHtml,
    reading_time: 6
  }

  const site = {
    title: "Spooky Engineering",
    description: "Benchmarks, systems engineering, and Ghost-compatible publishing architecture.",
    url: SITE_URL,
    logo: `${SITE_URL}/content/images/logo.png`,
    icon: `${SITE_URL}/favicon.ico`,
    cover_image: `${SITE_URL}/content/images/cover.webp`,
    accent_color: "#7C3AED",
    locale: "en",
    timezone: "UTC",
    navigation: [
      { label: "Home", url: "/" },
      { label: "Engineering", url: "/tag/engineering/" },
      { label: "Benchmarks", url: "/benchmarks/" },
      { label: "About", url: "/about/" }
    ],
    secondary_navigation: [
      { label: "Privacy", url: "/privacy/" },
      { label: "RSS", url: "/rss/" }
    ],
    twitter: "@spookysh",
    facebook: null,
    members_enabled: true,
    members_invite_only: false,
    paid_members_enabled: true,
    comments_enabled: true,
    recommendations_enabled: false
  }

  const pagination = {
    page: 1,
    prev: null,
    next: 2,
    pages: 14,
    total: nqlFixture.posts.length,
    limit: 15
  }

  return {
    themeFiles,
    site,
    indexPosts,
    singlePost,
    pagination
  }
}

// ============================================================================
// Write Deterministic Fixtures & Manifest
// ============================================================================

export interface FixtureManifest {
  readonly siteUrl: string
  readonly files: Record<string, { readonly bytes: number; readonly sha256: string }>
}

function writeAndHash(dir: string, filename: string, content: string): { readonly bytes: number; readonly sha256: string } {
  const fullPath = join(dir, filename)
  const buf = Buffer.from(content, "utf8")
  writeFileSync(fullPath, buf)
  return {
    bytes: buf.byteLength,
    sha256: createHash("sha256").update(buf).digest("hex").slice(0, 16)
  }
}

export function generateFixtures(outDir: string = DEFAULT_FIXTURES_DIR): FixtureManifest {
  mkdirSync(outDir, { recursive: true })

  const lexicalSmall = buildLexicalSmallFixture()
  const lexicalMedium = buildLexicalFixture(3, true)
  const lexicalLarge = buildLexicalFixture(16, true)

  const htmlMedium = buildHtmlFixture(12)
  const htmlLarge = buildHtmlFixture(60)

  const markdownMedium = buildMarkdownFixture(10)
  const markdownLarge = buildMarkdownFixture(50)

  const mobiledocMedium = buildMobiledocFixture(12)

  const csv10k = buildMembersCsv(10_000)
  const csv50k = buildMembersCsv(50_000)

  const nqlData = buildNqlFixture(200)
  const themeData = buildThemeFixture(nqlData)

  const files: Record<string, { readonly bytes: number; readonly sha256: string }> = {
    "lexical-small.json": writeAndHash(outDir, "lexical-small.json", lexicalSmall),
    "lexical-medium.json": writeAndHash(outDir, "lexical-medium.json", lexicalMedium),
    "lexical-large.json": writeAndHash(outDir, "lexical-large.json", lexicalLarge),
    "doc-medium.html": writeAndHash(outDir, "doc-medium.html", htmlMedium),
    "doc-large.html": writeAndHash(outDir, "doc-large.html", htmlLarge),
    "doc-medium.md": writeAndHash(outDir, "doc-medium.md", markdownMedium),
    "doc-large.md": writeAndHash(outDir, "doc-large.md", markdownLarge),
    "mobiledoc-medium.json": writeAndHash(outDir, "mobiledoc-medium.json", mobiledocMedium),
    "members-10k.csv": writeAndHash(outDir, "members-10k.csv", csv10k),
    "members-50k.csv": writeAndHash(outDir, "members-50k.csv", csv50k),
    "nql-data.json": writeAndHash(outDir, "nql-data.json", JSON.stringify(nqlData)),
    "theme-data.json": writeAndHash(outDir, "theme-data.json", JSON.stringify(themeData))
  }

  const manifest: FixtureManifest = { siteUrl: SITE_URL, files }
  writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2))
  return manifest
}

// Allow direct CLI execution via `bun benchmarks/fixtures/generate.ts` or `node benchmarks/fixtures/generate.ts`
const invokedPath = process.argv[1] ? resolve(process.argv[1]) : ""
if (invokedPath === fileURLToPath(import.meta.url)) {
  const outDir = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_FIXTURES_DIR
  const manifest = generateFixtures(outDir)
  console.log(`Generated ${Object.keys(manifest.files).length} deterministic fixtures in ${outDir}:`)
  for (const [name, info] of Object.entries(manifest.files)) {
    console.log(`  ${name.padEnd(24)} ${String(info.bytes).padStart(10)} bytes  sha256=${info.sha256}`)
  }
}

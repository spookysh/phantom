import { describe, expect, it } from "bun:test"
import {
  estimateReadingTime,
  htmlToPlaintext,
  markdownToLexical,
  renderLexicalSync
} from "../src/lexical/index.ts"
import { getStarterTheme, renderThemeTemplate } from "../src/theme/index.ts"
import { htmlToCleanMarkdown, renderDocumentMarkdown } from "../src/utils/markdown.ts"

describe("Exhaustive Rendering Conformance Suite (Markdown, Lexical, HTML, Theme SSR)", () => {
  describe("Markdown -> Lexical -> HTML", () => {
    it("handles CommonMark §6.1 multi-backtick code spans cleanly", () => {
      const md = "Shortcuts (`##`, ```` ``` ````, `>`), double `` `tick` ``, and unclosed `lone."
      const html = renderLexicalSync(markdownToLexical(md)).html
      expect(html).toContain("<code>##</code>")
      expect(html).toContain("<code>```</code>")
      expect(html).toContain("<code>&gt;</code>")
      expect(html).toContain("<code>`tick`</code>")
      expect(html).not.toContain("``````")
    })

    it("handles all inline formats, nested bold links, inline images, autolinks, and XSS URLs", () => {
      const md = [
        "**Bold**, __strong__, *italic*, _em_, ~~strike~~, `code`, foo_bar_baz.",
        "Nested: **[Ghost API](https://ghost.org/docs/)** and <https://spooky.sh>.",
        "Image: ![Edge](https://spooky.sh/edge.png) and XSS: [bad](javascript:alert(1))."
      ].join("\n\n")

      const html = renderLexicalSync(markdownToLexical(md)).html
      expect(html).toContain("<strong>Bold</strong>")
      expect(html).toContain("<strong>strong</strong>")
      expect(html).toContain("<em>italic</em>")
      expect(html).toContain("<em>em</em>")
      expect(html).toContain("<s>strike</s>")
      expect(html).toContain("<code>code</code>")
      expect(html).toContain("foo_bar_baz")
      expect(html).toContain('<a href="https://ghost.org/docs/"><strong>Ghost API</strong></a>')
      expect(html).toContain('<a href="https://spooky.sh">https://spooky.sh</a>')
      expect(html).toContain('src="https://spooky.sh/edge.png"')
      expect(html).not.toContain("javascript:alert")
      expect(html).toContain('href="#"')
    })

    it("handles headings H1-H6, lists, task lists, blockquotes, HRs, GFM tables, and fenced code blocks", () => {
      const md = [
        "# H1",
        "## H2 with **bold**",
        "### H3",
        "",
        "- Bullet A",
        "- Bullet B with `code`",
        "",
        "1. Step One",
        "2. Step Two",
        "",
        "- [x] Done task",
        "- [ ] Pending task",
        "",
        "> Quote line one",
        "> Quote line two with *italic*",
        "",
        "---",
        "",
        "| Engine | Cold Start |",
        "| --- | ---: |",
        "| **Phantom** | `44ms` |",
        "",
        "```ts",
        "const a = 1 < 2",
        "",
        "export const ok = true",
        "```"
      ].join("\n")

      const html = renderLexicalSync(markdownToLexical(md)).html
      expect(html).toContain("<h1")
      expect(html).toContain("<strong>bold</strong></h2>")
      expect(html).toContain("<h3")
      expect(html).toContain("<ul><li>Bullet A</li><li>Bullet B with <code>code</code></li></ul>")
      expect(html).toContain("<ol><li>Step One</li><li>Step Two</li></ol>")
      expect(html).toContain("Done task")
      expect(html).toContain("<blockquote>Quote line one Quote line two with <em>italic</em></blockquote>")
      expect(html).toContain("<hr>")
      expect(html).toContain("<table><thead><tr><th>Engine</th><th>Cold Start</th></tr></thead><tbody><tr><td><strong>Phantom</strong></td><td><code>44ms</code></td></tr></tbody></table>")
      expect(html).toContain("const a = 1 &lt; 2\n\nexport const ok = true")
    })

    it("preserves CJK / Japanese / emoji cleanly", () => {
      const md = "## 日本語ガイド 👻\n\n**Spooky**は`エッジ`で動きます。"
      const html = renderLexicalSync(markdownToLexical(md)).html
      expect(html).toContain("日本語ガイド 👻")
      expect(html).toContain("<strong>Spooky</strong>は<code>エッジ</code>で動きます。")
    })
  })

  describe("Ghost 6.x Lexical Cards & Security", () => {
    it("renders all major Koenig card types cleanly without throwing", () => {
      const lexical = JSON.stringify({
        root: {
          type: "root",
          version: 1,
          children: [
            { type: "image", src: "https://blog.spooky.sh/a.jpg", alt: "Hero", caption: "Caption", cardWidth: "wide" },
            { type: "callout", calloutText: "Important", calloutEmoji: "⚡", backgroundColor: "blue" },
            { type: "button", buttonText: "Sign Up", buttonUrl: "https://spooky.sh", alignment: "center" },
            { type: "toggle", heading: "FAQ", content: "<p>Answer</p>" },
            { type: "bookmark", url: "https://spooky.sh", metadata: { title: "Spooky", description: "Fast Ghost" } },
            { type: "paywall" },
            { type: "markdown", markdown: "Card **markdown** text" },
            { type: "html", html: "<div class=\"embed\">Custom</div>" }
          ]
        }
      })
      const { html, errors } = renderLexicalSync(lexical)
      expect(errors).toEqual([])
      expect(html).toContain("kg-image-card")
      expect(html).toContain("kg-callout-card")
      expect(html).toContain("kg-button-card")
      expect(html).toContain("kg-toggle-card")
      expect(html).toContain("kg-bookmark-card")
      expect(html).toContain("<!--members-only-->")
      expect(html).toContain("<strong>markdown</strong>")
      expect(html).toContain('<div class="embed">Custom</div>')
    })
  })

  describe("HTML -> Plaintext, Reading Time, & Markdown for Agents", () => {
    it("strips scripts/styles, decodes entities, and round-trips clean Markdown", () => {
      const html =
        "<style>body{color:red}</style><script>evil()</script><h2>Overview</h2><p>Fast &amp; <strong>clean</strong> publishing.</p><ul><li>One</li><li>Two</li></ul>"
      const pt = htmlToPlaintext(html)
      expect(pt).toContain("Overview")
      expect(pt).toContain("Fast & clean publishing.")
      expect(pt).not.toContain("evil()")
      expect(pt).not.toContain("color:red")
      expect(estimateReadingTime(pt)).toBeGreaterThanOrEqual(1)

      const md = htmlToCleanMarkdown(html)
      expect(md).toContain("## Overview")
      expect(md).toContain("**clean**")
      expect(md).toContain("- One")

      const doc = renderDocumentMarkdown({
        title: "Test Post",
        url: "https://blog.spooky.sh/test/",
        siteTitle: "Spooky Blog",
        publishedAt: "2026-12-06T00:00:00Z",
        updatedAt: "2026-12-06T00:00:00Z",
        author: "Spooky Editorial",
        tags: ["Product"],
        excerpt: "Short summary",
        html
      })
      expect(doc).toContain('title: "Test Post"')
      expect(doc).toContain("## Overview")
    })
  })

  describe("Handlebars Theme SSR (Zero-eval)", () => {
    it("renders Source theme post template with escaped meta and unescaped HTML content", () => {
      const source = getStarterTheme("Source")
      const html = renderThemeTemplate(source.files, "post", {
        site: {
          title: "Spooky Blog",
          description: "Edge Ghost",
          url: "https://blog.spooky.sh",
          logo: null,
          icon: null,
          cover_image: null,
          accent_color: "#6366f1",
          locale: "en",
          timezone: "Etc/UTC",
          navigation: [{ label: "Home", url: "/" }],
          secondary_navigation: [],
          twitter: null,
          facebook: null
        },
        contexts: ["post"],
        metaTitle: 'Hello <script>alert(1)</script> — Spooky Blog',
        metaDescription: "Summary",
        ghostHeadHtml: '<meta name="generator" content="Spooky Phantom">',
        ghostFootHtml: "",
        post: {
          id: "p1",
          uuid: "u1",
          title: "Hello <script>alert(1)</script>",
          slug: "hello",
          mobiledoc: null,
          lexical: null,
          html: "<p>Rendered <strong>HTML</strong></p>",
          plaintext: "Rendered HTML",
          feature_image: null,
          feature_image_alt: null,
          feature_image_caption: null,
          featured: false,
          type: "post",
          status: "published",
          locale: "en",
          visibility: "public",
          email_recipient_filter: "all",
          custom_excerpt: "Summary",
          excerpt: "Summary",
          codeinjection_head: null,
          codeinjection_foot: null,
          custom_template: null,
          canonical_url: null,
          meta_title: null,
          meta_description: null,
          og_image: null,
          og_title: null,
          og_description: null,
          twitter_image: null,
          twitter_title: null,
          twitter_description: null,
          created_at: "2026-12-06T00:00:00Z",
          updated_at: "2026-12-06T00:00:00Z",
          published_at: "2026-12-06T00:00:00Z",
          url: "https://blog.spooky.sh/hello/",
          reading_time: 1,
          access: true,
          comments: false,
          tags: [{ id: "t1", name: "Product", slug: "product", description: null, feature_image: null, visibility: "public", meta_title: null, meta_description: null, accent_color: null, url: "https://blog.spooky.sh/tag/product/" }],
          primary_tag: { id: "t1", name: "Product", slug: "product", description: null, feature_image: null, visibility: "public", meta_title: null, meta_description: null, accent_color: null, url: "https://blog.spooky.sh/tag/product/" },
          authors: [{ id: "a1", name: "Spooky Editorial", slug: "spooky-editorial", profile_image: null, cover_image: null, bio: null, website: null, location: null, url: "https://blog.spooky.sh/author/spooky-editorial/" }],
          primary_author: { id: "a1", name: "Spooky Editorial", slug: "spooky-editorial", profile_image: null, cover_image: null, bio: null, website: null, location: null, url: "https://blog.spooky.sh/author/spooky-editorial/" }
        }
      })

      expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
      expect(html).not.toContain("<h1>Hello <script>")
      expect(html).toContain("<p>Rendered <strong>HTML</strong></p>")
      expect(html).toContain("Spooky Editorial")
      expect(html).not.toMatch(/\{\{[^}]+\}\}/)
    })
  })
})

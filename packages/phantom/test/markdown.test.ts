import { describe, expect, it } from "bun:test"
import {
  estimateMarkdownTokens,
  htmlToCleanMarkdown,
  prefersMarkdown,
  renderDocumentMarkdown,
  renderIndexMarkdown
} from "../src/utils.ts"

describe("@spookysh/phantom/utils Markdown for Agents", () => {
  describe("prefersMarkdown (RFC 9110 Accept negotiation)", () => {
    it("returns false for null, empty, wildcard, and standard browser headers", () => {
      expect(prefersMarkdown(null)).toBe(false)
      expect(prefersMarkdown(undefined)).toBe(false)
      expect(prefersMarkdown("")).toBe(false)
      expect(prefersMarkdown("*/*")).toBe(false)
      expect(prefersMarkdown("text/*")).toBe(false)
      expect(
        prefersMarkdown("text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,*/*;q=0.8")
      ).toBe(false)
      expect(prefersMarkdown("application/json")).toBe(false)
    })

    it("returns true when text/markdown is explicitly requested with priority >= text/html", () => {
      expect(prefersMarkdown("text/markdown")).toBe(true)
      expect(prefersMarkdown("text/markdown; charset=utf-8")).toBe(true)
      expect(prefersMarkdown("text/markdown, text/html;q=0.9")).toBe(true)
      expect(prefersMarkdown("text/markdown, text/html")).toBe(true)
      expect(prefersMarkdown("text/html;q=0.8, text/markdown;q=0.9")).toBe(true)
      expect(prefersMarkdown("text/x-markdown, */*;q=0.1")).toBe(true)
      expect(prefersMarkdown("TEXT/MARKDOWN; q=0.5, text/html; q=0.5")).toBe(true)
    })

    it("returns false when text/markdown has q=0 or lower priority than text/html", () => {
      expect(prefersMarkdown("text/markdown;q=0")).toBe(false)
      expect(prefersMarkdown("text/markdown;q=0, text/html;q=1")).toBe(false)
      expect(prefersMarkdown("text/html, text/markdown;q=0.9")).toBe(false)
      expect(prefersMarkdown("text/html;q=1.0, text/markdown;q=0.5")).toBe(false)
      expect(prefersMarkdown("application/xhtml+xml, text/markdown;q=0.8")).toBe(false)
    })
  })

  describe("htmlToCleanMarkdown", () => {
    it("converts headings, paragraphs, inline styles, links, images, and hr cleanly", () => {
      const html = `
        <h1>Top Heading</h1>
        <h2>Section <em>Two</em></h2>
        <p>Hello <strong>bold</strong>, <em>italic</em>, <del>old</del>, and <code>const x = 1</code>.</p>
        <p>Visit <a href="https://example.com/docs">the <strong>docs</strong></a> &amp; see &mdash; &#8220;quotes&#8221;.</p>
        <figure><img src="https://example.com/hero.png" alt="Hero Banner"><figcaption>Figure 1</figcaption></figure>
        <hr />
        <h6>Foot Note</h6>
      `
      const md = htmlToCleanMarkdown(html)
      expect(md).toContain("# Top Heading")
      expect(md).toContain("## Section *Two*")
      expect(md).toContain("Hello **bold**, *italic*, ~~old~~, and `const x = 1`.")
      expect(md).toContain("Visit [the **docs**](https://example.com/docs) & see — “quotes”.")
      expect(md).toContain("![Hero Banner](https://example.com/hero.png)")
      expect(md).toContain("*Figure 1*")
      expect(md).toContain("---")
      expect(md).toContain("###### Foot Note")
    })

    it("preserves fenced code blocks with language classes and decodes inner entities", () => {
      const html = `
        <p>Example:</p>
        <pre><code class="language-typescript">const ok = a &lt; b &amp;&amp; c &gt; 0\nconsole.log(&quot;hi&quot;)</code></pre>
      `
      const md = htmlToCleanMarkdown(html)
      expect(md).toContain("```typescript\nconst ok = a < b && c > 0\nconsole.log(\"hi\")\n```")
    })

    it("converts nested lists, ordered lists, blockquotes, and GFM tables", () => {
      const html = `
        <blockquote><p>Quoted wisdom</p><p>Second line</p></blockquote>
        <ul>
          <li>Outer 1
            <ul>
              <li>Inner A</li>
              <li>Inner B</li>
            </ul>
          </li>
          <li>Outer 2</li>
        </ul>
        <ol start="3">
          <li>Third</li>
          <li>Fourth</li>
        </ol>
        <table>
          <thead><tr><th>Feature</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>Markdown</td><td><strong>Native</strong></td></tr>
            <tr><td>Pipe | Cell</td><td>OK</td></tr>
          </tbody>
        </table>
      `
      const md = htmlToCleanMarkdown(html)
      expect(md).toContain("> Quoted wisdom\n>\n> Second line")
      expect(md).toContain("- Outer 1")
      expect(md).toContain("  - Inner A")
      expect(md).toContain("  - Inner B")
      expect(md).toContain("- Outer 2")
      expect(md).toContain("3. Third\n4. Fourth")
      expect(md).toContain("| Feature | Status |")
      expect(md).toContain("| --- | --- |")
      expect(md).toContain("| Markdown | **Native** |")
      expect(md).toContain("| Pipe \\| Cell | OK |")
    })

    it("strips script, style, svg, and HTML comments completely", () => {
      const html = `
        <!-- comment block -->
        <style>.x { color: red; }</style>
        <script>alert("xss")</script>
        <svg viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>
        <p>Clean content only.</p>
      `
      expect(htmlToCleanMarkdown(html)).toBe("Clean content only.")
    })
  })

  describe("renderDocumentMarkdown & renderIndexMarkdown & estimateMarkdownTokens", () => {
    it("renders crisp YAML frontmatter and prefers raw markdown when available", () => {
      const doc = renderDocumentMarkdown({
        title: 'Shipping "Fast": Edge Guide',
        url: "https://example.com/edge-guide/",
        siteTitle: "Example Engineering",
        publishedAt: "2026-04-01T12:00:00Z",
        updatedAt: "2026-04-02T09:00:00Z",
        author: "Jane Doe",
        tags: ["Engineering", "Edge"],
        excerpt: "How to ship fast.",
        markdown: "## Overview\n\nDirect **source** markdown.",
        html: "<p>Ignored HTML</p>"
      })
      expect(doc).toContain('title: "Shipping \\"Fast\\": Edge Guide"')
      expect(doc).toContain('url: "https://example.com/edge-guide/"')
      expect(doc).toContain('site: "Example Engineering"')
      expect(doc).toContain('published: "2026-04-01T12:00:00Z"')
      expect(doc).toContain('author: "Jane Doe"')
      expect(doc).toContain('  - "Engineering"')
      expect(doc).toContain('  - "Edge"')
      expect(doc).toContain('description: "How to ship fast."')
      expect(doc).toContain('# Shipping "Fast": Edge Guide')
      expect(doc).toContain("## Overview\n\nDirect **source** markdown.")
      expect(doc).not.toContain("Ignored HTML")
    })

    it("falls back cleanly to htmlToCleanMarkdown when raw markdown is absent", () => {
      const doc = renderDocumentMarkdown({
        title: "HTML Post",
        url: "https://example.com/html-post/",
        html: "<p>Converted from <strong>HTML</strong>.</p>"
      })
      expect(doc).toContain("# HTML Post")
      expect(doc).toContain("Converted from **HTML**.")
    })

    it("renders index markdown with frontmatter and links", () => {
      const idx = renderIndexMarkdown({
        title: "Example Blog",
        description: "Engineering notes",
        url: "https://example.com/",
        items: [
          {
            title: "First Post",
            url: "https://example.com/first-post/",
            publishedAt: "2026-04-01T00:00:00Z",
            excerpt: "Introductory notes.",
            tags: ["Release"]
          }
        ]
      })
      expect(idx).toContain('title: "Example Blog"')
      expect(idx).toContain("count: 1")
      expect(idx).toContain("# Example Blog")
      expect(idx).toContain("- [First Post](https://example.com/first-post/) (2026-04-01 · Release)")
      expect(idx).toContain("  Introductory notes.")
    })

    it("estimates tokens deterministically", () => {
      expect(estimateMarkdownTokens("")).toBe(1)
      expect(estimateMarkdownTokens("abcd")).toBe(1)
      expect(estimateMarkdownTokens("abcde")).toBe(2)
      expect(estimateMarkdownTokens("a".repeat(400))).toBe(100)
    })
  })
})

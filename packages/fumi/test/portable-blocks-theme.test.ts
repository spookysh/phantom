import { describe, expect, it } from "bun:test"
import {
  compileThemeJsonCss,
  exportWxr,
  getStarterTheme,
  getTemplateHierarchyCandidates,
  isPhpSerialized,
  markdownToGutenbergBlocks,
  parseBlocks,
  parseWxr,
  phpSearchReplaceUrls,
  phpSerialize,
  phpUnserialize,
  renderBlocksMarkup,
  resolveFseTemplate,
  serializeBlocks,
  STARTER_THEMES,
  utf8ByteLength
} from "../src/index.ts"

describe("PHP Serialization-Safe URL Search & Replace", () => {
  it("roundtrips scalars, arrays, associative arrays, and UTF-8 multibyte strings", () => {
    const payload = {
      site: "https://old.example.com",
      title: "日本語テスト 🚀",
      count: 42,
      active: true,
      nested: ["https://old.example.com/a", "https://old.example.com/b"]
    }
    const serialized = phpSerialize(payload)
    expect(isPhpSerialized(serialized)).toBe(true)
    expect(serialized).toContain(`s:${utf8ByteLength("日本語テスト 🚀")}:"日本語テスト 🚀";`)
    expect(phpUnserialize(serialized)).toEqual(payload)
  })

  it("recalculates exact byte lengths in nested serialized PHP arrays & objects without corruption", () => {
    const inner = phpSerialize({ logo: "https://old.site/img.png" })
    const outer = `O:8:"stdClass":2:{s:4:"home";s:21:"https://old.site/home";s:6:"nested";s:${utf8ByteLength(inner)}:"${inner}";}`
    const res = phpSearchReplaceUrls(outer, "https://old.site", "https://new-much-longer-domain.example.org")
    expect(res.replacements).toBe(2)
    expect(isPhpSerialized(res.value)).toBe(true)

    const unserialized = phpUnserialize(res.value) as Record<string, unknown>
    expect(unserialized["home"]).toBe("https://new-much-longer-domain.example.org/home")
    expect(isPhpSerialized(String(unserialized["nested"]))).toBe(true)
    const nestedObj = phpUnserialize(String(unserialized["nested"])) as Record<string, unknown>
    expect(nestedObj["logo"]).toBe("https://new-much-longer-domain.example.org/img.png")
  })
})

describe("WXR 1.2 Parser & Generator", () => {
  it("exports and parses posts, pages, CPTs, terms, postmeta, authors, and comments", () => {
    const xml = exportWxr({
      title: "Fumi Journal",
      link: "https://fumi.example",
      description: "Clean-room CMS",
      language: "en-US",
      baseSiteUrl: "https://fumi.example",
      baseBlogUrl: "https://fumi.example",
      authors: [{ id: 1, login: "alice", email: "alice@fumi.example", displayName: "Alice" }],
      categories: [
        { termId: 1, taxonomy: "category", slug: "news", name: "News", parentSlug: "", description: "News updates" }
      ],
      tags: [{ termId: 2, taxonomy: "post_tag", slug: "release", name: "Release", parentSlug: "", description: "" }],
      terms: [{ termId: 3, taxonomy: "topic", slug: "architecture", name: "Architecture", parentSlug: "", description: "" }],
      items: [
        {
          id: 10,
          title: "Launch Post",
          link: "https://fumi.example/launch-post/",
          creator: "alice",
          guid: "https://fumi.example/?p=10",
          content: "<!-- wp:paragraph --><p>Hello WXR!</p><!-- /wp:paragraph -->",
          excerpt: "Short intro",
          postDate: "2026-01-15 10:00:00",
          postDateGmt: "2026-01-15 10:00:00",
          commentStatus: "open",
          pingStatus: "open",
          slug: "launch-post",
          status: "publish",
          parentId: 0,
          menuOrder: 0,
          postType: "post",
          postPassword: "",
          terms: [
            { taxonomy: "category", slug: "news", name: "News" },
            { taxonomy: "post_tag", slug: "release", name: "Release" }
          ],
          meta: [{ key: "featured_rank", value: "1" }],
          comments: [
            {
              id: 1,
              author: "Bob",
              authorEmail: "bob@example.com",
              authorUrl: "",
              date: "2026-01-15 11:00:00",
              dateGmt: "2026-01-15 11:00:00",
              content: "Congrats!",
              approved: "1",
              parent: 0
            }
          ]
        }
      ]
    })

    expect(xml).toContain("<wp:wxr_version>1.2</wp:wxr_version>")
    const parsed = parseWxr(xml)
    expect(parsed.title).toBe("Fumi Journal")
    expect(parsed.authors).toHaveLength(1)
    expect(parsed.categories[0]?.slug).toBe("news")
    expect(parsed.tags[0]?.slug).toBe("release")
    expect(parsed.terms[0]?.taxonomy).toBe("topic")
    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]?.title).toBe("Launch Post")
    expect(parsed.items[0]?.meta[0]).toEqual({ key: "featured_rank", value: "1" })
    expect(parsed.items[0]?.comments[0]?.author).toBe("Bob")
  })
})

describe("Gutenberg Block Parser, Markdown Converter & Dynamic core/* SSR", () => {
  it("parses and roundtrip-serializes nested & void Gutenberg blocks", () => {
    const markup = `<!-- wp:group {"layout":{"type":"constrained"}} --><div class="wp-block-group"><!-- wp:heading {"level":1} --><h1>Hi</h1><!-- /wp:heading --><!-- wp:spacer {"height":"32px"} /--></div><!-- /wp:group -->`
    const parsed = parseBlocks(markup)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]?.blockName).toBe("core/group")
    expect(parsed[0]?.innerBlocks).toHaveLength(2)
    expect(parsed[0]?.innerBlocks[0]?.blockName).toBe("core/heading")
    expect(parsed[0]?.innerBlocks[1]?.blockName).toBe("core/spacer")
    expect(serializeBlocks(parsed)).toContain("<!-- wp:spacer")
  })

  it("converts Markdown headings, paragraphs, code, lists, quotes, images, and rules to Gutenberg blocks", () => {
    const md = [
      "# Welcome Title",
      "",
      "A paragraph with **bold**, *italic*, `code`, and [link](https://example.com).",
      "",
      "> Quoted wisdom",
      "",
      "- Item One",
      "- Item Two",
      "",
      "```ts",
      "const x = 1",
      "```",
      "",
      "---"
    ].join("\n")

    const blocksMarkup = markdownToGutenbergBlocks(md)
    const parsed = parseBlocks(blocksMarkup).filter((b) => b.blockName !== null)
    expect(parsed.map((b) => b.blockName)).toEqual([
      "core/heading",
      "core/paragraph",
      "core/quote",
      "core/list",
      "core/code",
      "core/separator"
    ])
    expect(blocksMarkup).toContain("<strong>bold</strong>")
    expect(blocksMarkup).toContain('<a href="https://example.com">link</a>')
  })

  it("renders dynamic core/* blocks including cover, columns, buttons, search, latest-posts, and comments", async () => {
    const markup = [
      `<!-- wp:site-title /-->`,
      `<!-- wp:site-tagline /-->`,
      `<!-- wp:navigation /-->`,
      `<!-- wp:cover {"dimRatio":40,"url":"https://img.test/hero.jpg"} --><!-- wp:heading {"level":2} --><h2>Hero</h2><!-- /wp:heading --><!-- /wp:cover -->`,
      `<!-- wp:columns --><!-- wp:column --><!-- wp:paragraph --><p>Left</p><!-- /wp:paragraph --><!-- /wp:column --><!-- wp:column --><!-- wp:buttons --><!-- wp:button {"text":"Go","url":"/go"} /--><!-- /wp:buttons --><!-- /wp:column --><!-- /wp:columns -->`,
      `<!-- wp:search /-->`,
      `<!-- wp:latest-posts {"postsToShow":2,"displayPostDate":true} /-->`,
      `<!-- wp:comments /-->`
    ].join("")

    const samplePost = {
      id: 7,
      slug: "hello",
      title: "Hello",
      content: "<p>Body</p>",
      excerpt: "",
      type: "post",
      status: "publish",
      date: "2026-01-01T00:00:00.000Z",
      modified: "2026-01-01T00:00:00.000Z",
      permalink: "https://example.test/hello/"
    }

    const html = await renderBlocksMarkup(
      markup,
      { post: samplePost },
      {
        site: {
          title: "Fumi Demo",
          tagline: "Fast & Clean",
          siteUrl: "https://example.test",
          navigation: [{ label: "Docs", url: "/docs/" }]
        },
        queryPosts: async () => ({ posts: [samplePost], total: 1, totalPages: 1, page: 1 }),
        getCommentsForPost: async () => [
          {
            id: "c1",
            parentId: null,
            authorName: "Reader",
            authorUrl: null,
            contentHtml: "<p>Great post!</p>",
            createdAt: "2026-01-02T00:00:00.000Z"
          }
        ]
      }
    )

    expect(html).toContain("wp-block-site-title")
    expect(html).toContain("Fast &amp; Clean")
    expect(html).toContain('href="/docs/"')
    expect(html).toContain("wp-block-cover")
    expect(html).toContain("wp-block-columns")
    expect(html).toContain("wp-block-button__link")
    expect(html).toContain('role="search"')
    expect(html).toContain("wp-block-latest-posts")
    expect(html).toContain("Great post!")
  })
})

describe("FSE Starter Themes, Hierarchy & theme.json v3 CSS Compiler", () => {
  it("bundles all 4 starter themes with valid theme.json, templates, parts, and patterns", () => {
    expect(STARTER_THEMES.map((t) => t.slug)).toEqual([
      "twentytwentyfive",
      "frost",
      "ollie",
      "spectra-one"
    ])
    for (const theme of STARTER_THEMES) {
      expect(theme.themeJson.version).toBe(3)
      expect(theme.templates["index"]).toBeDefined()
      expect(theme.templates["single"]).toBeDefined()
      expect(theme.templates["page"]).toBeDefined()
      expect(theme.templates["archive"]).toBeDefined()
      expect(theme.templates["404"]).toBeDefined()
      expect(theme.parts["header"]).toBeDefined()
      expect(theme.parts["footer"]).toBeDefined()
      expect(theme.patterns.length).toBeGreaterThan(0)

      const css = compileThemeJsonCss(theme.themeJson)
      expect(css).toContain("--wp--preset--color--")
      expect(css).toContain("--wp--preset--font-size--")
      expect(css).toContain("--wp--preset--spacing--")
      expect(css).toContain("--wp--style--global--content-size:")
    }
  })

  it("resolves WP FSE template hierarchy with DB override precedence", () => {
    const candidates = getTemplateHierarchyCandidates({
      kind: "single",
      postType: "book",
      slug: "dune"
    })
    expect(candidates.slice(0, 3)).toEqual(["single-book-dune", "single-book", "single"])

    const theme = getStarterTheme("frost")!
    const dbOverrides = new Map<string, string>([
      ["single-book", "<!-- wp:heading --><h1>Custom Book Template</h1><!-- /wp:heading -->"]
    ])
    const resolved = resolveFseTemplate(
      { kind: "single", postType: "book", slug: "dune" },
      theme,
      dbOverrides
    )
    expect(resolved.slug).toBe("single-book")
    expect(resolved.source).toBe("database")
    expect(resolved.content).toContain("Custom Book Template")
  })
})

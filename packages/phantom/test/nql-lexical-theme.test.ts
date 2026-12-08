import { describe, expect, test } from "bun:test"
import {
  GHOST_CARDS_CSS,
  GHOST_CARDS_JS,
  STARTER_THEMES,
  buildGhostHeadHtml,
  compilePostNqlPredicate,
  compilePostNqlToSql,
  estimateReadingTime,
  hasExplicitRouteTemplate,
  htmlToPlaintext,
  markdownToLexical,
  parseNql,
  parseRoutesYamlOrDefault,
  renderLexical,
  renderMobiledoc,
  renderThemeTemplate,
  rewriteLexicalUrls,
  sanitizeCssColor,
  sanitizeGhostFontName,
  themeUsesCardAssets,
  validateTheme
} from "../src/index.ts"
import type { PhantomPostHydrated } from "../src/types.ts"

const samplePost = (overrides: Partial<PhantomPostHydrated> = {}): PhantomPostHydrated => ({
  id: "post_1",
  uuid: "uuid_1",
  title: "Hello Phantom",
  slug: "hello-phantom",
  mobiledoc: null,
  lexical: null,
  html: "<p>Welcome to <strong>Phantom</strong> CMS.</p>",
  plaintext: "Welcome to Phantom CMS.",
  feature_image: "https://cdn.example.test/hero.jpg",
  feature_image_alt: "Hero",
  feature_image_caption: null,
  featured: true,
  type: "post",
  status: "published",
  locale: "en",
  visibility: "public",
  email_recipient_filter: "all",
  custom_excerpt: null,
  excerpt: "Welcome to Phantom CMS.",
  codeinjection_head: null,
  codeinjection_foot: null,
  custom_template: null,
  canonical_url: null,
  newsletter_id: null,
  email_only: false,
  tier_ids: [],
  meta_title: null,
  meta_description: null,
  og_image: null,
  og_title: null,
  og_description: null,
  twitter_image: null,
  twitter_title: null,
  twitter_description: null,
  reading_time: 2,
  url: "https://blog.example.test/hello-phantom/",
  created_at: "2026-01-10T12:00:00.000Z",
  updated_at: "2026-01-10T12:00:00.000Z",
  published_at: "2026-01-15T12:00:00.000Z",
  tags: [
    {
      id: "tag_1",
      name: "Engineering",
      slug: "engineering",
      description: null,
      feature_image: null,
      visibility: "public",
      meta_title: null,
      meta_description: null,
      accent_color: null,
      url: "https://blog.example.test/tag/engineering/"
    }
  ],
  primary_tag: {
    id: "tag_1",
    name: "Engineering",
    slug: "engineering",
    description: null,
    feature_image: null,
    visibility: "public",
    meta_title: null,
    meta_description: null,
    accent_color: null,
    url: "https://blog.example.test/tag/engineering/"
  },
  authors: [
    {
      id: "usr_1",
      name: "Ada Lovelace",
      slug: "ada",
      profile_image: null,
      cover_image: null,
      bio: "Pioneer",
      website: null,
      location: null,
      url: "https://blog.example.test/author/ada/"
    }
  ],
  primary_author: {
    id: "usr_1",
    name: "Ada Lovelace",
    slug: "ada",
    profile_image: null,
    cover_image: null,
    bio: "Pioneer",
    website: null,
    location: null,
    url: "https://blog.example.test/author/ada/"
  },
  translation_group_id: null,
  ...overrides
})

describe("NQL Parser & Compiler", () => {
  test("parses AND, OR, NOT, lists, comparisons, and relative dates", () => {
    const ast = parseNql("tag:engineering+featured:true,status:-draft")
    expect(ast).toHaveProperty("$or")

    const sqlRes = compilePostNqlToSql("tag:engineering+featured:true+published_at:>='2026-01-01'")
    expect(sqlRes.sql).toContain("EXISTS (SELECT 1 FROM posts_tags")
    expect(sqlRes.sql).toContain("p.featured = ?")
    expect(sqlRes.sql).toContain("p.published_at >= ?")
    expect(sqlRes.params).toEqual(["engineering", 1, "2026-01-01"])

    const listSql = compilePostNqlToSql("tag:[engineering,news]+slug:-[secret,hidden]")
    expect(listSql.sql).toContain("target.slug IN (?, ?)")
    expect(listSql.sql).toContain("p.slug NOT IN (?, ?)")
    expect(listSql.params).toEqual(["engineering", "news", "secret", "hidden"])

    const relDateAst = parseNql("published_at:<=now-7d")
    expect(relDateAst).toHaveProperty("published_at")
  })

  test("evaluates NQL predicates against hydrated posts", () => {
    const p1 = samplePost()
    const p2 = samplePost({
      id: "post_2",
      slug: "casual-note",
      featured: false,
      tags: [],
      primary_tag: null
    })

    const pred1 = compilePostNqlPredicate("tag:engineering+featured:true")
    expect(pred1(p1)).toBe(true)
    expect(pred1(p2)).toBe(false)

    const pred2 = compilePostNqlPredicate("tag:-engineering,slug:~^hello")
    expect(pred2(p1)).toBe(true)
    expect(pred2(p2)).toBe(true)

    const pred3 = compilePostNqlPredicate("-(featured:true)")
    expect(pred3(p1)).toBe(false)
    expect(pred3(p2)).toBe(true)
  })
})

describe("Lexical & Koenig Renderer", () => {
  test("renders standard Lexical nodes and all Ghost Koenig cards", async () => {
    const doc = {
      root: {
        type: "root",
        version: 1,
        children: [
          {
            type: "heading",
            tag: "h2",
            children: [{ type: "text", text: "Section Title", format: 0 }]
          },
          {
            type: "paragraph",
            children: [
              { type: "text", text: "Bold", format: 1 },
              { type: "text", text: " and ", format: 0 },
              { type: "text", text: "italic", format: 2 },
              { type: "text", text: " code", format: 16 },
              { type: "link", url: "https://spooky.sh", children: [{ type: "text", text: "link", format: 0 }] }
            ]
          },
          {
            type: "list",
            listType: "bullet",
            children: [{ type: "listitem", children: [{ type: "text", text: "Item 1", format: 0 }] }]
          },
          { type: "quote", children: [{ type: "text", text: "Wise words", format: 0 }] },
          { type: "codeblock", language: "ts", code: "const x = 1", caption: "Snippet" },
          { type: "image", src: "https://cdn.example.test/a.png", alt: "A", caption: "Pic", cardWidth: "wide" },
          { type: "markdown", markdown: "**MD** _card_" },
          { type: "html", html: "<div class='raw-widget'>OK</div>" },
          { type: "callout", calloutEmoji: "💡", calloutText: "Tip!", backgroundColor: "blue" },
          {
            type: "bookmark",
            url: "https://example.org",
            metadata: { title: "Example", description: "Desc", publisher: "Pub" }
          },
          { type: "gallery", images: [{ src: "https://cdn.example.test/1.jpg", alt: "1" }] },
          { type: "video", src: "https://cdn.example.test/v.mp4", loop: true },
          { type: "audio", src: "https://cdn.example.test/a.mp3", title: "Episode 1" },
          { type: "file", src: "https://cdn.example.test/doc.pdf", fileTitle: "Whitepaper" },
          { type: "button", buttonText: "Click me", buttonUrl: "https://example.org", alignment: "center" },
          { type: "toggle", heading: "FAQ", content: "<p>Answer</p>" },
          { type: "header", heading: "Hero", subheading: "Sub", buttonEnabled: true, buttonUrl: "/join/", buttonText: "Join" },
          { type: "product", productTitle: "Book", productDescription: "Great book", productButtonEnabled: true, productUrl: "/buy/" },
          { type: "embed", html: "<iframe src='https://example.org/e'></iframe>" },
          { type: "hr" },
          { type: "paywall" },
          { type: "signup", header: "Newsletter", buttonText: "Go" },
          { type: "cta", html: "<p>Try now</p>", showButton: true, buttonUrl: "/start/", buttonText: "Start" }
        ]
      }
    }

    const res = await renderLexical(JSON.stringify(doc), { siteUrl: "https://blog.example.test" })
    expect(res.errors).toEqual([])
    expect(res.html).toContain('<h2 id="section-title">Section Title</h2>')
    expect(res.html).toContain("<strong>Bold</strong>")
    expect(res.html).toContain("<em>italic</em>")
    expect(res.html).toContain("<code> code</code>")
    expect(res.html).toContain('href="https://spooky.sh"')
    expect(res.html).toContain("<ul><li>Item 1</li></ul>")
    expect(res.html).toContain("<blockquote>Wise words</blockquote>")
    expect(res.html).toContain("kg-code-card")
    expect(res.html).toContain("kg-image-card kg-width-wide")
    expect(res.html).toContain("<strong>MD</strong> <em>card</em>")
    expect(res.html).toContain("<div class='raw-widget'>OK</div>")
    expect(res.html).toContain("kg-callout-card-blue")
    expect(res.html).toContain("kg-bookmark-card")
    expect(res.html).toContain("kg-gallery-card")
    expect(res.html).toContain("kg-video-card")
    expect(res.html).toContain("kg-audio-card")
    expect(res.html).toContain("kg-file-card")
    expect(res.html).toContain("kg-button-card")
    expect(res.html).toContain("kg-toggle-card")
    expect(res.html).toContain("kg-header-card")
    expect(res.html).toContain("kg-product-card")
    expect(res.html).toContain("kg-embed-card")
    expect(res.html).toContain("<hr>")
    expect(res.html).toContain("<!--members-only-->")
    expect(res.html).toContain("kg-signup-card")
    expect(res.html).toContain("kg-cta-card")
  })

  test("supports markdown->Lexical, html->plaintext, Mobiledoc, and URL rewriting", async () => {
    const lex = markdownToLexical("# Heading\n\nParagraph text.\n\n```js\nconsole.log(1)\n```")
    const rendered = await renderLexical(lex)
    expect(rendered.html).toContain("<h1 id=\"heading\">Heading</h1>")
    expect(rendered.html).toContain("<p>Paragraph text.</p>")
    expect(htmlToPlaintext(rendered.html)).toContain("Paragraph text.")
    expect(estimateReadingTime("word ".repeat(600))).toBe(3)

    const mobHtml = renderMobiledoc(
      JSON.stringify({
        version: "0.3.1",
        cards: [["html", { html: "<p>From mobiledoc</p>" }]],
        sections: [[10, 0]]
      })
    )
    expect(mobHtml).toContain("From mobiledoc")

    const rewritten = rewriteLexicalUrls(
      JSON.stringify({ root: { type: "root", children: [{ type: "image", src: "https://old.test/a.png" }] } }),
      "https://old.test",
      "https://new.test"
    )
    expect(rewritten.count).toBe(1)
    expect(rewritten.result).toContain("https://new.test/a.png")
  })
})

describe("GScan Validation & Handlebars Starter Themes", () => {
  test("validates all 4 built-in starter themes cleanly and catches errors/deprecations", () => {
    expect(STARTER_THEMES.map((t) => t.name)).toEqual(["Source", "Casper", "Edition", "Headline"])
    for (const theme of STARTER_THEMES) {
      const report = validateTheme(theme.files)
      expect(report.valid).toBe(true)
      expect(report.errors).toEqual([])
      expect(report.templates).toContain("index.hbs")
      expect(report.templates).toContain("post.hbs")
    }

    const broken = validateTheme({
      "index.hbs": "{{#if unclosed}}<div>{{@blog.title}}</div>"
    })
    expect(broken.valid).toBe(false)
    expect(broken.errors.some((e) => e.file === "package.json")).toBe(true)
    expect(broken.errors.some((e) => e.file === "post.hbs")).toBe(true)
    expect(broken.errors.some((e) => e.code === "GS005-TPL-SYNTAX")).toBe(true)
    expect(broken.warnings.some((w) => w.code === "GS001-DEPR-BLOG")).toBe(true)
  })

  test("renders Handlebars templates with layout inheritance, partials, and Ghost helpers", () => {
    const post = samplePost()
    const site = {
      title: "Phantom Gazette",
      description: "Clean-room editorial engine",
      url: "https://blog.example.test",
      logo: null,
      icon: null,
      cover_image: null,
      accent_color: "#ff1a75",
      locale: "en",
      timezone: "Etc/UTC",
      navigation: [{ label: "Home", url: "/" }],
      secondary_navigation: [{ label: "RSS", url: "/rss/" }],
      twitter: null,
      facebook: null
    }

    for (const starter of STARTER_THEMES) {
      const html = renderThemeTemplate(starter.files, "index.hbs", {
        site,
        contexts: ["home", "index"],
        metaTitle: site.title,
        ghostHeadHtml: "<!--head-marker-->",
        ghostFootHtml: "<!--foot-marker-->",
        posts: [post],
        allPosts: [post],
        pagination: { page: 1, prev: null, next: 2, pages: 2, total: 15, limit: 12 }
      })
      expect(html).toContain("<!DOCTYPE html>")
      expect(html).toContain("Phantom Gazette")
      expect(html).toContain("Hello Phantom")
      expect(html).toContain("<!--head-marker-->")
      expect(html).toContain("<!--foot-marker-->")
      expect(html).toContain("home-template")
      expect(html).toContain("/assets/css/screen.css")
      expect(html).toContain("Older Posts")
    }

    // Verify {{#get}}, {{#has}}, {{#is}}, {{encode}}, {{plural}}
    const customFiles = {
      "default.hbs": "<html><body>{{{body}}}</body></html>",
      "index.hbs": `{{!< default}}{{#is "home"}}HOME{{/is}}|{{#get "posts" filter="tag:engineering" limit="5"}}{{#foreach posts}}{{#has tag="engineering"}}{{title}}:{{encode url}}:{{plural 2 singular="% post" plural="% posts"}}{{/has}}{{/foreach}}{{/get}}`
    }
    const customHtml = renderThemeTemplate(customFiles, "index.hbs", {
      site,
      contexts: ["home"],
      metaTitle: "Test",
      ghostHeadHtml: "",
      ghostFootHtml: "",
      posts: [post],
      allPosts: [post]
    })
    expect(customHtml).toContain("HOME|Hello Phantom:")
    expect(customHtml).toContain("2 posts")
  })

  test("renders starter themes under strict edge CSP with globalThis.Function disabled (zero eval)", () => {
    const post = samplePost()
    const site = {
      title: "Strict CSP Site",
      description: "Zero eval or new Function",
      url: "https://csp.example.test",
      logo: null,
      icon: null,
      cover_image: null,
      accent_color: "#8b5cf6",
      locale: "en",
      timezone: "Etc/UTC",
      navigation: [{ label: "Home", url: "/" }],
      secondary_navigation: [],
      twitter: null,
      facebook: null
    }

    const OriginalFunction = globalThis.Function
    globalThis.Function = (() => {
      throw new EvalError("Code generation from strings disallowed for this context")
    }) as unknown as FunctionConstructor

    try {
      for (const starter of STARTER_THEMES) {
        // Bust AST cache with unique template comment so parsing + execution both run under CSP trap
        const files = {
          ...starter.files,
          "index.hbs": `${starter.files["index.hbs"]}\n{{!-- csp-check-${starter.name} --}}`
        }
        const homeHtml = renderThemeTemplate(files, "index.hbs", {
          site,
          contexts: ["home", "index"],
          metaTitle: site.title,
          ghostHeadHtml: "<!--csp-head-->",
          ghostFootHtml: "<!--csp-foot-->",
          posts: [post],
          allPosts: [post]
        })
        expect(homeHtml).toContain("Strict CSP Site")
        expect(homeHtml).toContain("Hello Phantom")

        const postHtml = renderThemeTemplate(files, "post.hbs", {
          site,
          contexts: ["post"],
          metaTitle: post.title,
          ghostHeadHtml: "<!--csp-head-->",
          ghostFootHtml: "<!--csp-foot-->",
          post,
          allPosts: [post]
        })
        expect(postHtml).toContain("Hello Phantom")
      }
    } finally {
      globalThis.Function = OriginalFunction
    }
  })

  test("supports real-world Ghost 6.x theme parity: @custom defaults, @page, page.hbs {{#post}}, {{#get as |x|}}, match subexpr, img_url sizes, partials/navigation, prev/next, and GScan zero false positives", () => {
    const olderPost = samplePost({
      id: "post_older",
      slug: "older-post",
      title: "Older Dispatch",
      published_at: "2026-01-01T00:00:00.000Z"
    })
    const newerPost = samplePost({
      id: "post_newer",
      slug: "newer-post",
      title: "Newer Dispatch",
      feature_image: "/content/images/2026/01/hero.jpg",
      published_at: "2026-01-20T00:00:00.000Z"
    })
    const aboutPage = samplePost({
      id: "page_about",
      slug: "about",
      title: "About This Publication",
      type: "page",
      html: "<p>Page body paragraph.</p>"
    })

    const themeFiles: Record<string, string> = {
      "package.json": JSON.stringify({
        name: "parity-real-theme",
        version: "2.0.0",
        engines: { ghost: ">=5.0.0" },
        config: {
          posts_per_page: 10,
          image_sizes: { m: { width: 600 }, l: { width: 1000 } },
          custom: {
            header_style: { type: "select", default: "Highlight" },
            show_author: { type: "boolean", default: true }
          }
        }
      }),
      "default.hbs":
        "<!doctype html><html><head>{{ghost_head}}</head><body>{{navigation}}{{{body}}}{{#block \"extra\"}}DEFAULT_BLOCK{{/block}}{{ghost_foot}}</body></html>",
      "partials/navigation.hbs":
        "<nav class=\"custom-nav\" data-sec=\"{{isSecondary}}\">{{#foreach navigation}}<a href=\"{{url}}\" data-cur=\"{{current}}\">{{label}}</a>{{/foreach}}</nav>",
      "partials/pagination.hbs": "<div class=\"custom-pg\">{{page}}/{{pages}} {{page_url next}}</div>",
      "index.hbs":
        "{{!< default}}<div data-style=\"{{@custom.header_style}}\" data-ppp=\"{{@config.posts_per_page}}\" data-sub=\"{{#if (match @custom.header_style \"Highlight\")}}YES{{/if}}\">{{#get \"posts\" limit=\"2\" as |featured|}}{{#foreach featured}}<span>{{title}}|{{img_url feature_image size=\"m\" format=\"webp\"}}</span>{{/foreach}}{{/get}}{{pagination}}</div>",
      "post.hbs":
        "{{!< default}}{{#post}}<h1>{{title}}</h1>{{#prev_post}}<a class=\"prev\" href=\"{{url}}\">{{title}}</a>{{/prev_post}}{{#next_post}}<a class=\"next\" href=\"{{url}}\">{{title}}</a>{{/next_post}}<span class=\"tw\">{{social_url type=\"twitter\"}}</span>{{/post}}",
      "page.hbs":
        "{{!< default}}{{#post}}{{#match @page.show_title_and_feature_image}}<h1>{{title}}</h1>{{/match}}<div class=\"page-body\">{{content}}</div>{{/post}}",
      "author.hbs": "{{!< default}}{{#author}}<h1>{{name}}</h1>{{/author}}"
    }

    // GScan must report 0 errors & 0 false-positive warnings on canonical author.hbs + page_url
    const gscan = validateTheme(themeFiles)
    expect(gscan.valid).toBe(true)
    expect(gscan.errors).toEqual([])
    expect(gscan.warnings).toEqual([])

    const site = {
      title: "Parity Gazette",
      description: "Testing real Ghost themes",
      url: "https://parity.example.test",
      logo: null,
      icon: null,
      cover_image: null,
      accent_color: "#ff3366",
      locale: "en",
      timezone: "UTC",
      navigation: [
        { label: "Home", url: "/" },
        { label: "About", url: "/about/" }
      ],
      secondary_navigation: [],
      twitter: "@spookysh",
      facebook: "spookysh"
    }

    const headHtml = buildGhostHeadHtml({
      siteTitle: site.title,
      siteUrl: site.url,
      title: site.title,
      description: site.description,
      canonicalUrl: `${site.url}/`,
      accentColor: site.accent_color
    })
    expect(headHtml).toContain("--ghost-accent-color: #ff3366;")

    const homeHtml = renderThemeTemplate(themeFiles, "index", {
      site,
      currentPath: "/",
      contexts: ["home", "index"],
      metaTitle: site.title,
      ghostHeadHtml: headHtml,
      ghostFootHtml: "",
      posts: [newerPost, olderPost],
      allPosts: [newerPost, olderPost],
      pagination: { page: 1, prev: null, next: 2, pages: 2, total: 2, limit: 10 }
    })
    expect(homeHtml).toContain('data-style="Highlight"')
    expect(homeHtml).toContain('data-ppp="10"')
    expect(homeHtml).toContain('data-sub="YES"')
    expect(homeHtml).toContain('class="custom-nav"')
    expect(homeHtml).toContain('data-cur="true">Home</a>')
    expect(homeHtml).toContain("/content/images/size/w600/format/webp/2026/01/hero.jpg")
    expect(homeHtml).toContain('class="custom-pg">1/2 /page/2/</div>')
    expect(homeHtml).toContain("DEFAULT_BLOCK")

    const pageHtml = renderThemeTemplate(themeFiles, "page", {
      site,
      currentPath: "/about/",
      contexts: ["page"],
      metaTitle: aboutPage.title,
      ghostHeadHtml: headHtml,
      ghostFootHtml: "",
      page: aboutPage,
      allPosts: [newerPost, olderPost]
    })
    expect(pageHtml).toContain("<h1>About This Publication</h1>")
    expect(pageHtml).toContain("<p>Page body paragraph.</p>")

    const postHtml = renderThemeTemplate(themeFiles, "post", {
      site,
      currentPath: "/newer-post/",
      contexts: ["post"],
      metaTitle: newerPost.title,
      ghostHeadHtml: headHtml,
      ghostFootHtml: "",
      post: newerPost,
      allPosts: [newerPost, olderPost]
    })
    expect(postHtml).toContain('class="prev"')
    expect(postHtml).toContain("Older Dispatch")
    expect(postHtml).toContain("https://x.com/spookysh")
  })

  test("visual-polish parity: {{t}} empty-string locale fallback, @custom overrides, card_assets, and Ghost typography fonts", () => {
    const themeFiles: Record<string, string> = {
      "package.json": JSON.stringify({
        name: "visual-theme",
        version: "1.0.0",
        engines: { ghost: ">=5.0.0" },
        config: {
          card_assets: true,
          custom: {
            header_style: { type: "select", options: ["Landing", "Magazine"], default: "Landing" },
            background_color: { type: "color", default: "#ffffff" }
          }
        }
      }),
      "locales/en.json": JSON.stringify({
        Subscribe: "",
        "Sign in": "",
        "1 min read": "",
        "% min read": ""
      }),
      "locales/fr.json": JSON.stringify({
        Subscribe: "S'abonner",
        "Sign in": "Se connecter",
        "% min read": "% min de lecture"
      }),
      "default.hbs":
        "<!doctype html><html><head>{{ghost_head}}</head><body class=\"{{body_class}}\" data-hdr=\"{{@custom.header_style}}\" data-bg=\"{{@custom.background_color}}\"><a class=\"sub\">{{t \"Subscribe\"}}</a><a class=\"in\">{{t \"Sign in\"}}</a>{{{body}}}</body></html>",
      "index.hbs":
        "{{!< default}}{{#foreach posts}}<span>{{reading_time minute=(t \"1 min read\") minutes=(t \"% min read\")}}</span>{{/foreach}}"
    }

    expect(themeUsesCardAssets(themeFiles)).toBe(true)
    expect(
      themeUsesCardAssets({
        "package.json": JSON.stringify({ config: { card_assets: false } })
      })
    ).toBe(false)
    expect(
      themeUsesCardAssets({
        "package.json": JSON.stringify({ config: { card_assets: { exclude: ["gallery"] } } })
      })
    ).toBe(true)
    expect(GHOST_CARDS_CSS).toContain(".kg-bookmark-container")
    expect(GHOST_CARDS_CSS).toContain(".kg-callout-card")
    expect(GHOST_CARDS_CSS).toContain(".kg-toggle-card")
    expect(GHOST_CARDS_JS).toContain("data-kg-toggle-state")

    const headHtml = buildGhostHeadHtml({
      siteTitle: "Visual Press",
      siteUrl: "https://visual.example.test",
      title: "Visual Press",
      description: "Visual parity test",
      canonicalUrl: "https://visual.example.test/",
      accentColor: "#ff6600",
      titleFont: "Playfair Display",
      bodyFont: "Poppins",
      includeCardAssets: true
    })
    expect(headHtml).toContain("/public/cards.min.css")
    expect(headHtml).toContain("/public/cards.min.js")
    expect(headHtml).toContain("fonts.googleapis.com/css2?family=Playfair+Display")
    expect(headHtml).toContain("family=Poppins")
    expect(headHtml).toContain("--gh-font-heading: 'Playfair Display', Georgia, serif;")
    expect(headHtml).toContain("--gh-font-body: 'Poppins'")

    const enHtml = renderThemeTemplate(themeFiles, "index", {
      site: {
        title: "Visual Press",
        description: "Visual parity test",
        url: "https://visual.example.test",
        logo: null,
        icon: null,
        cover_image: null,
        accent_color: "#ff6600",
        title_font: "Playfair Display",
        body_font: "Poppins",
        locale: "en",
        timezone: "UTC",
        navigation: [],
        secondary_navigation: [],
        twitter: null,
        facebook: null
      },
      contexts: ["home", "index"],
      metaTitle: "Visual Press",
      ghostHeadHtml: headHtml,
      ghostFootHtml: "",
      customSettings: { background_color: "#181716", header_style: undefined },
      posts: [samplePost({ reading_time: 5 })]
    })
    expect(enHtml).toContain('class="home-template gh-font-heading-playfair-display gh-font-body-poppins"')
    expect(enHtml).toContain('data-hdr="Landing"')
    expect(enHtml).toContain('data-bg="#181716"')
    expect(enHtml).toContain('<a class="sub">Subscribe</a>')
    expect(enHtml).toContain('<a class="in">Sign in</a>')
    expect(enHtml).toContain("<span>5 min read</span>")

    const frHtml = renderThemeTemplate(themeFiles, "index", {
      site: {
        title: "Visual Press",
        description: "Visual parity test",
        url: "https://visual.example.test",
        logo: null,
        icon: null,
        cover_image: null,
        accent_color: "#ff6600",
        locale: "fr",
        timezone: "UTC",
        navigation: [],
        secondary_navigation: [],
        twitter: null,
        facebook: null
      },
      contexts: ["home", "index"],
      metaTitle: "Visual Press",
      ghostHeadHtml: headHtml,
      ghostFootHtml: "",
      posts: [samplePost({ reading_time: 5 })]
    })
    expect(frHtml).toContain('<a class="sub">S&#x27;abonner</a>')
    expect(frHtml).toContain("<span>5 min de lecture</span>")
  })

  test("hardens CSS/font injection in buildGhostHeadHtml, body_class, and @site context, and tracks explicit routes.yaml templates", () => {
    expect(sanitizeCssColor("#15171a")).toBe("#15171a")
    expect(sanitizeCssColor("#fff")).toBe("#fff")
    expect(sanitizeCssColor("rgb(255, 0, 128)")).toBe("rgb(255, 0, 128)")
    expect(sanitizeCssColor("#ff0000; } body { display: none")).toBeNull()
    expect(sanitizeCssColor("rgb(url(https://evil.test))")).toBeNull()
    expect(sanitizeCssColor("</style><script>alert(1)</script>")).toBeNull()

    expect(sanitizeGhostFontName("Playfair Display")).toBe("Playfair Display")
    expect(sanitizeGhostFontName("Playfair   Display")).toBe("Playfair Display")
    expect(sanitizeGhostFontName("theme_default")).toBeNull()
    expect(sanitizeGhostFontName("Inter\n} body { background: red")).toBeNull()
    expect(sanitizeGhostFontName("Inter'; } </style><script>alert(1)</script>")).toBeNull()
    expect(sanitizeGhostFontName("Roboto\" onload=\"alert(1)")).toBeNull()

    const head = buildGhostHeadHtml({
      siteTitle: "Safe Site",
      siteUrl: "https://safe.example.test",
      title: "Safe Site",
      description: "Desc",
      canonicalUrl: "https://safe.example.test/",
      accentColor: "#ff0000; } body { background: url(https://evil.test); }",
      titleFont: "Inter\n} </style><script>alert(1)</script>",
      bodyFont: "Lora' ); } .x {"
    })
    expect(head).not.toContain("--ghost-accent-color")
    expect(head).not.toContain("fonts.googleapis.com")
    expect(head).not.toContain("--gh-font-heading")
    expect(head).not.toContain("--gh-font-body")
    expect(head).not.toContain("<script>alert(1)</script>")

    const tplHtml = renderThemeTemplate(
      {
        "index.hbs": `<body class="{{body_class}}" data-tf="{{@site.title_font}}" data-bf="{{@site.body_font}}">OK</body>`
      },
      "index",
      {
        site: {
          title: "Safe Site",
          description: "Desc",
          url: "https://safe.example.test",
          logo: null,
          icon: null,
          cover_image: null,
          accent_color: "#ff0000; }",
          title_font: "Inter\n<script>",
          body_font: "Poppins'\"",
          locale: "en",
          timezone: "UTC",
          navigation: [],
          secondary_navigation: [],
          twitter: null,
          facebook: null
        },
        contexts: ["home"],
        metaTitle: "Safe Site",
        ghostHeadHtml: "",
        ghostFootHtml: ""
      }
    )
    expect(tplHtml).toBe(`<body class="home-template" data-tf="" data-bf="">OK</body>`)

    const routesCfg = parseRoutesYamlOrDefault(`
routes:
  /about/:
    data: page.about
  /landing/: custom-landing
collections:
  /:
    permalink: /{slug}/
    template: custom-home
  /blog/:
    permalink: /blog/{slug}/
`)
    const aboutRoute = routesCfg.routes.find((r) => r.path === "/about/")
    const landingRoute = routesCfg.routes.find((r) => r.path === "/landing/")
    const rootCol = routesCfg.collections.find((c) => c.path === "/")
    const blogCol = routesCfg.collections.find((c) => c.path === "/blog/")
    expect(hasExplicitRouteTemplate(aboutRoute)).toBe(false)
    expect(hasExplicitRouteTemplate(landingRoute)).toBe(true)
    expect(landingRoute?.template).toBe("custom-landing")
    expect(hasExplicitRouteTemplate(rootCol)).toBe(true)
    expect(rootCol?.template).toBe("custom-home")
    expect(hasExplicitRouteTemplate(blogCol)).toBe(false)
  })
})

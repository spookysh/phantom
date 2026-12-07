import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import {
  buildGhostHeadHtml,
  collectRoutesManifestPaths,
  computeHreflangAlternates,
  detectRouteLocale,
  matchCollectionIndex,
  matchCollectionPost,
  matchStaticRoute,
  parseRoutesYaml,
  renderThemeTemplate,
  resolveGhostTemplate,
  resolvePostCollection,
  resolvePostUrlPath,
  type PhantomPostHydrated,
  type ThemeSiteContext
} from "../src/index.ts"

const SAMPLE_ROUTES_YAML = `
# Multilingual routes.yaml
routes:
  /:
    template: home
    data: page.home
  /ja/:
    template: home
    data: page.ja-home
  /pricing/:
    template: page-pricing
    data: page.pricing
  /ja/pricing/:
    template: page-pricing
    data: page.ja-pricing

collections:
  /blog/:
    permalink: /blog/{slug}/
    template: blog
    filter: tag:hash-blog+tag:hash-en
  /ja/blog/:
    permalink: /ja/blog/{slug}/
    template: blog
    filter: tag:hash-blog+tag:hash-ja
  /docs/:
    permalink: /docs/{slug}/
    template: docs
    filter: tag:hash-docs+tag:hash-en
  /ja/docs/:
    permalink: /ja/docs/{slug}/
    template: docs
    filter: tag:hash-docs+tag:hash-ja
  /compare/:
    permalink: /compare/{slug}/
    template: compare
    filter: tag:hash-compare+tag:hash-en
  /ja/compare/:
    permalink: /ja/compare/{slug}/
    template: compare
    filter: tag:hash-compare+tag:hash-ja

taxonomies:
  tag: /tag/{slug}/
  author: /author/{slug}/
`

const makePost = (
  slug: string,
  tagSlugs: ReadonlyArray<string>,
  overrides: Partial<PhantomPostHydrated> = {}
): PhantomPostHydrated => ({
  id: `id-${slug}`,
  uuid: `uuid-${slug}`,
  title: `Title ${slug}`,
  slug,
  mobiledoc: null,
  lexical: null,
  html: `<p>Hello ${slug}</p>`,
  plaintext: `Hello ${slug}`,
  feature_image: null,
  feature_image_alt: null,
  feature_image_caption: null,
  featured: false,
  type: "post",
  status: "published",
  locale: null,
  visibility: "public",
  email_recipient_filter: "all",
  custom_excerpt: null,
  excerpt: `Excerpt ${slug}`,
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
  url: `https://example.com/${slug}/`,
  created_at: "2026-12-01T00:00:00.000Z",
  updated_at: "2026-12-01T00:00:00.000Z",
  published_at: "2026-12-01T00:00:00.000Z",
  tags: tagSlugs.map((s) => ({
    id: `t-${s}`,
    name: s.startsWith("hash-") ? `#${s.slice(5)}` : s,
    slug: s,
    description: null,
    feature_image: null,
    visibility: s.startsWith("hash-") ? "internal" : "public",
    meta_title: null,
    meta_description: null,
    accent_color: null,
    url: `https://example.com/tag/${s}/`
  })),
  primary_tag: null,
  authors: [],
  primary_author: null,
  translation_group_id: null,
  ...overrides
})

const SITE: ThemeSiteContext = {
  title: "Example Site",
  description: "Site desc",
  url: "https://example.com",
  logo: null,
  icon: null,
  cover_image: null,
  accent_color: "#7C3AED",
  locale: "en",
  timezone: "UTC",
  navigation: [],
  secondary_navigation: [],
  twitter: null,
  facebook: null
}

describe("Ghost 6.80 routes.yaml parser & evaluator", () => {
  test("parses routes, collections, and taxonomies cleanly", async () => {
    const config = await Effect.runPromise(parseRoutesYaml(SAMPLE_ROUTES_YAML))
    expect(config.routes.length).toBe(4)
    expect(config.collections.length).toBe(6)
    expect(config.taxonomies.tag).toBe("/tag/{slug}/")
    expect(config.taxonomies.author).toBe("/author/{slug}/")

    expect(matchStaticRoute(config, "/")).toEqual({
      path: "/",
      template: "home",
      data: "page.home"
    })
    expect(matchStaticRoute(config, "/ja/pricing")).toEqual({
      path: "/ja/pricing/",
      template: "page-pricing",
      data: "page.ja-pricing"
    })
    expect(matchCollectionIndex(config, "/blog/")).toEqual({
      collection: config.collections[0]!,
      page: 1
    })
    expect(matchCollectionIndex(config, "/ja/docs/page/2/")).toEqual({
      collection: config.collections[3]!,
      page: 2
    })
  })

  test("resolves collection permalinks, post URLs, page URLs, and manifest paths", async () => {
    const config = await Effect.runPromise(parseRoutesYaml(SAMPLE_ROUTES_YAML))
    const enBlog = makePost("launch", ["hash-blog", "hash-en"])
    const jaBlog = makePost("launch-ja", ["hash-blog", "hash-ja"])
    const enDoc = makePost("quickstart", ["hash-docs", "hash-en"], { custom_template: "custom-doc" })
    const jaPricingPage = makePost("ja-pricing", [], { type: "page" })

    expect(resolvePostCollection(config, enBlog)?.path).toBe("/blog/")
    expect(resolvePostUrlPath(config, enBlog)).toBe("/blog/launch/")
    expect(resolvePostUrlPath(config, jaBlog)).toBe("/ja/blog/launch-ja/")
    expect(resolvePostUrlPath(config, enDoc)).toBe("/docs/quickstart/")
    expect(resolvePostUrlPath(config, jaPricingPage)).toBe("/ja/pricing/")

    const matched = matchCollectionPost(config, "/docs/quickstart/", [enBlog, jaBlog, enDoc])
    expect(matched?.post.slug).toBe("quickstart")
    expect(matched?.collection.template).toBe("docs")

    const manifest = collectRoutesManifestPaths(config, [enBlog, jaBlog, enDoc])
    expect(manifest).toContain("/ja/")
    expect(manifest).toContain("/pricing/")
    expect(manifest).toContain("/blog/launch/")
    expect(manifest).toContain("/blog/launch")
    expect(manifest).toContain("/docs/quickstart/")
  })

  test("detects per-route locale and computes hreflang alternates", () => {
    expect(detectRouteLocale("/")).toBe("en")
    expect(detectRouteLocale("/ja/")).toBe("ja")
    expect(detectRouteLocale("/ja/docs/intro/")).toBe("ja")

    const known = new Set(["/", "/ja/", "/pricing/", "/ja/pricing/", "/blog/"])
    const alts = computeHreflangAlternates("https://example.com", "/pricing/", known)
    expect(alts).toEqual([
      { hreflang: "en", href: "https://example.com/pricing/" },
      { hreflang: "ja", href: "https://example.com/ja/pricing/" },
      { hreflang: "x-default", href: "https://example.com/pricing/" }
    ])
    expect(computeHreflangAlternates("https://example.com", "/blog/", known)).toEqual([])
  })
})

describe("Multilingual {{t}}, template hierarchy, {{#get pages}}, and {{ghost_head}}", () => {
  test("translates {{t}} with locale fallback and placeholder interpolation", () => {
    const files: Record<string, string> = {
      "locales/en.json": JSON.stringify({
        greeting: "Hello, {name}!",
        only_en: "English Fallback"
      }),
      "locales/ja.json": JSON.stringify({
        greeting: "こんにちは、{name}！"
      }),
      "home.hbs": `<html lang="{{@site.locale}}"><p>{{t "greeting" name="World"}}</p><p>{{t "only_en"}}</p><p>{{t "missing_key"}}</p></html>`
    }

    const jaHtml = renderThemeTemplate(files, "home", {
      site: SITE,
      locale: "ja",
      contexts: ["home"],
      metaTitle: "Home",
      ghostHeadHtml: "",
      ghostFootHtml: ""
    })
    expect(jaHtml).toContain(`lang="ja"`)
    expect(jaHtml).toContain("こんにちは、World！")
    expect(jaHtml).toContain("English Fallback")
    expect(jaHtml).toContain("missing_key")
  })

  test("resolves Ghost template fallback hierarchy and renders {{#get \"pages\"}}", () => {
    const files: Record<string, string> = {
      "index.hbs": "INDEX",
      "home.hbs": "HOME",
      "page.hbs": "PAGE",
      "page-pricing.hbs": "PRICING",
      "custom-doc.hbs": "DOC",
      "docs.hbs": `{{#get "pages" limit="all"}}{{#foreach pages}}[{{slug}}]{{/foreach}}{{/get}}`
    }
    expect(resolveGhostTemplate(files, ["home", "index"])).toBe("home")
    expect(resolveGhostTemplate(files, [null, "page-pricing", "page"])).toBe("page-pricing")
    expect(resolveGhostTemplate(files, ["custom-doc", "post-foo", "post"])).toBe("custom-doc")
    expect(resolveGhostTemplate(files, ["missing", "page-missing", "page"])).toBe("page")

    const pageItem = makePost("pricing", [], { type: "page" })
    const out = renderThemeTemplate(files, "docs", {
      site: SITE,
      contexts: ["index"],
      metaTitle: "Docs",
      ghostHeadHtml: "",
      ghostFootHtml: "",
      allPosts: [pageItem]
    })
    expect(out).toBe("[pricing]")
  })

  test("emits canonical, OG, Twitter, RSS, and hreflang tags in buildGhostHeadHtml", () => {
    const head = buildGhostHeadHtml({
      siteTitle: "Example Site",
      siteUrl: "https://example.com",
      title: "Pricing",
      description: "Simple flat pricing",
      canonicalUrl: "https://example.com/pricing/",
      ogType: "website",
      alternates: [
        { hreflang: "en", href: "https://example.com/pricing/" },
        { hreflang: "ja", href: "https://example.com/ja/pricing/" },
        { hreflang: "x-default", href: "https://example.com/pricing/" }
      ]
    })
    expect(head).toContain(`<link rel="canonical" href="https://example.com/pricing/">`)
    expect(head).toContain(`<meta property="og:title" content="Pricing">`)
    expect(head).toContain(`<meta name="twitter:card" content="summary">`)
    expect(head).toContain(`type="application/rss+xml"`)
    expect(head).toContain(`hreflang="ja" href="https://example.com/ja/pricing/"`)
  })
})

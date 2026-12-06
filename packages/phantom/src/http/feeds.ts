import { Effect } from "effect"
import { getSiteContext, listPosts, listTags, listUsers } from "../repo.ts"
import { escapeXml, normalizeSiteUrl } from "../types.ts"
import { xmlResponse } from "./utils.ts"

export const isFeedOrSeoPath = (pathname: string): boolean => {
  const p = pathname.replace(/\/+$/, "") || "/"
  return (
    p === "/rss" ||
    p === "/sitemap.xml" ||
    p === "/sitemap-posts.xml" ||
    p === "/sitemap-pages.xml" ||
    p === "/sitemap-tags.xml" ||
    p === "/sitemap-authors.xml" ||
    p === "/robots.txt"
  )
}

export const handleFeedOrSeo = (url: URL, siteUrl: string) =>
  Effect.gen(function*() {
    const baseUrl = normalizeSiteUrl(siteUrl)
    const p = url.pathname.replace(/\/+$/, "") || "/"

    if (p === "/robots.txt") {
      const body = `User-agent: *\nDisallow: /ghost/\nDisallow: /p/\nSitemap: ${baseUrl}/sitemap.xml\n`
      return new Response(body, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } })
    }

const escapeCdata = (value: string): string => value.replace(/\]\]>/g, "]]]]><![CDATA[>")

    if (p === "/rss") {
      const [site, postsRes] = yield* Effect.all([
        getSiteContext(baseUrl),
        listPosts({ siteUrl: baseUrl, type: "post", status: "published", limit: 25 })
      ])
      const itemsXml = postsRes.posts
        .map((post) => {
          const pubDate = new Date(post.published_at ?? post.created_at).toUTCString()
          const categories = post.tags.map((t) => `<category><![CDATA[${escapeCdata(t.name)}]]></category>`).join("")
          return `<item>
      <title><![CDATA[${escapeCdata(post.title)}]]></title>
      <description><![CDATA[${escapeCdata(post.excerpt)}]]></description>
      <link>${escapeXml(post.url)}</link>
      <guid isPermaLink="false">${escapeXml(post.id)}</guid>
      ${categories}
      <pubDate>${pubDate}</pubDate>
      <content:encoded><![CDATA[${escapeCdata(post.html)}]]></content:encoded>
    </item>`
        })
        .join("\n")

      const rss = `<?xml version="1.0" encoding="UTF-8"?>
<rss xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:atom="http://www.w3.org/2005/Atom" version="2.0">
  <channel>
    <title><![CDATA[${escapeCdata(site.title)}]]></title>
    <description><![CDATA[${escapeCdata(site.description)}]]></description>
    <link>${escapeXml(baseUrl)}/</link>
    <generator>Phantom 6.80</generator>
    <atom:link href="${escapeXml(baseUrl)}/rss/" rel="self" type="application/rss+xml"/>
    ${itemsXml}
  </channel>
</rss>`
      return xmlResponse(rss, 200, "application/rss+xml; charset=utf-8")
    }

    if (p === "/sitemap.xml") {
      const now = new Date().toISOString()
      const index = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>${escapeXml(baseUrl)}/sitemap-posts.xml</loc><lastmod>${now}</lastmod></sitemap>
  <sitemap><loc>${escapeXml(baseUrl)}/sitemap-pages.xml</loc><lastmod>${now}</lastmod></sitemap>
  <sitemap><loc>${escapeXml(baseUrl)}/sitemap-tags.xml</loc><lastmod>${now}</lastmod></sitemap>
  <sitemap><loc>${escapeXml(baseUrl)}/sitemap-authors.xml</loc><lastmod>${now}</lastmod></sitemap>
</sitemapindex>`
      return xmlResponse(index)
    }

    const wrapUrlSet = (entries: ReadonlyArray<{ readonly loc: string; readonly lastmod?: string }>): string => {
      const body = entries
        .map(
          (e) =>
            `  <url><loc>${escapeXml(e.loc)}</loc>${e.lastmod ? `<lastmod>${escapeXml(e.lastmod)}</lastmod>` : ""}</url>`
        )
        .join("\n")
      return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>`
    }

    if (p === "/sitemap-posts.xml") {
      const res = yield* listPosts({ siteUrl: baseUrl, type: "post", status: "published", limit: 1000 })
      return xmlResponse(wrapUrlSet(res.posts.map((post) => ({ loc: post.url, lastmod: post.updated_at }))))
    }

    if (p === "/sitemap-pages.xml") {
      const res = yield* listPosts({ siteUrl: baseUrl, type: "page", status: "published", limit: 1000 })
      return xmlResponse(
        wrapUrlSet([{ loc: `${baseUrl}/` }, ...res.posts.map((page) => ({ loc: page.url, lastmod: page.updated_at }))])
      )
    }

    if (p === "/sitemap-tags.xml") {
      const tags = yield* listTags(baseUrl)
      return xmlResponse(wrapUrlSet(tags.filter((t) => t.visibility === "public").map((t) => ({ loc: t.url }))))
    }

    if (p === "/sitemap-authors.xml") {
      const authors = yield* listUsers(baseUrl, false)
      return xmlResponse(wrapUrlSet(authors.map((a) => ({ loc: a.url }))))
    }

    return xmlResponse("<error>Not Found</error>", 404)
  })

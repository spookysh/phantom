/**
 * Clean-room WordPress WXR 1.2 XML parser (`parseWxr`) and generator (`exportWxr`).
 * Supports posts, pages, custom post types, categories, tags, custom terms, postmeta, authors, and comments.
 */
import { escapeHtml, FUMI_ENGINE_VERSION } from "../ports.ts"

export interface WxrAuthor {
  readonly id: number
  readonly login: string
  readonly email: string
  readonly displayName: string
}

export interface WxrTerm {
  readonly termId: number
  readonly taxonomy: string
  readonly slug: string
  readonly name: string
  readonly parentSlug: string
  readonly description: string
}

export interface WxrPostMeta {
  readonly key: string
  readonly value: string
}

export interface WxrComment {
  readonly id: number
  readonly author: string
  readonly authorEmail: string
  readonly authorUrl: string
  readonly date: string
  readonly dateGmt: string
  readonly content: string
  readonly approved: string
  readonly parent: number
}

export interface WxrItem {
  readonly id: number
  readonly title: string
  readonly link: string
  readonly creator: string
  readonly guid: string
  readonly content: string
  readonly excerpt: string
  readonly postDate: string
  readonly postDateGmt: string
  readonly commentStatus: string
  readonly pingStatus: string
  readonly slug: string
  readonly status: string
  readonly parentId: number
  readonly menuOrder: number
  readonly postType: string
  readonly postPassword: string
  readonly terms: ReadonlyArray<{ readonly taxonomy: string; readonly slug: string; readonly name: string }>
  readonly meta: ReadonlyArray<WxrPostMeta>
  readonly comments: ReadonlyArray<WxrComment>
}

export interface WxrDocument {
  readonly title: string
  readonly link: string
  readonly description: string
  readonly language: string
  readonly baseSiteUrl: string
  readonly baseBlogUrl: string
  readonly authors: ReadonlyArray<WxrAuthor>
  readonly categories: ReadonlyArray<WxrTerm>
  readonly tags: ReadonlyArray<WxrTerm>
  readonly terms: ReadonlyArray<WxrTerm>
  readonly items: ReadonlyArray<WxrItem>
}

const cdata = (val: string): string => `<![CDATA[${val.replace(/]]>/g, "]]]]><![CDATA[>")}]]>`

const unescapeXml = (s: string): string =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&")

const stripCdata = (raw: string): string => {
  const trimmed = raw.trim()
  if (trimmed.startsWith("<![CDATA[") && trimmed.endsWith("]]>")) {
    return trimmed.slice(9, -3).replace(/]]]]><!\[CDATA\[>/g, "]]>")
  }
  return unescapeXml(trimmed)
}

const extractTag = (block: string, tagName: string): string => {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "i")
  const m = block.match(re)
  return m ? stripCdata(m[1] ?? "") : ""
}

const extractAllBlocks = (xml: string, tagName: string): ReadonlyArray<string> => {
  const escaped = tagName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const re = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, "gi")
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1] ?? "")
  }
  return out
}

const parseIntOr = (raw: string, fallback = 0): number => {
  const n = Number.parseInt(raw.trim(), 10)
  return Number.isFinite(n) ? n : fallback
}

export const parseWxr = (xml: string): WxrDocument => {
  const channelMatch = xml.match(/<channel>([\s\S]*?)<\/channel>/i)
  const channel = channelMatch ? channelMatch[1]! : xml
  // Strip items before reading channel-level title/link/description
  const channelHead = channel.replace(/<item>[\s\S]*?<\/item>/gi, "")

  const title = extractTag(channelHead, "title")
  const link = extractTag(channelHead, "link")
  const description = extractTag(channelHead, "description")
  const language = extractTag(channelHead, "language") || "en-US"
  const baseSiteUrl = extractTag(channelHead, "wp:base_site_url") || link
  const baseBlogUrl = extractTag(channelHead, "wp:base_blog_url") || link

  const authors: WxrAuthor[] = extractAllBlocks(channelHead, "wp:author").map((block) => ({
    id: parseIntOr(extractTag(block, "wp:author_id"), 0),
    login: extractTag(block, "wp:author_login"),
    email: extractTag(block, "wp:author_email"),
    displayName: extractTag(block, "wp:author_display_name") || extractTag(block, "wp:author_login")
  }))

  const categories: WxrTerm[] = extractAllBlocks(channelHead, "wp:category").map((block) => ({
    termId: parseIntOr(extractTag(block, "wp:term_id"), 0),
    taxonomy: "category",
    slug: extractTag(block, "wp:category_nicename"),
    name: extractTag(block, "wp:cat_name") || extractTag(block, "wp:category_nicename"),
    parentSlug: extractTag(block, "wp:category_parent"),
    description: extractTag(block, "wp:category_description")
  }))

  const tags: WxrTerm[] = extractAllBlocks(channelHead, "wp:tag").map((block) => ({
    termId: parseIntOr(extractTag(block, "wp:term_id"), 0),
    taxonomy: "post_tag",
    slug: extractTag(block, "wp:tag_slug"),
    name: extractTag(block, "wp:tag_name") || extractTag(block, "wp:tag_slug"),
    parentSlug: "",
    description: extractTag(block, "wp:tag_description")
  }))

  const terms: WxrTerm[] = extractAllBlocks(channelHead, "wp:term").map((block) => ({
    termId: parseIntOr(extractTag(block, "wp:term_id"), 0),
    taxonomy: extractTag(block, "wp:term_taxonomy") || "category",
    slug: extractTag(block, "wp:term_slug"),
    name: extractTag(block, "wp:term_name") || extractTag(block, "wp:term_slug"),
    parentSlug: extractTag(block, "wp:term_parent"),
    description: extractTag(block, "wp:term_description")
  }))

  const items: WxrItem[] = extractAllBlocks(channel, "item").map((itemXml) => {
    const itemTerms: Array<{ readonly taxonomy: string; readonly slug: string; readonly name: string }> = []
    const catRe = /<category\s+([^>]*)>([\s\S]*?)<\/category>/gi
    let cm: RegExpExecArray | null
    while ((cm = catRe.exec(itemXml)) !== null) {
      const attrs = cm[1] ?? ""
      const domainM = attrs.match(/domain="([^"]*)"/i)
      const nicenameM = attrs.match(/nicename="([^"]*)"/i)
      const taxonomy = domainM?.[1] ?? "category"
      const name = stripCdata(cm[2] ?? "")
      const slug = nicenameM?.[1] ?? name.toLowerCase().replace(/[^a-z0-9]+/g, "-")
      if (name || slug) {
        itemTerms.push({ taxonomy, slug, name: name || slug })
      }
    }

    const meta: WxrPostMeta[] = extractAllBlocks(itemXml, "wp:postmeta")
      .map((mb) => ({
        key: extractTag(mb, "wp:meta_key"),
        value: extractTag(mb, "wp:meta_value")
      }))
      .filter((m) => m.key !== "")

    const comments: WxrComment[] = extractAllBlocks(itemXml, "wp:comment").map((cb) => ({
      id: parseIntOr(extractTag(cb, "wp:comment_id"), 0),
      author: extractTag(cb, "wp:comment_author"),
      authorEmail: extractTag(cb, "wp:comment_author_email"),
      authorUrl: extractTag(cb, "wp:comment_author_url"),
      date: extractTag(cb, "wp:comment_date"),
      dateGmt: extractTag(cb, "wp:comment_date_gmt"),
      content: extractTag(cb, "wp:comment_content"),
      approved: extractTag(cb, "wp:comment_approved") || "1",
      parent: parseIntOr(extractTag(cb, "wp:comment_parent"), 0)
    }))

    return {
      id: parseIntOr(extractTag(itemXml, "wp:post_id"), 0),
      title: extractTag(itemXml, "title"),
      link: extractTag(itemXml, "link"),
      creator: extractTag(itemXml, "dc:creator") || "admin",
      guid: extractTag(itemXml, "guid"),
      content: extractTag(itemXml, "content:encoded"),
      excerpt: extractTag(itemXml, "excerpt:encoded"),
      postDate: extractTag(itemXml, "wp:post_date"),
      postDateGmt: extractTag(itemXml, "wp:post_date_gmt"),
      commentStatus: extractTag(itemXml, "wp:comment_status") || "open",
      pingStatus: extractTag(itemXml, "wp:ping_status") || "open",
      slug: extractTag(itemXml, "wp:post_name"),
      status: extractTag(itemXml, "wp:status") || "publish",
      parentId: parseIntOr(extractTag(itemXml, "wp:post_parent"), 0),
      menuOrder: parseIntOr(extractTag(itemXml, "wp:menu_order"), 0),
      postType: extractTag(itemXml, "wp:post_type") || "post",
      postPassword: extractTag(itemXml, "wp:post_password"),
      terms: itemTerms,
      meta,
      comments
    }
  })

  return {
    title,
    link,
    description,
    language,
    baseSiteUrl,
    baseBlogUrl,
    authors,
    categories,
    tags,
    terms,
    items
  }
}

export const exportWxr = (doc: WxrDocument): string => {
  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8" ?>`,
    `<rss version="2.0"`,
    `  xmlns:excerpt="http://wordpress.org/export/1.2/excerpt/"`,
    `  xmlns:content="http://purl.org/rss/1.0/modules/content/"`,
    `  xmlns:wfw="http://wellformedweb.org/CommentAPI/"`,
    `  xmlns:dc="http://purl.org/dc/elements/1.1/"`,
    `  xmlns:wp="http://wordpress.org/export/1.2/"`,
    `>`,
    `<channel>`,
    `  <title>${escapeHtml(doc.title)}</title>`,
    `  <link>${escapeHtml(doc.link)}</link>`,
    `  <description>${escapeHtml(doc.description)}</description>`,
    `  <pubDate>${new Date().toUTCString()}</pubDate>`,
    `  <language>${escapeHtml(doc.language || "en-US")}</language>`,
    `  <wp:wxr_version>1.2</wp:wxr_version>`,
    `  <wp:base_site_url>${escapeHtml(doc.baseSiteUrl || doc.link)}</wp:base_site_url>`,
    `  <wp:base_blog_url>${escapeHtml(doc.baseBlogUrl || doc.link)}</wp:base_blog_url>`,
    `  <generator>Fumi/${FUMI_ENGINE_VERSION}</generator>`
  ]

  for (const a of doc.authors) {
    lines.push(
      `  <wp:author>`,
      `    <wp:author_id>${a.id}</wp:author_id>`,
      `    <wp:author_login>${cdata(a.login)}</wp:author_login>`,
      `    <wp:author_email>${cdata(a.email)}</wp:author_email>`,
      `    <wp:author_display_name>${cdata(a.displayName)}</wp:author_display_name>`,
      `  </wp:author>`
    )
  }

  for (const c of doc.categories) {
    lines.push(
      `  <wp:category>`,
      `    <wp:term_id>${c.termId}</wp:term_id>`,
      `    <wp:category_nicename>${cdata(c.slug)}</wp:category_nicename>`,
      `    <wp:category_parent>${cdata(c.parentSlug)}</wp:category_parent>`,
      `    <wp:cat_name>${cdata(c.name)}</wp:cat_name>`,
      `    <wp:category_description>${cdata(c.description)}</wp:category_description>`,
      `  </wp:category>`
    )
  }

  for (const t of doc.tags) {
    lines.push(
      `  <wp:tag>`,
      `    <wp:term_id>${t.termId}</wp:term_id>`,
      `    <wp:tag_slug>${cdata(t.slug)}</wp:tag_slug>`,
      `    <wp:tag_name>${cdata(t.name)}</wp:tag_name>`,
      `    <wp:tag_description>${cdata(t.description)}</wp:tag_description>`,
      `  </wp:tag>`
    )
  }

  for (const t of doc.terms) {
    lines.push(
      `  <wp:term>`,
      `    <wp:term_id>${t.termId}</wp:term_id>`,
      `    <wp:term_taxonomy>${cdata(t.taxonomy)}</wp:term_taxonomy>`,
      `    <wp:term_slug>${cdata(t.slug)}</wp:term_slug>`,
      `    <wp:term_parent>${cdata(t.parentSlug)}</wp:term_parent>`,
      `    <wp:term_name>${cdata(t.name)}</wp:term_name>`,
      `    <wp:term_description>${cdata(t.description)}</wp:term_description>`,
      `  </wp:term>`
    )
  }

  for (const item of doc.items) {
    lines.push(
      `  <item>`,
      `    <title>${cdata(item.title)}</title>`,
      `    <link>${escapeHtml(item.link)}</link>`,
      `    <dc:creator>${cdata(item.creator)}</dc:creator>`,
      `    <guid isPermaLink="false">${escapeHtml(item.guid || item.link)}</guid>`,
      `    <content:encoded>${cdata(item.content)}</content:encoded>`,
      `    <excerpt:encoded>${cdata(item.excerpt)}</excerpt:encoded>`,
      `    <wp:post_id>${item.id}</wp:post_id>`,
      `    <wp:post_date>${cdata(item.postDate)}</wp:post_date>`,
      `    <wp:post_date_gmt>${cdata(item.postDateGmt)}</wp:post_date_gmt>`,
      `    <wp:comment_status>${cdata(item.commentStatus)}</wp:comment_status>`,
      `    <wp:ping_status>${cdata(item.pingStatus)}</wp:ping_status>`,
      `    <wp:post_name>${cdata(item.slug)}</wp:post_name>`,
      `    <wp:status>${cdata(item.status)}</wp:status>`,
      `    <wp:post_parent>${item.parentId}</wp:post_parent>`,
      `    <wp:menu_order>${item.menuOrder}</wp:menu_order>`,
      `    <wp:post_type>${cdata(item.postType)}</wp:post_type>`,
      `    <wp:post_password>${cdata(item.postPassword)}</wp:post_password>`
    )

    for (const term of item.terms) {
      lines.push(
        `    <category domain="${escapeHtml(term.taxonomy)}" nicename="${escapeHtml(term.slug)}">${cdata(term.name)}</category>`
      )
    }

    for (const meta of item.meta) {
      lines.push(
        `    <wp:postmeta>`,
        `      <wp:meta_key>${cdata(meta.key)}</wp:meta_key>`,
        `      <wp:meta_value>${cdata(meta.value)}</wp:meta_value>`,
        `    </wp:postmeta>`
      )
    }

    for (const c of item.comments) {
      lines.push(
        `    <wp:comment>`,
        `      <wp:comment_id>${c.id}</wp:comment_id>`,
        `      <wp:comment_author>${cdata(c.author)}</wp:comment_author>`,
        `      <wp:comment_author_email>${cdata(c.authorEmail)}</wp:comment_author_email>`,
        `      <wp:comment_author_url>${cdata(c.authorUrl)}</wp:comment_author_url>`,
        `      <wp:comment_date>${cdata(c.date)}</wp:comment_date>`,
        `      <wp:comment_date_gmt>${cdata(c.dateGmt)}</wp:comment_date_gmt>`,
        `      <wp:comment_content>${cdata(c.content)}</wp:comment_content>`,
        `      <wp:comment_approved>${cdata(c.approved)}</wp:comment_approved>`,
        `      <wp:comment_parent>${c.parent}</wp:comment_parent>`,
        `    </wp:comment>`
      )
    }

    lines.push(`  </item>`)
  }

  lines.push(`</channel>`, `</rss>`)
  return lines.join("\n")
}

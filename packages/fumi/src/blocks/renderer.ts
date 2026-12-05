/**
 * Dynamic `core/*` Gutenberg Block SSR Renderer.
 *
 * Supports all WordPress 7.1.5 core blocks including layout/style supports,
 * template parts, query loops, post meta blocks, navigation, search, latest posts,
 * comments, cover, columns, buttons, separator, spacer, and custom blocks.
 */
import { escapeAttr, escapeHtml, escUrl, isRecord } from "../ports.ts"
import { makeExcerpt, parseBlocks, stripHtmlTags, wpautop, type ParsedBlock } from "./parser.ts"

export interface RenderSiteInfo {
  readonly title: string
  readonly tagline: string
  readonly siteUrl: string
  readonly dateFormat?: string
  readonly postsPerPage?: number
  readonly navigation?: ReadonlyArray<{ readonly label: string; readonly url: string }>
}

export interface RenderPostItem {
  readonly id: number
  readonly slug: string
  readonly title: string
  readonly content: string
  readonly excerpt: string
  readonly type: string
  readonly status: string
  readonly date: string
  readonly modified: string
  readonly permalink: string
  readonly authorName?: string
  readonly authorUrl?: string
  readonly featuredImageUrl?: string | null
  readonly featuredImageAlt?: string | null
  readonly categories?: ReadonlyArray<{ readonly name: string; readonly slug: string; readonly url: string }>
  readonly tags?: ReadonlyArray<{ readonly name: string; readonly slug: string; readonly url: string }>
  readonly termsByTaxonomy?: Readonly<
    Record<string, ReadonlyArray<{ readonly name: string; readonly slug: string; readonly url: string }>>
  >
}

export interface RenderCommentItem {
  readonly id: string
  readonly parentId: string | null
  readonly authorName: string
  readonly authorUrl: string | null
  readonly contentHtml: string
  readonly createdAt: string
}

export interface BlockRenderProvider {
  readonly site: RenderSiteInfo
  readonly queryPosts?: (opts: {
    readonly postType?: string
    readonly perPage?: number
    readonly page?: number
    readonly search?: string
    readonly categorySlug?: string
    readonly tagSlug?: string
    readonly order?: "asc" | "desc"
  }) => Promise<{ readonly posts: ReadonlyArray<RenderPostItem>; readonly total: number; readonly totalPages: number; readonly page: number }>
  readonly getTemplatePart?: (slug: string) => Promise<string | null>
  readonly getPattern?: (slug: string) => Promise<string | null>
  readonly getCommentsForPost?: (postId: number) => Promise<ReadonlyArray<RenderCommentItem>>
  readonly applyContentFilter?: (html: string, post: RenderPostItem | null) => Promise<string>
  readonly applyTitleFilter?: (title: string, post: RenderPostItem | null) => Promise<string>
}

export interface BlockRenderContext {
  readonly post?: RenderPostItem | null
  readonly posts?: ReadonlyArray<RenderPostItem>
  readonly page?: number
  readonly totalPages?: number
  readonly archiveTitle?: string
  readonly searchQuery?: string
  readonly basePath?: string
  readonly renderingPostIds?: Set<number>
  readonly renderingParts?: Set<string>
}

const asStr = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback)
const asNum = (v: unknown, fallback: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : fallback
const asBool = (v: unknown, fallback = false): boolean => (typeof v === "boolean" ? v : fallback)

const resolveWpVar = (raw: string): string => {
  const trimmed = raw.trim()
  if (trimmed.startsWith("var:")) {
    const parts = trimmed.slice(4).split("|").map((p) => p.toLowerCase().replace(/[^a-z0-9-]/g, "-"))
    return `var(--wp--${parts.join("--")})`
  }
  return trimmed
}

const buildSupportAttrs = (
  attrs: Readonly<Record<string, unknown>>
): { readonly classes: ReadonlyArray<string>; readonly styles: ReadonlyArray<string> } => {
  const classes: string[] = []
  const styles: string[] = []

  const align = asStr(attrs["align"])
  if (align) classes.push(`align${align}`)

  const textAlign = asStr(attrs["textAlign"])
  if (textAlign) classes.push(`has-text-align-${textAlign}`)

  const textColor = asStr(attrs["textColor"])
  if (textColor) {
    classes.push(`has-${textColor}-color`, "has-text-color")
  }

  const backgroundColor = asStr(attrs["backgroundColor"])
  if (backgroundColor) {
    classes.push(`has-${backgroundColor}-background-color`, "has-background")
  }

  const fontSize = asStr(attrs["fontSize"])
  if (fontSize) {
    classes.push(`has-${fontSize}-font-size`)
  }

  const className = asStr(attrs["className"])
  if (className) {
    for (const cls of className.split(/\s+/).filter(Boolean)) {
      classes.push(cls)
    }
  }

  const layout = isRecord(attrs["layout"]) ? attrs["layout"] : null
  if (layout) {
    const type = asStr(layout["type"])
    if (type === "flex") {
      classes.push("is-layout-flex")
      const justify = asStr(layout["justifyContent"])
      if (justify) classes.push(`is-content-justification-${justify}`)
      const orientation = asStr(layout["orientation"])
      if (orientation === "vertical") classes.push("is-vertical")
    } else if (type === "constrained") {
      classes.push("is-layout-constrained")
    } else if (type === "grid") {
      classes.push("is-layout-grid")
    } else if (type === "flow") {
      classes.push("is-layout-flow")
    }
  }

  const styleObj = isRecord(attrs["style"]) ? attrs["style"] : null
  if (styleObj) {
    const color = isRecord(styleObj["color"]) ? styleObj["color"] : null
    if (color) {
      if (typeof color["text"] === "string") styles.push(`color:${resolveWpVar(color["text"])}`)
      if (typeof color["background"] === "string")
        styles.push(`background-color:${resolveWpVar(color["background"])}`)
    }
    const spacing = isRecord(styleObj["spacing"]) ? styleObj["spacing"] : null
    if (spacing) {
      const padding = isRecord(spacing["padding"]) ? spacing["padding"] : null
      if (padding) {
        for (const side of ["top", "right", "bottom", "left"] as const) {
          if (typeof padding[side] === "string") {
            styles.push(`padding-${side}:${resolveWpVar(padding[side])}`)
          }
        }
      }
      const margin = isRecord(spacing["margin"]) ? spacing["margin"] : null
      if (margin) {
        for (const side of ["top", "right", "bottom", "left"] as const) {
          if (typeof margin[side] === "string") {
            styles.push(`margin-${side}:${resolveWpVar(margin[side])}`)
          }
        }
      }
      if (typeof spacing["blockGap"] === "string") {
        styles.push(`gap:${resolveWpVar(spacing["blockGap"])}`)
      }
    }
    const typography = isRecord(styleObj["typography"]) ? styleObj["typography"] : null
    if (typography) {
      if (typeof typography["fontSize"] === "string")
        styles.push(`font-size:${resolveWpVar(typography["fontSize"])}`)
      if (typeof typography["lineHeight"] === "string" || typeof typography["lineHeight"] === "number")
        styles.push(`line-height:${String(typography["lineHeight"])}`)
      if (typeof typography["fontWeight"] === "string")
        styles.push(`font-weight:${typography["fontWeight"]}`)
    }
    const border = isRecord(styleObj["border"]) ? styleObj["border"] : null
    if (border) {
      if (typeof border["radius"] === "string") styles.push(`border-radius:${resolveWpVar(border["radius"])}`)
      if (typeof border["width"] === "string") styles.push(`border-width:${border["width"]}`)
      if (typeof border["color"] === "string") styles.push(`border-color:${resolveWpVar(border["color"])}`)
    }
  }

  return { classes, styles }
}

const injectWrapperSupports = (
  html: string,
  extraClasses: ReadonlyArray<string>,
  extraStyles: ReadonlyArray<string>
): string => {
  if (extraClasses.length === 0 && extraStyles.length === 0) return html
  const tagMatch = html.match(/<([a-zA-Z][a-zA-Z0-9:-]*)(\s[^<>]*?)?(\s*\/?)>/)
  if (!tagMatch || tagMatch.index === undefined) return html

  const tagName = tagMatch[1]!
  let rawAttrs = tagMatch[2] ?? ""
  const closing = tagMatch[3] ?? ""

  if (extraClasses.length > 0) {
    const classRe = /\bclass\s*=\s*"([^"]*)"/i
    const cm = rawAttrs.match(classRe)
    if (cm) {
      const merged = [...new Set([...cm[1]!.split(/\s+/).filter(Boolean), ...extraClasses])].join(" ")
      rawAttrs = rawAttrs.replace(classRe, `class="${escapeAttr(merged)}"`)
    } else {
      rawAttrs += ` class="${escapeAttr([...new Set(extraClasses)].join(" "))}"`
    }
  }

  if (extraStyles.length > 0) {
    const styleRe = /\bstyle\s*=\s*"([^"]*)"/i
    const sm = rawAttrs.match(styleRe)
    const added = extraStyles.join(";")
    if (sm) {
      const existing = sm[1]!.trim()
      const sep = existing && !existing.endsWith(";") ? ";" : ""
      rawAttrs = rawAttrs.replace(styleRe, `style="${escapeAttr(`${existing}${sep}${added}`)}"`)
    } else {
      rawAttrs += ` style="${escapeAttr(added)}"`
    }
  }

  return `${html.slice(0, tagMatch.index)}<${tagName}${rawAttrs}${closing}>${html.slice(tagMatch.index + tagMatch[0].length)}`
}

const formatDisplayDate = (raw: string): string => {
  if (!raw || raw.startsWith("0000-00-00")) return ""
  const d = new Date(raw.includes("T") ? raw : `${raw.replace(" ", "T")}Z`)
  if (Number.isNaN(d.getTime())) return raw
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" })
}

const renderInnerContent = async (
  block: ParsedBlock,
  ctx: BlockRenderContext,
  provider: BlockRenderProvider
): Promise<string> => {
  let childIdx = 0
  const parts: string[] = []
  for (const chunk of block.innerContent) {
    if (chunk === null) {
      const child = block.innerBlocks[childIdx++]
      if (child) parts.push(await renderBlock(child, ctx, provider))
    } else {
      parts.push(chunk)
    }
  }
  return parts.join("")
}

const renderBlockList = async (
  blocks: ReadonlyArray<ParsedBlock>,
  ctx: BlockRenderContext,
  provider: BlockRenderProvider
): Promise<string> => {
  const parts: string[] = []
  for (const b of blocks) {
    parts.push(await renderBlock(b, ctx, provider))
  }
  return parts.join("")
}

export const renderBlocksMarkup = async (
  markup: string,
  ctx: BlockRenderContext,
  provider: BlockRenderProvider
): Promise<string> => {
  if (!markup) return ""
  if (!markup.includes("<!-- wp:")) {
    return wpautop(markup)
  }
  const parsed = parseBlocks(markup)
  return renderBlockList(parsed, ctx, provider)
}

export const renderBlock = async (
  block: ParsedBlock,
  ctx: BlockRenderContext,
  provider: BlockRenderProvider
): Promise<string> => {
  if (!block.blockName) {
    return block.innerHTML
  }

  const attrs = block.attrs
  const post = ctx.post ?? null
  const supports = buildSupportAttrs(attrs)
  let html = ""

  switch (block.blockName) {
    case "core/paragraph": {
      const inner = block.innerHTML.trim()
      if (inner.startsWith("<p")) {
        html = inner
      } else {
        const content = asStr(attrs["content"], inner)
        html = `<p>${content}</p>`
      }
      break
    }

    case "core/heading": {
      const inner = block.innerHTML.trim()
      if (/^<h[1-6]\b/i.test(inner)) {
        html = inner
      } else {
        const level = Math.max(1, Math.min(6, asNum(attrs["level"], 2)))
        const content = asStr(attrs["content"], inner)
        html = `<h${level} class="wp-block-heading">${content}</h${level}>`
      }
      break
    }

    case "core/image": {
      const inner = block.innerHTML.trim()
      if (inner) {
        html = inner
      } else {
        const url = escUrl(asStr(attrs["url"]))
        const alt = escapeAttr(asStr(attrs["alt"]))
        const caption = asStr(attrs["caption"])
        html = url
          ? `<figure class="wp-block-image"><img src="${url}" alt="${alt}" loading="lazy"/>${
              caption ? `<figcaption class="wp-element-caption">${escapeHtml(caption)}</figcaption>` : ""
            }</figure>`
          : ""
      }
      break
    }

    case "core/list": {
      if (block.innerBlocks.length > 0) {
        const ordered = asBool(attrs["ordered"], false)
        const tag = ordered ? "ol" : "ul"
        const inner = await renderBlockList(block.innerBlocks, ctx, provider)
        html = `<${tag} class="wp-block-list">${inner}</${tag}>`
      } else {
        html = block.innerHTML.trim() || `<ul class="wp-block-list"></ul>`
      }
      break
    }

    case "core/list-item": {
      html = block.innerBlocks.length > 0 ? await renderInnerContent(block, ctx, provider) : block.innerHTML
      break
    }

    case "core/quote": {
      if (block.innerBlocks.length > 0) {
        const inner = await renderBlockList(block.innerBlocks, ctx, provider)
        const citation = asStr(attrs["citation"])
        html = `<blockquote class="wp-block-quote">${inner}${citation ? `<cite>${escapeHtml(citation)}</cite>` : ""}</blockquote>`
      } else {
        html = block.innerHTML.trim()
      }
      break
    }

    case "core/code": {
      const inner = block.innerHTML.trim()
      if (inner) {
        html = inner
      } else {
        const content = asStr(attrs["content"])
        html = `<pre class="wp-block-code"><code>${escapeHtml(content)}</code></pre>`
      }
      break
    }

    case "core/preformatted":
    case "core/html": {
      html = block.innerHTML
      break
    }

    case "core/columns": {
      const inner =
        block.innerBlocks.length > 0
          ? await renderBlockList(block.innerBlocks, ctx, provider)
          : block.innerHTML
      html = `<div class="wp-block-columns">${inner}</div>`
      break
    }

    case "core/column": {
      const inner =
        block.innerBlocks.length > 0
          ? await renderBlockList(block.innerBlocks, ctx, provider)
          : block.innerHTML
      const width = asStr(attrs["width"])
      const styleAttr = width ? ` style="flex-basis:${escapeAttr(width)}"` : ""
      html = `<div class="wp-block-column"${styleAttr}>${inner}</div>`
      break
    }

    case "core/group": {
      const tagName = asStr(attrs["tagName"], "div")
      const safeTag = ["div", "section", "article", "aside", "header", "footer", "main", "nav"].includes(tagName)
        ? tagName
        : "div"
      const inner =
        block.innerBlocks.length > 0
          ? await renderBlockList(block.innerBlocks, ctx, provider)
          : block.innerHTML
      html = `<${safeTag} class="wp-block-group">${inner}</${safeTag}>`
      break
    }

    case "core/cover": {
      const url = escUrl(asStr(attrs["url"]))
      const dimRatio = asNum(attrs["dimRatio"], 50)
      const overlayColor = asStr(attrs["overlayColor"])
      const customOverlay = asStr(attrs["customOverlayColor"])
      const minHeight = asNum(attrs["minHeight"], 0)
      const minHeightUnit = asStr(attrs["minHeightUnit"], "px")
      const inner =
        block.innerBlocks.length > 0
          ? await renderBlockList(block.innerBlocks, ctx, provider)
          : block.innerHTML
      const overlayClass = overlayColor ? ` has-${overlayColor}-background-color` : ""
      const overlayStyle = customOverlay
        ? `background-color:${escapeAttr(customOverlay)};opacity:${dimRatio / 100};`
        : `opacity:${dimRatio / 100};`
      const coverStyle = minHeight > 0 ? `min-height:${minHeight}${escapeAttr(minHeightUnit)};` : ""
      html = `<div class="wp-block-cover"${coverStyle ? ` style="${coverStyle}"` : ""}><span aria-hidden="true" class="wp-block-cover__background has-background-dim-${dimRatio} has-background-dim${overlayClass}" style="${overlayStyle}"></span>${
        url ? `<img class="wp-block-cover__image-background" src="${url}" alt=""/>` : ""
      }<div class="wp-block-cover__inner-container">${inner}</div></div>`
      break
    }

    case "core/site-title": {
      const level = asNum(attrs["level"], 1)
      const tag = level >= 1 && level <= 6 ? `h${level}` : "p"
      const isLink = asBool(attrs["isLink"], true)
      const title = escapeHtml(provider.site.title || "Fumi Site")
      const home = escUrl(provider.site.siteUrl || "/")
      const inner = isLink ? `<a href="${home}" rel="home">${title}</a>` : title
      html = `<${tag} class="wp-block-site-title">${inner}</${tag}>`
      break
    }

    case "core/site-tagline": {
      const tagline = provider.site.tagline
      if (!tagline) return ""
      html = `<p class="wp-block-site-tagline">${escapeHtml(tagline)}</p>`
      break
    }

    case "core/navigation": {
      let inner = ""
      if (block.innerBlocks.length > 0) {
        inner = await renderBlockList(block.innerBlocks, ctx, provider)
      } else if (provider.site.navigation && provider.site.navigation.length > 0) {
        inner = provider.site.navigation
          .map(
            (item) =>
              `<li class="wp-block-navigation-item"><a class="wp-block-navigation-item__content" href="${escUrl(item.url)}"><span class="wp-block-navigation-item__label">${escapeHtml(item.label)}</span></a></li>`
          )
          .join("")
      } else {
        inner = `<li class="wp-block-navigation-item"><a class="wp-block-navigation-item__content" href="/">Home</a></li>`
      }
      html = `<nav class="wp-block-navigation" aria-label="Navigation"><ul class="wp-block-navigation__container">${inner}</ul></nav>`
      break
    }

    case "core/navigation-link": {
      const label = asStr(attrs["label"], "Link")
      const url = escUrl(asStr(attrs["url"], "#"))
      html = `<li class="wp-block-navigation-item wp-block-navigation-link"><a class="wp-block-navigation-item__content" href="${url}"><span class="wp-block-navigation-item__label">${escapeHtml(label)}</span></a></li>`
      break
    }

    case "core/query": {
      const queryAttr = isRecord(attrs["query"]) ? attrs["query"] : {}
      const inherit = asBool(queryAttr["inherit"], false)
      let posts = ctx.posts ?? []
      let page = ctx.page ?? 1
      let totalPages = ctx.totalPages ?? 1

      if (!inherit && provider.queryPosts) {
        const res = await provider.queryPosts({
          postType: asStr(queryAttr["postType"], "post"),
          perPage: asNum(queryAttr["perPage"], provider.site.postsPerPage ?? 10),
          page: 1,
          order: asStr(queryAttr["order"], "desc").toLowerCase() === "asc" ? "asc" : "desc"
        })
        posts = res.posts
        page = res.page
        totalPages = res.totalPages
      }

      const nextCtx: BlockRenderContext = { ...ctx, posts, page, totalPages }
      const inner = await renderBlockList(block.innerBlocks, nextCtx, provider)
      html = `<div class="wp-block-query">${inner}</div>`
      break
    }

    case "core/post-template": {
      const posts = ctx.posts ?? []
      if (posts.length === 0) return ""
      const items: string[] = []
      for (const itemPost of posts) {
        const itemCtx: BlockRenderContext = { ...ctx, post: itemPost }
        const inner = await renderBlockList(block.innerBlocks, itemCtx, provider)
        items.push(`<li class="wp-block-post post-${itemPost.id} type-${escapeAttr(itemPost.type)}">${inner}</li>`)
      }
      html = `<ul class="wp-block-post-template">${items.join("")}</ul>`
      break
    }

    case "core/query-no-results": {
      const posts = ctx.posts ?? []
      if (posts.length > 0) return ""
      const inner = await renderBlockList(block.innerBlocks, ctx, provider)
      html = `<div class="wp-block-query-no-results">${inner}</div>`
      break
    }

    case "core/query-pagination": {
      if ((ctx.totalPages ?? 1) <= 1) return ""
      const inner = await renderBlockList(block.innerBlocks, ctx, provider)
      html = `<nav class="wp-block-query-pagination" aria-label="Pagination">${inner}</nav>`
      break
    }

    case "core/query-pagination-previous": {
      const page = ctx.page ?? 1
      if (page <= 1) return ""
      const label = asStr(attrs["label"], "Previous Page")
      const base = (ctx.basePath ?? "/").replace(/\/+$/, "")
      const href = page - 1 <= 1 ? `${base}/` : `${base}/page/${page - 1}/`
      html = `<a href="${escUrl(href)}" class="wp-block-query-pagination-previous">${escapeHtml(label)}</a>`
      break
    }

    case "core/query-pagination-next": {
      const page = ctx.page ?? 1
      const total = ctx.totalPages ?? 1
      if (page >= total) return ""
      const label = asStr(attrs["label"], "Next Page")
      const base = (ctx.basePath ?? "/").replace(/\/+$/, "")
      const href = `${base}/page/${page + 1}/`
      html = `<a href="${escUrl(href)}" class="wp-block-query-pagination-next">${escapeHtml(label)}</a>`
      break
    }

    case "core/query-pagination-numbers": {
      const page = ctx.page ?? 1
      const total = ctx.totalPages ?? 1
      if (total <= 1) return ""
      const base = (ctx.basePath ?? "/").replace(/\/+$/, "")
      const nums: string[] = []
      for (let p = 1; p <= total; p++) {
        if (p === page) {
          nums.push(`<span aria-current="page" class="page-numbers current">${p}</span>`)
        } else {
          const href = p === 1 ? `${base}/` : `${base}/page/${p}/`
          nums.push(`<a class="page-numbers" href="${escUrl(href)}">${p}</a>`)
        }
      }
      html = `<div class="wp-block-query-pagination-numbers">${nums.join("")}</div>`
      break
    }

    case "core/query-title": {
      const type = asStr(attrs["type"], "archive")
      const level = Math.max(1, Math.min(6, asNum(attrs["level"], 1)))
      const titleText =
        type === "search"
          ? ctx.searchQuery
            ? `Search results for: "${ctx.searchQuery}"`
            : "Search results"
          : ctx.archiveTitle ?? provider.site.title
      html = `<h${level} class="wp-block-query-title">${escapeHtml(titleText)}</h${level}>`
      break
    }

    case "core/post-title": {
      if (!post) return ""
      const level = Math.max(0, Math.min(6, asNum(attrs["level"], 2)))
      const tag = level === 0 ? "p" : `h${level}`
      const isLink = asBool(attrs["isLink"], false)
      const filteredTitle = provider.applyTitleFilter
        ? await provider.applyTitleFilter(post.title, post)
        : post.title
      const titleEsc = escapeHtml(filteredTitle || "(no title)")
      const inner = isLink ? `<a href="${escUrl(post.permalink)}">${titleEsc}</a>` : titleEsc
      html = `<${tag} class="wp-block-post-title">${inner}</${tag}>`
      break
    }

    case "core/post-content": {
      if (!post) return ""
      const guard = ctx.renderingPostIds ?? new Set<number>()
      if (guard.has(post.id)) return ""
      guard.add(post.id)
      const nextCtx: BlockRenderContext = { ...ctx, renderingPostIds: guard }
      let rendered = await renderBlocksMarkup(post.content, nextCtx, provider)
      if (provider.applyContentFilter) {
        rendered = await provider.applyContentFilter(rendered, post)
      }
      guard.delete(post.id)
      html = `<div class="entry-content wp-block-post-content">${rendered}</div>`
      break
    }

    case "core/post-excerpt": {
      if (!post) return ""
      const maxWords = asNum(attrs["excerptLength"], 55)
      const text = post.excerpt.trim()
        ? escapeHtml(stripHtmlTags(post.excerpt))
        : makeExcerpt(post.content, maxWords)
      const moreText = asStr(attrs["moreText"])
      const moreLink = moreText
        ? `<p class="wp-block-post-excerpt__more-text"><a class="wp-block-post-excerpt__more-link" href="${escUrl(post.permalink)}">${escapeHtml(moreText)}</a></p>`
        : ""
      html = `<div class="wp-block-post-excerpt"><p class="wp-block-post-excerpt__excerpt">${text}</p>${moreLink}</div>`
      break
    }

    case "core/post-date": {
      if (!post) return ""
      const useModified = asStr(attrs["displayType"], "date") === "modified"
      const dateStr = useModified ? post.modified : post.date
      const display = formatDisplayDate(dateStr)
      const isLink = asBool(attrs["isLink"], false)
      const timeEl = `<time datetime="${escapeAttr(dateStr)}">${escapeHtml(display)}</time>`
      const inner = isLink ? `<a href="${escUrl(post.permalink)}">${timeEl}</a>` : timeEl
      html = `<div class="wp-block-post-date">${inner}</div>`
      break
    }

    case "core/post-featured-image": {
      if (!post || !post.featuredImageUrl) return ""
      const isLink = asBool(attrs["isLink"], false)
      const img = `<img src="${escUrl(post.featuredImageUrl)}" alt="${escapeAttr(post.featuredImageAlt ?? post.title)}" class="wp-post-image" loading="lazy"/>`
      const inner = isLink ? `<a href="${escUrl(post.permalink)}">${img}</a>` : img
      html = `<figure class="wp-block-post-featured-image">${inner}</figure>`
      break
    }

    case "core/post-terms": {
      if (!post) return ""
      const termTax = asStr(attrs["term"], "category")
      const separator = asStr(attrs["separator"], ", ")
      const terms =
        termTax === "category"
          ? post.categories ?? post.termsByTaxonomy?.["category"] ?? []
          : termTax === "post_tag"
            ? post.tags ?? post.termsByTaxonomy?.["post_tag"] ?? []
            : post.termsByTaxonomy?.[termTax] ?? []
      if (terms.length === 0) return ""
      const links = terms
        .map((t) => `<a href="${escUrl(t.url)}" rel="tag">${escapeHtml(t.name)}</a>`)
        .join(`<span class="wp-block-post-terms__separator">${escapeHtml(separator)}</span>`)
      html = `<div class="taxonomy-${escapeAttr(termTax)} wp-block-post-terms">${links}</div>`
      break
    }

    case "core/post-author":
    case "core/post-author-name": {
      if (!post || !post.authorName) return ""
      const inner = post.authorUrl
        ? `<a href="${escUrl(post.authorUrl)}">${escapeHtml(post.authorName)}</a>`
        : escapeHtml(post.authorName)
      html = `<div class="wp-block-post-author-name">${inner}</div>`
      break
    }

    case "core/template-part": {
      const slug = asStr(attrs["slug"])
      if (!slug || !provider.getTemplatePart) return ""
      const guard = ctx.renderingParts ?? new Set<string>()
      const key = `part:${slug}`
      if (guard.has(key)) return ""
      guard.add(key)
      const partMarkup = await provider.getTemplatePart(slug)
      const tagName =
        asStr(attrs["tagName"]) ||
        (slug.includes("header") ? "header" : slug.includes("footer") ? "footer" : "div")
      const inner = partMarkup
        ? await renderBlocksMarkup(partMarkup, { ...ctx, renderingParts: guard }, provider)
        : ""
      guard.delete(key)
      html = `<${tagName} class="wp-block-template-part">${inner}</${tagName}>`
      break
    }

    case "core/pattern": {
      const slug = asStr(attrs["slug"])
      if (!slug || !provider.getPattern) return ""
      const guard = ctx.renderingParts ?? new Set<string>()
      const key = `pattern:${slug}`
      if (guard.has(key)) return ""
      guard.add(key)
      const patternMarkup = await provider.getPattern(slug)
      html = patternMarkup
        ? await renderBlocksMarkup(patternMarkup, { ...ctx, renderingParts: guard }, provider)
        : ""
      guard.delete(key)
      return html
    }

    case "core/search": {
      const label = asStr(attrs["label"], "Search")
      const placeholder = asStr(attrs["placeholder"], "Search...")
      const buttonText = asStr(attrs["buttonText"], "Search")
      const action = escUrl(`${provider.site.siteUrl.replace(/\/+$/, "")}/`)
      html = `<form role="search" method="get" action="${action}" class="wp-block-search"><label class="wp-block-search__label" for="wp-block-search__input-1">${escapeHtml(label)}</label><div class="wp-block-search__inside-wrapper"><input class="wp-block-search__input" id="wp-block-search__input-1" placeholder="${escapeAttr(placeholder)}" type="search" name="s" value="${escapeAttr(ctx.searchQuery ?? "")}" required/><button aria-label="${escapeAttr(buttonText)}" class="wp-block-search__button wp-element-button" type="submit">${escapeHtml(buttonText)}</button></div></form>`
      break
    }

    case "core/buttons": {
      const inner =
        block.innerBlocks.length > 0
          ? await renderBlockList(block.innerBlocks, ctx, provider)
          : block.innerHTML
      html = `<div class="wp-block-buttons">${inner}</div>`
      break
    }

    case "core/button": {
      const inner = block.innerHTML.trim()
      if (inner) {
        html = inner
      } else {
        const text = asStr(attrs["text"], "Button")
        const url = escUrl(asStr(attrs["url"], "#"))
        html = `<div class="wp-block-button"><a class="wp-block-button__link wp-element-button" href="${url}">${escapeHtml(text)}</a></div>`
      }
      break
    }

    case "core/separator": {
      html = block.innerHTML.trim() || `<hr class="wp-block-separator has-alpha-channel-opacity"/>`
      break
    }

    case "core/spacer": {
      const height = asStr(attrs["height"], "48px")
      html = `<div style="height:${escapeAttr(height)}" aria-hidden="true" class="wp-block-spacer"></div>`
      break
    }

    case "core/latest-posts": {
      const postsToShow = asNum(attrs["postsToShow"], 5)
      const displayPostDate = asBool(attrs["displayPostDate"], false)
      const displayPostContent = asBool(attrs["displayPostContent"], false)
      const res = provider.queryPosts
        ? await provider.queryPosts({ postType: "post", perPage: postsToShow, page: 1, order: "desc" })
        : { posts: ctx.posts?.slice(0, postsToShow) ?? [], total: 0, totalPages: 1, page: 1 }
      const items = res.posts
        .map((p) => {
          const dateHtml = displayPostDate
            ? `<time datetime="${escapeAttr(p.date)}" class="wp-block-latest-posts__post-date">${escapeHtml(formatDisplayDate(p.date))}</time>`
            : ""
          const excerptHtml = displayPostContent
            ? `<div class="wp-block-latest-posts__post-excerpt">${makeExcerpt(p.content, 35)}</div>`
            : ""
          return `<li><a class="wp-block-latest-posts__post-title" href="${escUrl(p.permalink)}">${escapeHtml(p.title)}</a>${dateHtml}${excerptHtml}</li>`
        })
        .join("")
      html = `<ul class="wp-block-latest-posts__list wp-block-latest-posts">${items}</ul>`
      break
    }

    case "core/comments": {
      if (!post) return ""
      const comments = provider.getCommentsForPost ? await provider.getCommentsForPost(post.id) : []
      const listHtml =
        comments.length > 0
          ? `<ol class="wp-block-comment-template">${comments
              .map(
                (c) =>
                  `<li id="comment-${escapeAttr(c.id)}" class="comment"><article class="comment-body"><header class="comment-meta"><strong class="comment-author">${escapeHtml(c.authorName)}</strong> <time datetime="${escapeAttr(c.createdAt)}">${escapeHtml(formatDisplayDate(c.createdAt))}</time></header><div class="comment-content">${c.contentHtml}</div></article></li>`
              )
              .join("")}</ol>`
          : `<p class="no-comments">No comments yet.</p>`
      html = `<section id="comments" class="wp-block-comments"><h2 class="wp-block-comments-title">${comments.length} ${comments.length === 1 ? "Comment" : "Comments"}</h2>${listHtml}</section>`
      break
    }

    case "core/social-links": {
      const inner =
        block.innerBlocks.length > 0
          ? await renderBlockList(block.innerBlocks, ctx, provider)
          : block.innerHTML
      html = `<ul class="wp-block-social-links">${inner}</ul>`
      break
    }

    case "core/social-link": {
      const service = asStr(attrs["service"], "link")
      const url = escUrl(asStr(attrs["url"], "#"))
      const label = asStr(attrs["label"], service)
      html = `<li class="wp-social-link wp-social-link-${escapeAttr(service)}"><a href="${url}" rel="noopener noreferrer">${escapeHtml(label)}</a></li>`
      break
    }

    case "core/embed": {
      const url = escUrl(asStr(attrs["url"]))
      html =
        block.innerHTML.trim() ||
        (url ? `<figure class="wp-block-embed"><div class="wp-block-embed__wrapper"><a href="${url}">${url}</a></div></figure>` : "")
      break
    }

    default: {
      if (block.innerBlocks.length > 0) {
        html = await renderInnerContent(block, ctx, provider)
      } else {
        html = block.innerHTML
      }
      break
    }
  }

  return injectWrapperSupports(html, supports.classes, supports.styles)
}

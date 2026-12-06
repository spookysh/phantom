import { escapeHtml } from "../types.ts"

export interface LexicalRenderOptions {
  readonly siteUrl?: string
}

export interface LexicalRenderResult {
  readonly html: string
  readonly errors: ReadonlyArray<string>
}

interface OptionalPhantomWasmModule {
  readonly render_lexical?: (lexical: string, siteUrl: string) => string
}

let cachedWasmModule: OptionalPhantomWasmModule | null | undefined = undefined

const tryLoadPhantomWasm = async (): Promise<OptionalPhantomWasmModule | null> => {
  if (cachedWasmModule !== undefined) return cachedWasmModule
  try {
    const dynamicPath = ["..", "..", "..", "..", "crates", "phantom-wasm", "pkg", "phantom_wasm.js"].join("/")
    const mod = (await import(/* @vite-ignore */ dynamicPath)) as OptionalPhantomWasmModule
    if (typeof mod?.render_lexical === "function") {
      cachedWasmModule = mod
      return mod
    }
  } catch {
    // Optional WASM package not built; fall back cleanly to pure-TS renderer.
  }
  cachedWasmModule = null
  return null
}

const FORMAT_BOLD = 1
const FORMAT_ITALIC = 2
const FORMAT_STRIKETHROUGH = 4
const FORMAT_UNDERLINE = 8
const FORMAT_CODE = 16
const FORMAT_SUBSCRIPT = 32
const FORMAT_SUPERSCRIPT = 64

const decodeBasicEntitiesForUrl = (raw: string): string =>
  raw.replace(/&(?:#x([0-9a-fA-F]+);?|#(\d+);?|(colon|tab|newline|amp);?)/gi, (_m, hex?: string, dec?: string, named?: string) => {
    if (hex) {
      const cp = Number.parseInt(hex, 16)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
    }
    if (dec) {
      const cp = Number.parseInt(dec, 10)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
    }
    switch (named?.toLowerCase()) {
      case "colon":
        return ":"
      case "tab":
        return "\t"
      case "newline":
        return "\n"
      case "amp":
        return "&"
      default:
        return ""
    }
  })

/** Returns true when a URL resolves (after entity decoding and control/whitespace stripping) to a dangerous scheme. */
export const isDangerousHref = (href: string): boolean => {
  const decoded = decodeBasicEntitiesForUrl(href)
  // Strip ASCII C0/C1 control chars and whitespace before scheme inspection (browsers ignore them inside schemes).
  const normalized = decoded.replace(/[\u0000-\u0020\u007f-\u009f]/g, "").toLowerCase()
  if (
    normalized.startsWith("javascript:") ||
    normalized.startsWith("vbscript:") ||
    normalized.startsWith("file:") ||
    normalized.startsWith("blob:")
  ) {
    return true
  }
  if (normalized.startsWith("data:")) {
    const rest = normalized.slice(5)
    const safeRaster =
      rest.startsWith("image/png;") ||
      rest.startsWith("image/png,") ||
      rest.startsWith("image/jpeg;") ||
      rest.startsWith("image/jpeg,") ||
      rest.startsWith("image/gif;") ||
      rest.startsWith("image/gif,") ||
      rest.startsWith("image/webp;") ||
      rest.startsWith("image/webp,")
    return !safeRaster
  }
  return false
}

export const sanitizeHref = (href: string): string => {
  const trimmed = href.trim()
  if (!trimmed) return ""
  if (isDangerousHref(trimmed)) return "#"
  return trimmed
}

const DROP_HTML_CONTENT_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "applet",
  "svg",
  "math",
  "template",
  "noscript",
  "textarea",
  "select",
  "button",
  "title",
  "xmp",
  "noembed",
  "noframes",
  "plaintext",
  "frameset",
  "frame",
  "portal",
  "dialog",
  "marquee"
])

const DROP_HTML_TAG_ONLY = new Set(["form", "input", "meta", "link", "base"])

const URL_HTML_ATTRS = new Set([
  "href",
  "src",
  "data",
  "cite",
  "action",
  "poster",
  "usemap",
  "dynsrc",
  "lowsrc",
  "longdesc",
  "background",
  "xlink:href",
  "ping",
  "srcset",
  "imagesrcset"
])

const isDangerousInlineStyle = (style: string): boolean => {
  const decoded = decodeBasicEntitiesForUrl(style)
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex: string) => {
      const cp = Number.parseInt(hex, 16)
      return cp > 0 && cp < 128 ? String.fromCharCode(cp) : ""
    })
    .replace(/\\([^\r\n\f0-9a-fA-F])/g, "$1")
    .toLowerCase()
  return (
    /url\s*\(/.test(decoded) ||
    /expression\s*\(/.test(decoded) ||
    /@import/.test(decoded) ||
    /-moz-binding/.test(decoded) ||
    /behavior\s*:/.test(decoded) ||
    /position\s*:\s*fixed/.test(decoded)
  )
}

/** Sanitizes untrusted or rich-text HTML fragments (Koenig card text fields, member comments) against XSS. */
export const sanitizeInlineHtml = (raw: string): string => {
  if (!raw) return ""
  const input = raw.replace(/\0/g, "")
  let out = ""
  let i = 0
  const n = input.length

  while (i < n) {
    const lt = input.indexOf("<", i)
    if (lt === -1) {
      out += input.slice(i)
      break
    }
    if (lt > i) out += input.slice(i, lt)

    if (input.startsWith("<!--", lt)) {
      const end = input.indexOf("-->", lt + 4)
      if (end === -1) break
      i = end + 3
      continue
    }
    if (input[lt + 1] === "!" || input[lt + 1] === "?") {
      const end = input.indexOf(">", lt + 2)
      if (end === -1) break
      i = end + 1
      continue
    }

    const isClose = input[lt + 1] === "/"
    let p = lt + (isClose ? 2 : 1)
    while (p < n && /[a-zA-Z0-9:-]/.test(input[p]!)) p++
    const tagLower = input.slice(lt + (isClose ? 2 : 1), p).toLowerCase()
    if (!tagLower) {
      out += "&lt;"
      i = lt + 1
      continue
    }

    // Find tag end `>` respecting quotes
    let gt = -1
    let quote = ""
    for (let q = p; q < n; q++) {
      const ch = input[q]!
      if (quote) {
        if (ch === quote) quote = ""
      } else if (ch === '"' || ch === "'") {
        quote = ch
      } else if (ch === ">") {
        gt = q
        break
      }
    }
    if (gt === -1) break

    if (DROP_HTML_CONTENT_TAGS.has(tagLower)) {
      if (!isClose) {
        const closeRe = new RegExp(`</${tagLower}\\s*>`, "i")
        const rest = input.slice(gt + 1)
        const m = closeRe.exec(rest)
        if (m) {
          i = gt + 1 + m.index + m[0].length
          continue
        }
        break
      }
      i = gt + 1
      continue
    }
    if (DROP_HTML_TAG_ONLY.has(tagLower)) {
      i = gt + 1
      continue
    }
    if (isClose) {
      out += `</${tagLower}>`
      i = gt + 1
      continue
    }

    const attrSlice = input.slice(p, gt)
    let cleanAttrs = ""
    let selfClosing = false
    let a = 0
    const an = attrSlice.length
    while (a < an) {
      while (a < an && /\s/.test(attrSlice[a]!)) a++
      if (a >= an) break
      if (attrSlice[a] === "/") {
        if (attrSlice.slice(a + 1).trim() === "") selfClosing = true
        a++
        continue
      }
      const ns = a
      while (a < an && !/[\s=/>]/.test(attrSlice[a]!)) a++
      const attrName = attrSlice.slice(ns, a).toLowerCase()
      while (a < an && /\s/.test(attrSlice[a]!)) a++
      let hasVal = false
      let attrVal = ""
      if (a < an && attrSlice[a] === "=") {
        hasVal = true
        a++
        while (a < an && /\s/.test(attrSlice[a]!)) a++
        if (a < an && (attrSlice[a] === '"' || attrSlice[a] === "'")) {
          const q = attrSlice[a]!
          a++
          const vs = a
          const endQ = attrSlice.indexOf(q, a)
          if (endQ === -1) {
            attrVal = attrSlice.slice(vs)
            a = an
          } else {
            attrVal = attrSlice.slice(vs, endQ)
            a = endQ + 1
          }
        } else {
          const vs = a
          while (a < an && !/[\s>]/.test(attrSlice[a]!)) a++
          attrVal = attrSlice.slice(vs, a)
        }
      }
      if (!/^[a-z][a-z0-9:_-]*$/.test(attrName)) continue
      if (
        attrName.startsWith("on") ||
        attrName === "srcdoc" ||
        attrName === "formaction" ||
        attrName === "autofocus"
      ) {
        continue
      }
      if (URL_HTML_ATTRS.has(attrName)) {
        if (!hasVal) continue
        if (attrName === "srcset" || attrName === "imagesrcset") {
          const bad = attrVal.split(",").some((part) => {
            const u = part.trim().split(/\s+/)[0] ?? ""
            return u.length > 0 && isDangerousHref(u)
          })
          if (bad) continue
        } else if (isDangerousHref(attrVal)) {
          continue
        }
      }
      if (attrName === "style" && isDangerousInlineStyle(attrVal)) continue
      cleanAttrs += hasVal ? ` ${attrName}="${escapeHtml(attrVal)}"` : ` ${attrName}`
    }
    out += selfClosing ? `<${tagLower}${cleanAttrs} />` : `<${tagLower}${cleanAttrs}>`
    i = gt + 1
  }
  return out
}

const renderMarkdownInline = (text: string): string => {
  let out = escapeHtml(text)
  out = out.replace(/`([^`]+)`/g, "<code>$1</code>")
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>")
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>")
  out = out.replace(/_([^_]+)_/g, "<em>$1</em>")
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>")
  out = out.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const safeUrl = escapeHtml(sanitizeHref(url))
    return `<a href="${safeUrl}">${label}</a>`
  })
  return out
}

export const renderSimpleMarkdown = (md: string): string => {
  const lines = md.replace(/\r\n/g, "\n").split("\n")
  const out: string[] = []
  let inCode = false
  let codeLang = ""
  let codeLines: string[] = []
  let listType: "ul" | "ol" | null = null

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`)
      listType = null
    }
  }

  for (const line of lines) {
    if (line.startsWith("```")) {
      closeList()
      if (!inCode) {
        inCode = true
        codeLang = line.slice(3).trim()
        codeLines = []
      } else {
        const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : ""
        out.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`)
        inCode = false
        codeLang = ""
        codeLines = []
      }
      continue
    }
    if (inCode) {
      codeLines.push(line)
      continue
    }
    const trimmed = line.trim()
    if (!trimmed) {
      closeList()
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      closeList()
      const level = heading[1]!.length
      out.push(`<h${level}>${renderMarkdownInline(heading[2]!)}</h${level}>`)
      continue
    }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList()
      out.push("<hr>")
      continue
    }
    if (trimmed.startsWith("> ")) {
      closeList()
      out.push(`<blockquote><p>${renderMarkdownInline(trimmed.slice(2))}</p></blockquote>`)
      continue
    }
    const ulMatch = /^[-*+]\s+(.*)$/.exec(trimmed)
    if (ulMatch) {
      if (listType !== "ul") {
        closeList()
        listType = "ul"
        out.push("<ul>")
      }
      out.push(`<li>${renderMarkdownInline(ulMatch[1]!)}</li>`)
      continue
    }
    const olMatch = /^\d+\.\s+(.*)$/.exec(trimmed)
    if (olMatch) {
      if (listType !== "ol") {
        closeList()
        listType = "ol"
        out.push("<ol>")
      }
      out.push(`<li>${renderMarkdownInline(olMatch[1]!)}</li>`)
      continue
    }
    closeList()
    out.push(`<p>${renderMarkdownInline(trimmed)}</p>`)
  }
  closeList()
  if (inCode) {
    const langAttr = codeLang ? ` class="language-${escapeHtml(codeLang)}"` : ""
    out.push(`<pre><code${langAttr}>${escapeHtml(codeLines.join("\n"))}</code></pre>`)
  }
  return out.join("\n")
}

interface LexicalNode {
  readonly type: string
  readonly [key: string]: unknown
}

const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : fallback)
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null)
const bool = (v: unknown): boolean => Boolean(v)
const childrenOf = (node: LexicalNode): ReadonlyArray<LexicalNode> =>
  Array.isArray(node.children) ? (node.children as ReadonlyArray<LexicalNode>) : []

const renderTextNode = (node: LexicalNode): string => {
  let html = escapeHtml(str(node.text))
  const format = typeof node.format === "number" ? node.format : 0
  if (format & FORMAT_CODE) html = `<code>${html}</code>`
  if (format & FORMAT_BOLD) html = `<strong>${html}</strong>`
  if (format & FORMAT_ITALIC) html = `<em>${html}</em>`
  if (format & FORMAT_STRIKETHROUGH) html = `<s>${html}</s>`
  if (format & FORMAT_UNDERLINE) html = `<u>${html}</u>`
  if (format & FORMAT_SUBSCRIPT) html = `<sub>${html}</sub>`
  if (format & FORMAT_SUPERSCRIPT) html = `<sup>${html}</sup>`
  return html
}

const renderCardWidthClass = (cardWidth: unknown): string => {
  if (cardWidth === "wide") return " kg-width-wide"
  if (cardWidth === "full") return " kg-width-full"
  return ""
}

const MAX_LEXICAL_DEPTH = 64

const renderNode = (node: LexicalNode, errors: string[], depth = 0): string => {
  if (depth >= MAX_LEXICAL_DEPTH) {
    errors.push("Maximum Lexical node nesting depth exceeded")
    return ""
  }
  switch (node.type) {
    case "root":
      return childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("\n")
    case "text":
    case "extended-text":
      return renderTextNode(node)
    case "linebreak":
      return "<br>"
    case "tab":
      return "\t"
    case "paragraph": {
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      return `<p>${inner}</p>`
    }
    case "heading":
    case "extended-heading": {
      const tag = /^h[1-6]$/.test(str(node.tag)) ? str(node.tag) : "h2"
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      const slug = inner.replace(/<[^>]+>/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
      const idAttr = slug ? ` id="${escapeHtml(slug)}"` : ""
      return `<${tag}${idAttr}>${inner}</${tag}>`
    }
    case "quote":
    case "extended-quote": {
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      return `<blockquote>${inner}</blockquote>`
    }
    case "list": {
      const tag = node.listType === "number" || node.tag === "ol" ? "ol" : "ul"
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      return `<${tag}>${inner}</${tag}>`
    }
    case "listitem": {
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      return `<li>${inner}</li>`
    }
    case "link":
    case "autolink": {
      const url = escapeHtml(sanitizeHref(str(node.url)))
      const target = node.target ? ` target="${escapeHtml(str(node.target))}"` : ""
      const rel = node.rel ? ` rel="${escapeHtml(str(node.rel))}"` : ""
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      return `<a href="${url}"${target}${rel}>${inner}</a>`
    }
    case "code": {
      const inner = childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      const lang = str(node.language)
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ""
      return `<pre><code${cls}>${inner}</code></pre>`
    }
    case "codeblock": {
      const code = escapeHtml(str(node.code))
      const lang = str(node.language)
      const caption = str(node.caption)
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : ""
      const pre = `<pre><code${cls}>${code}</code></pre>`
      return caption
        ? `<figure class="kg-card kg-code-card">${pre}<figcaption>${escapeHtml(caption)}</figcaption></figure>`
        : pre
    }
    case "horizontalrule":
    case "hr":
      return "<hr>"
    case "image": {
      const src = escapeHtml(sanitizeHref(str(node.src)))
      if (!src) return ""
      const alt = escapeHtml(str(node.alt))
      const title = str(node.title) ? ` title="${escapeHtml(str(node.title))}"` : ""
      const w = num(node.width) ? ` width="${num(node.width)}"` : ""
      const h = num(node.height) ? ` height="${num(node.height)}"` : ""
      const caption = str(node.caption)
      const href = str(node.href)
      const img = `<img src="${src}" class="kg-image" alt="${alt}" loading="lazy"${title}${w}${h}>`
      const media = href ? `<a href="${escapeHtml(sanitizeHref(href))}">${img}</a>` : img
      const figcap = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""
      return `<figure class="kg-card kg-image-card${renderCardWidthClass(node.cardWidth)}${caption ? " kg-card-hascaption" : ""}">${media}${figcap}</figure>`
    }
    case "markdown":
      return renderSimpleMarkdown(str(node.markdown))
    case "html":
      return str(node.html)
    case "callout": {
      const emoji = str(node.calloutEmoji)
      const text = sanitizeInlineHtml(str(node.calloutText))
      const bg = escapeHtml(str(node.backgroundColor, "grey"))
      const emojiHtml = emoji ? `<div class="kg-callout-emoji">${escapeHtml(emoji)}</div>` : ""
      return `<div class="kg-card kg-callout-card kg-callout-card-${bg}">${emojiHtml}<div class="kg-callout-text">${text}</div></div>`
    }
    case "bookmark": {
      const url = escapeHtml(sanitizeHref(str(node.url)))
      const meta = (typeof node.metadata === "object" && node.metadata !== null
        ? node.metadata
        : {}) as Record<string, unknown>
      const title = escapeHtml(str(meta.title, str(node.url)))
      const description = escapeHtml(str(meta.description))
      const publisher = escapeHtml(str(meta.publisher))
      const thumbnail = str(meta.thumbnail)
      const caption = str(node.caption)
      const thumbHtml = thumbnail
        ? `<div class="kg-bookmark-thumbnail"><img src="${escapeHtml(sanitizeHref(thumbnail))}" alt=""></div>`
        : ""
      const figcap = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""
      return `<figure class="kg-card kg-bookmark-card"><a class="kg-bookmark-container" href="${url}"><div class="kg-bookmark-content"><div class="kg-bookmark-title">${title}</div><div class="kg-bookmark-description">${description}</div><div class="kg-bookmark-metadata"><span class="kg-bookmark-publisher">${publisher}</span></div></div>${thumbHtml}</a>${figcap}</figure>`
    }
    case "gallery": {
      const images = Array.isArray(node.images) ? (node.images as ReadonlyArray<Record<string, unknown>>) : []
      const caption = str(node.caption)
      const imgsHtml = images
        .map((img) => {
          const src = escapeHtml(sanitizeHref(str(img.src)))
          const alt = escapeHtml(str(img.alt))
          return `<div class="kg-gallery-image"><img src="${src}" alt="${alt}" loading="lazy"></div>`
        })
        .join("")
      const figcap = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""
      return `<figure class="kg-card kg-gallery-card kg-width-wide"><div class="kg-gallery-container"><div class="kg-gallery-row">${imgsHtml}</div></div>${figcap}</figure>`
    }
    case "video": {
      const src = escapeHtml(sanitizeHref(str(node.src)))
      const poster = str(node.thumbnailSrc) ? ` poster="${escapeHtml(sanitizeHref(str(node.thumbnailSrc)))}"` : ""
      const loop = bool(node.loop) ? " loop" : ""
      const caption = str(node.caption)
      const figcap = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""
      return `<figure class="kg-card kg-video-card${renderCardWidthClass(node.cardWidth)}"><div class="kg-video-container"><video src="${src}" controls playsinline preload="metadata"${poster}${loop}></video></div>${figcap}</figure>`
    }
    case "audio": {
      const src = escapeHtml(sanitizeHref(str(node.src)))
      const title = escapeHtml(str(node.title, "Audio"))
      return `<div class="kg-card kg-audio-card"><div class="kg-audio-title">${title}</div><audio src="${src}" controls preload="metadata"></audio></div>`
    }
    case "file": {
      const src = escapeHtml(sanitizeHref(str(node.src)))
      const title = escapeHtml(str(node.fileTitle, str(node.fileName, "Download")))
      const caption = str(node.fileCaption)
      const capHtml = caption ? `<div class="kg-file-card-caption">${escapeHtml(caption)}</div>` : ""
      return `<div class="kg-card kg-file-card"><a class="kg-file-card-container" href="${src}" download><div class="kg-file-card-contents"><div class="kg-file-card-title">${title}</div>${capHtml}</div></a></div>`
    }
    case "button": {
      const text = escapeHtml(str(node.buttonText, "Button"))
      const url = escapeHtml(sanitizeHref(str(node.buttonUrl, "#")))
      const align = escapeHtml(str(node.alignment, "center"))
      return `<div class="kg-card kg-button-card kg-align-${align}"><a href="${url}" class="kg-btn kg-btn-accent">${text}</a></div>`
    }
    case "toggle": {
      const heading = sanitizeInlineHtml(str(node.heading))
      const content = sanitizeInlineHtml(str(node.content))
      return `<div class="kg-card kg-toggle-card"><details><summary class="kg-toggle-heading-text">${heading}</summary><div class="kg-toggle-content">${content}</div></details></div>`
    }
    case "header": {
      const heading = sanitizeInlineHtml(str(node.heading))
      const subheading = sanitizeInlineHtml(str(node.subheading))
      const size = escapeHtml(str(node.size, "small"))
      const style = escapeHtml(str(node.style, "dark"))
      const btn =
        bool(node.buttonEnabled) && str(node.buttonUrl)
          ? `<a href="${escapeHtml(sanitizeHref(str(node.buttonUrl)))}" class="kg-header-card-button">${escapeHtml(str(node.buttonText, "Learn more"))}</a>`
          : ""
      return `<div class="kg-card kg-header-card kg-width-full kg-size-${size} kg-style-${style}"><h2 class="kg-header-card-header">${heading}</h2>${subheading ? `<h3 class="kg-header-card-subheader">${subheading}</h3>` : ""}${btn}</div>`
    }
    case "product": {
      const title = sanitizeInlineHtml(str(node.productTitle))
      const desc = sanitizeInlineHtml(str(node.productDescription))
      const img = str(node.productImageSrc)
      const btn =
        bool(node.productButtonEnabled) && str(node.productUrl)
          ? `<a href="${escapeHtml(sanitizeHref(str(node.productUrl)))}" class="kg-product-card-button kg-btn-accent">${escapeHtml(str(node.productButton, "View"))}</a>`
          : ""
      return `<div class="kg-card kg-product-card"><div class="kg-product-card-container">${img ? `<img src="${escapeHtml(sanitizeHref(img))}" class="kg-product-card-image" alt="">` : ""}<div class="kg-product-card-title-container"><h4 class="kg-product-card-title">${title}</h4></div><div class="kg-product-card-description">${desc}</div>${btn}</div></div>`
    }
    case "embed": {
      const embedHtml = str(node.html)
      const caption = str(node.caption)
      const figcap = caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ""
      return `<figure class="kg-card kg-embed-card">${embedHtml}${figcap}</figure>`
    }
    case "paywall":
      return "<!--members-only-->"
    case "signup": {
      const heading = sanitizeInlineHtml(str(node.header, "Sign up for updates"))
      const subheading = sanitizeInlineHtml(str(node.subheader))
      const btnText = escapeHtml(str(node.buttonText, "Subscribe"))
      return `<div class="kg-card kg-signup-card"><div class="kg-signup-card-content"><h2 class="kg-signup-card-heading">${heading}</h2>${subheading ? `<p class="kg-signup-card-subheading">${subheading}</p>` : ""}<form class="kg-signup-card-form" data-members-form="signup"><input type="email" required placeholder="jamie@example.com"><button type="submit">${btnText}</button></form></div></div>`
    }
    case "cta": {
      const html = sanitizeInlineHtml(str(node.html))
      const btn =
        bool(node.showButton) && str(node.buttonUrl)
          ? `<a href="${escapeHtml(sanitizeHref(str(node.buttonUrl)))}" class="kg-cta-button">${escapeHtml(str(node.buttonText, "Learn more"))}</a>`
          : ""
      return `<div class="kg-card kg-cta-card"><div class="kg-cta-content">${html}${btn}</div></div>`
    }
    default: {
      if (Array.isArray(node.children)) {
        return childrenOf(node).map((c) => renderNode(c, errors, depth + 1)).join("")
      }
      errors.push(`Unknown Lexical node type "${node.type}"`)
      return ""
    }
  }
}

export const renderLexicalSync = (lexical: string): LexicalRenderResult => {
  const errors: string[] = []
  let parsed: unknown
  try {
    parsed = JSON.parse(lexical)
  } catch (err) {
    return { html: "", errors: [`Invalid Lexical JSON: ${err instanceof Error ? err.message : String(err)}`] }
  }
  if (!parsed || typeof parsed !== "object" || !("root" in parsed)) {
    return { html: "", errors: ["Missing root node in Lexical document"] }
  }
  const root = (parsed as { root: LexicalNode }).root
  const html = renderNode(root, errors)
  return { html, errors }
}

/** Renders Lexical JSON to HTML, attempting optional `crates/phantom-wasm/pkg` first, with complete pure-TS fallback. */
export const renderLexical = async (
  lexical: string,
  options: LexicalRenderOptions = {}
): Promise<LexicalRenderResult> => {
  const wasm = await tryLoadPhantomWasm()
  if (wasm?.render_lexical) {
    try {
      const html = wasm.render_lexical(lexical, options.siteUrl ?? "")
      return { html, errors: [] }
    } catch {
      // Fall through to pure-TS renderer on unexpected WASM error.
    }
  }
  return renderLexicalSync(lexical)
}

/** Renders legacy Ghost Mobiledoc v0.3 JSON to HTML. */
export const renderMobiledoc = (raw: string): string => {
  try {
    const doc = JSON.parse(raw) as {
      cards?: ReadonlyArray<[string, Record<string, unknown>]>
      sections?: ReadonlyArray<unknown[]>
    }
    const cards = doc.cards ?? []
    const sections = doc.sections ?? []
    const out: string[] = []
    for (const sec of sections) {
      const kind = sec[0]
      if (kind === 1) {
        const tag = typeof sec[1] === "string" && /^(p|h[1-6]|blockquote)$/i.test(sec[1]) ? sec[1].toLowerCase() : "p"
        const markers = Array.isArray(sec[2]) ? (sec[2] as ReadonlyArray<unknown[]>) : []
        const text = markers.map((m) => (typeof m[3] === "string" ? escapeHtml(m[3]) : "")).join("")
        out.push(`<${tag}>${text}</${tag}>`)
      } else if (kind === 3) {
        const tag = sec[1] === "ol" ? "ol" : "ul"
        const items = Array.isArray(sec[2]) ? (sec[2] as ReadonlyArray<ReadonlyArray<unknown[]>>) : []
        const lis = items
          .map((markers) => `<li>${markers.map((m) => (typeof m[3] === "string" ? escapeHtml(m[3]) : "")).join("")}</li>`)
          .join("")
        out.push(`<${tag}>${lis}</${tag}>`)
      } else if (kind === 10 && typeof sec[1] === "number") {
        const card = cards[sec[1]]
        if (!card) continue
        const [cardName, payload] = card
        if (cardName === "html") out.push(str(payload?.html))
        else if (cardName === "markdown") out.push(renderSimpleMarkdown(str(payload?.markdown)))
        else if (cardName === "hr") out.push("<hr>")
        else if (cardName === "paywall") out.push("<!--members-only-->")
        else if (cardName === "image" && str(payload?.src)) {
          out.push(`<figure class="kg-card kg-image-card"><img src="${escapeHtml(sanitizeHref(str(payload.src)))}" alt="${escapeHtml(str(payload.alt))}"></figure>`)
        }
      }
    }
    return out.join("\n")
  } catch {
    return ""
  }
}

const makeTextNode = (text: string, format: number): Record<string, unknown> => ({
  type: "text",
  text,
  format,
  version: 1
})

const parseInlineMarkdownToLexical = (
  input: string,
  formatMask = 0
): Record<string, unknown>[] => {
  const nodes: Record<string, unknown>[] = []
  let buf = ""
  const flush = () => {
    if (buf.length > 0) {
      nodes.push(makeTextNode(buf, formatMask))
      buf = ""
    }
  }

  let i = 0
  const len = input.length
  while (i < len) {
    const ch = input[i]!

    // Backslash escape for common Markdown punctuation
    if (ch === "\\" && i + 1 < len && /[\\`*_{}[\]()#+\-.!|~]/.test(input[i + 1]!)) {
      buf += input[i + 1]!
      i += 2
      continue
    }

    // Inline code span (CommonMark §6.1: supports arbitrary N backticks, e.g. `` ` `` or ```` ``` ````)
    if (ch === "`") {
      let tickCount = 1
      while (i + tickCount < len && input[i + tickCount] === "`") tickCount++
      const delim = "`".repeat(tickCount)
      let searchFrom = i + tickCount
      let foundEnd = -1
      while (searchFrom < len) {
        const candidate = input.indexOf(delim, searchFrom)
        if (candidate === -1) break
        const prevIsTick = candidate > i + tickCount && input[candidate - 1] === "`"
        const nextIsTick = candidate + tickCount < len && input[candidate + tickCount] === "`"
        if (!prevIsTick && !nextIsTick) {
          foundEnd = candidate
          break
        }
        searchFrom = candidate + 1
      }
      if (foundEnd !== -1) {
        flush()
        let codeText = input.slice(i + tickCount, foundEnd)
        // CommonMark §6.1: strip one leading and one trailing space if both present and content isn't all spaces
        if (
          codeText.length >= 2 &&
          codeText.startsWith(" ") &&
          codeText.endsWith(" ") &&
          codeText.trim().length > 0
        ) {
          codeText = codeText.slice(1, -1)
        }
        nodes.push(makeTextNode(codeText, formatMask | FORMAT_CODE))
        i = foundEnd + tickCount
        continue
      }
      // Unclosed backtick run -> emit literally so we don't partially match inside it
      buf += delim
      i += tickCount
      continue
    }

    // Inline Markdown image: ![alt](url) -> html inline img
    if (ch === "!" && i + 1 < len && input[i + 1] === "[") {
      const closeBracket = input.indexOf("]", i + 2)
      if (closeBracket !== -1 && input[closeBracket + 1] === "(") {
        const closeParen = input.indexOf(")", closeBracket + 2)
        if (closeParen !== -1) {
          const alt = input.slice(i + 2, closeBracket)
          const rawUrl = input.slice(closeBracket + 2, closeParen).trim()
          if (rawUrl.length > 0) {
            flush()
            nodes.push({
              type: "image",
              src: sanitizeHref(rawUrl),
              alt,
              version: 1
            })
            i = closeParen + 1
            continue
          }
        }
      }
    }

    // Autolink: <https://...> or <http://...>
    if (ch === "<") {
      const closeAngle = input.indexOf(">", i + 1)
      if (closeAngle !== -1) {
        const candidate = input.slice(i + 1, closeAngle)
        if (/^https?:\/\/[^\s<>]+$/i.test(candidate)) {
          flush()
          nodes.push({
            type: "autolink",
            url: sanitizeHref(candidate),
            version: 1,
            children: [makeTextNode(candidate, formatMask)]
          })
          i = closeAngle + 1
          continue
        }
      }
    }

    // Markdown link: [label](url)
    if (ch === "[") {
      let depth = 1
      let j = i + 1
      while (j < len && depth > 0) {
        if (input[j] === "\\") {
          j += 2
          continue
        }
        if (input[j] === "[") depth++
        else if (input[j] === "]") depth--
        j++
      }
      if (depth === 0 && input[j] === "(") {
        const closeParen = input.indexOf(")", j + 1)
        if (closeParen !== -1) {
          const label = input.slice(i + 1, j - 1)
          const rawUrl = input.slice(j + 1, closeParen).trim()
          if (rawUrl.length > 0) {
            flush()
            nodes.push({
              type: "link",
              url: sanitizeHref(rawUrl),
              version: 1,
              children: parseInlineMarkdownToLexical(label, formatMask)
            })
            i = closeParen + 1
            continue
          }
        }
      }
    }

    // Bold: **...** or __...__
    if ((ch === "*" && input[i + 1] === "*") || (ch === "_" && input[i + 1] === "_")) {
      const delim = input.slice(i, i + 2)
      const end = input.indexOf(delim, i + 2)
      if (end !== -1 && end > i + 2) {
        flush()
        nodes.push(...parseInlineMarkdownToLexical(input.slice(i + 2, end), formatMask | FORMAT_BOLD))
        i = end + 2
        continue
      }
    }

    // Strikethrough: ~~...~~
    if (ch === "~" && input[i + 1] === "~") {
      const end = input.indexOf("~~", i + 2)
      if (end !== -1 && end > i + 2) {
        flush()
        nodes.push(
          ...parseInlineMarkdownToLexical(input.slice(i + 2, end), formatMask | FORMAT_STRIKETHROUGH)
        )
        i = end + 2
        continue
      }
    }

    // Italic: *...* or word-bounded _..._
    if (ch === "*" && input[i + 1] !== "*" && input[i + 1] !== " ") {
      const end = input.indexOf("*", i + 1)
      if (end !== -1 && end > i + 1 && input[end - 1] !== " ") {
        flush()
        nodes.push(...parseInlineMarkdownToLexical(input.slice(i + 1, end), formatMask | FORMAT_ITALIC))
        i = end + 1
        continue
      }
    }
    if (
      ch === "_" &&
      input[i + 1] !== "_" &&
      input[i + 1] !== " " &&
      (i === 0 || !/[A-Za-z0-9]/.test(input[i - 1]!))
    ) {
      const end = input.indexOf("_", i + 1)
      if (
        end !== -1 &&
        end > i + 1 &&
        input[end - 1] !== " " &&
        (end + 1 === len || !/[A-Za-z0-9]/.test(input[end + 1]!))
      ) {
        flush()
        nodes.push(...parseInlineMarkdownToLexical(input.slice(i + 1, end), formatMask | FORMAT_ITALIC))
        i = end + 1
        continue
      }
    }

    buf += ch
    i++
  }

  flush()
  return nodes.length > 0 ? nodes : [makeTextNode("", formatMask)]
}

const isTableSeparatorRow = (line: string): boolean => {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  if (!trimmed.includes("-") || !line.includes("|")) return false
  const cells = trimmed.split("|").map((c) => c.trim())
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c))
}

const splitTableRow = (line: string): string[] =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim())

const renderInlineHtmlFromLexical = (text: string): string => {
  const errs: string[] = []
  return parseInlineMarkdownToLexical(text)
    .map((n) => renderNode(n as LexicalNode, errs))
    .join("")
}

const isBlockBoundary = (line: string, nextLine?: string): boolean => {
  const t = line.trim()
  if (!t) return true
  if (t.startsWith("```")) return true
  if (/^#{1,6}\s+/.test(t)) return true
  if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) return true
  if (t.startsWith("> ") || t === ">") return true
  if (/^[-*+]\s+/.test(t)) return true
  if (/^\d+\.\s+/.test(t)) return true
  if (t.includes("|") && nextLine !== undefined && isTableSeparatorRow(nextLine)) return true
  return false
}

/** Converts Markdown into a Ghost-compatible Lexical JSON document. */
export const markdownToLexical = (markdown: string): string => {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const children: Record<string, unknown>[] = []
  let i = 0

  while (i < lines.length) {
    const rawLine = lines[i]!
    const trimmed = rawLine.trim()
    if (!trimmed) {
      i++
      continue
    }

    // 1. Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim()
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++ // skip closing fence
      children.push({
        type: "codeblock",
        code: codeLines.join("\n"),
        language: lang,
        version: 1
      })
      continue
    }

    // 2. ATX Heading
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading) {
      children.push({
        type: "heading",
        tag: `h${heading[1]!.length}`,
        version: 1,
        children: parseInlineMarkdownToLexical(heading[2]!.trim())
      })
      i++
      continue
    }

    // 3. Horizontal rule
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      children.push({ type: "horizontalrule", version: 1 })
      i++
      continue
    }

    // 4. Blockquote (merge consecutive `>` lines)
    if (trimmed.startsWith("> ") || trimmed === ">") {
      const quoteLines: string[] = []
      while (i < lines.length && (lines[i]!.trim().startsWith("> ") || lines[i]!.trim() === ">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""))
        i++
      }
      children.push({
        type: "quote",
        version: 1,
        children: parseInlineMarkdownToLexical(quoteLines.join(" ").trim())
      })
      continue
    }

    // 5. GFM Pipe Table (header + separator + body rows -> semantic HTML card)
    if (trimmed.includes("|") && i + 1 < lines.length && isTableSeparatorRow(lines[i + 1]!)) {
      const headerCells = splitTableRow(trimmed)
      i += 2
      const bodyRows: string[][] = []
      while (i < lines.length && lines[i]!.trim().includes("|") && lines[i]!.trim().length > 0) {
        bodyRows.push(splitTableRow(lines[i]!))
        i++
      }
      const thead = `<thead><tr>${headerCells.map((c) => `<th>${renderInlineHtmlFromLexical(c)}</th>`).join("")}</tr></thead>`
      const tbody =
        bodyRows.length > 0
          ? `<tbody>${bodyRows.map((row) => `<tr>${row.map((c) => `<td>${renderInlineHtmlFromLexical(c)}</td>`).join("")}</tr>`).join("")}</tbody>`
          : ""
      children.push({
        type: "html",
        version: 1,
        html: `<div class="phantom-table-wrap"><table>${thead}${tbody}</table></div>`
      })
      continue
    }

    // 6. Unordered or task list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: Record<string, unknown>[] = []
      let value = 1
      let isCheck = false
      while (i < lines.length) {
        const m = /^[-*+]\s+(.*)$/.exec(lines[i]!.trim())
        if (!m) break
        const content = m[1]!.trim()
        const taskMatch = /^\[([ xX])\]\s+(.*)$/.exec(content)
        if (taskMatch) {
          isCheck = true
          items.push({
            type: "listitem",
            value: value++,
            checked: taskMatch[1]!.toLowerCase() === "x",
            version: 1,
            children: parseInlineMarkdownToLexical(taskMatch[2]!.trim())
          })
        } else {
          items.push({
            type: "listitem",
            value: value++,
            version: 1,
            children: parseInlineMarkdownToLexical(content)
          })
        }
        i++
      }
      children.push({
        type: "list",
        listType: isCheck ? "check" : "bullet",
        tag: "ul",
        start: 1,
        version: 1,
        children: items
      })
      continue
    }

    // 7. Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: Record<string, unknown>[] = []
      let value = 1
      while (i < lines.length) {
        const m = /^\d+\.\s+(.*)$/.exec(lines[i]!.trim())
        if (!m) break
        items.push({
          type: "listitem",
          value: value++,
          version: 1,
          children: parseInlineMarkdownToLexical(m[1]!.trim())
        })
        i++
      }
      children.push({
        type: "list",
        listType: "number",
        tag: "ol",
        start: 1,
        version: 1,
        children: items
      })
      continue
    }

    // 8. Paragraph (merge consecutive plain lines until blank or next block)
    const paraLines: string[] = [trimmed]
    i++
    while (i < lines.length && !isBlockBoundary(lines[i]!, lines[i + 1])) {
      paraLines.push(lines[i]!.trim())
      i++
    }
    children.push({
      type: "paragraph",
      version: 1,
      children: parseInlineMarkdownToLexical(paraLines.join(" "))
    })
  }

  return JSON.stringify({
    root: {
      type: "root",
      direction: "ltr",
      format: "",
      indent: 0,
      version: 1,
      children
    }
  })
}

/** Wraps raw HTML inside a Lexical document (using an `html` card to preserve markup losslessly). */
export const htmlToLexical = (html: string): string =>
  JSON.stringify({
    root: {
      type: "root",
      direction: "ltr",
      format: "",
      indent: 0,
      version: 1,
      children: html.trim() ? [{ type: "html", version: 1, html }] : []
    }
  })

/** Strips HTML tags and decodes common entities into clean plaintext. */
export const htmlToPlaintext = (html: string): string =>
  html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|h[1-6]|li|blockquote|pre|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()

export const extractExcerpt = (plaintext: string, maxChars = 300): string => {
  const clean = plaintext.replace(/\s+/g, " ").trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, maxChars).replace(/\s+\S*$/, "")}…`
}

export const estimateReadingTime = (plaintext: string): number => {
  const words = plaintext.trim() ? plaintext.trim().split(/\s+/).length : 0
  return Math.max(1, Math.ceil(words / 275))
}

export const isLexicalDocument = (value: unknown): boolean => {
  let doc: unknown = value
  if (typeof value === "string") {
    try {
      doc = JSON.parse(value)
    } catch {
      return false
    }
  }
  if (!doc || typeof doc !== "object" || !("root" in doc)) return false
  const root = (doc as { root: unknown }).root
  return (
    typeof root === "object" &&
    root !== null &&
    (root as { type?: unknown }).type === "root" &&
    Array.isArray((root as { children?: unknown }).children)
  )
}

export const rewriteLexicalUrls = (lexical: string, fromUrl: string, toUrl: string): { readonly result: string; readonly count: number } => {
  if (!fromUrl || fromUrl === toUrl) return { result: lexical, count: 0 }
  let count = 0
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") {
      if (v.includes(fromUrl)) {
        const parts = v.split(fromUrl)
        count += parts.length - 1
        return parts.join(toUrl)
      }
      return v
    }
    if (Array.isArray(v)) return v.map(walk)
    if (v && typeof v === "object") {
      const out: Record<string, unknown> = {}
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        out[k] = walk(val)
      }
      return out
    }
    return v
  }
  try {
    const parsed = JSON.parse(lexical)
    return { result: JSON.stringify(walk(parsed)), count }
  } catch {
    if (!lexical.includes(fromUrl)) return { result: lexical, count: 0 }
    const parts = lexical.split(fromUrl)
    return { result: parts.join(toUrl), count: parts.length - 1 }
  }
}

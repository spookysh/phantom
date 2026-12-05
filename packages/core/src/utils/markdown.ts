/**
 * Pure, engine-neutral, zero-dependency Markdown negotiation and source-fidelity
 * HTML-to-Markdown serialization utilities for agent-ready publishing.
 */

export interface MarkdownDocumentInput {
  readonly title: string
  readonly url: string
  readonly siteTitle?: string | null
  readonly publishedAt?: string | null
  readonly updatedAt?: string | null
  readonly author?: string | null
  readonly tags?: ReadonlyArray<string> | null
  readonly excerpt?: string | null
  readonly html?: string | null
  readonly markdown?: string | null
  readonly canonicalUrl?: string | null
}

export interface MarkdownIndexItem {
  readonly title: string
  readonly url: string
  readonly publishedAt?: string | null
  readonly excerpt?: string | null
  readonly tags?: ReadonlyArray<string> | null
}

export interface MarkdownIndexInput {
  readonly title: string
  readonly description?: string | null
  readonly url: string
  readonly items: ReadonlyArray<MarkdownIndexItem>
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: " ",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  "#39": "'",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  copy: "©",
  reg: "®",
  trade: "™",
  times: "×",
  rarr: "→",
  larr: "←",
  bull: "•",
  middot: "·",
  laquo: "«",
  raquo: "»"
}

const decodeHtmlEntities = (input: string): string => {
  if (!input.includes("&")) return input
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10)
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _m
    })
    .replace(/&([a-zA-Z]+);/g, (m, name: string) => {
      if (name === "amp") return "&"
      return NAMED_ENTITIES[name] ?? m
    })
}

/**
 * RFC 9110 `Accept` header content negotiation for `text/markdown`.
 *
 * Returns `true` only when `text/markdown` (or `text/x-markdown`) is explicitly
 * requested with `q > 0` and has quality greater than or equal to `text/html`
 * (and `application/xhtml+xml`). Normal browser headers such as
 * `text/html,application/xhtml+xml,* /*;q=0.8` return `false`.
 */
export const prefersMarkdown = (acceptHeader: string | null | undefined): boolean => {
  if (!acceptHeader || !acceptHeader.trim()) return false

  let markdownQ = -1
  let htmlQ = -1

  for (const rawPart of acceptHeader.split(",")) {
    const part = rawPart.trim()
    if (!part) continue
    const segments = part.split(";")
    const mediaType = segments[0]?.trim().toLowerCase() ?? ""
    if (!mediaType) continue

    let q = 1
    let validQ = true
    for (let i = 1; i < segments.length; i++) {
      const param = segments[i]?.trim() ?? ""
      const eq = param.indexOf("=")
      if (eq <= 0) continue
      const key = param.slice(0, eq).trim().toLowerCase()
      if (key !== "q") continue
      const rawVal = param.slice(eq + 1).trim()
      if (!/^(?:0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.test(rawVal)) {
        validQ = false
        break
      }
      q = Number.parseFloat(rawVal)
    }
    if (!validQ) continue

    if (mediaType === "text/markdown" || mediaType === "text/x-markdown") {
      markdownQ = Math.max(markdownQ, q)
    } else if (mediaType === "text/html" || mediaType === "application/xhtml+xml") {
      htmlQ = Math.max(htmlQ, q)
    }
  }

  if (markdownQ <= 0) return false
  if (htmlQ <= 0) return true
  return markdownQ >= htmlQ
}

const getAttr = (attrs: string, name: string): string | null => {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + "`" + `]+))`, "i")
  const m = re.exec(attrs)
  if (!m) return null
  return decodeHtmlEntities((m[1] ?? m[2] ?? m[3] ?? "").trim())
}

const detectCodeLanguage = (attrs: string): string => {
  const dataLang = getAttr(attrs, "data-language") ?? getAttr(attrs, "data-lang")
  if (dataLang && /^[a-zA-Z0-9_+#.-]+$/.test(dataLang)) return dataLang.toLowerCase()
  const cls = getAttr(attrs, "class") ?? ""
  const m = /(?:^|\s)(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/i.exec(cls)
  return m?.[1]?.toLowerCase() ?? ""
}

const formatInlineCode = (raw: string): string => {
  const text = decodeHtmlEntities(raw.replace(/<[^>]+>/g, "")).replace(/\s+/g, " ")
  if (!text) return ""
  const maxRun = (text.match(/`+/g) ?? []).reduce((a, b) => Math.max(a, b.length), 0)
  const fence = "`".repeat(maxRun + 1)
  const needsSpace = text.startsWith("`") || text.endsWith("`") || (text.startsWith(" ") && text.endsWith(" "))
  return needsSpace ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`
}

const formatFencedCode = (code: string, lang: string): string => {
  const cleaned = code.replace(/\r\n/g, "\n").replace(/^\n+|\n+$/g, "")
  const maxRun = (cleaned.match(/`{3,}/g) ?? []).reduce((a, b) => Math.max(a, b.length), 0)
  const fence = "`".repeat(Math.max(3, maxRun + 1))
  return `${fence}${lang}\n${cleaned}\n${fence}`
}

const escapeLinkLabel = (label: string): string =>
  label.replace(/\\/g, "\\\\").replace(/\[/g, "\\[").replace(/\]/g, "\\]")

const collapseInlineWhitespace = (text: string): string =>
  text.replace(/[ \t\r\n]+/g, " ").trim()

const convertInline = (html: string): string => {
  if (!html) return ""
  const inlineTokens: string[] = []
  const stash = (value: string): string => {
    const idx = inlineTokens.length
    inlineTokens.push(value)
    return `\u0001INL_${idx}\u0001`
  }

  let s = html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")

  // Inline code first so inner markup/entities are protected
  s = s.replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, (_m, inner: string) =>
    stash(formatInlineCode(inner))
  )

  // Images
  s = s.replace(/<img\b([^>]*)\/?>/gi, (_m, attrs: string) => {
    const src = getAttr(attrs, "src")
    if (!src || /^javascript:/i.test(src)) return ""
    const alt = escapeLinkLabel(getAttr(attrs, "alt") ?? "")
    return stash(`![${alt}](${src})`)
  })

  // Line breaks
  s = s.replace(/<br\s*\/?>/gi, "\n")

  // Links (iterate to handle nested inline tags inside <a>)
  s = s.replace(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi, (_m, attrs: string, inner: string) => {
    const href = getAttr(attrs, "href")
    const label = collapseInlineWhitespace(convertInline(inner))
    if (!href || /^javascript:/i.test(href)) return label
    if (!label) return stash(`<${href}>`)
    // Avoid double-wrapping image markdown in brackets
    if (label.startsWith("![") && label.endsWith(")")) {
      return stash(`[${label}](${href})`)
    }
    return stash(`[${label}](${href})`)
  })

  // Bold, italic, strikethrough
  for (let pass = 0; pass < 3; pass++) {
    s = s
      .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_m, inner: string) => {
        const text = inner.trim()
        return text ? `**${text}**` : ""
      })
      .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_m, inner: string) => {
        const text = inner.trim()
        return text ? `*${text}*` : ""
      })
      .replace(/<(?:del|s|strike)\b[^>]*>([\s\S]*?)<\/(?:del|s|strike)>/gi, (_m, inner: string) => {
        const text = inner.trim()
        return text ? `~~${text}~~` : ""
      })
  }

  // Strip any remaining inline tags
  s = s.replace(/<[^>]+>/g, "")
  s = decodeHtmlEntities(s)

  // Restore inline tokens
  s = s.replace(/\u0001INL_(\d+)\u0001/g, (_m, idxStr: string) => inlineTokens[Number(idxStr)] ?? "")

  return s
}

const convertTable = (tableHtml: string): string => {
  const rows: string[][] = []
  const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  let rowMatch: RegExpExecArray | null
  while ((rowMatch = rowRegex.exec(tableHtml)) !== null) {
    const cells: string[] = []
    const cellRegex = /<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi
    let cellMatch: RegExpExecArray | null
    while ((cellMatch = cellRegex.exec(rowMatch[1] ?? "")) !== null) {
      const cellText = collapseInlineWhitespace(convertInline(cellMatch[1] ?? "")).replace(/\|/g, "\\|")
      cells.push(cellText)
    }
    if (cells.length > 0) rows.push(cells)
  }
  if (rows.length === 0) return ""
  const colCount = rows.reduce((max, r) => Math.max(max, r.length), 0)
  const padRow = (r: string[]) => {
    const out = [...r]
    while (out.length < colCount) out.push("")
    return `| ${out.join(" | ")} |`
  }
  const header = padRow(rows[0]!)
  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
  const body = rows.slice(1).map(padRow)
  return [header, sep, ...body].join("\n")
}

const resolveBlocks = (input: string, blocks: ReadonlyArray<string>): string => {
  let s = input
  let prev = ""
  let guard = 0
  while (prev !== s && guard < 12) {
    prev = s
    guard += 1
    s = s.replace(/\u0000BLK_(\d+)\u0000/g, (_m, idxStr: string) => blocks[Number(idxStr)] ?? "")
  }
  return s
}

const convertListElement = (
  tag: "ul" | "ol",
  attrs: string,
  innerHtml: string,
  blocks: string[]
): string => {
  const startAttr = tag === "ol" ? getAttr(attrs, "start") : null
  const startNum = startAttr && /^\d+$/.test(startAttr) ? Number.parseInt(startAttr, 10) : 1
  const items: string[] = []

  // Split top-level <li> elements without choking on nested lists (already replaced with placeholders)
  const liRegex = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
  let liMatch: RegExpExecArray | null
  let index = 0
  while ((liMatch = liRegex.exec(innerHtml)) !== null) {
    const rawItem = liMatch[1] ?? ""
    const rendered = normalizeMarkdownOutput(
      resolveBlocks(convertHtmlBlocks(rawItem, blocks), blocks)
    )
    if (!rendered) continue
    const bullet = tag === "ol" ? `${startNum + index}. ` : "- "
    const indent = " ".repeat(bullet.length)
    const lines = rendered.split("\n")
    const formatted = lines
      .map((line, i) => (i === 0 ? `${bullet}${line}` : line ? `${indent}${line}` : ""))
      .join("\n")
    items.push(formatted)
    index += 1
  }
  return items.join("\n")
}

const normalizeMarkdownOutput = (input: string): string => {
  const lines = input.split("\n")
  const normalized: string[] = []
  let inFence = false
  let fenceMarker = ""
  let blankRun = 0

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!inFence && /^`{3,}/.test(trimmed)) {
      inFence = true
      fenceMarker = trimmed.match(/^`+/)?.[0] ?? "```"
      blankRun = 0
      normalized.push(trimmed)
      continue
    }
    if (inFence) {
      normalized.push(rawLine.replace(/\s+$/, ""))
      if (trimmed.startsWith(fenceMarker) && trimmed.replace(/`/g, "") === "") {
        inFence = false
        fenceMarker = ""
      }
      continue
    }

    const line = rawLine.replace(/[ \t]+$/, "")
    if (line.trim() === "") {
      blankRun += 1
      if (blankRun <= 1 && normalized.length > 0) {
        normalized.push("")
      }
    } else {
      blankRun = 0
      normalized.push(line)
    }
  }

  return normalized.join("\n").trim()
}

const convertHtmlBlocks = (html: string, blocks: string[]): string => {
  if (!html || !html.trim()) return ""

  const stashBlock = (md: string): string => {
    const idx = blocks.length
    blocks.push(md)
    return `\n\n\u0000BLK_${idx}\u0000\n\n`
  }

  let s = html.replace(/\r\n/g, "\n")

  // Strip comments and non-content elements
  s = s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, "")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, "")
    .replace(/<template\b[^>]*>[\s\S]*?<\/template>/gi, "")

  // 1. Protect fenced code blocks (<pre><code>...</code></pre> and standalone <pre>...</pre>)
  s = s.replace(
    /<pre\b([^>]*)>\s*<code\b([^>]*)>([\s\S]*?)<\/code>\s*<\/pre>/gi,
    (_m, preAttrs: string, codeAttrs: string, inner: string) => {
      const lang = detectCodeLanguage(codeAttrs) || detectCodeLanguage(preAttrs)
      const plain = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))
      return stashBlock(formatFencedCode(plain, lang))
    }
  )
  s = s.replace(/<pre\b([^>]*)>([\s\S]*?)<\/pre>/gi, (_m, preAttrs: string, inner: string) => {
    const lang = detectCodeLanguage(preAttrs)
    const plain = decodeHtmlEntities(inner.replace(/<[^>]+>/g, ""))
    return stashBlock(formatFencedCode(plain, lang))
  })

  // 2. Protect tables
  s = s.replace(/<table\b[^>]*>([\s\S]*?)<\/table>/gi, (_m, inner: string) => {
    const tableMd = convertTable(inner)
    return tableMd ? stashBlock(tableMd) : ""
  })

  // 3. Process innermost blockquotes iteratively so nested blockquotes work cleanly
  const blockquoteRe = /<blockquote\b[^>]*>((?:(?!<blockquote\b)[\s\S])*?)<\/blockquote>/gi
  let prev = ""
  let guard = 0
  while (prev !== s && guard < 12) {
    prev = s
    guard += 1
    s = s.replace(blockquoteRe, (_m, inner: string) => {
      const innerMd = normalizeMarkdownOutput(
        resolveBlocks(convertHtmlBlocks(inner, blocks), blocks)
      )
      if (!innerMd) return ""
      const quoted = innerMd
        .split("\n")
        .map((line) => (line.trim() ? `> ${line}` : ">"))
        .join("\n")
      return stashBlock(quoted)
    })
  }

  // 4. Process innermost lists iteratively so nested lists indent cleanly
  const innerListRe = /<(ul|ol)\b([^>]*)>((?:(?!<(?:ul|ol)\b)[\s\S])*?)<\/\1>/gi
  prev = ""
  guard = 0
  while (prev !== s && guard < 12) {
    prev = s
    guard += 1
    s = s.replace(innerListRe, (_m, tag: string, attrs: string, inner: string) => {
      const listMd = convertListElement(
        tag.toLowerCase() === "ol" ? "ol" : "ul",
        attrs,
        inner,
        blocks
      )
      return listMd ? stashBlock(listMd) : ""
    })
  }

  // 5. Horizontal rules
  s = s.replace(/<hr\b[^>]*\/?>/gi, () => stashBlock("---"))

  // 6. Headings h1-h6
  s = s.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, levelStr: string, inner: string) => {
    const level = Number.parseInt(levelStr, 10)
    const text = collapseInlineWhitespace(convertInline(inner))
    return text ? stashBlock(`${"#".repeat(level)} ${text}`) : ""
  })

  // 7. Figures & captions
  s = s.replace(/<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/gi, (_m, inner: string) => {
    const caption = collapseInlineWhitespace(convertInline(inner))
    return caption ? `\n\n*${caption}*\n\n` : ""
  })
  s = s.replace(/<\/?figure\b[^>]*>/gi, "\n\n")

  // 8. Paragraphs and block containers
  s = s.replace(/<p\b[^>]*>([\s\S]*?)<\/p>/gi, (_m, inner: string) => {
    const text = convertInline(inner)
      .split("\n")
      .map((line) => line.replace(/[ \t]+/g, " ").trim())
      .join("\n")
      .trim()
    return text ? `\n\n${text}\n\n` : ""
  })

  s = s.replace(/<\/?(?:div|section|article|main|header|aside|footer|nav|dl|dt|dd)\b[^>]*>/gi, "\n\n")

  // 9. Remaining inline content outside explicit <p> blocks
  const segments = s.split(/(\u0000BLK_\d+\u0000)/g)
  return segments
    .map((seg) => {
      if (/^\u0000BLK_\d+\u0000$/.test(seg)) return seg
      if (!seg.trim()) return seg
      return convertInline(seg)
    })
    .join("")
}

/**
 * Clean, deterministic, zero-dependency HTML-to-Markdown serializer.
 * Handles headings (h1-h6), paragraphs, bold/italic/strikethrough/inline code,
 * fenced code blocks (preserving language class), links, images, blockquotes,
 * ordered/unordered lists (including nested), tables, horizontal rules,
 * HTML entity decoding, and strips `<script>`, `<style>`, `<svg>`, and comments.
 */
export const htmlToCleanMarkdown = (html: string): string => {
  if (!html || !html.trim()) return ""
  const blocks: string[] = []
  const converted = convertHtmlBlocks(html, blocks)
  return normalizeMarkdownOutput(resolveBlocks(converted, blocks))
}

const yamlString = (value: string): string => JSON.stringify(value)

const buildYamlFrontmatter = (entries: ReadonlyArray<readonly [string, string | number | ReadonlyArray<string>]>): string => {
  const lines = ["---"]
  for (const [key, val] of entries) {
    if (Array.isArray(val)) {
      if (val.length === 0) continue
      lines.push(`${key}:`)
      for (const item of val) {
        lines.push(`  - ${yamlString(item)}`)
      }
    } else if (typeof val === "number") {
      lines.push(`${key}: ${val}`)
    } else if (typeof val === "string") {
      lines.push(`${key}: ${yamlString(val)}`)
    }
  }
  lines.push("---")
  return lines.join("\n")
}

/**
 * Emits crisp YAML frontmatter + `# Title` + source-fidelity Markdown body for a single post/page.
 */
export const renderDocumentMarkdown = (doc: MarkdownDocumentInput): string => {
  const frontmatterEntries: Array<readonly [string, string | number | ReadonlyArray<string>]> = [
    ["title", doc.title],
    ["url", doc.url]
  ]
  if (doc.siteTitle?.trim()) frontmatterEntries.push(["site", doc.siteTitle.trim()])
  if (doc.publishedAt?.trim()) frontmatterEntries.push(["published", doc.publishedAt.trim()])
  if (doc.updatedAt?.trim()) frontmatterEntries.push(["updated", doc.updatedAt.trim()])
  if (doc.author?.trim()) frontmatterEntries.push(["author", doc.author.trim()])
  const cleanTags = (doc.tags ?? []).map((t) => t.trim()).filter(Boolean)
  if (cleanTags.length > 0) frontmatterEntries.push(["tags", cleanTags])
  if (doc.excerpt?.trim()) {
    frontmatterEntries.push(["description", collapseInlineWhitespace(doc.excerpt)])
  }
  if (doc.canonicalUrl?.trim()) {
    frontmatterEntries.push(["canonical_url", doc.canonicalUrl.trim()])
  }

  const rawBody =
    doc.markdown && doc.markdown.trim().length > 0
      ? doc.markdown.replace(/\r\n/g, "\n").trim()
      : htmlToCleanMarkdown(doc.html ?? "")

  const frontmatter = buildYamlFrontmatter(frontmatterEntries)
  const startsWithH1 = /^#\s+/.test(rawBody)
  const parts = [frontmatter]
  if (!startsWithH1) {
    parts.push(`# ${doc.title}`)
  }
  if (rawBody) {
    parts.push(rawBody)
  }
  return `${parts.join("\n\n")}\n`
}

/**
 * Emits crisp YAML frontmatter + Markdown link index for `/`, `/archive/`,
 * `/tag/:slug/`, `/author/:slug/`, and `/llms.txt`.
 */
export const renderIndexMarkdown = (index: MarkdownIndexInput): string => {
  const frontmatterEntries: Array<readonly [string, string | number | ReadonlyArray<string>]> = [
    ["title", index.title],
    ["url", index.url]
  ]
  if (index.description?.trim()) {
    frontmatterEntries.push(["description", collapseInlineWhitespace(index.description)])
  }
  frontmatterEntries.push(["count", index.items.length])

  const parts: string[] = [buildYamlFrontmatter(frontmatterEntries), `# ${index.title}`]
  if (index.description?.trim()) {
    parts.push(index.description.trim())
  }

  if (index.items.length > 0) {
    const lines = index.items.map((item) => {
      const dateStr = item.publishedAt?.trim() ? item.publishedAt.trim().slice(0, 10) : ""
      const cleanTags = (item.tags ?? []).map((t) => t.trim()).filter(Boolean)
      const metaParts: string[] = []
      if (dateStr) metaParts.push(dateStr)
      if (cleanTags.length > 0) metaParts.push(cleanTags.join(", "))
      const suffix = metaParts.length > 0 ? ` (${metaParts.join(" · ")})` : ""
      const cleanExcerpt = item.excerpt?.trim() ? collapseInlineWhitespace(item.excerpt) : ""
      const base = `- [${escapeLinkLabel(item.title)}](${item.url})${suffix}`
      return cleanExcerpt ? `${base}\n  ${cleanExcerpt}` : base
    })
    parts.push(lines.join("\n"))
  }

  return `${parts.join("\n\n")}\n`
}

/**
 * Fast deterministic token estimate (`Math.max(1, Math.ceil(markdown.length / 4))`)
 * compatible with the `x-markdown-tokens` header convention.
 */
export const estimateMarkdownTokens = (markdown: string): number =>
  Math.max(1, Math.ceil(markdown.length / 4))

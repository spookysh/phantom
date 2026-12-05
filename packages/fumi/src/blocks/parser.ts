/**
 * Clean-room Gutenberg Block Grammar parser (`parseBlocks`, `serializeBlock`, `serializeBlocks`),
 * `wpautop`, HTML stripping/excerpts, and Markdown -> Gutenberg blocks converter.
 */
import { escapeAttr, escapeHtml, escUrl } from "../ports.ts"
import { getLoadedFumiWasm } from "./wasm-loader.ts"

export interface ParsedBlock {
  readonly blockName: string | null
  readonly attrs: Readonly<Record<string, unknown>>
  readonly innerBlocks: ReadonlyArray<ParsedBlock>
  readonly innerHTML: string
  readonly innerContent: ReadonlyArray<string | null>
}

interface StackFrame {
  readonly block: {
    blockName: string
    attrs: Readonly<Record<string, unknown>>
    innerBlocks: ParsedBlock[]
    innerHTML: string
    innerContent: Array<string | null>
  }
  readonly tokenStart: number
  readonly tokenLength: number
  prevOffset: number
  leadingHtmlStart: number | null
}

const BLOCK_COMMENT_RE =
  /<!--\s+(?<closer>\/)?wp:(?<namespace>[a-z][a-z0-9_-]*\/)?(?<name>[a-z][a-z0-9_-]*)\s+(?<attrs>\{(?:[^}]|\}(?!\s+\/?-->))*\}\s+)?(?<void>\/)?-->/g

const decodeAttrs = (raw: string | undefined): Readonly<Record<string, unknown>> => {
  if (!raw) return {}
  const trimmed = raw.trim()
  if (trimmed === "" || trimmed === "{}") return {}
  try {
    const parsed = JSON.parse(trimmed) as unknown
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Readonly<Record<string, unknown>>
    }
  } catch {
    // Ignore malformed block JSON attributes
  }
  return {}
}

export const parseBlocksTs = (document: string): ReadonlyArray<ParsedBlock> => {
  const output: ParsedBlock[] = []
  const stack: StackFrame[] = []
  let offset = 0

  const addFreeform = (length?: number): void => {
    const html = length === undefined ? document.slice(offset) : document.slice(offset, offset + length)
    if (html.length === 0) return
    output.push({
      blockName: null,
      attrs: {},
      innerBlocks: [],
      innerHTML: html,
      innerContent: [html]
    })
  }

  const addInnerBlock = (
    block: ParsedBlock,
    tokenStart: number,
    tokenLength: number,
    lastOffset?: number
  ): void => {
    const parent = stack[stack.length - 1]!
    parent.block.innerBlocks.push(block)
    const html = document.slice(parent.prevOffset, tokenStart)
    if (html.length > 0) {
      parent.block.innerHTML += html
      parent.block.innerContent.push(html)
    }
    parent.block.innerContent.push(null)
    parent.prevOffset = lastOffset !== undefined ? lastOffset : tokenStart + tokenLength
  }

  const addBlockFromStack = (endOffset?: number): void => {
    const top = stack.pop()!
    if (top.leadingHtmlStart !== null) {
      const leading = document.slice(top.leadingHtmlStart, top.tokenStart)
      if (leading.length > 0) {
        output.push({
          blockName: null,
          attrs: {},
          innerBlocks: [],
          innerHTML: leading,
          innerContent: [leading]
        })
      }
    }
    const tailEnd = endOffset ?? document.length
    const tail = document.slice(top.prevOffset, tailEnd)
    if (tail.length > 0) {
      top.block.innerHTML += tail
      top.block.innerContent.push(tail)
    }
    output.push(top.block)
  }

  BLOCK_COMMENT_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = BLOCK_COMMENT_RE.exec(document)) !== null) {
    const tokenStart = match.index
    const tokenLength = match[0].length
    const groups = match.groups ?? {}
    const isCloser = groups["closer"] === "/"
    const isVoid = groups["void"] === "/"
    const namespace = groups["namespace"] ?? "core/"
    const blockName = `${namespace}${groups["name"] ?? ""}`
    const attrs = decodeAttrs(groups["attrs"])
    const stackDepth = stack.length

    if (isVoid) {
      const block: ParsedBlock = {
        blockName,
        attrs,
        innerBlocks: [],
        innerHTML: "",
        innerContent: []
      }
      if (stackDepth === 0) {
        addFreeform(tokenStart - offset)
        output.push(block)
      } else {
        addInnerBlock(block, tokenStart, tokenLength)
      }
      offset = tokenStart + tokenLength
      continue
    }

    if (!isCloser) {
      const leadingHtmlStart = stackDepth === 0 && tokenStart > offset ? offset : null
      stack.push({
        block: {
          blockName,
          attrs,
          innerBlocks: [],
          innerHTML: "",
          innerContent: []
        },
        tokenStart,
        tokenLength,
        prevOffset: tokenStart + tokenLength,
        leadingHtmlStart
      })
      offset = tokenStart + tokenLength
      continue
    }

    if (stackDepth === 0) {
      addFreeform(tokenStart - offset)
      offset = tokenStart + tokenLength
      continue
    }

    let matchIdx = -1
    for (let i = stack.length - 1; i >= 0; i--) {
      if (stack[i]!.block.blockName === blockName) {
        matchIdx = i
        break
      }
    }

    if (matchIdx === -1) {
      continue
    }

    while (stack.length - 1 > matchIdx) {
      const orphan = stack.pop()!
      const tail = document.slice(orphan.prevOffset, tokenStart)
      if (tail.length > 0) {
        orphan.block.innerHTML += tail
        orphan.block.innerContent.push(tail)
      }
      addInnerBlock(orphan.block, orphan.tokenStart, orphan.tokenLength, tokenStart)
    }

    if (stack.length === 1) {
      addBlockFromStack(tokenStart)
    } else {
      const finished = stack.pop()!
      const tail = document.slice(finished.prevOffset, tokenStart)
      if (tail.length > 0) {
        finished.block.innerHTML += tail
        finished.block.innerContent.push(tail)
      }
      addInnerBlock(finished.block, finished.tokenStart, finished.tokenLength, tokenStart + tokenLength)
    }
    offset = tokenStart + tokenLength
  }

  while (stack.length > 1) {
    const orphan = stack.pop()!
    const tail = document.slice(orphan.prevOffset)
    if (tail.length > 0) {
      orphan.block.innerHTML += tail
      orphan.block.innerContent.push(tail)
    }
    addInnerBlock(orphan.block, orphan.tokenStart, orphan.tokenLength, document.length)
  }
  if (stack.length === 1) {
    addBlockFromStack(document.length)
    offset = document.length
  }

  addFreeform()
  return output
}

export const parseBlocks = (document: string): ReadonlyArray<ParsedBlock> => {
  const wasm = getLoadedFumiWasm()
  if (wasm?.wasm_parse_blocks) {
    try {
      const json = wasm.wasm_parse_blocks(document)
      return JSON.parse(json) as ReadonlyArray<ParsedBlock>
    } catch {
      // Fallback to pure TS parser
    }
  }
  return parseBlocksTs(document)
}

const serializeAttrs = (attrs: Readonly<Record<string, unknown>>): string => {
  if (Object.keys(attrs).length === 0) return ""
  const json = JSON.stringify(attrs)
    .replaceAll("--", "\\u002d\\u002d")
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
  return `${json} `
}

export const serializeBlock = (block: ParsedBlock): string => {
  if (!block.blockName) {
    return block.innerHTML
  }
  const shortName = block.blockName.startsWith("core/") ? block.blockName.slice(5) : block.blockName
  const attrsStr = serializeAttrs(block.attrs)

  let innerIndex = 0
  let content = ""
  for (const chunk of block.innerContent) {
    if (chunk === null) {
      const child = block.innerBlocks[innerIndex++]
      if (child) content += serializeBlock(child)
    } else {
      content += chunk
    }
  }

  if (content === "" && block.innerBlocks.length === 0) {
    return `<!-- wp:${shortName} ${attrsStr}/-->`
  }
  return `<!-- wp:${shortName} ${attrsStr}-->${content}<!-- /wp:${shortName} -->`
}

export const serializeBlocks = (blocks: ReadonlyArray<ParsedBlock>): string =>
  blocks.map(serializeBlock).join("")

export const wpautopTs = (text: string, br = true): string => {
  if (text.trim() === "") return ""
  let pee = `${text.replace(/\r\n|\r/g, "\n")}\n`

  const preserved: string[] = []
  pee = pee.replace(/<(pre|script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, (m) => {
    const idx = preserved.length
    preserved.push(m)
    return `<fumi-preserve-${idx}></fumi-preserve-${idx}>`
  })

  const blockTags =
    "table|thead|tfoot|caption|col|colgroup|tbody|tr|td|th|div|dl|dd|dt|ul|ol|li|pre|form|map|area|blockquote|address|math|style|p|h[1-6]|hr|fieldset|legend|section|article|aside|hgroup|header|footer|nav|figure|figcaption|details|menu|summary"

  pee = pee.replace(/\n\n+/g, "\n\n")
  const paragraphs = pee.split(/\n\s*\n/).filter((p) => p.trim() !== "")
  let out = ""

  for (const chunk of paragraphs) {
    const trimmed = chunk.trim()
    const isBlockWrapped = new RegExp(`^<\\/?(?:${blockTags}|fumi-preserve-\\d+)\\b`, "i").test(trimmed)
    if (isBlockWrapped) {
      out += `${trimmed}\n`
    } else {
      const inner = br ? trimmed.replace(/\n/g, "<br />\n") : trimmed
      out += `<p>${inner}</p>\n`
    }
  }

  out = out.replace(/<fumi-preserve-(\d+)><\/fumi-preserve-\1>/g, (_m, i: string) => preserved[Number(i)] ?? "")
  return out.trim()
}

export const wpautop = (text: string, br = true): string => {
  const wasm = getLoadedFumiWasm()
  if (wasm?.wasm_wpautop) {
    try {
      return wasm.wasm_wpautop(text, br)
    } catch {
      // Fallback
    }
  }
  return wpautopTs(text, br)
}

export const stripHtmlTags = (html: string): string =>
  html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim()

export const makeExcerpt = (text: string, maxWords = 55): string => {
  const plain = stripHtmlTags(text)
  if (!plain) return ""
  const words = plain.split(/\s+/)
  if (words.length <= maxWords) return escapeHtml(plain)
  return `${escapeHtml(words.slice(0, maxWords).join(" "))} [&hellip;]`
}

const renderInlineMarkdown = (raw: string): string => {
  const codeSlots: string[] = []
  let out = raw.replace(/`([^`]+)`/g, (_m, code: string) => {
    const idx = codeSlots.length
    codeSlots.push(`<code>${escapeHtml(code)}</code>`)
    return `\u0000CODE${idx}\u0000`
  })

  out = escapeHtml(out)
  // Links [label](url)
  out = out.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, href: string) => {
    const safeHref = escUrl(href)
    return safeHref ? `<a href="${safeHref}">${label}</a>` : label
  })
  // Bold + Italic
  out = out.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>")
  // Bold
  out = out.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
  out = out.replace(/__([^_]+)__/g, "<strong>$1</strong>")
  // Italic
  out = out.replace(/\*([^*]+)\*/g, "<em>$1</em>")
  out = out.replace(/_([^_]+)_/g, "<em>$1</em>")
  // Strikethrough
  out = out.replace(/~~([^~]+)~~/g, "<s>$1</s>")

  out = out.replace(/\u0000CODE(\d+)\u0000/g, (_m, idx: string) => codeSlots[Number(idx)] ?? "")
  return out
}

/**
 * Converts Markdown into valid WordPress Gutenberg block markup (`<!-- wp:* -->`).
 */
export const markdownToGutenbergBlocks = (markdown: string): string => {
  const lines = markdown.replace(/\r\n|\r/g, "\n").split("\n")
  const blocks: string[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]!
    const trimmed = line.trim()

    if (trimmed === "") {
      i++
      continue
    }

    // Fenced code block ```lang
    const fenceMatch = /^```([a-zA-Z0-9_-]*)\s*$/.exec(trimmed)
    if (fenceMatch) {
      const lang = fenceMatch[1] ?? ""
      const codeLines: string[] = []
      i++
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!)
        i++
      }
      if (i < lines.length) i++ // skip closing fence
      const attrs = lang ? ` ${JSON.stringify({ language: lang })} ` : " "
      blocks.push(
        `<!-- wp:code${attrs}-->\n<pre class="wp-block-code"><code>${escapeHtml(codeLines.join("\n"))}</code></pre>\n<!-- /wp:code -->`
      )
      continue
    }

    // Horizontal rule
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push(
        `<!-- wp:separator -->\n<hr class="wp-block-separator has-alpha-channel-opacity"/>\n<!-- /wp:separator -->`
      )
      i++
      continue
    }

    // Heading (# through ######)
    const headingMatch = /^(#{1,6})\s+(.+?)\s*#*$/.exec(trimmed)
    if (headingMatch) {
      const level = headingMatch[1]!.length
      const content = renderInlineMarkdown(headingMatch[2]!)
      const attrs = level === 2 ? " " : ` {"level":${level}} `
      blocks.push(
        `<!-- wp:heading${attrs}-->\n<h${level} class="wp-block-heading">${content}</h${level}>\n<!-- /wp:heading -->`
      )
      i++
      continue
    }

    // Standalone image ![alt](url "title")
    const imgMatch = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/.exec(trimmed)
    if (imgMatch) {
      const alt = imgMatch[1] ?? ""
      const src = escUrl(imgMatch[2] ?? "")
      const caption = imgMatch[3] ?? ""
      blocks.push(
        `<!-- wp:image -->\n<figure class="wp-block-image"><img src="${src}" alt="${escapeAttr(alt)}"/>${
          caption ? `<figcaption class="wp-element-caption">${escapeHtml(caption)}</figcaption>` : ""
        }</figure>\n<!-- /wp:image -->`
      )
      i++
      continue
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = []
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""))
        i++
      }
      const quoteText = renderInlineMarkdown(quoteLines.join(" "))
      blocks.push(
        `<!-- wp:quote -->\n<blockquote class="wp-block-quote"><p>${quoteText}</p></blockquote>\n<!-- /wp:quote -->`
      )
      continue
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]!.trim())) {
        items.push(renderInlineMarkdown(lines[i]!.trim().replace(/^[-*+]\s+/, "")))
        i++
      }
      const liHtml = items.map((item) => `<li>${item}</li>`).join("")
      blocks.push(`<!-- wp:list -->\n<ul class="wp-block-list">${liHtml}</ul>\n<!-- /wp:list -->`)
      continue
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = []
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(renderInlineMarkdown(lines[i]!.trim().replace(/^\d+\.\s+/, "")))
        i++
      }
      const liHtml = items.map((item) => `<li>${item}</li>`).join("")
      blocks.push(
        `<!-- wp:list {"ordered":true} -->\n<ol class="wp-block-list">${liHtml}</ol>\n<!-- /wp:list -->`
      )
      continue
    }

    // Paragraph (accumulate consecutive plain lines)
    const paraLines: string[] = []
    while (i < lines.length) {
      const cur = lines[i]!.trim()
      if (
        cur === "" ||
        cur.startsWith("```") ||
        /^(#{1,6})\s+/.test(cur) ||
        cur.startsWith(">") ||
        /^[-*+]\s+/.test(cur) ||
        /^\d+\.\s+/.test(cur) ||
        /^(?:-{3,}|\*{3,}|_{3,})$/.test(cur) ||
        /^!\[([^\]]*)\]\(([^)\s]+)/.test(cur)
      ) {
        break
      }
      paraLines.push(cur)
      i++
    }
    if (paraLines.length > 0) {
      const paraHtml = renderInlineMarkdown(paraLines.join(" "))
      blocks.push(`<!-- wp:paragraph -->\n<p>${paraHtml}</p>\n<!-- /wp:paragraph -->`)
    }
  }

  return blocks.join("\n\n")
}

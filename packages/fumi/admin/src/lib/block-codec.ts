import { Option, Schema } from "effect"

/**
 * Pure Gutenberg Block Comment Parser & Serializer for the @effect/ui Visual Block Editor.
 *
 * Supports canonical `<!-- wp:namespace/name {...json...} -->...<!-- /wp:namespace/name -->`
 * and void `<!-- wp:separator /-->` syntax across 14 structured core block types plus
 * lossless `opaque` round-tripping for any custom/theme/dynamic block.
 */

export type BlockAlign = "left" | "center" | "right" | "wide" | "full"

export interface ButtonItem {
  readonly id: string
  readonly text: string
  readonly url: string
  readonly backgroundColor?: string | undefined
  readonly textColor?: string | undefined
}

export interface BlockCommonExtras {
  readonly anchor?: string | undefined
  readonly className?: string | undefined
  readonly fontSize?: string | undefined
  readonly textColor?: string | undefined
  readonly backgroundColor?: string | undefined
}

export type EditorBlock =
  | (BlockCommonExtras & {
      readonly type: "paragraph"
      readonly id: string
      readonly text: string
      readonly align?: "left" | "center" | "right" | undefined
      readonly dropCap?: boolean | undefined
    })
  | (BlockCommonExtras & {
      readonly type: "heading"
      readonly id: string
      readonly text: string
      readonly level: 1 | 2 | 3 | 4 | 5 | 6
      readonly align?: "left" | "center" | "right" | undefined
    })
  | (BlockCommonExtras & {
      readonly type: "image"
      readonly id: string
      readonly mediaId?: number | undefined
      readonly url: string
      readonly alt: string
      readonly caption: string
      readonly align?: BlockAlign | undefined
      readonly sizeSlug?: string | undefined
      readonly width?: string | undefined
    })
  | (BlockCommonExtras & {
      readonly type: "list"
      readonly id: string
      readonly ordered: boolean
      readonly items: ReadonlyArray<string>
    })
  | (BlockCommonExtras & {
      readonly type: "quote"
      readonly id: string
      readonly text: string
      readonly citation: string
      readonly align?: "left" | "center" | "right" | undefined
    })
  | (BlockCommonExtras & {
      readonly type: "code"
      readonly id: string
      readonly content: string
    })
  | (BlockCommonExtras & {
      readonly type: "columns"
      readonly id: string
      readonly columns: ReadonlyArray<ReadonlyArray<EditorBlock>>
    })
  | (BlockCommonExtras & {
      readonly type: "group"
      readonly id: string
      readonly innerBlocks: ReadonlyArray<EditorBlock>
      readonly layoutType?: "constrained" | "flow" | "flex" | undefined
    })
  | (BlockCommonExtras & {
      readonly type: "buttons"
      readonly id: string
      readonly buttons: ReadonlyArray<ButtonItem>
      readonly align?: "left" | "center" | "right" | undefined
    })
  | (BlockCommonExtras & {
      readonly type: "separator"
      readonly id: string
      readonly style: "default" | "wide" | "dots"
    })
  | (BlockCommonExtras & {
      readonly type: "spacer"
      readonly id: string
      readonly height: number
    })
  | (BlockCommonExtras & {
      readonly type: "table"
      readonly id: string
      readonly hasHeader: boolean
      readonly headers: ReadonlyArray<string>
      readonly rows: ReadonlyArray<ReadonlyArray<string>>
      readonly caption: string
    })
  | (BlockCommonExtras & {
      readonly type: "html"
      readonly id: string
      readonly content: string
    })
  | (BlockCommonExtras & {
      readonly type: "shortcode"
      readonly id: string
      readonly text: string
    })
  | (BlockCommonExtras & {
      readonly type: "opaque"
      readonly id: string
      readonly blockName: string
      readonly attrs: Record<string, unknown>
      readonly rawMarkup: string
    })

export type InsertableBlockType = Exclude<EditorBlock["type"], "opaque">

let blockSeq = 0
export function nextBlockId(prefix = "blk"): string {
  blockSeq += 1
  return `${prefix}-${blockSeq}`
}

export function createEmptyBlock(type: InsertableBlockType): EditorBlock {
  const id = nextBlockId(type)
  switch (type) {
    case "paragraph":
      return { type: "paragraph", id, text: "" }
    case "heading":
      return { type: "heading", id, text: "", level: 2 }
    case "image":
      return { type: "image", id, url: "", alt: "", caption: "", sizeSlug: "large" }
    case "list":
      return { type: "list", id, ordered: false, items: [""] }
    case "quote":
      return { type: "quote", id, text: "", citation: "" }
    case "code":
      return { type: "code", id, content: "" }
    case "columns":
      return {
        type: "columns",
        id,
        columns: [
          [createEmptyBlock("paragraph")],
          [createEmptyBlock("paragraph")]
        ]
      }
    case "group":
      return {
        type: "group",
        id,
        innerBlocks: [createEmptyBlock("paragraph")],
        layoutType: "constrained"
      }
    case "buttons":
      return {
        type: "buttons",
        id,
        buttons: [{ id: nextBlockId("btn"), text: "Learn more", url: "#" }]
      }
    case "separator":
      return { type: "separator", id, style: "default" }
    case "spacer":
      return { type: "spacer", id, height: 64 }
    case "table":
      return {
        type: "table",
        id,
        hasHeader: true,
        headers: ["Column 1", "Column 2"],
        rows: [
          ["Cell 1", "Cell 2"],
          ["Cell 3", "Cell 4"]
        ],
        caption: ""
      }
    case "html":
      return { type: "html", id, content: "<div>Custom HTML</div>" }
    case "shortcode":
      return { type: "shortcode", id, text: "[gallery]" }
  }
}

// ---------------------------------------------------------------------------
// HTML Entity & Attribute Escaping Helpers
// ---------------------------------------------------------------------------

export function escapeHtml(str: string): string {
  return str
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

export function unescapeHtml(str: string): string {
  return str
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&")
}

function stripOuterTag(html: string, tag: string): string {
  const trimmed = html.trim()
  const openRe = new RegExp(`^<${tag}\\b[^>]*>`, "i")
  const closeRe = new RegExp(`</${tag}>\\s*$`, "i")
  if (openRe.test(trimmed) && closeRe.test(trimmed)) {
    return trimmed.replace(openRe, "").replace(closeRe, "")
  }
  return trimmed
}

function stripTags(html: string): string {
  return unescapeHtml(html.replace(/<[^>]+>/g, ""))
}

function formatBlockCommentAttrs(attrs: Record<string, unknown>): string {
  const cleaned: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null && v !== "") {
      cleaned[k] = v
    }
  }
  const keys = Object.keys(cleaned)
  if (keys.length === 0) return ""
  return ` ${JSON.stringify(cleaned)}`
}

function buildStyleAttr(styles: ReadonlyArray<string | false | undefined>): string {
  const valid = styles.filter((s): s is string => typeof s === "string" && s.length > 0)
  return valid.length > 0 ? ` style="${escapeHtml(valid.join(";"))}"` : ""
}

function buildClassAttr(classes: ReadonlyArray<string | false | undefined>): string {
  const valid = classes.filter((c): c is string => typeof c === "string" && c.length > 0)
  return valid.length > 0 ? ` class="${escapeHtml(valid.join(" "))}"` : ""
}

// ---------------------------------------------------------------------------
// Low-level Gutenberg Block Grammar Tokenizer / AST
// ---------------------------------------------------------------------------

interface RawParsedBlock {
  readonly blockName: string | null
  readonly attrs: Record<string, unknown>
  readonly innerBlocks: ReadonlyArray<RawParsedBlock>
  readonly innerHTML: string
  readonly rawMarkup: string
}

const BLOCK_TOKEN_RE =
  /<!--\s+(?<closer>\/)?wp:(?<namespace>[a-z][a-z0-9_-]*\/)?(?<name>[a-z][a-z0-9_-]*)\s+(?:(?<attrs>\{(?:(?:[^}]+|}(?!\s+(?:\/)?-->))*)\})\s+)?(?<void>\/)?-->/g

const JsonRecordFromString = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Unknown)
)

function parseJsonObjectSafe(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {}
  const trimmed = raw.trim()
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) return {}
  const decoded = Schema.decodeUnknownOption(JsonRecordFromString)(trimmed)
  return Option.isSome(decoded) ? { ...decoded.value } : {}
}

function parseRawBlocks(document: string): ReadonlyArray<RawParsedBlock> {
  const output: RawParsedBlock[] = []
  interface StackFrame {
    readonly blockName: string
    readonly attrs: Record<string, unknown>
    readonly startOffset: number
    readonly openEndOffset: number
    readonly innerBlocks: RawParsedBlock[]
    readonly innerChunks: string[]
    leadingHtmlStart: number
  }
  const stack: StackFrame[] = []
  let offset = 0

  BLOCK_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null = null

  while ((match = BLOCK_TOKEN_RE.exec(document)) !== null) {
    const groups = match.groups ?? {}
    const isCloser = Boolean(groups.closer)
    const isVoid = Boolean(groups.void)
    const ns = groups.namespace ?? "core/"
    const shortName = groups.name ?? ""
    const fullName = `${ns}${shortName}`
    const matchStart = match.index
    const matchEnd = matchStart + match[0].length

    if (isVoid) {
      const attrs = parseJsonObjectSafe(groups.attrs)
      const voidBlock: RawParsedBlock = {
        blockName: fullName,
        attrs,
        innerBlocks: [],
        innerHTML: "",
        rawMarkup: document.slice(matchStart, matchEnd)
      }
      if (stack.length === 0) {
        const leading = document.slice(offset, matchStart).trim()
        if (leading.length > 0) {
          output.push({
            blockName: null,
            attrs: {},
            innerBlocks: [],
            innerHTML: leading,
            rawMarkup: leading
          })
        }
        output.push(voidBlock)
      } else {
        const top = stack[stack.length - 1]!
        top.innerChunks.push(document.slice(top.leadingHtmlStart, matchStart))
        top.innerBlocks.push(voidBlock)
        top.leadingHtmlStart = matchEnd
      }
      offset = matchEnd
      continue
    }

    if (!isCloser) {
      if (stack.length === 0) {
        const leading = document.slice(offset, matchStart).trim()
        if (leading.length > 0) {
          output.push({
            blockName: null,
            attrs: {},
            innerBlocks: [],
            innerHTML: leading,
            rawMarkup: leading
          })
        }
      } else {
        const top = stack[stack.length - 1]!
        top.innerChunks.push(document.slice(top.leadingHtmlStart, matchStart))
      }

      stack.push({
        blockName: fullName,
        attrs: parseJsonObjectSafe(groups.attrs),
        startOffset: matchStart,
        openEndOffset: matchEnd,
        innerBlocks: [],
        innerChunks: [],
        leadingHtmlStart: matchEnd
      })
      offset = matchEnd
      continue
    }

    // Closer token: find matching frame from top of stack
    let matchIdx = -1
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      if (stack[i]!.blockName === fullName) {
        matchIdx = i
        break
      }
    }

    if (matchIdx === -1) {
      offset = matchEnd
      continue
    }

    const frame = stack[matchIdx]!
    stack.length = matchIdx
    frame.innerChunks.push(document.slice(frame.leadingHtmlStart, matchStart))
    const completed: RawParsedBlock = {
      blockName: frame.blockName,
      attrs: frame.attrs,
      innerBlocks: frame.innerBlocks,
      innerHTML: frame.innerChunks.join("").trim(),
      rawMarkup: document.slice(frame.startOffset, matchEnd)
    }

    if (stack.length === 0) {
      output.push(completed)
      offset = matchEnd
    } else {
      const parent = stack[stack.length - 1]!
      parent.innerBlocks.push(completed)
      parent.leadingHtmlStart = matchEnd
      offset = matchEnd
    }
  }

  const trailing = document.slice(offset).trim()
  if (trailing.length > 0 && stack.length === 0) {
    output.push({
      blockName: null,
      attrs: {},
      innerBlocks: [],
      innerHTML: trailing,
      rawMarkup: trailing
    })
  }

  return output
}

// ---------------------------------------------------------------------------
// Raw Block AST -> Structured EditorBlock
// ---------------------------------------------------------------------------

function stringAttr(attrs: Record<string, unknown>, key: string): string | undefined {
  const val = attrs[key]
  return typeof val === "string" && val.length > 0 ? val : undefined
}

function numberAttr(attrs: Record<string, unknown>, key: string): number | undefined {
  const val = attrs[key]
  return typeof val === "number" && Number.isFinite(val) ? val : undefined
}

function align3(v: unknown): "left" | "center" | "right" | undefined {
  return v === "left" || v === "center" || v === "right" ? v : undefined
}

function align5(v: unknown): BlockAlign | undefined {
  return v === "left" || v === "center" || v === "right" || v === "wide" || v === "full"
    ? v
    : undefined
}

function extractInlineStyleColor(html: string, prop: "color" | "background-color"): string | undefined {
  const re = new RegExp(`${prop}\\s*:\\s*([^;"']+)`, "i")
  const m = re.exec(html)
  return m?.[1]?.trim()
}

function rawToEditorBlock(raw: RawParsedBlock): EditorBlock {
  if (raw.blockName === null) {
    // Freeform HTML or plain text
    const trimmed = raw.innerHTML.trim()
    if (/^<p\b[^>]*>[\s\S]*<\/p>$/i.test(trimmed)) {
      return {
        type: "paragraph",
        id: nextBlockId("paragraph"),
        text: unescapeHtml(stripOuterTag(trimmed, "p").replace(/<br\s*\/?>/gi, "\n"))
      }
    }
    if (!trimmed.startsWith("<")) {
      return {
        type: "paragraph",
        id: nextBlockId("paragraph"),
        text: unescapeHtml(trimmed)
      }
    }
    return {
      type: "html",
      id: nextBlockId("html"),
      content: trimmed
    }
  }

  switch (raw.blockName) {
    case "core/paragraph": {
      const inner = stripOuterTag(raw.innerHTML, "p").replace(/<br\s*\/?>/gi, "\n")
      const styleObj = raw.attrs.style as { color?: { text?: string; background?: string } } | undefined
      const align = align3(raw.attrs.align ?? raw.attrs.textAlign)
      const textColor =
        stringAttr(raw.attrs, "textColor") ??
        styleObj?.color?.text ??
        extractInlineStyleColor(raw.innerHTML, "color")
      const backgroundColor =
        stringAttr(raw.attrs, "backgroundColor") ??
        styleObj?.color?.background ??
        extractInlineStyleColor(raw.innerHTML, "background-color")
      const fontSize = stringAttr(raw.attrs, "fontSize")
      return {
        type: "paragraph",
        id: nextBlockId("paragraph"),
        text: unescapeHtml(inner),
        ...(align !== undefined ? { align } : {}),
        ...(raw.attrs.dropCap === true ? { dropCap: true } : {}),
        ...(textColor !== undefined ? { textColor } : {}),
        ...(backgroundColor !== undefined ? { backgroundColor } : {}),
        ...(fontSize !== undefined ? { fontSize } : {})
      }
    }

    case "core/heading": {
      const rawLevel = numberAttr(raw.attrs, "level")
      const tagMatch = /^<h([1-6])\b/i.exec(raw.innerHTML.trim())
      const parsedLevel = rawLevel ?? (tagMatch ? Number(tagMatch[1]) : 2)
      const level = (parsedLevel >= 1 && parsedLevel <= 6 ? parsedLevel : 2) as 1 | 2 | 3 | 4 | 5 | 6
      const inner = stripOuterTag(raw.innerHTML, `h${level}`)
      const align = align3(raw.attrs.textAlign ?? raw.attrs.align)
      const styleObj = raw.attrs.style as { color?: { text?: string; background?: string } } | undefined
      const textColor = stringAttr(raw.attrs, "textColor") ?? styleObj?.color?.text
      const backgroundColor = stringAttr(raw.attrs, "backgroundColor") ?? styleObj?.color?.background
      return {
        type: "heading",
        id: nextBlockId("heading"),
        text: unescapeHtml(inner),
        level,
        ...(align !== undefined ? { align } : {}),
        ...(textColor !== undefined ? { textColor } : {}),
        ...(backgroundColor !== undefined ? { backgroundColor } : {})
      }
    }

    case "core/image": {
      const srcMatch = /\bsrc="([^"]*)"/i.exec(raw.innerHTML)
      const altMatch = /\balt="([^"]*)"/i.exec(raw.innerHTML)
      const capMatch = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(raw.innerHTML)
      const mediaId = numberAttr(raw.attrs, "id")
      const align = align5(raw.attrs.align)
      const sizeSlug = stringAttr(raw.attrs, "sizeSlug")
      const width = stringAttr(raw.attrs, "width")
      return {
        type: "image",
        id: nextBlockId("image"),
        ...(mediaId !== undefined ? { mediaId } : {}),
        url: unescapeHtml(srcMatch?.[1] ?? stringAttr(raw.attrs, "url") ?? ""),
        alt: unescapeHtml(altMatch?.[1] ?? stringAttr(raw.attrs, "alt") ?? ""),
        caption: capMatch ? stripTags(capMatch[1] ?? "") : "",
        ...(align !== undefined ? { align } : {}),
        ...(sizeSlug !== undefined ? { sizeSlug } : {}),
        ...(width !== undefined ? { width } : {})
      }
    }

    case "core/list": {
      const ordered = raw.attrs.ordered === true || /^<ol\b/i.test(raw.innerHTML.trim())
      const items: string[] = []
      if (raw.innerBlocks.length > 0) {
        for (const child of raw.innerBlocks) {
          if (child.blockName === "core/list-item") {
            items.push(unescapeHtml(stripOuterTag(child.innerHTML, "li")))
          }
        }
      } else {
        const liRe = /<li\b[^>]*>([\s\S]*?)<\/li>/gi
        let liMatch: RegExpExecArray | null = null
        while ((liMatch = liRe.exec(raw.innerHTML)) !== null) {
          items.push(unescapeHtml(liMatch[1] ?? ""))
        }
      }
      return {
        type: "list",
        id: nextBlockId("list"),
        ordered,
        items: items.length > 0 ? items : [""]
      }
    }

    case "core/quote": {
      const citeMatch = /<cite\b[^>]*>([\s\S]*?)<\/cite>/i.exec(raw.innerHTML)
      const citation = citeMatch ? stripTags(citeMatch[1] ?? "") : ""
      let text = ""
      if (raw.innerBlocks.length > 0) {
        text = raw.innerBlocks
          .map((b) => stripTags(b.innerHTML))
          .filter((s) => s.length > 0)
          .join("\n\n")
      } else {
        const withoutCite = raw.innerHTML.replace(/<cite\b[^>]*>[\s\S]*?<\/cite>/gi, "")
        text = stripTags(withoutCite).trim()
      }
      const align = align3(raw.attrs.align ?? raw.attrs.textAlign)
      return {
        type: "quote",
        id: nextBlockId("quote"),
        text,
        citation,
        ...(align !== undefined ? { align } : {})
      }
    }

    case "core/code": {
      const codeMatch = /<code\b[^>]*>([\s\S]*?)<\/code>/i.exec(raw.innerHTML)
      const content = unescapeHtml(codeMatch?.[1] ?? raw.innerHTML)
      return {
        type: "code",
        id: nextBlockId("code"),
        content
      }
    }

    case "core/columns": {
      const cols = raw.innerBlocks
        .filter((b) => b.blockName === "core/column")
        .map((col) =>
          col.innerBlocks.length > 0
            ? col.innerBlocks.map(rawToEditorBlock)
            : [createEmptyBlock("paragraph")]
        )
      return {
        type: "columns",
        id: nextBlockId("columns"),
        columns:
          cols.length > 0
            ? cols
            : [[createEmptyBlock("paragraph")], [createEmptyBlock("paragraph")]]
      }
    }

    case "core/group": {
      const innerBlocks =
        raw.innerBlocks.length > 0
          ? raw.innerBlocks.map(rawToEditorBlock)
          : [createEmptyBlock("paragraph")]
      const styleObj = raw.attrs.style as { color?: { text?: string; background?: string } } | undefined
      const layoutObj = raw.attrs.layout as { type?: string } | undefined
      const layoutType =
        layoutObj?.type === "flow" || layoutObj?.type === "flex" || layoutObj?.type === "constrained"
          ? layoutObj.type
          : "constrained"
      const backgroundColor = stringAttr(raw.attrs, "backgroundColor") ?? styleObj?.color?.background
      const textColor = stringAttr(raw.attrs, "textColor") ?? styleObj?.color?.text
      return {
        type: "group",
        id: nextBlockId("group"),
        innerBlocks,
        layoutType,
        ...(backgroundColor !== undefined ? { backgroundColor } : {}),
        ...(textColor !== undefined ? { textColor } : {})
      }
    }

    case "core/buttons": {
      const buttons: ButtonItem[] = []
      for (const child of raw.innerBlocks) {
        if (child.blockName === "core/button") {
          const hrefMatch = /\bhref="([^"]*)"/i.exec(child.innerHTML)
          const text = stripTags(child.innerHTML).trim() || "Button"
          const styleObj = child.attrs.style as { color?: { text?: string; background?: string } } | undefined
          const backgroundColor = stringAttr(child.attrs, "backgroundColor") ?? styleObj?.color?.background
          const textColor = stringAttr(child.attrs, "textColor") ?? styleObj?.color?.text
          buttons.push({
            id: nextBlockId("btn"),
            text,
            url: unescapeHtml(hrefMatch?.[1] ?? "#"),
            ...(backgroundColor !== undefined ? { backgroundColor } : {}),
            ...(textColor !== undefined ? { textColor } : {})
          })
        }
      }
      const layoutObj = raw.attrs.layout as { justifyContent?: string } | undefined
      const align = align3(layoutObj?.justifyContent)
      return {
        type: "buttons",
        id: nextBlockId("buttons"),
        buttons:
          buttons.length > 0 ? buttons : [{ id: nextBlockId("btn"), text: "Button", url: "#" }],
        ...(align !== undefined ? { align } : {})
      }
    }

    case "core/separator": {
      const className = stringAttr(raw.attrs, "className") ?? raw.innerHTML
      const style = className.includes("is-style-wide")
        ? "wide"
        : className.includes("is-style-dots")
          ? "dots"
          : "default"
      return {
        type: "separator",
        id: nextBlockId("separator"),
        style
      }
    }

    case "core/spacer": {
      const heightStr = stringAttr(raw.attrs, "height") ?? "64px"
      const parsed = Number.parseInt(heightStr, 10)
      return {
        type: "spacer",
        id: nextBlockId("spacer"),
        height: Number.isFinite(parsed) && parsed > 0 ? parsed : 64
      }
    }

    case "core/table": {
      const theadMatch = /<thead\b[^>]*>([\s\S]*?)<\/thead>/i.exec(raw.innerHTML)
      const tbodyMatch = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(raw.innerHTML)
      const capMatch = /<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>/i.exec(raw.innerHTML)

      const extractRowCells = (rowHtml: string): string[] => {
        const cells: string[] = []
        const cellRe = /<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/gi
        let cm: RegExpExecArray | null = null
        while ((cm = cellRe.exec(rowHtml)) !== null) {
          cells.push(stripTags(cm[1] ?? ""))
        }
        return cells
      }

      const headers = theadMatch ? extractRowCells(theadMatch[1] ?? "") : []
      const rows: string[][] = []
      const bodySource = tbodyMatch?.[1] ?? raw.innerHTML
      const trRe = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
      let trMatch: RegExpExecArray | null = null
      while ((trMatch = trRe.exec(bodySource)) !== null) {
        if (theadMatch && theadMatch[1]?.includes(trMatch[0])) continue
        const cells = extractRowCells(trMatch[1] ?? "")
        if (cells.length > 0) rows.push(cells)
      }

      return {
        type: "table",
        id: nextBlockId("table"),
        hasHeader: headers.length > 0,
        headers: headers.length > 0 ? headers : ["Column 1", "Column 2"],
        rows: rows.length > 0 ? rows : [["", ""]],
        caption: capMatch ? stripTags(capMatch[1] ?? "") : ""
      }
    }

    case "core/html":
      return {
        type: "html",
        id: nextBlockId("html"),
        content: raw.innerHTML
      }

    case "core/shortcode":
      return {
        type: "shortcode",
        id: nextBlockId("shortcode"),
        text: raw.innerHTML.trim()
      }

    default:
      return {
        type: "opaque",
        id: nextBlockId("opaque"),
        blockName: raw.blockName,
        attrs: raw.attrs,
        rawMarkup: raw.rawMarkup
      }
  }
}

export function parseGutenbergContent(html: string): ReadonlyArray<EditorBlock> {
  if (!html || html.trim().length === 0) {
    return []
  }
  return parseRawBlocks(html).map(rawToEditorBlock)
}

// ---------------------------------------------------------------------------
// Structured EditorBlock -> Canonical Gutenberg Block HTML
// ---------------------------------------------------------------------------

function serializeBlock(block: EditorBlock): string {
  switch (block.type) {
    case "paragraph": {
      const attrs: Record<string, unknown> = {}
      const classes: string[] = []
      const styles: string[] = []
      if (block.align) {
        attrs.align = block.align
        classes.push(`has-text-align-${block.align}`)
      }
      if (block.dropCap) {
        attrs.dropCap = true
        classes.push("has-drop-cap")
      }
      const colorStyle: Record<string, string> = {}
      if (block.textColor) {
        if (block.textColor.startsWith("#") || block.textColor.startsWith("rgb")) {
          colorStyle.text = block.textColor
          styles.push(`color:${block.textColor}`)
          classes.push("has-text-color")
        } else {
          attrs.textColor = block.textColor
          classes.push(`has-${block.textColor}-color`, "has-text-color")
        }
      }
      if (block.backgroundColor) {
        if (block.backgroundColor.startsWith("#") || block.backgroundColor.startsWith("rgb")) {
          colorStyle.background = block.backgroundColor
          styles.push(`background-color:${block.backgroundColor}`)
          classes.push("has-background")
        } else {
          attrs.backgroundColor = block.backgroundColor
          classes.push(`has-${block.backgroundColor}-background-color`, "has-background")
        }
      }
      if (Object.keys(colorStyle).length > 0) {
        attrs.style = { color: colorStyle }
      }
      if (block.fontSize) {
        attrs.fontSize = block.fontSize
        classes.push(`has-${block.fontSize}-font-size`)
      }
      const body = escapeHtml(block.text).replaceAll("\n", "<br>")
      return `<!-- wp:paragraph${formatBlockCommentAttrs(attrs)} -->\n<p${buildClassAttr(classes)}${buildStyleAttr(styles)}>${body}</p>\n<!-- /wp:paragraph -->`
    }

    case "heading": {
      const attrs: Record<string, unknown> = {}
      if (block.level !== 2) attrs.level = block.level
      const classes: string[] = ["wp-block-heading"]
      const styles: string[] = []
      if (block.align) {
        attrs.textAlign = block.align
        classes.push(`has-text-align-${block.align}`)
      }
      const colorStyle: Record<string, string> = {}
      if (block.textColor) {
        if (block.textColor.startsWith("#")) {
          colorStyle.text = block.textColor
          styles.push(`color:${block.textColor}`)
          classes.push("has-text-color")
        } else {
          attrs.textColor = block.textColor
          classes.push(`has-${block.textColor}-color`, "has-text-color")
        }
      }
      if (block.backgroundColor) {
        if (block.backgroundColor.startsWith("#")) {
          colorStyle.background = block.backgroundColor
          styles.push(`background-color:${block.backgroundColor}`)
          classes.push("has-background")
        } else {
          attrs.backgroundColor = block.backgroundColor
          classes.push(`has-${block.backgroundColor}-background-color`, "has-background")
        }
      }
      if (Object.keys(colorStyle).length > 0) {
        attrs.style = { color: colorStyle }
      }
      const tag = `h${block.level}`
      return `<!-- wp:heading${formatBlockCommentAttrs(attrs)} -->\n<${tag}${buildClassAttr(classes)}${buildStyleAttr(styles)}>${escapeHtml(block.text)}</${tag}>\n<!-- /wp:heading -->`
    }

    case "image": {
      const attrs: Record<string, unknown> = {}
      if (block.mediaId !== undefined) attrs.id = block.mediaId
      if (block.sizeSlug) attrs.sizeSlug = block.sizeSlug
      if (block.align) attrs.align = block.align
      if (block.width) attrs.width = block.width
      const classes = [
        "wp-block-image",
        block.align ? `align${block.align}` : undefined,
        block.sizeSlug ? `size-${block.sizeSlug}` : undefined,
        block.width ? "is-resized" : undefined
      ]
      const imgClass = block.mediaId !== undefined ? ` class="wp-image-${block.mediaId}"` : ""
      const imgStyle = block.width ? ` style="width:${escapeHtml(block.width)}"` : ""
      const captionHtml =
        block.caption.trim().length > 0
          ? `<figcaption class="wp-element-caption">${escapeHtml(block.caption)}</figcaption>`
          : ""
      return `<!-- wp:image${formatBlockCommentAttrs(attrs)} -->\n<figure${buildClassAttr(classes)}><img src="${escapeHtml(block.url)}" alt="${escapeHtml(block.alt)}"${imgClass}${imgStyle}/>${captionHtml}</figure>\n<!-- /wp:image -->`
    }

    case "list": {
      const attrs: Record<string, unknown> = block.ordered ? { ordered: true } : {}
      const tag = block.ordered ? "ol" : "ul"
      const itemsHtml = block.items
        .map((item) => `<!-- wp:list-item -->\n<li>${escapeHtml(item)}</li>\n<!-- /wp:list-item -->`)
        .join("\n")
      return `<!-- wp:list${formatBlockCommentAttrs(attrs)} -->\n<${tag} class="wp-block-list">${itemsHtml}</${tag}>\n<!-- /wp:list -->`
    }

    case "quote": {
      const attrs: Record<string, unknown> = {}
      const classes = ["wp-block-quote", block.align ? `has-text-align-${block.align}` : undefined]
      if (block.align) attrs.align = block.align
      const paragraphs = block.text
        .split(/\n{2,}/)
        .map(
          (p) =>
            `<!-- wp:paragraph -->\n<p>${escapeHtml(p).replaceAll("\n", "<br>")}</p>\n<!-- /wp:paragraph -->`
        )
        .join("\n")
      const cite = block.citation.trim().length > 0 ? `<cite>${escapeHtml(block.citation)}</cite>` : ""
      return `<!-- wp:quote${formatBlockCommentAttrs(attrs)} -->\n<blockquote${buildClassAttr(classes)}>${paragraphs}${cite}</blockquote>\n<!-- /wp:quote -->`
    }

    case "code":
      return `<!-- wp:code -->\n<pre class="wp-block-code"><code>${escapeHtml(block.content)}</code></pre>\n<!-- /wp:code -->`

    case "columns": {
      const inner = block.columns
        .map((colBlocks) => {
          const serializedCol = serializeGutenbergBlocks(colBlocks)
          return `<!-- wp:column -->\n<div class="wp-block-column">${serializedCol}</div>\n<!-- /wp:column -->`
        })
        .join("\n\n")
      return `<!-- wp:columns -->\n<div class="wp-block-columns">${inner}</div>\n<!-- /wp:columns -->`
    }

    case "group": {
      const attrs: Record<string, unknown> = {
        layout: { type: block.layoutType ?? "constrained" }
      }
      const classes = ["wp-block-group"]
      const styles: string[] = []
      const colorStyle: Record<string, string> = {}
      if (block.backgroundColor) {
        colorStyle.background = block.backgroundColor
        styles.push(`background-color:${block.backgroundColor}`)
        classes.push("has-background")
      }
      if (block.textColor) {
        colorStyle.text = block.textColor
        styles.push(`color:${block.textColor}`)
        classes.push("has-text-color")
      }
      if (Object.keys(colorStyle).length > 0) attrs.style = { color: colorStyle }
      const inner = serializeGutenbergBlocks(block.innerBlocks)
      return `<!-- wp:group${formatBlockCommentAttrs(attrs)} -->\n<div${buildClassAttr(classes)}${buildStyleAttr(styles)}>${inner}</div>\n<!-- /wp:group -->`
    }

    case "buttons": {
      const attrs: Record<string, unknown> = block.align
        ? { layout: { type: "flex", justifyContent: block.align } }
        : {}
      const inner = block.buttons
        .map((btn) => {
          const btnAttrs: Record<string, unknown> = {}
          const styles: string[] = []
          const classes = ["wp-block-button__link", "wp-element-button"]
          const colorStyle: Record<string, string> = {}
          if (btn.backgroundColor) {
            colorStyle.background = btn.backgroundColor
            styles.push(`background-color:${btn.backgroundColor}`)
            classes.push("has-background")
          }
          if (btn.textColor) {
            colorStyle.text = btn.textColor
            styles.push(`color:${btn.textColor}`)
            classes.push("has-text-color")
          }
          if (Object.keys(colorStyle).length > 0) btnAttrs.style = { color: colorStyle }
          return `<!-- wp:button${formatBlockCommentAttrs(btnAttrs)} -->\n<div class="wp-block-button"><a${buildClassAttr(classes)} href="${escapeHtml(btn.url)}"${buildStyleAttr(styles)}>${escapeHtml(btn.text)}</a></div>\n<!-- /wp:button -->`
        })
        .join("\n")
      return `<!-- wp:buttons${formatBlockCommentAttrs(attrs)} -->\n<div class="wp-block-buttons">${inner}</div>\n<!-- /wp:buttons -->`
    }

    case "separator": {
      const styleClass =
        block.style === "wide"
          ? "is-style-wide"
          : block.style === "dots"
            ? "is-style-dots"
            : undefined
      const attrs: Record<string, unknown> = styleClass ? { className: styleClass } : {}
      const classes = ["wp-block-separator", "has-alpha-channel-opacity", styleClass]
      return `<!-- wp:separator${formatBlockCommentAttrs(attrs)} -->\n<hr${buildClassAttr(classes)}/>\n<!-- /wp:separator -->`
    }

    case "spacer": {
      const height = `${Math.max(8, Math.round(block.height))}px`
      return `<!-- wp:spacer ${JSON.stringify({ height })} -->\n<div style="height:${height}" aria-hidden="true" class="wp-block-spacer"></div>\n<!-- /wp:spacer -->`
    }

    case "table": {
      const thead = block.hasHeader
        ? `<thead><tr>${block.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>`
        : ""
      const tbody = `<tbody>${block.rows
        .map((r) => `<tr>${r.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody>`
      const caption =
        block.caption.trim().length > 0
          ? `<figcaption class="wp-element-caption">${escapeHtml(block.caption)}</figcaption>`
          : ""
      return `<!-- wp:table -->\n<figure class="wp-block-table"><table>${thead}${tbody}</table>${caption}</figure>\n<!-- /wp:table -->`
    }

    case "html":
      return `<!-- wp:html -->\n${block.content}\n<!-- /wp:html -->`

    case "shortcode":
      return `<!-- wp:shortcode -->\n${block.text}\n<!-- /wp:shortcode -->`

    case "opaque":
      return block.rawMarkup
  }
}

export function serializeGutenbergBlocks(blocks: ReadonlyArray<EditorBlock>): string {
  return blocks.map(serializeBlock).join("\n\n")
}

// ---------------------------------------------------------------------------
// Document Outline & Statistics
// ---------------------------------------------------------------------------

export interface DocumentStats {
  readonly words: number
  readonly characters: number
  readonly blocks: number
  readonly headings: ReadonlyArray<{ readonly id: string; readonly level: number; readonly text: string }>
}

function extractPlainText(block: EditorBlock): string {
  switch (block.type) {
    case "paragraph":
    case "heading":
      return block.text
    case "image":
      return `${block.alt} ${block.caption}`
    case "list":
      return block.items.join(" ")
    case "quote":
      return `${block.text} ${block.citation}`
    case "code":
      return block.content
    case "columns":
      return block.columns.flatMap((c) => c.map(extractPlainText)).join(" ")
    case "group":
      return block.innerBlocks.map(extractPlainText).join(" ")
    case "buttons":
      return block.buttons.map((b) => b.text).join(" ")
    case "table":
      return `${block.headers.join(" ")} ${block.rows.flat().join(" ")} ${block.caption}`
    case "html":
      return stripTags(block.content)
    case "shortcode":
      return block.text
    case "opaque":
      return stripTags(block.rawMarkup)
    case "separator":
    case "spacer":
      return ""
  }
}

export function computeDocumentStats(blocks: ReadonlyArray<EditorBlock>): DocumentStats {
  const headings: Array<{ readonly id: string; readonly level: number; readonly text: string }> = []
  let totalBlocks = 0

  const walk = (list: ReadonlyArray<EditorBlock>) => {
    for (const b of list) {
      totalBlocks += 1
      if (b.type === "heading") {
        headings.push({ id: b.id, level: b.level, text: b.text || "(Empty heading)" })
      } else if (b.type === "columns") {
        for (const col of b.columns) walk(col)
      } else if (b.type === "group") {
        walk(b.innerBlocks)
      }
    }
  }
  walk(blocks)

  const combined = blocks.map(extractPlainText).join(" ").trim()
  const words = combined.length === 0 ? 0 : combined.split(/\s+/).length
  return {
    words,
    characters: combined.length,
    blocks: totalBlocks,
    headings
  }
}

export interface BlockCatalogEntry {
  readonly type: InsertableBlockType
  readonly label: string
  readonly category: "Text" | "Media" | "Design" | "Widgets"
  readonly description: string
  readonly keywords: string
}

export const BLOCK_CATALOG: ReadonlyArray<BlockCatalogEntry> = [
  { type: "paragraph", label: "Paragraph", category: "Text", description: "Start with the basic building block of all narrative.", keywords: "text p body" },
  { type: "heading", label: "Heading", category: "Text", description: "Introduce new sections and organize content.", keywords: "h1 h2 h3 title" },
  { type: "list", label: "List", category: "Text", description: "Create a bulleted or numbered list.", keywords: "ul ol bullet numbered" },
  { type: "quote", label: "Quote", category: "Text", description: "Give quoted text visual emphasis.", keywords: "blockquote citation" },
  { type: "code", label: "Code", category: "Text", description: "Display code snippets that respect spacing and tabs.", keywords: "pre snippet" },
  { type: "table", label: "Table", category: "Text", description: "Create structured content in rows and columns.", keywords: "grid rows cols" },
  { type: "image", label: "Image", category: "Media", description: "Insert an image from Media Library or URL.", keywords: "img photo picture media" },
  { type: "buttons", label: "Buttons", category: "Design", description: "Prompt visitors to take action with button links.", keywords: "cta link button" },
  { type: "columns", label: "Columns", category: "Design", description: "Display content in multiple side-by-side columns.", keywords: "layout grid 2col" },
  { type: "group", label: "Group", category: "Design", description: "Gather blocks in a styled layout container.", keywords: "container box section" },
  { type: "separator", label: "Separator", category: "Design", description: "Create a thematic break between sections.", keywords: "hr divider line" },
  { type: "spacer", label: "Spacer", category: "Design", description: "Add white space between blocks and customize its height.", keywords: "gap padding margin" },
  { type: "html", label: "Custom HTML", category: "Widgets", description: "Add custom HTML code and preview it.", keywords: "embed markup raw" },
  { type: "shortcode", label: "Shortcode", category: "Widgets", description: "Insert a shortcode.", keywords: "bracket gallery caption" }
]

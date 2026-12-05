/**
 * Lossless PHP `serialize()` / `unserialize()` AST parser, encoder, and
 * byte-length-recalculating URL search/replace (`phpSearchReplaceUrls`).
 *
 * Operates on UTF-8 byte lengths (`s:<utf8ByteLen>:"...";`) so multibyte characters
 * and nested/serialized `wp_options` / `wp_postmeta` values never corrupt.
 */

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export const utf8ByteLength = (str: string): number => textEncoder.encode(str).byteLength

export type PhpValue =
  | { readonly kind: "null" }
  | { readonly kind: "bool"; readonly value: boolean }
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "float"; readonly value: string }
  | { readonly kind: "string"; readonly value: string }
  | { readonly kind: "array"; readonly entries: ReadonlyArray<readonly [PhpKey, PhpValue]> }
  | {
      readonly kind: "object"
      readonly className: string
      readonly entries: ReadonlyArray<readonly [PhpKey, PhpValue]>
    }
  | { readonly kind: "custom_object"; readonly className: string; readonly payload: string }
  | { readonly kind: "ref"; readonly tag: "r" | "R"; readonly index: number }

export type PhpKey =
  | { readonly kind: "int"; readonly value: number }
  | { readonly kind: "string"; readonly value: string }

interface ParseState {
  readonly bytes: Uint8Array
  pos: number
}

const expectByte = (state: ParseState, expected: number): void => {
  if (state.pos >= state.bytes.length || state.bytes[state.pos] !== expected) {
    throw new Error(
      `PHP unserialize error at byte ${state.pos}: expected '${String.fromCharCode(expected)}'`
    )
  }
  state.pos++
}

const readUntilByte = (state: ParseState, delimiter: number): string => {
  const start = state.pos
  while (state.pos < state.bytes.length && state.bytes[state.pos] !== delimiter) {
    state.pos++
  }
  if (state.pos >= state.bytes.length) {
    throw new Error(`PHP unserialize error: unexpected EOF looking for '${String.fromCharCode(delimiter)}'`)
  }
  const str = textDecoder.decode(state.bytes.subarray(start, state.pos))
  state.pos++ // consume delimiter
  return str
}

const readUtf8Bytes = (state: ParseState, byteLen: number): string => {
  if (!Number.isInteger(byteLen) || byteLen < 0 || state.pos + byteLen > state.bytes.length) {
    throw new Error(`PHP unserialize error: invalid byte length ${byteLen} at offset ${state.pos}`)
  }
  const slice = state.bytes.subarray(state.pos, state.pos + byteLen)
  state.pos += byteLen
  return textDecoder.decode(slice)
}

const parsePhpKey = (state: ParseState): PhpKey => {
  const val = parsePhpNode(state)
  if (val.kind === "int" || val.kind === "string") {
    return val
  }
  throw new Error(`PHP unserialize error: invalid array/object key kind '${val.kind}'`)
}

const parsePhpNode = (state: ParseState): PhpValue => {
  if (state.pos >= state.bytes.length) {
    throw new Error("PHP unserialize error: unexpected EOF")
  }
  const tag = String.fromCharCode(state.bytes[state.pos++]!)
  switch (tag) {
    case "N": {
      expectByte(state, 0x3b) // ;
      return { kind: "null" }
    }
    case "b": {
      expectByte(state, 0x3a) // :
      const raw = readUntilByte(state, 0x3b)
      if (raw !== "0" && raw !== "1") {
        throw new Error(`PHP unserialize error: invalid bool '${raw}'`)
      }
      return { kind: "bool", value: raw === "1" }
    }
    case "i": {
      expectByte(state, 0x3a)
      const raw = readUntilByte(state, 0x3b)
      const parsed = Number.parseInt(raw, 10)
      if (!Number.isFinite(parsed)) {
        throw new Error(`PHP unserialize error: invalid int '${raw}'`)
      }
      return { kind: "int", value: parsed }
    }
    case "d": {
      expectByte(state, 0x3a)
      const raw = readUntilByte(state, 0x3b)
      return { kind: "float", value: raw }
    }
    case "s": {
      expectByte(state, 0x3a)
      const lenStr = readUntilByte(state, 0x3a)
      const byteLen = Number.parseInt(lenStr, 10)
      expectByte(state, 0x22) // "
      const value = readUtf8Bytes(state, byteLen)
      expectByte(state, 0x22) // "
      expectByte(state, 0x3b) // ;
      return { kind: "string", value }
    }
    case "a": {
      expectByte(state, 0x3a)
      const countStr = readUntilByte(state, 0x3a)
      const count = Number.parseInt(countStr, 10)
      if (!Number.isInteger(count) || count < 0) {
        throw new Error(`PHP unserialize error: invalid array count '${countStr}'`)
      }
      expectByte(state, 0x7b) // {
      const entries: Array<readonly [PhpKey, PhpValue]> = []
      for (let i = 0; i < count; i++) {
        const k = parsePhpKey(state)
        const v = parsePhpNode(state)
        entries.push([k, v])
      }
      expectByte(state, 0x7d) // }
      return { kind: "array", entries }
    }
    case "O": {
      expectByte(state, 0x3a)
      const clsLen = Number.parseInt(readUntilByte(state, 0x3a), 10)
      expectByte(state, 0x22)
      const className = readUtf8Bytes(state, clsLen)
      expectByte(state, 0x22)
      expectByte(state, 0x3a)
      const count = Number.parseInt(readUntilByte(state, 0x3a), 10)
      if (!Number.isInteger(count) || count < 0) {
        throw new Error(`PHP unserialize error: invalid object prop count`)
      }
      expectByte(state, 0x7b)
      const entries: Array<readonly [PhpKey, PhpValue]> = []
      for (let i = 0; i < count; i++) {
        const k = parsePhpKey(state)
        const v = parsePhpNode(state)
        entries.push([k, v])
      }
      expectByte(state, 0x7d)
      return { kind: "object", className, entries }
    }
    case "C": {
      expectByte(state, 0x3a)
      const clsLen = Number.parseInt(readUntilByte(state, 0x3a), 10)
      expectByte(state, 0x22)
      const className = readUtf8Bytes(state, clsLen)
      expectByte(state, 0x22)
      expectByte(state, 0x3a)
      const payloadLen = Number.parseInt(readUntilByte(state, 0x3a), 10)
      expectByte(state, 0x7b)
      const payload = readUtf8Bytes(state, payloadLen)
      expectByte(state, 0x7d)
      return { kind: "custom_object", className, payload }
    }
    case "r":
    case "R": {
      expectByte(state, 0x3a)
      const idx = Number.parseInt(readUntilByte(state, 0x3b), 10)
      return { kind: "ref", tag, index: idx }
    }
    default:
      throw new Error(`PHP unserialize error: unsupported type tag '${tag}' at byte ${state.pos - 1}`)
  }
}

export const parsePhpSerialized = (input: string): PhpValue => {
  const state: ParseState = { bytes: textEncoder.encode(input), pos: 0 }
  const node = parsePhpNode(state)
  while (state.pos < state.bytes.length && (state.bytes[state.pos] === 0x20 || state.bytes[state.pos] === 0x0a || state.bytes[state.pos] === 0x0d || state.bytes[state.pos] === 0x09)) {
    state.pos++
  }
  if (state.pos !== state.bytes.length) {
    throw new Error(`PHP unserialize error: trailing data at byte ${state.pos}`)
  }
  return node
}

export const serializePhpNode = (node: PhpValue): string => {
  switch (node.kind) {
    case "null":
      return "N;"
    case "bool":
      return `b:${node.value ? 1 : 0};`
    case "int":
      return `i:${Math.trunc(node.value)};`
    case "float":
      return `d:${node.value};`
    case "string":
      return `s:${utf8ByteLength(node.value)}:"${node.value}";`
    case "array": {
      const body = node.entries
        .map(([k, v]) => `${serializePhpNode(k)}${serializePhpNode(v)}`)
        .join("")
      return `a:${node.entries.length}:{${body}}`
    }
    case "object": {
      const body = node.entries
        .map(([k, v]) => `${serializePhpNode(k)}${serializePhpNode(v)}`)
        .join("")
      return `O:${utf8ByteLength(node.className)}:"${node.className}":${node.entries.length}:{${body}}`
    }
    case "custom_object":
      return `C:${utf8ByteLength(node.className)}:"${node.className}":${utf8ByteLength(node.payload)}:{${node.payload}}`
    case "ref":
      return `${node.tag}:${node.index};`
  }
}

/**
 * Converts a plain JS value into a PHP serialized string (matching WordPress `maybe_serialize`).
 */
export const phpSerialize = (value: unknown): string => {
  if (value === null || value === undefined) return "N;"
  if (typeof value === "boolean") return `b:${value ? 1 : 0};`
  if (typeof value === "number") {
    return Number.isInteger(value) ? `i:${value};` : `d:${String(value)};`
  }
  if (typeof value === "string") {
    return `s:${utf8ByteLength(value)}:"${value}";`
  }
  if (Array.isArray(value)) {
    const body = value.map((item, idx) => `i:${idx};${phpSerialize(item)}`).join("")
    return `a:${value.length}:{${body}}`
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
    const body = entries
      .map(([k, v]) => {
        const keyNode = /^\d+$/.test(k) ? `i:${Number.parseInt(k, 10)};` : `s:${utf8ByteLength(k)}:"${k}";`
        return `${keyNode}${phpSerialize(v)}`
      })
      .join("")
    return `a:${entries.length}:{${body}}`
  }
  return "N;"
}

/**
 * Converts a PHP serialized string to a plain JS value.
 */
export const phpUnserialize = (input: string): unknown => {
  const node = parsePhpSerialized(input)
  const toJs = (v: PhpValue): unknown => {
    switch (v.kind) {
      case "null":
        return null
      case "bool":
        return v.value
      case "int":
        return v.value
      case "float":
        return Number(v.value)
      case "string":
        return v.value
      case "array": {
        const isSequentialList =
          v.entries.length > 0 &&
          v.entries.every(([k], idx) => k.kind === "int" && k.value === idx)
        if (isSequentialList) {
          return v.entries.map(([, val]) => toJs(val))
        }
        const obj: Record<string, unknown> = {}
        for (const [k, val] of v.entries) {
          obj[String(k.value)] = toJs(val)
        }
        return obj
      }
      case "object": {
        const obj: Record<string, unknown> = { __PHP_Class__: v.className }
        for (const [k, val] of v.entries) {
          obj[String(k.value)] = toJs(val)
        }
        return obj
      }
      case "custom_object":
        return { __PHP_Class__: v.className, __payload__: v.payload }
      case "ref":
        return null
    }
  }
  return toJs(node)
}

export const isPhpSerialized = (data: string): boolean => {
  const trimmed = data.trim()
  if (trimmed === "N;") return true
  if (trimmed.length < 4 || trimmed[1] !== ":") return false
  const tag = trimmed[0]!
  const last = trimmed[trimmed.length - 1]!
  if (tag === "b" || tag === "i" || tag === "d" || tag === "s") {
    if (last !== ";") return false
  } else if (tag === "a" || tag === "O" || tag === "C") {
    if (last !== "}") return false
  } else {
    return false
  }
  try {
    parsePhpSerialized(trimmed)
    return true
  } catch {
    return false
  }
}

const replaceAllCount = (input: string, from: string, to: string): { readonly value: string; readonly count: number } => {
  if (!from || !input.includes(from)) {
    return { value: input, count: 0 }
  }
  const parts = input.split(from)
  return {
    value: parts.join(to),
    count: parts.length - 1
  }
}

const replaceInPhpNode = (
  node: PhpValue,
  fromUrl: string,
  toUrl: string,
  depth: number
): { readonly node: PhpValue; readonly replacements: number } => {
  switch (node.kind) {
    case "string": {
      if (depth < 6 && isPhpSerialized(node.value)) {
        const nested = phpSearchReplaceUrls(node.value, fromUrl, toUrl, depth + 1)
        return {
          node: { kind: "string", value: nested.value },
          replacements: nested.replacements
        }
      }
      const replaced = replaceAllCount(node.value, fromUrl, toUrl)
      return {
        node: { kind: "string", value: replaced.value },
        replacements: replaced.count
      }
    }
    case "array": {
      let total = 0
      const entries = node.entries.map(([k, v]): readonly [PhpKey, PhpValue] => {
        let nextKey = k
        if (k.kind === "string" && k.value.includes(fromUrl)) {
          const rk = replaceAllCount(k.value, fromUrl, toUrl)
          total += rk.count
          nextKey = { kind: "string", value: rk.value }
        }
        const rv = replaceInPhpNode(v, fromUrl, toUrl, depth)
        total += rv.replacements
        return [nextKey, rv.node]
      })
      return { node: { kind: "array", entries }, replacements: total }
    }
    case "object": {
      let total = 0
      const entries = node.entries.map(([k, v]): readonly [PhpKey, PhpValue] => {
        const rv = replaceInPhpNode(v, fromUrl, toUrl, depth)
        total += rv.replacements
        return [k, rv.node]
      })
      return { node: { kind: "object", className: node.className, entries }, replacements: total }
    }
    case "custom_object": {
      const replaced = replaceAllCount(node.payload, fromUrl, toUrl)
      return {
        node: { kind: "custom_object", className: node.className, payload: replaced.value },
        replacements: replaced.count
      }
    }
    default:
      return { node, replacements: 0 }
  }
}

/**
 * PHP-serialization-safe URL search & replace.
 *
 * - If `value` is a PHP serialized string, parses it into an AST, replaces occurrences of
 *   `fromUrl` with `toUrl` (including nested serialized strings), and re-serializes with
 *   exact UTF-8 byte lengths (`s:<byteLen>:"..."`).
 * - Otherwise performs plain string replacement.
 */
export const phpSearchReplaceUrls = (
  value: string,
  fromUrl: string,
  toUrl: string,
  depth = 0
): { readonly value: string; readonly replacements: number } => {
  if (!fromUrl || fromUrl === toUrl || !value.includes(fromUrl)) {
    return { value, replacements: 0 }
  }
  if (isPhpSerialized(value)) {
    try {
      const parsed = parsePhpSerialized(value)
      const updated = replaceInPhpNode(parsed, fromUrl, toUrl, depth)
      if (updated.replacements === 0) {
        return { value, replacements: 0 }
      }
      return {
        value: serializePhpNode(updated.node),
        replacements: updated.replacements
      }
    } catch {
      // Fall through to plain replace if malformed
    }
  }
  const plain = replaceAllCount(value, fromUrl, toUrl)
  return { value: plain.value, replacements: plain.count }
}

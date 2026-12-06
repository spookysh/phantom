export const MAX_NQL_LENGTH = 4096
export const MAX_NQL_DEPTH = 16

export type NqlAst =
  | { readonly $and: ReadonlyArray<NqlAst> }
  | { readonly $or: ReadonlyArray<NqlAst> }
  | { readonly $nor: ReadonlyArray<NqlAst> }
  | { readonly [prop: string]: NqlPropExpr }

export type NqlPropExpr =
  | NqlScalar
  | { readonly $ne: NqlScalar }
  | { readonly $gt: NqlScalar }
  | { readonly $gte: NqlScalar }
  | { readonly $lt: NqlScalar }
  | { readonly $lte: NqlScalar }
  | { readonly $in: ReadonlyArray<NqlScalar> }
  | { readonly $nin: ReadonlyArray<NqlScalar> }
  | { readonly $all: ReadonlyArray<NqlScalar> }
  | { readonly $regex: RegExp }
  | { readonly $not: RegExp }

export type NqlScalar = string | number | boolean | null

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const resolveRelativeDate = (raw: string): string | null => {
  if (raw === "now") return new Date().toISOString()
  const m = /^now([+-])(\d+)(s|m|h|d|w|M|y)$/.exec(raw)
  if (!m) return null
  const sign = m[1] === "+" ? 1 : -1
  const amount = Number.parseInt(m[2]!, 10) * sign
  const unit = m[3]!
  const d = new Date()
  switch (unit) {
    case "s":
      d.setUTCSeconds(d.getUTCSeconds() + amount)
      break
    case "m":
      d.setUTCMinutes(d.getUTCMinutes() + amount)
      break
    case "h":
      d.setUTCHours(d.getUTCHours() + amount)
      break
    case "d":
      d.setUTCDate(d.getUTCDate() + amount)
      break
    case "w":
      d.setUTCDate(d.getUTCDate() + amount * 7)
      break
    case "M":
      d.setUTCMonth(d.getUTCMonth() + amount)
      break
    case "y":
      d.setUTCFullYear(d.getUTCFullYear() + amount)
      break
  }
  return d.toISOString()
}

class NqlParser {
  private i = 0
  private readonly len: number

  constructor(private readonly src: string) {
    this.len = src.length
  }

  private skipWs(): void {
    while (this.i < this.len) {
      const c = this.src.charCodeAt(this.i)
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) this.i++
      else break
    }
  }

  private peek(): string {
    return this.i < this.len ? this.src[this.i]! : ""
  }

  parse(): NqlAst {
    this.skipWs()
    if (this.i >= this.len) throw new Error("Empty NQL filter")
    const node = this.parseOr(0)
    this.skipWs()
    if (this.i < this.len) {
      throw new Error(`Unexpected token "${this.src.slice(this.i, this.i + 12)}" at position ${this.i}`)
    }
    return node
  }

  private parseOr(depth: number): NqlAst {
    if (depth > MAX_NQL_DEPTH) throw new Error(`NQL filter nesting exceeds max depth (${MAX_NQL_DEPTH})`)
    const parts: NqlAst[] = [this.parseAnd(depth)]
    for (;;) {
      this.skipWs()
      if (this.peek() !== ",") break
      this.i++
      parts.push(this.parseAnd(depth))
    }
    return parts.length === 1 ? parts[0]! : { $or: parts }
  }

  private parseAnd(depth: number): NqlAst {
    const parts: NqlAst[] = [this.parseTerm(depth)]
    for (;;) {
      this.skipWs()
      if (this.peek() !== "+") break
      this.i++
      parts.push(this.parseTerm(depth))
    }
    return parts.length === 1 ? parts[0]! : { $and: parts }
  }

  private parseTerm(depth: number): NqlAst {
    this.skipWs()
    if (this.peek() === "(") {
      this.i++
      const inner = this.parseOr(depth + 1)
      this.skipWs()
      if (this.peek() !== ")") throw new Error(`Expected ')' at position ${this.i}`)
      this.i++
      return inner
    }
    if (this.peek() === "-" && this.src[this.i + 1] === "(") {
      this.i += 2
      const inner = this.parseOr(depth + 1)
      this.skipWs()
      if (this.peek() !== ")") throw new Error(`Expected ')' at position ${this.i}`)
      this.i++
      return { $nor: [inner] }
    }
    return this.parseFilter()
  }

  private parseProp(): string {
    this.skipWs()
    const start = this.i
    while (this.i < this.len && /[a-zA-Z0-9_.-]/.test(this.src[this.i]!)) {
      this.i++
    }
    const prop = this.src.slice(start, this.i)
    if (!prop || !/^[a-zA-Z_][a-zA-Z0-9_.-]*$/.test(prop)) {
      throw new Error(`Expected property name at position ${start}`)
    }
    return prop
  }

  private parseFilter(): NqlAst {
    const prop = this.parseProp()
    this.skipWs()
    if (this.peek() !== ":") {
      throw new Error(`Expected ':' after "${prop}" at position ${this.i}`)
    }
    this.i++
    this.skipWs()

    let negated = false
    if (this.peek() === "-") {
      negated = true
      this.i++
      this.skipWs()
    }

    if (this.peek() === "[") {
      const { mode, items } = this.parseList()
      if (mode === "all") {
        const expr: NqlAst = { [prop]: { $all: items } }
        return negated ? { $nor: [expr] } : expr
      }
      return { [prop]: negated ? { $nin: items } : { $in: items } }
    }

    const two = this.src.slice(this.i, this.i + 2)
    if (two === "~^" || two === "^~" || two === "~$") {
      this.i += 2
      const val = String(this.parseScalar(true) ?? "")
      const re = two === "~$" ? new RegExp(`${escapeRegExp(val)}$`, "i") : new RegExp(`^${escapeRegExp(val)}`, "i")
      return { [prop]: negated ? { $not: re } : { $regex: re } }
    }
    if (this.peek() === "~") {
      this.i++
      const val = String(this.parseScalar(true) ?? "")
      const re = new RegExp(escapeRegExp(val), "i")
      return { [prop]: negated ? { $not: re } : { $regex: re } }
    }

    if (!negated) {
      if (two === ">=" || two === "<=") {
        this.i += 2
        const val = this.parseScalar(false)
        return { [prop]: two === ">=" ? { $gte: val } : { $lte: val } }
      }
      if (this.peek() === ">" || this.peek() === "<") {
        const op = this.src[this.i++]!
        const val = this.parseScalar(false)
        return { [prop]: op === ">" ? { $gt: val } : { $lt: val } }
      }
    }

    const val = this.parseScalar(false)
    return { [prop]: negated ? { $ne: val } : val }
  }

  private parseList(): { readonly mode: "in" | "all"; readonly items: ReadonlyArray<NqlScalar> } {
    this.i++ // skip '['
    const items: NqlScalar[] = []
    let mode: "in" | "all" | null = null
    this.skipWs()
    if (this.peek() === "]") {
      this.i++
      return { mode: "in", items }
    }
    for (;;) {
      this.skipWs()
      items.push(this.parseScalar(false, true))
      this.skipWs()
      const next = this.peek()
      if (next === ",") {
        if (mode === "all") throw new Error(`Cannot mix ',' and '+' in list at position ${this.i}`)
        mode = "in"
        this.i++
        continue
      }
      if (next === "+") {
        if (mode === "in") throw new Error(`Cannot mix ',' and '+' in list at position ${this.i}`)
        mode = "all"
        this.i++
        continue
      }
      if (next === "]") {
        this.i++
        return { mode: mode ?? "in", items }
      }
      throw new Error(`Expected ',', '+', or ']' in list at position ${this.i}`)
    }
  }

  private parseScalar(asRawString: boolean, inList = false): NqlScalar {
    this.skipWs()
    if (this.i >= this.len) throw new Error(`Expected value at position ${this.i}`)
    const ch = this.peek()
    if (ch === "'" || ch === '"') {
      const quote = ch
      this.i++
      let out = ""
      while (this.i < this.len) {
        const c = this.src[this.i++]!
        if (c === "\\") {
          if (this.i >= this.len) throw new Error("Unterminated escape in string literal")
          out += this.src[this.i++]!
        } else if (c === quote) {
          return out
        } else {
          out += c
        }
      }
      throw new Error("Unterminated string literal")
    }

    const start = this.i
    if (this.src.startsWith("now", this.i)) {
      const relMatch = /^now(?:[+-]\d+[smhdwMy])?(?=$|[\s,)\]+])/.exec(this.src.slice(this.i))
      if (relMatch) {
        this.i += relMatch[0].length
        const resolved = resolveRelativeDate(relMatch[0])
        if (resolved !== null) return resolved
      }
    }

    while (this.i < this.len) {
      const c = this.src[this.i]!
      if (c === "," || c === ")" || c === "+" || (inList && c === "]")) break
      if (c === " " || c === "\t" || c === "\n" || c === "\r") break
      this.i++
    }
    const raw = this.src.slice(start, this.i)
    if (!raw) throw new Error(`Expected value at position ${start}`)
    if (asRawString) return raw
    if (raw === "null") return null
    if (raw === "true") return true
    if (raw === "false") return false
    if (/^-?\d+$/.test(raw)) {
      const n = Number(raw)
      if (Number.isSafeInteger(n)) return n
    }
    return raw
  }
}

export const parseNql = (filter: string): NqlAst => {
  if (filter.length > MAX_NQL_LENGTH) {
    throw new Error(`NQL filter exceeds max length (${MAX_NQL_LENGTH})`)
  }
  return new NqlParser(filter).parse()
}

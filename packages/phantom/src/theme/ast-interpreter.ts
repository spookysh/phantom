/**
 * Zero-`eval` / Zero-`new Function` Synchronous Handlebars 4.7 AST Interpreter.
 *
 * Parses templates with `@handlebars/parser` and evaluates the AST directly,
 * making Phantom Handlebars SSR 100% compatible with strict CSP / edge V8 isolates
 * where code generation from strings (`eval` / `new Function`) is disallowed.
 */
import { parse as parseHandlebarsAst, type AST } from "@handlebars/parser"

const hasOwn = Object.prototype.hasOwnProperty
const NULL_CONTEXT: Record<string, never> = Object.seal({})
const SCOPED = /^\.|this\b/
const MAX_PARTIAL_DEPTH = 48
const EMPTY_ARGS: readonly unknown[] = Object.freeze([])
const EMPTY_HASH: Record<string, unknown> = Object.freeze(Object.create(null))

export class SafeString {
  constructor(readonly string: string) {}
  toString(): string {
    return "" + this.string
  }
  toHTML(): string {
    return "" + this.string
  }
}

const escapes: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#x27;",
  "`": "&#x60;",
  "=": "&#x3D;"
}
const badChars = /[&<>"'`=]/g
const possible = /[&<>"'`=]/

export const escapeExpression = (value: unknown): string => {
  let str: string
  if (typeof value !== "string") {
    if (value && typeof (value as { toHTML?: unknown }).toHTML === "function") {
      return (value as { toHTML(): string }).toHTML()
    } else if (value == null) {
      return ""
    } else if (!value) {
      return String(value) + ""
    }
    str = "" + value
  } else {
    str = value
  }
  if (!possible.test(str)) return str
  return str.replace(badChars, (chr) => escapes[chr]!)
}

export type DataFrame = Record<string, unknown> & { root?: unknown; _parent?: DataFrame }

export interface BlockFnOptions {
  readonly data?: DataFrame
  readonly blockParams?: readonly unknown[]
}

export interface HelperOptions {
  readonly name: string
  readonly isBlock?: boolean
  readonly hash: Record<string, unknown>
  readonly data: DataFrame
  readonly fn: (context: unknown, options?: BlockFnOptions) => string
  readonly inverse: (context: unknown, options?: BlockFnOptions) => string
  readonly loc?: { readonly line: number; readonly column: number }
  readonly lookupProperty: (obj: unknown, name: string) => unknown
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type HelperFn = (this: any, ...args: any[]) => unknown

export const createFrame = (data?: DataFrame): DataFrame => {
  const frame: DataFrame = { ...(data ?? {}) }
  frame._parent = data
  return frame
}

export const lookupProperty = (parent: unknown, name: string): unknown => {
  if (name === "__proto__" || name === "constructor" || name === "prototype") return undefined
  if (parent == null) return undefined
  const t = typeof parent
  if (t !== "object" && t !== "function" && t !== "string") return undefined
  return hasOwn.call(parent, name) ? (parent as Record<string, unknown>)[name] : undefined
}

const LAYOUT_OR_COMMENT_RE = /\{\{!--[\s\S]*?--\}\}|\{\{!<\s*([\w./-]+)\s*\}\}/g

const normalizeLayout = (raw: string): string =>
  raw.trim().replace(/^\.\//, "").replace(/\.hbs$/i, "")

export interface ParsedTemplate {
  readonly layout: string | null
  readonly ast: AST.Program
}

const astCache = new Map<string, ParsedTemplate>()
const MAX_AST_CACHE = 512

export const parseTemplateSource = (source: string, name = "(template)"): ParsedTemplate => {
  const cached = astCache.get(source)
  if (cached) {
    // True LRU promotion so hot templates/partials stay resident
    if (astCache.size > 1) {
      astCache.delete(source)
      astCache.set(source, cached)
    }
    return cached
  }

  let layout: string | null = null
  const cleaned = source.replace(LAYOUT_OR_COMMENT_RE, (full, target?: string) => {
    if (!target) return full
    if (layout === null) layout = normalizeLayout(target)
    return "{{!}}"
  })
  let ast: AST.Program
  try {
    ast = parseHandlebarsAst(cleaned)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    throw new Error(`${name}: ${msg}`)
  }

  const parsed: ParsedTemplate = { layout, ast }
  if (astCache.size >= MAX_AST_CACHE) {
    const oldest = astCache.keys().next().value
    if (oldest !== undefined) astCache.delete(oldest)
  }
  astCache.set(source, parsed)
  return parsed
}

type PartialFn = (context: unknown, data: DataFrame, inline: InlineMap, partialDepth: number) => string
type InlineMap = Readonly<Record<string, PartialFn>>

interface BlockParamScope {
  readonly names: readonly string[]
  readonly values: readonly unknown[]
  readonly parent: BlockParamScope | null
}

export interface SyncRenderEnv {
  readonly helpers: Readonly<Record<string, HelperFn>>
  readonly partials: Readonly<Record<string, AST.Program>>
}

interface Frame {
  readonly env: SyncRenderEnv
  readonly depths: readonly unknown[]
  readonly data: DataFrame
  readonly bp: BlockParamScope | null
  inline: InlineMap
  readonly tpl: string
  readonly partialDepth: number
}

const noopBlockFn = (): string => ""
const isPathExpr = (n: AST.Node): n is AST.PathExpression => n.type === "PathExpression"
const isSimpleId = (p: AST.PathExpression): boolean =>
  p.parts.length === 1 && !SCOPED.test(p.original) && !p.depth

const findBlockParam = (scope: BlockParamScope | null, name: string): { readonly value: unknown } | null => {
  for (let s = scope; s; s = s.parent) {
    const i = s.names.indexOf(name)
    if (i >= 0) return { value: s.values[i] }
  }
  return null
}

const helperFor = (env: SyncRenderEnv, name: string): HelperFn | undefined => {
  if (
    name === "__proto__" ||
    name === "constructor" ||
    name === "prototype" ||
    hasOwn.call(Object.prototype, name)
  ) {
    return undefined
  }
  const fn = (env.helpers as Record<string, HelperFn | undefined>)[name]
  return typeof fn === "function" ? fn : undefined
}

const decoratorCache = new WeakMap<AST.Program, boolean>()
const programHasDecorators = (prog: AST.Program): boolean => {
  const cached = decoratorCache.get(prog)
  if (cached !== undefined) return cached
  const found = prog.body.some((st) => st.type === "DecoratorBlock")
  decoratorCache.set(prog, found)
  return found
}

const hoistInline = (prog: AST.Program, frame: Frame, declDepths: readonly unknown[]): void => {
  if (!programHasDecorators(prog)) return
  let inline: Record<string, PartialFn> | null = null
  for (const st of prog.body) {
    if (st.type !== "DecoratorBlock") continue
    const dec = st as AST.BlockStatement
    if (dec.path.original !== "inline") continue
    const first = dec.params[0] as (AST.StringLiteral | AST.PathExpression) | undefined
    const name = first
      ? String((first as { original?: unknown }).original ?? (first as { value?: unknown }).value)
      : ""
    if (!inline) {
      inline = Object.create(null) as Record<string, PartialFn>
      Object.assign(inline, frame.inline)
    }
    const body = dec.program
    inline[name] = (ctx, data, inl, pDepth) =>
      invokeProgram(body, ctx, { ...frame, depths: declDepths, inline: inl, partialDepth: pDepth }, { data })
  }
  if (inline) frame.inline = inline
}

const execBody = (prog: AST.Program, f: Frame): string => {
  const body = prog.body
  let out = ""
  for (let i = 0; i < body.length; i++) {
    const st = body[i]!
    if (st.type === "ContentStatement") {
      out += (st as AST.ContentStatement).value
    } else {
      out += execStatement(st, f)
    }
  }
  return out
}

const invokeProgram = (
  prog: AST.Program | undefined,
  ctx: unknown,
  f: Frame,
  o?: BlockFnOptions
): string => {
  if (!prog) return ""
  // eslint-disable-next-line eqeqeq -- Handlebars uses loose inequality for depth push
  const depths = ctx != f.depths[0] ? [ctx, ...f.depths] : f.depths
  const names = prog.blockParams
  const nextFrame: Frame = {
    env: f.env,
    depths,
    data: o?.data ?? f.data,
    bp: names && names.length ? { names, values: o?.blockParams ?? [], parent: f.bp } : f.bp,
    inline: f.inline,
    tpl: f.tpl,
    partialDepth: f.partialDepth
  }
  hoistInline(prog, nextFrame, f.depths)
  return execBody(prog, nextFrame)
}

const stringifyMustache = (v: unknown, escaped: boolean): string => {
  if (escaped) return escapeExpression(v)
  if (v instanceof SafeString) return v.toHTML()
  return v == null ? "" : "" + String(v)
}

const execStatement = (st: AST.Statement, f: Frame): string => {
  switch (st.type) {
    case "ContentStatement":
      return (st as AST.ContentStatement).value
    case "CommentStatement":
    case "DecoratorBlock":
    case "Decorator":
      return ""
    case "MustacheStatement": {
      const m = st as AST.MustacheStatement
      const v = evalCall(m, f, false)
      return stringifyMustache(v, m.escaped)
    }
    case "BlockStatement": {
      const v = evalCall(st as AST.BlockStatement, f, true)
      if (v instanceof SafeString) return v.toHTML()
      return v == null ? "" : "" + String(v)
    }
    case "PartialStatement":
    case "PartialBlockStatement":
      return execPartial(st as AST.PartialStatement | AST.PartialBlockStatement, f)
    default:
      return ""
  }
}

const resolvePath = (p: AST.PathExpression, f: Frame): unknown => {
  const parts = p.parts
  let cur: unknown
  let i = 0
  if (p.data) {
    let d: DataFrame | undefined = f.data
    for (let k = 0; k < p.depth && d; k++) d = d._parent
    cur = d
  } else if (!p.depth && parts.length > 0 && !SCOPED.test(p.original)) {
    const hit = findBlockParam(f.bp, String(parts[0]))
    if (hit) {
      cur = hit.value
      i = 1
    } else {
      cur = f.depths[0]
    }
  } else {
    cur = f.depths[p.depth]
  }
  for (; i < parts.length; i++) {
    if (cur == null) return cur
    cur = lookupProperty(cur, String(parts[i]))
  }
  return cur
}

type CallNode = AST.MustacheStatement | AST.BlockStatement | AST.SubExpression

const evalExpr = (e: AST.Expression, f: Frame): unknown => {
  switch (e.type) {
    case "PathExpression":
      return resolvePath(e as AST.PathExpression, f)
    case "SubExpression":
      return evalCall(e as AST.SubExpression, f, false)
    case "StringLiteral":
    case "NumberLiteral":
    case "BooleanLiteral":
      return (e as AST.StringLiteral).value
    case "NullLiteral":
      return null
    default:
      return undefined
  }
}

const evalParams = (params: readonly AST.Expression[], f: Frame): readonly unknown[] => {
  const len = params.length
  if (len === 0) return EMPTY_ARGS
  const out = new Array<unknown>(len)
  for (let i = 0; i < len; i++) {
    out[i] = evalExpr(params[i]!, f)
  }
  return out
}

const evalHash = (hash: AST.Hash | undefined, f: Frame): Record<string, unknown> => {
  if (!hash || hash.pairs.length === 0) return EMPTY_HASH
  const pairs = hash.pairs
  const out = Object.create(null) as Record<string, unknown>
  for (let i = pairs.length - 1; i >= 0; i--) {
    const pair = pairs[i]!
    out[pair.key] = evalExpr(pair.value, f)
  }
  return out
}

const thisFor = (f: Frame): unknown => (f.depths[0] != null ? f.depths[0] : NULL_CONTEXT)

const makeOptions = (
  name: string,
  node: CallNode,
  f: Frame,
  hash: Record<string, unknown>,
  isBlock: boolean
): HelperOptions => {
  const start = (node.loc as { start?: { line: number; column: number } } | undefined)?.start
  const b = isBlock ? (node as AST.BlockStatement) : undefined
  return {
    name,
    isBlock,
    hash,
    data: f.data,
    loc: start ? { line: start.line, column: start.column } : undefined,
    lookupProperty,
    fn: b?.program ? (ctx, o) => invokeProgram(b.program, ctx, f, o) : noopBlockFn,
    inverse: b?.inverse ? (ctx, o) => invokeProgram(b.inverse, ctx, f, o) : noopBlockFn
  }
}

const callHelper = (fn: HelperFn, name: string, node: CallNode, f: Frame, isBlock: boolean): unknown => {
  const args = evalParams(node.params, f)
  const hash = evalHash(node.hash, f)
  const options = makeOptions(name, node, f, hash, isBlock)
  return args.length === 0 ? fn.call(thisFor(f), options) : fn.call(thisFor(f), ...args, options)
}

const blockHelperMissing = (value: unknown, node: AST.BlockStatement, f: Frame): unknown => {
  const ctx = f.depths[0]
  if (value === true) return invokeProgram(node.program, ctx, f)
  if (value === false || value == null) return invokeProgram(node.inverse, ctx, f)
  if (Array.isArray(value)) {
    if (value.length === 0) return invokeProgram(node.inverse, ctx, f)
    const each = helperFor(f.env, "each")
    if (!each) return ""
    const options = makeOptions(node.path.original, node, f, EMPTY_HASH, true)
    return each.call(thisFor(f), value, options)
  }
  return invokeProgram(node.program, value, f, { data: f.data })
}

const finishEvalCall = (
  value: unknown,
  name: string,
  simple: boolean,
  hasArgs: boolean,
  node: CallNode,
  f: Frame,
  isBlock: boolean
): unknown => {
  if (hasArgs || node.type === "SubExpression") {
    if (typeof value === "function") return callHelper(value as HelperFn, name, node, f, isBlock)
    if (hasArgs || value === undefined) {
      return isBlock || node.type !== "SubExpression" ? "" : undefined
    }
    return value
  }
  if (typeof value === "function") {
    if (simple || isBlock) {
      const res = callHelper(value as HelperFn, name, node, f, isBlock)
      return isBlock ? blockHelperMissing(res, node as AST.BlockStatement, f) : res
    }
    return (value as (this: unknown) => unknown).call(thisFor(f))
  }
  if (isBlock) return blockHelperMissing(value, node as AST.BlockStatement, f)
  return value
}

const evalCall = (node: CallNode, f: Frame, isBlock: boolean): unknown => {
  const path = node.path as AST.Expression
  const hasArgs = node.params.length > 0 || (node.hash?.pairs.length ?? 0) > 0
  let value: unknown
  let name: string
  let simple = false

  if (isPathExpr(path)) {
    name = path.original
    simple = isSimpleId(path)
    let isBlockParam = false
    if (simple && !path.data) {
      const hit = findBlockParam(f.bp, String(path.parts[0]))
      if (hit) {
        isBlockParam = true
        value = hit.value
      }
    }
    if (!isBlockParam) {
      if (simple) {
        const helper = helperFor(f.env, String(path.parts[0]))
        if (helper) return callHelper(helper, String(path.parts[0]), node, f, isBlock)
      }
      value = resolvePath(path, f)
    }
  } else if (path.type === "SubExpression") {
    name = "(subexpression)"
    value = evalCall(path as AST.SubExpression, f, false)
  } else {
    name = String((path as AST.StringLiteral).value)
    simple = true
    const helper = helperFor(f.env, name)
    if (helper) return callHelper(helper, name, node, f, isBlock)
    value = lookupProperty(f.depths[0], name)
  }

  return finishEvalCall(value, name, simple, hasArgs, node, f, isBlock)
}

const inlineDecls = (prog: AST.Program | undefined, f: Frame): InlineMap => {
  if (!prog || !programHasDecorators(prog)) return f.inline
  const probe: Frame = { ...f }
  hoistInline(prog, probe, f.depths)
  return probe.inline
}

const execPartial = (st: AST.PartialStatement | AST.PartialBlockStatement, f: Frame): string => {
  const nextDepth = f.partialDepth + 1
  if (nextDepth > MAX_PARTIAL_DEPTH) {
    throw new Error(`Partial nesting too deep (max ${MAX_PARTIAL_DEPTH})`)
  }
  const nameRaw =
    st.name.type === "SubExpression"
      ? evalCall(st.name as AST.SubExpression, f, false)
      : ((st.name as unknown as { original?: unknown; value?: unknown }).original ??
        (st.name as unknown as { value?: unknown }).value)
  const name = String(nameRaw)

  const ctxBase = st.params.length ? evalExpr(st.params[0]!, f) : f.depths[0]
  const hashRaw = st.hash && st.hash.pairs.length ? evalHash(st.hash, f) : undefined
  const ctx =
    hashRaw !== undefined && ctxBase && typeof ctxBase === "object"
      ? { ...(ctxBase as object), ...hashRaw }
      : hashRaw !== undefined
        ? { ...hashRaw }
        : ctxBase

  let partial: PartialFn | undefined
  if (name === "@partial-block") {
    const pb = lookupProperty(f.data, "partial-block")
    partial = typeof pb === "function" ? (pb as PartialFn) : undefined
  } else if (hasOwn.call(f.inline, name)) {
    partial = f.inline[name]
  } else if (hasOwn.call(f.env.partials, name)) {
    const ast = f.env.partials[name]!
    partial = (c, d, inl, pDepth) => {
      const pf: Frame = {
        env: f.env,
        depths: [c],
        data: d,
        bp: null,
        inline: inl,
        tpl: `partials/${name}`,
        partialDepth: pDepth
      }
      hoistInline(ast, pf, [])
      return execBody(ast, pf)
    }
  }

  let data = f.data
  let inline = f.inline
  if (st.type === "PartialBlockStatement") {
    const block = st as AST.PartialBlockStatement
    const current = lookupProperty(f.data, "partial-block")
    data = createFrame(f.data)
    const blockFn: PartialFn = (c, d, inl, pDepth) => {
      const d2 = createFrame(d)
      d2["partial-block"] = current
      return invokeProgram(block.program, c, { ...f, inline: inl, partialDepth: pDepth }, { data: d2 })
    }
    data["partial-block"] = blockFn
    inline = inlineDecls(block.program, f)
    if (!partial) partial = blockFn
  }

  if (!partial) {
    throw new Error(`The partial "${name}" could not be found`)
  }
  const indent = (st as { indent?: string }).indent ?? ""
  return indent + partial(ctx, data, inline, nextDepth)
}

// ---- Built-in Handlebars Helpers (`if`, `unless`, `each`, `with`, `lookup`, `log`, `contentFor`, `block`) ----

const isEmpty = (value: unknown): boolean =>
  (!value && value !== 0) || (Array.isArray(value) && value.length === 0)

const optsOf = (args: unknown[]): HelperOptions => args[args.length - 1] as HelperOptions

const ifHelper: HelperFn = function (this: unknown, ...args: unknown[]) {
  if (args.length < 2) return ""
  let conditional = args[0]
  const options = optsOf(args)
  if (typeof conditional === "function") conditional = conditional.call(this)
  if ((!options.hash.includeZero && !conditional) || isEmpty(conditional)) {
    return options.inverse(this)
  }
  return options.fn(this)
}

const unlessHelper: HelperFn = function (this: unknown, ...args: unknown[]) {
  if (args.length < 2) return ""
  const options = optsOf(args)
  return ifHelper.call(this, args[0], { ...options, fn: options.inverse, inverse: options.fn })
}

const eachHelper: HelperFn = function (this: unknown, ...args: unknown[]) {
  if (args.length < 2) return ""
  const options = optsOf(args)
  let context = args[0]
  if (typeof context === "function") context = (context as (this: unknown) => unknown).call(this)

  const entries: Array<readonly [key: string | number, val: unknown]> = []
  if (context && typeof context === "object") {
    if (Array.isArray(context)) {
      for (let i = 0; i < context.length; i++) {
        if (i in context) entries.push([i, context[i]])
      }
    } else {
      const obj = context as Record<string, unknown>
      for (const k of Object.keys(obj)) entries.push([k, obj[k]])
    }
  }

  if (entries.length === 0) return options.inverse(this)

  let ret = ""
  const lastIdx = entries.length - 1
  for (let i = 0; i < entries.length; i++) {
    const [field, item] = entries[i]!
    const data = createFrame(options.data)
    data.key = field
    data.index = typeof field === "number" ? field : i
    data.first = i === 0
    data.last = i === lastIdx
    ret += options.fn(item, { data, blockParams: [item, field] })
  }
  return ret
}

const withHelper: HelperFn = function (this: unknown, ...args: unknown[]) {
  if (args.length < 2) return ""
  const options = optsOf(args)
  let context = args[0]
  if (typeof context === "function") context = (context as (this: unknown) => unknown).call(this)
  if (!isEmpty(context)) {
    return options.fn(context, { data: options.data, blockParams: [context] })
  }
  return options.inverse(this)
}

const lookupHelper: HelperFn = (...args: unknown[]) => {
  if (args.length < 3) return undefined
  const obj = args[0]
  const field = args[1]
  return !obj ? obj : lookupProperty(obj, String(field))
}

export const BUILTIN_HELPERS: Readonly<Record<string, HelperFn>> = Object.freeze({
  if: ifHelper,
  unless: unlessHelper,
  each: eachHelper,
  with: withHelper,
  lookup: lookupHelper,
  log: () => ""
})

export const makeContentForHelpers = (): { readonly contentFor: HelperFn; readonly block: HelperFn } => {
  const blocks = new Map<string, string[]>()
  return {
    contentFor: function (this: unknown, ...args: unknown[]) {
      if (args.length < 2) return ""
      const key = String(args[0])
      const options = optsOf(args)
      const list = blocks.get(key) ?? []
      blocks.set(key, list)
      list.push(options.fn(this))
      return ""
    },
    block: function (this: unknown, ...args: unknown[]) {
      if (args.length < 2) return ""
      const key = String(args[0])
      const options = optsOf(args)
      const registered = blocks.get(key)
      if (registered && registered.length > 0) {
        const val = registered.join("\n")
        blocks.delete(key)
        return new SafeString(val)
      }
      if (options?.isBlock) {
        return new SafeString(options.fn(this))
      }
      return ""
    }
  }
}

export const runTemplateSync = (
  env: SyncRenderEnv,
  ast: AST.Program,
  context: unknown,
  data: DataFrame,
  tplName: string
): string => {
  let d = data
  if (!d || !("root" in d)) {
    d = d ? createFrame(d) : {}
    d.root = context
  }
  const frame: Frame = {
    env,
    depths: [context],
    data: d,
    bp: null,
    inline: Object.create(null) as InlineMap,
    tpl: tplName,
    partialDepth: 0
  }
  hoistInline(ast, frame, [])
  return execBody(ast, frame)
}

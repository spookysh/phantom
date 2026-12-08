import type { PhantomPostHydrated } from "../types.ts"
import { type NqlAst, type NqlPropExpr, type NqlScalar, parseNql } from "./parser.ts"

export interface CompiledSqlFilter {
  readonly sql: string
  readonly params: ReadonlyArray<unknown>
}

const POST_COLUMN_MAP: Record<string, { readonly column: string; readonly boolean?: boolean }> = {
  id: { column: "p.id" },
  uuid: { column: "p.uuid" },
  slug: { column: "p.slug" },
  title: { column: "p.title" },
  type: { column: "p.type" },
  status: { column: "p.status" },
  visibility: { column: "p.visibility" },
  featured: { column: "p.featured", boolean: true },
  email_only: { column: "p.email_only", boolean: true },
  locale: { column: "p.locale" },
  custom_template: { column: "p.custom_template" },
  newsletter_id: { column: "p.newsletter_id" },
  created_at: { column: "p.created_at" },
  updated_at: { column: "p.updated_at" },
  published_at: { column: "p.published_at" }
}

const normalizeSqlParam = (val: NqlScalar, isBool?: boolean): unknown => {
  if (isBool) {
    if (val === true || val === 1 || val === "true") return 1
    if (val === false || val === 0 || val === "false") return 0
  }
  return val
}

const regexToLikePattern = (re: RegExp): string => {
  const src = re.source
  const starts = src.startsWith("^")
  const ends = src.endsWith("$")
  const core = src
    .replace(/^\^/, "")
    .replace(/\$$/, "")
    .replace(/\\(.)/g, "$1")
    .replace(/%/g, "\\%")
    .replace(/_/g, "\\_")
  return `${starts ? "" : "%"}${core}${ends ? "" : "%"}`
}

const compileRelationExpr = (
  kind: "tag" | "author",
  expr: NqlPropExpr,
  params: unknown[],
  primaryOnly = false
): string => {
  const joinTable = kind === "tag" ? "posts_tags" : "posts_authors"
  const refTable = kind === "tag" ? "tags" : "users"
  const fkCol = kind === "tag" ? "tag_id" : "author_id"
  const orderCond = primaryOnly ? " AND rel.sort_order = 0" : ""

  const existsForSlug = (slug: NqlScalar): string => {
    params.push(String(slug ?? ""))
    return `EXISTS (SELECT 1 FROM ${joinTable} rel INNER JOIN ${refTable} target ON target.id = rel.${fkCol} WHERE rel.post_id = p.id${orderCond} AND target.slug = ?)`
  }

  if (expr === null) {
    return `NOT EXISTS (SELECT 1 FROM ${joinTable} rel WHERE rel.post_id = p.id${orderCond})`
  }
  if (typeof expr !== "object") {
    return existsForSlug(expr)
  }
  if ("$ne" in expr) {
    if (expr.$ne === null) {
      return `EXISTS (SELECT 1 FROM ${joinTable} rel WHERE rel.post_id = p.id${orderCond})`
    }
    return `NOT (${existsForSlug(expr.$ne)})`
  }
  if ("$in" in expr) {
    if (expr.$in.length === 0) return "1 = 0"
    const placeholders = expr.$in.map((v) => {
      params.push(String(v ?? ""))
      return "?"
    })
    return `EXISTS (SELECT 1 FROM ${joinTable} rel INNER JOIN ${refTable} target ON target.id = rel.${fkCol} WHERE rel.post_id = p.id${orderCond} AND target.slug IN (${placeholders.join(", ")}))`
  }
  if ("$nin" in expr) {
    if (expr.$nin.length === 0) return "1 = 1"
    const placeholders = expr.$nin.map((v) => {
      params.push(String(v ?? ""))
      return "?"
    })
    return `NOT EXISTS (SELECT 1 FROM ${joinTable} rel INNER JOIN ${refTable} target ON target.id = rel.${fkCol} WHERE rel.post_id = p.id${orderCond} AND target.slug IN (${placeholders.join(", ")}))`
  }
  if ("$all" in expr) {
    if (expr.$all.length === 0) return "1 = 1"
    return `(${expr.$all.map((v) => existsForSlug(v)).join(" AND ")})`
  }
  if ("$regex" in expr) {
    params.push(regexToLikePattern(expr.$regex))
    return `EXISTS (SELECT 1 FROM ${joinTable} rel INNER JOIN ${refTable} target ON target.id = rel.${fkCol} WHERE rel.post_id = p.id${orderCond} AND target.slug LIKE ? ESCAPE '\\')`
  }
  if ("$not" in expr) {
    params.push(regexToLikePattern(expr.$not))
    return `NOT EXISTS (SELECT 1 FROM ${joinTable} rel INNER JOIN ${refTable} target ON target.id = rel.${fkCol} WHERE rel.post_id = p.id${orderCond} AND target.slug LIKE ? ESCAPE '\\')`
  }
  return "1 = 1"
}

const compileScalarColumn = (col: string, expr: NqlPropExpr, params: unknown[], isBool?: boolean): string => {
  if (expr === null) return `${col} IS NULL`
  if (typeof expr !== "object") {
    params.push(normalizeSqlParam(expr, isBool))
    return `${col} = ?`
  }
  if ("$ne" in expr) {
    if (expr.$ne === null) return `${col} IS NOT NULL`
    params.push(normalizeSqlParam(expr.$ne, isBool))
    return `(${col} IS NULL OR ${col} != ?)`
  }
  if ("$gt" in expr) {
    params.push(normalizeSqlParam(expr.$gt, isBool))
    return `${col} > ?`
  }
  if ("$gte" in expr) {
    params.push(normalizeSqlParam(expr.$gte, isBool))
    return `${col} >= ?`
  }
  if ("$lt" in expr) {
    params.push(normalizeSqlParam(expr.$lt, isBool))
    return `${col} < ?`
  }
  if ("$lte" in expr) {
    params.push(normalizeSqlParam(expr.$lte, isBool))
    return `${col} <= ?`
  }
  if ("$in" in expr) {
    if (expr.$in.length === 0) return "1 = 0"
    const ph = expr.$in.map((v) => {
      params.push(normalizeSqlParam(v, isBool))
      return "?"
    })
    return `${col} IN (${ph.join(", ")})`
  }
  if ("$nin" in expr) {
    if (expr.$nin.length === 0) return "1 = 1"
    const ph = expr.$nin.map((v) => {
      params.push(normalizeSqlParam(v, isBool))
      return "?"
    })
    return `(${col} IS NULL OR ${col} NOT IN (${ph.join(", ")}))`
  }
  if ("$all" in expr) {
    if (expr.$all.length === 0) return "1 = 1"
    return `(${expr.$all
      .map((v) => {
        params.push(normalizeSqlParam(v, isBool))
        return `${col} = ?`
      })
      .join(" AND ")})`
  }
  if ("$regex" in expr) {
    params.push(regexToLikePattern(expr.$regex))
    return `${col} LIKE ? ESCAPE '\\'`
  }
  if ("$not" in expr) {
    params.push(regexToLikePattern(expr.$not))
    return `(${col} IS NULL OR ${col} NOT LIKE ? ESCAPE '\\')`
  }
  return "1 = 1"
}

const compileAstToPostSql = (ast: NqlAst, params: unknown[]): string => {
  if ("$and" in ast && Array.isArray(ast.$and)) {
    return `(${ast.$and.map((n) => compileAstToPostSql(n, params)).join(" AND ")})`
  }
  if ("$or" in ast && Array.isArray(ast.$or)) {
    return `(${ast.$or.map((n) => compileAstToPostSql(n, params)).join(" OR ")})`
  }
  if ("$nor" in ast && Array.isArray(ast.$nor)) {
    return `NOT (${ast.$nor.map((n) => compileAstToPostSql(n, params)).join(" OR ")})`
  }
  const entries = Object.entries(ast)
  if (entries.length === 0) return "1 = 1"
  const [prop, expr] = entries[0] as [string, NqlPropExpr]
  if (prop === "tag" || prop === "tags" || prop === "tags.slug") {
    return compileRelationExpr("tag", expr, params, false)
  }
  if (prop === "primary_tag" || prop === "primary_tag.slug") {
    return compileRelationExpr("tag", expr, params, true)
  }
  if (prop === "author" || prop === "authors" || prop === "authors.slug") {
    return compileRelationExpr("author", expr, params, false)
  }
  if (prop === "primary_author" || prop === "primary_author.slug") {
    return compileRelationExpr("author", expr, params, true)
  }
  const mapping = Object.prototype.hasOwnProperty.call(POST_COLUMN_MAP, prop)
    ? POST_COLUMN_MAP[prop]
    : undefined
  if (!mapping) {
    throw new Error(`Unsupported NQL filter property "${prop}"`)
  }
  return compileScalarColumn(mapping.column, expr, params, mapping.boolean)
}

/** Compiles an NQL filter expression into a safe parameterized SQLite WHERE clause for `posts p`. */
export const compilePostNqlToSql = (filter: string): CompiledSqlFilter => {
  const ast = parseNql(filter)
  const params: unknown[] = []
  const sql = compileAstToPostSql(ast, params)
  return { sql, params }
}

const matchScalarOp = (actual: unknown, expr: NqlPropExpr): boolean => {
  if (expr === null) return actual === null || actual === undefined
  if (typeof expr !== "object") return actual === expr || String(actual) === String(expr)
  if ("$ne" in expr) return expr.$ne === null ? actual !== null && actual !== undefined : actual !== expr.$ne
  if ("$gt" in expr) return actual !== null && actual !== undefined && String(actual) > String(expr.$gt)
  if ("$gte" in expr) return actual !== null && actual !== undefined && String(actual) >= String(expr.$gte)
  if ("$lt" in expr) return actual !== null && actual !== undefined && String(actual) < String(expr.$lt)
  if ("$lte" in expr) return actual !== null && actual !== undefined && String(actual) <= String(expr.$lte)
  if ("$in" in expr) return expr.$in.some((v) => actual === v || String(actual) === String(v))
  if ("$nin" in expr) return !expr.$nin.some((v) => actual === v || String(actual) === String(v))
  if ("$all" in expr) return expr.$all.every((v) => actual === v || String(actual) === String(v))
  if ("$regex" in expr) return typeof actual === "string" && expr.$regex.test(actual)
  if ("$not" in expr) return typeof actual !== "string" || !expr.$not.test(actual)
  return true
}

const matchArrayOp = (slugs: ReadonlyArray<string>, expr: NqlPropExpr): boolean => {
  if (expr === null) return slugs.length === 0
  if (typeof expr !== "object") return slugs.includes(String(expr))
  if ("$ne" in expr) return expr.$ne === null ? slugs.length > 0 : !slugs.includes(String(expr.$ne))
  if ("$in" in expr) return expr.$in.some((v) => slugs.includes(String(v)))
  if ("$nin" in expr) return !expr.$nin.some((v) => slugs.includes(String(v)))
  if ("$all" in expr) return expr.$all.every((v) => slugs.includes(String(v)))
  if ("$regex" in expr) return slugs.some((s) => expr.$regex.test(s))
  if ("$not" in expr) return !slugs.some((s) => expr.$not.test(s))
  return true
}

const evalAstOnPost = (ast: NqlAst, post: PhantomPostHydrated): boolean => {
  if ("$and" in ast && Array.isArray(ast.$and)) return ast.$and.every((n) => evalAstOnPost(n, post))
  if ("$or" in ast && Array.isArray(ast.$or)) return ast.$or.some((n) => evalAstOnPost(n, post))
  if ("$nor" in ast && Array.isArray(ast.$nor)) return !ast.$nor.some((n) => evalAstOnPost(n, post))
  const entries = Object.entries(ast)
  if (entries.length === 0) return true
  const [prop, expr] = entries[0] as [string, NqlPropExpr]
  if (prop === "tag" || prop === "tags" || prop === "tags.slug") {
    return matchArrayOp(post.tags.map((t) => t.slug), expr)
  }
  if (prop === "primary_tag" || prop === "primary_tag.slug") {
    return matchScalarOp(post.primary_tag?.slug ?? null, expr)
  }
  if (prop === "author" || prop === "authors" || prop === "authors.slug") {
    return matchArrayOp(post.authors.map((a) => a.slug), expr)
  }
  if (prop === "primary_author" || prop === "primary_author.slug") {
    return matchScalarOp(post.primary_author?.slug ?? null, expr)
  }
  if (!Object.prototype.hasOwnProperty.call(POST_COLUMN_MAP, prop)) {
    throw new Error(`Unsupported NQL filter property "${prop}"`)
  }
  const value = (post as unknown as Record<string, unknown>)[prop]
  return matchScalarOp(value, expr)
}

const NQL_PREDICATE_CACHE_MAX = 256
const nqlPredicateCache = new Map<string, (post: PhantomPostHydrated) => boolean>()

/** Compiles an NQL filter expression into a cached in-memory predicate over hydrated posts. */
export const compilePostNqlPredicate = (filter: string): ((post: PhantomPostHydrated) => boolean) => {
  const cached = nqlPredicateCache.get(filter)
  if (cached) {
    if (nqlPredicateCache.size > 1) {
      nqlPredicateCache.delete(filter)
      nqlPredicateCache.set(filter, cached)
    }
    return cached
  }
  const ast = parseNql(filter)
  const pred = (post: PhantomPostHydrated): boolean => evalAstOnPost(ast, post)
  if (nqlPredicateCache.size >= NQL_PREDICATE_CACHE_MAX) {
    const oldest = nqlPredicateCache.keys().next().value
    if (oldest !== undefined) nqlPredicateCache.delete(oldest)
  }
  nqlPredicateCache.set(filter, pred)
  return pred
}

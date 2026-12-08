import { Data, Effect } from "effect"
import { compilePostNqlPredicate } from "../nql/index.ts"
import type { PhantomPostHydrated } from "../types.ts"

export class RoutesYamlParseError extends Data.TaggedError("RoutesYamlParseError")<{
  readonly line: number
  readonly message: string
}> {}

export interface StaticRouteConfig {
  readonly path: string
  readonly template: string
  readonly data?: string
  readonly filter?: string
  readonly limit?: number
  readonly controller?: string
  readonly contentType?: string
}

export interface CollectionConfig {
  readonly path: string
  readonly permalink: string
  readonly template: string
  readonly filter?: string
  readonly limit?: number
  readonly order?: string
}

const explicitTemplateConfigs = new WeakSet<StaticRouteConfig | CollectionConfig>()

/** Returns true when a `routes.yaml` route or collection explicitly declared a `template:` property. */
export const hasExplicitRouteTemplate = (
  cfg: StaticRouteConfig | CollectionConfig | null | undefined
): boolean => (cfg ? explicitTemplateConfigs.has(cfg) : false)

export interface TaxonomiesConfig {
  readonly tag: string
  readonly author: string
}

export interface ParsedRoutesConfig {
  readonly routes: ReadonlyArray<StaticRouteConfig>
  readonly collections: ReadonlyArray<CollectionConfig>
  readonly taxonomies: TaxonomiesConfig
}

export interface CollectionIndexMatch {
  readonly collection: CollectionConfig
  readonly page: number
}

export interface CollectionPostMatch {
  readonly collection: CollectionConfig
  readonly post: PhantomPostHydrated
}

export interface HreflangAlternate {
  readonly hreflang: string
  readonly href: string
}

export const DEFAULT_TAXONOMIES: TaxonomiesConfig = {
  tag: "/tag/{slug}/",
  author: "/author/{slug}/"
}

export const EMPTY_ROUTES_CONFIG: ParsedRoutesConfig = {
  routes: [],
  collections: [],
  taxonomies: DEFAULT_TAXONOMIES
}

/**
 * Normalizes a route path so it always starts with `/` and ends with `/` (with `/` staying `/`).
 */
export const normalizeRoutePath = (raw: string): string => {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === "/") return "/"
  const stripped = trimmed.replace(/^\/+|\/+$/g, "")
  return stripped ? `/${stripped}/` : "/"
}

const stripInlineComment = (value: string): string => {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!
    if (ch === "'" && !inDouble) {
      inSingle = !inSingle
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble
    } else if (ch === "#" && !inSingle && !inDouble && (i === 0 || /\s/.test(value[i - 1]!))) {
      return value.slice(0, i).trim()
    }
  }
  return value.trim()
}

const unquoteYamlScalar = (raw: string): string => {
  const cleaned = stripInlineComment(raw)
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"') && cleaned.length >= 2) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'") && cleaned.length >= 2)
  ) {
    return cleaned.slice(1, -1)
  }
  return cleaned
}

const splitYamlKeyValue = (trimmed: string): readonly [string, string] | null => {
  let inSingle = false
  let inDouble = false
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i]!
    if (ch === "'" && !inDouble) inSingle = !inSingle
    else if (ch === '"' && !inSingle) inDouble = !inDouble
    else if (ch === ":" && !inSingle && !inDouble) {
      const next = trimmed[i + 1]
      if (next === undefined || /\s/.test(next)) {
        const key = unquoteYamlScalar(trimmed.slice(0, i).trim())
        const val = trimmed.slice(i + 1).trim()
        return [key, val]
      }
    }
  }
  return null
}

const countIndent = (line: string): number => {
  let n = 0
  while (n < line.length && line[n] === " ") n++
  return n
}

const parseOptionalPositiveInt = (raw: string | undefined): number | undefined => {
  if (!raw) return undefined
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

const parseRoutesYamlSync = (yaml: string): ParsedRoutesConfig => {
  const lines = yaml.replace(/\r\n/g, "\n").split("\n")

  type Section = "routes" | "collections" | "taxonomies" | null
  let section: Section = null
  let currentEntryKey: string | null = null
  let currentEntryIndent = -1

  const routeMap = new Map<string, Record<string, string>>()
  const collectionMap = new Map<string, Record<string, string>>()
  let tagTaxonomy = DEFAULT_TAXONOMIES.tag
  let authorTaxonomy = DEFAULT_TAXONOMIES.author

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx]!
    const trimmed = rawLine.trim()
    if (!trimmed || trimmed.startsWith("#")) continue

    const indent = countIndent(rawLine)

    if (indent === 0) {
      currentEntryKey = null
      currentEntryIndent = -1
      const kv = splitYamlKeyValue(trimmed)
      if (!kv) {
        throw new RoutesYamlParseError({
          line: idx + 1,
          message: `Invalid top-level YAML entry: "${trimmed}"`
        })
      }
      const [key] = kv
      if (key === "routes" || key === "collections" || key === "taxonomies") {
        section = key
      } else {
        section = null
      }
      continue
    }

    if (section === "taxonomies") {
      const kv = splitYamlKeyValue(trimmed)
      if (!kv) continue
      const [key, rawVal] = kv
      const val = unquoteYamlScalar(rawVal)
      if (key === "tag" && val) tagTaxonomy = val
      else if (key === "author" && val) authorTaxonomy = val
      continue
    }

    if (section === "routes" || section === "collections") {
      // Entry header (indent level 1 under section)
      if (currentEntryIndent === -1 || indent <= currentEntryIndent) {
        const kv = splitYamlKeyValue(trimmed)
        if (!kv) continue
        const [entryPath, rawVal] = kv
        currentEntryKey = entryPath
        currentEntryIndent = indent
        const targetMap = section === "routes" ? routeMap : collectionMap
        const record: Record<string, string> = {}
        const inlineVal = unquoteYamlScalar(rawVal)
        if (inlineVal) {
          record.template = inlineVal
        }
        targetMap.set(entryPath, record)
        continue
      }

      // Property under current entry
      if (currentEntryKey !== null) {
        const kv = splitYamlKeyValue(trimmed)
        if (!kv) continue
        const [propKey, rawVal] = kv
        const val = unquoteYamlScalar(rawVal)
        const targetMap = section === "routes" ? routeMap : collectionMap
        const record = targetMap.get(currentEntryKey)
        if (record && val !== "") {
          record[propKey] = val
        }
      }
    }
  }

  const routes: StaticRouteConfig[] = []
  for (const [rawPath, props] of routeMap.entries()) {
    const path = normalizeRoutePath(rawPath)
    const explicitTpl = props.template?.trim()
    const template = explicitTpl || "index"
    const routeObj: StaticRouteConfig = {
      path,
      template,
      ...(props.data ? { data: props.data.trim() } : {}),
      ...(props.filter ? { filter: props.filter.trim() } : {}),
      ...(parseOptionalPositiveInt(props.limit) !== undefined
        ? { limit: parseOptionalPositiveInt(props.limit)! }
        : {}),
      ...(props.controller ? { controller: props.controller.trim() } : {}),
      ...(props.content_type ? { contentType: props.content_type.trim() } : {})
    }
    if (explicitTpl) explicitTemplateConfigs.add(routeObj)
    routes.push(routeObj)
  }

  const collections: CollectionConfig[] = []
  for (const [rawPath, props] of collectionMap.entries()) {
    const path = normalizeRoutePath(rawPath)
    const defaultPermalink = path === "/" ? "/{slug}/" : `${path}{slug}/`
    const permalink = normalizeRoutePath(props.permalink?.trim() || defaultPermalink)
    const explicitTpl = props.template?.trim()
    const template = explicitTpl || "index"
    const colObj: CollectionConfig = {
      path,
      permalink,
      template,
      ...(props.filter ? { filter: props.filter.trim() } : {}),
      ...(parseOptionalPositiveInt(props.limit) !== undefined
        ? { limit: parseOptionalPositiveInt(props.limit)! }
        : {}),
      ...(props.order ? { order: props.order.trim() } : {})
    }
    if (explicitTpl) explicitTemplateConfigs.add(colObj)
    collections.push(colObj)
  }

  return {
    routes,
    collections,
    taxonomies: {
      tag: tagTaxonomy,
      author: authorTaxonomy
    }
  }
}

/**
 * Parses Ghost 6.80 `routes.yaml` into a strongly-typed `ParsedRoutesConfig`.
 */
export const parseRoutesYaml = (
  yaml: string
): Effect.Effect<ParsedRoutesConfig, RoutesYamlParseError> =>
  Effect.try({
    try: () => parseRoutesYamlSync(yaml),
    catch: (cause) =>
      cause instanceof RoutesYamlParseError
        ? cause
        : new RoutesYamlParseError({
            line: 0,
            message: cause instanceof Error ? cause.message : String(cause)
          })
  })

const ROUTES_YAML_CACHE_MAX = 128
const routesYamlCache = new Map<string, ParsedRoutesConfig>()
const PAGE_REGEX_CACHE_MAX = 256
const pageRegexCache = new Map<string, RegExp>()
const PERMALINK_REGEX_CACHE_MAX = 256
const permalinkRegexCache = new Map<string, RegExp>()

const getCollectionPageRegex = (prefix: string): RegExp => {
  const cached = pageRegexCache.get(prefix)
  if (cached) return cached
  const escapedPrefix = prefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const re = new RegExp(`^${escapedPrefix}/page/(\\d+)/$`)
  if (pageRegexCache.size >= PAGE_REGEX_CACHE_MAX) {
    const oldest = pageRegexCache.keys().next().value
    if (oldest !== undefined) pageRegexCache.delete(oldest)
  }
  pageRegexCache.set(prefix, re)
  return re
}

/**
 * Synchronous convenience wrapper that falls back to `EMPTY_ROUTES_CONFIG` on empty or malformed YAML.
 */
export const parseRoutesYamlOrDefault = (yaml: string | null | undefined): ParsedRoutesConfig => {
  if (!yaml || !yaml.trim()) return EMPTY_ROUTES_CONFIG
  const cached = routesYamlCache.get(yaml)
  if (cached) {
    if (routesYamlCache.size > 1) {
      routesYamlCache.delete(yaml)
      routesYamlCache.set(yaml, cached)
    }
    return cached
  }
  let parsed: ParsedRoutesConfig
  try {
    parsed = parseRoutesYamlSync(yaml)
  } catch {
    parsed = EMPTY_ROUTES_CONFIG
  }
  if (routesYamlCache.size >= ROUTES_YAML_CACHE_MAX) {
    const oldest = routesYamlCache.keys().next().value
    if (oldest !== undefined) routesYamlCache.delete(oldest)
  }
  routesYamlCache.set(yaml, parsed)
  return parsed
}

/**
 * Matches a request pathname against `routes:` entries in `routes.yaml`.
 */
export const matchStaticRoute = (
  config: ParsedRoutesConfig,
  pathname: string
): StaticRouteConfig | null => {
  const norm = normalizeRoutePath(pathname)
  for (const route of config.routes) {
    if (route.path === norm) return route
  }
  return null
}

/**
 * Matches a request pathname against `collections:` index entries (including `/page/:num/` pagination).
 */
export const matchCollectionIndex = (
  config: ParsedRoutesConfig,
  pathname: string
): CollectionIndexMatch | null => {
  const norm = normalizeRoutePath(pathname)
  for (const collection of config.collections) {
    if (collection.path === norm) {
      return { collection, page: 1 }
    }
    const prefix = collection.path === "/" ? "" : collection.path.replace(/\/+$/, "")
    const pageMatch = getCollectionPageRegex(prefix).exec(norm)
    if (pageMatch) {
      const page = Math.max(1, Number.parseInt(pageMatch[1]!, 10))
      return { collection, page }
    }
  }
  return null
}

/**
 * Evaluates which `routes.yaml` collection owns a given post (first matching collection wins).
 */
export const resolvePostCollection = (
  config: ParsedRoutesConfig,
  post: PhantomPostHydrated
): CollectionConfig | null => {
  if (post.type !== "post") return null
  for (const collection of config.collections) {
    if (!collection.filter) return collection
    try {
      const pred = compilePostNqlPredicate(collection.filter)
      if (pred(post)) return collection
    } catch {
      continue
    }
  }
  return null
}

/**
 * Formats a collection permalink template (e.g. `/blog/{slug}/` or `/{year}/{month}/{slug}/`) for a post.
 */
export const formatCollectionPermalink = (
  permalink: string,
  post: Pick<PhantomPostHydrated, "slug" | "published_at" | "created_at" | "primary_tag" | "primary_author">
): string => {
  const dt = new Date(post.published_at ?? post.created_at)
  const validDate = !Number.isNaN(dt.getTime())
  const year = validDate ? String(dt.getUTCFullYear()) : "1970"
  const month = validDate ? String(dt.getUTCMonth() + 1).padStart(2, "0") : "01"
  const day = validDate ? String(dt.getUTCDate()).padStart(2, "0") : "01"
  const primaryTag = post.primary_tag?.slug ?? "all"
  const primaryAuthor = post.primary_author?.slug ?? "author"

  const rendered = permalink
    .replace(/\{slug\}/g, post.slug)
    .replace(/\{year\}/g, year)
    .replace(/\{month\}/g, month)
    .replace(/\{day\}/g, day)
    .replace(/\{primary_tag\}/g, primaryTag)
    .replace(/\{primary_author\}/g, primaryAuthor)

  return normalizeRoutePath(rendered)
}

/**
 * Computes the canonical relative URL path for a post or page according to `routes.yaml`.
 */
export const resolvePostUrlPath = (
  config: ParsedRoutesConfig,
  post: PhantomPostHydrated
): string => {
  if (post.type === "page") {
    const bound = config.routes.find((r) => r.data === `page.${post.slug}`)
    if (bound) return bound.path
    return `/${post.slug}/`
  }
  const collection = resolvePostCollection(config, post)
  if (collection) {
    return formatCollectionPermalink(collection.permalink, post)
  }
  return `/${post.slug}/`
}

const buildPermalinkRegex = (permalink: string): RegExp => {
  const cached = permalinkRegexCache.get(permalink)
  if (cached) return cached
  const norm = normalizeRoutePath(permalink)
  const pattern = norm
    .replace(/[.*+?^${}()|[\]\\]/g, (m) => (m === "{" || m === "}" ? m : `\\${m}`))
    .replace(/\\\{slug\\\}/g, "(?<slug>[^/]+)")
    .replace(/\{slug\}/g, "(?<slug>[^/]+)")
    .replace(/\{year\}/g, "(?<year>\\d{4})")
    .replace(/\{month\}/g, "(?<month>\\d{2})")
    .replace(/\{day\}/g, "(?<day>\\d{2})")
    .replace(/\{primary_tag\}/g, "(?<primary_tag>[^/]+)")
    .replace(/\{primary_author\}/g, "(?<primary_author>[^/]+)")
  const re = new RegExp(`^${pattern}$`)
  if (permalinkRegexCache.size >= PERMALINK_REGEX_CACHE_MAX) {
    const oldest = permalinkRegexCache.keys().next().value
    if (oldest !== undefined) permalinkRegexCache.delete(oldest)
  }
  permalinkRegexCache.set(permalink, re)
  return re
}

/**
 * Matches a collection-prefixed post pathname (e.g. `/blog/hello-world/`, `/ja/docs/intro/`)
 * against `routes.yaml` collections and returns the matching collection + post.
 */
export const matchCollectionPost = (
  config: ParsedRoutesConfig,
  pathname: string,
  publishedPosts: ReadonlyArray<PhantomPostHydrated>
): CollectionPostMatch | null => {
  const norm = normalizeRoutePath(pathname)
  for (const collection of config.collections) {
    const regex = buildPermalinkRegex(collection.permalink)
    const m = regex.exec(norm)
    const rawSlug = m?.groups?.slug
    if (!rawSlug) continue
    let slug = rawSlug
    try {
      slug = decodeURIComponent(rawSlug)
    } catch {
      continue
    }
    const candidates = publishedPosts.filter((p) => p.type === "post" && p.slug === slug)
    for (const candidate of candidates) {
      const owner = resolvePostCollection(config, candidate)
      if (owner && owner.path === collection.path) {
        return { collection, post: candidate }
      }
    }
  }
  return null
}

/**
 * Detects route locale from pathname (`/ja` or `/ja/...` → `"ja"`), falling back to site locale.
 */
export const detectRouteLocale = (pathname: string, fallbackLocale = "en"): string => {
  const norm = normalizeRoutePath(pathname)
  if (norm === "/ja/" || norm.startsWith("/ja/")) return "ja"
  return fallbackLocale.trim() || "en"
}

/**
 * Computes `hreflang` alternate links (`en`, `ja`, `x-default`) when a corresponding localized path exists.
 */
export const computeHreflangAlternates = (
  baseUrl: string,
  pathname: string,
  knownPaths: ReadonlySet<string>
): ReadonlyArray<HreflangAlternate> => {
  const cleanBase = baseUrl.replace(/\/+$/, "")
  const norm = normalizeRoutePath(pathname)
  const isJa = norm === "/ja/" || norm.startsWith("/ja/")
  const enPath = isJa ? normalizeRoutePath(norm.slice(3) || "/") : norm
  const jaPath = isJa ? norm : enPath === "/" ? "/ja/" : `/ja${enPath}`

  const hasEn = knownPaths.has(enPath)
  const hasJa = knownPaths.has(jaPath)
  if (!hasEn || !hasJa) return []

  return [
    { hreflang: "en", href: `${cleanBase}${enPath}` },
    { hreflang: "ja", href: `${cleanBase}${jaPath}` },
    { hreflang: "x-default", href: `${cleanBase}${enPath}` }
  ]
}

/**
 * Collects all static route paths and collection index paths (with and without trailing slashes)
 * for registering in a Route Bloom Firewall manifest.
 */
export const collectRoutesManifestPaths = (
  config: ParsedRoutesConfig,
  publishedPosts: ReadonlyArray<PhantomPostHydrated>,
  defaultPerPage = 12
): ReadonlyArray<string> => {
  const paths = new Set<string>()
  const addPath = (p: string) => {
    const norm = normalizeRoutePath(p)
    paths.add(norm)
    if (norm !== "/") {
      paths.add(norm.replace(/\/+$/, ""))
    }
  }

  for (const route of config.routes) {
    addPath(route.path)
  }

  for (const collection of config.collections) {
    addPath(collection.path)
    let count = 0
    for (const post of publishedPosts) {
      if (post.type !== "post") continue
      const owner = resolvePostCollection(config, post)
      if (owner && owner.path === collection.path) {
        count++
        addPath(formatCollectionPermalink(collection.permalink, post))
      }
    }
    const perPage = collection.limit ?? defaultPerPage
    const totalPages = Math.max(1, Math.ceil(count / perPage))
    const prefix = collection.path === "/" ? "" : collection.path.replace(/\/+$/, "")
    for (let page = 2; page <= totalPages; page++) {
      addPath(`${prefix}/page/${page}/`)
    }
  }

  return Array.from(paths)
}

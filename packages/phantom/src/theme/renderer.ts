import type { AST } from "@handlebars/parser"
import dayjs from "dayjs"
import { Option, Schema } from "effect"
import { isDangerousHref, sanitizeHref } from "../lexical/index.ts"
import { compilePostNqlPredicate } from "../nql/index.ts"
import type { HreflangAlternate } from "../routes/index.ts"
import {
  escapeHtml,
  type PhantomAuthorApi,
  type PhantomPostHydrated,
  type PhantomTagApi,
  normalizeSiteUrl
} from "../types.ts"
import {
  BUILTIN_HELPERS,
  createFrame,
  type HelperFn,
  type HelperOptions,
  lookupProperty,
  makeContentForHelpers,
  parseTemplateSource,
  runTemplateSync,
  SafeString
} from "./ast-interpreter.ts"

const CSS_COLOR_HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/
const CSS_COLOR_FN_RE = /^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\([a-zA-Z0-9\s.,%+/_-]{1,64}\)$/i
const CSS_COLOR_NAME_RE = /^[a-zA-Z]{3,24}$/

const sanitizeCssColor = (color: string | null | undefined): string | null => {
  if (!color) return null
  const trimmed = color.trim()
  if (CSS_COLOR_HEX_RE.test(trimmed) || CSS_COLOR_FN_RE.test(trimmed) || CSS_COLOR_NAME_RE.test(trimmed)) {
    return trimmed
  }
  return null
}

export interface ThemeSiteContext {
  readonly title: string
  readonly description: string
  readonly url: string
  readonly logo: string | null
  readonly icon: string | null
  readonly cover_image: string | null
  readonly accent_color: string | null
  readonly locale: string
  readonly timezone: string
  readonly navigation: ReadonlyArray<{ readonly label: string; readonly url: string }>
  readonly secondary_navigation: ReadonlyArray<{ readonly label: string; readonly url: string }>
  readonly twitter: string | null
  readonly facebook: string | null
}

export interface ThemePaginationContext {
  readonly page: number
  readonly prev: number | null
  readonly next: number | null
  readonly pages: number
  readonly total: number
  readonly limit: number
}

export interface ThemeRenderData {
  readonly site: ThemeSiteContext
  readonly contexts: ReadonlyArray<string>
  readonly metaTitle: string
  readonly metaDescription?: string | null
  readonly ghostHeadHtml: string
  readonly ghostFootHtml: string
  readonly locale?: string
  readonly paginationBasePath?: string
  readonly post?: PhantomPostHydrated
  readonly page?: PhantomPostHydrated
  readonly posts?: ReadonlyArray<PhantomPostHydrated>
  readonly tag?: PhantomTagApi
  readonly author?: PhantomAuthorApi
  readonly pagination?: ThemePaginationContext
  readonly allPosts?: ReadonlyArray<PhantomPostHydrated>
  readonly allTags?: ReadonlyArray<PhantomTagApi>
  readonly allAuthors?: ReadonlyArray<PhantomAuthorApi>
}

export interface GhostHeadOptions {
  readonly siteTitle: string
  readonly siteUrl: string
  readonly title: string
  readonly description: string
  readonly canonicalUrl: string
  readonly ogType?: "website" | "article"
  readonly ogImage?: string | null
  readonly twitterTitle?: string | null
  readonly twitterDescription?: string | null
  readonly twitterImage?: string | null
  readonly alternates?: ReadonlyArray<HreflangAlternate>
  readonly generator?: string
  readonly themeName?: string
  readonly siteHead?: string | null
  readonly postHead?: string | null
}

/**
 * Builds canonical `{{ghost_head}}` HTML with SEO meta, canonical link, OG/Twitter cards,
 * RSS discovery, `hreflang` alternates, generator tag, and site/post code injection.
 */
export const buildGhostHeadHtml = (opts: GhostHeadOptions): string => {
  const baseUrl = normalizeSiteUrl(opts.siteUrl)
  const ogType = opts.ogType ?? "website"
  const ogImage = opts.ogImage && !isDangerousHref(opts.ogImage) ? opts.ogImage : null
  const twImage =
    opts.twitterImage && !isDangerousHref(opts.twitterImage) ? opts.twitterImage : ogImage
  const generator = opts.generator ?? "Phantom 6.80"
  const generatorTag = opts.themeName
    ? `<meta name="generator" content="${escapeHtml(generator)}" data-theme="${escapeHtml(opts.themeName)}">`
    : `<meta name="generator" content="${escapeHtml(generator)}">`

  const lines: string[] = [
    `<meta name="description" content="${escapeHtml(opts.description)}">`,
    `<link rel="canonical" href="${escapeHtml(opts.canonicalUrl)}">`,
    `<meta property="og:site_name" content="${escapeHtml(opts.siteTitle)}">`,
    `<meta property="og:type" content="${escapeHtml(ogType)}">`,
    `<meta property="og:title" content="${escapeHtml(opts.title)}">`,
    `<meta property="og:description" content="${escapeHtml(opts.description)}">`,
    `<meta property="og:url" content="${escapeHtml(opts.canonicalUrl)}">`
  ]
  if (ogImage) {
    lines.push(`<meta property="og:image" content="${escapeHtml(ogImage)}">`)
  }
  lines.push(
    `<meta name="twitter:card" content="${twImage ? "summary_large_image" : "summary"}">`,
    `<meta name="twitter:title" content="${escapeHtml(opts.twitterTitle ?? opts.title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(opts.twitterDescription ?? opts.description)}">`
  )
  if (twImage) {
    lines.push(`<meta name="twitter:image" content="${escapeHtml(twImage)}">`)
  }
  lines.push(
    `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(opts.siteTitle)}" href="${escapeHtml(baseUrl)}/rss/">`
  )
  if (opts.alternates && opts.alternates.length > 0) {
    for (const alt of opts.alternates) {
      lines.push(
        `<link rel="alternate" hreflang="${escapeHtml(alt.hreflang)}" href="${escapeHtml(alt.href)}">`
      )
    }
  }
  lines.push(generatorTag)
  if (opts.siteHead) lines.push(opts.siteHead)
  if (opts.postHead) lines.push(opts.postHead)
  return lines.filter(Boolean).join("\n")
}

/**
 * Resolves the first existing Ghost theme template from an ordered fallback candidate list
 * (e.g. `["custom-doc", "post-intro", "post"]` or `["home", "index"]`).
 */
export const resolveGhostTemplate = (
  themeFiles: Readonly<Record<string, string>>,
  candidates: ReadonlyArray<string | null | undefined>,
  fallback = "index"
): string => {
  const hasTemplate = (name: string): boolean => {
    const clean = name.replace(/^\.?\//, "").replace(/\.hbs$/i, "")
    return Boolean(
      themeFiles[`${clean}.hbs`] ??
        themeFiles[clean] ??
        themeFiles[`./${clean}.hbs`] ??
        themeFiles[`./${clean}`]
    )
  }
  for (const candidate of candidates) {
    if (!candidate) continue
    const trimmed = candidate.trim()
    if (!trimmed) continue
    if (hasTemplate(trimmed)) {
      return trimmed.replace(/^\.?\//, "").replace(/\.hbs$/i, "")
    }
  }
  return fallback
}

const LocaleDictionarySchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))
const themeLocalesCache = new WeakMap<
  Readonly<Record<string, string>>,
  Map<string, Readonly<Record<string, string>>>
>()

const loadLocaleDictionary = (
  themeFiles: Readonly<Record<string, string>>,
  locale: string
): Readonly<Record<string, string>> => {
  let byLocale = themeLocalesCache.get(themeFiles)
  if (!byLocale) {
    byLocale = new Map()
    themeLocalesCache.set(themeFiles, byLocale)
  }
  const key = locale.toLowerCase()
  const cached = byLocale.get(key)
  if (cached) return cached

  const baseLang = key.split("-")[0] ?? key
  const raw =
    themeFiles[`locales/${key}.json`] ??
    themeFiles[`./locales/${key}.json`] ??
    themeFiles[`locales/${baseLang}.json`] ??
    themeFiles[`./locales/${baseLang}.json`]

  if (!raw) {
    byLocale.set(key, {})
    return {}
  }
  const decoded = Schema.decodeUnknownOption(LocaleDictionarySchema)(raw)
  const dict = Option.isSome(decoded) ? decoded.value : {}
  byLocale.set(key, dict)
  return dict
}

const MAX_LAYOUT_DEPTH = 8

const formatRelativeTime = (date: dayjs.Dayjs): string => {
  const diffSec = Math.round((Date.now() - date.valueOf()) / 1000)
  if (diffSec < 60) return "a few seconds ago"
  const mins = Math.round(diffSec / 60)
  if (mins < 60) return mins === 1 ? "a minute ago" : `${mins} minutes ago`
  const hrs = Math.round(mins / 60)
  if (hrs < 24) return hrs === 1 ? "an hour ago" : `${hrs} hours ago`
  const days = Math.round(hrs / 24)
  if (days < 30) return days === 1 ? "a day ago" : `${days} days ago`
  const months = Math.round(days / 30)
  if (months < 12) return months === 1 ? "a month ago" : `${months} months ago`
  const years = Math.round(days / 365)
  return years === 1 ? "a year ago" : `${years} years ago`
}

const buildPhantomThemeHelpers = (
  data: ThemeRenderData,
  themeFiles: Readonly<Record<string, string>>
): Record<string, HelperFn> => {
  const siteUrl = normalizeSiteUrl(data.site.url)
  const effectiveLocale = (data.locale ?? data.site.locale ?? "en").trim() || "en"
  const localeDict = loadLocaleDictionary(themeFiles, effectiveLocale)
  const fallbackEnDict = effectiveLocale.toLowerCase() === "en" ? localeDict : loadLocaleDictionary(themeFiles, "en")
  const paginationPrefix = data.paginationBasePath
    ? data.paginationBasePath.replace(/\/+$/, "")
    : ""
  const helpers = Object.assign(
    Object.create(null) as Record<string, HelperFn>,
    BUILTIN_HELPERS,
    makeContentForHelpers()
  )

  helpers.ghost_head = () => new SafeString(data.ghostHeadHtml)
  helpers.ghost_foot = () => new SafeString(data.ghostFootHtml)

  helpers.navigation = (options: HelperOptions) => {
    const hash = options?.hash ?? {}
    const items = hash.type === "secondary" ? data.site.secondary_navigation : data.site.navigation
    const lis = items
      .map(
        (item) =>
          `<li class="nav-${escapeHtml(item.label.toLowerCase().replace(/[^a-z0-9]+/g, "-"))}"><a href="${escapeHtml(sanitizeHref(item.url))}">${escapeHtml(item.label)}</a></li>`
      )
      .join("")
    return new SafeString(`<ul class="nav">${lis}</ul>`)
  }

  helpers.content = function (this: Record<string, unknown>) {
    const html = typeof this?.html === "string" ? this.html : ""
    return new SafeString(html)
  }

  helpers.excerpt = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const raw =
      typeof this?.custom_excerpt === "string" && this.custom_excerpt.trim()
        ? this.custom_excerpt.trim()
        : typeof this?.excerpt === "string" && this.excerpt.trim()
          ? this.excerpt.trim()
          : typeof this?.plaintext === "string"
            ? this.plaintext.trim()
            : ""
    if (!raw) return ""
    if (typeof hash.words === "number" || (typeof hash.words === "string" && /^\d+$/.test(hash.words))) {
      const limit = Number(hash.words)
      const words = raw.split(/\s+/)
      return words.length > limit ? `${words.slice(0, limit).join(" ")}…` : raw
    }
    if (
      typeof hash.characters === "number" ||
      (typeof hash.characters === "string" && /^\d+$/.test(hash.characters))
    ) {
      const limit = Number(hash.characters)
      return raw.length > limit ? `${raw.slice(0, limit)}…` : raw
    }
    return raw
  }

  helpers.date = function (this: Record<string, unknown>, ...args: unknown[]) {
    const options = args[args.length - 1] as HelperOptions
    const hash = options?.hash ?? {}
    const explicitDate = args.length > 1 ? args[0] : undefined
    const rawDate =
      explicitDate ??
      (typeof this?.published_at === "string" ? this.published_at : undefined) ??
      (typeof this?.created_at === "string" ? this.created_at : undefined) ??
      new Date().toISOString()
    const d = dayjs(String(rawDate))
    if (!d.isValid()) return ""
    if (hash.timeago === true || hash.timeago === "true") {
      return formatRelativeTime(d)
    }
    const fmt = typeof hash.format === "string" ? hash.format : "DD MMM YYYY"
    return d.format(fmt)
  }

  helpers.tags = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    let list = Array.isArray(this?.tags) ? (this.tags as PhantomTagApi[]) : []
    const vis = typeof hash.visibility === "string" ? hash.visibility : "public"
    if (vis !== "all") list = list.filter((t) => t.visibility === vis)
    const from = Number(hash.from ?? 1)
    const to = hash.to !== undefined ? Number(hash.to) : list.length
    list = list.slice(Math.max(0, from - 1), to)
    if (hash.limit !== undefined) list = list.slice(0, Number(hash.limit))
    if (list.length === 0) return ""
    const sep = typeof hash.separator === "string" ? hash.separator : ", "
    const autolink = hash.autolink !== false && hash.autolink !== "false"
    const prefix = typeof hash.prefix === "string" ? hash.prefix : ""
    const suffix = typeof hash.suffix === "string" ? hash.suffix : ""
    const rendered = list
      .map((t) => (autolink ? `<a href="${escapeHtml(t.url)}">${escapeHtml(t.name)}</a>` : escapeHtml(t.name)))
      .join(sep)
    return new SafeString(`${prefix}${rendered}${suffix}`)
  }

  helpers.authors = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    let list = Array.isArray(this?.authors) ? (this.authors as PhantomAuthorApi[]) : []
    if (hash.limit !== undefined) list = list.slice(0, Number(hash.limit))
    if (list.length === 0) return ""
    const sep = typeof hash.separator === "string" ? hash.separator : ", "
    const autolink = hash.autolink !== false && hash.autolink !== "false"
    const prefix = typeof hash.prefix === "string" ? hash.prefix : ""
    const suffix = typeof hash.suffix === "string" ? hash.suffix : ""
    const rendered = list
      .map((a) => (autolink ? `<a href="${escapeHtml(a.url)}">${escapeHtml(a.name)}</a>` : escapeHtml(a.name)))
      .join(sep)
    return new SafeString(`${prefix}${rendered}${suffix}`)
  }

  helpers.img_url = (...args: unknown[]) => {
    const options = args[args.length - 1] as HelperOptions
    const hash = options?.hash ?? {}
    const raw = args.length > 1 ? args[0] : undefined
    if (typeof raw !== "string" || !raw) return ""
    if (isDangerousHref(raw)) return ""
    if (hash.absolute && raw.startsWith("/")) return `${siteUrl}${raw}`
    return raw
  }

  helpers.url = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const raw = typeof this?.url === "string" ? this.url : "/"
    if (isDangerousHref(raw)) return "#"
    if (hash.absolute === true || hash.absolute === "true") {
      return raw.startsWith("http") ? raw : `${siteUrl}${raw.startsWith("/") ? raw : `/${raw}`}`
    }
    return raw.startsWith(siteUrl) ? raw.slice(siteUrl.length) || "/" : raw
  }

  helpers.body_class = () => {
    const classes: string[] = []
    if (data.contexts.includes("home")) classes.push("home-template")
    if (data.contexts.includes("post")) classes.push("post-template")
    if (data.contexts.includes("page")) classes.push("page-template")
    if (data.contexts.includes("tag") && data.tag) classes.push("tag-template", `tag-${data.tag.slug}`)
    if (data.contexts.includes("author") && data.author) {
      classes.push("author-template", `author-${data.author.slug}`)
    }
    if (data.contexts.includes("paged")) classes.push("paged")
    return classes.join(" ")
  }

  helpers.post_class = function (this: Record<string, unknown>) {
    const classes = ["post"]
    if (this?.featured) classes.push("featured")
    if (this?.type === "page") classes.push("page")
    if (!this?.feature_image) classes.push("no-image")
    if (Array.isArray(this?.tags)) {
      for (const t of this.tags as PhantomTagApi[]) {
        if (t?.slug) classes.push(`tag-${t.slug}`)
      }
    }
    return classes.join(" ")
  }

  helpers.reading_time = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const mins = typeof this?.reading_time === "number" ? this.reading_time : 1
    if (mins <= 1) {
      return typeof hash.minute === "string" ? hash.minute : "1 min read"
    }
    const tpl = typeof hash.minutes === "string" ? hash.minutes : "% min read"
    return tpl.replace("%", String(mins))
  }

  helpers.encode = (...args: unknown[]) => encodeURIComponent(String(args.length > 1 ? args[0] ?? "" : ""))

  helpers.asset = (...args: unknown[]) => {
    const path = args.length > 1 ? args[0] : ""
    const clean = String(path ?? "").replace(/^\/+/, "")
    return `/assets/${clean}`
  }

  helpers.plural = (numVal: unknown, options: HelperOptions) => {
    const hash = options?.hash ?? {}
    const n = Number(numVal ?? 0)
    if (n === 0) return String(hash.empty ?? "0 items").replace("%", "0")
    if (n === 1) return String(hash.singular ?? "1 item").replace("%", "1")
    return String(hash.plural ?? "% items").replace("%", String(n))
  }

  helpers.t = (...args: unknown[]) => {
    const options = args[args.length - 1] as HelperOptions | undefined
    const key = String(args.length > 1 ? args[0] ?? "" : "")
    const template =
      (Object.prototype.hasOwnProperty.call(localeDict, key) ? localeDict[key] : undefined) ??
      (Object.prototype.hasOwnProperty.call(fallbackEnDict, key) ? fallbackEnDict[key] : undefined) ??
      key
    const hash = options?.hash ?? {}
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, name: string) =>
      Object.prototype.hasOwnProperty.call(hash, name) ? String(hash[name] ?? "") : `{${name}}`
    )
  }

  helpers.concat = (...args: unknown[]) => args.slice(0, -1).map((a) => String(a ?? "")).join("")

  helpers.match = function (this: unknown, ...args: unknown[]) {
    const options = args[args.length - 1] as HelperOptions
    const values = args.slice(0, -1)
    let matched = false
    if (values.length === 2) {
      matched = values[0] === values[1]
    } else if (values.length === 3) {
      const [left, op, right] = values
      if (op === "=" || op === "==") matched = left === right
      else if (op === "!=") matched = left !== right
      else if (op === ">") matched = Number(left) > Number(right)
      else if (op === ">=") matched = Number(left) >= Number(right)
      else if (op === "<") matched = Number(left) < Number(right)
      else if (op === "<=") matched = Number(left) <= Number(right)
    }
    return matched ? options.fn(this) : options.inverse(this)
  }

  helpers.page_url = (...args: unknown[]) => {
    const pageNum = Number(args.length > 1 ? args[0] : 1)
    if (!Number.isFinite(pageNum) || pageNum <= 1) return paginationPrefix ? `${paginationPrefix}/` : "/"
    return `${paginationPrefix}/page/${Math.floor(pageNum)}/`
  }

  helpers.pagination = () => {
    const p = data.pagination
    if (!p || p.pages <= 1) return ""
    const page1Href = paginationPrefix ? `${paginationPrefix}/` : "/"
    const prevLink = p.prev
      ? `<a class="newer-posts" href="${p.prev === 1 ? page1Href : `${paginationPrefix}/page/${p.prev}/`}">&larr; Newer Posts</a>`
      : `<span></span>`
    const nextLink = p.next
      ? `<a class="older-posts" href="${paginationPrefix}/page/${p.next}/">Older Posts &rarr;</a>`
      : `<span></span>`
    return new SafeString(
      `<nav class="pagination" role="navigation">${prevLink}<span class="page-number">Page ${p.page} of ${p.pages}</span>${nextLink}</nav>`
    )
  }

  helpers.foreach = function (this: unknown, items: unknown, options: HelperOptions) {
    if (!Array.isArray(items) || items.length === 0) {
      return options.inverse(this)
    }
    const hash = options?.hash ?? {}
    let list = [...items]
    if (typeof hash.visibility === "string" && hash.visibility !== "all") {
      const allowed = new Set(hash.visibility.split(",").map((s) => s.trim()))
      list = list.filter((item) => {
        const vis =
          item && typeof item === "object" && "visibility" in item
            ? String((item as { visibility?: unknown }).visibility ?? "public")
            : "public"
        return allowed.has(vis)
      })
    }
    const from = hash.from !== undefined ? Math.max(1, Number(hash.from)) : 1
    const to = hash.to !== undefined ? Number(hash.to) : list.length
    list = list.slice(from - 1, to)
    if (hash.limit !== undefined) list = list.slice(0, Number(hash.limit))
    if (list.length === 0) return options.inverse(this)

    const columns = hash.columns !== undefined ? Number(hash.columns) : 0
    let out = ""
    for (let i = 0; i < list.length; i++) {
      const frame = createFrame(options.data)
      frame.index = i
      frame.number = i + 1
      frame.first = i === 0
      frame.last = i === list.length - 1
      frame.odd = i % 2 === 0
      frame.even = i % 2 === 1
      if (columns > 0) {
        frame.rowStart = i % columns === 0
        frame.rowEnd = (i + 1) % columns === 0 || i === list.length - 1
      }
      out += options.fn(list[i], { data: frame, blockParams: [list[i], i] })
    }
    return out
  }

  helpers.is = function (this: unknown, contextSpec: unknown, options: HelperOptions) {
    const wanted = String(contextSpec ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    const matched = wanted.some((c) => data.contexts.includes(c))
    return matched ? options.fn(this) : options.inverse(this)
  }

  helpers.has = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    let matched = true
    if (typeof hash.tag === "string") {
      const wanted = hash.tag.split(",").map((s) => s.trim().toLowerCase())
      const postTags = Array.isArray(this?.tags)
        ? (this.tags as PhantomTagApi[]).flatMap((t) => [t.slug.toLowerCase(), t.name.toLowerCase()])
        : []
      matched = matched && wanted.some((w) => postTags.includes(w))
    }
    if (typeof hash.author === "string") {
      const wanted = hash.author.split(",").map((s) => s.trim().toLowerCase())
      const postAuthors = Array.isArray(this?.authors)
        ? (this.authors as PhantomAuthorApi[]).flatMap((a) => [a.slug.toLowerCase(), a.name.toLowerCase()])
        : []
      matched = matched && wanted.some((w) => postAuthors.includes(w))
    }
    if (typeof hash.slug === "string") {
      const wanted = hash.slug.split(",").map((s) => s.trim())
      matched = matched && wanted.includes(String(this?.slug ?? ""))
    }
    if (typeof hash.visibility === "string") {
      const wanted = hash.visibility.split(",").map((s) => s.trim())
      matched = matched && wanted.includes(String(this?.visibility ?? "public"))
    }
    if (typeof hash.any === "string") {
      const props = hash.any.split(",").map((s) => s.trim())
      matched = matched && props.some((p) => Boolean(lookupProperty(this, p)))
    }
    if (typeof hash.all === "string") {
      const props = hash.all.split(",").map((s) => s.trim())
      matched = matched && props.every((p) => Boolean(lookupProperty(this, p)))
    }
    return matched ? options.fn(this) : options.inverse(this)
  }

  helpers.get = function (this: unknown, resource: unknown, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const kind = String(resource ?? "posts")
    const limit = hash.limit === "all" ? Number.MAX_SAFE_INTEGER : Number(hash.limit ?? 15)
    const rawFilter = typeof hash.filter === "string" ? hash.filter : undefined
    const filter = rawFilter
      ? rawFilter.replace(/\{\{([^}]+)\}\}/g, (_m, expr: string) => {
          const key = expr.trim()
          const val = lookupProperty(this, key)
          return val !== undefined && val !== null ? String(val) : ""
        })
      : undefined
    const order = typeof hash.order === "string" ? hash.order.trim().toLowerCase() : ""

    if (kind === "posts" || kind === "pages") {
      let pool = [...(data.allPosts ?? data.posts ?? [])].filter((p) =>
        kind === "pages" ? p.type === "page" : p.type === "post"
      )
      if (filter) {
        try {
          const pred = compilePostNqlPredicate(filter)
          pool = pool.filter(pred)
        } catch {
          pool = []
        }
      }
      if (order.startsWith("published_at asc")) {
        pool.sort((a, b) => (a.published_at ?? a.created_at).localeCompare(b.published_at ?? b.created_at))
      } else if (order.startsWith("published_at desc")) {
        pool.sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at))
      }
      const sliced = pool.slice(0, limit)
      return options.fn({ [kind]: sliced, pagination: { total: pool.length, limit, page: 1, pages: 1 } })
    }
    if (kind === "tags") {
      const sliced = (data.allTags ?? []).slice(0, limit)
      return options.fn({ tags: sliced })
    }
    if (kind === "authors") {
      const sliced = (data.allAuthors ?? []).slice(0, limit)
      return options.fn({ authors: sliced })
    }
    return options.inverse(this)
  }

  return helpers
}

const themePartialsCache = new WeakMap<Readonly<Record<string, string>>, Record<string, AST.Program>>()

const getCompiledPartials = (
  themeFiles: Readonly<Record<string, string>>
): Record<string, AST.Program> => {
  const cached = themePartialsCache.get(themeFiles)
  if (cached) return cached
  const partials = Object.create(null) as Record<string, AST.Program>
  for (const [filePath, src] of Object.entries(themeFiles)) {
    const norm = filePath.replace(/^\.?\//, "")
    if (norm.startsWith("partials/") && norm.endsWith(".hbs")) {
      const partialName = norm.slice("partials/".length, -".hbs".length)
      partials[partialName] = parseTemplateSource(src, norm).ast
    }
  }
  themePartialsCache.set(themeFiles, partials)
  return partials
}

/**
 * Renders a Ghost-compatible Handlebars template from a theme's file map
 * with full layout inheritance, partials, and helpers using zero `eval` / `new Function`.
 */
export const renderThemeTemplate = (
  themeFiles: Readonly<Record<string, string>>,
  templateName: string,
  data: ThemeRenderData
): string => {
  const helpers = buildPhantomThemeHelpers(data, themeFiles)
  const partials = getCompiledPartials(themeFiles)

  const lookup = (name: string): string | undefined =>
    themeFiles[name] ?? themeFiles[`${name}.hbs`] ?? themeFiles[`./${name}`] ?? themeFiles[`./${name}.hbs`]

  const rawTemplate = lookup(templateName) ?? lookup("index.hbs")
  if (!rawTemplate) {
    throw new Error(`Theme template "${templateName}" not found`)
  }

  const env = { helpers, partials }

  const baseContext: Record<string, unknown> = {
    meta_title: data.metaTitle,
    meta_description: data.metaDescription ?? data.site.description,
    post: data.post,
    page: data.page,
    posts: data.posts ?? [],
    tag: data.tag,
    author: data.author,
    pagination: data.pagination
  }

  const safeSite: ThemeSiteContext = {
    ...data.site,
    locale: (data.locale ?? data.site.locale ?? "en").trim() || "en",
    accent_color: sanitizeCssColor(data.site.accent_color),
    logo: data.site.logo && !isDangerousHref(data.site.logo) ? data.site.logo : null,
    icon: data.site.icon && !isDangerousHref(data.site.icon) ? data.site.icon : null,
    cover_image: data.site.cover_image && !isDangerousHref(data.site.cover_image) ? data.site.cover_image : null
  }
  const compileData = {
    site: safeSite,
    member: null
  }

  let curParsed = parseTemplateSource(rawTemplate, templateName)
  let curName = templateName
  let curContext: Record<string, unknown> = baseContext
  let html = ""

  for (let depth = 0; ; depth++) {
    html = runTemplateSync(env, curParsed.ast, curContext, { ...compileData }, curName)
    if (!curParsed.layout) return html
    if (depth >= MAX_LAYOUT_DEPTH) {
      throw new Error(`Layout nesting too deep at "${curName}"`)
    }
    const layoutName = curParsed.layout
    const layoutSource = lookup(`${layoutName}.hbs`) ?? lookup(layoutName)
    if (!layoutSource) return html
    curName = layoutName
    curParsed = parseTemplateSource(layoutSource, layoutName)
    curContext = { ...baseContext, body: new SafeString(html) }
  }
}

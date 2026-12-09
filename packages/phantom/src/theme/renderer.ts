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
const CSS_COLOR_FN_RE =
  /^(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch)\((?:[0-9.,%+/ -]|deg|rad|grad|turn|none){1,64}\)$/i
const CSS_COLOR_NAME_RE = /^[a-zA-Z]{3,24}$/
const GHOST_FONT_NAME_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9 -]{0,58}[a-zA-Z0-9])?$/
const SERIF_FONT_SLUGS = new Set([
  "bespoke-serif",
  "cardo",
  "eb-garamond",
  "ibm-plex-serif",
  "lora",
  "merriweather",
  "newsreader",
  "noto-serif",
  "playfair-display",
  "rufina"
])
const MONO_FONT_SLUGS = new Set(["fira-mono", "jetbrains-mono", "space-mono"])

export const sanitizeCssColor = (color: string | null | undefined): string | null => {
  if (typeof color !== "string") return null
  const trimmed = color.trim()
  if (!trimmed) return null
  if (CSS_COLOR_HEX_RE.test(trimmed) || CSS_COLOR_FN_RE.test(trimmed) || CSS_COLOR_NAME_RE.test(trimmed)) {
    return trimmed
  }
  return null
}

export const sanitizeGhostFontName = (font: string | null | undefined): string | null => {
  if (typeof font !== "string") return null
  const trimmed = font.trim()
  if (!trimmed || /[\r\n\t\f\v\0]/.test(trimmed)) return null
  const normalized = trimmed.replace(/ +/g, " ")
  const lower = normalized.toLowerCase()
  if (lower === "theme_default" || lower === "default") {
    return null
  }
  return GHOST_FONT_NAME_RE.test(normalized) ? normalized : null
}

const sanitizeCssClassToken = (raw: string): string =>
  raw.trim().replace(/[\s"'<>`&\\/;{}()]+/g, "-")

export const normalizeGhostFontSlug = (font: string): string =>
  font
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")

const fontFallbackStack = (font: string): string => {
  const slug = normalizeGhostFontSlug(font)
  if (SERIF_FONT_SLUGS.has(slug)) return `'${font}', Georgia, serif`
  if (MONO_FONT_SLUGS.has(slug)) return `'${font}', ui-monospace, SFMono-Regular, monospace`
  return `'${font}', -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`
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
  readonly members_enabled?: boolean
  readonly members_invite_only?: boolean
  readonly paid_members_enabled?: boolean
  readonly comments_enabled?: boolean
  readonly recommendations_enabled?: boolean
  readonly signup_url?: string
  readonly title_font?: string | null
  readonly body_font?: string | null
}

export interface ThemePaginationContext {
  readonly page: number
  readonly prev: number | null
  readonly next: number | null
  readonly pages: number
  readonly total: number
  readonly limit: number
}

export interface ThemeMemberContext {
  readonly id?: string
  readonly uuid?: string
  readonly email: string
  readonly name?: string | null
  readonly firstname?: string | null
  readonly status?: string
  readonly paid?: boolean
  readonly subscribed?: boolean
}

export interface ThemeRenderData {
  readonly site: ThemeSiteContext
  readonly member?: ThemeMemberContext | null
  readonly contexts: ReadonlyArray<string>
  readonly metaTitle: string
  readonly metaDescription?: string | null
  readonly ghostHeadHtml: string
  readonly ghostFootHtml: string
  readonly locale?: string
  readonly currentPath?: string
  readonly paginationBasePath?: string
  readonly showTitleAndFeatureImage?: boolean
  readonly customSettings?: Readonly<Record<string, unknown>>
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
  readonly accentColor?: string | null
  readonly titleFont?: string | null
  readonly bodyFont?: string | null
  readonly includeCardAssets?: boolean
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
  const safeAccent = sanitizeCssColor(opts.accentColor)
  if (safeAccent) {
    lines.push(`<style>:root {--ghost-accent-color: ${safeAccent};}</style>`)
  }
  const safeTitleFont = sanitizeGhostFontName(opts.titleFont)
  const safeBodyFont = sanitizeGhostFontName(opts.bodyFont)
  if (safeTitleFont || safeBodyFont) {
    const uniqueFonts = Array.from(new Set([safeTitleFont, safeBodyFont].filter((f): f is string => Boolean(f))))
    const familiesQuery = uniqueFonts
      .map((f) => `family=${encodeURIComponent(f).replace(/%20/g, "+")}:ital,wght@0,400;0,500;0,600;0,700;1,400;1,700`)
      .join("&")
    lines.push(
      `<link rel="preconnect" href="https://fonts.googleapis.com">`,
      `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`,
      `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?${familiesQuery}&display=swap">`
    )
    const fontCssVars: string[] = []
    if (safeTitleFont) fontCssVars.push(`--gh-font-heading: ${fontFallbackStack(safeTitleFont)};`)
    if (safeBodyFont) fontCssVars.push(`--gh-font-body: ${fontFallbackStack(safeBodyFont)};`)
    lines.push(`<style>:root { ${fontCssVars.join(" ")} }</style>`)
  }
  if (opts.includeCardAssets) {
    lines.push(
      `<link rel="stylesheet" type="text/css" href="/public/cards.min.css">`,
      `<script defer src="/public/cards.min.js"></script>`
    )
  }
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
const PackageJsonSchema = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown))

interface ThemePackageConfig {
  readonly customDefaults: Readonly<Record<string, unknown>>
  readonly imageSizes: Readonly<Record<string, { readonly width?: number; readonly height?: number }>>
  readonly postsPerPage: number | undefined
  readonly cardAssets: boolean
}

const themePackageConfigCache = new WeakMap<Readonly<Record<string, string>>, ThemePackageConfig>()

const loadThemePackageConfig = (themeFiles: Readonly<Record<string, string>>): ThemePackageConfig => {
  const cached = themePackageConfigCache.get(themeFiles)
  if (cached) return cached

  const raw = themeFiles["package.json"] ?? themeFiles["./package.json"]
  const empty: ThemePackageConfig = {
    customDefaults: {},
    imageSizes: {},
    postsPerPage: undefined,
    cardAssets: true
  }
  if (!raw) {
    themePackageConfigCache.set(themeFiles, empty)
    return empty
  }
  const decoded = Schema.decodeUnknownOption(PackageJsonSchema)(raw)
  if (Option.isNone(decoded)) {
    themePackageConfigCache.set(themeFiles, empty)
    return empty
  }
  const pkg = decoded.value
  const cfg = pkg["config"]
  if (!cfg || typeof cfg !== "object" || Array.isArray(cfg)) {
    themePackageConfigCache.set(themeFiles, empty)
    return empty
  }
  const cfgObj = cfg as Record<string, unknown>
  const customDefaults: Record<string, unknown> = {}
  const rawCustom = cfgObj["custom"]
  if (rawCustom && typeof rawCustom === "object" && !Array.isArray(rawCustom)) {
    for (const [k, def] of Object.entries(rawCustom as Record<string, unknown>)) {
      if (def && typeof def === "object" && "default" in def) {
        customDefaults[k] = (def as { readonly default?: unknown }).default
      } else {
        customDefaults[k] = null
      }
    }
  }
  const imageSizes: Record<string, { readonly width?: number; readonly height?: number }> = {}
  const rawSizes = cfgObj["image_sizes"]
  if (rawSizes && typeof rawSizes === "object" && !Array.isArray(rawSizes)) {
    for (const [k, def] of Object.entries(rawSizes as Record<string, unknown>)) {
      if (def && typeof def === "object") {
        const d = def as Record<string, unknown>
        imageSizes[k] = {
          ...(typeof d["width"] === "number" ? { width: d["width"] } : {}),
          ...(typeof d["height"] === "number" ? { height: d["height"] } : {})
        }
      }
    }
  }
  const ppp = typeof cfgObj["posts_per_page"] === "number" && cfgObj["posts_per_page"] > 0
    ? Math.floor(cfgObj["posts_per_page"])
    : undefined

  let cardAssets = true
  const rawCardAssets = cfgObj["card_assets"]
  if (rawCardAssets === false) {
    cardAssets = false
  } else if (rawCardAssets && typeof rawCardAssets === "object" && !Array.isArray(rawCardAssets)) {
    const inc = (rawCardAssets as { readonly include?: unknown }).include
    if (Array.isArray(inc) && inc.length === 0) {
      cardAssets = false
    }
  }

  const parsed: ThemePackageConfig = { customDefaults, imageSizes, postsPerPage: ppp, cardAssets }
  themePackageConfigCache.set(themeFiles, parsed)
  return parsed
}

/**
 * Returns whether the theme opts into Ghost's Koenig card stylesheet/script
 * (`config.card_assets` defaults to `true` unless explicitly set to `false`).
 */
export const themeUsesCardAssets = (themeFiles: Readonly<Record<string, string>>): boolean =>
  loadThemePackageConfig(themeFiles).cardAssets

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

const resolveDottedPath = (root: unknown, dataFrame: Record<string, unknown> | undefined, rawPath: string): unknown => {
  const path = rawPath.trim()
  if (!path) return undefined
  let cur: unknown
  let parts: string[]
  if (path.startsWith("@")) {
    parts = path.slice(1).split(".")
    cur = dataFrame
  } else {
    parts = path.split(".")
    cur = root
  }
  for (const part of parts) {
    if (cur == null) return undefined
    cur = lookupProperty(cur, part)
  }
  return cur
}

const formatSocialUrl = (platform: string, rawHandle: unknown): string => {
  if (typeof rawHandle !== "string") return ""
  const trimmed = rawHandle.trim()
  if (!trimmed) return ""
  if (/^https?:\/\//i.test(trimmed)) return isDangerousHref(trimmed) ? "" : trimmed
  const clean = trimmed.replace(/^@+/, "")
  if (!clean) return ""
  switch (platform.toLowerCase()) {
    case "twitter":
    case "x":
      return `https://x.com/${clean}`
    case "facebook":
      return `https://www.facebook.com/${clean}`
    case "instagram":
      return `https://www.instagram.com/${clean}`
    case "linkedin":
      return clean.includes("/") ? `https://www.linkedin.com/${clean}` : `https://www.linkedin.com/in/${clean}`
    case "youtube":
      return `https://www.youtube.com/@${clean}`
    case "tiktok":
      return `https://www.tiktok.com/@${clean}`
    case "bluesky":
      return `https://bsky.app/profile/${clean}`
    case "threads":
      return `https://www.threads.net/@${clean}`
    case "mastodon":
      return trimmed.includes("@") && trimmed.split("@").filter(Boolean).length === 2
        ? `https://${trimmed.split("@").filter(Boolean)[1]}/@${trimmed.split("@").filter(Boolean)[0]}`
        : `https://mastodon.social/@${clean}`
    default:
      return ""
  }
}

const buildPhantomThemeHelpers = (
  data: ThemeRenderData,
  themeFiles: Readonly<Record<string, string>>,
  partials: Readonly<Record<string, AST.Program>>,
  pkgConfig: ThemePackageConfig
): Record<string, HelperFn> => {
  const siteUrl = normalizeSiteUrl(data.site.url)
  const effectiveLocale = (data.locale ?? data.site.locale ?? "en").trim() || "en"
  const localeDict = loadLocaleDictionary(themeFiles, effectiveLocale)
  const fallbackEnDict = effectiveLocale.toLowerCase() === "en" ? localeDict : loadLocaleDictionary(themeFiles, "en")
  const paginationPrefix = data.paginationBasePath
    ? data.paginationBasePath.replace(/\/+$/, "")
    : ""
  const currentNormPath = (data.currentPath ?? "/").replace(/\/+$/, "") || "/"
  const helpers = Object.assign(
    Object.create(null) as Record<string, HelperFn>,
    BUILTIN_HELPERS,
    makeContentForHelpers()
  )
  const renderPartialEnv = { helpers, partials }

  helpers.ghost_head = () => new SafeString(data.ghostHeadHtml)
  helpers.ghost_foot = () => new SafeString(data.ghostFootHtml)

  helpers.navigation = (options: HelperOptions) => {
    const hash = options?.hash ?? {}
    const isSecondary = hash.type === "secondary"
    const rawItems = isSecondary ? data.site.secondary_navigation : data.site.navigation
    const enrichedItems = rawItems.map((item) => {
      const safeUrl = sanitizeHref(item.url)
      const slug = item.label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "nav"
      const itemNorm = safeUrl.startsWith(siteUrl)
        ? (safeUrl.slice(siteUrl.length).replace(/\/+$/, "") || "/")
        : (safeUrl.replace(/\/+$/, "") || "/")
      return {
        label: item.label,
        url: safeUrl,
        slug,
        current: itemNorm === currentNormPath
      }
    })
    if (partials["navigation"]) {
      const rendered = runTemplateSync(
        renderPartialEnv,
        partials["navigation"]!,
        { ...hash, navigation: enrichedItems, isSecondary },
        createFrame(options?.data),
        "partials/navigation"
      )
      return new SafeString(rendered)
    }
    const lis = enrichedItems
      .map(
        (item) =>
          `<li class="nav-${escapeHtml(item.slug)}${item.current ? " nav-current" : ""}"><a href="${escapeHtml(item.url)}">${escapeHtml(item.label)}</a></li>`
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
    if (typeof raw !== "string") return ""
    const trimmed = raw.trim()
    if (!trimmed || isDangerousHref(trimmed)) return ""
    let urlOut = trimmed
    const sizeKey = typeof hash.size === "string" ? hash.size.trim() : ""
    const formatKey =
      typeof hash.format === "string" && /^[a-z0-9]+$/i.test(hash.format.trim())
        ? hash.format.trim().toLowerCase()
        : ""
    if (sizeKey && urlOut.includes("/content/images/") && !urlOut.includes("/content/images/size/")) {
      const sizeDef = pkgConfig.imageSizes[sizeKey]
      const width = sizeDef?.width
      if (typeof width === "number" && width > 0) {
        const prefix = formatKey
          ? `/content/images/size/w${Math.floor(width)}/format/${formatKey}/`
          : `/content/images/size/w${Math.floor(width)}/`
        urlOut = urlOut.replace("/content/images/", prefix)
      }
    }
    if ((hash.absolute === true || hash.absolute === "true") && urlOut.startsWith("/")) {
      return `${siteUrl}${urlOut}`
    }
    return urlOut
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
    if (data.contexts.includes("tag") && data.tag) {
      classes.push("tag-template", `tag-${sanitizeCssClassToken(data.tag.slug)}`)
    }
    if (data.contexts.includes("author") && data.author) {
      classes.push("author-template", `author-${sanitizeCssClassToken(data.author.slug)}`)
    }
    if (data.contexts.includes("paged")) classes.push("paged")
    const safeTitleFont = sanitizeGhostFontName(data.site.title_font)
    const safeBodyFont = sanitizeGhostFontName(data.site.body_font)
    if (safeTitleFont) classes.push(`gh-font-heading-${normalizeGhostFontSlug(safeTitleFont)}`)
    if (safeBodyFont) classes.push(`gh-font-body-${normalizeGhostFontSlug(safeBodyFont)}`)
    return classes.join(" ")
  }

  helpers.post_class = function (this: Record<string, unknown>) {
    const classes = ["post"]
    if (this?.featured) classes.push("featured")
    if (this?.type === "page") classes.push("page")
    if (!this?.feature_image) classes.push("no-image")
    if (Array.isArray(this?.tags)) {
      for (const t of this.tags as PhantomTagApi[]) {
        if (t?.slug) classes.push(`tag-${sanitizeCssClassToken(t.slug)}`)
      }
    }
    return classes.join(" ")
  }

  helpers.reading_time = function (this: Record<string, unknown>, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const mins = typeof this?.reading_time === "number" ? this.reading_time : 1
    if (mins <= 1) {
      return typeof hash.minute === "string" && hash.minute.length > 0 ? hash.minute : "1 min read"
    }
    const tpl = typeof hash.minutes === "string" && hash.minutes.length > 0 ? hash.minutes : "% min read"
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
    const rawLoc = Object.prototype.hasOwnProperty.call(localeDict, key) ? localeDict[key] : undefined
    const rawEn = Object.prototype.hasOwnProperty.call(fallbackEnDict, key) ? fallbackEnDict[key] : undefined
    const template =
      (rawLoc && rawLoc.length > 0 ? rawLoc : undefined) ??
      (rawEn && rawEn.length > 0 ? rawEn : undefined) ??
      key
    const hash = options?.hash ?? {}
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_m, name: string) =>
      Object.prototype.hasOwnProperty.call(hash, name) ? String(hash[name] ?? "") : `{${name}}`
    )
  }

  helpers.concat = (...args: unknown[]) => {
    const options = args[args.length - 1] as HelperOptions | undefined
    const sep = typeof options?.hash?.separator === "string" ? options.hash.separator : ""
    return args.slice(0, -1).map((a) => String(a ?? "")).join(sep)
  }

  helpers.match = function (this: unknown, ...args: unknown[]) {
    const options = args[args.length - 1] as HelperOptions
    const values = args.slice(0, -1)
    let matched = false
    const eqLoose = (a: unknown, b: unknown): boolean => {
      if (a === b) return true
      if (a == null || b == null) return false
      if (typeof a === "boolean" || typeof b === "boolean") {
        return String(a) === String(b)
      }
      if (typeof a === "number" || typeof b === "number") {
        return !Number.isNaN(Number(a)) && !Number.isNaN(Number(b)) && Number(a) === Number(b)
      }
      return false
    }
    if (values.length === 1) {
      const v = values[0]
      matched = Array.isArray(v) ? v.length > 0 : Boolean(v)
    } else if (values.length === 2) {
      matched = eqLoose(values[0], values[1])
    } else if (values.length === 3) {
      const [left, op, right] = values
      if (op === "=" || op === "==") matched = eqLoose(left, right)
      else if (op === "!=") matched = !eqLoose(left, right)
      else if (op === ">") matched = Number(left) > Number(right)
      else if (op === ">=") matched = Number(left) >= Number(right)
      else if (op === "<") matched = Number(left) < Number(right)
      else if (op === "<=") matched = Number(left) <= Number(right)
      else if (op === "~") matched = String(left ?? "").includes(String(right ?? ""))
      else if (op === "~^") matched = String(left ?? "").startsWith(String(right ?? ""))
      else if (op === "~$") matched = String(left ?? "").endsWith(String(right ?? ""))
    }
    if (options && options.isBlock === false) {
      return matched
    }
    return matched ? options.fn(this) : options.inverse(this)
  }

  helpers.page_url = (...args: unknown[]) => {
    const pageNum = Number(args.length > 1 ? args[0] : 1)
    if (!Number.isFinite(pageNum) || pageNum <= 1) return paginationPrefix ? `${paginationPrefix}/` : "/"
    return `${paginationPrefix}/page/${Math.floor(pageNum)}/`
  }

  helpers.pagination = (options: HelperOptions) => {
    const p = data.pagination
    if (!p || p.pages <= 1) return ""
    if (partials["pagination"]) {
      const rendered = runTemplateSync(
        renderPartialEnv,
        partials["pagination"]!,
        p,
        createFrame(options?.data),
        "partials/pagination"
      )
      return new SafeString(rendered)
    }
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
    if (options && options.isBlock === false) return matched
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
    if (typeof hash.id === "string") {
      const wanted = hash.id.split(",").map((s) => s.trim())
      matched = matched && wanted.includes(String(this?.id ?? ""))
    }
    if (typeof hash.visibility === "string") {
      const wanted = hash.visibility.split(",").map((s) => s.trim())
      matched = matched && wanted.includes(String(this?.visibility ?? "public"))
    }
    if (hash.number !== undefined) {
      const wanted = String(hash.number).split(",").map((s) => s.trim())
      matched = matched && wanted.includes(String(options?.data?.number ?? ""))
    }
    if (hash.index !== undefined) {
      const wanted = String(hash.index).split(",").map((s) => s.trim())
      matched = matched && wanted.includes(String(options?.data?.index ?? ""))
    }
    if (typeof hash.any === "string") {
      const props = hash.any.split(",").map((s) => s.trim()).filter(Boolean)
      matched = matched && props.some((p) => Boolean(resolveDottedPath(this, options?.data, p)))
    }
    if (typeof hash.all === "string") {
      const props = hash.all.split(",").map((s) => s.trim()).filter(Boolean)
      matched = matched && props.every((p) => Boolean(resolveDottedPath(this, options?.data, p)))
    }
    if (options && options.isBlock === false) return matched
    return matched ? options.fn(this) : options.inverse(this)
  }

  helpers.get = function (this: unknown, resource: unknown, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const kind = String(resource ?? "posts")
    const rawLimit = hash.limit
    const limit =
      rawLimit === "all"
        ? Number.MAX_SAFE_INTEGER
        : Math.max(1, Number.isFinite(Number(rawLimit)) ? Number(rawLimit) : 15)
    const rawFilter = typeof hash.filter === "string" ? hash.filter : undefined
    const filter = rawFilter
      ? rawFilter
          .replace(/\{\{([^}]+)\}\}/g, (_m, expr: string) => {
            const val = resolveDottedPath(this, options?.data, expr)
            return val !== undefined && val !== null ? String(val) : ""
          })
          .trim()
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
      if (order.startsWith("featured desc")) {
        pool.sort((a, b) => Number(b.featured) - Number(a.featured) || (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at))
      } else if (order.startsWith("published_at asc")) {
        pool.sort((a, b) => (a.published_at ?? a.created_at).localeCompare(b.published_at ?? b.created_at))
      } else if (order.startsWith("published_at desc")) {
        pool.sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at))
      }
      const sliced = pool.slice(0, limit)
      const pagination = { total: pool.length, limit: sliced.length || limit, page: 1, pages: 1 }
      return options.fn(
        { [kind]: sliced, pagination },
        { data: options.data, blockParams: [sliced, pagination] }
      )
    }
    if (kind === "tags") {
      let pool = [...(data.allTags ?? [])]
      if (filter) {
        const visMatch = /\bvisibility:([a-z]+)/i.exec(filter)
        if (visMatch) {
          const wantedVis = visMatch[1]!.toLowerCase()
          pool = pool.filter((t) => (t.visibility || "public").toLowerCase() === wantedVis)
        }
        const negSlug = /\bslug:-([a-zA-Z0-9_-]+)/.exec(filter)
        if (negSlug) {
          pool = pool.filter((t) => t.slug !== negSlug[1])
        }
      }
      if (order.includes("count.posts desc")) {
        pool.sort((a, b) => (b.count?.posts ?? 0) - (a.count?.posts ?? 0))
      } else if (order.includes("count.posts asc")) {
        pool.sort((a, b) => (a.count?.posts ?? 0) - (b.count?.posts ?? 0))
      }
      const sliced = pool.slice(0, limit)
      const pagination = { total: pool.length, limit: sliced.length || limit, page: 1, pages: 1 }
      return options.fn(
        { tags: sliced, pagination },
        { data: options.data, blockParams: [sliced, pagination] }
      )
    }
    if (kind === "authors") {
      let pool = [...(data.allAuthors ?? [])]
      if (filter) {
        const negSlug = /\bslug:-([a-zA-Z0-9_-]+)/.exec(filter)
        if (negSlug) {
          pool = pool.filter((a) => a.slug !== negSlug[1])
        }
      }
      if (order.includes("count.posts desc")) {
        pool.sort((a, b) => (b.count?.posts ?? 0) - (a.count?.posts ?? 0))
      }
      const sliced = pool.slice(0, limit)
      const pagination = { total: pool.length, limit: sliced.length || limit, page: 1, pages: 1 }
      return options.fn(
        { authors: sliced, pagination },
        { data: options.data, blockParams: [sliced, pagination] }
      )
    }
    if (kind === "tiers") {
      const sliced: unknown[] = []
      const pagination = { total: 0, limit, page: 1, pages: 1 }
      return options.fn(
        { tiers: sliced, pagination },
        { data: options.data, blockParams: [sliced, pagination] }
      )
    }
    return options.inverse(this)
  }

  let cachedSortedPosts: ReadonlyArray<PhantomPostHydrated> | null = null
  const getSortedPosts = (): ReadonlyArray<PhantomPostHydrated> => {
    if (cachedSortedPosts !== null) return cachedSortedPosts
    cachedSortedPosts = (data.allPosts ?? data.posts ?? [])
      .filter((p) => p.type === "post")
      .sort((a, b) => (b.published_at ?? b.created_at).localeCompare(a.published_at ?? a.created_at))
    return cachedSortedPosts
  }

  const resolveAdjacentPost = (
    direction: "prev" | "next",
    current: unknown,
    options: HelperOptions
  ): string => {
    const curPost =
      (current && typeof current === "object" && "id" in current ? (current as PhantomPostHydrated) : undefined) ??
      data.post
    if (!curPost) return options.inverse(current)
    const hash = options?.hash ?? {}
    let sorted = getSortedPosts()
    if (hash.in === "primary_tag" && curPost.primary_tag) {
      sorted = sorted.filter((p) => p.primary_tag?.slug === curPost.primary_tag?.slug)
    } else if (hash.in === "primary_author" && curPost.primary_author) {
      sorted = sorted.filter((p) => p.primary_author?.slug === curPost.primary_author?.slug)
    }
    const idx = sorted.findIndex((p) => p.id === curPost.id || p.slug === curPost.slug)
    if (idx < 0) return options.inverse(current)
    const target = direction === "prev" ? sorted[idx + 1] : sorted[idx - 1]
    return target ? options.fn(target) : options.inverse(current)
  }

  helpers.prev_post = function (this: unknown, options: HelperOptions) {
    return resolveAdjacentPost("prev", this, options)
  }
  helpers.next_post = function (this: unknown, options: HelperOptions) {
    return resolveAdjacentPost("next", this, options)
  }

  helpers.social_url = function (this: Record<string, unknown>, ...args: unknown[]) {
    const options = args[args.length - 1] as HelperOptions
    const hash = options?.hash ?? {}
    const type = typeof hash.type === "string" ? hash.type : "twitter"
    const explicit = args.length > 1 ? args[0] : undefined
    const handle =
      explicit ??
      (this && typeof this === "object" ? lookupProperty(this, type) : undefined) ??
      (data.site as unknown as Record<string, unknown>)[type]
    return formatSocialUrl(type, handle)
  }
  helpers.twitter_url = function (this: Record<string, unknown>, ...args: unknown[]) {
    const explicit = args.length > 1 ? args[0] : undefined
    const handle = explicit ?? (this && typeof this === "object" ? lookupProperty(this, "twitter") : undefined) ?? data.site.twitter
    return formatSocialUrl("twitter", handle)
  }
  helpers.facebook_url = function (this: Record<string, unknown>, ...args: unknown[]) {
    const explicit = args.length > 1 ? args[0] : undefined
    const handle = explicit ?? (this && typeof this === "object" ? lookupProperty(this, "facebook") : undefined) ?? data.site.facebook
    return formatSocialUrl("facebook", handle)
  }

  helpers.comments = () => new SafeString("")
  helpers.comment_count = (options: HelperOptions) => {
    const hash = options?.hash ?? {}
    if (hash.autowrap === false || hash.autowrap === "false") {
      return typeof hash.empty === "string" ? hash.empty : "0"
    }
    const emptyText = typeof hash.empty === "string" ? hash.empty : ""
    return emptyText ? new SafeString(`<span>${escapeHtml(emptyText)}</span>`) : ""
  }

  helpers.tiers = () => ""
  helpers.price = (...args: unknown[]) => {
    const val = args.length > 1 ? args[0] : 0
    const n = Number(val ?? 0)
    return Number.isFinite(n) ? `$${(n / 100).toFixed(n % 100 === 0 ? 0 : 2)}` : "$0"
  }
  helpers.link_class = (options: HelperOptions) => {
    const hash = options?.hash ?? {}
    const target = typeof hash.for === "string" ? hash.for.replace(/\/+$/, "") || "/" : ""
    const activeClass = typeof hash.activeClass === "string" ? hash.activeClass : "nav-current"
    const extraClass = typeof hash.class === "string" ? hash.class : ""
    const isActive = target !== "" && target === currentNormPath
    return [extraClass, isActive ? activeClass : ""].filter(Boolean).join(" ")
  }
  helpers.link = function (this: unknown, options: HelperOptions) {
    const hash = options?.hash ?? {}
    const href = sanitizeHref(typeof hash.href === "string" ? hash.href : "#")
    const targetNorm = href.replace(/\/+$/, "") || "/"
    const activeClass = typeof hash.activeClass === "string" ? hash.activeClass : "nav-current"
    const cls = [typeof hash.class === "string" ? hash.class : "", targetNorm === currentNormPath ? activeClass : ""]
      .filter(Boolean)
      .join(" ")
    const inner = options?.isBlock ? options.fn(this) : ""
    return new SafeString(`<a href="${escapeHtml(href)}"${cls ? ` class="${escapeHtml(cls)}"` : ""}>${inner}</a>`)
  }
  helpers.subscribe_form = () => new SafeString("")
  helpers.input_email = () => new SafeString(`<input class="subscribe-email" type="email" name="email" placeholder="you@example.com">`)
  helpers.search = () => new SafeString("")
  helpers.recommendations = () => new SafeString("")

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
  const partials = getCompiledPartials(themeFiles)
  const pkgConfig = loadThemePackageConfig(themeFiles)
  const helpers = buildPhantomThemeHelpers(data, themeFiles, partials, pkgConfig)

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
    post: data.post ?? data.page,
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
    title_font: sanitizeGhostFontName(data.site.title_font),
    body_font: sanitizeGhostFontName(data.site.body_font),
    logo: data.site.logo && !isDangerousHref(data.site.logo) ? data.site.logo : null,
    icon: data.site.icon && !isDangerousHref(data.site.icon) ? data.site.icon : null,
    cover_image: data.site.cover_image && !isDangerousHref(data.site.cover_image) ? data.site.cover_image : null,
    members_enabled: data.site.members_enabled ?? true,
    members_invite_only: data.site.members_invite_only ?? false,
    paid_members_enabled: data.site.paid_members_enabled ?? false,
    comments_enabled: data.site.comments_enabled ?? false,
    recommendations_enabled: data.site.recommendations_enabled ?? false,
    signup_url: data.site.signup_url ?? "#/portal/signup"
  }
  const mergedCustom: Record<string, unknown> = { ...pkgConfig.customDefaults }
  if (data.customSettings) {
    for (const [k, v] of Object.entries(data.customSettings)) {
      if (v !== undefined) {
        mergedCustom[k] = v
      }
    }
  }
  const compileData = {
    site: safeSite,
    custom: mergedCustom,
    config: { posts_per_page: data.pagination?.limit ?? pkgConfig.postsPerPage ?? 15 },
    page: { show_title_and_feature_image: data.showTitleAndFeatureImage ?? true },
    member: data.member ?? null,
    labs: { subscribers: false },
    setting: { paid_members_enabled: Boolean(safeSite.paid_members_enabled) }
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

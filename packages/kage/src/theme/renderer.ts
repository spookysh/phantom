import dayjs from "dayjs"
import Handlebars from "handlebars"
import { compilePostNqlPredicate } from "../nql/index.ts"
import {
  escapeHtml,
  type KageAuthorApi,
  type KagePostHydrated,
  type KageTagApi,
  normalizeSiteUrl
} from "../types.ts"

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
  readonly post?: KagePostHydrated
  readonly page?: KagePostHydrated
  readonly posts?: ReadonlyArray<KagePostHydrated>
  readonly tag?: KageTagApi
  readonly author?: KageAuthorApi
  readonly pagination?: ThemePaginationContext
  readonly allPosts?: ReadonlyArray<KagePostHydrated>
  readonly allTags?: ReadonlyArray<KageTagApi>
  readonly allAuthors?: ReadonlyArray<KageAuthorApi>
}

const LAYOUT_RE = /\{\{!<\s*([a-zA-Z0-9_/-]+)\s*\}\}/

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

const registerGhostHelpers = (hbs: typeof Handlebars, data: ThemeRenderData): void => {
  const siteUrl = normalizeSiteUrl(data.site.url)

  hbs.registerHelper("ghost_head", () => new hbs.SafeString(data.ghostHeadHtml))
  hbs.registerHelper("ghost_foot", () => new hbs.SafeString(data.ghostFootHtml))

  hbs.registerHelper("navigation", (options: Handlebars.HelperOptions) => {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    const items = hash.type === "secondary" ? data.site.secondary_navigation : data.site.navigation
    const lis = items
      .map(
        (item) =>
          `<li class="nav-${escapeHtml(item.label.toLowerCase().replace(/[^a-z0-9]+/g, "-"))}"><a href="${escapeHtml(item.url)}">${escapeHtml(item.label)}</a></li>`
      )
      .join("")
    return new hbs.SafeString(`<ul class="nav">${lis}</ul>`)
  })

  hbs.registerHelper("content", function (this: Record<string, unknown>) {
    const html = typeof this?.html === "string" ? this.html : ""
    return new hbs.SafeString(html)
  })

  hbs.registerHelper("excerpt", function (this: Record<string, unknown>, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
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
    if (typeof hash.characters === "number" || (typeof hash.characters === "string" && /^\d+$/.test(hash.characters))) {
      const limit = Number(hash.characters)
      return raw.length > limit ? `${raw.slice(0, limit)}…` : raw
    }
    return raw
  })

  hbs.registerHelper("date", function (this: Record<string, unknown>, ...args: unknown[]) {
    const options = args[args.length - 1] as Handlebars.HelperOptions
    const hash = (options?.hash ?? {}) as Record<string, unknown>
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
  })

  hbs.registerHelper("tags", function (this: Record<string, unknown>, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    let list = Array.isArray(this?.tags) ? (this.tags as KageTagApi[]) : []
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
    return new hbs.SafeString(`${prefix}${rendered}${suffix}`)
  })

  hbs.registerHelper("authors", function (this: Record<string, unknown>, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    let list = Array.isArray(this?.authors) ? (this.authors as KageAuthorApi[]) : []
    if (hash.limit !== undefined) list = list.slice(0, Number(hash.limit))
    if (list.length === 0) return ""
    const sep = typeof hash.separator === "string" ? hash.separator : ", "
    const autolink = hash.autolink !== false && hash.autolink !== "false"
    const prefix = typeof hash.prefix === "string" ? hash.prefix : ""
    const suffix = typeof hash.suffix === "string" ? hash.suffix : ""
    const rendered = list
      .map((a) => (autolink ? `<a href="${escapeHtml(a.url)}">${escapeHtml(a.name)}</a>` : escapeHtml(a.name)))
      .join(sep)
    return new hbs.SafeString(`${prefix}${rendered}${suffix}`)
  })

  hbs.registerHelper("img_url", (...args: unknown[]) => {
    const options = args[args.length - 1] as Handlebars.HelperOptions
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    const raw = args.length > 1 ? args[0] : undefined
    if (typeof raw !== "string" || !raw) return ""
    if (hash.absolute && raw.startsWith("/")) return `${siteUrl}${raw}`
    return raw
  })

  hbs.registerHelper("url", function (this: Record<string, unknown>, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    const raw = typeof this?.url === "string" ? this.url : "/"
    if (hash.absolute === true || hash.absolute === "true") {
      return raw.startsWith("http") ? raw : `${siteUrl}${raw.startsWith("/") ? raw : `/${raw}`}`
    }
    return raw.startsWith(siteUrl) ? raw.slice(siteUrl.length) || "/" : raw
  })

  hbs.registerHelper("body_class", () => {
    const classes: string[] = []
    if (data.contexts.includes("home")) classes.push("home-template")
    if (data.contexts.includes("post")) classes.push("post-template")
    if (data.contexts.includes("page")) classes.push("page-template")
    if (data.contexts.includes("tag") && data.tag) classes.push("tag-template", `tag-${data.tag.slug}`)
    if (data.contexts.includes("author") && data.author) classes.push("author-template", `author-${data.author.slug}`)
    if (data.contexts.includes("paged")) classes.push("paged")
    return classes.join(" ")
  })

  hbs.registerHelper("post_class", function (this: Record<string, unknown>) {
    const classes = ["post"]
    if (this?.featured) classes.push("featured")
    if (this?.type === "page") classes.push("page")
    if (!this?.feature_image) classes.push("no-image")
    if (Array.isArray(this?.tags)) {
      for (const t of this.tags as KageTagApi[]) {
        if (t?.slug) classes.push(`tag-${t.slug}`)
      }
    }
    return classes.join(" ")
  })

  hbs.registerHelper("reading_time", function (this: Record<string, unknown>, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    const mins = typeof this?.reading_time === "number" ? this.reading_time : 1
    if (mins <= 1) {
      return typeof hash.minute === "string" ? hash.minute : "1 min read"
    }
    const tpl = typeof hash.minutes === "string" ? hash.minutes : "% min read"
    return tpl.replace("%", String(mins))
  })

  hbs.registerHelper("encode", (val: unknown) => encodeURIComponent(String(val ?? "")))

  hbs.registerHelper("asset", (path: unknown) => {
    const clean = String(path ?? "").replace(/^\/+/, "")
    return `/assets/${clean}`
  })

  hbs.registerHelper("plural", (numVal: unknown, options: Handlebars.HelperOptions) => {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    const n = Number(numVal ?? 0)
    if (n === 0) return String(hash.empty ?? "0 items").replace("%", "0")
    if (n === 1) return String(hash.singular ?? "1 item").replace("%", "1")
    return String(hash.plural ?? "% items").replace("%", String(n))
  })

  hbs.registerHelper("t", (key: unknown) => String(key ?? ""))

  hbs.registerHelper("concat", (...args: unknown[]) => args.slice(0, -1).map((a) => String(a ?? "")).join(""))

  hbs.registerHelper("match", function (this: unknown, ...args: unknown[]) {
    const options = args[args.length - 1] as Handlebars.HelperOptions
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
  })

  hbs.registerHelper("pagination", () => {
    const p = data.pagination
    if (!p || p.pages <= 1) return ""
    const prevLink = p.prev
      ? `<a class="newer-posts" href="${p.prev === 1 ? "/" : `/page/${p.prev}/`}">&larr; Newer Posts</a>`
      : `<span></span>`
    const nextLink = p.next
      ? `<a class="older-posts" href="/page/${p.next}/">Older Posts &rarr;</a>`
      : `<span></span>`
    return new hbs.SafeString(
      `<nav class="pagination" role="navigation">${prevLink}<span class="page-number">Page ${p.page} of ${p.pages}</span>${nextLink}</nav>`
    )
  })

  hbs.registerHelper("foreach", function (this: unknown, items: unknown, options: Handlebars.HelperOptions) {
    if (!Array.isArray(items) || items.length === 0) {
      return options.inverse ? options.inverse(this) : ""
    }
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    let list = [...items]
    const from = hash.from !== undefined ? Math.max(1, Number(hash.from)) : 1
    const to = hash.to !== undefined ? Number(hash.to) : list.length
    list = list.slice(from - 1, to)
    if (hash.limit !== undefined) list = list.slice(0, Number(hash.limit))
    if (list.length === 0) return options.inverse ? options.inverse(this) : ""

    const columns = hash.columns !== undefined ? Number(hash.columns) : 0
    let out = ""
    for (let i = 0; i < list.length; i++) {
      const frame = hbs.createFrame(options.data)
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
      out += options.fn(list[i], { data: frame })
    }
    return out
  })

  hbs.registerHelper("is", function (this: unknown, contextSpec: unknown, options: Handlebars.HelperOptions) {
    const wanted = String(contextSpec ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    const matched = wanted.some((c) => data.contexts.includes(c))
    return matched ? options.fn(this) : options.inverse(this)
  })

  hbs.registerHelper("has", function (this: Record<string, unknown>, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    let matched = true
    if (typeof hash.tag === "string") {
      const wanted = hash.tag.split(",").map((s) => s.trim().toLowerCase())
      const postTags = Array.isArray(this?.tags)
        ? (this.tags as KageTagApi[]).flatMap((t) => [t.slug.toLowerCase(), t.name.toLowerCase()])
        : []
      matched = matched && wanted.some((w) => postTags.includes(w))
    }
    if (typeof hash.author === "string") {
      const wanted = hash.author.split(",").map((s) => s.trim().toLowerCase())
      const postAuthors = Array.isArray(this?.authors)
        ? (this.authors as KageAuthorApi[]).flatMap((a) => [a.slug.toLowerCase(), a.name.toLowerCase()])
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
      matched = matched && props.some((p) => Boolean(this?.[p]))
    }
    if (typeof hash.all === "string") {
      const props = hash.all.split(",").map((s) => s.trim())
      matched = matched && props.every((p) => Boolean(this?.[p]))
    }
    return matched ? options.fn(this) : options.inverse(this)
  })

  hbs.registerHelper("get", function (this: unknown, resource: unknown, options: Handlebars.HelperOptions) {
    const hash = (options?.hash ?? {}) as Record<string, unknown>
    const kind = String(resource ?? "posts")
    const limit = hash.limit === "all" ? Number.MAX_SAFE_INTEGER : Number(hash.limit ?? 15)
    const filter = typeof hash.filter === "string" ? hash.filter : undefined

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
    return options.inverse ? options.inverse(this) : ""
  })
}

/** Renders a Ghost Handlebars template from a theme's file map with full layout inheritance and helpers. */
export const renderThemeTemplate = (
  themeFiles: Readonly<Record<string, string>>,
  templateName: string,
  data: ThemeRenderData
): string => {
  const hbs = Handlebars.create()
  registerGhostHelpers(hbs, data)

  for (const [filePath, src] of Object.entries(themeFiles)) {
    const norm = filePath.replace(/^\.?\//, "")
    if (norm.startsWith("partials/") && norm.endsWith(".hbs")) {
      const partialName = norm.slice("partials/".length, -".hbs".length)
      hbs.registerPartial(partialName, src)
    }
  }

  const lookup = (name: string): string | undefined =>
    themeFiles[name] ?? themeFiles[`${name}.hbs`] ?? themeFiles[`./${name}`] ?? themeFiles[`./${name}.hbs`]

  const rawTemplate = lookup(templateName) ?? lookup("index.hbs")
  if (!rawTemplate) {
    throw new Error(`Theme template "${templateName}" not found`)
  }

  const layoutMatch = LAYOUT_RE.exec(rawTemplate)
  const layoutName = layoutMatch ? layoutMatch[1] : null
  const bodySource = rawTemplate.replace(LAYOUT_RE, "")

  const rootContext: Record<string, unknown> = {
    meta_title: data.metaTitle,
    meta_description: data.metaDescription ?? data.site.description,
    post: data.post,
    page: data.page,
    posts: data.posts ?? [],
    tag: data.tag,
    author: data.author,
    pagination: data.pagination
  }

  const compileData = {
    site: data.site,
    member: null
  }

  const bodyHtml = hbs.compile(bodySource)(rootContext, { data: compileData })
  if (!layoutName) return bodyHtml

  const layoutSource = lookup(`${layoutName}.hbs`) ?? lookup(layoutName)
  if (!layoutSource) return bodyHtml

  return hbs.compile(layoutSource)({ ...rootContext, body: bodyHtml }, { data: compileData })
}

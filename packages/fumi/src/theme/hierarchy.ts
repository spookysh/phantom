/**
 * WordPress Full-Site Editing (FSE) Block Template Hierarchy Resolver.
 *
 * Resolves candidate template slugs in WordPress core priority order,
 * preferring DB `wp_template` overrides (`wp_posts`) before falling back to
 * the active theme bundle's templates and finally `index`.
 */
import type { FseThemeBundle } from "./types.ts"

export type FseRouteKind =
  | "front-page"
  | "home"
  | "single"
  | "page"
  | "archive-post-type"
  | "category"
  | "tag"
  | "taxonomy"
  | "search"
  | "404"
  | "index"

export interface FseHierarchyInput {
  readonly kind: FseRouteKind
  readonly postType?: string
  readonly slug?: string
  readonly taxonomy?: string
  readonly customPageTemplate?: string | null
}

export const getTemplateHierarchyCandidates = (input: FseHierarchyInput): ReadonlyArray<string> => {
  const candidates: string[] = []
  if (input.customPageTemplate && input.customPageTemplate.trim() !== "") {
    candidates.push(input.customPageTemplate.trim())
  }

  switch (input.kind) {
    case "front-page":
      candidates.push("front-page", "home", "index")
      break
    case "home":
      candidates.push("home", "index")
      break
    case "single": {
      const pt = input.postType || "post"
      if (input.slug) candidates.push(`single-${pt}-${input.slug}`)
      candidates.push(`single-${pt}`, "single", "singular", "index")
      break
    }
    case "page": {
      if (input.slug) candidates.push(`page-${input.slug}`)
      candidates.push("page", "singular", "index")
      break
    }
    case "archive-post-type": {
      if (input.postType) candidates.push(`archive-${input.postType}`)
      candidates.push("archive", "index")
      break
    }
    case "category": {
      if (input.slug) candidates.push(`category-${input.slug}`)
      candidates.push("category", "archive", "index")
      break
    }
    case "tag": {
      if (input.slug) candidates.push(`tag-${input.slug}`)
      candidates.push("tag", "archive", "index")
      break
    }
    case "taxonomy": {
      const tax = input.taxonomy || "category"
      if (input.slug) candidates.push(`taxonomy-${tax}-${input.slug}`)
      candidates.push(`taxonomy-${tax}`, "taxonomy", "archive", "index")
      break
    }
    case "search":
      candidates.push("search", "index")
      break
    case "404":
      candidates.push("404", "index")
      break
    default:
      candidates.push("index")
      break
  }

  return [...new Set(candidates)]
}

export interface ResolvedFseTemplate {
  readonly slug: string
  readonly source: "database" | "theme"
  readonly content: string
}

export const resolveFseTemplate = (
  input: FseHierarchyInput,
  theme: FseThemeBundle,
  dbTemplates: ReadonlyMap<string, string>
): ResolvedFseTemplate => {
  const candidates = getTemplateHierarchyCandidates(input)
  for (const slug of candidates) {
    const dbHtml = dbTemplates.get(slug)
    if (dbHtml !== undefined) {
      return { slug, source: "database", content: dbHtml }
    }
    const themeHtml = theme.templates[slug]
    if (themeHtml !== undefined) {
      return { slug, source: "theme", content: themeHtml }
    }
  }
  return {
    slug: "index",
    source: "theme",
    content: theme.templates["index"] ?? "<!-- wp:post-content /-->"
  }
}

export const resolveFseTemplatePart = (
  slug: string,
  theme: FseThemeBundle,
  dbParts: ReadonlyMap<string, string>
): string | null => {
  const dbPart = dbParts.get(slug)
  if (dbPart !== undefined) return dbPart
  return theme.parts[slug] ?? null
}

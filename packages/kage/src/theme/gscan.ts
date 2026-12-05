import { parse as parseHandlebarsAst } from "@handlebars/parser"

export interface GScanIssue {
  readonly code: string
  readonly level: "error" | "warning"
  readonly message: string
  readonly file?: string
}

export interface GScanReport {
  readonly valid: boolean
  readonly errors: ReadonlyArray<GScanIssue>
  readonly warnings: ReadonlyArray<GScanIssue>
  readonly templates: ReadonlyArray<string>
  readonly packageJson: Record<string, unknown> | null
}

const DEPRECATED_PATTERNS: ReadonlyArray<{
  readonly code: string
  readonly regex: RegExp
  readonly message: string
}> = [
  {
    code: "GS001-DEPR-BLOG",
    regex: /\{\{[^}]*@blog\b/,
    message: "Replace deprecated `{{@blog}}` global with `{{@site}}`."
  },
  {
    code: "GS001-DEPR-PAGE-URL",
    regex: /\{\{\s*page_url\b/,
    message: "Replace deprecated `{{page_url}}` helper with `{{page_url}}` pagination context or `{{url}}`."
  },
  {
    code: "GS001-DEPR-IMAGE",
    regex: /\{\{\s*image\b/,
    message: "Replace deprecated `{{image}}` helper with `{{img_url feature_image}}`."
  },
  {
    code: "GS001-DEPR-AUTHOR",
    regex: /\{\{#?\s*author\s*\}\}/,
    message: "Consider replacing legacy single `{{author}}` with `{{authors}}` or `{{primary_author}}`."
  }
]

/** GScan-compatible Ghost theme validator checking package.json, templates, syntax, and deprecated helpers. */
export const validateTheme = (files: Readonly<Record<string, string>>): GScanReport => {
  const errors: GScanIssue[] = []
  const warnings: GScanIssue[] = []
  const normalizedKeys = Object.keys(files).map((k) => k.replace(/^\.?\//, ""))
  const byPath = new Map<string, string>()
  for (const [k, v] of Object.entries(files)) {
    byPath.set(k.replace(/^\.?\//, ""), v)
  }

  let packageJson: Record<string, unknown> | null = null
  const pkgRaw = byPath.get("package.json")
  if (!pkgRaw) {
    errors.push({
      code: "GS005-TPL-ERR",
      level: "error",
      file: "package.json",
      message: "Theme must include a valid `package.json` file."
    })
  } else {
    try {
      const parsed = JSON.parse(pkgRaw) as Record<string, unknown>
      packageJson = parsed
      if (typeof parsed.name !== "string" || !parsed.name.trim()) {
        errors.push({
          code: "GS005-PKG-NAME",
          level: "error",
          file: "package.json",
          message: "`package.json` must specify a non-empty `name` field."
        })
      }
      if (typeof parsed.version !== "string" || !parsed.version.trim()) {
        warnings.push({
          code: "GS005-PKG-VERSION",
          level: "warning",
          file: "package.json",
          message: "`package.json` should specify a semver `version`."
        })
      }
      const engines = parsed.engines as Record<string, unknown> | undefined
      if (!engines || typeof engines.ghost !== "string") {
        warnings.push({
          code: "GS005-PKG-ENGINES",
          level: "warning",
          file: "package.json",
          message: "`package.json` should specify `engines.ghost`."
        })
      }
    } catch {
      errors.push({
        code: "GS005-PKG-JSON",
        level: "error",
        file: "package.json",
        message: "`package.json` contains invalid JSON."
      })
    }
  }

  if (!byPath.has("index.hbs")) {
    errors.push({
      code: "GS010-PJ-REQ-INDEX",
      level: "error",
      file: "index.hbs",
      message: "Required template `index.hbs` is missing."
    })
  }
  if (!byPath.has("post.hbs")) {
    errors.push({
      code: "GS010-PJ-REQ-POST",
      level: "error",
      file: "post.hbs",
      message: "Required template `post.hbs` is missing."
    })
  }

  const templates = normalizedKeys.filter((k) => k.endsWith(".hbs")).sort()
  let hasGhostHead = false
  let hasGhostFoot = false

  for (const tpl of templates) {
    const content = byPath.get(tpl) ?? ""
    if (/\{\{\s*ghost_head\s*\}\}/.test(content)) hasGhostHead = true
    if (/\{\{\s*ghost_foot\s*\}\}/.test(content)) hasGhostFoot = true

    // Strip layout directive `{{!< layout}}` before AST parsing (Ghost extension not standard HBS).
    const hbsSource = content.replace(/\{\{!<\s*[^}]+\}\}/g, "")
    try {
      parseHandlebarsAst(hbsSource)
    } catch (err) {
      errors.push({
        code: "GS005-TPL-SYNTAX",
        level: "error",
        file: tpl,
        message: `Handlebars syntax error in ${tpl}: ${err instanceof Error ? err.message : String(err)}`
      })
    }

    for (const rule of DEPRECATED_PATTERNS) {
      if (rule.regex.test(content)) {
        warnings.push({
          code: rule.code,
          level: "warning",
          file: tpl,
          message: `${rule.message} (in ${tpl})`
        })
      }
    }
  }

  if (!hasGhostHead) {
    warnings.push({
      code: "GS020-DEF-HEAD",
      level: "warning",
      message: "Missing `{{ghost_head}}` helper in theme templates."
    })
  }
  if (!hasGhostFoot) {
    warnings.push({
      code: "GS020-DEF-FOOT",
      level: "warning",
      message: "Missing `{{ghost_foot}}` helper in theme templates."
    })
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    templates,
    packageJson
  }
}

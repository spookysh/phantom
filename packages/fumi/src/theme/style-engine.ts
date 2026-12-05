/**
 * WordPress `theme.json` v2/v3 CSS Compiler.
 *
 * Emits `--wp--preset--*`, `--wp--custom--*`, `--wp--style--*` CSS custom properties,
 * preset utility classes, global styles, element styles, block styles, and core layout rules.
 */
import { isRecord } from "../ports.ts"
import type { ThemeJson } from "./types.ts"

const sanitizeSlug = (raw: string): string =>
  raw
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replaceAll("_", "-")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")

export const resolveThemeCssVar = (value: string): string => {
  const trimmed = value.trim()
  if (trimmed.startsWith("var:")) {
    const parts = trimmed.slice(4).split("|").map(sanitizeSlug)
    return `var(--wp--${parts.join("--")})`
  }
  return trimmed.replace(/var:([a-zA-Z0-9_|.-]+)/g, (_m, path: string) => {
    const parts = path.split("|").map(sanitizeSlug)
    return `var(--wp--${parts.join("--")})`
  })
}

export const deepMergeThemeJson = (
  base: Readonly<Record<string, unknown>>,
  override: Readonly<Record<string, unknown>>
): Record<string, unknown> => {
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue
    const prev = out[k]
    if (isRecord(prev) && isRecord(v)) {
      out[k] = deepMergeThemeJson(prev, v)
    } else {
      out[k] = v
    }
  }
  return out
}

const flattenCustomVars = (
  obj: Readonly<Record<string, unknown>>,
  prefix: ReadonlyArray<string>,
  out: string[]
): void => {
  for (const [k, v] of Object.entries(obj)) {
    const seg = [...prefix, sanitizeSlug(k)]
    if (isRecord(v)) {
      flattenCustomVars(v, seg, out)
    } else if (typeof v === "string" || typeof v === "number") {
      out.push(`--wp--custom--${seg.join("--")}:${String(v)};`)
    }
  }
}

const compileStyleBlockDeclarations = (styleObj: Readonly<Record<string, unknown>>): string[] => {
  const decls: string[] = []
  const color = isRecord(styleObj["color"]) ? styleObj["color"] : null
  if (color) {
    if (typeof color["background"] === "string") {
      decls.push(`background-color:${resolveThemeCssVar(color["background"])};`)
    }
    if (typeof color["text"] === "string") {
      decls.push(`color:${resolveThemeCssVar(color["text"])};`)
    }
    if (typeof color["gradient"] === "string") {
      decls.push(`background:${resolveThemeCssVar(color["gradient"])};`)
    }
  }

  const typo = isRecord(styleObj["typography"]) ? styleObj["typography"] : null
  if (typo) {
    if (typeof typo["fontFamily"] === "string")
      decls.push(`font-family:${resolveThemeCssVar(typo["fontFamily"])};`)
    if (typeof typo["fontSize"] === "string")
      decls.push(`font-size:${resolveThemeCssVar(typo["fontSize"])};`)
    if (typeof typo["fontWeight"] === "string" || typeof typo["fontWeight"] === "number")
      decls.push(`font-weight:${String(typo["fontWeight"])};`)
    if (typeof typo["fontStyle"] === "string") decls.push(`font-style:${typo["fontStyle"]};`)
    if (typeof typo["lineHeight"] === "string" || typeof typo["lineHeight"] === "number")
      decls.push(`line-height:${String(typo["lineHeight"])};`)
    if (typeof typo["letterSpacing"] === "string")
      decls.push(`letter-spacing:${resolveThemeCssVar(typo["letterSpacing"])};`)
    if (typeof typo["textTransform"] === "string")
      decls.push(`text-transform:${typo["textTransform"]};`)
    if (typeof typo["textDecoration"] === "string")
      decls.push(`text-decoration:${typo["textDecoration"]};`)
  }

  const spacing = isRecord(styleObj["spacing"]) ? styleObj["spacing"] : null
  if (spacing) {
    const padding = isRecord(spacing["padding"]) ? spacing["padding"] : null
    if (padding) {
      for (const side of ["top", "right", "bottom", "left"] as const) {
        if (typeof padding[side] === "string") {
          decls.push(`padding-${side}:${resolveThemeCssVar(padding[side])};`)
        }
      }
    }
    const margin = isRecord(spacing["margin"]) ? spacing["margin"] : null
    if (margin) {
      for (const side of ["top", "right", "bottom", "left"] as const) {
        if (typeof margin[side] === "string") {
          decls.push(`margin-${side}:${resolveThemeCssVar(margin[side])};`)
        }
      }
    }
    if (typeof spacing["blockGap"] === "string") {
      decls.push(`gap:${resolveThemeCssVar(spacing["blockGap"])};`)
    }
  }

  const border = isRecord(styleObj["border"]) ? styleObj["border"] : null
  if (border) {
    if (typeof border["radius"] === "string")
      decls.push(`border-radius:${resolveThemeCssVar(border["radius"])};`)
    if (typeof border["width"] === "string") decls.push(`border-width:${border["width"]};`)
    if (typeof border["style"] === "string") decls.push(`border-style:${border["style"]};`)
    if (typeof border["color"] === "string")
      decls.push(`border-color:${resolveThemeCssVar(border["color"])};`)
  }

  return decls
}

const ELEMENT_SELECTORS: Readonly<Record<string, string>> = {
  link: "a:where(:not(.wp-element-button))",
  button: ".wp-element-button, .wp-block-button__link",
  heading: "h1, h2, h3, h4, h5, h6",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  caption: ".wp-element-caption, figcaption"
}

const blockNameToSelector = (blockName: string): string => {
  const short = blockName.startsWith("core/") ? blockName.slice(5) : blockName.replace("/", "-")
  return `.wp-block-${sanitizeSlug(short)}`
}

export const compileThemeJsonCss = (
  themeJson: ThemeJson,
  userOverrides?: Readonly<Record<string, unknown>> | null
): string => {
  const merged = userOverrides
    ? (deepMergeThemeJson(themeJson as unknown as Record<string, unknown>, userOverrides) as unknown as ThemeJson)
    : themeJson

  const settings = isRecord(merged.settings) ? merged.settings : {}
  const styles = isRecord(merged.styles) ? merged.styles : {}

  const rootVars: string[] = []
  const utilityRules: string[] = []

  // Color presets
  const colorSettings = isRecord(settings["color"]) ? settings["color"] : {}
  if (Array.isArray(colorSettings["palette"])) {
    for (const item of colorSettings["palette"]) {
      if (!isRecord(item)) continue
      const slug = typeof item["slug"] === "string" ? sanitizeSlug(item["slug"]) : ""
      const color = typeof item["color"] === "string" ? item["color"] : ""
      if (!slug || !color) continue
      rootVars.push(`--wp--preset--color--${slug}:${color};`)
      utilityRules.push(
        `.has-${slug}-color{color:var(--wp--preset--color--${slug}) !important;}`,
        `.has-${slug}-background-color{background-color:var(--wp--preset--color--${slug}) !important;}`,
        `.has-${slug}-border-color{border-color:var(--wp--preset--color--${slug}) !important;}`
      )
    }
  }
  if (Array.isArray(colorSettings["gradients"])) {
    for (const item of colorSettings["gradients"]) {
      if (!isRecord(item)) continue
      const slug = typeof item["slug"] === "string" ? sanitizeSlug(item["slug"]) : ""
      const gradient = typeof item["gradient"] === "string" ? item["gradient"] : ""
      if (!slug || !gradient) continue
      rootVars.push(`--wp--preset--gradient--${slug}:${gradient};`)
      utilityRules.push(`.has-${slug}-gradient-background{background:var(--wp--preset--gradient--${slug}) !important;}`)
    }
  }

  // Typography presets
  const typoSettings = isRecord(settings["typography"]) ? settings["typography"] : {}
  if (Array.isArray(typoSettings["fontSizes"])) {
    for (const item of typoSettings["fontSizes"]) {
      if (!isRecord(item)) continue
      const slug = typeof item["slug"] === "string" ? sanitizeSlug(item["slug"]) : ""
      const size = typeof item["size"] === "string" ? item["size"] : ""
      if (!slug || !size) continue
      rootVars.push(`--wp--preset--font-size--${slug}:${size};`)
      utilityRules.push(`.has-${slug}-font-size{font-size:var(--wp--preset--font-size--${slug}) !important;}`)
    }
  }
  if (Array.isArray(typoSettings["fontFamilies"])) {
    for (const item of typoSettings["fontFamilies"]) {
      if (!isRecord(item)) continue
      const slug = typeof item["slug"] === "string" ? sanitizeSlug(item["slug"]) : ""
      const family = typeof item["fontFamily"] === "string" ? item["fontFamily"] : ""
      if (!slug || !family) continue
      rootVars.push(`--wp--preset--font-family--${slug}:${family};`)
      utilityRules.push(`.has-${slug}-font-family{font-family:var(--wp--preset--font-family--${slug}) !important;}`)
    }
  }

  // Spacing presets
  const spacingSettings = isRecord(settings["spacing"]) ? settings["spacing"] : {}
  if (Array.isArray(spacingSettings["spacingSizes"])) {
    for (const item of spacingSettings["spacingSizes"]) {
      if (!isRecord(item)) continue
      const slug = typeof item["slug"] === "string" ? sanitizeSlug(item["slug"]) : ""
      const size = typeof item["size"] === "string" ? item["size"] : ""
      if (!slug || !size) continue
      rootVars.push(`--wp--preset--spacing--${slug}:${size};`)
    }
  }

  // Layout variables (--wp--style--*)
  const layout = isRecord(settings["layout"]) ? settings["layout"] : {}
  const contentSize = typeof layout["contentSize"] === "string" ? layout["contentSize"] : "760px"
  const wideSize = typeof layout["wideSize"] === "string" ? layout["wideSize"] : "1200px"
  rootVars.push(`--wp--style--global--content-size:${contentSize};`)
  rootVars.push(`--wp--style--global--wide-size:${wideSize};`)

  const rootSpacing = isRecord(styles["spacing"]) ? styles["spacing"] : {}
  const blockGap =
    typeof rootSpacing["blockGap"] === "string"
      ? resolveThemeCssVar(rootSpacing["blockGap"])
      : "1.5rem"
  rootVars.push(`--wp--style--block-gap:${blockGap};`)

  // Custom vars (--wp--custom--*)
  if (isRecord(settings["custom"])) {
    flattenCustomVars(settings["custom"], [], rootVars)
  }

  const rules: string[] = []
  rules.push(`:root{${rootVars.join("")}}`)

  // Global body styles
  const bodyDecls = compileStyleBlockDeclarations(styles)
  rules.push(
    `*,*::before,*::after{box-sizing:border-box;}`,
    `body{margin:0;${bodyDecls.join("")}}`
  )

  // Core FSE layout utilities
  rules.push(
    `.is-layout-constrained > *{max-width:var(--wp--style--global--content-size);margin-left:auto;margin-right:auto;}`,
    `.is-layout-constrained > .alignwide{max-width:var(--wp--style--global--wide-size);}`,
    `.is-layout-constrained > .alignfull{max-width:none;}`,
    `.is-layout-flex{display:flex;flex-wrap:wrap;align-items:center;gap:var(--wp--style--block-gap);}`,
    `.is-layout-flex.is-vertical{flex-direction:column;align-items:stretch;}`,
    `.is-content-justification-space-between{justify-content:space-between;}`,
    `.is-content-justification-center{justify-content:center;}`,
    `.is-content-justification-right{justify-content:flex-end;}`,
    `.wp-block-columns{display:flex;gap:var(--wp--style--block-gap);flex-wrap:wrap;}`,
    `.wp-block-column{flex:1 1 0;min-width:220px;}`,
    `.wp-block-navigation__container{list-style:none;display:flex;gap:1.25rem;margin:0;padding:0;}`,
    `.wp-block-post-template{list-style:none;margin:0;padding:0;display:grid;gap:2rem;}`,
    `.wp-block-buttons{display:flex;flex-wrap:wrap;gap:0.75rem;}`,
    `.wp-block-button__link,.wp-element-button{display:inline-block;padding:0.65rem 1.25rem;text-decoration:none;cursor:pointer;border:none;}`,
    `.wp-block-cover{position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:3rem 1.5rem;}`,
    `.wp-block-cover__background{position:absolute;inset:0;z-index:1;}`,
    `.wp-block-cover__image-background{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;}`,
    `.wp-block-cover__inner-container{position:relative;z-index:2;width:100%;}`,
    `.wp-block-image img,.wp-block-post-featured-image img{max-width:100%;height:auto;display:block;}`
  )

  // Element styles
  if (isRecord(styles["elements"])) {
    for (const [elKey, elVal] of Object.entries(styles["elements"])) {
      if (!isRecord(elVal)) continue
      const selector = ELEMENT_SELECTORS[elKey]
      if (!selector) continue
      const decls = compileStyleBlockDeclarations(elVal)
      if (decls.length > 0) {
        rules.push(`${selector}{${decls.join("")}}`)
      }
      if (isRecord(elVal[":hover"])) {
        const hoverDecls = compileStyleBlockDeclarations(elVal[":hover"])
        if (hoverDecls.length > 0) {
          rules.push(`${selector}:hover{${hoverDecls.join("")}}`)
        }
      }
    }
  }

  // Block styles
  if (isRecord(styles["blocks"])) {
    for (const [blockName, blockStyle] of Object.entries(styles["blocks"])) {
      if (!isRecord(blockStyle)) continue
      const selector = blockNameToSelector(blockName)
      const decls = compileStyleBlockDeclarations(blockStyle)
      if (decls.length > 0) {
        rules.push(`${selector}{${decls.join("")}}`)
      }
    }
  }

  // Preset utility classes
  rules.push(...utilityRules)

  return rules.join("\n")
}

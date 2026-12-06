import type { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import {
  PluginUiNodeSchema,
  PluginUiScreenSchema,
  type PluginUiBadgeVariant,
  type PluginUiFormField,
  type PluginUiNode,
  type PluginUiScreen
} from "../extensions/schema.ts"

export interface RocketGhostIconOptions {
  readonly class?: string
  readonly size?: number
  readonly inverted?: boolean
  readonly src?: string
  readonly label?: string
}

export const SPOOKY_BRAND_PALETTE = {
  spectralViolet: "#8B5CF6",
  spectralNight: "#0C0C10",
  moonlitPaper: "#FDFBF7"
} as const

/**
 * Renders the Spooky Rocket Ghost brand mark using `@effect/ui/html`.
 *
 * When `options.src` is provided, renders an `<img>` tag; otherwise renders
 * a crisp inline SVG vector mark that requires zero external static assets.
 */
export function RocketGhostMark<M>(
  h: Html.H<M>,
  options: RocketGhostIconOptions = {}
) {
  const size = options.size ?? 32
  const className = options.class ?? "shrink-0"

  if (options.src !== undefined) {
    return h.img
      .attrs({
        src: options.src,
        alt: options.label ?? "",
        width: String(size),
        height: String(size),
        ...(options.label === undefined ? { "aria-hidden": "true" as const } : {}),
        decoding: "async",
        draggable: "false"
      })
      .class(`pointer-events-none object-contain select-none ${className}`)
  }

  const fill = options.inverted ? SPOOKY_BRAND_PALETTE.moonlitPaper : SPOOKY_BRAND_PALETTE.spectralNight
  const accent = SPOOKY_BRAND_PALETTE.spectralViolet

  return h.svg
    .attrs({
      viewBox: "0 0 32 32",
      width: String(size),
      height: String(size),
      fill: "none",
      ...(options.label !== undefined
        ? { role: "img" as const, "aria-label": options.label }
        : { "aria-hidden": "true" as const })
    })
    .class(className)
    .children(
      h.path.attrs({
        d: "M16 3C10.48 3 6 7.48 6 13v11.5c0 .9 1.02 1.42 1.74.88l2.52-1.88a1.5 1.5 0 0 1 1.82.02l2.14 1.66a1.5 1.5 0 0 0 1.84 0l2.14-1.66a1.5 1.5 0 0 1 1.82-.02l2.52 1.88c.72.54 1.74.02 1.74-.88V13c0-5.52-4.48-10-10-10Z",
        fill
      }),
      h.circle.attrs({ cx: "12.5", cy: "13.5", r: "1.75", fill: accent }),
      h.circle.attrs({ cx: "19.5", cy: "13.5", r: "1.75", fill: accent }),
      h.path.attrs({
        d: "M13 27.5 16 30l3-2.5",
        stroke: accent,
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round"
      })
    )
}

// ---- PluginUiScreen Validation & Declarative AST Helpers ----

const decodeScreenUnknown = Schema.decodeUnknownEffect(PluginUiScreenSchema)
const decodeNodeUnknown = Schema.decodeUnknownEffect(PluginUiNodeSchema)

/**
 * Validates and decodes an unknown JSON payload into a strict `PluginUiScreen`.
 * Guarantees zero raw HTML / script injection in Tier-1 WASM plugin admin screens.
 */
export const decodePluginUiScreen = (input: unknown) => decodeScreenUnknown(input)

/**
 * Validates and decodes a single `PluginUiNode` subtree.
 */
export const decodePluginUiNode = (input: unknown) => decodeNodeUnknown(input)

/**
 * Synchronous boolean guard checking whether `input` conforms to `PluginUiScreenSchema`.
 */
export function isValidPluginUiScreen(input: unknown): input is PluginUiScreen {
  return Effect.runSync(
    decodeScreenUnknown(input).pipe(
      Effect.map(() => true),
      Effect.catch(() => Effect.succeed(false))
    )
  )
}

/**
 * Counts total AST nodes in a `PluginUiNode` tree (useful for DoS / complexity budgeting).
 */
export function countPluginUiNodes(node: PluginUiNode): number {
  if (node.kind === "card" || node.kind === "stack") {
    let total = 1
    for (const child of node.children) {
      total += countPluginUiNodes(child)
    }
    return total
  }
  return 1
}

/**
 * Extracts all declared form `actionId`s from a `PluginUiScreen` AST.
 */
export function extractPluginFormActions(screen: PluginUiScreen): ReadonlyArray<string> {
  const actions: Array<string> = []
  const visit = (node: PluginUiNode): void => {
    if (node.kind === "form") {
      actions.push(node.actionId)
    } else if (node.kind === "card" || node.kind === "stack") {
      for (const child of node.children) visit(child)
    }
  }
  visit(screen.root)
  return actions
}

/**
 * Ergonomic typed builders for constructing declarative `PluginUiScreen` ASTs.
 */
export const PluginUiBuilders = {
  heading: (text: string, level?: 1 | 2 | 3): PluginUiNode => ({
    kind: "heading",
    text,
    ...(level !== undefined ? { level } : {})
  }),
  text: (text: string, muted?: boolean): PluginUiNode => ({
    kind: "text",
    text,
    ...(muted !== undefined ? { muted } : {})
  }),
  badge: (label: string, variant?: PluginUiBadgeVariant): PluginUiNode => ({
    kind: "badge",
    label,
    ...(variant !== undefined ? { variant } : {})
  }),
  callout: (title: string, message: string, variant?: PluginUiBadgeVariant): PluginUiNode => ({
    kind: "callout",
    title,
    message,
    ...(variant !== undefined ? { variant } : {})
  }),
  statRow: (stats: ReadonlyArray<{ readonly label: string; readonly value: string }>): PluginUiNode => ({
    kind: "stat_row",
    stats
  }),
  keyValue: (entries: ReadonlyArray<{ readonly key: string; readonly value: string }>): PluginUiNode => ({
    kind: "key_value",
    entries
  }),
  table: (columns: ReadonlyArray<string>, rows: ReadonlyArray<ReadonlyArray<string>>): PluginUiNode => ({
    kind: "table",
    columns,
    rows
  }),
  code: (code: string, language?: string): PluginUiNode => ({
    kind: "code",
    code,
    ...(language !== undefined ? { language } : {})
  }),
  form: (actionId: string, submitLabel: string, fields: ReadonlyArray<PluginUiFormField>): PluginUiNode => ({
    kind: "form",
    actionId,
    submitLabel,
    fields
  }),
  card: (children: ReadonlyArray<PluginUiNode>, title?: string): PluginUiNode => ({
    kind: "card",
    ...(title !== undefined ? { title } : {}),
    children
  }),
  stack: (children: ReadonlyArray<PluginUiNode>, direction?: "vertical" | "horizontal"): PluginUiNode => ({
    kind: "stack",
    ...(direction !== undefined ? { direction } : {}),
    children
  }),
  screen: (
    pluginSlug: string,
    title: string,
    root: PluginUiNode,
    subtitle?: string
  ): PluginUiScreen => ({
    pluginSlug,
    title,
    ...(subtitle !== undefined ? { subtitle } : {}),
    root
  })
} as const

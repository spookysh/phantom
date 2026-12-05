import type { Html } from "@effect/ui/html"
import type { IconNode } from "lucide"
import logoInkUrl from "../assets/logo-ink.png"
import logoVioletUrl from "../assets/logo-violet.png"
import logoWhiteUrl from "../assets/logo.png"
import { cn } from "#lib/cn"

export interface IconOptions {
  readonly class?: string | undefined
  readonly strokeWidth?: number | undefined
  readonly ariaLabel?: string | undefined
}

function toStringAttrs(
  attrs: Record<string, string | number | undefined>
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined) {
      out[k] = String(v)
    }
  }
  return out
}

function renderSvgChild<M>(
  h: Html.H<M>,
  tag: string,
  rawAttrs: Record<string, string | number | undefined>
) {
  const attrs = toStringAttrs(rawAttrs)
  switch (tag) {
    case "path":
      return h.path.attrs(attrs as Parameters<typeof h.path.attrs>[0])
    case "circle":
      return h.circle.attrs(attrs as Parameters<typeof h.circle.attrs>[0])
    case "ellipse":
      return h.ellipse.attrs(attrs as Parameters<typeof h.ellipse.attrs>[0])
    case "line":
      return h.line.attrs(attrs as Parameters<typeof h.line.attrs>[0])
    case "polyline":
      return h.polyline.attrs(attrs as Parameters<typeof h.polyline.attrs>[0])
    case "polygon":
      return h.polygon.attrs(attrs as Parameters<typeof h.polygon.attrs>[0])
    case "rect":
      return h.rect.attrs(attrs as Parameters<typeof h.rect.attrs>[0])
    default:
      return null
  }
}

export function Icon<M>(
  h: Html.H<M>,
  node: IconNode,
  options?: IconOptions | undefined
) {
  const strokeWidth = String(options?.strokeWidth ?? 1.85)
  const baseAttrs =
    options?.ariaLabel !== undefined
      ? {
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": strokeWidth,
          "stroke-linecap": "round" as const,
          "stroke-linejoin": "round" as const,
          role: "img" as const,
          "aria-label": options.ariaLabel
        }
      : {
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": strokeWidth,
          "stroke-linecap": "round" as const,
          "stroke-linejoin": "round" as const,
          "aria-hidden": "true" as const
        }

  return h.svg
    .class(cn("shrink-0", options?.class ?? "h-4 w-4"))
    .attrs(baseAttrs)
    .children(node.map(([tag, attrs]) => renderSvgChild(h, tag, attrs)))
}

export type RocketGhostTone = "ink" | "violet" | "white"

const ROCKET_GHOST_SRC: Record<RocketGhostTone, string> = {
  ink: logoInkUrl,
  violet: logoVioletUrl,
  white: logoWhiteUrl
}

/**
 * Spooky Rocket Ghost brand mark:
 * - `ink` (`logo-ink.png`) on light `#f0f0f1` / `#ffffff` surfaces
 * - `white` (`logo.png`) on dark `#1d2327` / `#1e1e1e` surfaces
 * - `violet` (`logo-violet.png`) for brand accents
 */
export function RocketGhostMark<M>(
  h: Html.H<M>,
  options: {
    readonly class?: string | undefined
    readonly tone?: RocketGhostTone | undefined
    readonly inverted?: boolean | undefined
    readonly label?: string | undefined
  } = {}
) {
  const tone: RocketGhostTone = options.tone ?? (options.inverted ? "white" : "ink")
  const imgAttrs =
    options.label !== undefined
      ? {
          src: ROCKET_GHOST_SRC[tone],
          alt: options.label,
          decoding: "async" as const,
          draggable: "false" as const
        }
      : {
          src: ROCKET_GHOST_SRC[tone],
          alt: "",
          "aria-hidden": "true" as const,
          decoding: "async" as const,
          draggable: "false" as const
        }

  return h.img
    .attrs(imgAttrs)
    .class(cn("pointer-events-none shrink-0 object-contain select-none", options.class ?? "h-6 w-6"))
}

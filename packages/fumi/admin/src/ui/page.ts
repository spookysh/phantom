import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { IconNode } from "lucide"
import { X } from "lucide"
import { cn } from "#lib/cn"
import { WpButton, wpButtonVariants } from "#ui/button"
import { Icon } from "#ui/icons"

// ---------------------------------------------------------------------------
// WpPageHeader
// ---------------------------------------------------------------------------

export interface WpPageHeaderAction<Msg> {
  readonly label: string
  readonly href?: string | undefined
  readonly id?: string | undefined
  readonly icon?: IconNode | undefined
  readonly onClick?: NoInfer<Msg> | undefined
}

export interface WpPageHeaderOptions<Msg> {
  readonly title: string
  readonly count?: number | string | undefined
  readonly action?: WpPageHeaderAction<Msg> | undefined
  readonly trailing?: View.Input<Msg, never> | undefined
  readonly class?: string | undefined
}

/**
 * Upstream WordPress admin page header: `h1.wp-heading-inline` (`23px` weight-400)
 * + optional count pill + optional `.page-title-action` button/link + `<hr class="wp-header-end">` clearance.
 */
export function WpPageHeader<Msg>(
  h: Html.H<Msg>,
  options: WpPageHeaderOptions<Msg>
) {
  const action = options.action
  const actionEl =
    action === undefined
      ? null
      : action.href !== undefined
        ? (() => {
            let link = h.a
              .attr("href", action.href)
              .class(wpButtonVariants({ variant: "title-action" }))
            if (action.id !== undefined) link = link.attr("id", action.id)
            if (action.onClick !== undefined) {
              link = link.on("click", action.onClick, { preventDefault: "always" })
            }
            return link.children(
              action.icon !== undefined && Icon(h, action.icon, { class: "h-3.5 w-3.5" }),
              h.span(action.label)
            )
          })()
        : WpButton(h, {
            variant: "title-action",
            id: action.id,
            onPress: action.onClick
          }).children(
            action.icon !== undefined && Icon(h, action.icon, { class: "h-3.5 w-3.5" }),
            h.span(action.label)
          )

  return h.div.class(cn("mb-[12px]", options.class)).children(
    h.div.class("flex flex-wrap items-center justify-between gap-[12px]").children(
      h.div.class("flex flex-wrap items-center gap-[8px]").children(
        h.h1
          .class(
            "m-0 pt-[9px] pr-[4px] pb-[4px] pl-0 text-[23px] font-normal leading-[1.3] text-[#1d2327]"
          )
          .children(options.title),
        options.count !== undefined &&
          h.span
            .class(
              "inline-flex items-center rounded-full bg-[#646970] px-[8px] py-[2px] text-[12px] font-semibold text-white"
            )
            .children(String(options.count)),
        actionEl
      ),
      options.trailing
    ),
    h.hr.class("wp-header-end m-0 border-0 clear-both")
  )
}

// ---------------------------------------------------------------------------
// WpNotice
// ---------------------------------------------------------------------------

const noticeTones = {
  info: "border-l-[#72aee6] text-[#1d2327]",
  success: "border-l-[#00a32a] text-[#1d2327]",
  warning: "border-l-[#dba617] text-[#1d2327]",
  error: "border-l-[#d63638] text-[#8a2424]"
} as const

export type WpNoticeTone = keyof typeof noticeTones

export function wpNoticeVariants(
  options: { readonly tone?: WpNoticeTone | undefined; readonly class?: string | undefined } = {}
): string {
  return cn(
    "my-[12px] flex items-start justify-between gap-[10px] border border-[#c3c4c7] border-l-[4px] bg-white " +
      "px-[12px] py-[10px] text-[13px] leading-[1.5] shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
    noticeTones[options.tone ?? "info"],
    options.class
  )
}

export interface WpNoticeOptions<Msg> {
  readonly tone?: WpNoticeTone | undefined
  readonly onDismiss?: NoInfer<Msg> | undefined
  readonly dismissLabel?: string | undefined
  readonly class?: string | undefined
  readonly children: View.Input<Msg, never>
}

/**
 * Upstream `.notice` banner with 4px semantic left accent and optional dismiss button.
 */
export function WpNotice<Msg>(
  h: Html.H<Msg>,
  options: WpNoticeOptions<Msg>
) {
  const tone = options.tone ?? "info"
  const role = tone === "error" || tone === "warning" ? "alert" : "status"
  return h.div
    .attr("role", role)
    .class(wpNoticeVariants({ tone, class: options.class }))
    .children(
      h.div.class("min-w-0 flex-1").children(options.children),
      options.onDismiss !== undefined &&
        WpButton(h, {
          variant: "icon",
          ariaLabel: options.dismissLabel ?? "Dismiss notice",
          onPress: options.onDismiss,
          class: "-mt-[2px] -mr-[4px] p-[4px] text-[#787c82] hover:text-[#1d2327]"
        }).children(Icon(h, X, { class: "h-3.5 w-3.5" }))
    )
}

// ---------------------------------------------------------------------------
// WpBadge
// ---------------------------------------------------------------------------

const badgeTones = {
  default: "border-[#dcdcde] bg-[#f6f7f7] text-[#50575e]",
  info: "border-[#c5d9ed] bg-[#f0f6fc] text-[#135e96]",
  success: "border-[#b8e6bf] bg-[#edfaef] text-[#005c12]",
  warning: "border-[#f0db9b] bg-[#fcf9e8] text-[#705300]",
  error: "border-[#f0b8bc] bg-[#fcf0f1] text-[#8a2424]",
  shard: "border-[#c5d9ed] bg-[#f0f6fc] font-[var(--font-editor-mono)] text-[#135e96]"
} as const

export type WpBadgeTone = keyof typeof badgeTones

export function wpBadgeVariants(
  options: {
    readonly tone?: WpBadgeTone | undefined
    readonly pill?: boolean | undefined
    readonly mono?: boolean | undefined
    readonly class?: string | undefined
  } = {}
): string {
  return cn(
    "inline-flex items-center gap-[4px] border px-[6px] py-[2px] text-[11px] font-semibold leading-[1.3]",
    options.pill === true ? "rounded-full px-[8px]" : "rounded-[2px]",
    options.mono === true && "font-[var(--font-editor-mono)]",
    badgeTones[options.tone ?? "default"],
    options.class
  )
}

export function WpBadge<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly tone?: WpBadgeTone | undefined
    readonly pill?: boolean | undefined
    readonly mono?: boolean | undefined
    readonly class?: string | undefined
  } = {}
) {
  return h.span.class(wpBadgeVariants(options))
}

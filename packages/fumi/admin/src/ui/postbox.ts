import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { IconNode } from "lucide"
import { cn } from "#lib/cn"
import { Icon, RocketGhostMark } from "#ui/icons"

// ---------------------------------------------------------------------------
// WpPostbox
// ---------------------------------------------------------------------------

export interface WpPostboxOptions<Msg> {
  readonly id?: string | undefined
  readonly title: string
  readonly icon?: IconNode | undefined
  readonly iconClass?: string | undefined
  readonly headerAction?: View.Input<Msg, never> | undefined
  /** Set to `false` when rendering divided inner sections manually. Default: `true`. */
  readonly padded?: boolean | undefined
  readonly body: View.Input<Msg, never>
  readonly footer?: View.Input<Msg, never> | undefined
  readonly class?: string | undefined
  readonly bodyClass?: string | undefined
}

/**
 * Classic WordPress `.postbox` container with `36px` `.postbox-header`,
 * optional header action slot, `12px` `.inside` body, and optional footer divider.
 */
export function WpPostbox<Msg>(
  h: Html.H<Msg>,
  options: WpPostboxOptions<Msg>
) {
  let section = h.section.class(
    cn(
      "mb-[20px] border border-[#c3c4c7] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
      options.class
    )
  )
  if (options.id !== undefined) section = section.attr("id", options.id)

  return section.children(
    h.div
      .class("flex h-[36px] items-center justify-between gap-[8px] border-b border-[#c3c4c7] px-[12px]")
      .children(
        h.div.class("flex min-w-0 items-center gap-[8px]").children(
          options.icon !== undefined &&
            Icon(h, options.icon, { class: cn("h-4 w-4 text-[#2271b1]", options.iconClass) }),
          h.h2
            .class("m-0 truncate text-[14px] font-semibold leading-[1.4] text-[#1d2327]")
            .children(options.title)
        ),
        options.headerAction
      ),
    options.padded === false
      ? h.div.class(cn(options.bodyClass)).children(options.body)
      : h.div.class(cn("px-[12px] pt-[11px] pb-[12px]", options.bodyClass)).children(options.body),
    options.footer !== undefined &&
      h.div.class("border-t border-[#f0f0f1] px-[12px] py-[10px]").children(options.footer)
  )
}

// ---------------------------------------------------------------------------
// WpWelcomePanel
// ---------------------------------------------------------------------------

export interface WpWelcomePanelColumn<Msg> {
  readonly key: string
  readonly icon: IconNode
  readonly title: string
  readonly description: string
  readonly action: View.Input<Msg, never>
}

export interface WpWelcomePanelOptions<Msg> {
  readonly title: string
  readonly subtitle: string
  readonly onDismiss?: NoInfer<Msg> | undefined
  readonly dismissLabel?: string | undefined
  readonly columns: ReadonlyArray<WpWelcomePanelColumn<Msg>>
  readonly class?: string | undefined
}

/**
 * Upstream `.welcome-panel` hero banner (`#1d2327` header with Rocket Ghost white mark
 * + 3-column action grid on white surface).
 */
export function WpWelcomePanel<Msg>(
  h: Html.H<Msg>,
  options: WpWelcomePanelOptions<Msg>
) {
  return h.section
    .class(
      cn(
        "my-[16px] overflow-hidden border border-[#c3c4c7] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
        options.class
      )
    )
    .children(
      h.div
        .class("relative flex items-center justify-between gap-[20px] bg-[#1d2327] px-[32px] py-[28px] text-white")
        .children(
          h.div.class("flex items-center gap-[18px]").children(
            RocketGhostMark(h, { class: "h-[48px] w-[48px]", inverted: true }),
            h.div.children(
              h.h2
                .class("m-0 text-[28px] font-normal leading-[1.2] tracking-[-0.01em] text-white")
                .children(options.title),
              h.p
                .class("mt-[6px] mb-0 text-[14px] leading-[1.5] text-[#f0f0f1]/85")
                .children(options.subtitle)
            )
          ),
          options.onDismiss !== undefined &&
            h.button
              .attrs({ type: "button" })
              .on("click", options.onDismiss)
              .class("absolute top-[12px] right-[16px] text-[13px] text-[#f0f0f1]/75 hover:text-white")
              .children(options.dismissLabel ?? "Dismiss")
        ),
      h.div
        .class("grid grid-cols-1 gap-[24px] bg-white px-[32px] py-[24px] md:grid-cols-3")
        .children(
          options.columns.map((col) =>
            h.div.key(col.key).class("flex items-start gap-[14px]").children(
              h.div
                .class(
                  "flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-[2px] bg-[#1d2327] text-white"
                )
                .children(Icon(h, col.icon, { class: "h-5 w-5" })),
              h.div.children(
                h.h3
                  .class("m-0 text-[15px] font-semibold leading-[1.3] text-[#1d2327]")
                  .children(col.title),
                h.p
                  .class("mt-[6px] mb-[8px] text-[13px] leading-[1.5] text-[#50575e]")
                  .children(col.description),
                col.action
              )
            )
          )
        )
    )
}

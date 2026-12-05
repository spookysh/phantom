import type { Component } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { Tabs } from "@effect/ui-kit"
import { cn } from "#lib/cn"

export type WpNavTabsVariant = "classic" | "inspector"

export function wpNavTabVariants(options: {
  readonly active?: boolean | undefined
  readonly variant?: WpNavTabsVariant | undefined
  readonly class?: string | undefined
} = {}): string {
  const variant = options.variant ?? "classic"
  const active = options.active === true

  if (variant === "inspector") {
    return cn(
      "-mb-px border-b-2 px-[16px] py-[8px] text-[13px] font-medium no-underline transition-colors",
      active
        ? "border-[#2271b1] bg-white text-[#1d2327]"
        : "border-transparent bg-transparent text-[#50575e] hover:text-[#1d2327]",
      options.class
    )
  }

  // Upstream `.nav-tab` / `.nav-tab-active`
  return cn(
    "-mb-px inline-flex items-center border border-[#c3c4c7] px-[10px] py-[5px] text-[14px] font-semibold leading-[1.71428571] no-underline transition-colors",
    active
      ? "border-b-[#f0f0f1] bg-[#f0f0f1] text-[#000000]"
      : "bg-[#dcdcde] text-[#50575e] hover:bg-white hover:text-[#3c434a]",
    options.class
  )
}

export interface WpNavTabItem<Msg> {
  readonly key: string
  readonly label: string
  readonly active: boolean
  readonly href?: string | undefined
  readonly onClick?: NoInfer<Msg> | undefined
}

/**
 * WordPress navigation tabs supporting:
 * - `variant: "classic"` (`.nav-tab-wrapper` + `.nav-tab-active` on `#f0f0f1`)
 * - `variant: "inspector"` (Gutenberg & Media modal underline tab bar)
 */
export function WpNavTabs<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly items: ReadonlyArray<WpNavTabItem<Msg>>
    readonly variant?: WpNavTabsVariant | undefined
    readonly ariaLabel?: string | undefined
    readonly class?: string | undefined
  }
) {
  const variant = options.variant ?? "classic"
  const wrapperClass =
    variant === "inspector"
      ? "flex items-center gap-[4px] border-b border-[#dcdcde] bg-[#f6f7f7] px-[20px] pt-[8px]"
      : "flex flex-wrap items-end gap-[6px] border-b border-[#c3c4c7] pt-[9px] pl-[10px]"

  return h.nav
    .attr("aria-label", options.ariaLabel ?? "Navigation tabs")
    .class(cn(wrapperClass, options.class))
    .children(
      options.items.map((item) => {
        const cls = wpNavTabVariants({ variant, active: item.active })
        if (item.href !== undefined) {
          let link = h.a.key(item.key).attr("href", item.href).class(cls)
          if (item.active) link = link.attr("aria-current", "page")
          if (item.onClick !== undefined) {
            link = link.on("click", item.onClick, { preventDefault: "always" })
          }
          return link.children(item.label)
        }
        let btn = h.button
          .key(item.key)
          .attrs({ type: "button", "aria-pressed": item.active ? "true" : "false" })
          .class(cls)
        if (item.onClick !== undefined) btn = btn.on("click", item.onClick)
        return btn.children(item.label)
      })
    )
}

// ---------------------------------------------------------------------------
// `@effect/ui-kit` headless `Tabs` styled parts (keyboard-accessible panels)
// ---------------------------------------------------------------------------

export type WpTabsParts = Component.Headless.Parts<typeof Tabs>

export function WpTabsRoot<Msg>(
  h: Html.H<Msg>,
  tabs: WpTabsParts,
  options: { readonly class?: string | undefined } = {}
) {
  return tabs.root(h.div.class(cn("flex w-full flex-col", options.class)))
}

export function WpTabsList<Msg>(
  h: Html.H<Msg>,
  tabs: WpTabsParts,
  options: { readonly variant?: WpNavTabsVariant | undefined; readonly class?: string | undefined } = {}
) {
  const variant = options.variant ?? "classic"
  return tabs.list(
    h.div
      .attr("data-variant", variant)
      .class(
        cn(
          variant === "inspector"
            ? "flex items-center gap-[4px] border-b border-[#dcdcde] bg-[#f6f7f7] px-[16px] pt-[8px]"
            : "flex flex-wrap items-end gap-[6px] border-b border-[#c3c4c7] pt-[4px] pl-[8px]",
          options.class
        )
      )
  )
}

export function WpTabsTab<Msg>(
  h: Html.H<Msg>,
  tabs: WpTabsParts,
  options: {
    readonly value: string
    readonly variant?: WpNavTabsVariant | undefined
    readonly class?: string | undefined
  }
) {
  const variant = options.variant ?? "classic"
  const cls =
    variant === "inspector"
      ? "-mb-px cursor-pointer border-b-2 border-transparent px-[16px] py-[8px] text-[13px] font-medium text-[#50575e] transition-colors hover:text-[#1d2327] data-[active]:border-[#2271b1] data-[active]:bg-white data-[active]:text-[#1d2327]"
      : "-mb-px cursor-pointer border border-[#c3c4c7] bg-[#dcdcde] px-[10px] py-[5px] text-[14px] font-semibold leading-[1.71428571] text-[#50575e] transition-colors hover:bg-white hover:text-[#3c434a] data-[active]:border-b-white data-[active]:bg-white data-[active]:text-[#000000]"
  return tabs.tab({ element: h.button.class(cn(cls, options.class)), value: options.value })
}

export function WpTabsPanel<Msg>(
  h: Html.H<Msg>,
  tabs: WpTabsParts,
  options: { readonly value: string; readonly class?: string | undefined }
) {
  return tabs.panel({
    element: h.div.class(cn("min-w-0 pt-[12px] text-[13px]", options.class)),
    value: options.value
  })
}

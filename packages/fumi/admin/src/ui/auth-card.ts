import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { ArrowLeft } from "lucide"
import { cn } from "#lib/cn"
import { Icon, RocketGhostMark } from "#ui/icons"

export type WpAuthCardVariant = "login" | "install"

export function wpAuthCardContainerClass(variant: WpAuthCardVariant): string {
  return variant === "install"
    ? "mx-auto w-[540px] max-w-full"
    : "mx-auto w-[320px] max-w-full pt-[5%] pb-[40px]"
}

export interface WpAuthCardOptions<Msg> {
  readonly variant: WpAuthCardVariant
  readonly id?: string | undefined
  readonly brandLabel?: string | undefined
  /** Optional notices displayed above the card (e.g. logged-out or login error banners). */
  readonly notices?: View.Input<Msg, never> | undefined
  /** Card body — wrap in a `<form>` or render inside the default card frame. */
  readonly children: View.Input<Msg, never>
  /** When `true`, renders the white bordered card wrapper automatically. Default: `true`. */
  readonly framed?: boolean | undefined
  readonly cardClass?: string | undefined
  readonly backToSite?: { readonly label: string; readonly href?: string | undefined } | undefined
}

/**
 * Centered WordPress authentication / installation shell on `#f0f0f1` canvas
 * with the Spooky Rocket Ghost ink mark (`64px` login / `72px` install).
 */
export function WpAuthCard<Msg>(
  h: Html.H<Msg>,
  options: WpAuthCardOptions<Msg>
) {
  const isInstall = options.variant === "install"
  const outerClass = isInstall
    ? "min-h-screen bg-[#f0f0f1] px-[16px] py-[40px]"
    : "min-h-screen bg-[#f0f0f1] px-[16px]"

  let container = h.div.class(wpAuthCardContainerClass(options.variant))
  if (options.id !== undefined) container = container.attr("id", options.id)

  const content =
    options.framed === false
      ? options.children
      : h.div
          .class(
            cn(
              "border border-[#c3c4c7] bg-white shadow-[0_1px_3px_rgba(0,0,0,0.04)]",
              isInstall ? "px-[28px] py-[24px]" : "mt-[20px] px-[24px] pt-[26px] pb-[34px]",
              options.cardClass
            )
          )
          .children(options.children)

  return h.div.class(outerClass).children(
    container.children(
      h.div
        .class(cn("flex justify-center", isInstall ? "mb-[24px]" : "mb-[20px]"))
        .children(
          RocketGhostMark(h, {
            class: isInstall ? "h-[72px] w-[72px]" : "h-[64px] w-[64px]",
            tone: "ink",
            label: options.brandLabel ?? "Spooky"
          })
        ),
      options.notices,
      content,
      options.backToSite !== undefined &&
        h.div.class("mt-[16px] px-[24px] text-[13px] text-[#50575e]").children(
          h.a
            .attr("href", options.backToSite.href ?? "/")
            .class("inline-flex items-center gap-[6px] text-[#50575e] no-underline hover:text-[#2271b1]")
            .children(
              Icon(h, ArrowLeft, { class: "h-3.5 w-3.5" }),
              h.span(options.backToSite.label)
            )
        )
    )
  )
}

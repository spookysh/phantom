import type { Component, View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Dialog } from "@effect/ui-kit"
import { X } from "lucide"
import { cn } from "#lib/cn"
import { Icon } from "#ui/icons"

export type WpDialogParts = Component.Headless.Parts<typeof Dialog>

const dialogSizes = {
  sm: "max-w-[440px]",
  md: "max-w-[600px]",
  lg: "max-w-[820px]",
  xl: "max-w-[920px]"
} as const

export type WpDialogSize = keyof typeof dialogSizes

export function wpDialogPopupVariants(
  options: { readonly size?: WpDialogSize | undefined; readonly class?: string | undefined } = {}
): string {
  return cn(
    "flex max-h-[90vh] w-full flex-col overflow-hidden rounded-[3px] border border-[#c3c4c7] bg-white shadow-2xl outline-none",
    dialogSizes[options.size ?? "md"],
    options.class
  )
}

export function WpDialogBackdrop<Msg>(
  h: Html.H<Msg>,
  dialog: WpDialogParts,
  options: { readonly class?: string | undefined } = {}
) {
  return dialog.backdrop(h.div.class(cn("fixed inset-0 z-[100] bg-black/60", options.class)))
}

export function WpDialogViewport<Msg>(
  h: Html.H<Msg>,
  dialog: WpDialogParts,
  options: { readonly class?: string | undefined } = {}
) {
  return dialog.viewport(
    h.div.class(cn("fixed inset-0 z-[101] grid place-items-center p-4", options.class))
  )
}

export function WpDialogPopup<Msg>(
  h: Html.H<Msg>,
  dialog: WpDialogParts,
  options: { readonly size?: WpDialogSize | undefined; readonly class?: string | undefined } = {}
) {
  return dialog.popup(h.div.class(wpDialogPopupVariants(options)))
}

export function WpDialogHeader<Msg>(
  h: Html.H<Msg>,
  dialog: WpDialogParts,
  options: {
    readonly title: string
    readonly closeLabel?: string | undefined
    readonly class?: string | undefined
  }
) {
  return h.div
    .class(cn("flex items-center justify-between border-b border-[#dcdcde] px-5 py-3", options.class))
    .children(
      dialog
        .title(h.h2.class("m-0 text-[18px] font-semibold text-[#1d2327]"))
        .children(options.title),
      dialog
        .close(
          h.button
            .attrs({ type: "button", "aria-label": options.closeLabel ?? "Close dialog" })
            .class("rounded p-1 text-[#50575e] hover:bg-[#f0f0f1] hover:text-[#1d2327]")
        )
        .children(Icon(h, X, { class: "h-5 w-5" }))
    )
}

export function WpDialogFooter<Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {}
) {
  return h.div.class(
    cn(
      "flex items-center justify-end gap-2 border-t border-[#dcdcde] bg-[#f6f7f7] px-5 py-3",
      options.class
    )
  )
}

export interface WpDialogOptions<Msg> {
  readonly key: string
  readonly open: boolean
  readonly title: string
  readonly size?: WpDialogSize | undefined
  readonly closeLabel?: string | undefined
  readonly popupClass?: string | undefined
  readonly onClose: () => NoInfer<Msg> | undefined
  readonly onOpen?: (() => NoInfer<Msg> | undefined) | undefined
  readonly subheader?: View.Input<Msg, never> | undefined
  readonly body: View.Input<Msg, never>
  readonly footer?: View.Input<Msg, never> | undefined
}

/**
 * Canonical `wp-admin` modal dialog wrapping `@effect/ui-kit` `Dialog`
 * with dimmed backdrop, sharp `#c3c4c7` frame, header close icon, body, and footer.
 */
export function WpDialog<Msg>(h: Html.H<Msg>, options: WpDialogOptions<Msg>) {
  if (!options.open) return h.div.class("hidden")

  return Dialog(h, {
    key: options.key,
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => options.onOpen?.(),
      RequestedClose: () => options.onClose(),
      Settled: () => undefined
    },
    view: (dialog) =>
      h.div.children(
        WpDialogBackdrop(h, dialog),
        WpDialogViewport(h, dialog).children(
          WpDialogPopup(h, dialog, { size: options.size, class: options.popupClass }).children(
            WpDialogHeader(h, dialog, { title: options.title, closeLabel: options.closeLabel }),
            options.subheader,
            options.body,
            options.footer !== undefined && WpDialogFooter(h).children(options.footer)
          )
        )
      )
  })
}

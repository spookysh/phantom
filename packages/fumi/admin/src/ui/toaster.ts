import type { Component, View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import {
  type ToastData,
  ToastProvider,
  Toaster,
  ToasterRelay,
  type ToastItem,
  type ToastRequest
} from "@effect/ui-kit"
import { cn } from "#lib/cn"

export { ToastProvider, Toaster, ToasterRelay }
export type { ToastData, ToastItem, ToastRequest }

type ToastProviderParts = Component.Headless.Parts<typeof ToastProvider>

let nextToastSeq = 0

function makeToastId(prefix: string): string {
  nextToastSeq += 1
  return `${prefix}-${nextToastSeq}`
}

export function toastAdd(toast: ToastData): ToastRequest {
  return { _tag: "RequestedAdd", toast }
}

export function toastSuccess(
  title: string,
  options?: { readonly description?: string | undefined; readonly timeout?: number | undefined }
): ToastRequest {
  return toastAdd({
    id: makeToastId("ok"),
    title,
    type: "success",
    ...(options?.description !== undefined ? { description: options.description } : {}),
    ...(options?.timeout !== undefined ? { timeout: options.timeout } : {})
  })
}

export function toastError(
  title: string,
  options?: { readonly description?: string | undefined; readonly timeout?: number | undefined }
): ToastRequest {
  return toastAdd({
    id: makeToastId("err"),
    title,
    type: "error",
    priority: "high",
    ...(options?.description !== undefined ? { description: options.description } : {}),
    ...(options?.timeout !== undefined ? { timeout: options.timeout } : {})
  })
}

export function toastInfo(
  title: string,
  options?: { readonly description?: string | undefined; readonly timeout?: number | undefined }
): ToastRequest {
  return toastAdd({
    id: makeToastId("info"),
    title,
    type: "info",
    ...(options?.description !== undefined ? { description: options.description } : {}),
    ...(options?.timeout !== undefined ? { timeout: options.timeout } : {})
  })
}

function borderAccent(type: string | undefined): string {
  switch (type) {
    case "success":
      return "border-l-4 border-l-[#00a32a]"
    case "error":
      return "border-l-4 border-l-[#d63638]"
    case "warning":
      return "border-l-4 border-l-[#dba617]"
    default:
      return "border-l-4 border-l-[#2271b1]"
  }
}

function renderWpToaster<M>(h: Html.H<M>, toastProvider: ToastProviderParts) {
  return toastProvider
    .viewport(
      h.div.class(
        "fixed right-4 bottom-4 z-[9999] flex w-[340px] max-w-[calc(100vw-2rem)] flex-col gap-2 outline-none"
      )
    )
    .children(
      toastProvider.toasts.map((toast) =>
        toastProvider
          .root({
            element: h.div.class(
              cn(
                "rounded-[3px] border border-[#c3c4c7] bg-white px-3.5 py-2.5 text-[13px] text-[#1d2327] shadow-md",
                borderAccent(toast.type)
              )
            ),
            toast
          })
          .children(
            toastProvider
              .content({
                element: h.div.class("flex items-start justify-between gap-2"),
                toast
              })
              .children(
                h.div.class("min-w-0 flex-1").children(
                  toastProvider
                    .title({ element: h.div.class("font-semibold text-[#1d2327]"), toast })
                    .children(toast.title),
                  toast.description !== undefined &&
                    toastProvider
                      .description({ element: h.div.class("mt-0.5 text-[12px] text-[#50575e]"), toast })
                      .children(toast.description)
                ),
                toastProvider
                  .close({
                    element: h.button
                      .class("rounded p-0.5 text-[#646970] hover:bg-[#f0f0f1] hover:text-[#1d2327]")
                      .attr("aria-label", "Dismiss notice"),
                    toast
                  })
                  .children("×")
              )
          )
      )
    )
}

export function WpToaster<M, C extends View.Content<M, any>>(
  h: Html.H<M>,
  options: {
    readonly key?: string | undefined
    readonly children: C
  }
) {
  return ToastProvider(h, {
    ...(options.key !== undefined ? { key: options.key } : {}),
    props: {
      timeout: 4500,
      limit: 4,
      swipeDirections: ["right", "down"]
    },
    view: (toastProvider) =>
      h.div.children(
        ToasterRelay(h, { key: "wp-toaster-relay" }),
        options.children,
        renderWpToaster(h, toastProvider)
      )
  })
}

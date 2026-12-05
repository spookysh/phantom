import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { FileDrop } from "@effect/ui-kit"
import { Effect, Schema } from "effect"
import { Check, Image as ImageIcon, Loader2, Upload } from "lucide"
import { cn } from "#lib/cn"
import { wpApi } from "#lib/wp-api"
import { extractDisplayText, typedJson, type WpMediaItem } from "#lib/wp-types"
import { WpButton, wpButtonVariants } from "#ui/button"
import { WpDialog } from "#ui/dialog"
import { Icon } from "#ui/icons"
import { WpSearchBox } from "#ui/list-table"
import { WpNavTabs } from "#ui/tabs"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { MediaListQuery, MediaTag, StatusTag } from "~/queries"

const BrowserFileSchema = Schema.declare(
  (u): u is File => typeof File !== "undefined" && u instanceof File
)

export const MediaModalProps = Schema.Struct({
  open: Schema.Boolean,
  title: Schema.optional(Schema.String),
  selectLabel: Schema.optional(Schema.String)
})

export const MediaModalEvents = UiSchema.TaggedEnum({
  Closed: {},
  SelectedMedia: {
    media: typedJson<WpMediaItem>()
  }
})

const MediaModalModel = Schema.Struct({
  tab: Schema.Literals(["library", "upload"]),
  search: Schema.String,
  selectedId: Schema.NullOr(Schema.Number),
  uploading: Schema.Boolean
})

const MediaModalMessage = UiSchema.TaggedEnum({
  SwitchedTab: { tab: Schema.Literals(["library", "upload"]) },
  UpdatedSearch: { value: Schema.String },
  SelectedItem: { id: Schema.Number },
  PickedFiles: { files: Schema.Array(BrowserFileSchema) },
  UploadedMedia: { item: typedJson<WpMediaItem>() },
  FailedUpload: { message: Schema.String },
  ConfirmedSelection: {},
  RequestedClose: {}
})

class UploadModalMediaCommand extends Command.Service<UploadModalMediaCommand>()(
  "mediaModal/Upload",
  {
    args: { file: BrowserFileSchema },
    success: MediaModalMessage,
    mode: "queue",
    invalidates: () => [MediaTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ file }) =>
    wpApi.uploadMedia(file).pipe(
      Effect.match({
        onSuccess: (item) => MediaModalMessage.UploadedMedia({ item }),
        onFailure: (err) => MediaModalMessage.FailedUpload({ message: err.message })
      })
    )
  )
}

const MediaModalBase = Html.component({
  name: "MediaModal",
  props: MediaModalProps,
  model: MediaModalModel,
  message: MediaModalMessage,
  events: MediaModalEvents,
  queries: {
    media: {
      query: MediaListQuery,
      args: ({ model }) => ({
        ...(model.search.trim() ? { search: model.search.trim() } : {}),
        perPage: 40
      })
    }
  }
}).make({
  init: () => ({
    tab: "library" as const,
    search: "",
    selectedId: null,
    uploading: false
  }),
  update: {
    SwitchedTab: ($, { tab }) => $.evolve({ tab }),
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    SelectedItem: ($, { id }) => $.evolve({ selectedId: id }),
    PickedFiles: ($, { files }) => {
      const first = files[0]
      if (!first) return $.model
      return $.evolve({ uploading: true }).run(UploadModalMediaCommand.make({ file: first }))
    },
    UploadedMedia: ($, { item }) =>
      $.evolve({ uploading: false, tab: "library" as const, selectedId: item.id }).send(
        ToastProvider,
        toastSuccess(`Uploaded "${extractDisplayText(item.title) || item.slug}".`)
      ),
    FailedUpload: ($, { message }) =>
      $.evolve({ uploading: false }).send(ToastProvider, toastError(message)),
    ConfirmedSelection: ($) => {
      const items = $.queries.media._tag === "Success" ? $.queries.media.value.items : []
      const chosen = items.find((m) => m.id === $.model.selectedId)
      if (!chosen) return $.model
      return $.emit(MediaModalEvents.SelectedMedia({ media: chosen }))
    },
    RequestedClose: ($) => $.emit(MediaModalEvents.Closed())
  },
  view: (h, model) => {
    const items = h.queries.media._tag === "Success" ? h.queries.media.value.items : []
    const chosen = items.find((m) => m.id === model.selectedId) ?? null

    return WpDialog(h, {
      key: "wp-media-dialog",
      open: h.props.open,
      title: h.props.title ?? "Select or Upload Media",
      closeLabel: "Close media modal",
      size: "xl",
      popupClass: "h-[min(640px,90vh)]",
      onClose: () => MediaModalMessage.RequestedClose(),
      subheader: WpNavTabs(h, {
        variant: "inspector",
        ariaLabel: "Media modal tabs",
        items: [
          {
            key: "upload",
            label: "Upload files",
            active: model.tab === "upload",
            onClick: MediaModalMessage.SwitchedTab({ tab: "upload" })
          },
          {
            key: "library",
            label: "Media Library",
            active: model.tab === "library",
            onClick: MediaModalMessage.SwitchedTab({ tab: "library" })
          }
        ]
      }),
      body:
        model.tab === "upload"
          ? h.div.class("flex flex-1 flex-col items-center justify-center p-8").children(
              FileDrop(h, {
                key: "modal-filedrop",
                props: { multiple: false },
                onEmit: {
                  Picked: ({ files }) => MediaModalMessage.PickedFiles({ files: [...files] }),
                  Rejected: () => MediaModalMessage.FailedUpload({ message: "File rejected." })
                },
                view: (fd) =>
                  fd
                    .root(
                      h.div.class(
                        "flex w-full max-w-[520px] flex-col items-center justify-center rounded border-2 border-dashed border-[#c3c4c7] bg-[#f6f7f7] px-8 py-14 text-center"
                      )
                    )
                    .children(
                      Icon(h, model.uploading ? Loader2 : Upload, {
                        class: cn("mb-3 h-8 w-8 text-[#2271b1]", model.uploading && "animate-spin")
                      }),
                      h.p
                        .class("m-0 text-[16px] font-medium text-[#1d2327]")
                        .children(model.uploading ? "Uploading media…" : "Drop files to upload"),
                      h.p.class("mt-1 mb-4 text-[13px] text-[#646970]").children("or"),
                      fd
                        .trigger(
                          h.button
                            .attrs({ type: "button" })
                            .prop("disabled", model.uploading)
                            .class(wpButtonVariants({ variant: "secondary", class: "px-[16px]" }))
                        )
                        .children("Select Files")
                    )
              })
            )
          : h.div.class("flex min-h-0 flex-1").children(
              h.div.class("flex min-w-0 flex-1 flex-col p-4").children(
                h.div.class("mb-3 flex items-center gap-2").children(
                  WpSearchBox(h, {
                    value: model.search,
                    placeholder: "Search media items…",
                    onInput: ({ value }) => MediaModalMessage.UpdatedSearch({ value }),
                    class: "w-full max-w-xs"
                  })
                ),
                h.div
                  .class(
                    "grid flex-1 content-start grid-cols-3 gap-3 overflow-y-auto pr-1 sm:grid-cols-4 md:grid-cols-5"
                  )
                  .children(
                    items.length === 0
                      ? h.div
                          .class("col-span-full py-16 text-center text-[13px] text-[#646970]")
                          .children("No media files found. Switch to Upload files to add your first image.")
                      : items.map((item) => {
                          const selected = item.id === model.selectedId
                          const isImage = item.mime_type.startsWith("image/")
                          return h.button
                            .key(String(item.id))
                            .attrs({ type: "button", title: extractDisplayText(item.title) || item.slug })
                            .on("click", MediaModalMessage.SelectedItem({ id: item.id }))
                            .class(
                              cn(
                                "relative aspect-square overflow-hidden rounded-[2px] border bg-[#f0f0f1] p-0 text-left",
                                selected
                                  ? "border-[#2271b1] ring-2 ring-[#2271b1]"
                                  : "border-[#c3c4c7] hover:border-[#2271b1]"
                              )
                            )
                            .children(
                              isImage
                                ? h.img
                                    .attrs({
                                      src: item.source_url,
                                      alt: item.alt_text || extractDisplayText(item.title),
                                      loading: "lazy"
                                    })
                                    .class("h-full w-full object-cover")
                                : h.div
                                    .class("flex h-full flex-col items-center justify-center p-2 text-center text-[#50575e]")
                                    .children(
                                      Icon(h, ImageIcon, { class: "mb-1 h-6 w-6" }),
                                      h.span.class("w-full truncate text-[11px]").children(item.slug)
                                    ),
                              selected &&
                                h.span
                                  .class(
                                    "absolute top-1 right-1 flex h-5 w-5 items-center justify-center bg-[#2271b1] text-white shadow"
                                  )
                                  .children(Icon(h, Check, { class: "h-3.5 w-3.5" }))
                            )
                        })
                  )
              ),

              h.aside
                .class("hidden w-[250px] shrink-0 overflow-y-auto border-l border-[#dcdcde] bg-[#f6f7f7] p-4 sm:block")
                .children(
                  h.h3
                    .class("mt-0 mb-3 text-[12px] font-semibold uppercase tracking-wide text-[#646970]")
                    .children("Attachment Details"),
                  chosen
                    ? h.div.class("space-y-2 text-[12.5px]").children(
                        chosen.mime_type.startsWith("image/") &&
                          h.img
                            .attrs({ src: chosen.source_url, alt: chosen.alt_text || "" })
                            .class("max-h-36 w-full rounded border border-[#c3c4c7] bg-white object-contain"),
                        h.div
                          .class("break-words font-semibold text-[#1d2327]")
                          .children(extractDisplayText(chosen.title) || chosen.slug),
                        h.div.class("text-[#646970]").children(chosen.mime_type),
                        h.div.class("break-all text-[11px] text-[#646970]").children(chosen.source_url)
                      )
                    : h.p
                        .class("m-0 text-[12.5px] text-[#646970]")
                        .children("Select an item to inspect its details.")
                )
            ),
      footer: [
        WpButton(h, {
          variant: "secondary",
          onPress: MediaModalMessage.RequestedClose()
        }).children("Cancel"),
        WpButton(h, {
          variant: "primary",
          disabled: chosen === null,
          onPress: MediaModalMessage.ConfirmedSelection()
        }).children(h.props.selectLabel ?? "Select")
      ]
    })
  }
})

export const MediaModal = MediaModalBase.pipe(Component.provide(UploadModalMediaCommand.layer))

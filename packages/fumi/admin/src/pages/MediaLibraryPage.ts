import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { FileDrop } from "@effect/ui-kit"
import { Effect, Layer, Schema } from "effect"
import { Copy, Grid2x2, Image as ImageIcon, List, Loader2, Plus, Trash2, Upload } from "lucide"
import { cn } from "#lib/cn"
import { wpApi } from "#lib/wp-api"
import { extractDisplayText, typedJson, type WpMediaItem } from "#lib/wp-types"
import { WpButton, wpButtonVariants } from "#ui/button"
import { WpDialog } from "#ui/dialog"
import { Icon } from "#ui/icons"
import { WpFieldLabel, WpInput, WpTextarea } from "#ui/input"
import { WpListTable, WpSearchBox, wpListTableClasses } from "#ui/list-table"
import { WpPageHeader } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { wpStyles } from "#ui/wp-styles"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { MediaListQuery, MediaTag, StatusTag } from "~/queries"

const BrowserFileSchema = Schema.declare(
  (u): u is File => typeof File !== "undefined" && u instanceof File
)

export const MediaLibraryPageProps = Schema.Struct({
  showUploaderByDefault: Schema.optional(Schema.Boolean)
})

const MediaLibraryModel = Schema.Struct({
  viewMode: Schema.Literals(["grid", "list"]),
  search: Schema.String,
  uploaderOpen: Schema.Boolean,
  uploading: Schema.Boolean,
  activeItem: Schema.NullOr(typedJson<WpMediaItem>()),
  editTitle: Schema.String,
  editAlt: Schema.String,
  editCaption: Schema.String,
  editDescription: Schema.String,
  saving: Schema.Boolean
})

const MediaLibraryMessage = UiSchema.TaggedEnum({
  SetViewMode: { mode: Schema.Literals(["grid", "list"]) },
  UpdatedSearch: { value: Schema.String },
  ToggledUploader: {},
  PickedFiles: { files: Schema.Array(BrowserFileSchema) },
  UploadedFiles: { count: Schema.Number },
  FailedUpload: { message: Schema.String },
  OpenedDetails: { item: typedJson<WpMediaItem>() },
  ClosedDetails: {},
  UpdatedEditTitle: { value: Schema.String },
  UpdatedEditAlt: { value: Schema.String },
  UpdatedEditCaption: { value: Schema.String },
  UpdatedEditDescription: { value: Schema.String },
  SavedDetails: {},
  SucceededSaveDetails: { item: typedJson<WpMediaItem>() },
  DeletedItem: { id: Schema.Number },
  SucceededDelete: {},
  FailedAction: { message: Schema.String },
  CopiedUrl: { url: Schema.String }
})

class UploadMediaBatchCommand extends Command.Service<UploadMediaBatchCommand>()(
  "media/UploadBatch",
  {
    args: { files: Schema.Array(BrowserFileSchema) },
    success: MediaLibraryMessage,
    mode: "queue",
    invalidates: () => [MediaTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ files }) =>
    Effect.forEach(files, (file) => wpApi.uploadMedia(file)).pipe(
      Effect.match({
        onSuccess: (uploaded) => MediaLibraryMessage.UploadedFiles({ count: uploaded.length }),
        onFailure: (err) => MediaLibraryMessage.FailedUpload({ message: err.message })
      })
    )
  )
}

class UpdateMediaCommand extends Command.Service<UpdateMediaCommand>()("media/Update", {
  args: {
    id: Schema.Number,
    title: Schema.String,
    alt_text: Schema.String,
    caption: Schema.String,
    description: Schema.String
  },
  success: MediaLibraryMessage,
  mode: "queue",
  invalidates: () => [MediaTag]
}) {
  static readonly layer = this.toLayer(({ id, title, alt_text, caption, description }) =>
    wpApi.updateMedia(id, { title, alt_text, caption, description }).pipe(
      Effect.match({
        onSuccess: (item) => MediaLibraryMessage.SucceededSaveDetails({ item }),
        onFailure: (err) => MediaLibraryMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class DeleteMediaCommand extends Command.Service<DeleteMediaCommand>()("media/Delete", {
  args: { id: Schema.Number },
  success: MediaLibraryMessage,
  mode: "queue",
  invalidates: () => [MediaTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ id }) =>
    wpApi.deleteMedia(id).pipe(
      Effect.match({
        onSuccess: () => MediaLibraryMessage.SucceededDelete(),
        onFailure: (err) => MediaLibraryMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class CopyUrlCommand extends Command.Service<CopyUrlCommand>()("media/CopyUrl", {
  args: { url: Schema.String }
}) {
  static readonly layer = this.toLayer(({ url }) =>
    Effect.sync(() => {
      if (typeof navigator !== "undefined" && navigator.clipboard) {
        void navigator.clipboard.writeText(url)
      }
    })
  )
}

const MediaLibraryPageBase = Html.component({
  name: "MediaLibraryPage",
  props: MediaLibraryPageProps,
  model: MediaLibraryModel,
  message: MediaLibraryMessage,
  queries: {
    media: {
      query: MediaListQuery,
      args: ({ model }) => ({
        ...(model.search.trim() ? { search: model.search.trim() } : {}),
        perPage: 60
      })
    }
  }
}).make({
  init: ($) => ({
    viewMode: "grid" as const,
    search: "",
    uploaderOpen: $.props.showUploaderByDefault === true,
    uploading: false,
    activeItem: null,
    editTitle: "",
    editAlt: "",
    editCaption: "",
    editDescription: "",
    saving: false
  }),
  update: {
    SetViewMode: ($, { mode }) => $.evolve({ viewMode: mode }),
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    ToggledUploader: ($) => $.evolve({ uploaderOpen: (v) => !v }),
    PickedFiles: ($, { files }) => {
      if (files.length === 0) return $.model
      return $.evolve({ uploading: true }).run(
        UploadMediaBatchCommand.make({ files: [...files] })
      )
    },
    UploadedFiles: ($, { count }) =>
      $.evolve({ uploading: false, uploaderOpen: false })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(`Uploaded ${count} media file${count === 1 ? "" : "s"}.`)),
    FailedUpload: ($, { message }) =>
      $.evolve({ uploading: false }).send(ToastProvider, toastError(message)),
    OpenedDetails: ($, { item }) =>
      $.evolve({
        activeItem: item,
        editTitle: extractDisplayText(item.title),
        editAlt: item.alt_text || "",
        editCaption: extractDisplayText(item.caption),
        editDescription: extractDisplayText(item.description)
      }),
    ClosedDetails: ($) => $.evolve({ activeItem: null }),
    UpdatedEditTitle: ($, { value }) => $.evolve({ editTitle: value }),
    UpdatedEditAlt: ($, { value }) => $.evolve({ editAlt: value }),
    UpdatedEditCaption: ($, { value }) => $.evolve({ editCaption: value }),
    UpdatedEditDescription: ($, { value }) => $.evolve({ editDescription: value }),
    SavedDetails: ($) => {
      if (!$.model.activeItem || $.model.saving) return $.model
      return $.evolve({ saving: true }).run(
        UpdateMediaCommand.make({
          id: $.model.activeItem.id,
          title: $.model.editTitle,
          alt_text: $.model.editAlt,
          caption: $.model.editCaption,
          description: $.model.editDescription
        })
      )
    },
    SucceededSaveDetails: ($, { item }) =>
      $.evolve({ saving: false, activeItem: item }).send(
        ToastProvider,
        toastSuccess("Attachment details updated.")
      ),
    DeletedItem: ($, { id }) =>
      $.evolve({ saving: true }).run(DeleteMediaCommand.make({ id })),
    SucceededDelete: ($) =>
      $.evolve({ saving: false, activeItem: null })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess("Media item permanently deleted.")),
    FailedAction: ($, { message }) =>
      $.evolve({ saving: false }).send(ToastProvider, toastError(message)),
    CopiedUrl: ($, { url }) =>
      $.run(CopyUrlCommand.make({ url }).pipe(Command.asNoop)).send(
        ToastProvider,
        toastSuccess("File URL copied to clipboard.")
      )
  },
  view: (h, model) => {
    const items = h.queries.media._tag === "Success" ? h.queries.media.value.items : []
    const active = model.activeItem

    return WpAdminShell(h, {
      key: "shell-media",
      props: {
        activeSection: "media",
        activePath: h.props.showUploaderByDefault ? "media:new" : "media:library"
      },
      slots: {
        main: h.div.class("max-w-[1280px] space-y-[14px]").children(
          WpPageHeader(h, {
            title: "Media Library",
            action: {
              label: "Add New Media File",
              id: "add-new-media-btn",
              icon: Plus,
              onClick: MediaLibraryMessage.ToggledUploader()
            }
          }),

          // Upload Dropzone
          model.uploaderOpen &&
            h.div.class(`${wpStyles.card} p-[24px]`).children(
              FileDrop(h, {
                key: "media-library-dropzone",
                props: { multiple: true },
                onEmit: {
                  Picked: ({ files }) => MediaLibraryMessage.PickedFiles({ files: [...files] }),
                  Rejected: () => MediaLibraryMessage.FailedUpload({ message: "Unsupported file." })
                },
                view: (fd) =>
                  fd
                    .root(
                      h.div.class(
                        "flex flex-col items-center justify-center rounded-[2px] border-2 border-dashed border-[#c3c4c7] bg-[#f6f7f7] px-[24px] py-[40px] text-center"
                      )
                    )
                    .children(
                      Icon(h, model.uploading ? Loader2 : Upload, {
                        class: cn("mb-[8px] h-8 w-8 text-[#2271b1]", model.uploading && "animate-spin")
                      }),
                      h.p
                        .class("m-0 text-[16px] font-medium text-[#1d2327]")
                        .children(model.uploading ? "Uploading…" : "Drop files to upload"),
                      h.p.class("my-[6px] text-[13px] text-[#646970]").children("or"),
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
            ),

          // Toolbar: Grid/List toggle + Search
          h.div
            .class(`${wpStyles.card} flex flex-wrap items-center justify-between gap-[12px] px-[14px] py-[10px]`)
            .children(
              h.div.class("flex items-center gap-[4px]").children(
                WpButton(h, {
                  variant: "icon",
                  title: "List view",
                  ariaLabel: "List view",
                  onPress: MediaLibraryMessage.SetViewMode({ mode: "list" }),
                  class: model.viewMode === "list" ? "bg-[#f0f6fc] text-[#2271b1]" : undefined
                }).children(Icon(h, List, { class: "h-4 w-4" })),
                WpButton(h, {
                  variant: "icon",
                  title: "Grid view",
                  ariaLabel: "Grid view",
                  onPress: MediaLibraryMessage.SetViewMode({ mode: "grid" }),
                  class: model.viewMode === "grid" ? "bg-[#f0f6fc] text-[#2271b1]" : undefined
                }).children(Icon(h, Grid2x2, { class: "h-4 w-4" })),
                h.span
                  .class("ml-[12px] text-[13px] text-[#646970]")
                  .children(`${items.length} media item${items.length === 1 ? "" : "s"}`)
              ),
              WpSearchBox(h, {
                value: model.search,
                placeholder: "Search media items…",
                onInput: ({ value }) => MediaLibraryMessage.UpdatedSearch({ value }),
                class: "w-[240px]"
              })
            ),

          // Grid or List view
          model.viewMode === "grid"
            ? h.div.class("grid grid-cols-2 gap-[12px] sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7").children(
                items.length === 0
                  ? h.div
                      .class(`col-span-full ${wpStyles.card} py-[56px] text-center text-[13px] text-[#646970]`)
                      .children("No media items found. Click Add New Media File to upload an image.")
                  : items.map((item) =>
                      h.button
                        .key(String(item.id))
                        .attrs({ type: "button", title: extractDisplayText(item.title) || item.slug })
                        .on("click", MediaLibraryMessage.OpenedDetails({ item }))
                        .class(
                          "group relative aspect-square overflow-hidden rounded-[2px] border border-[#c3c4c7] bg-white p-0 text-left shadow-xs hover:border-[#2271b1]"
                        )
                        .children(
                          item.mime_type.startsWith("image/")
                            ? h.img
                                .attrs({
                                  src: item.source_url,
                                  alt: item.alt_text || extractDisplayText(item.title),
                                  loading: "lazy"
                                })
                                .class("h-full w-full object-cover")
                            : h.div
                                .class("flex h-full flex-col items-center justify-center p-2 text-[#50575e]")
                                .children(
                                  Icon(h, ImageIcon, { class: "mb-1 h-7 w-7" }),
                                  h.span.class("w-full truncate text-center text-[11px]").children(item.slug)
                                ),
                          h.div
                            .class(
                              "absolute inset-x-0 bottom-0 truncate bg-black/65 px-2 py-1 text-[11px] text-white opacity-0 transition-opacity group-hover:opacity-100"
                            )
                            .children(extractDisplayText(item.title) || item.slug)
                        )
                    )
              )
            : WpListTable(h, {
                columns: [
                  { key: "file", label: "File" },
                  { key: "type", label: "Type", widthClass: "w-[144px]" },
                  { key: "date", label: "Date", widthClass: "w-[160px]" },
                  { key: "actions", label: "Actions", widthClass: "w-[112px]" }
                ],
                empty: items.length === 0,
                emptyMessage: "No media items found.",
                rows: items.map((item) =>
                  h.tr.key(String(item.id)).class(wpListTableClasses.tr).children(
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class("flex items-center gap-[12px]").children(
                        item.mime_type.startsWith("image/")
                          ? h.img
                              .attrs({ src: item.source_url, alt: item.alt_text || "" })
                              .class("h-[48px] w-[48px] rounded-[2px] border border-[#c3c4c7] object-cover")
                          : h.div
                              .class(
                                "flex h-[48px] w-[48px] items-center justify-center rounded-[2px] border border-[#c3c4c7] bg-[#f0f0f1]"
                              )
                              .children(Icon(h, ImageIcon, { class: "h-5 w-5 text-[#646970]" })),
                        h.div.children(
                          WpButton(h, {
                            variant: "link",
                            onPress: MediaLibraryMessage.OpenedDetails({ item }),
                            class: wpListTableClasses.rowTitle
                          }).children(extractDisplayText(item.title) || item.slug),
                          h.div.class("text-[12px] text-[#646970]").children(item.source_url)
                        )
                      )
                    ),
                    h.td.class(wpListTableClasses.td).children(item.mime_type),
                    h.td.class(wpListTableClasses.td).children(item.date ? item.date.slice(0, 10) : "—"),
                    h.td.class(wpListTableClasses.td).children(
                      WpButton(h, {
                        variant: "link",
                        onPress: MediaLibraryMessage.DeletedItem({ id: item.id }),
                        class: "text-[#d63638] hover:text-[#b32d2e]"
                      }).children("Delete")
                    )
                  )
                )
              }),

          // Attachment Details Modal
          active !== null &&
            WpDialog(h, {
              key: "attachment-details-dialog",
              open: true,
              title: "Attachment details",
              size: "lg",
              closeLabel: "Close",
              onClose: () => MediaLibraryMessage.ClosedDetails(),
              body: h.div
                .class("grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-[1.2fr_1fr]")
                .children(
                  h.div.class("flex items-center justify-center bg-[#f0f0f1] p-6").children(
                    active.mime_type.startsWith("image/")
                      ? h.img
                          .attrs({ src: active.source_url, alt: active.alt_text || "" })
                          .class(
                            "max-h-[420px] max-w-full rounded border border-[#c3c4c7] bg-white object-contain"
                          )
                      : Icon(h, ImageIcon, { class: "h-16 w-16 text-[#646970]" })
                  ),
                  h.div.class("space-y-3 border-l border-[#dcdcde] bg-[#f6f7f7] p-5").children(
                    h.div.class("space-y-0.5 border-b border-[#dcdcde] pb-3 text-[12px] text-[#50575e]").children(
                      h.div.children(h.strong("File type: "), active.mime_type),
                      h.div.children(
                        h.strong("Uploaded on: "),
                        active.date ? active.date.slice(0, 16).replace("T", " ") : "—"
                      )
                    ),
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("Alternative Text"),
                      WpInput(h, {
                        type: "text",
                        size: "full",
                        value: model.editAlt,
                        onUpdate: ({ value }) => MediaLibraryMessage.UpdatedEditAlt({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("Title"),
                      WpInput(h, {
                        type: "text",
                        size: "full",
                        value: model.editTitle,
                        onUpdate: ({ value }) => MediaLibraryMessage.UpdatedEditTitle({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("Caption"),
                      WpTextarea(h, {
                        rows: 2,
                        value: model.editCaption,
                        onInput: ({ value }) => MediaLibraryMessage.UpdatedEditCaption({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("Description"),
                      WpTextarea(h, {
                        rows: 2,
                        value: model.editDescription,
                        onInput: ({ value }) => MediaLibraryMessage.UpdatedEditDescription({ value })
                      })
                    ),
                    h.div.children(
                      WpFieldLabel(h, { variant: "compact" }).children("File URL"),
                      h.div.class("flex items-center gap-[6px]").children(
                        WpInput(h, {
                          type: "text",
                          readOnly: true,
                          size: "full",
                          value: active.source_url,
                          class: "bg-[#f0f0f1] text-[12px]"
                        }),
                        WpButton(h, {
                          variant: "secondary",
                          title: "Copy URL",
                          ariaLabel: "Copy URL",
                          onPress: MediaLibraryMessage.CopiedUrl({ url: active.source_url })
                        }).children(Icon(h, Copy, { class: "h-3.5 w-3.5" }))
                      )
                    ),
                    h.div
                      .class("flex items-center justify-between border-t border-[#dcdcde] pt-[12px]")
                      .children(
                        WpButton(h, {
                          variant: "link",
                          disabled: model.saving,
                          onPress: MediaLibraryMessage.DeletedItem({ id: active.id }),
                          class: "gap-[4px] text-[12.5px] text-[#d63638] hover:text-[#b32d2e]"
                        }).children(Icon(h, Trash2, { class: "h-3.5 w-3.5" }), h.span("Delete permanently")),
                        WpButton(h, {
                          variant: "primary",
                          loading: model.saving,
                          onPress: MediaLibraryMessage.SavedDetails()
                        }).children(model.saving ? "Saving…" : "Save Changes")
                      )
                  )
                )
            })
        )
      }
    })
  }
})

export const MediaLibraryPage = MediaLibraryPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      UploadMediaBatchCommand.layer,
      UpdateMediaCommand.layer,
      DeleteMediaCommand.layer,
      CopyUrlCommand.layer
    )
  )
)

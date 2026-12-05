import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { FileDrop } from "@effect/ui-kit"
import { Effect, Layer, Schema } from "effect"
import { Check, Loader2, Paintbrush, Plus, Upload } from "lucide"
import { cn } from "#lib/cn"
import { wpApi } from "#lib/wp-api"
import { extractDisplayText } from "#lib/wp-types"
import { WpButton, wpButtonVariants } from "#ui/button"
import { Icon } from "#ui/icons"
import { WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { wpStyles } from "#ui/wp-styles"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { StatusTag, TemplatesTag, ThemesListQuery, ThemesTag } from "~/queries"
import { AdminNavigation } from "~/routes"

const BrowserFileSchema = Schema.declare(
  (u): u is File => typeof File !== "undefined" && u instanceof File
)

const ThemesModel = Schema.Struct({
  uploadOpen: Schema.Boolean,
  uploading: Schema.Boolean,
  activatingSlug: Schema.NullOr(Schema.String)
})

const ThemesMessage = UiSchema.TaggedEnum({
  ToggledUpload: {},
  PickedZip: { files: Schema.Array(BrowserFileSchema) },
  ActivatedTheme: { stylesheet: Schema.String },
  SucceededActivate: { stylesheet: Schema.String },
  SucceededUpload: {},
  FailedAction: { message: Schema.String },
  OpenedSiteEditor: {}
})

class ActivateThemeCommand extends Command.Service<ActivateThemeCommand>()("themes/Activate", {
  args: { stylesheet: Schema.String },
  success: ThemesMessage,
  mode: "queue",
  invalidates: () => [ThemesTag, TemplatesTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ stylesheet }) =>
    wpApi.activateTheme(stylesheet).pipe(
      Effect.match({
        onSuccess: () => ThemesMessage.SucceededActivate({ stylesheet }),
        onFailure: (err) => ThemesMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class UploadThemeCommand extends Command.Service<UploadThemeCommand>()("themes/UploadZip", {
  args: { file: BrowserFileSchema },
  success: ThemesMessage,
  mode: "queue",
  invalidates: () => [ThemesTag]
}) {
  static readonly layer = this.toLayer(({ file }) =>
    wpApi.uploadThemeZip(file).pipe(
      Effect.match({
        onSuccess: () => ThemesMessage.SucceededUpload(),
        onFailure: (err) => ThemesMessage.FailedAction({ message: err.message })
      })
    )
  )
}

const ThemesPageBase = Html.component({
  name: "ThemesPage",
  props: Schema.Struct({}),
  model: ThemesModel,
  message: ThemesMessage,
  reads: { session: SessionProvider },
  queries: {
    themes: {
      query: ThemesListQuery,
      args: () => ({})
    }
  }
}).make({
  init: () => ({
    uploadOpen: false,
    uploading: false,
    activatingSlug: null
  }),
  update: {
    ToggledUpload: ($) => $.evolve({ uploadOpen: (v) => !v }),
    PickedZip: ($, { files }) => {
      const zip = files[0]
      if (!zip) return $.model
      return $.evolve({ uploading: true }).run(UploadThemeCommand.make({ file: zip }))
    },
    ActivatedTheme: ($, { stylesheet }) =>
      $.evolve({ activatingSlug: stylesheet }).run(ActivateThemeCommand.make({ stylesheet })),
    SucceededActivate: ($, { stylesheet }) =>
      $.evolve({ activatingSlug: null })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(`New theme "${stylesheet}" activated.`)),
    SucceededUpload: ($) =>
      $.evolve({ uploading: false, uploadOpen: false }).send(
        ToastProvider,
        toastSuccess("Theme ZIP installed successfully.")
      ),
    FailedAction: ($, { message }) =>
      $.evolve({ uploading: false, activatingSlug: null }).send(ToastProvider, toastError(message)),
    OpenedSiteEditor: ($) =>
      $.run(AdminNavigation.SiteEditor.push({ search: {} }).pipe(Command.asNoop))
  },
  view: (h, model) => {
    const activeSlug = h.reads.session.status?.activeTheme || "twentytwentyfive"
    const themes = h.queries.themes._tag === "Success" ? h.queries.themes.value : []

    return WpAdminShell(h, {
      key: "shell-themes",
      props: { activeSection: "appearance", activePath: "appearance:themes" },
      slots: {
        main: h.div.class("max-w-[1280px] space-y-[16px]").children(
          WpPageHeader(h, {
            title: "Themes",
            count: themes.length,
            action: {
              label: "Add New Theme",
              id: "upload-theme-toggle",
              icon: Plus,
              onClick: ThemesMessage.ToggledUpload()
            }
          }),

          model.uploadOpen &&
            WpPostbox(h, {
              title: "Upload Block Theme (.zip)",
              bodyClass: "space-y-[14px] p-[20px]",
              body: [
                h.p.class("m-0 text-[13px] text-[#50575e]").children(
                  "Upload any WordPress®-compatible block theme .zip archive to compile and activate it deterministically without PHP."
                ),
                FileDrop(h, {
                  key: "theme-zip-drop",
                  props: { multiple: false, accept: [".zip", "application/zip"] },
                  onEmit: {
                    Picked: ({ files }) => ThemesMessage.PickedZip({ files: [...files] }),
                    Rejected: () =>
                      ThemesMessage.FailedAction({ message: "Please select a .zip theme archive." })
                  },
                  view: (fd) =>
                    fd
                      .root(
                        h.div.class(
                          "flex flex-col items-center justify-center rounded-[2px] border-2 border-dashed border-[#c3c4c7] bg-[#f6f7f7] px-[24px] py-[32px] text-center"
                        )
                      )
                      .children(
                        Icon(h, model.uploading ? Loader2 : Upload, {
                          class: cn("mb-[8px] h-7 w-7 text-[#2271b1]", model.uploading && "animate-spin")
                        }),
                        h.p.class("m-0 text-[14px] font-medium text-[#1d2327]").children(
                          model.uploading
                            ? "Compiling & installing theme…"
                            : "Drop a block theme .zip archive here"
                        ),
                        fd
                          .trigger(
                            h.button
                              .attrs({ type: "button" })
                              .prop("disabled", model.uploading)
                              .class(wpButtonVariants({ variant: "secondary", class: "mt-[12px]" }))
                          )
                          .children("Choose Theme ZIP")
                      )
                })
              ]
            }),

          h.div.class("grid grid-cols-1 gap-[20px] sm:grid-cols-2 lg:grid-cols-3").children(
            themes.length === 0
              ? h.div
                  .class(`col-span-full ${wpStyles.card} py-[48px] text-center text-[13px] text-[#646970]`)
                  .children(
                    h.queries.themes._tag === "Initial" ? "Loading themes…" : "No themes installed."
                  )
              : themes.map((theme) => {
                  const isActive = theme.status === "active" || theme.stylesheet === activeSlug
                  const title = extractDisplayText(theme.name) || theme.stylesheet
                  const desc = extractDisplayText(theme.description)
                  const author = extractDisplayText(theme.author)
                  const isActivating = model.activatingSlug === theme.stylesheet
                  const screenshotUrl =
                    theme.screenshot || `/wp-content/themes/${theme.stylesheet}/screenshot.png`

                  return h.article
                    .key(theme.stylesheet)
                    .class(
                      cn(
                        `${wpStyles.card} flex flex-col overflow-hidden transition-shadow hover:shadow-md`,
                        isActive && "ring-2 ring-[#2271b1]"
                      )
                    )
                    .children(
                      h.div
                        .class(
                          "relative aspect-[4/3] w-full overflow-hidden bg-gradient-to-br from-[#2c3338] to-[#1d2327]"
                        )
                        .children(
                          h.img
                            .attrs({
                              src: screenshotUrl,
                              alt: title,
                              loading: "lazy"
                            })
                            .class("h-full w-full object-cover"),
                          isActive &&
                            h.span
                              .class(
                                "absolute top-[10px] left-[10px] inline-flex items-center gap-[4px] rounded-[2px] bg-[#1d2327]/90 px-[10px] py-[4px] text-[12px] font-semibold text-white"
                              )
                              .children(Icon(h, Check, { class: "h-3.5 w-3.5 text-[#00a32a]" }), h.span("Active"))
                        ),

                      h.div.class("flex flex-1 flex-col justify-between p-[16px]").children(
                        h.div.children(
                          h.div.class("flex items-baseline justify-between gap-[8px]").children(
                            h.h2.class("m-0 text-[15px] font-semibold text-[#1d2327]").children(title),
                            theme.version &&
                              h.span.class("text-[12px] text-[#646970]").children(`v${theme.version}`)
                          ),
                          author &&
                            h.div.class("mt-[2px] text-[12px] text-[#646970]").children(`By ${author}`),
                          desc &&
                            h.p
                              .class("mt-[8px] mb-0 line-clamp-2 text-[13px] leading-[1.45] text-[#50575e]")
                              .children(desc)
                        ),

                        h.div
                          .class(
                            "mt-[14px] flex items-center justify-between gap-[8px] border-t border-[#f0f0f1] pt-[12px]"
                          )
                          .children(
                            isActive
                              ? [
                                  h.span
                                    .class("text-[13px] font-semibold text-[#1d2327]")
                                    .children("Active Theme"),
                                  WpButton(h, {
                                    variant: "primary",
                                    onPress: ThemesMessage.OpenedSiteEditor()
                                  })
                                    .attr("data-customize-theme", theme.stylesheet)
                                    .children(Icon(h, Paintbrush, { class: "h-3.5 w-3.5" }), h.span("Customize"))
                                ]
                              : [
                                  WpButton(h, {
                                    variant: "primary",
                                    loading: isActivating,
                                    onPress: ThemesMessage.ActivatedTheme({
                                      stylesheet: theme.stylesheet
                                    })
                                  })
                                    .attr("data-activate-theme", theme.stylesheet)
                                    .children(isActivating ? "Activating…" : "Activate"),
                                  h.span
                                    .class("text-[12px] text-[#646970]")
                                    .children(theme.is_block_theme !== false ? "Block Theme" : "Theme")
                                ]
                          )
                      )
                    )
                })
          )
        )
      }
    })
  }
})

export const ThemesPage = ThemesPageBase.pipe(
  Component.provide(Layer.mergeAll(ActivateThemeCommand.layer, UploadThemeCommand.layer))
)

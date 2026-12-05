import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { wpApi } from "#lib/wp-api"
import { typedJson, type WpSettings } from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { WpCheckbox, WpInput, WpSelect } from "#ui/input"
import { WpPageHeader } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { SettingsTag, StatusTag, TermsListQuery } from "~/queries"

export type SettingsTab =
  | "general"
  | "writing"
  | "reading"
  | "discussion"
  | "media"
  | "permalinks"

export const SettingsPageProps = Schema.Struct({
  tab: Schema.Literals(["general", "writing", "reading", "discussion", "media", "permalinks"])
})

const SettingsModel = Schema.Struct({
  loading: Schema.Boolean,
  saving: Schema.Boolean,
  title: Schema.String,
  description: Schema.String,
  email: Schema.String,
  timezone: Schema.String,
  date_format: Schema.String,
  time_format: Schema.String,
  start_of_week: Schema.Number,
  default_category: Schema.Number,
  default_post_format: Schema.String,
  posts_per_page: Schema.Number,
  blog_public: Schema.Boolean,
  default_comment_status: Schema.String,
  default_ping_status: Schema.String,
  permalink_structure: Schema.String
})

const SettingsMessage = UiSchema.TaggedEnum({
  LoadedSettings: { settings: typedJson<WpSettings>() },
  FailedLoad: { message: Schema.String },
  UpdatedField: { field: Schema.String, value: Schema.String },
  UpdatedBoolField: { field: Schema.String, checked: Schema.Boolean },
  Submitted: {},
  SavedSettings: { settings: typedJson<WpSettings>() },
  FailedSave: { message: Schema.String }
})

class LoadSettingsCommand extends Command.Service<LoadSettingsCommand>()("settings/Load", {
  success: SettingsMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(() =>
    wpApi.getSettings().pipe(
      Effect.match({
        onSuccess: (settings) => SettingsMessage.LoadedSettings({ settings }),
        onFailure: (err) => SettingsMessage.FailedLoad({ message: err.message })
      })
    )
  )
}

class SaveSettingsCommand extends Command.Service<SaveSettingsCommand>()("settings/Save", {
  args: { payload: typedJson<Partial<WpSettings>>() },
  success: SettingsMessage,
  mode: "queue",
  invalidates: () => [SettingsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ payload }) =>
    wpApi.updateSettings(payload).pipe(
      Effect.match({
        onSuccess: (settings) => SettingsMessage.SavedSettings({ settings }),
        onFailure: (err) => SettingsMessage.FailedSave({ message: err.message })
      })
    )
  )
}

const PERMALINK_PRESETS = [
  { label: "Plain", value: "" },
  { label: "Day and name", value: "/%year%/%monthnum%/%day%/%postname%/" },
  { label: "Month and name", value: "/%year%/%monthnum%/%postname%/" },
  { label: "Numeric", value: "/archives/%post_id%" },
  { label: "Post name", value: "/%postname%/" }
] as const

const SettingsPageBase = Html.component({
  name: "SettingsPage",
  props: SettingsPageProps,
  model: SettingsModel,
  message: SettingsMessage,
  queries: {
    categories: {
      query: TermsListQuery,
      args: () => ({ taxonomy: "category" as const })
    }
  }
}).make({
  init: ($) =>
    $.set({
      loading: true,
      saving: false,
      title: "",
      description: "",
      email: "",
      timezone: "UTC",
      date_format: "F j, Y",
      time_format: "g:i a",
      start_of_week: 1,
      default_category: 1,
      default_post_format: "standard",
      posts_per_page: 10,
      blog_public: true,
      default_comment_status: "open",
      default_ping_status: "open",
      permalink_structure: "/%postname%/"
    }).run(LoadSettingsCommand.make()),

  update: {
    LoadedSettings: ($, { settings }) =>
      $.evolve({
        loading: false,
        title: settings.title ?? "",
        description: settings.description ?? "",
        email: settings.email ?? "",
        timezone: settings.timezone ?? "UTC",
        date_format: settings.date_format ?? "F j, Y",
        time_format: settings.time_format ?? "g:i a",
        start_of_week: settings.start_of_week ?? 1,
        default_category: settings.default_category ?? 1,
        default_post_format: settings.default_post_format ?? "standard",
        posts_per_page: settings.posts_per_page ?? 10,
        blog_public: settings.blog_public !== 0 && settings.blog_public !== "0",
        default_comment_status: settings.default_comment_status ?? "open",
        default_ping_status: settings.default_ping_status ?? "open",
        permalink_structure: settings.permalink_structure ?? "/%postname%/"
      }),
    FailedLoad: ($, { message }) =>
      $.evolve({ loading: false }).send(ToastProvider, toastError(message)),
    UpdatedField: ($, { field, value }) => {
      switch (field) {
        case "title":
          return $.evolve({ title: value })
        case "description":
          return $.evolve({ description: value })
        case "email":
          return $.evolve({ email: value })
        case "timezone":
          return $.evolve({ timezone: value })
        case "date_format":
          return $.evolve({ date_format: value })
        case "time_format":
          return $.evolve({ time_format: value })
        case "start_of_week":
          return $.evolve({ start_of_week: Number.parseInt(value, 10) || 0 })
        case "default_category":
          return $.evolve({ default_category: Number.parseInt(value, 10) || 1 })
        case "default_post_format":
          return $.evolve({ default_post_format: value })
        case "posts_per_page":
          return $.evolve({ posts_per_page: Math.max(1, Number.parseInt(value, 10) || 10) })
        case "permalink_structure":
          return $.evolve({ permalink_structure: value })
        default:
          return $.model
      }
    },
    UpdatedBoolField: ($, { field, checked }) => {
      switch (field) {
        case "blog_public":
          return $.evolve({ blog_public: !checked })
        case "default_comment_status":
          return $.evolve({ default_comment_status: checked ? "open" : "closed" })
        case "default_ping_status":
          return $.evolve({ default_ping_status: checked ? "open" : "closed" })
        default:
          return $.model
      }
    },
    Submitted: ($) => {
      if ($.model.saving) return $.model
      const payload: Partial<WpSettings> = {
        title: $.model.title,
        description: $.model.description,
        email: $.model.email,
        timezone: $.model.timezone,
        date_format: $.model.date_format,
        time_format: $.model.time_format,
        start_of_week: $.model.start_of_week,
        default_category: $.model.default_category,
        default_post_format: $.model.default_post_format,
        posts_per_page: $.model.posts_per_page,
        default_comment_status: $.model.default_comment_status,
        default_ping_status: $.model.default_ping_status,
        permalink_structure: $.model.permalink_structure,
        blog_public: $.model.blog_public ? 1 : 0
      }
      return $.evolve({ saving: true }).run(SaveSettingsCommand.make({ payload }))
    },
    SavedSettings: ($) =>
      $.evolve({ saving: false })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess("Settings saved.")),
    FailedSave: ($, { message }) =>
      $.evolve({ saving: false }).send(ToastProvider, toastError(message))
  },

  view: (h, model) => {
    const tab = h.props.tab
    const categories = h.queries.categories._tag === "Success" ? h.queries.categories.value : []

    const headingMap: Record<SettingsTab, string> = {
      general: "General Settings",
      writing: "Writing Settings",
      reading: "Reading Settings",
      discussion: "Discussion Settings",
      media: "Media Settings",
      permalinks: "Permalink Settings"
    }

    return WpAdminShell(h, {
      key: `shell-settings-${tab}`,
      props: { activeSection: "settings", activePath: `settings:${tab}` },
      slots: {
        main: h.div.class("max-w-[960px]").children(
          WpPageHeader(h, { title: headingMap[tab] }),
          model.loading
            ? h.div.class("py-[24px] text-[13px] text-[#646970]").children("Loading settings…")
            : h.form
                .on("submit", SettingsMessage.Submitted(), { preventDefault: "always" })
                .children(
                  tab === "media"
                    ? h.div
                        .class("mt-[16px] max-w-[680px] space-y-[10px] text-[13px] leading-[1.5] text-[#3c434a]")
                        .children(
                          h.p.class("m-0").children(
                            "Uploaded images are stored in Media Storage and automatically optimized into responsive WebP/AVIF subsizes:"
                          ),
                          h.ul.class("m-0 list-disc space-y-[4px] pl-[20px]").children(
                            h.li("Thumbnail: 150 × 150 (cropped)"),
                            h.li("Medium: max 300 × 300"),
                            h.li("Medium Large: max 768 × 0"),
                            h.li("Large: max 1024 × 1024"),
                            h.li("Extra Large: 1536 × 1536 & 2048 × 2048")
                          )
                        )
                    : WpFormTable(h, {
                        rows: [
                          ...(tab === "general"
                            ? [
                                WpFormRow(h, {
                                  label: "Site Title",
                                  htmlFor: "blogname",
                                  control: WpInput(h, {
                                    id: "blogname",
                                    type: "text",
                                    size: "regular",
                                    value: model.title,
                                    onUpdate: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "title", value })
                                  })
                                }),
                                WpFormRow(h, {
                                  label: "Tagline",
                                  htmlFor: "blogdescription",
                                  description:
                                    "In a few words, explain what this site is about. Example: “Just another edge publication.”",
                                  control: WpInput(h, {
                                    id: "blogdescription",
                                    type: "text",
                                    size: "regular",
                                    value: model.description,
                                    onUpdate: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "description", value })
                                  })
                                }),
                                WpFormRow(h, {
                                  label: "Administration Email Address",
                                  htmlFor: "new_admin_email",
                                  description: "This address is used for admin purposes.",
                                  control: WpInput(h, {
                                    id: "new_admin_email",
                                    type: "email",
                                    size: "regular",
                                    value: model.email,
                                    onUpdate: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "email", value })
                                  })
                                }),
                                WpFormRow(h, {
                                  label: "Timezone",
                                  control: WpSelect(h, {
                                    value: model.timezone,
                                    onChange: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "timezone", value }),
                                    class: "w-[20em] max-w-full",
                                    options: [
                                      { value: "UTC", label: "UTC" },
                                      { value: "America/New_York", label: "America/New_York" },
                                      { value: "America/Los_Angeles", label: "America/Los_Angeles" },
                                      { value: "Europe/London", label: "Europe/London" },
                                      { value: "Asia/Tokyo", label: "Asia/Tokyo" }
                                    ]
                                  })
                                }),
                                WpFormRow(h, {
                                  label: "Date Format",
                                  control: WpInput(h, {
                                    type: "text",
                                    size: "regular",
                                    value: model.date_format,
                                    onUpdate: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "date_format", value })
                                  })
                                }),
                                WpFormRow(h, {
                                  label: "Time Format",
                                  control: WpInput(h, {
                                    type: "text",
                                    size: "regular",
                                    value: model.time_format,
                                    onUpdate: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "time_format", value })
                                  })
                                })
                              ]
                            : []),

                          ...(tab === "writing"
                            ? [
                                WpFormRow(h, {
                                  label: "Default Post Category",
                                  control: WpSelect(h, {
                                    value: String(model.default_category),
                                    onChange: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "default_category", value }),
                                    class: "w-[18em] max-w-full",
                                    options:
                                      categories.length > 0
                                        ? categories.map((c) => ({ value: String(c.id), label: c.name }))
                                        : [{ value: "1", label: "Uncategorized" }]
                                  })
                                }),
                                WpFormRow(h, {
                                  label: "Default Post Format",
                                  control: WpSelect(h, {
                                    value: model.default_post_format,
                                    onChange: ({ value }) =>
                                      SettingsMessage.UpdatedField({ field: "default_post_format", value }),
                                    class: "w-[18em] max-w-full",
                                    options: [
                                      { value: "standard", label: "Standard" },
                                      { value: "aside", label: "Aside" },
                                      { value: "gallery", label: "Gallery" },
                                      { value: "quote", label: "Quote" }
                                    ]
                                  })
                                })
                              ]
                            : []),

                          ...(tab === "reading"
                            ? [
                                WpFormRow(h, {
                                  label: "Blog pages show at most",
                                  control: h.div.class("flex items-center gap-[8px]").children(
                                    WpInput(h, {
                                      type: "number",
                                      min: "1",
                                      max: "100",
                                      size: "small",
                                      value: String(model.posts_per_page),
                                      onUpdate: ({ value }) =>
                                        SettingsMessage.UpdatedField({ field: "posts_per_page", value })
                                    }),
                                    h.span("posts")
                                  )
                                }),
                                WpFormRow(h, {
                                  label: "Search engine visibility",
                                  control: WpCheckbox(h, {
                                    checked: !model.blog_public,
                                    label: "Discourage search engines from indexing this site",
                                    onChange: ({ checked }) =>
                                      SettingsMessage.UpdatedBoolField({ field: "blog_public", checked })
                                  })
                                })
                              ]
                            : []),

                          ...(tab === "discussion"
                            ? [
                                WpFormRow(h, {
                                  label: "Default post settings",
                                  control: h.div.class("flex flex-col gap-[8px]").children(
                                    WpCheckbox(h, {
                                      checked: model.default_comment_status === "open",
                                      label: "Allow people to submit comments on new posts",
                                      onChange: ({ checked }) =>
                                        SettingsMessage.UpdatedBoolField({
                                          field: "default_comment_status",
                                          checked
                                        })
                                    }),
                                    WpCheckbox(h, {
                                      checked: model.default_ping_status === "open",
                                      label:
                                        "Allow link notifications from other blogs (pingbacks and trackbacks)",
                                      onChange: ({ checked }) =>
                                        SettingsMessage.UpdatedBoolField({
                                          field: "default_ping_status",
                                          checked
                                        })
                                    })
                                  )
                                })
                              ]
                            : []),

                          ...(tab === "permalinks"
                            ? [
                                WpFormRow(h, {
                                  label: "Permalink structure",
                                  control: h.div.class("space-y-[10px]").children(
                                    ...PERMALINK_PRESETS.map((preset) =>
                                      h.label
                                        .key(preset.label)
                                        .class("flex items-center gap-[10px] text-[13px]")
                                        .children(
                                          h.input
                                            .attrs({ type: "radio", name: "permalink_preset" })
                                            .prop("checked", model.permalink_structure === preset.value)
                                            .on(
                                              "change",
                                              SettingsMessage.UpdatedField({
                                                field: "permalink_structure",
                                                value: preset.value
                                              })
                                            ),
                                          h.span.class("w-[128px] font-medium text-[#1d2327]").children(preset.label),
                                          h.code
                                            .class(
                                              "rounded-[2px] bg-[#dcdcde]/70 px-[6px] py-[2px] font-[var(--font-editor-mono)] text-[12px] text-[#3c434a]"
                                            )
                                            .children(preset.value || "/?p=123")
                                        )
                                    ),
                                    h.div.class("pt-[6px]").children(
                                      h.span
                                        .class("mb-[4px] block text-[13px] font-medium text-[#3c434a]")
                                        .children("Custom Structure"),
                                      WpInput(h, {
                                        type: "text",
                                        size: "regular",
                                        mono: true,
                                        value: model.permalink_structure,
                                        onUpdate: ({ value }) =>
                                          SettingsMessage.UpdatedField({
                                            field: "permalink_structure",
                                            value
                                          })
                                      })
                                    )
                                  )
                                })
                              ]
                            : [])
                        ]
                      }),

                  WpSubmitRow(h).children(
                    WpButton(h, {
                      type: "submit",
                      id: "save-settings-btn",
                      variant: "primary",
                      loading: model.saving
                    }).children(model.saving ? "Saving…" : "Save Changes")
                  )
                )
        )
      }
    })
  }
})

export const SettingsPage = SettingsPageBase.pipe(
  Component.provide(LoadSettingsCommand.layer),
  Component.provide(SaveSettingsCommand.layer)
)

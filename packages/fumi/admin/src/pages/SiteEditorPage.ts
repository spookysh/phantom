import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import {
  ChevronLeft,
  Compass,
  ExternalLink,
  FileText,
  Layers,
  LayoutTemplate,
  Loader2,
  Monitor,
  Palette,
  RefreshCw,
  Save,
  Smartphone,
  Tablet
} from "lucide"
import { cn } from "~/lib/cn"
import { wpApi } from "~/lib/wp-api"
import { extractDisplayText, extractRendered, typedJson, type WpTemplate } from "~/lib/wp-types"
import { SessionProvider } from "~/providers/SessionProvider"
import {
  GlobalStylesQuery,
  GlobalStylesTag,
  NavigationsListQuery,
  NavigationTag,
  PostsListQuery,
  TemplatePartsListQuery,
  TemplatesListQuery,
  TemplatesTag
} from "~/queries"
import { AdminNavigation } from "~/routes"
import { Icon, RocketGhostMark } from "~/ui/icons"
import { ToastProvider, toastError, toastSuccess } from "~/ui/toaster"
import { wpStyles } from "~/ui/wp-styles"

type SiteEditorSection = "design" | "navigation" | "styles" | "pages" | "templates" | "parts"

const SiteEditorModel = Schema.Struct({
  section: Schema.Literals(["design", "navigation", "styles", "pages", "templates", "parts"]),
  viewport: Schema.Literals(["desktop", "tablet", "mobile"]),
  iframeKey: Schema.Number,

  // Active template / template part editor
  editingTemplate: Schema.NullOr(typedJson<WpTemplate>()),
  editingTemplateKind: Schema.Literals(["template", "part"]),
  templateContent: Schema.String,
  savingTemplate: Schema.Boolean,

  // Global styles editing (wp_global_styles)
  bgColor: Schema.String,
  textColor: Schema.String,
  linkColor: Schema.String,
  accentColor: Schema.String,
  fontFamily: Schema.String,
  fontSize: Schema.String,
  stylesInitialized: Schema.Boolean,
  savingStyles: Schema.Boolean,

  // Navigation editing
  editingNavId: Schema.NullOr(Schema.Number),
  navContent: Schema.String,
  savingNav: Schema.Boolean
})

const SiteEditorMessage = UiSchema.TaggedEnum({
  SelectedSection: { section: Schema.Literals(["design", "navigation", "styles", "pages", "templates", "parts"]) },
  SetViewport: { viewport: Schema.Literals(["desktop", "tablet", "mobile"]) },
  ReloadedPreview: {},

  // Template / Template Part editor
  OpenedTemplate: { template: typedJson<WpTemplate>(), kind: Schema.Literals(["template", "part"]) },
  ClosedTemplate: {},
  UpdatedTemplateContent: { value: Schema.String },
  SavedTemplate: {},
  SucceededSaveTemplate: { label: Schema.String },

  // Global Styles editor
  UpdatedBgColor: { value: Schema.String },
  UpdatedTextColor: { value: Schema.String },
  UpdatedLinkColor: { value: Schema.String },
  UpdatedAccentColor: { value: Schema.String },
  UpdatedFontFamily: { value: Schema.String },
  UpdatedFontSize: { value: Schema.String },
  AppliedStylePreset: {
    bg: Schema.String,
    text: Schema.String,
    link: Schema.String,
    accent: Schema.String,
    font: Schema.String
  },
  SavedGlobalStyles: {},
  SucceededSaveStyles: {},

  // Navigation editor
  OpenedNav: { id: Schema.Number, content: Schema.String },
  UpdatedNavContent: { value: Schema.String },
  SavedNav: {},
  SucceededSaveNav: {},

  FailedAction: { message: Schema.String },
  ClickedOpenPage: { id: Schema.Number },
  ClickedBackToAdmin: {}
})

class SaveTemplateCommand extends Command.Service<SaveTemplateCommand>()("siteEditor/SaveTemplate", {
  args: {
    id: Schema.String,
    kind: Schema.Literals(["template", "part"]),
    content: Schema.String,
    title: Schema.String
  },
  success: SiteEditorMessage,
  mode: "queue",
  invalidates: () => [TemplatesTag]
}) {
  static readonly layer = this.toLayer(({ id, kind, content, title }) => {
    const req =
      kind === "part"
        ? wpApi.updateTemplatePart(id, { content, title })
        : wpApi.updateTemplate(id, { content, title })
    return req.pipe(
      Effect.match({
        onSuccess: () => SiteEditorMessage.SucceededSaveTemplate({ label: title || id }),
        onFailure: (err) => SiteEditorMessage.FailedAction({ message: err.message })
      })
    )
  })
}

class SaveGlobalStylesCommand extends Command.Service<SaveGlobalStylesCommand>()(
  "siteEditor/SaveGlobalStyles",
  {
    args: {
      id: Schema.String,
      bgColor: Schema.String,
      textColor: Schema.String,
      linkColor: Schema.String,
      accentColor: Schema.String,
      fontFamily: Schema.String,
      fontSize: Schema.String
    },
    success: SiteEditorMessage,
    mode: "queue",
    invalidates: () => [GlobalStylesTag]
  }
) {
  static readonly layer = this.toLayer((args) =>
    wpApi
      .updateGlobalStyles(args.id, {
        settings: {
          color: {
            palette: {
              user: [
                { slug: "base", name: "Base", color: args.bgColor },
                { slug: "contrast", name: "Contrast", color: args.textColor },
                { slug: "accent-1", name: "Accent", color: args.accentColor }
              ]
            }
          }
        },
        styles: {
          color: {
            background: args.bgColor,
            text: args.textColor
          },
          typography: {
            fontFamily: args.fontFamily,
            fontSize: args.fontSize
          },
          elements: {
            link: {
              color: {
                text: args.linkColor
              }
            }
          }
        }
      })
      .pipe(
        Effect.match({
          onSuccess: () => SiteEditorMessage.SucceededSaveStyles(),
          onFailure: (err) => SiteEditorMessage.FailedAction({ message: err.message })
        })
      )
  )
}

class SaveNavigationCommand extends Command.Service<SaveNavigationCommand>()(
  "siteEditor/SaveNavigation",
  {
    args: { id: Schema.NullOr(Schema.Number), content: Schema.String },
    success: SiteEditorMessage,
    mode: "queue",
    invalidates: () => [NavigationTag]
  }
) {
  static readonly layer = this.toLayer(({ id, content }) => {
    const req =
      id !== null
        ? wpApi.updateNavigation(id, { content })
        : wpApi.createNavigation({ title: "Primary Navigation", content })
    return req.pipe(
      Effect.match({
        onSuccess: () => SiteEditorMessage.SucceededSaveNav(),
        onFailure: (err) => SiteEditorMessage.FailedAction({ message: err.message })
      })
    )
  })
}

const STYLE_PRESETS = [
  {
    name: "Editorial Light",
    bg: "#ffffff",
    text: "#111111",
    link: "#2271b1",
    accent: "#ffee58",
    font: "Georgia, serif"
  },
  {
    name: "Warm Paper",
    bg: "#faf8f5",
    text: "#1c1917",
    link: "#9a3412",
    accent: "#d97706",
    font: "Georgia, serif"
  },
  {
    name: "Evening Dark",
    bg: "#111318",
    text: "#f3f4f6",
    link: "#72aee6",
    accent: "#38bdf8",
    font: "system-ui, sans-serif"
  },
  {
    name: "Swiss Clean",
    bg: "#f8fafc",
    text: "#0f172a",
    link: "#2563eb",
    accent: "#1d4ed8",
    font: "system-ui, sans-serif"
  }
] as const

const SiteEditorPageBase = Html.component({
  name: "SiteEditorPage",
  props: Schema.Struct({}),
  model: SiteEditorModel,
  message: SiteEditorMessage,
  reads: { session: SessionProvider },
  queries: {
    templates: {
      query: TemplatesListQuery,
      args: () => ({})
    },
    templateParts: {
      query: TemplatePartsListQuery,
      args: () => ({})
    },
    pages: {
      query: PostsListQuery,
      args: () => ({ postType: "page" as const, status: "any", perPage: 30 })
    },
    navigations: {
      query: NavigationsListQuery,
      args: () => ({})
    },
    globalStyles: {
      query: GlobalStylesQuery,
      args: () => ({
        themeSlug: "twentytwentyfive"
      })
    }
  }
}).make({
  init: () => ({
    section: "design" as const,
    viewport: "desktop" as const,
    iframeKey: 1,
    editingTemplate: null,
    editingTemplateKind: "template" as const,
    templateContent: "",
    savingTemplate: false,
    bgColor: "#ffffff",
    textColor: "#111111",
    linkColor: "#2271b1",
    accentColor: "#2271b1",
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "1.05rem",
    stylesInitialized: false,
    savingStyles: false,
    editingNavId: null,
    navContent:
      '<!-- wp:navigation-link {"label":"Home","url":"/"} /-->\n<!-- wp:navigation-link {"label":"Sample Page","url":"/sample-page/"} /-->',
    savingNav: false
  }),

  update: {
    SelectedSection: ($, { section }) => $.evolve({ section, editingTemplate: null }),
    SetViewport: ($, { viewport }) => $.evolve({ viewport }),
    ReloadedPreview: ($) => $.evolve({ iframeKey: (n) => n + 1 }),

    OpenedTemplate: ($, { template, kind }) =>
      $.evolve({
        editingTemplate: template,
        editingTemplateKind: kind,
        templateContent: extractRendered(template.content)
      }),
    ClosedTemplate: ($) => $.evolve({ editingTemplate: null }),
    UpdatedTemplateContent: ($, { value }) => $.evolve({ templateContent: value }),
    SavedTemplate: ($) => {
      const tpl = $.model.editingTemplate
      if (!tpl || $.model.savingTemplate) return $.model
      return $.evolve({ savingTemplate: true }).run(
        SaveTemplateCommand.make({
          id: tpl.id,
          kind: $.model.editingTemplateKind,
          content: $.model.templateContent,
          title: extractDisplayText(tpl.title) || tpl.slug
        })
      )
    },
    SucceededSaveTemplate: ($, { label }) =>
      $.evolve({ savingTemplate: false, iframeKey: (n) => n + 1 }).send(
        ToastProvider,
        toastSuccess(`Saved "${label}".`)
      ),

    UpdatedBgColor: ($, { value }) => $.evolve({ bgColor: value }),
    UpdatedTextColor: ($, { value }) => $.evolve({ textColor: value }),
    UpdatedLinkColor: ($, { value }) => $.evolve({ linkColor: value }),
    UpdatedAccentColor: ($, { value }) => $.evolve({ accentColor: value }),
    UpdatedFontFamily: ($, { value }) => $.evolve({ fontFamily: value }),
    UpdatedFontSize: ($, { value }) => $.evolve({ fontSize: value }),
    AppliedStylePreset: ($, { bg, text, link, accent, font }) =>
      $.evolve({
        bgColor: bg,
        textColor: text,
        linkColor: link,
        accentColor: accent,
        fontFamily: font
      }),
    SavedGlobalStyles: ($) => {
      if ($.model.savingStyles) return $.model
      const gs = $.queries.globalStyles._tag === "Success" ? $.queries.globalStyles.value : null
      const id = gs ? String(gs.id) : "1"
      return $.evolve({ savingStyles: true }).run(
        SaveGlobalStylesCommand.make({
          id,
          bgColor: $.model.bgColor,
          textColor: $.model.textColor,
          linkColor: $.model.linkColor,
          accentColor: $.model.accentColor,
          fontFamily: $.model.fontFamily,
          fontSize: $.model.fontSize
        })
      )
    },
    SucceededSaveStyles: ($) =>
      $.evolve({ savingStyles: false, iframeKey: (n) => n + 1 }).send(
        ToastProvider,
        toastSuccess("Global Styles saved and applied to site.")
      ),

    OpenedNav: ($, { id, content }) => $.evolve({ editingNavId: id, navContent: content }),
    UpdatedNavContent: ($, { value }) => $.evolve({ navContent: value }),
    SavedNav: ($) => {
      if ($.model.savingNav) return $.model
      return $.evolve({ savingNav: true }).run(
        SaveNavigationCommand.make({
          id: $.model.editingNavId,
          content: $.model.navContent
        })
      )
    },
    SucceededSaveNav: ($) =>
      $.evolve({ savingNav: false, iframeKey: (n) => n + 1 }).send(
        ToastProvider,
        toastSuccess("Navigation saved.")
      ),

    FailedAction: ($, { message }) =>
      $.evolve({ savingTemplate: false, savingStyles: false, savingNav: false }).send(
        ToastProvider,
        toastError(message)
      ),
    ClickedOpenPage: ($, { id }) =>
      $.run(
        AdminNavigation.PostEdit.push({ search: { post: String(id), action: "edit" } }).pipe(
          Command.asNoop
        )
      ),
    ClickedBackToAdmin: ($) =>
      $.run(AdminNavigation.DashboardSlash.push().pipe(Command.asNoop))
  },

  view: (h, model) => {
    const siteTitle = h.reads.session.status?.siteTitle || "Spooky"
    const activeTheme = h.reads.session.status?.activeTheme || "twentytwentyfive"
    const templates = h.queries.templates._tag === "Success" ? h.queries.templates.value : []
    const parts = h.queries.templateParts._tag === "Success" ? h.queries.templateParts.value : []
    const pages = h.queries.pages._tag === "Success" ? h.queries.pages.value.items : []
    const navs = h.queries.navigations._tag === "Success" ? h.queries.navigations.value : []

    const navMenuItems: ReadonlyArray<{
      readonly id: SiteEditorSection
      readonly label: string
      readonly icon: typeof Compass
    }> = [
      { id: "navigation", label: "Navigation", icon: Compass },
      { id: "styles", label: "Styles", icon: Palette },
      { id: "pages", label: "Pages", icon: FileText },
      { id: "templates", label: "Templates", icon: LayoutTemplate },
      { id: "parts", label: "Patterns & Parts", icon: Layers }
    ]

    const frameWidthClass =
      model.viewport === "mobile"
        ? "w-[390px]"
        : model.viewport === "tablet"
          ? "w-[780px]"
          : "w-full"

    return h.div.class("flex h-screen overflow-hidden bg-[#1e1e1e] text-[#f0f0f1]").children(
      // Left Dark Site Editor Navigator Rail (300px)
      h.aside.class("flex w-[300px] shrink-0 flex-col border-r border-[#2f2f2f] bg-[#1e1e1e]").children(
        // Top Site Header (60px Rocket Ghost back button)
        h.div.class("flex h-[60px] items-center gap-[12px] border-b border-[#2f2f2f] pr-[16px]").children(
          h.button
            .attrs({ type: "button", title: "Back to Dashboard", id: "site-editor-back" })
            .on("click", SiteEditorMessage.ClickedBackToAdmin())
            .class("flex h-[60px] w-[60px] shrink-0 items-center justify-center bg-[#1e1e1e] text-white hover:bg-[#2271b1]")
            .children(RocketGhostMark(h, { class: "h-[28px] w-[28px]", inverted: true })),
          h.div.class("min-w-0 flex-1").children(
            h.div.class("truncate text-[14px] font-semibold text-white").children(siteTitle),
            h.div.class("truncate text-[11.5px] text-[#a7aaad]").children(`Theme: ${activeTheme}`)
          )
        ),

        // Navigator Body
        h.div.class("flex-1 overflow-y-auto p-4").children(
          model.section === "design"
            ? h.div.class("space-y-1").children(
                h.div.class("mb-3 px-2 text-[20px] font-normal text-white").children("Design"),
                ...navMenuItems.map((item) =>
                  h.button
                    .key(item.id)
                    .attrs({ type: "button", "data-site-editor-nav": item.id })
                    .on("click", SiteEditorMessage.SelectedSection({ section: item.id }))
                    .class(
                      "flex w-full items-center gap-3 rounded px-3 py-2.5 text-left text-[13.5px] text-[#e0e0e0] hover:bg-[#2c3338] hover:text-white"
                    )
                    .children(
                      Icon(h, item.icon, { class: "h-4.5 w-4.5 text-[#a7aaad]" }),
                      h.span(item.label)
                    )
                )
              )
            : h.div.class("space-y-4").children(
                h.button
                  .attrs({ type: "button" })
                  .on("click", SiteEditorMessage.SelectedSection({ section: "design" }))
                  .class("inline-flex items-center gap-1.5 text-[12.5px] text-[#a7aaad] hover:text-white")
                  .children(Icon(h, ChevronLeft, { class: "h-4 w-4" }), h.span("Design")),

                // Navigation Section
                model.section === "navigation" &&
                  h.div.class("space-y-3").children(
                    h.h2.class("m-0 text-[18px] font-normal text-white").children("Navigation"),
                    navs.length > 0 &&
                      h.div.class("space-y-1").children(
                        navs.map((nav) =>
                          h.button
                            .key(String(nav.id))
                            .attrs({ type: "button" })
                            .on(
                              "click",
                              SiteEditorMessage.OpenedNav({
                                id: nav.id,
                                content: extractRendered(nav.content)
                              })
                            )
                            .class(
                              cn(
                                "w-full rounded px-3 py-2 text-left text-[13px]",
                                model.editingNavId === nav.id
                                  ? "bg-[#2271b1] text-white"
                                  : "bg-[#2c3338] text-[#e0e0e0] hover:bg-[#3c434a]"
                              )
                            )
                            .children(extractDisplayText(nav.title) || `Menu #${nav.id}`)
                        )
                      ),
                    h.label.class("block").children(
                      h.span.class("mb-1 block text-[12px] text-[#a7aaad]").children("Navigation Block Markup"),
                      h.textarea
                        .attrs({ rows: "8" })
                        .prop("value", model.navContent)
                        .on("input", ({ value }) => SiteEditorMessage.UpdatedNavContent({ value }))
                        .class("w-full rounded border border-[#3c434a] bg-[#14171a] p-2.5 font-mono text-[12px] text-[#f0f0f1] outline-none")
                    ),
                    h.button
                      .attrs({ type: "button" })
                      .prop("disabled", model.savingNav)
                      .on("click", SiteEditorMessage.SavedNav())
                      .class(`${wpStyles.buttonPrimary} w-full`)
                      .children(model.savingNav ? "Saving…" : "Save Navigation")
                  ),

                // Global Styles Section
                model.section === "styles" &&
                  h.div.class("space-y-4").children(
                    h.h2.class("m-0 text-[18px] font-normal text-white").children("Styles"),
                    h.div.class("space-y-2").children(
                      h.div.class("text-[11.5px] font-semibold uppercase tracking-wide text-[#a7aaad]").children(
                        "Style Variations"
                      ),
                      h.div.class("grid grid-cols-2 gap-2").children(
                        STYLE_PRESETS.map((preset) =>
                          h.button
                            .key(preset.name)
                            .attrs({ type: "button" })
                            .on(
                              "click",
                              SiteEditorMessage.AppliedStylePreset({
                                bg: preset.bg,
                                text: preset.text,
                                link: preset.link,
                                accent: preset.accent,
                                font: preset.font
                              })
                            )
                            .class("rounded border border-[#3c434a] bg-[#2c3338] p-2 text-left hover:border-[#72aee6]")
                            .children(
                              h.div.class("mb-1.5 flex items-center gap-1").children(
                                h.span.attr("style", `background:${preset.bg}`).class("h-4 w-4 rounded-full border border-white/25"),
                                h.span.attr("style", `background:${preset.text}`).class("h-4 w-4 rounded-full border border-white/25"),
                                h.span.attr("style", `background:${preset.link}`).class("h-4 w-4 rounded-full border border-white/25")
                              ),
                              h.div.class("text-[12px] font-medium text-white").children(preset.name)
                            )
                        )
                      )
                    ),

                    h.div.class("space-y-2.5 border-t border-[#2f2f2f] pt-3").children(
                      h.div.class("text-[11.5px] font-semibold uppercase tracking-wide text-[#a7aaad]").children(
                        "Colors & Typography"
                      ),
                      ...[
                        { label: "Background", val: model.bgColor, msg: (v: string) => SiteEditorMessage.UpdatedBgColor({ value: v }) },
                        { label: "Text", val: model.textColor, msg: (v: string) => SiteEditorMessage.UpdatedTextColor({ value: v }) },
                        { label: "Link", val: model.linkColor, msg: (v: string) => SiteEditorMessage.UpdatedLinkColor({ value: v }) },
                        { label: "Accent", val: model.accentColor, msg: (v: string) => SiteEditorMessage.UpdatedAccentColor({ value: v }) }
                      ].map((row) =>
                        h.label.key(row.label).class("flex items-center justify-between gap-2 text-[12.5px]").children(
                          h.span.class("text-[#e0e0e0]").children(row.label),
                          h.div.class("flex items-center gap-1.5").children(
                            h.input
                              .attrs({ type: "color" })
                              .prop("value", row.val)
                              .on("input", ({ value }) => row.msg(value))
                              .class("h-7 w-8 cursor-pointer rounded border border-[#3c434a] bg-transparent"),
                            h.input
                              .attrs({ type: "text" })
                              .prop("value", row.val)
                              .on("input", ({ value }) => row.msg(value))
                              .class("w-20 rounded border border-[#3c434a] bg-[#14171a] px-2 py-1 font-mono text-[11.5px] text-white")
                          )
                        )
                      ),
                      h.label.class("block").children(
                        h.span.class("mb-1 block text-[12px] text-[#a7aaad]").children("Font Family"),
                        h.select
                          .prop("value", model.fontFamily)
                          .on("change", ({ value }) => SiteEditorMessage.UpdatedFontFamily({ value }))
                          .class("w-full rounded border border-[#3c434a] bg-[#14171a] px-2.5 py-1.5 text-[12.5px] text-white")
                          .children(
                            h.option.attrs({ value: "system-ui, -apple-system, sans-serif" }).children("System Sans"),
                            h.option.attrs({ value: "Georgia, serif" }).children("Editorial Serif"),
                            h.option.attrs({ value: "ui-monospace, monospace" }).children("Monospace")
                          )
                      ),
                      h.label.class("block").children(
                        h.span.class("mb-1 block text-[12px] text-[#a7aaad]").children("Base Font Size"),
                        h.input
                          .attrs({ type: "text" })
                          .prop("value", model.fontSize)
                          .on("input", ({ value }) => SiteEditorMessage.UpdatedFontSize({ value }))
                          .class("w-full rounded border border-[#3c434a] bg-[#14171a] px-2.5 py-1.5 text-[12.5px] text-white")
                      )
                    ),

                    h.button
                      .attrs({ type: "button", id: "save-global-styles-btn" })
                      .prop("disabled", model.savingStyles)
                      .on("click", SiteEditorMessage.SavedGlobalStyles())
                      .class(`${wpStyles.buttonPrimary} w-full`)
                      .children(
                        model.savingStyles && Icon(h, Loader2, { class: "h-3.5 w-3.5 animate-spin" }),
                        h.span(model.savingStyles ? "Saving Styles…" : "Save Global Styles")
                      )
                  ),

                // Pages Section
                model.section === "pages" &&
                  h.div.class("space-y-2").children(
                    h.h2.class("m-0 text-[18px] font-normal text-white").children("Pages"),
                    pages.length === 0
                      ? h.p.class("text-[12.5px] text-[#a7aaad]").children("No pages found.")
                      : pages.map((p) =>
                          h.button
                            .key(String(p.id))
                            .attrs({ type: "button" })
                            .on("click", SiteEditorMessage.ClickedOpenPage({ id: p.id }))
                            .class("flex w-full items-center justify-between rounded bg-[#2c3338] px-3 py-2 text-left text-[13px] text-white hover:bg-[#3c434a]")
                            .children(
                              h.span.class("truncate").children(extractDisplayText(p.title) || "(no title)"),
                              h.span.class("text-[11px] text-[#a7aaad]").children(p.status)
                            )
                        )
                  ),

                // Templates Section
                model.section === "templates" &&
                  h.div.class("space-y-2").children(
                    h.h2.class("m-0 text-[18px] font-normal text-white").children("Templates"),
                    templates.length === 0
                      ? h.p.class("text-[12.5px] text-[#a7aaad]").children("Loading templates…")
                      : templates.map((tpl) =>
                          h.button
                            .key(tpl.id)
                            .attrs({ type: "button", "data-template-slug": tpl.slug })
                            .on("click", SiteEditorMessage.OpenedTemplate({ template: tpl, kind: "template" }))
                            .class(
                              cn(
                                "block w-full rounded px-3 py-2 text-left",
                                model.editingTemplate?.id === tpl.id
                                  ? "bg-[#2271b1] text-white"
                                  : "bg-[#2c3338] text-[#f0f0f1] hover:bg-[#3c434a]"
                              )
                            )
                            .children(
                              h.div.class("text-[13px] font-medium").children(extractDisplayText(tpl.title) || tpl.slug),
                              h.div.class("text-[11px] opacity-75").children(tpl.slug)
                            )
                        )
                  ),

                // Template Parts Section
                model.section === "parts" &&
                  h.div.class("space-y-2").children(
                    h.h2.class("m-0 text-[18px] font-normal text-white").children("Template Parts"),
                    parts.length === 0
                      ? h.p.class("text-[12.5px] text-[#a7aaad]").children("No template parts found.")
                      : parts.map((part) =>
                          h.button
                            .key(part.id)
                            .attrs({ type: "button", "data-template-part": part.slug })
                            .on("click", SiteEditorMessage.OpenedTemplate({ template: part, kind: "part" }))
                            .class(
                              cn(
                                "block w-full rounded px-3 py-2 text-left",
                                model.editingTemplate?.id === part.id
                                  ? "bg-[#2271b1] text-white"
                                  : "bg-[#2c3338] text-[#f0f0f1] hover:bg-[#3c434a]"
                              )
                            )
                            .children(
                              h.div.class("text-[13px] font-medium").children(extractDisplayText(part.title) || part.slug),
                              h.div.class("text-[11px] opacity-75").children(part.area || part.slug)
                            )
                        )
                  )
              )
        )
      ),

      // Right Pane: Live Preview Iframe OR Template Block Markup Editor
      h.main.class("flex min-w-0 flex-1 flex-col bg-[#2f2f2f]").children(
        // Top preview toolbar
        h.div.class("flex h-14 shrink-0 items-center justify-between border-b border-[#3c434a] bg-[#1e1e1e] px-4").children(
          h.div.class("text-[13px] font-medium text-white").children(
            model.editingTemplate
              ? `Editing ${model.editingTemplateKind === "part" ? "Template Part" : "Template"}: ${extractDisplayText(model.editingTemplate.title) || model.editingTemplate.slug}`
              : "Live Site Preview"
          ),
          h.div.class("flex items-center gap-2").children(
            !model.editingTemplate &&
              h.div.class("flex items-center rounded border border-[#3c434a] bg-[#14171a] p-0.5").children(
                (
                  [
                    { id: "desktop" as const, icon: Monitor, label: "Desktop" },
                    { id: "tablet" as const, icon: Tablet, label: "Tablet" },
                    { id: "mobile" as const, icon: Smartphone, label: "Mobile" }
                  ] as const
                ).map((vp) =>
                  h.button
                    .key(vp.id)
                    .attrs({ type: "button", title: vp.label })
                    .on("click", SiteEditorMessage.SetViewport({ viewport: vp.id }))
                    .class(
                      cn(
                        "rounded p-1.5",
                        model.viewport === vp.id
                          ? "bg-[#2271b1] text-white"
                          : "text-[#a7aaad] hover:text-white"
                      )
                    )
                    .children(Icon(h, vp.icon, { class: "h-4 w-4" }))
                )
              ),
            model.editingTemplate
              ? [
                  h.button
                    .attrs({ type: "button" })
                    .on("click", SiteEditorMessage.ClosedTemplate())
                    .class(wpStyles.button)
                    .children("Preview"),
                  h.button
                    .attrs({ type: "button" })
                    .prop("disabled", model.savingTemplate)
                    .on("click", SiteEditorMessage.SavedTemplate())
                    .class(wpStyles.buttonPrimary)
                    .children(
                      Icon(h, Save, { class: "h-3.5 w-3.5" }),
                      h.span(model.savingTemplate ? "Saving…" : "Save Template")
                    )
                ]
              : [
                  h.button
                    .attrs({ type: "button", title: "Reload preview" })
                    .on("click", SiteEditorMessage.ReloadedPreview())
                    .class("rounded p-1.5 text-[#a7aaad] hover:bg-[#2c3338] hover:text-white")
                    .children(Icon(h, RefreshCw, { class: "h-4 w-4" })),
                  h.a
                    .attrs({ href: "/", target: "_blank", rel: "noopener" })
                    .class("inline-flex items-center gap-1.5 rounded bg-[#2c3338] px-3 py-1.5 text-[12.5px] text-white no-underline hover:bg-[#3c434a]")
                    .children(h.span("View Site"), Icon(h, ExternalLink, { class: "h-3.5 w-3.5" }))
                ]
          )
        ),

        // Body
        model.editingTemplate
          ? h.div.class("flex flex-1 flex-col bg-white p-6 text-[#1d2327]").children(
              h.div.class("mb-2 flex items-center justify-between").children(
                h.span.class("text-[13px] font-semibold text-[#1d2327]").children(
                  `Block Template HTML (${model.editingTemplate.id})`
                ),
                h.span.class("text-[12px] text-[#646970]").children(
                  "Edits are stored as a wp_template override in Content Store."
                )
              ),
              h.textarea
                .attrs({ id: "site-editor-template-code" })
                .prop("value", model.templateContent)
                .on("input", ({ value }) => SiteEditorMessage.UpdatedTemplateContent({ value }))
                .class("flex-1 w-full rounded border border-[#c3c4c7] bg-[#fafafa] p-4 font-mono text-[13px] leading-relaxed text-[#1d2327] outline-none")
            )
          : h.div.class("flex flex-1 items-stretch justify-center overflow-auto p-5").children(
              h.div
                .class(
                  cn(
                    "h-full overflow-hidden rounded-[6px] bg-white shadow-2xl transition-[width] duration-200",
                    frameWidthClass
                  )
                )
                .children(
                  h.iframe
                    .key(String(model.iframeKey))
                    .attrs({
                      src: `/?preview_rev=${model.iframeKey}`,
                      title: "Live Site Preview"
                    })
                    .class("h-full w-full border-0")
                )
            )
      )
    )
  }
})

export const SiteEditorPage = SiteEditorPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      SaveTemplateCommand.layer,
      SaveGlobalStylesCommand.layer,
      SaveNavigationCommand.layer
    )
  )
)

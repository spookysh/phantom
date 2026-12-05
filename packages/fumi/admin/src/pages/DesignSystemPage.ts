import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { Layers, Palette, Plus, Settings, Sparkles } from "lucide"
import { WpButton } from "#ui/button"
import { WpDialog } from "#ui/dialog"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon, RocketGhostMark } from "#ui/icons"
import { WpCheckbox, WpInput, WpSelect, WpTextarea } from "#ui/input"
import {
  WpListTable,
  WpRowActions,
  WpSearchBox,
  WpSubsubsub,
  WpTablenav,
  wpListTableClasses
} from "#ui/list-table"
import { WpBadge, WpNotice, WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { WpNavTabs } from "#ui/tabs"
import { ToastProvider, toastInfo, toastSuccess } from "#ui/toaster"
import { wpTokens } from "#ui/tokens"
import { WpAdminShell } from "~/components/WpAdminShell"

const DesignSystemModel = Schema.Struct({
  activeTab: Schema.Literals(["overview", "forms", "tables"]),
  inspectorTab: Schema.Literals(["block", "styles"]),
  dialogOpen: Schema.Boolean,
  loadingDemo: Schema.Boolean,
  noticeDismissed: Schema.Boolean,
  siteTitle: Schema.String,
  postsPerPage: Schema.String,
  bio: Schema.String,
  role: Schema.String,
  checked: Schema.Boolean,
  statusFilter: Schema.Literals(["all", "publish", "draft"]),
  search: Schema.String,
  bulkAction: Schema.String,
  selectedIds: Schema.Array(Schema.Number)
})

const DesignSystemMessage = UiSchema.TaggedEnum({
  SetTab: { tab: Schema.Literals(["overview", "forms", "tables"]) },
  SetInspectorTab: { tab: Schema.Literals(["block", "styles"]) },
  OpenedDialog: {},
  ClosedDialog: {},
  ToggledLoadingDemo: {},
  DismissedNotice: {},
  RestoredNotice: {},
  UpdatedSiteTitle: { value: Schema.String },
  UpdatedPostsPerPage: { value: Schema.String },
  UpdatedBio: { value: Schema.String },
  UpdatedRole: { value: Schema.String },
  ToggledChecked: { checked: Schema.Boolean },
  SubmittedDemoForm: {},
  SetStatusFilter: { status: Schema.Literals(["all", "publish", "draft"]) },
  UpdatedSearch: { value: Schema.String },
  ChangedBulkAction: { value: Schema.String },
  AppliedBulk: {},
  ToggledRow: { id: Schema.Number, checked: Schema.Boolean },
  ToggledAllRows: { checked: Schema.Boolean },
  TriggeredToast: { text: Schema.String }
})

const DEMO_ROWS = [
  { id: 1, title: "Running WordPress 7.1.5 Block Themes with Fumi CMS", status: "publish", shard: "Content Store", date: "2026-12-05 03:10" },
  { id: 2, title: "Zero-PHP Block Theme Compiler Architecture", status: "publish", shard: "Search Port", date: "2026-12-04 19:45" },
  { id: 3, title: "Draft: Port-Backed Comments Storage Deep Dive", status: "draft", shard: "Comments Port", date: "2026-12-04 14:20" }
] as const

const COLOR_SWATCHES = [
  { name: "Canvas", hex: wpTokens.colors.canvas },
  { name: "Surface", hex: wpTokens.colors.surface },
  { name: "Chrome", hex: wpTokens.colors.chrome },
  { name: "WP Blue", hex: wpTokens.colors.blue },
  { name: "WP Blue Hover", hex: wpTokens.colors.blueHover },
  { name: "Success", hex: wpTokens.colors.success },
  { name: "Warning", hex: wpTokens.colors.warning },
  { name: "Danger", hex: wpTokens.colors.danger }
] as const

export const DesignSystemPage = Html.component({
  name: "DesignSystemPage",
  props: Schema.Struct({}),
  model: DesignSystemModel,
  message: DesignSystemMessage
}).make({
  init: () => ({
    activeTab: "overview" as const,
    inspectorTab: "block" as const,
    dialogOpen: false,
    loadingDemo: false,
    noticeDismissed: false,
    siteTitle: "Spooky Edge Journal",
    postsPerPage: "10",
    bio: "Typed @effect/ui + @effect/ui-kit components mirroring upstream WordPress 7.1.5 wp-admin.",
    role: "administrator",
    checked: true,
    statusFilter: "all" as const,
    search: "",
    bulkAction: "",
    selectedIds: [1]
  }),
  update: {
    SetTab: ($, { tab }) => $.evolve({ activeTab: tab }),
    SetInspectorTab: ($, { tab }) => $.evolve({ inspectorTab: tab }),
    OpenedDialog: ($) => $.evolve({ dialogOpen: true }),
    ClosedDialog: ($) => $.evolve({ dialogOpen: false }),
    ToggledLoadingDemo: ($) => $.evolve({ loadingDemo: (v) => !v }),
    DismissedNotice: ($) => $.evolve({ noticeDismissed: true }),
    RestoredNotice: ($) => $.evolve({ noticeDismissed: false }),
    UpdatedSiteTitle: ($, { value }) => $.evolve({ siteTitle: value }),
    UpdatedPostsPerPage: ($, { value }) => $.evolve({ postsPerPage: value }),
    UpdatedBio: ($, { value }) => $.evolve({ bio: value }),
    UpdatedRole: ($, { value }) => $.evolve({ role: value }),
    ToggledChecked: ($, { checked }) => $.evolve({ checked }),
    SubmittedDemoForm: ($) =>
      $.send(ToastProvider, toastSuccess(`Saved demo form for "${$.model.siteTitle}".`)),
    SetStatusFilter: ($, { status }) => $.evolve({ statusFilter: status }),
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    ChangedBulkAction: ($, { value }) => $.evolve({ bulkAction: value }),
    AppliedBulk: ($) =>
      $.send(
        ToastProvider,
        toastInfo(
          `Applied "${$.model.bulkAction || "none"}" to ${$.model.selectedIds.length} selected row(s).`
        )
      ),
    ToggledRow: ($, { id, checked }) =>
      $.evolve({
        selectedIds: checked
          ? $.model.selectedIds.includes(id)
            ? $.model.selectedIds
            : [...$.model.selectedIds, id]
          : $.model.selectedIds.filter((x) => x !== id)
      }),
    ToggledAllRows: ($, { checked }) =>
      $.evolve({ selectedIds: checked ? DEMO_ROWS.map((r) => r.id) : [] }),
    TriggeredToast: ($, { text }) => $.send(ToastProvider, toastSuccess(text))
  },
  view: (h, model) => {
    const filteredRows = DEMO_ROWS.filter((r) => {
      if (model.statusFilter !== "all" && r.status !== model.statusFilter) return false
      if (model.search.trim() && !r.title.toLowerCase().includes(model.search.trim().toLowerCase())) {
        return false
      }
      return true
    })
    const allSelected =
      filteredRows.length > 0 && filteredRows.every((r) => model.selectedIds.includes(r.id))

    return WpAdminShell(h, {
      key: "shell-design-system",
      props: { activeSection: "tools", activePath: "tools:design-system" },
      slots: {
        main: h.div.attr("id", "wp-design-system-showcase").class("max-w-[1200px] space-y-[18px]").children(
          WpPageHeader(h, {
            title: "Design System",
            count: "7.1.5",
            action: {
              label: "Open WpDialog",
              id: "ds-open-dialog-btn",
              icon: Plus,
              onClick: DesignSystemMessage.OpenedDialog()
            },
            trailing: WpBadge(h, { tone: "shard", pill: true }).children("#ui/* · @effect/ui")
          }),

          // Classic .nav-tab-wrapper showcase
          WpNavTabs(h, {
            variant: "classic",
            ariaLabel: "Design system sections",
            items: [
              {
                key: "overview",
                label: "Brand, Buttons & Surfaces",
                active: model.activeTab === "overview",
                onClick: DesignSystemMessage.SetTab({ tab: "overview" })
              },
              {
                key: "forms",
                label: "Form Table & Inputs",
                active: model.activeTab === "forms",
                onClick: DesignSystemMessage.SetTab({ tab: "forms" })
              },
              {
                key: "tables",
                label: "List Table & Row Actions",
                active: model.activeTab === "tables",
                onClick: DesignSystemMessage.SetTab({ tab: "tables" })
              }
            ]
          }),

          // Brand Marks + Palette Postbox
          WpPostbox(h, {
            title: "Rocket Ghost Brand Marks & Tokens",
            icon: Palette,
            headerAction: WpBadge(h, { tone: "info", mono: true }).children("wpTokens"),
            bodyClass: "space-y-[16px] p-[16px]",
            body: [
              h.div.class("grid grid-cols-1 gap-[12px] sm:grid-cols-3").children(
                h.div.class("flex items-center gap-[12px] rounded-[2px] border border-[#c3c4c7] bg-[#f0f0f1] p-[14px]").children(
                  RocketGhostMark(h, { class: "h-[44px] w-[44px]", tone: "ink", label: "Rocket Ghost Ink" }),
                  h.div.children(
                    h.div.class("text-[13px] font-semibold text-[#1d2327]").children('tone="ink"'),
                    h.div.class("text-[12px] text-[#646970]").children("Light #f0f0f1 / #fff surfaces")
                  )
                ),
                h.div.class("flex items-center gap-[12px] rounded-[2px] border border-[#1d2327] bg-[#1d2327] p-[14px] text-white").children(
                  RocketGhostMark(h, { class: "h-[44px] w-[44px]", tone: "white", label: "Rocket Ghost White" }),
                  h.div.children(
                    h.div.class("text-[13px] font-semibold text-white").children('tone="white"'),
                    h.div.class("text-[12px] text-[#a7aaad]").children("Dark #1d2327 admin bar & hero")
                  )
                ),
                h.div.class("flex items-center gap-[12px] rounded-[2px] border border-[#c3c4c7] bg-white p-[14px]").children(
                  RocketGhostMark(h, { class: "h-[44px] w-[44px]", tone: "violet", label: "Rocket Ghost Violet" }),
                  h.div.children(
                    h.div.class("text-[13px] font-semibold text-[#1d2327]").children('tone="violet"'),
                    h.div.class("text-[12px] text-[#646970]").children("Spooky brand accent mark")
                  )
                )
              ),
              h.div.class("grid grid-cols-2 gap-[8px] sm:grid-cols-4 md:grid-cols-8").children(
                COLOR_SWATCHES.map((swatch) =>
                  h.div
                    .key(swatch.name)
                    .class("rounded-[2px] border border-[#dcdcde] bg-white p-[6px]")
                    .children(
                      h.div
                        .attr("style", `background-color:${swatch.hex}`)
                        .class("mb-[6px] h-[28px] w-full rounded-[2px] border border-black/10"),
                      h.div.class("truncate text-[11px] font-semibold text-[#1d2327]").children(swatch.name),
                      h.div.class("font-[var(--font-editor-mono)] text-[10.5px] text-[#646970]").children(swatch.hex)
                    )
                )
              )
            ]
          }),

          // Buttons, Badges & Notices Grid
          h.div.class("grid grid-cols-1 gap-[20px] lg:grid-cols-2").children(
            WpPostbox(h, {
              title: "Buttons & Inspector Tabs",
              icon: Sparkles,
              headerAction: WpButton(h, {
                variant: "secondary",
                size: "sm",
                onPress: DesignSystemMessage.ToggledLoadingDemo()
              }).children(model.loadingDemo ? "Stop Loading" : "Toggle Loading"),
              bodyClass: "space-y-[14px] p-[16px]",
              body: [
                h.div.class("flex flex-wrap items-center gap-[8px]").children(
                  WpButton(h, {
                    variant: "primary",
                    loading: model.loadingDemo,
                    onPress: DesignSystemMessage.TriggeredToast({ text: "Primary WpButton pressed." })
                  }).children("Primary"),
                  WpButton(h, {
                    variant: "secondary",
                    onPress: DesignSystemMessage.TriggeredToast({ text: "Secondary WpButton pressed." })
                  }).children("Secondary"),
                  WpButton(h, {
                    variant: "danger",
                    onPress: DesignSystemMessage.TriggeredToast({ text: "Danger WpButton pressed." })
                  }).children("Danger"),
                  WpButton(h, { variant: "title-action", onPress: DesignSystemMessage.OpenedDialog() }).children(
                    "Title Action"
                  ),
                  WpButton(h, {
                    variant: "link",
                    onPress: DesignSystemMessage.TriggeredToast({ text: "Link button pressed." })
                  }).children("Link Action"),
                  WpButton(h, {
                    variant: "icon",
                    ariaLabel: "Settings icon button",
                    onPress: DesignSystemMessage.TriggeredToast({ text: "Icon button pressed." })
                  }).children(Icon(h, Settings, { class: "h-4 w-4" })),
                  WpButton(h, { variant: "secondary", size: "sm" }).children("Small"),
                  WpButton(h, { variant: "primary", size: "lg" }).children("Large"),
                  WpButton(h, { variant: "secondary", disabled: true }).children("Disabled")
                ),
                h.div.class("flex flex-wrap items-center gap-[6px] border-t border-[#f0f0f1] pt-[12px]").children(
                  WpBadge(h, { tone: "default" }).children("Default"),
                  WpBadge(h, { tone: "info" }).children("Info"),
                  WpBadge(h, { tone: "success", pill: true }).children("Healthy"),
                  WpBadge(h, { tone: "warning", pill: true }).children("Pending"),
                  WpBadge(h, { tone: "error", pill: true }).children("Degraded"),
                  WpBadge(h, { tone: "shard" }).children("Subscribers Port")
                ),
                h.div.class("overflow-hidden rounded-[2px] border border-[#dcdcde]").children(
                  WpNavTabs(h, {
                    variant: "inspector",
                    ariaLabel: "Inspector demo tabs",
                    items: [
                      {
                        key: "block",
                        label: "Block",
                        active: model.inspectorTab === "block",
                        onClick: DesignSystemMessage.SetInspectorTab({ tab: "block" })
                      },
                      {
                        key: "styles",
                        label: "Styles",
                        active: model.inspectorTab === "styles",
                        onClick: DesignSystemMessage.SetInspectorTab({ tab: "styles" })
                      }
                    ]
                  }),
                  h.div.class("bg-white p-[12px] text-[12.5px] text-[#50575e]").children(
                    model.inspectorTab === "block"
                      ? "Inspector panel: Block typography, dimensions, and color settings."
                      : "Inspector panel: Global theme.json presets (Manrope + Fira Code)."
                  )
                )
              ]
            }),

            WpPostbox(h, {
              title: "Notices (4 Semantic Tones)",
              icon: Layers,
              headerAction: model.noticeDismissed
                ? WpButton(h, {
                    variant: "link",
                    onPress: DesignSystemMessage.RestoredNotice()
                  }).children("Restore info notice")
                : undefined,
              bodyClass: "space-y-[8px] p-[16px]",
              body: [
                !model.noticeDismissed &&
                  WpNotice(h, {
                    tone: "info",
                    class: "my-0",
                    onDismiss: DesignSystemMessage.DismissedNotice(),
                    children: "Info notice — click the × button to test interactive dismissal."
                  }),
                WpNotice(h, {
                  tone: "success",
                  class: "my-0",
                  children: "Success notice — Settings saved and EdgeCache purged."
                }),
                WpNotice(h, {
                  tone: "warning",
                  class: "my-0",
                  children: "Warning notice — Disk or shard compaction recommended."
                }),
                WpNotice(h, {
                  tone: "error",
                  class: "my-0",
                  children: "Error notice — Invalid nonce or missing required field."
                })
              ]
            })
          ),

          // Form Table & Inputs Section (directly on #f0f0f1 like upstream Settings)
          h.section.class("space-y-[6px]").children(
            h.h2.class("m-0 text-[18px] font-normal text-[#1d2327]").children("Form Table & Input Sizes"),
            h.form
              .on("submit", DesignSystemMessage.SubmittedDemoForm(), { preventDefault: "always" })
              .children(
                WpFormTable(h, {
                  rows: [
                    WpFormRow(h, {
                      label: "Regular Input (25em)",
                      htmlFor: "ds-site-title",
                      description: "Uses WpInput size=\"regular\" directly on the #f0f0f1 canvas.",
                      control: WpInput(h, {
                        id: "ds-site-title",
                        type: "text",
                        size: "regular",
                        value: model.siteTitle,
                        onUpdate: ({ value }) => DesignSystemMessage.UpdatedSiteTitle({ value })
                      })
                    }),
                    WpFormRow(h, {
                      label: "Small Input (65px)",
                      htmlFor: "ds-posts-per-page",
                      control: h.div.class("flex items-center gap-[8px]").children(
                        WpInput(h, {
                          id: "ds-posts-per-page",
                          type: "number",
                          size: "small",
                          value: model.postsPerPage,
                          onUpdate: ({ value }) => DesignSystemMessage.UpdatedPostsPerPage({ value })
                        }),
                        h.span("posts per page")
                      )
                    }),
                    WpFormRow(h, {
                      label: "Select & Checkbox",
                      htmlFor: "ds-role",
                      control: h.div.class("flex flex-wrap items-center gap-[14px]").children(
                        WpSelect(h, {
                          id: "ds-role",
                          value: model.role,
                          onChange: ({ value }) => DesignSystemMessage.UpdatedRole({ value }),
                          class: "w-[180px]",
                          options: [
                            { value: "administrator", label: "Administrator" },
                            { value: "editor", label: "Editor" },
                            { value: "author", label: "Author" },
                            { value: "subscriber", label: "Subscriber" }
                          ]
                        }),
                        WpCheckbox(h, {
                          id: "ds-checkbox",
                          checked: model.checked,
                          label: "Enable deterministic block theme compilation",
                          onChange: ({ checked }) => DesignSystemMessage.ToggledChecked({ checked })
                        })
                      )
                    }),
                    WpFormRow(h, {
                      label: "Textarea",
                      htmlFor: "ds-bio",
                      control: WpTextarea(h, {
                        id: "ds-bio",
                        rows: 2,
                        value: model.bio,
                        onInput: ({ value }) => DesignSystemMessage.UpdatedBio({ value }),
                        class: "max-w-[36em]"
                      })
                    })
                  ]
                }),
                WpSubmitRow(h, { class: "pt-[12px]" }).children(
                  WpButton(h, { type: "submit", variant: "primary" }).children("Save Demo Form")
                )
              )
          ),

          // List Table Showcase
          h.section.class("space-y-[4px]").children(
            h.h2.class("m-0 text-[18px] font-normal text-[#1d2327]").children(
              "List Table, Subsubsub, Tablenav & Row Actions"
            ),
            h.div.class("flex flex-wrap items-center justify-between gap-[10px]").children(
              WpSubsubsub(h, {
                items: [
                  {
                    key: "all",
                    label: "All",
                    count: DEMO_ROWS.length,
                    active: model.statusFilter === "all",
                    onClick: DesignSystemMessage.SetStatusFilter({ status: "all" })
                  },
                  {
                    key: "publish",
                    label: "Published",
                    count: DEMO_ROWS.filter((r) => r.status === "publish").length,
                    active: model.statusFilter === "publish",
                    onClick: DesignSystemMessage.SetStatusFilter({ status: "publish" })
                  },
                  {
                    key: "draft",
                    label: "Drafts",
                    count: DEMO_ROWS.filter((r) => r.status === "draft").length,
                    active: model.statusFilter === "draft",
                    onClick: DesignSystemMessage.SetStatusFilter({ status: "draft" })
                  }
                ]
              }),
              WpSearchBox(h, {
                value: model.search,
                placeholder: "Filter demo rows…",
                onInput: ({ value }) => DesignSystemMessage.UpdatedSearch({ value })
              })
            ),
            WpTablenav(h, {
              bulkActions: [
                { value: "", label: "Bulk actions" },
                { value: "edit", label: "Edit" },
                { value: "trash", label: "Move to Trash" }
              ],
              bulkValue: model.bulkAction,
              onBulkChange: ({ value }) => DesignSystemMessage.ChangedBulkAction({ value }),
              onBulkApply: DesignSystemMessage.AppliedBulk(),
              itemCount: filteredRows.length
            }),
            WpListTable(h, {
              columns: [
                { key: "title", label: "Title" },
                { key: "shard", label: "Shard", widthClass: "w-[160px]" },
                { key: "status", label: "Status", widthClass: "w-[110px]" },
                { key: "date", label: "Date", widthClass: "w-[160px]" }
              ],
              selectable: {
                allSelected,
                onToggleAll: ({ checked }) => DesignSystemMessage.ToggledAllRows({ checked })
              },
              empty: filteredRows.length === 0,
              emptyMessage: "No matching demo items.",
              rows: filteredRows.map((row) =>
                h.tr.key(String(row.id)).class(wpListTableClasses.tr).children(
                  h.td.class(wpListTableClasses.td).children(
                    WpCheckbox(h, {
                      checked: model.selectedIds.includes(row.id),
                      ariaLabel: `Select ${row.title}`,
                      onChange: ({ checked }) =>
                        DesignSystemMessage.ToggledRow({ id: row.id, checked })
                    })
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    h.div.class(wpListTableClasses.rowTitle).children(row.title),
                    WpRowActions(h, {
                      items: [
                        {
                          key: "edit",
                          label: "Edit",
                          onClick: DesignSystemMessage.TriggeredToast({ text: `Edit "${row.title}"` })
                        },
                        {
                          key: "inspect",
                          label: "Inspect",
                          onClick: DesignSystemMessage.OpenedDialog()
                        },
                        {
                          key: "trash",
                          label: "Trash",
                          tone: "danger",
                          onClick: DesignSystemMessage.TriggeredToast({ text: `Trash "${row.title}"` })
                        }
                      ]
                    })
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    WpBadge(h, { tone: "shard" }).children(row.shard)
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    WpBadge(h, {
                      tone: row.status === "publish" ? "success" : "warning",
                      pill: true
                    }).children(row.status === "publish" ? "Published" : "Draft")
                  ),
                  h.td.class(wpListTableClasses.td).children(row.date)
                )
              )
            })
          ),

          // Live WpDialog Modal Demo
          WpDialog(h, {
            key: "ds-demo-dialog",
            open: model.dialogOpen,
            title: "Spooky WpDialog Primitive",
            size: "md",
            onClose: () => DesignSystemMessage.ClosedDialog(),
            body: h.div.class("space-y-[10px] p-5 text-[13px] leading-[1.5] text-[#3c434a]").children(
              h.p.class("m-0").children(
                "This modal wraps @effect/ui-kit's accessible Dialog with upstream wp-admin sharp 3px borders, #c3c4c7 frame, keyboard Escape handling, and backdrop dimming."
              ),
              WpNotice(h, {
                tone: "info",
                class: "my-0",
                children: "Press Escape, click outside, or click Close to dismiss."
              })
            ),
            footer: [
              WpButton(h, {
                variant: "secondary",
                onPress: DesignSystemMessage.ClosedDialog()
              }).children("Close"),
              WpButton(h, {
                variant: "primary",
                onPress: DesignSystemMessage.ClosedDialog()
              }).children("Confirm")
            ]
          })
        )
      }
    })
  }
})

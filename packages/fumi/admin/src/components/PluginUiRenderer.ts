import { Command, Component, UiSchema, type View } from "@effect/ui"
import { Html } from "@effect/ui/html"
import type {
  PluginUiBadgeVariant,
  PluginUiFormField as CorePluginUiFormField,
  PluginUiNode as CorePluginUiNode,
  PluginUiScreen as CorePluginUiScreen
} from "@spookysh/core/extensions"
import { Effect, Schema } from "effect"
import { Cpu, ShieldCheck } from "lucide"
import {
  type AnyPluginUiScreen,
  extractPluginFormValues,
  formatFuel,
  isCorePluginUiScreen,
  type PluginFormField,
  type PluginUiNode as LegacyPluginUiNode,
  type PluginUiResponse,
  serializePluginActionValues
} from "#lib/plugin-ui"
import { wpApi } from "#lib/wp-api"
import { typedJson } from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpDescription, WpInput, WpSelect, WpTextarea } from "#ui/input"
import { WpListTable, WpRowActions, wpListTableClasses } from "#ui/list-table"
import { WpBadge, WpNotice, WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { WpNavTabs } from "#ui/tabs"
import { ToastProvider, toastError, toastInfo, toastSuccess } from "#ui/toaster"
import { PluginsTag } from "~/queries"

export type {
  CorePluginUiNode as PluginUiNode,
  CorePluginUiScreen as PluginUiScreen
}

// ---------------------------------------------------------------------------
// Pure Deterministic `#ui/*` AST Renderer (Zero Raw HTML / Zero JS Injection)
// ---------------------------------------------------------------------------

export interface PluginUiRenderContext<Msg> {
  readonly values: Readonly<Record<string, string | boolean>>
  readonly busyActionId: string | null
  readonly onTextChange: (name: string, value: string) => NoInfer<Msg>
  readonly onCheckboxChange: (name: string, checked: boolean) => NoInfer<Msg>
  readonly onAction: (actionId: string, extra?: Readonly<Record<string, string>>) => NoInfer<Msg>
}

function getStringValue(
  values: Readonly<Record<string, string | boolean>>,
  name: string,
  fallback: string
): string {
  const v = values[name]
  if (typeof v === "string") return v
  if (typeof v === "boolean") return v ? "true" : "false"
  return fallback
}

function getBoolValue(
  values: Readonly<Record<string, string | boolean>>,
  name: string,
  fallback: boolean
): boolean {
  const v = values[name]
  if (typeof v === "boolean") return v
  if (typeof v === "string") return v === "true" || v === "1"
  return fallback
}

function mapCoreBadgeTone(
  variant: PluginUiBadgeVariant | undefined
): "default" | "info" | "success" | "warning" | "error" {
  switch (variant) {
    case "info":
      return "info"
    case "ok":
      return "success"
    case "warn":
      return "warning"
    case "danger":
      return "error"
    default:
      return "default"
  }
}

function mapCoreNoticeTone(
  variant: PluginUiBadgeVariant | undefined
): "info" | "success" | "warning" | "error" {
  switch (variant) {
    case "ok":
      return "success"
    case "warn":
      return "warning"
    case "danger":
      return "error"
    default:
      return "info"
  }
}

function renderCoreFormField<Msg>(
  h: Html.H<Msg>,
  field: CorePluginUiFormField,
  fieldId: string,
  ctx: PluginUiRenderContext<Msg>
): View.Content<Msg, never> {
  const defaultStr = field.defaultValue !== undefined ? String(field.defaultValue) : ""
  const placeholderOpt =
    field.placeholder !== undefined ? { placeholder: field.placeholder } : {}

  switch (field.kind) {
    case "text":
      return WpInput(h, {
        id: fieldId,
        name: field.name,
        type: "text",
        size: "regular",
        value: getStringValue(ctx.values, field.name, defaultStr),
        ...placeholderOpt,
        disabled: ctx.busyActionId !== null,
        onUpdate: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "number":
      return WpInput(h, {
        id: fieldId,
        name: field.name,
        type: "number",
        size: "small",
        value: getStringValue(ctx.values, field.name, defaultStr),
        ...placeholderOpt,
        disabled: ctx.busyActionId !== null,
        onUpdate: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "textarea":
      return WpTextarea(h, {
        id: fieldId,
        name: field.name,
        rows: 4,
        value: getStringValue(ctx.values, field.name, defaultStr),
        ...placeholderOpt,
        disabled: ctx.busyActionId !== null,
        onInput: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "select":
      return WpSelect(h, {
        id: fieldId,
        name: field.name,
        value: getStringValue(ctx.values, field.name, defaultStr),
        options: field.options ?? [],
        disabled: ctx.busyActionId !== null,
        onChange: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "checkbox":
      return WpCheckbox(h, {
        id: fieldId,
        name: field.name,
        checked: getBoolValue(ctx.values, field.name, Boolean(field.defaultValue)),
        label: field.label,
        disabled: ctx.busyActionId !== null,
        onChange: ({ checked }) => ctx.onCheckboxChange(field.name, checked)
      })
  }
}

function renderLegacyFormField<Msg>(
  h: Html.H<Msg>,
  field: PluginFormField,
  fieldId: string,
  ctx: PluginUiRenderContext<Msg>
): View.Content<Msg, never> {
  switch (field._tag) {
    case "Input":
      return WpInput(h, {
        id: fieldId,
        name: field.name,
        size: field.size ?? "regular",
        value: getStringValue(ctx.values, field.name, field.value),
        placeholder: field.placeholder,
        disabled: ctx.busyActionId !== null,
        onUpdate: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "Textarea":
      return WpTextarea(h, {
        id: fieldId,
        name: field.name,
        rows: field.rows ?? 4,
        value: getStringValue(ctx.values, field.name, field.value),
        placeholder: field.placeholder,
        disabled: ctx.busyActionId !== null,
        onInput: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "Select":
      return WpSelect(h, {
        id: fieldId,
        name: field.name,
        value: getStringValue(ctx.values, field.name, field.value),
        options: field.options,
        disabled: ctx.busyActionId !== null,
        onChange: ({ value }) => ctx.onTextChange(field.name, value)
      })
    case "Checkbox":
      return WpCheckbox(h, {
        id: fieldId,
        name: field.name,
        checked: getBoolValue(ctx.values, field.name, field.checked),
        label: field.label,
        disabled: ctx.busyActionId !== null,
        onChange: ({ checked }) => ctx.onCheckboxChange(field.name, checked)
      })
  }
}

function assertUnreachable(node: never): never {
  throw new Error(`Unsupported PluginUiNode: ${JSON.stringify(node)}`)
}

/**
 * Deterministically maps a `@spookysh/core/extensions` `PluginUiNode` onto `#ui/*` primitives.
 * Every text value is rendered as an escaped `@effect/ui` text node (zero `innerHTML`, zero `<script>`).
 */
export function renderCorePluginUiNode<Msg>(
  h: Html.H<Msg>,
  node: CorePluginUiNode,
  keyPrefix: string,
  ctx: PluginUiRenderContext<Msg>
): View.Content<Msg, never> {
  switch (node.kind) {
    case "heading": {
      const level = node.level ?? 2
      if (level === 1) {
        return h.h1
          .key(keyPrefix)
          .class("my-[8px] text-[23px] font-normal leading-[1.3] text-[#1d2327]")
          .children(node.text)
      }
      if (level === 3) {
        return h.h3
          .key(keyPrefix)
          .class("my-[6px] text-[14px] font-semibold leading-[1.4] text-[#1d2327]")
          .children(node.text)
      }
      return h.h2
        .key(keyPrefix)
        .class("my-[8px] text-[18px] font-normal leading-[1.35] text-[#1d2327]")
        .children(node.text)
    }

    case "text":
      return h.p
        .key(keyPrefix)
        .class(
          node.muted === true
            ? "my-[6px] text-[13px] leading-[1.5] text-[#646970]"
            : "my-[6px] text-[13px] leading-[1.5] text-[#3c434a]"
        )
        .children(node.text)

    case "badge":
      return h.div.key(keyPrefix).class("my-[6px] inline-flex").children(
        WpBadge(h, { tone: mapCoreBadgeTone(node.variant) }).children(node.label)
      )

    case "callout":
      return h.div.key(keyPrefix).children(
        WpNotice(h, {
          tone: mapCoreNoticeTone(node.variant),
          children: h.div.children(
            h.strong.class("mr-[6px] text-[#1d2327]").children(node.title),
            h.span(node.message)
          )
        })
      )

    case "stat_row":
      return h.div
        .key(keyPrefix)
        .class("my-[10px] grid grid-cols-1 gap-[12px] sm:grid-cols-2 lg:grid-cols-4")
        .children(
          node.stats.map((item, idx) =>
            h.div
              .key(`${keyPrefix}-stat-${idx}`)
              .class(
                "border border-[#c3c4c7] bg-white px-[14px] py-[12px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
              )
              .children(
                h.span.class("block text-[12px] font-medium text-[#646970]").children(item.label),
                h.div
                  .class("mt-[6px] truncate text-[22px] font-semibold leading-[1.2] text-[#1d2327]")
                  .children(item.value)
              )
          )
        )

    case "key_value":
      return h.div.key(keyPrefix).class("my-[10px]").children(
        WpListTable(h, {
          columns: [
            { key: "kv-key", label: "Key", widthClass: "w-[220px]" },
            { key: "kv-val", label: "Value" }
          ],
          empty: node.entries.length === 0,
          emptyMessage: "No entries.",
          showFooter: false,
          rows: node.entries.map((entry, idx) =>
            h.tr.key(`${keyPrefix}-kv-${idx}`).class(wpListTableClasses.tr).children(
              h.td
                .class(`${wpListTableClasses.td} font-medium text-[#1d2327]`)
                .children(entry.key),
              h.td.class(wpListTableClasses.td).children(entry.value)
            )
          )
        })
      )

    case "table":
      return h.div.key(keyPrefix).class("my-[10px]").children(
        WpListTable(h, {
          columns: node.columns.map((col, idx) => ({ key: `col-${idx}`, label: col })),
          empty: node.rows.length === 0,
          emptyMessage: "No entries found.",
          showFooter: node.rows.length > 4,
          rows: node.rows.map((row, rIdx) =>
            h.tr.key(`${keyPrefix}-r-${rIdx}`).class(wpListTableClasses.tr).children(
              ...node.columns.map((_, cIdx) =>
                h.td
                  .key(`${keyPrefix}-r-${rIdx}-c-${cIdx}`)
                  .class(wpListTableClasses.td)
                  .children(row[cIdx] ?? "")
              )
            )
          )
        })
      )

    case "code":
      return h.pre
        .key(keyPrefix)
        .attr("data-code-lang", node.language ?? "text")
        .class(
          "my-[8px] overflow-x-auto rounded-[3px] border border-[#dcdcde] bg-[#f6f7f7] px-[10px] py-[8px] font-[var(--font-editor-mono)] text-[12px] leading-[1.5] text-[#1d2327]"
        )
        .children(h.code.children(node.code))

    case "form":
      return h.form
        .key(keyPrefix)
        .attr("data-plugin-form", node.actionId)
        .on("submit", ctx.onAction(node.actionId), { preventDefault: "always" })
        .children(
          WpFormTable(h, {
            rows: node.fields.map((field, idx) => {
              const fieldId = `plugin-field-${keyPrefix}-${idx}-${field.name}`
              return WpFormRow(h, {
                key: `${keyPrefix}-field-${idx}-${field.name}`,
                label: field.label,
                htmlFor: fieldId,
                control: renderCoreFormField(h, field, fieldId, ctx)
              })
            })
          }),
          WpSubmitRow(h).children(
            WpButton(h, {
              type: "submit",
              variant: "primary",
              loading: ctx.busyActionId === node.actionId,
              disabled: ctx.busyActionId !== null
            }).children(node.submitLabel)
          )
        )

    case "card":
      return h.div.key(keyPrefix).children(
        WpPostbox(h, {
          title: node.title ?? "Panel",
          body: node.children.map((child, idx) =>
            renderCorePluginUiNode(h, child, `${keyPrefix}-c-${idx}`, ctx)
          )
        })
      )

    case "stack":
      return h.div
        .key(keyPrefix)
        .class(
          node.direction === "horizontal"
            ? "my-[8px] flex flex-wrap items-start gap-[12px]"
            : "my-[8px] flex flex-col gap-[10px]"
        )
        .children(
          node.children.map((child, idx) =>
            renderCorePluginUiNode(h, child, `${keyPrefix}-s-${idx}`, ctx)
          )
        )

    default:
      return assertUnreachable(node)
  }
}

export function renderCorePluginUiScreen<Msg>(
  h: Html.H<Msg>,
  screen: CorePluginUiScreen,
  ctx: PluginUiRenderContext<Msg>
): View.Content<Msg, never> {
  return h.div
    .attr("data-plugin-ui-screen", screen.title)
    .attr("data-plugin-slug", screen.pluginSlug)
    .children(
      WpPageHeader(h, { title: screen.title }),
      screen.subtitle !== undefined &&
        WpDescription(h, { class: "-mt-[8px] mb-[12px]" }).children(screen.subtitle),
      renderCorePluginUiNode(h, screen.root, "root", ctx)
    )
}

/**
 * Deterministically maps a legacy `_tag`-discriminated `PluginUiNode` strictly onto `#ui/*` primitives.
 */
export function renderPluginUiNode<Msg>(
  h: Html.H<Msg>,
  node: LegacyPluginUiNode,
  keyPrefix: string,
  ctx: PluginUiRenderContext<Msg>
): View.Content<Msg, never> {
  switch (node._tag) {
    case "PageHeader":
      return h.div.key(keyPrefix).children(
        WpPageHeader(h, {
          title: node.title,
          ...(node.action !== undefined
            ? {
                action: {
                  label: node.action.label,
                  onClick: ctx.onAction(node.action.actionId)
                }
              }
            : {}),
          ...(node.badge !== undefined
            ? {
                trailing: WpBadge(h, { tone: "info" }).children(node.badge)
              }
            : {})
        }),
        node.subtitle !== undefined &&
          WpDescription(h, { class: "-mt-[8px] mb-[12px]" }).children(node.subtitle)
      )

    case "Notice":
      return h.div.key(keyPrefix).children(
        WpNotice(h, {
          tone: node.tone,
          children: node.message
        })
      )

    case "Badge":
      return h.div.key(keyPrefix).class("my-[6px] inline-flex").children(
        WpBadge(h, { tone: node.tone }).children(node.label)
      )

    case "Postbox":
      return h.div.key(keyPrefix).children(
        WpPostbox(h, {
          title: node.title,
          ...(node.badge !== undefined
            ? { headerAction: WpBadge(h, { tone: "info" }).children(node.badge) }
            : {}),
          body: renderPluginUiNodes(h, node.children, `${keyPrefix}-c`, ctx)
        })
      )

    case "FormTable":
      return h.form
        .key(keyPrefix)
        .attr("data-plugin-form", node.actionId)
        .on("submit", ctx.onAction(node.actionId), { preventDefault: "always" })
        .children(
          WpFormTable(h, {
            rows: node.rows.map((row, idx) => {
              const fieldId = `plugin-field-${keyPrefix}-${idx}-${row.field.name}`
              return WpFormRow(h, {
                key: `${keyPrefix}-row-${idx}-${row.field.name}`,
                label: row.label,
                htmlFor: fieldId,
                ...(row.description !== undefined ? { description: row.description } : {}),
                control: renderLegacyFormField(h, row.field, fieldId, ctx)
              })
            })
          }),
          WpSubmitRow(h).children(
            WpButton(h, {
              type: "submit",
              variant: "primary",
              loading: ctx.busyActionId === node.actionId,
              disabled: ctx.busyActionId !== null
            }).children(node.submitLabel)
          )
        )

    case "ListTable": {
      const hasActions = node.rows.some((r) => r.action !== undefined)
      const columns = [
        ...node.columns.map((col, idx) => ({ key: `col-${idx}`, label: col })),
        ...(hasActions ? [{ key: "col-actions", label: "Actions", widthClass: "w-[140px]" }] : [])
      ]
      return h.div.key(keyPrefix).class("my-[10px]").children(
        WpListTable(h, {
          columns,
          empty: node.rows.length === 0,
          emptyMessage: node.emptyText ?? "No entries found.",
          showFooter: node.rows.length > 4,
          rows: node.rows.map((row, rIdx) =>
            h.tr.key(`${keyPrefix}-r-${rIdx}`).class(wpListTableClasses.tr).children(
              ...node.columns.map((_, cIdx) =>
                h.td
                  .key(`${keyPrefix}-r-${rIdx}-c-${cIdx}`)
                  .class(wpListTableClasses.td)
                  .children(row.cells[cIdx] ?? "")
              ),
              hasActions &&
                h.td
                  .key(`${keyPrefix}-r-${rIdx}-act`)
                  .class(wpListTableClasses.td)
                  .children(
                    row.action !== undefined
                      ? WpRowActions(h, {
                          alwaysVisible: true,
                          items: [
                            {
                              key: row.action.actionId,
                              label: row.action.label,
                              tone: row.action.tone === "danger" ? "danger" : "default",
                              onClick: ctx.onAction(row.action.actionId)
                            }
                          ]
                        })
                      : h.span.class("text-[#8c8f94]").children("—")
                  )
            )
          )
        })
      )
    }

    case "Tabs":
      return h.div.key(keyPrefix).class("my-[10px]").children(
        WpNavTabs(h, {
          variant: "classic",
          ariaLabel: "Plugin navigation tabs",
          items: node.tabs.map((tab) => ({
            key: tab.id,
            label: tab.label,
            active: tab.id === node.activeTab,
            onClick: ctx.onAction(node.actionId, { tab: tab.id })
          }))
        })
      )

    case "StatGrid":
      return h.div
        .key(keyPrefix)
        .class("my-[10px] grid grid-cols-1 gap-[12px] sm:grid-cols-2 lg:grid-cols-4")
        .children(
          node.items.map((item, idx) =>
            h.div
              .key(`${keyPrefix}-stat-${idx}`)
              .class(
                "border border-[#c3c4c7] bg-white px-[14px] py-[12px] shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
              )
              .children(
                h.div.class("flex items-center justify-between gap-[8px]").children(
                  h.span.class("text-[12px] font-medium text-[#646970]").children(item.label),
                  item.badge !== undefined &&
                    WpBadge(h, { tone: "info" }).children(item.badge)
                ),
                h.div
                  .class("mt-[6px] truncate text-[22px] font-semibold leading-[1.2] text-[#1d2327]")
                  .children(item.value)
              )
          )
        )

    case "Text":
      if (node.code === true) {
        return h.pre
          .key(keyPrefix)
          .class(
            "my-[8px] overflow-x-auto rounded-[3px] border border-[#dcdcde] bg-[#f6f7f7] px-[10px] py-[8px] font-[var(--font-editor-mono)] text-[12px] leading-[1.5] text-[#1d2327]"
          )
          .children(h.code.children(node.text))
      }
      return h.p
        .key(keyPrefix)
        .class(
          node.muted === true
            ? "my-[6px] text-[13px] leading-[1.5] text-[#646970]"
            : "my-[6px] text-[13px] leading-[1.5] text-[#3c434a]"
        )
        .children(node.text)

    case "ActionRow":
      return h.div
        .key(keyPrefix)
        .class("my-[10px] flex flex-wrap items-center gap-[8px]")
        .children(
          node.actions.map((act, idx) =>
            WpButton(h, {
              variant: act.variant ?? "secondary",
              loading: ctx.busyActionId === act.actionId,
              disabled: ctx.busyActionId !== null,
              onPress: ctx.onAction(act.actionId)
            })
              .key(`${keyPrefix}-act-${idx}-${act.actionId}`)
              .children(act.label)
          )
        )

    default:
      return assertUnreachable(node)
  }
}

export function renderPluginUiNodes<Msg>(
  h: Html.H<Msg>,
  nodes: ReadonlyArray<LegacyPluginUiNode>,
  keyPrefix: string,
  ctx: PluginUiRenderContext<Msg>
): ReadonlyArray<View.Content<Msg, never>> {
  return nodes.map((node, idx) => renderPluginUiNode(h, node, `${keyPrefix}-${idx}`, ctx))
}

export function renderPluginUiScreen<Msg>(
  h: Html.H<Msg>,
  screen: AnyPluginUiScreen,
  ctx: PluginUiRenderContext<Msg>
): View.Content<Msg, never> {
  if (isCorePluginUiScreen(screen)) {
    return renderCorePluginUiScreen(h, screen, ctx)
  }
  return h.div
    .attr("data-plugin-ui-screen", screen.title)
    .children(...renderPluginUiNodes(h, screen.nodes, "node", ctx))
}

// ---------------------------------------------------------------------------
// Stateful `@effect/ui` Component: `FumiPluginUiRenderer` / `PluginUiRenderer`
// ---------------------------------------------------------------------------

export const PluginUiRendererProps = Schema.Struct({
  slug: Schema.String,
  page: Schema.optional(Schema.String),
  initialScreen: typedJson<AnyPluginUiScreen>(),
  initialFuelUsed: Schema.Number,
  initialDurationMs: Schema.Number,
  showTelemetry: Schema.optional(Schema.Boolean)
})
export type PluginUiRendererProps = typeof PluginUiRendererProps.Type

const PluginUiRendererModel = Schema.Struct({
  screen: typedJson<AnyPluginUiScreen>(),
  values: typedJson<Record<string, string | boolean>>(),
  busyActionId: Schema.NullOr(Schema.String),
  fuelUsed: Schema.Number,
  durationMs: Schema.Number,
  errorMessage: Schema.NullOr(Schema.String)
})

const PluginUiRendererMessage = UiSchema.TaggedEnum({
  UpdatedField: { name: Schema.String, value: Schema.String },
  ToggledCheckbox: { name: Schema.String, checked: Schema.Boolean },
  TriggeredAction: {
    actionId: Schema.String,
    extra: Schema.optional(typedJson<Record<string, string>>())
  },
  SucceededAction: { response: typedJson<PluginUiResponse>() },
  FailedAction: { message: Schema.String },
  DismissedError: {}
})

class DispatchPluginActionCommand extends Command.Service<DispatchPluginActionCommand>()(
  "plugins/DispatchAction",
  {
    args: {
      slug: Schema.String,
      page: Schema.optional(Schema.String),
      actionId: Schema.String,
      values: typedJson<Record<string, string>>()
    },
    success: PluginUiRendererMessage,
    mode: "queue",
    invalidates: () => [PluginsTag]
  }
) {
  static readonly layer = this.toLayer(({ slug, page, actionId, values }) =>
    wpApi.runPluginAction(slug, { page, actionId, values }).pipe(
      Effect.match({
        onSuccess: (response) => PluginUiRendererMessage.SucceededAction({ response }),
        onFailure: (err) => PluginUiRendererMessage.FailedAction({ message: err.message })
      })
    )
  )
}

const FumiPluginUiRendererBase = Html.component({
  name: "FumiPluginUiRenderer",
  props: PluginUiRendererProps,
  model: PluginUiRendererModel,
  message: PluginUiRendererMessage
}).make({
  init: ($) => ({
    screen: $.props.initialScreen,
    values: extractPluginFormValues($.props.initialScreen),
    busyActionId: null,
    fuelUsed: $.props.initialFuelUsed,
    durationMs: $.props.initialDurationMs,
    errorMessage: null
  }),
  update: {
    UpdatedField: ($, { name, value }) =>
      $.evolve({
        values: (prev) => ({ ...prev, [name]: value })
      }),
    ToggledCheckbox: ($, { name, checked }) =>
      $.evolve({
        values: (prev) => ({ ...prev, [name]: checked })
      }),
    TriggeredAction: ($, { actionId, extra }) => {
      if ($.model.busyActionId !== null) return $.model
      const serialized = {
        ...serializePluginActionValues($.model.values),
        ...(extra ?? {})
      }
      return $.evolve({ busyActionId: actionId, errorMessage: null }).run(
        DispatchPluginActionCommand.make({
          slug: $.props.slug,
          ...($.props.page !== undefined ? { page: $.props.page } : {}),
          actionId,
          values: serialized
        })
      )
    },
    SucceededAction: ($, { response }) => {
      const next = $.evolve({
        screen: response.screen,
        values: extractPluginFormValues(response.screen),
        busyActionId: null,
        fuelUsed: response.fuelUsed,
        durationMs: response.durationMs,
        errorMessage: null
      })
      const screenToast = "toast" in response.screen ? response.screen.toast : undefined
      const toast = response.toast ?? screenToast
      if (toast === undefined) return next
      if (toast.tone === "error") {
        return next.send(ToastProvider, toastError(toast.message))
      }
      if (toast.tone === "info") {
        return next.send(ToastProvider, toastInfo(toast.message))
      }
      return next.send(ToastProvider, toastSuccess(toast.message))
    },
    FailedAction: ($, { message }) =>
      $.evolve({ busyActionId: null, errorMessage: message }).send(
        ToastProvider,
        toastError(message)
      ),
    DismissedError: ($) => $.evolve({ errorMessage: null })
  },
  view: (h, model) => {
    const showTelemetry = h.props.showTelemetry !== false
    return h.div.attr("data-plugin-renderer", h.props.slug).children(
      showTelemetry &&
        h.div
          .attr("data-plugin-telemetry", "true")
          .class(
            "mb-[12px] flex flex-wrap items-center justify-between gap-[8px] border border-[#c3c4c7] bg-white px-[12px] py-[8px] text-[12px] text-[#50575e] shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
          )
          .children(
            h.div.class("flex flex-wrap items-center gap-[8px]").children(
              Icon(h, Cpu, { class: "h-3.5 w-3.5 text-[#2271b1]" }),
              h.span.class("font-semibold text-[#1d2327]").children("wasmi sandbox"),
              h.span.class("text-[#c3c4c7]").children("·"),
              h.span
                .attr("data-plugin-fuel", String(model.fuelUsed))
                .children(`${formatFuel(model.fuelUsed)} fuel`),
              h.span.class("text-[#c3c4c7]").children("·"),
              h.span
                .attr("data-plugin-duration", String(model.durationMs))
                .children(`${Math.max(0, Math.round(model.durationMs))} ms`),
              h.span.class("text-[#c3c4c7]").children("·"),
              h.span.class("inline-flex items-center gap-[4px] text-[#005c12]").children(
                Icon(h, ShieldCheck, { class: "h-3.5 w-3.5" }),
                h.span("Zero-XSS Effect UI")
              )
            ),
            WpBadge(h, { tone: "shard", mono: true }).children(h.props.slug)
          ),
      model.errorMessage !== null &&
        WpNotice(h, {
          tone: "error",
          onDismiss: PluginUiRendererMessage.DismissedError(),
          children: model.errorMessage
        }),
      renderPluginUiScreen(h, model.screen, {
        values: model.values,
        busyActionId: model.busyActionId,
        onTextChange: (name, value) => PluginUiRendererMessage.UpdatedField({ name, value }),
        onCheckboxChange: (name, checked) =>
          PluginUiRendererMessage.ToggledCheckbox({ name, checked }),
        onAction: (actionId, extra) =>
          PluginUiRendererMessage.TriggeredAction({
            actionId,
            ...(extra !== undefined ? { extra } : {})
          })
      })
    )
  }
})

export const FumiPluginUiRenderer = FumiPluginUiRendererBase.pipe(
  Component.provide(DispatchPluginActionCommand.layer)
)

export const PluginUiRenderer = FumiPluginUiRenderer

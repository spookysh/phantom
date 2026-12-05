import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { IconNode } from "lucide"
import { Search } from "lucide"
import { cn } from "#lib/cn"
import { WpButton } from "#ui/button"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpInput, WpSelect, type WpSelectOption } from "#ui/input"

// ---------------------------------------------------------------------------
// WpSubsubsub (status / role filter tabs with `|` dividers & optional counts)
// ---------------------------------------------------------------------------

export interface WpSubsubsubItem<Msg> {
  readonly key: string
  readonly label: string
  readonly count?: number | undefined
  readonly active: boolean
  readonly dataAttr?: readonly [string, string] | undefined
  readonly onClick: NoInfer<Msg>
}

export function WpSubsubsub<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly items: ReadonlyArray<WpSubsubsubItem<Msg>>
    readonly class?: string | undefined
  }
) {
  return h.ul
    .class(cn("mt-[8px] mb-[4px] flex list-none flex-wrap items-center gap-[6px] p-0 text-[13px]", options.class))
    .children(
      options.items.flatMap((item, idx) => {
        let btn = h.button
          .attrs({ type: "button" })
          .on("click", item.onClick)
          .class(
            cn(
              "border-0 bg-transparent p-0 text-[13px]",
              item.active
                ? "font-semibold text-[#1d2327]"
                : "text-[#2271b1] hover:text-[#135e96] hover:underline"
            )
          )
        if (item.dataAttr !== undefined) {
          btn = btn.attr(item.dataAttr[0], item.dataAttr[1])
        }
        const nodes = [
          h.li.key(item.key).children(
            btn.children(
              item.label,
              item.count !== undefined &&
                h.span.class("ml-[3px] font-normal text-[#646970]").children(`(${item.count})`)
            )
          )
        ]
        if (idx < options.items.length - 1) {
          nodes.push(
            h.li.key(`sep-${item.key}`).attr("aria-hidden", "true").class("text-[#a7aaad]").children("|")
          )
        }
        return nodes
      })
    )
}

// ---------------------------------------------------------------------------
// WpSearchBox
// ---------------------------------------------------------------------------

export interface WpSearchBoxOptions<Msg> {
  readonly value: string
  readonly placeholder?: string | undefined
  readonly buttonLabel?: string | undefined
  readonly id?: string | undefined
  readonly inputClass?: string | undefined
  readonly class?: string | undefined
  readonly onInput: (event: { readonly value: string }) => NoInfer<Msg> | undefined
  readonly onSubmit?: NoInfer<Msg> | undefined
}

export function WpSearchBox<Msg>(h: Html.H<Msg>, options: WpSearchBoxOptions<Msg>) {
  if (options.onSubmit !== undefined) {
    return h.form
      .on("submit", options.onSubmit, { preventDefault: "always" })
      .class(cn("flex items-center gap-[6px]", options.class))
      .children(
        WpInput(h, {
          type: "search",
          id: options.id,
          value: options.value,
          placeholder: options.placeholder ?? "Search…",
          onUpdate: options.onInput,
          class: cn("w-[200px]", options.inputClass)
        }),
        WpButton(h, { type: "submit", variant: "secondary" }).children(
          Icon(h, Search, { class: "h-3.5 w-3.5" }),
          h.span(options.buttonLabel ?? "Search")
        )
      )
  }

  return h.div.class(cn("relative w-[220px]", options.class)).children(
    Icon(h, Search, {
      class: "pointer-events-none absolute top-1/2 left-[10px] h-3.5 w-3.5 -translate-y-1/2 text-[#646970]"
    }),
    WpInput(h, {
      type: "search",
      id: options.id,
      value: options.value,
      placeholder: options.placeholder ?? "Search…",
      onUpdate: options.onInput,
      class: cn("pl-[30px]", options.inputClass)
    })
  )
}

// ---------------------------------------------------------------------------
// WpTablenav (bulk actions + Apply + filter slot + item count + pagination)
// ---------------------------------------------------------------------------

export interface WpTablenavPagination<Msg> {
  readonly currentPage: number
  readonly totalPages: number
  readonly onPageChange: (page: number) => NoInfer<Msg>
}

export interface WpTablenavOptions<Msg> {
  readonly bulkActions?: ReadonlyArray<WpSelectOption> | undefined
  readonly bulkValue?: string | undefined
  readonly onBulkChange?: ((event: { readonly value: string }) => NoInfer<Msg> | undefined) | undefined
  readonly onBulkApply?: NoInfer<Msg> | undefined
  readonly bulkBusy?: boolean | undefined
  readonly filters?: View.Input<Msg, never> | undefined
  readonly itemCount?: number | undefined
  readonly itemLabel?: readonly [singular: string, plural: string] | undefined
  readonly pagination?: WpTablenavPagination<Msg> | undefined
  readonly trailing?: View.Input<Msg, never> | undefined
  readonly class?: string | undefined
}

export function WpTablenav<Msg>(
  h: Html.H<Msg>,
  options: WpTablenavOptions<Msg>
) {
  const [singular, plural] = options.itemLabel ?? ["item", "items"]
  const pag = options.pagination

  return h.div
    .class(cn("mt-[6px] mb-[8px] flex min-h-[30px] flex-wrap items-center justify-between gap-[8px]", options.class))
    .children(
      h.div.class("flex flex-wrap items-center gap-[6px]").children(
        options.bulkActions !== undefined && [
          WpSelect(h, {
            value: options.bulkValue ?? "",
            options: options.bulkActions,
            ariaLabel: "Select bulk action",
            onChange: options.onBulkChange,
            class: "w-[155px]"
          }),
          WpButton(h, {
            variant: "secondary",
            disabled: options.bulkBusy,
            onPress: options.onBulkApply
          }).children("Apply")
        ],
        options.filters
      ),
      h.div.class("flex flex-wrap items-center gap-[10px]").children(
        options.itemCount !== undefined &&
          h.span
            .class("text-[13px] italic text-[#50575e]")
            .children(`${options.itemCount} ${options.itemCount === 1 ? singular : plural}`),
        pag !== undefined &&
          pag.totalPages > 1 &&
          h.div.class("inline-flex items-center gap-[4px]").children(
            WpButton(h, {
              variant: "secondary",
              size: "sm",
              disabled: pag.currentPage <= 1,
              ariaLabel: "Previous page",
              onPress: pag.onPageChange(Math.max(1, pag.currentPage - 1))
            }).children("‹"),
            h.span
              .class("px-[6px] text-[13px] text-[#50575e]")
              .children(`${pag.currentPage} of ${pag.totalPages}`),
            WpButton(h, {
              variant: "secondary",
              size: "sm",
              disabled: pag.currentPage >= pag.totalPages,
              ariaLabel: "Next page",
              onPress: pag.onPageChange(Math.min(pag.totalPages, pag.currentPage + 1))
            }).children("›")
          ),
        options.trailing
      )
    )
}

// ---------------------------------------------------------------------------
// WpListTable (.widefat.striped with auto-rendered thead + tfoot)
// ---------------------------------------------------------------------------

export interface WpListTableColumn {
  readonly key: string
  readonly label: string
  readonly widthClass?: string | undefined
}

export interface WpListTableSelectable<Msg> {
  readonly allSelected: boolean
  readonly onToggleAll: (event: { readonly checked: boolean }) => NoInfer<Msg> | undefined
}

export interface WpListTableOptions<Msg> {
  readonly columns: ReadonlyArray<WpListTableColumn>
  readonly selectable?: WpListTableSelectable<Msg> | undefined
  readonly loading?: boolean | undefined
  readonly loadingMessage?: string | undefined
  readonly empty?: boolean | undefined
  readonly emptyMessage?: string | undefined
  readonly showFooter?: boolean | undefined
  readonly rows: View.Input<Msg, never>
  readonly class?: string | undefined
}

export const wpListTableClasses = {
  tr: "group odd:bg-[#f6f7f7] even:bg-white",
  trHighlight: "group bg-[#fcf9e8]",
  td: "px-[10px] py-[8px] align-top text-[13px] leading-[1.5em] text-[#50575e]",
  rowTitle: "text-[14px] font-semibold text-[#2271b1] no-underline hover:text-[#135e96]"
} as const

/**
 * Upstream `.widefat.striped` table that automatically renders matching `<thead>` and
 * `<tfoot>` headers plus optional leading select-all checkbox column.
 */
export function WpListTable<Msg>(
  h: Html.H<Msg>,
  options: WpListTableOptions<Msg>
) {
  const totalCols = options.columns.length + (options.selectable !== undefined ? 1 : 0)
  const headThBase =
    "border-b border-[#c3c4c7] bg-white px-[10px] py-[8px] text-left text-[14px] font-normal leading-[1.4] text-[#2c3338]"
  const footThBase =
    "border-t border-[#c3c4c7] bg-white px-[10px] py-[8px] text-left text-[14px] font-normal leading-[1.4] text-[#2c3338]"

  const renderHeaderRow = (thBase: string, idPrefix: string) =>
    h.tr.children(
      options.selectable !== undefined &&
        h.th.key(`${idPrefix}-cb`).class(cn(thBase, "w-[36px]")).children(
          WpCheckbox(h, {
            checked: options.selectable.allSelected,
            ariaLabel: "Select all",
            onChange: options.selectable.onToggleAll
          })
        ),
      ...options.columns.map((col) =>
        h.th.key(`${idPrefix}-${col.key}`).class(cn(thBase, col.widthClass)).children(col.label)
      )
    )

  return h.table
    .class(
      cn(
        "w-full border-collapse border border-[#c3c4c7] bg-white shadow-[0_1px_1px_rgba(0,0,0,0.04)]",
        options.class
      )
    )
    .children(
      h.thead.children(renderHeaderRow(headThBase, "head")),
      h.tbody.children(
        options.loading === true
          ? h.tr.children(
              h.td
                .attr("colspan", String(totalCols))
                .class("py-[32px] text-center text-[13px] text-[#646970]")
                .children(options.loadingMessage ?? "Loading…")
            )
          : options.empty === true
            ? h.tr.children(
                h.td
                  .attr("colspan", String(totalCols))
                  .class("py-[32px] text-center text-[13px] text-[#646970]")
                  .children(options.emptyMessage ?? "No items found.")
              )
            : options.rows
      ),
      options.showFooter !== false && h.tfoot.children(renderHeaderRow(footThBase, "foot"))
    )
}

// ---------------------------------------------------------------------------
// WpRowActions (hover-revealed pipe-separated row actions)
// ---------------------------------------------------------------------------

export type WpRowActionTone = "default" | "success" | "warning" | "danger"

const rowActionToneClass: Record<WpRowActionTone, string> = {
  default: "text-[#2271b1] hover:text-[#135e96]",
  success: "text-[#00a32a] hover:text-[#007017]",
  warning: "text-[#996800] hover:text-[#705300]",
  danger: "text-[#d63638] hover:text-[#b32d2e]"
}

export interface WpRowActionItem<Msg> {
  readonly key: string
  readonly label: string
  readonly tone?: WpRowActionTone | undefined
  readonly icon?: IconNode | undefined
  readonly href?: string | undefined
  readonly target?: string | undefined
  readonly onClick?: NoInfer<Msg> | undefined
}

export function WpRowActions<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly items: ReadonlyArray<WpRowActionItem<Msg>>
    /** Keep visible without row hover (e.g. Dashboard recent comments). Default: `false`. */
    readonly alwaysVisible?: boolean | undefined
    readonly class?: string | undefined
  }
) {
  return h.div
    .class(
      cn(
        "mt-[2px] flex flex-wrap items-center gap-[5px] pt-[2px] text-[13px] leading-[1.4]",
        options.alwaysVisible !== true &&
          "opacity-0 transition-opacity duration-100 group-hover:opacity-100 group-focus-within:opacity-100",
        options.class
      )
    )
    .children(
      options.items.flatMap((item, idx) => {
        const toneCls = cn(
          "inline-flex items-center gap-[4px] border-0 bg-transparent p-0 no-underline hover:underline",
          rowActionToneClass[item.tone ?? "default"]
        )
        const content = [
          item.icon !== undefined && Icon(h, item.icon, { class: "h-3 w-3" }),
          h.span(item.label)
        ]

        const control =
          item.href !== undefined
            ? (() => {
                let link = h.a.key(item.key).attr("href", item.href).class(toneCls)
                if (item.target !== undefined) {
                  link = link.attrs({ target: item.target, rel: "noopener" })
                }
                if (item.onClick !== undefined) {
                  link = link.on("click", item.onClick, { preventDefault: "always" })
                }
                return link.children(...content)
              })()
            : (() => {
                let btn = h.button.key(item.key).attr("type", "button").class(toneCls)
                if (item.onClick !== undefined) {
                  btn = btn.on("click", item.onClick)
                }
                return btn.children(...content)
              })()

        const nodes: Array<View.Content<Msg, never>> = [control]
        if (idx < options.items.length - 1) {
          nodes.push(
            h.span.key(`sep-${item.key}`).attr("aria-hidden", "true").class("text-[#c3c4c7]").children("|")
          )
        }
        return nodes
      })
    )
}

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cn } from "#lib/cn"
import { WpDescription } from "#ui/input"

/**
 * Classic WordPress `.form-table` container rendered directly on the `#f0f0f1` canvas
 * (as in `options-general.php`, `user-new.php`, and `profile.php`).
 */
export function WpFormTable<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly class?: string | undefined
    readonly rows: View.Input<Msg, never>
  }
) {
  return h.table
    .class(cn("mt-[8px] w-full border-collapse", options.class))
    .children(h.tbody.children(options.rows))
}

export interface WpFormRowOptions<Msg> {
  readonly key?: string | undefined
  readonly label: string
  readonly htmlFor?: string | undefined
  readonly description?: string | View.Input<Msg, never> | undefined
  readonly control: View.Input<Msg, never>
  readonly class?: string | undefined
}

/**
 * Single `.form-table` row with a `200px` `<th scope="row">` label column,
 * `<td>` control column, and optional `.description` helper text underneath.
 */
export function WpFormRow<Msg>(
  h: Html.H<Msg>,
  options: WpFormRowOptions<Msg>
) {
  const tr = options.key !== undefined ? h.tr.key(options.key) : h.tr.key(options.label)
  const labelNode =
    options.htmlFor !== undefined
      ? h.label.attr("for", options.htmlFor).children(options.label)
      : options.label

  return tr.class(cn(options.class)).children(
    h.th
      .attr("scope", "row")
      .class(
        "w-[200px] pt-[20px] pr-[10px] pb-[20px] pl-0 text-left align-top text-[14px] font-semibold leading-[1.3] text-[#1d2327]"
      )
      .children(labelNode),
    h.td
      .class("px-[10px] py-[15px] align-middle leading-[1.3] text-[#3c434a]")
      .children(
        options.control,
        options.description !== undefined &&
          (typeof options.description === "string"
            ? WpDescription(h).children(options.description)
            : options.description)
      )
  )
}

/**
 * Classic WordPress `p.submit` row placed below a `WpFormTable`.
 */
export function WpSubmitRow<Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {}
) {
  return h.p.class(cn("mt-0 flex flex-wrap items-center gap-[8px] pt-[20px]", options.class))
}

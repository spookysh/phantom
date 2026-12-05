import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { Input as KitInput, type InputElement, type InputProps } from "@effect/ui-kit"
import { cn } from "#lib/cn"

const inputBase =
  "min-h-[30px] rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-0 text-[14px] leading-[2] text-[#2c3338] shadow-none " +
  "transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none " +
  "disabled:bg-[#f0f0f1] disabled:text-[#646970] data-[disabled]:bg-[#f0f0f1] data-[disabled]:text-[#646970]"

const inputSizes = {
  regular: "w-[25em] max-w-full",
  small: "w-[65px]",
  full: "w-full",
  login: "min-h-[40px] w-full py-[3px] text-[24px] leading-[1.333]"
} as const

export type WpInputSize = keyof typeof inputSizes

export interface WpInputVariantOptions {
  readonly size?: WpInputSize | undefined
  readonly mono?: boolean | undefined
  readonly class?: string | undefined
}

export function wpInputVariants(options: WpInputVariantOptions = {}): string {
  return cn(
    inputBase,
    inputSizes[options.size ?? "full"],
    options.mono === true && "font-[var(--font-editor-mono)] text-[13px]",
    options.class
  )
}

export interface WpInputOptions<Msg, R = never> {
  readonly value: string
  readonly size?: WpInputSize | undefined
  readonly mono?: boolean | undefined
  readonly type?: string | undefined
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly placeholder?: string | undefined
  readonly required?: boolean | undefined
  readonly readOnly?: boolean | undefined
  readonly disabled?: boolean | undefined
  readonly autocomplete?: string | undefined
  readonly min?: string | undefined
  readonly max?: string | undefined
  readonly ariaLabel?: string | undefined
  readonly class?: string | undefined
  readonly element?: InputElement<Msg, R> | undefined
  readonly props?: Omit<InputProps, "value"> | undefined
  readonly onUpdate?: ((event: { readonly value: string }) => NoInfer<Msg> | undefined) | undefined
  /** Alias for `onUpdate` so callers can pass `onInput`. */
  readonly onInput?: ((event: { readonly value: string }) => NoInfer<Msg> | undefined) | undefined
}

/**
 * Canonical `wp-admin` text input wrapping `@effect/ui-kit` `Input`.
 * Supports `size: "regular" | "small" | "full" | "login"` (`25em`, `65px`, `100%`, `24px` login).
 */
export function WpInput<Msg, R = never>(
  h: { readonly input: InputElement<Msg> },
  options: WpInputOptions<Msg, R>
): InputElement<Msg, R> {
  const handler = options.onUpdate ?? options.onInput
  const props: InputProps = {
    ...options.props,
    value: options.value,
    ...(options.disabled !== undefined ? { disabled: options.disabled } : {})
  }

  let el = KitInput<Msg, R>(h, {
    ...(options.element !== undefined ? { element: options.element } : {}),
    props,
    ...(handler !== undefined ? { onUpdate: handler } : {})
  }).class(wpInputVariants(options))

  if (options.type !== undefined) el = el.attr("type", options.type)
  if (options.id !== undefined) el = el.attr("id", options.id)
  if (options.name !== undefined) el = el.attr("name", options.name)
  if (options.placeholder !== undefined) el = el.attr("placeholder", options.placeholder)
  if (options.required === true) el = el.attr("required", "")
  if (options.readOnly === true) el = el.attr("readonly", "")
  if (options.autocomplete !== undefined) el = el.attr("autocomplete", options.autocomplete)
  if (options.min !== undefined) el = el.attr("min", options.min)
  if (options.max !== undefined) el = el.attr("max", options.max)
  if (options.ariaLabel !== undefined) el = el.attr("aria-label", options.ariaLabel)

  return el
}

// ---------------------------------------------------------------------------
// WpTextarea
// ---------------------------------------------------------------------------

export function wpTextareaVariants(
  options: { readonly mono?: boolean | undefined; readonly class?: string | undefined } = {}
): string {
  return cn(
    "w-full rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-[6px] text-[14px] leading-[1.45] text-[#2c3338] shadow-none " +
      "transition-[border-color,box-shadow] focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none " +
      "disabled:bg-[#f0f0f1] disabled:text-[#646970]",
    options.mono === true && "font-[var(--font-editor-mono)] text-[12px]",
    options.class
  )
}

export interface WpTextareaOptions<Msg> {
  readonly value: string
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly rows?: number | string | undefined
  readonly placeholder?: string | undefined
  readonly disabled?: boolean | undefined
  readonly mono?: boolean | undefined
  readonly class?: string | undefined
  readonly onInput?: ((event: { readonly value: string }) => NoInfer<Msg> | undefined) | undefined
}

export function WpTextarea<Msg>(h: Html.H<Msg>, options: WpTextareaOptions<Msg>) {
  let el = h.textarea
    .prop("value", options.value)
    .class(wpTextareaVariants({ mono: options.mono, class: options.class }))

  if (options.id !== undefined) el = el.attr("id", options.id)
  if (options.name !== undefined) el = el.attr("name", options.name)
  if (options.rows !== undefined) el = el.attr("rows", String(options.rows))
  if (options.placeholder !== undefined) el = el.attr("placeholder", options.placeholder)
  if (options.disabled === true) el = el.prop("disabled", true)
  if (options.onInput !== undefined) {
    const fn = options.onInput
    el = el.on("input", ({ value }) => fn({ value }))
  }

  return el
}

// ---------------------------------------------------------------------------
// WpSelect
// ---------------------------------------------------------------------------

export function wpSelectVariants(options: { readonly class?: string | undefined } = {}): string {
  return cn(
    "min-h-[30px] rounded-[4px] border border-[#8c8f94] bg-white px-[8px] py-0 text-[13px] leading-[2] text-[#2c3338] " +
      "focus:border-[#2271b1] focus:shadow-[0_0_0_1px_#2271b1] focus:outline-none " +
      "disabled:bg-[#f0f0f1] disabled:text-[#646970]",
    options.class
  )
}

export interface WpSelectOption {
  readonly value: string
  readonly label: string
  readonly disabled?: boolean | undefined
}

export interface WpSelectOptions<Msg> {
  readonly value: string
  readonly options?: ReadonlyArray<WpSelectOption> | undefined
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly disabled?: boolean | undefined
  readonly ariaLabel?: string | undefined
  readonly class?: string | undefined
  readonly onChange?: ((event: { readonly value: string }) => NoInfer<Msg> | undefined) | undefined
}

export function WpSelect<Msg>(h: Html.H<Msg>, options: WpSelectOptions<Msg>) {
  let el = h.select.prop("value", options.value).class(wpSelectVariants({ class: options.class }))

  if (options.id !== undefined) el = el.attr("id", options.id)
  if (options.name !== undefined) el = el.attr("name", options.name)
  if (options.ariaLabel !== undefined) el = el.attr("aria-label", options.ariaLabel)
  if (options.disabled === true) el = el.prop("disabled", true)
  if (options.onChange !== undefined) {
    const fn = options.onChange
    el = el.on("change", ({ value }) => fn({ value }))
  }

  if (options.options !== undefined) {
    return el.children(
      options.options.map((opt) => {
        let optEl = h.option.key(opt.value).attr("value", opt.value)
        if (opt.disabled === true) optEl = optEl.prop("disabled", true)
        return optEl.children(opt.label)
      })
    )
  }

  return el
}

// ---------------------------------------------------------------------------
// WpCheckbox
// ---------------------------------------------------------------------------

export interface WpCheckboxOptions<Msg> {
  readonly checked: boolean
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly label?: string | View.Input<Msg, never> | undefined
  readonly ariaLabel?: string | undefined
  readonly disabled?: boolean | undefined
  readonly alignTop?: boolean | undefined
  readonly class?: string | undefined
  readonly inputClass?: string | undefined
  readonly onChange?: ((event: { readonly checked: boolean }) => NoInfer<Msg> | undefined) | undefined
}

/**
 * WordPress checkbox control. Renders a labeled checkbox when `label` is provided,
 * or a standalone checkbox input (e.g. for list table selection columns) otherwise.
 */
export function WpCheckbox<Msg>(h: Html.H<Msg>, options: WpCheckboxOptions<Msg>) {
  let input = h.input
    .attr("type", "checkbox")
    .prop("checked", options.checked)
    .class(
      cn(
        "h-[16px] w-[16px] shrink-0 rounded-[4px] border border-[#8c8f94] accent-[#2271b1]",
        options.alignTop === true && "mt-[2px]",
        options.inputClass
      )
    )

  if (options.id !== undefined) input = input.attr("id", options.id)
  if (options.name !== undefined) input = input.attr("name", options.name)
  if (options.ariaLabel !== undefined) input = input.attr("aria-label", options.ariaLabel)
  if (options.disabled === true) input = input.prop("disabled", true)
  if (options.onChange !== undefined) {
    const fn = options.onChange
    input = input.on("change", ({ checked }) => fn({ checked }))
  }

  if (options.label === undefined) {
    return input
  }

  return h.label
    .class(
      cn(
        "inline-flex cursor-pointer gap-[8px] text-[13px] leading-[1.4] text-[#3c434a] select-none",
        options.alignTop === true ? "items-start" : "items-center",
        options.disabled === true && "cursor-not-allowed opacity-60",
        options.class
      )
    )
    .children(input, typeof options.label === "string" ? h.span(options.label) : options.label)
}

// ---------------------------------------------------------------------------
// WpFieldLabel & WpDescription
// ---------------------------------------------------------------------------

export type WpFieldLabelVariant = "default" | "compact" | "login"

const labelVariants: Record<WpFieldLabelVariant, string> = {
  default: "mb-[4px] block text-[13px] font-medium leading-[1.4] text-[#1d2327]",
  compact: "mb-[4px] block text-[12px] font-medium leading-[1.4] text-[#50575e]",
  login: "mb-[3px] block text-[14px] font-normal leading-[1.5] text-[#3c434a]"
}

export function WpFieldLabel<Msg>(
  h: Html.H<Msg>,
  options: {
    readonly htmlFor?: string | undefined
    readonly variant?: WpFieldLabelVariant | undefined
    readonly class?: string | undefined
  } = {}
) {
  let el = h.label.class(cn(labelVariants[options.variant ?? "default"], options.class))
  if (options.htmlFor !== undefined) el = el.attr("for", options.htmlFor)
  return el
}

export function WpDescription<Msg>(
  h: Html.H<Msg>,
  options: { readonly class?: string | undefined } = {}
) {
  return h.p.class(cn("mt-[4px] mb-0 text-[13px] leading-[1.5] text-[#646970]", options.class))
}

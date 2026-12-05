import { Button as KitButton, type ButtonElement, type ButtonProps } from "@effect/ui-kit"
import { cn } from "#lib/cn"

const base =
  "inline-flex shrink-0 items-center justify-center gap-[6px] font-normal no-underline whitespace-nowrap select-none " +
  "transition-colors disabled:cursor-not-allowed disabled:opacity-55 " +
  "data-[disabled]:cursor-not-allowed data-[disabled]:opacity-55 " +
  "data-[loading]:before:size-[12px] data-[loading]:before:animate-spin data-[loading]:before:rounded-full " +
  "data-[loading]:before:border-2 data-[loading]:before:border-current data-[loading]:before:border-r-transparent"

const variants = {
  primary:
    "rounded-[3px] border border-[#2271b1] bg-[#2271b1] px-[12px] py-0 text-white " +
    "hover:border-[#135e96] hover:bg-[#135e96] focus:shadow-[0_0_0_1px_#fff,0_0_0_3px_#2271b1]",
  secondary:
    "rounded-[3px] border border-[#2271b1] bg-[#f6f7f7] px-[10px] py-0 text-[#2271b1] " +
    "hover:border-[#0a4b78] hover:bg-[#f0f0f1] hover:text-[#0a4b78] focus:border-[#3582c4] focus:shadow-[0_0_0_1px_#3582c4]",
  danger:
    "rounded-[3px] border border-[#d63638] bg-[#d63638] px-[12px] py-0 text-white " +
    "hover:border-[#b32d2e] hover:bg-[#b32d2e] focus:shadow-[0_0_0_1px_#fff,0_0_0_3px_#d63638]",
  link:
    "min-h-0 border-0 bg-transparent p-0 text-[13px] leading-[1.4] text-[#2271b1] hover:text-[#135e96] hover:underline",
  "title-action":
    "ml-[4px] min-h-0 rounded-[2px] border border-[#2271b1] bg-[#f6f7f7] px-[8px] py-[4px] " +
    "text-[13px] font-semibold leading-normal text-[#2271b1] " +
    "hover:border-[#0a4b78] hover:bg-[#f0f0f1] hover:text-[#0a4b78]",
  icon:
    "min-h-0 rounded-[2px] border border-transparent bg-transparent p-[6px] text-[#646970] " +
    "hover:bg-[#f0f0f1] hover:text-[#1d2327]"
} as const

const sizes = {
  default: "min-h-[30px] text-[13px] leading-[2.15384615]",
  sm: "min-h-[26px] gap-[4px] px-[8px] text-[12px] leading-[2]",
  lg: "min-h-[36px] px-[18px] py-[4px] text-[14px] leading-[1.8]"
} as const

export type WpButtonVariant = keyof typeof variants
export type WpButtonSize = keyof typeof sizes

export interface WpButtonVariantOptions {
  readonly variant?: WpButtonVariant | undefined
  readonly size?: WpButtonSize | undefined
  readonly class?: string | undefined
}

/**
 * Class generator for WordPress `wp-admin` buttons — also usable on `h.a` links
 * that should look like `.button`, `.button-primary`, or `.page-title-action`.
 */
export function wpButtonVariants(options: WpButtonVariantOptions = {}): string {
  const variant = options.variant ?? "secondary"
  const size = options.size ?? "default"
  const applySize =
    variant !== "link" && variant !== "title-action" && variant !== "icon"
  return cn(base, applySize && sizes[size], variants[variant], options.class)
}

export interface WpButtonOptions<Msg, R = never> {
  readonly variant?: WpButtonVariant | undefined
  readonly size?: WpButtonSize | undefined
  readonly loading?: boolean | undefined
  readonly disabled?: boolean | undefined
  readonly type?: ButtonProps["type"] | undefined
  readonly id?: string | undefined
  readonly title?: string | undefined
  readonly ariaLabel?: string | undefined
  readonly class?: string | undefined
  readonly element?: ButtonElement<Msg, R> | undefined
  readonly props?: ButtonProps | undefined
  readonly onPress?: NoInfer<Msg> | undefined
  /** Alias for `onPress` for familiar button call sites. */
  readonly onClick?: NoInfer<Msg> | undefined
}

/**
 * Canonical `wp-admin` Button wrapping `@effect/ui-kit` `Button`.
 *
 * Chain `.children(...)` and any extra `.attrs(...)` on the returned builder:
 * `WpButton(h, { variant: "primary", type: "submit", loading: model.saving }).children("Save Changes")`
 */
export function WpButton<Msg, R = never>(
  h: { readonly button: ButtonElement<Msg> },
  options: WpButtonOptions<Msg, R> = {}
): ButtonElement<Msg, R> {
  const loading = options.loading === true
  const disabled = options.disabled === true || options.props?.disabled === true || loading
  const type = options.type ?? options.props?.type ?? "button"
  const pressMsg = options.onPress ?? options.onClick

  const kitProps: ButtonProps = {
    ...options.props,
    type,
    disabled,
    ...(loading ? { focusableWhenDisabled: true } : {})
  }

  let el = KitButton<Msg, R>(h, {
    ...(options.element !== undefined ? { element: options.element } : {}),
    ...(pressMsg !== undefined ? { onPress: pressMsg } : {}),
    props: kitProps
  })
    .class(wpButtonVariants(options))
    .attr("data-loading", loading ? "" : undefined)
    .attr("aria-busy", loading ? "true" : undefined)

  if (options.id !== undefined) el = el.attr("id", options.id)
  if (options.title !== undefined) el = el.attr("title", options.title)
  if (options.ariaLabel !== undefined) el = el.attr("aria-label", options.ariaLabel)

  return el
}

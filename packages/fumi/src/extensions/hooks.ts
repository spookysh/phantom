/**
 * Tier-0 / Tier-1 Extension Hook Registry for Fumi.
 *
 * Supported hooks:
 * - `fumi:the_content`: transforms rendered post HTML
 * - `fumi:the_title`: transforms rendered post title
 * - `fumi:head_footer`: injects `<head>` / footer HTML snippets
 * - `fumi:rest_action`: handles plugin REST actions
 */

export type FumiHookName =
  | "fumi:the_content"
  | "fumi:the_title"
  | "fumi:head_footer"
  | "fumi:rest_action"

export interface FumiContentHookContext {
  readonly postId?: number
  readonly postType?: string
  readonly slug?: string
  readonly siteUrl: string
}

export interface FumiHeadFooterOutput {
  readonly head?: string
  readonly footer?: string
}

export interface FumiRestActionInput {
  readonly pluginSlug: string
  readonly actionId: string
  readonly payload: Readonly<Record<string, unknown>>
}

export interface FumiRestActionResult {
  readonly handled: boolean
  readonly ok?: boolean
  readonly message?: string
  readonly data?: Record<string, unknown>
}

export type TheContentHandler = (
  html: string,
  ctx: FumiContentHookContext
) => string | Promise<string>

export type TheTitleHandler = (
  title: string,
  ctx: FumiContentHookContext
) => string | Promise<string>

export type HeadFooterHandler = (
  ctx: FumiContentHookContext
) => FumiHeadFooterOutput | Promise<FumiHeadFooterOutput>

export type RestActionHandler = (
  input: FumiRestActionInput
) => FumiRestActionResult | Promise<FumiRestActionResult>

interface RegisteredHook<T> {
  readonly pluginSlug: string
  readonly priority: number
  readonly handler: T
}

export class FumiHookRegistry {
  private theContentHooks: Array<RegisteredHook<TheContentHandler>> = []
  private theTitleHooks: Array<RegisteredHook<TheTitleHandler>> = []
  private headFooterHooks: Array<RegisteredHook<HeadFooterHandler>> = []
  private restActionHooks: Array<RegisteredHook<RestActionHandler>> = []

  onTheContent(pluginSlug: string, handler: TheContentHandler, priority = 10): void {
    this.theContentHooks.push({ pluginSlug, priority, handler })
    this.theContentHooks.sort((a, b) => a.priority - b.priority)
  }

  onTheTitle(pluginSlug: string, handler: TheTitleHandler, priority = 10): void {
    this.theTitleHooks.push({ pluginSlug, priority, handler })
    this.theTitleHooks.sort((a, b) => a.priority - b.priority)
  }

  onHeadFooter(pluginSlug: string, handler: HeadFooterHandler, priority = 10): void {
    this.headFooterHooks.push({ pluginSlug, priority, handler })
    this.headFooterHooks.sort((a, b) => a.priority - b.priority)
  }

  onRestAction(pluginSlug: string, handler: RestActionHandler, priority = 10): void {
    this.restActionHooks.push({ pluginSlug, priority, handler })
    this.restActionHooks.sort((a, b) => a.priority - b.priority)
  }

  unregisterPlugin(pluginSlug: string): void {
    this.theContentHooks = this.theContentHooks.filter((h) => h.pluginSlug !== pluginSlug)
    this.theTitleHooks = this.theTitleHooks.filter((h) => h.pluginSlug !== pluginSlug)
    this.headFooterHooks = this.headFooterHooks.filter((h) => h.pluginSlug !== pluginSlug)
    this.restActionHooks = this.restActionHooks.filter((h) => h.pluginSlug !== pluginSlug)
  }

  async applyTheContent(html: string, ctx: FumiContentHookContext): Promise<string> {
    let current = html
    for (const entry of this.theContentHooks) {
      current = await entry.handler(current, ctx)
    }
    return current
  }

  async applyTheTitle(title: string, ctx: FumiContentHookContext): Promise<string> {
    let current = title
    for (const entry of this.theTitleHooks) {
      current = await entry.handler(current, ctx)
    }
    return current
  }

  async collectHeadFooter(ctx: FumiContentHookContext): Promise<{ readonly head: string; readonly footer: string }> {
    const headParts: string[] = []
    const footerParts: string[] = []
    for (const entry of this.headFooterHooks) {
      const res = await entry.handler(ctx)
      if (res.head) headParts.push(res.head)
      if (res.footer) footerParts.push(res.footer)
    }
    return {
      head: headParts.join("\n"),
      footer: footerParts.join("\n")
    }
  }

  async dispatchRestAction(input: FumiRestActionInput): Promise<FumiRestActionResult> {
    for (const entry of this.restActionHooks) {
      if (entry.pluginSlug === input.pluginSlug || entry.pluginSlug === "*") {
        const res = await entry.handler(input)
        if (res.handled) return res
      }
    }
    return { handled: false }
  }
}

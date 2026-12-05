import { UiSchema, type View } from "@effect/ui"
import { Html, HtmlServer } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { renderPluginUiScreen } from "../components/PluginUiRenderer"
import { extractPluginFormValues, type PluginUiScreen } from "../lib/plugin-ui"

/**
 * Lightweight SSR render helper for unit-testing `#ui/*` primitives under `bun test`
 * without requiring `@effect/ui` to be hoisted into the repository root `package.json`.
 */
export function renderWpHtml(
  render: (h: Html.H<never>) => View.Input<never, never>
): Effect.Effect<string> {
  const Harness = Html.component({
    name: "WpDesignSystemTestHarness",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: Schema.Never
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) => h.div.children(render(h))
  })
  return HtmlServer.renderToHtml(Harness, {}).pipe(Effect.map((r) => r.html))
}

const TestPluginMsg = UiSchema.TaggedEnum({
  Noop: {}
})

/**
 * SSR render helper for testing `PluginUiRenderer`'s deterministic `#ui/*` AST mapping.
 */
export function renderPluginUiScreenHtml(
  screen: PluginUiScreen,
  overrideValues?: Readonly<Record<string, string | boolean>>
): Effect.Effect<string> {
  const values = {
    ...extractPluginFormValues(screen),
    ...(overrideValues ?? {})
  }
  const Harness = Html.component({
    name: "PluginUiRendererTestHarness",
    props: Schema.Struct({}),
    model: Schema.Null,
    message: TestPluginMsg
  }).make({
    init: () => null,
    update: ($) => $.model,
    view: (h) =>
      renderPluginUiScreen(h, screen, {
        values,
        busyActionId: null,
        onTextChange: () => TestPluginMsg.Noop(),
        onCheckboxChange: () => TestPluginMsg.Noop(),
        onAction: () => TestPluginMsg.Noop()
      })
  })
  return HtmlServer.renderToHtml(Harness, {}).pipe(Effect.map((r) => r.html))
}

export { Plus, Settings, Sparkles } from "lucide"

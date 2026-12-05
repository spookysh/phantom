import { describe, expect, it } from "bun:test"
import type { PluginUiScreen as CorePluginUiScreen } from "@spookysh/core/extensions"
import { Effect } from "effect"
import {
  FumiPluginUiRenderer,
  PluginUiRenderer
} from "../src/components/PluginUiRenderer"
import { decodePluginUiScreen, type LegacyPluginUiScreen } from "#lib/plugin-ui"
import { renderPluginUiScreenHtml } from "#ui/test-utils"

describe("FumiPluginUiRenderer", () => {
  it("exports both FumiPluginUiRenderer and PluginUiRenderer", () => {
    expect(FumiPluginUiRenderer).toBeDefined()
    expect(PluginUiRenderer).toBe(FumiPluginUiRenderer)
  })

  it("renders a @spookysh/core/extensions PluginUiScreen deterministically without XSS", async () => {
    const screen: CorePluginUiScreen = {
      pluginSlug: "hello-fumi",
      title: "Hello Fumi Settings",
      subtitle: "Host-agnostic plugin UI test",
      root: {
        kind: "stack",
        direction: "vertical",
        children: [
          {
            kind: "callout",
            title: "Sandbox Active",
            message: "<script>alert(1)</script> escaped cleanly",
            variant: "ok"
          },
          {
            kind: "stat_row",
            stats: [
              { label: "Calls", value: "42" },
              { label: "Status", value: "Healthy" }
            ]
          },
          {
            kind: "card",
            title: "Configuration",
            children: [
              {
                kind: "form",
                actionId: "save_settings",
                submitLabel: "Save Options",
                fields: [
                  {
                    name: "greeting",
                    label: "Greeting",
                    kind: "text",
                    defaultValue: "Hello Fumi"
                  },
                  {
                    name: "enabled",
                    label: "Enable Banner",
                    kind: "checkbox",
                    defaultValue: true
                  }
                ]
              }
            ]
          }
        ]
      }
    }

    const decoded = decodePluginUiScreen(screen)
    expect(decoded._tag).toBe("Some")

    const html = await Effect.runPromise(renderPluginUiScreenHtml(screen))
    expect(html).toContain("Hello Fumi Settings")
    expect(html).toContain("Sandbox Active")
    expect(html).toContain("Save Options")
    expect(html).not.toContain("<script>alert(1)</script>")
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;")
  })

  it("renders a legacy _tag-based PluginUiScreen cleanly", async () => {
    const screen: LegacyPluginUiScreen = {
      title: "Legacy Screen",
      nodes: [
        { _tag: "PageHeader", title: "Legacy Plugin" },
        { _tag: "Notice", tone: "info", message: "All systems operational." }
      ]
    }

    const decoded = decodePluginUiScreen(screen)
    expect(decoded._tag).toBe("Some")

    const html = await Effect.runPromise(renderPluginUiScreenHtml(screen))
    expect(html).toContain("Legacy Plugin")
    expect(html).toContain("All systems operational.")
  })
})

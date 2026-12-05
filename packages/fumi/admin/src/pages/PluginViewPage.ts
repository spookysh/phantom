import { Command, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Cause, Schema } from "effect"
import { ArrowLeft, Loader2 } from "lucide"
import { WpButton } from "#ui/button"
import { Icon } from "#ui/icons"
import { WpNotice, WpPageHeader } from "#ui/page"
import { WpNavTabs } from "#ui/tabs"
import { PluginUiRenderer } from "~/components/PluginUiRenderer"
import { WpAdminShell } from "~/components/WpAdminShell"
import { PluginsListQuery, PluginUiQuery } from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

export const PluginViewPageProps = Schema.Struct({
  slug: Schema.String,
  page: Schema.optional(Schema.String)
})
export type PluginViewPageProps = typeof PluginViewPageProps.Type

const PluginViewPageMessage = UiSchema.TaggedEnum({
  ClickedBackToPlugins: {},
  ClickedSwitchPage: { page: Schema.String }
})

export const PluginViewPage = Html.component({
  name: "PluginViewPage",
  props: PluginViewPageProps,
  model: Schema.Null,
  message: PluginViewPageMessage,
  queries: {
    plugins: {
      query: PluginsListQuery,
      args: () => ({})
    },
    pluginUi: {
      query: PluginUiQuery,
      args: ({ props }) => ({
        slug: props.slug,
        ...(props.page !== undefined ? { page: props.page } : {})
      })
    }
  }
}).make({
  init: () => null,
  update: {
    ClickedBackToPlugins: ($) =>
      $.run(AdminNavigation.Plugins.push({ search: {} }).pipe(Command.asNoop)),
    ClickedSwitchPage: ($, { page }) =>
      $.run(
        AdminNavigation.PluginView.push({
          search: { slug: $.props.slug, page }
        }).pipe(Command.asNoop)
      )
  },
  view: (h) => {
    const slug = h.props.slug
    const activePage = h.props.page
    const installed =
      h.queries.plugins._tag === "Success" ? h.queries.plugins.value.installed : []
    const plugin = installed.find((p) => p.slug === slug)
    const adminPages = plugin?.manifest.hooks.adminPages ?? []
    const currentPageId = activePage || adminPages[0]?.id
    const uiQuery = h.queries.pluginUi
    const uiErrorMessage =
      uiQuery._tag === "Failure"
        ? (Cause.squash(uiQuery.cause) as { readonly message?: string } | undefined)?.message ||
          "Failed to render plugin UI."
        : null

    return WpAdminShell(h, {
      key: `shell-plugin-view-${slug}`,
      props: {
        activeSection: "plugins",
        activePath: `plugins:view:${slug}`
      },
      slots: {
        main: h.div.children(
          h.div.class("mt-[6px] mb-[6px]").children(
            WpButton(h, {
              variant: "link",
              onPress: PluginViewPageMessage.ClickedBackToPlugins()
            }).children(
              Icon(h, ArrowLeft, { class: "h-3.5 w-3.5" }),
              h.span("Back to Plugins")
            )
          ),

          !slug
            ? h.div.children(
                WpPageHeader(h, { title: "Plugin Settings" }),
                WpNotice(h, {
                  tone: "warning",
                  children: "No plugin slug was specified in the URL."
                })
              )
            : h.div.children(
                adminPages.length > 1 &&
                  WpNavTabs(h, {
                    variant: "classic",
                    ariaLabel: "Plugin admin pages",
                    class: "mb-[12px]",
                    items: adminPages.map((ap) => ({
                      key: ap.id,
                      label: ap.menuLabel || ap.title,
                      active: ap.id === currentPageId,
                      href: AdminRoute.PluginView.href({
                        search: { slug, page: ap.id }
                      }),
                      onClick: PluginViewPageMessage.ClickedSwitchPage({ page: ap.id })
                    }))
                  }),

                uiQuery._tag === "Initial" &&
                  h.div
                    .class("flex items-center gap-[8px] py-[32px] text-[13px] text-[#50575e]")
                    .children(
                      Icon(h, Loader2, { class: "h-4 w-4 animate-spin text-[#2271b1]" }),
                      h.span(`Rendering ${plugin?.name ?? slug} inside wasmi sandbox…`)
                    ),

                uiQuery._tag === "Failure" &&
                  h.div.children(
                    WpPageHeader(h, { title: plugin?.name ?? slug }),
                    WpNotice(h, {
                      tone: "error",
                      children: uiErrorMessage ?? "Failed to render plugin UI."
                    })
                  ),

                uiQuery._tag === "Success" &&
                  PluginUiRenderer(h, {
                    key: `renderer-${slug}-${currentPageId ?? "default"}`,
                    props: {
                      slug,
                      ...(currentPageId !== undefined ? { page: currentPageId } : {}),
                      initialScreen: uiQuery.value.screen,
                      initialFuelUsed: uiQuery.value.fuelUsed,
                      initialDurationMs: uiQuery.value.durationMs,
                      showTelemetry: true
                    }
                  })
              )
        )
      }
    })
  }
})

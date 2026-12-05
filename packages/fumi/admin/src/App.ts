import { Command, Component, Head, Mount, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { Loader2 } from "lucide"
import { AcfStudioPage } from "~/pages/AcfStudioPage"
import { InstallPage, LoginPage } from "~/pages/AuthPages"
import { BlockEditorPage } from "~/pages/BlockEditorPage"
import { CommentsPage } from "~/pages/CommentsPage"
import { DashboardPage } from "~/pages/DashboardPage"
import { DesignSystemPage } from "~/pages/DesignSystemPage"
import { MediaLibraryPage } from "~/pages/MediaLibraryPage"
import { PlatformHubPage } from "~/pages/PlatformHubPage"
import { PluginsPage } from "~/pages/PluginsPage"
import { PluginViewPage } from "~/pages/PluginViewPage"
import { PostsListPage } from "~/pages/PostsListPage"
import { SettingsPage } from "~/pages/SettingsPages"
import { SiteEditorPage } from "~/pages/SiteEditorPage"
import { TaxonomyPage } from "~/pages/TaxonomyPage"
import { ThemesPage } from "~/pages/ThemesPage"
import {
  SiteHealthPage,
  ToolsAvailablePage,
  ToolsExportPage,
  ToolsImportPage
} from "~/pages/ToolsPages"
import { ProfilePage, UserNewPage, UsersListPage } from "~/pages/UsersPages"
import { SessionProvider, SessionProviderLive } from "~/providers/SessionProvider"
import { WpQueriesLive } from "~/queries"
import { AdminNavigation, AdminRoute, pageTitleForRoute } from "~/routes"
import { Icon, RocketGhostMark } from "~/ui/icons"
import { Toaster, WpToaster } from "~/ui/toaster"

const RedirectMessage = UiSchema.TaggedEnum({
  TriggeredRedirect: { target: Schema.Literals(["install", "login", "dashboard"]), returnTo: Schema.optional(Schema.String) }
})

const AutoRedirectMount = Mount.make(
  "AutoRedirectMount",
  { args: { target: Schema.Literals(["install", "login", "dashboard"]), returnTo: Schema.optional(Schema.String) } },
  (_node: HTMLElement, args) =>
    Effect.succeed(RedirectMessage.TriggeredRedirect(args))
)

const RedirectNotice = Html.component({
  name: "RedirectNotice",
  props: Schema.Struct({
    target: Schema.Literals(["install", "login", "dashboard"]),
    returnTo: Schema.optional(Schema.String),
    label: Schema.String
  }),
  model: Schema.Null,
  message: RedirectMessage
}).make({
  init: () => null,
  update: {
    TriggeredRedirect: ($, { target, returnTo }) => {
      const cmd =
        target === "install"
          ? AdminNavigation.Install.replace()
          : target === "login"
            ? AdminNavigation.Login.replace({
                search: returnTo ? { redirect_to: returnTo } : {}
              })
            : AdminNavigation.DashboardSlash.replace()
      return $.run(cmd.pipe(Command.asNoop))
    }
  },
  view: (h) =>
    h.div
      .onMount(
        AutoRedirectMount({
          target: h.props.target,
          ...(h.props.returnTo !== undefined ? { returnTo: h.props.returnTo } : {})
        })
      )
      .class("flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f0f0f1] text-[#50575e]")
      .children(
        RocketGhostMark(h, { class: "h-12 w-12", tone: "ink" }),
        h.div.class("flex items-center gap-2 text-[14px]").children(
          Icon(h, Loader2, { class: "h-4 w-4 animate-spin text-[#2271b1]" }),
          h.span(h.props.label)
        )
      )
})

const AdminRouterOutlet = Html.component({
  name: "AdminRouterOutlet",
  props: Schema.Struct({
    route: AdminRoute
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { session: SessionProvider }
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    const route = h.props.route
    const session = h.reads.session
    const key = AdminRoute.printPath(route)

    if (session.loading) {
      return h.div
        .class("flex min-h-screen flex-col items-center justify-center gap-3 bg-[#f0f0f1] text-[#50575e]")
        .children(
          RocketGhostMark(h, { class: "h-12 w-12", tone: "ink" }),
          h.div.class("flex items-center gap-2 text-[14px]").children(
            Icon(h, Loader2, { class: "h-4 w-4 animate-spin text-[#2271b1]" }),
            h.span("Loading Spooky Admin…")
          )
        )
    }

    const status = session.status
    const installed = status?.installed ?? false
    const authenticated = status?.authenticated ?? false

    // Gate 1: Uninstalled site always goes to /wp-admin/install.php
    if (!installed && route._tag !== "Install") {
      return RedirectNotice(h, {
        key: "redir-install",
        props: { target: "install", label: "Starting Spooky Installation…" }
      })
    }

    // Gate 2: Installed site visiting /wp-admin/install.php goes to dashboard or login
    if (installed && route._tag === "Install") {
      return RedirectNotice(h, {
        key: "redir-installed",
        props: {
          target: authenticated ? "dashboard" : "login",
          label: authenticated ? "Opening Dashboard…" : "Redirecting to Log In…"
        }
      })
    }

    // Gate 3: Unauthenticated user on protected /wp-admin/* goes to /wp-login.php
    if (installed && !authenticated && route._tag !== "Login") {
      return RedirectNotice(h, {
        key: "redir-login",
        props: {
          target: "login",
          returnTo: key,
          label: "Redirecting to Log In…"
        }
      })
    }

    // Gate 4: Authenticated user visiting /wp-login.php goes to Dashboard
    if (installed && authenticated && route._tag === "Login") {
      return RedirectNotice(h, {
        key: "redir-already-authed",
        props: { target: "dashboard", label: "Opening Dashboard…" }
      })
    }

    return AdminRoute.match(route, {
      Install: () => InstallPage(h, { key: "install", props: {} }),
      Login: (r) =>
        LoginPage(h, {
          key: "login",
          props: {
            ...(r.search.redirect_to ? { redirectTo: r.search.redirect_to } : {}),
            ...(r.search.loggedout === "true" ? { loggedOut: true } : {})
          }
        }),
      DashboardSlash: () => DashboardPage(h, { key: "dashboard", props: {} }),
      DashboardBare: () => DashboardPage(h, { key: "dashboard", props: {} }),
      DashboardIndex: () => DashboardPage(h, { key: "dashboard", props: {} }),
      EditList: (r) =>
        PostsListPage(h, {
          key: `list-${r.search.post_type ?? "post"}-${r.search.post_status ?? "all"}-${r.search.s ?? ""}-${r.search.cat ?? ""}`,
          props: {
            postType: r.search.post_type || "post",
            ...(r.search.post_status ? { statusFilter: r.search.post_status } : {}),
            ...(r.search.s ? { searchFilter: r.search.s } : {}),
            ...(r.search.cat ? { categoryFilter: r.search.cat } : {})
          }
        }),
      PostNew: (r) =>
        BlockEditorPage(h, {
          key: `editor-new-${r.search.post_type ?? "post"}`,
          props: {
            postType: r.search.post_type || "post"
          }
        }),
      PostEdit: (r) => {
        const parsedId = r.search.post ? Number.parseInt(r.search.post, 10) : Number.NaN
        return BlockEditorPage(h, {
          key: `editor-post-${r.search.post ?? "new"}-${r.search.post_type ?? "post"}`,
          props: {
            postType: r.search.post_type || "post",
            ...(Number.isFinite(parsedId) && parsedId > 0 ? { postId: parsedId } : {})
          }
        })
      },
      MediaLibrary: () => MediaLibraryPage(h, { key: "media-lib", props: {} }),
      MediaNew: () =>
        MediaLibraryPage(h, { key: "media-new", props: { showUploaderByDefault: true } }),
      Taxonomy: (r) =>
        TaxonomyPage(h, {
          key: `tax-${r.search.taxonomy ?? "category"}`,
          props: {
            taxonomy: r.search.taxonomy === "post_tag" ? "post_tag" : "category"
          }
        }),
      Comments: (r) =>
        CommentsPage(h, {
          key: `comments-${r.search.comment_status ?? "all"}`,
          props: {
            ...(r.search.comment_status ? { initialStatus: r.search.comment_status } : {})
          }
        }),
      Themes: () => ThemesPage(h, { key: "themes", props: {} }),
      Plugins: (r) => {
        const initialTab = r.search.tab === "catalog" ? "catalog" : "installed"
        return PluginsPage(h, {
          key: `plugins-${initialTab}`,
          props: { initialTab }
        })
      },
      PluginView: (r) =>
        PluginViewPage(h, {
          key: `plugin-view-${r.search.slug ?? ""}-${r.search.page ?? ""}`,
          props: {
            slug: r.search.slug || "",
            ...(r.search.page ? { page: r.search.page } : {})
          }
        }),
      SiteEditor: () => SiteEditorPage(h, { key: "site-editor", props: {} }),
      Users: () => UsersListPage(h, { key: "users", props: {} }),
      UserNew: () => UserNewPage(h, { key: "user-new", props: {} }),
      Profile: () => ProfilePage(h, { key: "profile", props: {} }),
      Tools: () => ToolsAvailablePage(h, { key: "tools", props: {} }),
      ToolsImport: () => ToolsImportPage(h, { key: "tools-import", props: {} }),
      ToolsExport: () => ToolsExportPage(h, { key: "tools-export", props: {} }),
      SiteHealth: () => SiteHealthPage(h, { key: "site-health", props: {} }),
      DesignSystem: () => DesignSystemPage(h, { key: "design-system", props: {} }),
      AcfStudio: (r) => {
        const t = r.search.tab
        const initialTab =
          t === "post-types" || t === "taxonomies" ? t : "field-groups"
        return AcfStudioPage(h, {
          key: `acf-studio-${initialTab}`,
          props: { initialTab }
        })
      },
      PlatformHub: (r) => {
        const t = r.search.tab
        const initialTab =
          t === "redirects" || t === "security" || t === "forms" || t === "code" || t === "email"
            ? t
            : "overview"
        return PlatformHubPage(h, {
          key: `platform-hub-${initialTab}`,
          props: { initialTab }
        })
      },
      SettingsGeneral: () => SettingsPage(h, { key: "settings-general", props: { tab: "general" } }),
      SettingsWriting: () => SettingsPage(h, { key: "settings-writing", props: { tab: "writing" } }),
      SettingsReading: () => SettingsPage(h, { key: "settings-reading", props: { tab: "reading" } }),
      SettingsDiscussion: () =>
        SettingsPage(h, { key: "settings-discussion", props: { tab: "discussion" } }),
      SettingsMedia: () => SettingsPage(h, { key: "settings-media", props: { tab: "media" } }),
      SettingsPermalink: () =>
        SettingsPage(h, { key: "settings-permalinks", props: { tab: "permalinks" } }),
      NotFound: () => DashboardPage(h, { key: "fallback-dashboard", props: {} })
    })
  }
})

export const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AdminRoute }
})

export const AppNoDeps = Html.component({
  name: "WpAdminApp",
  props: Schema.Struct({
    route: AdminRoute
  }),
  model: Schema.Struct({
    route: AdminRoute
  }),
  message: AppMessage
}).make({
  init: ($) => ({ route: $.props.route }),
  update: {
    ChangedRoute: ($, { route }) => $.evolve({ route })
  },
  subscriptions: ({ model }) => [
    Router.subscription(AdminRoute, model.route, (route) =>
      AppMessage.ChangedRoute({ route })
    )
  ],
  head: ({ model }) => [
    Head.title(pageTitleForRoute(model.route, "Spooky"))
  ],
  view: (h, model) =>
    SessionProvider(h, {
      key: "session",
      props: {},
      view: () =>
        WpToaster(h, {
          key: "wp-toaster",
          children: AdminRouterOutlet(h, { key: "outlet", props: { route: model.route } })
        })
    })
})

export const App = AppNoDeps.pipe(
  Component.provide(SessionProviderLive),
  Component.provide(Toaster.layer),
  Component.provide(WpQueriesLive)
)

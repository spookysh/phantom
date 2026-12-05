import { Route, Router } from "@effect/ui"
import { Schema } from "effect"

const OptionalString = Schema.optional(Schema.String)

/**
 * Exhaustive Schema-typed route union for WordPress Admin (`wp-admin` & `wp-login.php`).
 * Uses absolute root paths so both `/wp-login.php` and `/wp-admin/*` resolve cleanly
 * inside the single SPA mounted at `/`.
 */
export const AdminRoute = Route.union({
  Login: Route.make("/wp-login.php", {
    search: {
      redirect_to: OptionalString,
      loggedout: OptionalString,
      action: OptionalString
    }
  }),
  Install: Route.make("/wp-admin/install.php"),
  DashboardSlash: Route.make("/wp-admin/"),
  DashboardBare: Route.make("/wp-admin"),
  DashboardIndex: Route.make("/wp-admin/index.php"),
  EditList: Route.make("/wp-admin/edit.php", {
    search: {
      post_type: OptionalString,
      post_status: OptionalString,
      s: OptionalString,
      cat: OptionalString,
      paged: OptionalString
    }
  }),
  PostNew: Route.make("/wp-admin/post-new.php", {
    search: {
      post_type: OptionalString
    }
  }),
  PostEdit: Route.make("/wp-admin/post.php", {
    search: {
      post: OptionalString,
      action: OptionalString,
      post_type: OptionalString
    }
  }),
  MediaLibrary: Route.make("/wp-admin/upload.php", {
    search: {
      mode: OptionalString,
      s: OptionalString
    }
  }),
  MediaNew: Route.make("/wp-admin/media-new.php"),
  Taxonomy: Route.make("/wp-admin/edit-tags.php", {
    search: {
      taxonomy: OptionalString,
      post_type: OptionalString
    }
  }),
  Comments: Route.make("/wp-admin/edit-comments.php", {
    search: {
      comment_status: OptionalString,
      s: OptionalString
    }
  }),
  Themes: Route.make("/wp-admin/themes.php"),
  Plugins: Route.make("/wp-admin/plugins.php", {
    search: {
      tab: OptionalString
    }
  }),
  PluginView: Route.make("/wp-admin/plugin.php", {
    search: {
      slug: OptionalString,
      page: OptionalString
    }
  }),
  SiteEditor: Route.make("/wp-admin/site-editor.php", {
    search: {
      postType: OptionalString,
      postId: OptionalString,
      canvas: OptionalString,
      path: OptionalString
    }
  }),
  Users: Route.make("/wp-admin/users.php", {
    search: {
      role: OptionalString,
      s: OptionalString
    }
  }),
  UserNew: Route.make("/wp-admin/user-new.php"),
  Profile: Route.make("/wp-admin/profile.php"),
  Tools: Route.make("/wp-admin/tools.php"),
  ToolsImport: Route.make("/wp-admin/import.php"),
  ToolsExport: Route.make("/wp-admin/export.php"),
  SiteHealth: Route.make("/wp-admin/site-health.php"),
  DesignSystem: Route.make("/wp-admin/design-system"),
  AcfStudio: Route.make("/wp-admin/acf.php", {
    search: {
      tab: OptionalString
    }
  }),
  PlatformHub: Route.make("/wp-admin/platform.php", {
    search: {
      tab: OptionalString
    }
  }),
  SettingsGeneral: Route.make("/wp-admin/options-general.php"),
  SettingsWriting: Route.make("/wp-admin/options-writing.php"),
  SettingsReading: Route.make("/wp-admin/options-reading.php"),
  SettingsDiscussion: Route.make("/wp-admin/options-discussion.php"),
  SettingsMedia: Route.make("/wp-admin/options-media.php"),
  SettingsPermalink: Route.make("/wp-admin/options-permalink.php"),
  NotFound: Route.make("/*")
})

export type AdminRoute = typeof AdminRoute.Type

export const AdminNavigation = Router.navigable(AdminRoute)

/** Returns a human-readable document title for any admin route. */
export function pageTitleForRoute(route: AdminRoute, siteTitle: string): string {
  const suffix = siteTitle ? ` ‹ ${siteTitle} — Spooky Admin` : " — Spooky Admin"
  switch (route._tag) {
    case "Login":
      return `Log In${suffix}`
    case "Install":
      return "Spooky › Installation"
    case "DashboardSlash":
    case "DashboardBare":
    case "DashboardIndex":
      return `Dashboard${suffix}`
    case "EditList": {
      const pt = route.search.post_type
      const label = !pt || pt === "post" ? "Posts" : pt === "page" ? "Pages" : pt
      return `${label}${suffix}`
    }
    case "PostNew": {
      const pt = route.search.post_type
      const label = !pt || pt === "post" ? "Post" : pt === "page" ? "Page" : pt
      return `Add New ${label}${suffix}`
    }
    case "PostEdit":
      return `Edit Post${suffix}`
    case "MediaLibrary":
      return `Media Library${suffix}`
    case "MediaNew":
      return `Upload New Media${suffix}`
    case "Taxonomy":
      return `${route.search.taxonomy === "post_tag" ? "Tags" : "Categories"}${suffix}`
    case "Comments":
      return `Comments${suffix}`
    case "Themes":
      return `Themes${suffix}`
    case "Plugins":
      return `Plugins${suffix}`
    case "PluginView":
      return `${route.search.slug ? `Plugin: ${route.search.slug}` : "Plugin"}${suffix}`
    case "SiteEditor":
      return `Editor${suffix}`
    case "Users":
      return `Users${suffix}`
    case "UserNew":
      return `Add New User${suffix}`
    case "Profile":
      return `Profile${suffix}`
    case "Tools":
      return `Tools${suffix}`
    case "ToolsImport":
      return `Import${suffix}`
    case "ToolsExport":
      return `Export${suffix}`
    case "SiteHealth":
      return `Site Health${suffix}`
    case "DesignSystem":
      return `Design System${suffix}`
    case "AcfStudio":
      return `ACF Studio${suffix}`
    case "PlatformHub":
      return `Platform${suffix}`
    case "SettingsGeneral":
      return `General Settings${suffix}`
    case "SettingsWriting":
      return `Writing Settings${suffix}`
    case "SettingsReading":
      return `Reading Settings${suffix}`
    case "SettingsDiscussion":
      return `Discussion Settings${suffix}`
    case "SettingsMedia":
      return `Media Settings${suffix}`
    case "SettingsPermalink":
      return `Permalink Settings${suffix}`
    case "NotFound":
      return `Not Found${suffix}`
  }
}

export type AdminNavSection =
  | "dashboard"
  | "posts"
  | "media"
  | "pages"
  | "comments"
  | "appearance"
  | "plugins"
  | "users"
  | "tools"
  | "acf"
  | "platform"
  | "settings"
  | `cpt:${string}`

export function navSectionForRoute(route: AdminRoute): AdminNavSection {
  switch (route._tag) {
    case "EditList":
    case "PostNew": {
      const pt = route.search.post_type
      if (!pt || pt === "post") return "posts"
      if (pt === "page") return "pages"
      return `cpt:${pt}`
    }
    case "PostEdit": {
      const pt = route.search.post_type
      if (pt && pt !== "post" && pt !== "page") return `cpt:${pt}`
      return pt === "page" ? "pages" : "posts"
    }
    case "Taxonomy":
      return "posts"
    case "MediaLibrary":
    case "MediaNew":
      return "media"
    case "Comments":
      return "comments"
    case "Themes":
    case "SiteEditor":
      return "appearance"
    case "Plugins":
    case "PluginView":
      return "plugins"
    case "Users":
    case "UserNew":
    case "Profile":
      return "users"
    case "Tools":
    case "ToolsImport":
    case "ToolsExport":
    case "SiteHealth":
    case "DesignSystem":
      return "tools"
    case "AcfStudio":
      return "acf"
    case "PlatformHub":
      return "platform"
    case "SettingsGeneral":
    case "SettingsWriting":
    case "SettingsReading":
    case "SettingsDiscussion":
    case "SettingsMedia":
    case "SettingsPermalink":
      return "settings"
    default:
      return "dashboard"
  }
}

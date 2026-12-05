import { Command, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Option, Schema } from "effect"
import {
  Blocks,
  ChevronLeft,
  ChevronRight,
  Database,
  ExternalLink,
  FileText,
  Gauge,
  Home,
  Image,
  LogOut,
  MessageSquare,
  Paintbrush,
  Pin,
  Plug,
  Plus,
  Settings,
  Shield,
  User,
  Users,
  Wrench
} from "lucide"
import type { IconNode } from "lucide"
import { cn } from "#lib/cn"
import { Icon, RocketGhostMark } from "#ui/icons"
import { wpStyles } from "#ui/wp-styles"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { AcfRegistryQuery, PluginsListQuery } from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

export const WpAdminShellProps = Schema.Struct({
  activeSection: Schema.String,
  activePath: Schema.String
})
export type WpAdminShellProps = typeof WpAdminShellProps.Type

const WpAdminShellModel = Schema.Struct({
  collapsed: Schema.Boolean,
  newMenuOpen: Schema.Boolean,
  profileMenuOpen: Schema.Boolean
})

const WpAdminShellMessage = UiSchema.TaggedEnum({
  ToggledCollapsed: {},
  ToggledNewMenu: {},
  ClosedNewMenu: {},
  ToggledProfileMenu: {},
  ClosedProfileMenu: {},
  ClickedNavHref: { href: Schema.String },
  ClickedSignOut: {}
})

interface SubmenuItem {
  readonly label: string
  readonly href: string
  readonly matchKey: string
}

interface NavItem {
  readonly section: string
  readonly label: string
  readonly href: string
  readonly icon: IconNode
  readonly dividerAfter?: boolean | undefined
  readonly submenu?: ReadonlyArray<SubmenuItem> | undefined
}

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  {
    section: "dashboard",
    label: "Dashboard",
    href: AdminRoute.DashboardSlash.href(),
    icon: Gauge,
    dividerAfter: true
  },
  {
    section: "posts",
    label: "Posts",
    href: AdminRoute.EditList.href({ search: {} }),
    icon: Pin,
    submenu: [
      { label: "All Posts", href: AdminRoute.EditList.href({ search: {} }), matchKey: "posts:all" },
      { label: "Add New Post", href: AdminRoute.PostNew.href({ search: {} }), matchKey: "posts:new" },
      { label: "Categories", href: AdminRoute.Taxonomy.href({ search: { taxonomy: "category" } }), matchKey: "posts:category" },
      { label: "Tags", href: AdminRoute.Taxonomy.href({ search: { taxonomy: "post_tag" } }), matchKey: "posts:post_tag" }
    ]
  },
  {
    section: "media",
    label: "Media",
    href: AdminRoute.MediaLibrary.href({ search: {} }),
    icon: Image,
    submenu: [
      { label: "Library", href: AdminRoute.MediaLibrary.href({ search: {} }), matchKey: "media:library" },
      { label: "Add New Media File", href: AdminRoute.MediaNew.href(), matchKey: "media:new" }
    ]
  },
  {
    section: "pages",
    label: "Pages",
    href: AdminRoute.EditList.href({ search: { post_type: "page" } }),
    icon: FileText,
    submenu: [
      { label: "All Pages", href: AdminRoute.EditList.href({ search: { post_type: "page" } }), matchKey: "pages:all" },
      { label: "Add New Page", href: AdminRoute.PostNew.href({ search: { post_type: "page" } }), matchKey: "pages:new" }
    ]
  },
  {
    section: "comments",
    label: "Comments",
    href: AdminRoute.Comments.href({ search: {} }),
    icon: MessageSquare,
    dividerAfter: true
  },
  {
    section: "appearance",
    label: "Appearance",
    href: AdminRoute.Themes.href(),
    icon: Paintbrush,
    submenu: [
      { label: "Themes", href: AdminRoute.Themes.href(), matchKey: "appearance:themes" },
      { label: "Editor", href: AdminRoute.SiteEditor.href({ search: {} }), matchKey: "appearance:editor" }
    ]
  },
  {
    section: "users",
    label: "Users",
    href: AdminRoute.Users.href({ search: {} }),
    icon: Users,
    submenu: [
      { label: "All Users", href: AdminRoute.Users.href({ search: {} }), matchKey: "users:all" },
      { label: "Add New User", href: AdminRoute.UserNew.href(), matchKey: "users:new" },
      { label: "Profile", href: AdminRoute.Profile.href(), matchKey: "users:profile" }
    ]
  },
  {
    section: "tools",
    label: "Tools",
    href: AdminRoute.Tools.href(),
    icon: Wrench,
    submenu: [
      { label: "Available Tools", href: AdminRoute.Tools.href(), matchKey: "tools:available" },
      { label: "Import", href: AdminRoute.ToolsImport.href(), matchKey: "tools:import" },
      { label: "Export", href: AdminRoute.ToolsExport.href(), matchKey: "tools:export" },
      { label: "Site Health", href: AdminRoute.SiteHealth.href(), matchKey: "tools:health" },
      { label: "Design System", href: AdminRoute.DesignSystem.href(), matchKey: "tools:design-system" }
    ]
  },
  {
    section: "acf",
    label: "ACF",
    href: AdminRoute.AcfStudio.href({ search: {} }),
    icon: Database,
    submenu: [
      { label: "Field Groups", href: AdminRoute.AcfStudio.href({ search: { tab: "field-groups" } }), matchKey: "acf:field-groups" },
      { label: "Post Types", href: AdminRoute.AcfStudio.href({ search: { tab: "post-types" } }), matchKey: "acf:post-types" },
      { label: "Taxonomies", href: AdminRoute.AcfStudio.href({ search: { tab: "taxonomies" } }), matchKey: "acf:taxonomies" }
    ]
  },
  {
    section: "platform",
    label: "Platform",
    href: AdminRoute.PlatformHub.href({ search: {} }),
    icon: Shield,
    submenu: [
      { label: "Overview", href: AdminRoute.PlatformHub.href({ search: { tab: "overview" } }), matchKey: "platform:overview" },
      { label: "Redirects", href: AdminRoute.PlatformHub.href({ search: { tab: "redirects" } }), matchKey: "platform:redirects" },
      { label: "Security & Shield", href: AdminRoute.PlatformHub.href({ search: { tab: "security" } }), matchKey: "platform:security" },
      { label: "Forms Inbox", href: AdminRoute.PlatformHub.href({ search: { tab: "forms" } }), matchKey: "platform:forms" },
      { label: "Code & Cookies", href: AdminRoute.PlatformHub.href({ search: { tab: "code" } }), matchKey: "platform:code" },
      { label: "Email Delivery", href: AdminRoute.PlatformHub.href({ search: { tab: "email" } }), matchKey: "platform:email" }
    ]
  },
  {
    section: "settings",
    label: "Settings",
    href: AdminRoute.SettingsGeneral.href(),
    icon: Settings,
    submenu: [
      { label: "General", href: AdminRoute.SettingsGeneral.href(), matchKey: "settings:general" },
      { label: "Writing", href: AdminRoute.SettingsWriting.href(), matchKey: "settings:writing" },
      { label: "Reading", href: AdminRoute.SettingsReading.href(), matchKey: "settings:reading" },
      { label: "Discussion", href: AdminRoute.SettingsDiscussion.href(), matchKey: "settings:discussion" },
      { label: "Media", href: AdminRoute.SettingsMedia.href(), matchKey: "settings:media" },
      { label: "Permalinks", href: AdminRoute.SettingsPermalink.href(), matchKey: "settings:permalinks" }
    ]
  }
]

function pushHref(href: string) {
  const parsed = AdminRoute.parse(href)
  if (Option.isNone(parsed)) {
    return AdminNavigation.DashboardSlash.push().pipe(Command.asNoop)
  }
  return AdminRoute.match(parsed.value, {
    Login: (r) => AdminNavigation.Login.push({ search: r.search }).pipe(Command.asNoop),
    Install: () => AdminNavigation.Install.push().pipe(Command.asNoop),
    DashboardSlash: () => AdminNavigation.DashboardSlash.push().pipe(Command.asNoop),
    DashboardBare: () => AdminNavigation.DashboardSlash.push().pipe(Command.asNoop),
    DashboardIndex: () => AdminNavigation.DashboardSlash.push().pipe(Command.asNoop),
    EditList: (r) => AdminNavigation.EditList.push({ search: r.search }).pipe(Command.asNoop),
    PostNew: (r) => AdminNavigation.PostNew.push({ search: r.search }).pipe(Command.asNoop),
    PostEdit: (r) => AdminNavigation.PostEdit.push({ search: r.search }).pipe(Command.asNoop),
    MediaLibrary: (r) => AdminNavigation.MediaLibrary.push({ search: r.search }).pipe(Command.asNoop),
    MediaNew: () => AdminNavigation.MediaNew.push().pipe(Command.asNoop),
    Taxonomy: (r) => AdminNavigation.Taxonomy.push({ search: r.search }).pipe(Command.asNoop),
    Comments: (r) => AdminNavigation.Comments.push({ search: r.search }).pipe(Command.asNoop),
    Themes: () => AdminNavigation.Themes.push().pipe(Command.asNoop),
    Plugins: (r) => AdminNavigation.Plugins.push({ search: r.search }).pipe(Command.asNoop),
    PluginView: (r) => AdminNavigation.PluginView.push({ search: r.search }).pipe(Command.asNoop),
    SiteEditor: (r) => AdminNavigation.SiteEditor.push({ search: r.search }).pipe(Command.asNoop),
    Users: (r) => AdminNavigation.Users.push({ search: r.search }).pipe(Command.asNoop),
    UserNew: () => AdminNavigation.UserNew.push().pipe(Command.asNoop),
    Profile: () => AdminNavigation.Profile.push().pipe(Command.asNoop),
    Tools: () => AdminNavigation.Tools.push().pipe(Command.asNoop),
    ToolsImport: () => AdminNavigation.ToolsImport.push().pipe(Command.asNoop),
    ToolsExport: () => AdminNavigation.ToolsExport.push().pipe(Command.asNoop),
    SiteHealth: () => AdminNavigation.SiteHealth.push().pipe(Command.asNoop),
    DesignSystem: () => AdminNavigation.DesignSystem.push().pipe(Command.asNoop),
    AcfStudio: (r) => AdminNavigation.AcfStudio.push({ search: r.search }).pipe(Command.asNoop),
    PlatformHub: (r) => AdminNavigation.PlatformHub.push({ search: r.search }).pipe(Command.asNoop),
    SettingsGeneral: () => AdminNavigation.SettingsGeneral.push().pipe(Command.asNoop),
    SettingsWriting: () => AdminNavigation.SettingsWriting.push().pipe(Command.asNoop),
    SettingsReading: () => AdminNavigation.SettingsReading.push().pipe(Command.asNoop),
    SettingsDiscussion: () => AdminNavigation.SettingsDiscussion.push().pipe(Command.asNoop),
    SettingsMedia: () => AdminNavigation.SettingsMedia.push().pipe(Command.asNoop),
    SettingsPermalink: () => AdminNavigation.SettingsPermalink.push().pipe(Command.asNoop),
    NotFound: () => AdminNavigation.DashboardSlash.push().pipe(Command.asNoop)
  })
}

export const WpAdminShell = Html.component({
  name: "WpAdminShell",
  props: WpAdminShellProps,
  model: WpAdminShellModel,
  message: WpAdminShellMessage,
  reads: { session: SessionProvider },
  queries: {
    acfRegistry: {
      query: AcfRegistryQuery,
      args: () => ({})
    },
    plugins: {
      query: PluginsListQuery,
      args: () => ({})
    }
  },
  slots: ["main"]
}).make({
  init: () => ({
    collapsed: false,
    newMenuOpen: false,
    profileMenuOpen: false
  }),
  update: {
    ToggledCollapsed: ($) => $.evolve({ collapsed: (c) => !c }),
    ToggledNewMenu: ($) =>
      $.evolve({ newMenuOpen: (o) => !o, profileMenuOpen: false }),
    ClosedNewMenu: ($) => $.evolve({ newMenuOpen: false }),
    ToggledProfileMenu: ($) =>
      $.evolve({ profileMenuOpen: (o) => !o, newMenuOpen: false }),
    ClosedProfileMenu: ($) => $.evolve({ profileMenuOpen: false }),
    ClickedNavHref: ($, { href }) =>
      $.evolve({ newMenuOpen: false, profileMenuOpen: false }).run(pushHref(href)),
    ClickedSignOut: ($) =>
      $.evolve({ profileMenuOpen: false }).send(
        SessionProvider,
        SessionMessage.RequestedSignOut()
      )
  },
  view: (h, model) => {
    const status = h.reads.session.status
    const siteTitle = status?.siteTitle || "Spooky"
    const displayName = status?.user?.name || status?.user?.username || "admin"
    const pendingComments = status?.counts.pendingComments ?? 0
    const activeSection = h.props.activeSection
    const activePath = h.props.activePath
    const customPostTypes =
      h.queries.acfRegistry._tag === "Success" ? h.queries.acfRegistry.value.postTypes : []
    const installedPlugins =
      h.queries.plugins._tag === "Success" ? h.queries.plugins.value.installed : []
    const activePlugins = installedPlugins.filter((p) => p.status === "active")
    const activePluginsCount = activePlugins.length

    const activePluginAdminSubmenu: ReadonlyArray<SubmenuItem> = activePlugins.flatMap((plugin) => {
      if (!plugin.approvedGrants.includes("admin_ui")) return []
      const pages = plugin.manifest.hooks.adminPages ?? []
      if (pages.length === 0) return []
      const first = pages[0]!
      return [
        {
          label: first.menuLabel || plugin.name,
          href: AdminRoute.PluginView.href({
            search: { slug: plugin.slug, page: first.id }
          }),
          matchKey: `plugins:view:${plugin.slug}`
        }
      ]
    })

    const pluginsNavItem: NavItem = {
      section: "plugins",
      label: "Plugins",
      href: AdminRoute.Plugins.href({ search: {} }),
      icon: Plug,
      submenu: [
        {
          label: "Installed Plugins",
          href: AdminRoute.Plugins.href({ search: {} }),
          matchKey: "plugins:installed"
        },
        {
          label: "Add New Plugin",
          href: AdminRoute.Plugins.href({ search: { tab: "catalog" } }),
          matchKey: "plugins:catalog"
        },
        ...activePluginAdminSubmenu
      ]
    }

    const cptNavItems: ReadonlyArray<NavItem> = customPostTypes.map((cpt) => ({
      section: `cpt:${cpt.slug}`,
      label: cpt.pluralLabel || cpt.slug,
      href: AdminRoute.EditList.href({ search: { post_type: cpt.slug } }),
      icon: Blocks,
      submenu: [
        {
          label: `All ${cpt.pluralLabel || cpt.slug}`,
          href: AdminRoute.EditList.href({ search: { post_type: cpt.slug } }),
          matchKey: `cpt:${cpt.slug}:all`
        },
        {
          label: `Add New ${cpt.singularLabel || cpt.slug}`,
          href: AdminRoute.PostNew.href({ search: { post_type: cpt.slug } }),
          matchKey: `cpt:${cpt.slug}:new`
        }
      ]
    }))

    // Insert registered Custom Post Types right after Pages (idx 4),
    // and classic Plugins right after Appearance (idx 6).
    const allNavItems: ReadonlyArray<NavItem> = [
      ...NAV_ITEMS.slice(0, 4),
      ...cptNavItems,
      ...NAV_ITEMS.slice(4, 6),
      pluginsNavItem,
      ...NAV_ITEMS.slice(6)
    ]

    return h.div.class("min-h-screen bg-[#f0f0f1] text-[#3c434a]").children(
      // Upstream #wpadminbar: fixed 32px #1d2327 top bar
      h.header
        .attr("id", "wpadminbar")
        .class(
          "fixed top-0 right-0 left-0 z-[99999] flex h-[32px] items-center justify-between bg-[#1d2327] px-0 text-[13px] font-normal leading-[32px] text-[#f0f0f1] select-none"
        )
        .children(
          h.div.class("flex h-[32px] items-center").children(
            // Spooky Rocket Ghost mark -> Dashboard
            h.a
              .attrs({ href: AdminRoute.DashboardSlash.href(), title: "Spooky Dashboard" })
              .on("click", WpAdminShellMessage.ClickedNavHref({ href: AdminRoute.DashboardSlash.href() }), {
                preventDefault: "always"
              })
              .class(
                "inline-flex h-[32px] items-center px-[8px] text-[#a7aaad] no-underline hover:bg-[#2c3338] hover:text-[#72aee6]"
              )
              .children(RocketGhostMark(h, { class: "h-[20px] w-[20px]", inverted: true })),

            // Site Title -> Visit Site
            h.a
              .attrs({ href: "/", target: "_blank", rel: "noopener" })
              .class(
                "inline-flex h-[32px] items-center gap-[6px] px-[8px] text-[#f0f0f1] no-underline hover:bg-[#2c3338] hover:text-[#72aee6]"
              )
              .children(
                Icon(h, Home, { class: "h-[15px] w-[15px] text-[#a7aaad]" }),
                h.span.class("max-w-[180px] truncate").children(siteTitle),
                Icon(h, ExternalLink, { class: "h-[12px] w-[12px] text-[#a7aaad]" })
              ),

            // Pending Comments shortcut
            h.a
              .attrs({ href: AdminRoute.Comments.href({ search: {} }), title: "Comments" })
              .on("click", WpAdminShellMessage.ClickedNavHref({ href: AdminRoute.Comments.href({ search: {} }) }), {
                preventDefault: "always"
              })
              .class(
                "inline-flex h-[32px] items-center gap-[5px] px-[8px] text-[#f0f0f1] no-underline hover:bg-[#2c3338] hover:text-[#72aee6]"
              )
              .children(
                Icon(h, MessageSquare, { class: "h-[15px] w-[15px] text-[#a7aaad]" }),
                h.span.class("text-[13px]").children(String(pendingComments))
              ),

            // + New Dropdown
            h.div.class("relative h-[32px]").children(
              h.button
                .attrs({ type: "button", "aria-expanded": model.newMenuOpen ? "true" : "false" })
                .on("click", WpAdminShellMessage.ToggledNewMenu())
                .class(
                  cn(
                    "inline-flex h-[32px] items-center gap-[5px] px-[8px] text-[13px] text-[#f0f0f1] hover:bg-[#2c3338] hover:text-[#72aee6]",
                    model.newMenuOpen && "bg-[#2c3338] text-[#72aee6]"
                  )
                )
                .children(
                  Icon(h, Plus, { class: "h-[15px] w-[15px] text-[#a7aaad]" }),
                  h.span("New")
                ),
              model.newMenuOpen &&
                h.div
                  .class(
                    "absolute top-[32px] left-0 z-[100000] min-w-[140px] bg-[#2c3338] py-[6px] shadow-[0_3px_5px_rgba(0,0,0,0.2)]"
                  )
                  .children(
                    ...[
                      { label: "Post", href: AdminRoute.PostNew.href({ search: {} }) },
                      { label: "Media", href: AdminRoute.MediaNew.href() },
                      { label: "Page", href: AdminRoute.PostNew.href({ search: { post_type: "page" } }) },
                      { label: "User", href: AdminRoute.UserNew.href() }
                    ].map((item) =>
                      h.a
                        .key(item.label)
                        .attrs({ href: item.href })
                        .on("click", WpAdminShellMessage.ClickedNavHref({ href: item.href }), {
                          preventDefault: "always"
                        })
                        .class(
                          "block px-[12px] py-[4px] text-[13px] leading-[1.6] text-[#f0f6fc]/70 no-underline hover:text-[#72aee6]"
                        )
                        .children(item.label)
                    )
                  )
            )
          ),

          // Right side: Howdy, <user> profile menu
          h.div.class("relative h-[32px]").children(
            h.button
              .attrs({ type: "button", "aria-expanded": model.profileMenuOpen ? "true" : "false" })
              .on("click", WpAdminShellMessage.ToggledProfileMenu())
              .class(
                cn(
                  "inline-flex h-[32px] items-center gap-[6px] px-[10px] text-[13px] text-[#f0f0f1] hover:bg-[#2c3338] hover:text-[#72aee6]",
                  model.profileMenuOpen && "bg-[#2c3338] text-[#72aee6]"
                )
              )
              .children(
                h.span.children(`Howdy, ${displayName}`),
                h.span
                  .class(
                    "inline-flex h-[18px] w-[18px] items-center justify-center rounded-[2px] bg-[#3c434a] text-[10px] leading-none font-semibold text-white uppercase"
                  )
                  .children(displayName.slice(0, 1))
              ),
            model.profileMenuOpen &&
              h.div
                .class(
                  "absolute top-[32px] right-0 z-[100000] min-w-[180px] bg-[#2c3338] py-[8px] shadow-[0_3px_5px_rgba(0,0,0,0.2)]"
                )
                .children(
                  h.div.class("mb-[4px] border-b border-[#3c434a] px-[12px] pb-[8px] leading-[1.4]").children(
                    h.div.class("truncate text-[13px] font-medium text-white").children(displayName),
                    status?.user?.email &&
                      h.div.class("truncate text-[11px] text-[#a7aaad]").children(status.user.email)
                  ),
                  h.a
                    .attrs({ href: AdminRoute.Profile.href() })
                    .on("click", WpAdminShellMessage.ClickedNavHref({ href: AdminRoute.Profile.href() }), {
                      preventDefault: "always"
                    })
                    .class(
                      "flex items-center gap-[8px] px-[12px] py-[5px] text-[13px] leading-[1.4] text-[#f0f6fc]/80 no-underline hover:text-[#72aee6]"
                    )
                    .children(
                      Icon(h, User, { class: "h-[14px] w-[14px]" }),
                      h.span("Edit Profile")
                    ),
                  h.button
                    .attrs({ type: "button" })
                    .on("click", WpAdminShellMessage.ClickedSignOut())
                    .class(
                      "flex w-full items-center gap-[8px] px-[12px] py-[5px] text-left text-[13px] leading-[1.4] text-[#f0f6fc]/80 hover:text-[#f86368]"
                    )
                    .children(
                      Icon(h, LogOut, { class: "h-[14px] w-[14px]" }),
                      h.span("Log Out")
                    )
                )
          )
        ),

      // Main layout below 32px Admin Bar
      h.div.class("flex min-h-screen pt-[32px]").children(
        // Upstream #adminmenuwrap: fixed 160px (36px collapsed) dark sidebar
        h.aside
          .attr("id", "adminmenuwrap")
          .class(
            cn(
              "fixed top-[32px] bottom-0 left-0 z-40 flex flex-col overflow-y-auto bg-[#1d2327] pt-[12px] text-[#f0f0f1] transition-[width] duration-150 select-none",
              model.collapsed ? "w-[36px]" : "w-[160px]"
            )
          )
          .children(
            h.nav.attr("aria-label", "Main menu").class("flex-1").children(
              allNavItems.map((item) => {
                const isActive = item.section === activeSection
                const hasExpandedSubmenu = Boolean(!model.collapsed && isActive && item.submenu)
                return h.div.key(item.section).children(
                  h.a
                    .attrs({ href: item.href, title: item.label })
                    .on("click", WpAdminShellMessage.ClickedNavHref({ href: item.href }), {
                      preventDefault: "always"
                    })
                    .class(
                      cn(
                        "group flex min-h-[34px] items-center no-underline transition-colors",
                        isActive
                          ? cn(
                              "bg-[#2271b1] font-semibold text-white",
                              !hasExpandedSubmenu && "wp-nav-active"
                            )
                          : "font-normal text-[#f0f0f1] hover:bg-[#191e23] hover:text-[#72aee6]"
                      )
                    )
                    .children(
                      h.span.class("flex h-[34px] w-[36px] shrink-0 items-center justify-center").children(
                        Icon(h, item.icon, {
                          class: cn(
                            "h-[18px] w-[18px]",
                            isActive
                              ? "text-white"
                              : "text-[#a7aaad] group-hover:text-[#72aee6]"
                          )
                        })
                      ),
                      !model.collapsed &&
                        h.span
                          .class("flex-1 truncate py-[8px] pr-[8px] text-[14px] leading-[1.3]")
                          .children(item.label),
                      !model.collapsed &&
                        item.section === "comments" &&
                        pendingComments > 0 &&
                        h.span
                          .class(
                            "mr-[8px] inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#d63638] px-[5px] text-[11px] leading-[17px] font-semibold text-white"
                          )
                          .children(String(pendingComments)),
                      !model.collapsed &&
                        item.section === "plugins" &&
                        activePluginsCount > 0 &&
                        h.span
                          .attr("data-plugins-active-count", String(activePluginsCount))
                          .class(
                            cn(
                              "mr-[8px] inline-flex min-w-[18px] items-center justify-center rounded-full px-[5px] text-[11px] leading-[17px] font-semibold text-white",
                              isActive ? "bg-white/25" : "bg-[#2271b1]"
                            )
                          )
                          .children(String(activePluginsCount))
                    ),

                  // Expanded submenu (#2c3338) for active section
                  hasExpandedSubmenu &&
                    item.submenu &&
                    h.ul.class("m-0 list-none bg-[#2c3338] py-[7px] pl-0").children(
                      item.submenu.map((sub) => {
                        const subActive = activePath === sub.matchKey
                        return h.li.key(sub.matchKey).children(
                          h.a
                            .attrs({ href: sub.href })
                            .on("click", WpAdminShellMessage.ClickedNavHref({ href: sub.href }), {
                              preventDefault: "always"
                            })
                            .class(
                              cn(
                                "block px-[12px] py-[5px] text-[13px] leading-[1.4] no-underline transition-colors",
                                subActive
                                  ? "font-semibold text-white"
                                  : "font-normal text-[#f0f6fc]/70 hover:text-[#72aee6]"
                              )
                            )
                            .children(sub.label)
                        )
                      })
                    ),

                  // Classic menu group separator
                  item.dividerAfter && h.div.attr("aria-hidden", "true").class("mb-[6px] h-[5px]")
                )
              })
            ),

            // Collapse Menu Footer Toggle
            h.button
              .attrs({ type: "button", title: model.collapsed ? "Expand menu" : "Collapse menu" })
              .on("click", WpAdminShellMessage.ToggledCollapsed())
              .class(
                "flex min-h-[34px] items-center text-[13px] leading-[1.3] text-[#a7aaad] hover:text-[#72aee6]"
              )
              .children(
                h.span.class("flex h-[34px] w-[36px] shrink-0 items-center justify-center").children(
                  Icon(h, model.collapsed ? ChevronRight : ChevronLeft, { class: "h-[16px] w-[16px]" })
                ),
                !model.collapsed && h.span.class("pr-[8px]").children("Collapse menu")
              )
          ),

        // Upstream #wpcontent + .wrap + #wpfooter
        h.div
          .attr("id", "wpcontent")
          .class(
            cn(
              "flex min-h-[calc(100vh-32px)] flex-1 flex-col pl-[20px] transition-[margin-left] duration-150",
              model.collapsed ? "ml-[36px]" : "ml-[160px]"
            )
          )
          .children(
            h.main.class(cn("flex-1", wpStyles.wrap)).children(h.slots.main),
            h.footer
              .attr("id", "wpfooter")
              .class(
                "flex flex-wrap items-center justify-between gap-[8px] px-0 py-[10px] pr-[20px] text-[13px] text-[#50575e]"
              )
              .children(
                h.span
                  .class("italic")
                  .children(
                    "Thank you for creating with Spooky · Compatible with WordPress® 7.1.5 Block Themes & REST API."
                  ),
                h.span("Version 7.1.5")
              )
          )
      )
    )
  }
})

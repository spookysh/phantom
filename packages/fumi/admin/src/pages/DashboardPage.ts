import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import {
  Check,
  ExternalLink,
  FileText,
  Layers,
  MessageSquare,
  Paintbrush,
  PenSquare,
  Pin,
  Sparkles,
  Trash2
} from "lucide"
import { wpApi } from "#lib/wp-api"
import { extractDisplayText } from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { Icon } from "#ui/icons"
import { WpFieldLabel, WpInput, WpTextarea } from "#ui/input"
import { WpRowActions } from "#ui/list-table"
import { WpPageHeader } from "#ui/page"
import { WpPostbox, WpWelcomePanel } from "#ui/postbox"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import {
  CommentsListQuery,
  CommentsTag,
  PostsListQuery,
  PostsTag,
  StatusTag
} from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

const DashboardModel = Schema.Struct({
  welcomeDismissed: Schema.Boolean,
  draftTitle: Schema.String,
  draftContent: Schema.String,
  savingDraft: Schema.Boolean
})

const DashboardMessage = UiSchema.TaggedEnum({
  DismissedWelcome: {},
  UpdatedDraftTitle: { value: Schema.String },
  UpdatedDraftContent: { value: Schema.String },
  SubmittedQuickDraft: {},
  SavedQuickDraft: { title: Schema.String },
  FailedQuickDraft: { message: Schema.String },
  ModeratedComment: { id: Schema.Number, status: Schema.Literals(["approved", "hold", "spam", "trash"]) },
  FinishedModeration: { message: Schema.String },
  FailedModeration: { message: Schema.String },
  NavigatedTo: { route: Schema.Literals(["posts", "pages", "comments", "new-post", "new-page", "site-editor", "themes"]) },
  OpenedPostEdit: { id: Schema.Number }
})

class CreateQuickDraftCommand extends Command.Service<CreateQuickDraftCommand>()(
  "dashboard/CreateQuickDraft",
  {
    args: { title: Schema.String, content: Schema.String },
    success: DashboardMessage,
    mode: "queue",
    invalidates: () => [PostsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ title, content }) => {
    const blockHtml = content.trim()
      ? `<!-- wp:paragraph -->\n<p>${content.trim().replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>\n<!-- /wp:paragraph -->`
      : ""
    return wpApi
      .createPost("post", {
        title: title.trim() || "(Untitled Draft)",
        content: blockHtml,
        status: "draft"
      })
      .pipe(
        Effect.match({
          onSuccess: (post) =>
            DashboardMessage.SavedQuickDraft({
              title: extractDisplayText(post.title) || "(Untitled Draft)"
            }),
          onFailure: (err) => DashboardMessage.FailedQuickDraft({ message: err.message })
        })
      )
  })
}

class ModerateDashboardCommentCommand extends Command.Service<ModerateDashboardCommentCommand>()(
  "dashboard/ModerateComment",
  {
    args: { id: Schema.Number, status: Schema.Literals(["approved", "hold", "spam", "trash"]) },
    success: DashboardMessage,
    mode: "queue",
    invalidates: () => [CommentsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ id, status }) =>
    (status === "trash"
      ? wpApi.deleteComment(id, false)
      : wpApi.updateComment(id, { status })
    ).pipe(
      Effect.match({
        onSuccess: () => DashboardMessage.FinishedModeration({ message: `Comment marked as ${status}.` }),
        onFailure: (err) => DashboardMessage.FailedModeration({ message: err.message })
      })
    )
  )
}

const DashboardPageBase = Html.component({
  name: "DashboardPage",
  props: Schema.Struct({}),
  model: DashboardModel,
  message: DashboardMessage,
  reads: { session: SessionProvider },
  queries: {
    recentPosts: {
      query: PostsListQuery,
      args: () => ({ postType: "post" as const, status: "any", perPage: 6 })
    },
    recentComments: {
      query: CommentsListQuery,
      args: () => ({ status: "any", perPage: 5 })
    }
  }
}).make({
  init: () => ({
    welcomeDismissed: false,
    draftTitle: "",
    draftContent: "",
    savingDraft: false
  }),
  update: {
    DismissedWelcome: ($) => $.evolve({ welcomeDismissed: true }),
    UpdatedDraftTitle: ($, { value }) => $.evolve({ draftTitle: value }),
    UpdatedDraftContent: ($, { value }) => $.evolve({ draftContent: value }),
    SubmittedQuickDraft: ($) => {
      if ($.model.savingDraft) return $.model
      if (!$.model.draftTitle.trim() && !$.model.draftContent.trim()) {
        return $.send(ToastProvider, toastError("Enter a title or content to save a Quick Draft."))
      }
      return $.evolve({ savingDraft: true }).run(
        CreateQuickDraftCommand.make({
          title: $.model.draftTitle,
          content: $.model.draftContent
        })
      )
    },
    SavedQuickDraft: ($, { title }) =>
      $.evolve({ savingDraft: false, draftTitle: "", draftContent: "" })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(`Draft "${title}" saved.`)),
    FailedQuickDraft: ($, { message }) =>
      $.evolve({ savingDraft: false }).send(ToastProvider, toastError(message)),
    ModeratedComment: ($, { id, status }) =>
      $.run(ModerateDashboardCommentCommand.make({ id, status })),
    FinishedModeration: ($, { message }) =>
      $.send(SessionProvider, SessionMessage.RequestedRefresh()).send(
        ToastProvider,
        toastSuccess(message)
      ),
    FailedModeration: ($, { message }) => $.send(ToastProvider, toastError(message)),
    NavigatedTo: ($, { route }) => {
      const cmd =
        route === "posts"
          ? AdminNavigation.EditList.push({ search: {} })
          : route === "pages"
            ? AdminNavigation.EditList.push({ search: { post_type: "page" } })
            : route === "comments"
              ? AdminNavigation.Comments.push({ search: {} })
              : route === "new-post"
                ? AdminNavigation.PostNew.push({ search: {} })
                : route === "new-page"
                  ? AdminNavigation.PostNew.push({ search: { post_type: "page" } })
                  : route === "site-editor"
                    ? AdminNavigation.SiteEditor.push({ search: {} })
                    : AdminNavigation.Themes.push()
      return $.run(cmd.pipe(Command.asNoop))
    },
    OpenedPostEdit: ($, { id }) =>
      $.run(
        AdminNavigation.PostEdit.push({ search: { post: String(id), action: "edit" } }).pipe(
          Command.asNoop
        )
      )
  },
  view: (h, model) => {
    const status = h.reads.session.status
    const counts = status?.counts ?? {
      posts: 0,
      pages: 0,
      comments: 0,
      pendingComments: 0,
      media: 0,
      categories: 0,
      tags: 0,
      users: 0
    }
    const posts = h.queries.recentPosts._tag === "Success" ? h.queries.recentPosts.value.items : []
    const drafts = posts.filter((p) => p.status === "draft").slice(0, 4)
    const published = posts.filter((p) => p.status === "publish").slice(0, 5)
    const comments =
      h.queries.recentComments._tag === "Success" ? h.queries.recentComments.value.items : []

    return WpAdminShell(h, {
      key: "shell-dashboard",
      props: { activeSection: "dashboard", activePath: "dashboard" },
      slots: {
        main: h.div.class("max-w-[1200px]").children(
          WpPageHeader(h, { title: "Dashboard", class: "mb-0" }),

          !model.welcomeDismissed &&
            WpWelcomePanel(h, {
              title: "Welcome to Fumi CMS!",
              subtitle:
                "Clean, port-backed TypeScript publishing · Compatible with WordPress® 7.1.5 Block Themes & REST API.",
              onDismiss: DashboardMessage.DismissedWelcome(),
              columns: [
                {
                  key: "blocks",
                  icon: PenSquare,
                  title: "Author rich content with blocks",
                  description:
                    "Compose posts and pages with the visual Gutenberg block editor and media library.",
                  action: h.a
                    .attrs({ href: AdminRoute.PostNew.href({ search: {} }) })
                    .on("click", DashboardMessage.NavigatedTo({ route: "new-post" }), {
                      preventDefault: "always"
                    })
                    .class("text-[13px] font-normal text-[#2271b1] underline hover:text-[#135e96]")
                    .children("Write a new post")
                },
                {
                  key: "site-editor",
                  icon: Layers,
                  title: "Customize your entire site",
                  description:
                    "Edit templates, header/footer template parts, navigation, and global styles live.",
                  action: h.a
                    .attrs({ href: AdminRoute.SiteEditor.href({ search: {} }) })
                    .on("click", DashboardMessage.NavigatedTo({ route: "site-editor" }), {
                      preventDefault: "always"
                    })
                    .class("text-[13px] font-normal text-[#2271b1] underline hover:text-[#135e96]")
                    .children("Open Site Editor")
                },
                {
                  key: "themes",
                  icon: Paintbrush,
                  title: "Switch up your site's look",
                  description:
                    "Switch between Twenty Twenty-Five, Twenty Twenty-Four, or upload a block theme.",
                  action: h.div.class("flex items-center gap-[12px]").children(
                    h.a
                      .attrs({ href: AdminRoute.Themes.href() })
                      .on("click", DashboardMessage.NavigatedTo({ route: "themes" }), {
                        preventDefault: "always"
                      })
                      .class("text-[13px] font-normal text-[#2271b1] underline hover:text-[#135e96]")
                      .children("Browse Themes"),
                    h.a
                      .attrs({ href: "/", target: "_blank", rel: "noopener" })
                      .class(
                        "inline-flex items-center gap-[4px] text-[13px] font-normal text-[#2271b1] underline hover:text-[#135e96]"
                      )
                      .children(h.span("View your site"), Icon(h, ExternalLink, { class: "h-3 w-3" }))
                  )
                }
              ]
            }),

          // 2-column #dashboard-widgets Metabox Grid
          h.div
            .attr("id", "dashboard-widgets")
            .class("mt-[16px] grid grid-cols-1 gap-[20px] lg:grid-cols-2")
            .children(
              // Left column: At a Glance + Activity
              h.div.children(
                WpPostbox(h, {
                  title: "At a Glance",
                  body: [
                    h.ul.class("m-0 grid list-none grid-cols-2 gap-[10px] p-0 text-[13px]").children(
                      h.li.children(
                        h.a
                          .attrs({ href: AdminRoute.EditList.href({ search: {} }) })
                          .on("click", DashboardMessage.NavigatedTo({ route: "posts" }), {
                            preventDefault: "always"
                          })
                          .class(
                            "inline-flex items-center gap-[8px] text-[#2271b1] no-underline hover:text-[#135e96]"
                          )
                          .children(
                            Icon(h, Pin, { class: "h-4 w-4 text-[#646970]" }),
                            h.span(`${counts.posts} ${counts.posts === 1 ? "Post" : "Posts"}`)
                          )
                      ),
                      h.li.children(
                        h.a
                          .attrs({ href: AdminRoute.EditList.href({ search: { post_type: "page" } }) })
                          .on("click", DashboardMessage.NavigatedTo({ route: "pages" }), {
                            preventDefault: "always"
                          })
                          .class(
                            "inline-flex items-center gap-[8px] text-[#2271b1] no-underline hover:text-[#135e96]"
                          )
                          .children(
                            Icon(h, FileText, { class: "h-4 w-4 text-[#646970]" }),
                            h.span(`${counts.pages} ${counts.pages === 1 ? "Page" : "Pages"}`)
                          )
                      ),
                      h.li.children(
                        h.a
                          .attrs({ href: AdminRoute.Comments.href({ search: {} }) })
                          .on("click", DashboardMessage.NavigatedTo({ route: "comments" }), {
                            preventDefault: "always"
                          })
                          .class(
                            "inline-flex items-center gap-[8px] text-[#2271b1] no-underline hover:text-[#135e96]"
                          )
                          .children(
                            Icon(h, MessageSquare, { class: "h-4 w-4 text-[#646970]" }),
                            h.span(`${counts.comments} ${counts.comments === 1 ? "Comment" : "Comments"}`)
                          )
                      ),
                      h.li.class("inline-flex items-center gap-[8px] text-[#50575e]").children(
                        Icon(h, Sparkles, { class: "h-4 w-4 text-[#646970]" }),
                        h.span(`${counts.media} Media, ${counts.users} Users`)
                      )
                    ),
                    h.p
                      .class("mt-[14px] mb-0 border-t border-[#f0f0f1] pt-[10px] text-[13px] text-[#50575e]")
                      .children(
                        `Spooky (WP 7.1.5 compatible) running `,
                        h.a
                          .attrs({ href: AdminRoute.Themes.href() })
                          .on("click", DashboardMessage.NavigatedTo({ route: "themes" }), {
                            preventDefault: "always"
                          })
                          .class("text-[#2271b1] underline hover:text-[#135e96]")
                          .children(status?.activeTheme || "twentytwentyfive"),
                        ` theme.`
                      )
                  ]
                }),

                WpPostbox(h, {
                  title: "Activity",
                  padded: false,
                  bodyClass: "divide-y divide-[#f0f0f1]",
                  body: [
                    h.div.class("px-[12px] pt-[11px] pb-[12px]").children(
                      h.h3
                        .class("mt-0 mb-[8px] text-[13px] font-semibold text-[#50575e]")
                        .children("Recently Published"),
                      published.length === 0
                        ? h.p.class("m-0 text-[13px] text-[#646970]").children("No published posts yet.")
                        : h.ul.class("m-0 list-none space-y-[6px] p-0").children(
                            published.map((p) =>
                              h.li
                                .key(String(p.id))
                                .class("flex items-baseline gap-[12px] text-[13px]")
                                .children(
                                  h.span
                                    .class("w-[136px] shrink-0 text-[12px] text-[#646970]")
                                    .children(p.date ? p.date.slice(0, 16).replace("T", " ") : ""),
                                  h.a
                                    .attrs({
                                      href: AdminRoute.PostEdit.href({
                                        search: { post: String(p.id), action: "edit" }
                                      })
                                    })
                                    .on("click", DashboardMessage.OpenedPostEdit({ id: p.id }), {
                                      preventDefault: "always"
                                    })
                                    .class("text-[#2271b1] no-underline hover:underline")
                                    .children(extractDisplayText(p.title) || "(no title)")
                                )
                            )
                          )
                    ),
                    h.div.class("px-[12px] pt-[11px] pb-[12px]").children(
                      h.h3
                        .class("mt-0 mb-[8px] text-[13px] font-semibold text-[#50575e]")
                        .children("Recent Comments"),
                      comments.length === 0
                        ? h.p.class("m-0 text-[13px] text-[#646970]").children("No comments yet.")
                        : h.ul.class("m-0 list-none divide-y divide-[#f0f0f1] p-0").children(
                            comments.map((c) =>
                              h.li.key(String(c.id)).class("py-[8px] first:pt-0 last:pb-0").children(
                                h.div
                                  .class("flex items-center justify-between gap-[8px] text-[12px] text-[#646970]")
                                  .children(
                                    h.span.children(
                                      "From ",
                                      h.strong.class("text-[#1d2327]").children(c.author_name || "Anonymous"),
                                      ` · ${c.status}`
                                    )
                                  ),
                                h.p
                                  .class("my-[4px] line-clamp-2 text-[13px] text-[#3c434a]")
                                  .children(extractDisplayText(c.content)),
                                WpRowActions(h, {
                                  alwaysVisible: true,
                                  class: "text-[12px]",
                                  items: [
                                    c.status !== "approved"
                                      ? {
                                          key: "approve",
                                          label: "Approve",
                                          tone: "success",
                                          icon: Check,
                                          onClick: DashboardMessage.ModeratedComment({
                                            id: c.id,
                                            status: "approved"
                                          })
                                        }
                                      : {
                                          key: "unapprove",
                                          label: "Unapprove",
                                          tone: "warning",
                                          onClick: DashboardMessage.ModeratedComment({
                                            id: c.id,
                                            status: "hold"
                                          })
                                        },
                                    {
                                      key: "spam",
                                      label: "Spam",
                                      tone: "danger",
                                      onClick: DashboardMessage.ModeratedComment({
                                        id: c.id,
                                        status: "spam"
                                      })
                                    },
                                    {
                                      key: "trash",
                                      label: "Trash",
                                      tone: "danger",
                                      icon: Trash2,
                                      onClick: DashboardMessage.ModeratedComment({
                                        id: c.id,
                                        status: "trash"
                                      })
                                    }
                                  ]
                                })
                              )
                            )
                          )
                    )
                  ]
                })
              ),

              // Right column: Quick Draft (.postbox)
              h.div.children(
                WpPostbox(h, {
                  title: "Quick Draft",
                  body: h.form
                    .on("submit", DashboardMessage.SubmittedQuickDraft(), { preventDefault: "always" })
                    .class("space-y-[12px]")
                    .children(
                      h.div.children(
                        WpFieldLabel(h, { htmlFor: "quick-draft-title" }).children("Title"),
                        WpInput(h, {
                          id: "quick-draft-title",
                          type: "text",
                          placeholder: "Post title…",
                          size: "full",
                          value: model.draftTitle,
                          onUpdate: ({ value }) => DashboardMessage.UpdatedDraftTitle({ value })
                        })
                      ),
                      h.div.children(
                        WpFieldLabel(h, { htmlFor: "quick-draft-content" }).children("Content"),
                        WpTextarea(h, {
                          id: "quick-draft-content",
                          rows: 4,
                          placeholder: "What’s on your mind?",
                          value: model.draftContent,
                          onInput: ({ value }) => DashboardMessage.UpdatedDraftContent({ value }),
                          class: "min-h-[92px] resize-y"
                        })
                      ),
                      WpButton(h, {
                        type: "submit",
                        variant: "primary",
                        loading: model.savingDraft
                      }).children(model.savingDraft ? "Saving…" : "Save Draft")
                    ),
                  footer:
                    drafts.length > 0
                      ? [
                          h.h3
                            .class("mt-0 mb-[8px] text-[13px] font-semibold text-[#50575e]")
                            .children("Your Recent Drafts"),
                          h.ul.class("m-0 list-none space-y-[6px] p-0").children(
                            drafts.map((d) =>
                              h.li.key(String(d.id)).class("text-[13px]").children(
                                h.a
                                  .attrs({
                                    href: AdminRoute.PostEdit.href({
                                      search: { post: String(d.id), action: "edit" }
                                    })
                                  })
                                  .on("click", DashboardMessage.OpenedPostEdit({ id: d.id }), {
                                    preventDefault: "always"
                                  })
                                  .class("font-medium text-[#2271b1] no-underline hover:underline")
                                  .children(extractDisplayText(d.title) || "(no title)"),
                                h.span
                                  .class("ml-[8px] text-[12px] text-[#646970]")
                                  .children(d.date ? d.date.slice(0, 10) : "")
                              )
                            )
                          )
                        ]
                      : undefined
                })
              )
            )
        )
      }
    })
  }
})

export const DashboardPage = DashboardPageBase.pipe(
  Component.provide(Layer.mergeAll(CreateQuickDraftCommand.layer, ModerateDashboardCommentCommand.layer))
)

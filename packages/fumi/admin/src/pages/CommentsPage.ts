import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { wpApi } from "#lib/wp-api"
import { extractDisplayText } from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { WpTextarea } from "#ui/input"
import {
  WpListTable,
  WpRowActions,
  WpSearchBox,
  WpSubsubsub,
  wpListTableClasses
} from "#ui/list-table"
import { WpPageHeader } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { CommentsListQuery, CommentsTag, StatusTag } from "~/queries"

export const CommentsPageProps = Schema.Struct({
  initialStatus: Schema.optional(Schema.String)
})

const CommentsModel = Schema.Struct({
  statusFilter: Schema.String,
  search: Schema.String,
  replyToId: Schema.NullOr(Schema.Number),
  replyPostId: Schema.Number,
  replyContent: Schema.String,
  busy: Schema.Boolean
})

const CommentsMessage = UiSchema.TaggedEnum({
  SetStatusFilter: { status: Schema.String },
  UpdatedSearch: { value: Schema.String },
  Moderated: {
    id: Schema.Number,
    action: Schema.Literals(["approve", "unapprove", "spam", "trash", "delete"])
  },
  OpenedReply: { id: Schema.Number, postId: Schema.Number },
  ClosedReply: {},
  UpdatedReplyContent: { value: Schema.String },
  SubmittedReply: {},
  ActionSucceeded: { message: Schema.String },
  ActionFailed: { message: Schema.String }
})

class ModerateCommentCommand extends Command.Service<ModerateCommentCommand>()(
  "comments/Moderate",
  {
    args: {
      id: Schema.Number,
      action: Schema.Literals(["approve", "unapprove", "spam", "trash", "delete"])
    },
    success: CommentsMessage,
    mode: "queue",
    invalidates: () => [CommentsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ id, action }) => {
    const req =
      action === "trash"
        ? wpApi.deleteComment(id, false)
        : action === "delete"
          ? wpApi.deleteComment(id, true)
          : wpApi.updateComment(id, {
              status: action === "approve" ? "approved" : action === "unapprove" ? "hold" : "spam"
            })
    return req.pipe(
      Effect.match({
        onSuccess: () => CommentsMessage.ActionSucceeded({ message: `Comment updated (${action}).` }),
        onFailure: (err) => CommentsMessage.ActionFailed({ message: err.message })
      })
    )
  })
}

class ReplyCommentCommand extends Command.Service<ReplyCommentCommand>()("comments/Reply", {
  args: { post: Schema.Number, parent: Schema.Number, content: Schema.String },
  success: CommentsMessage,
  mode: "queue",
  invalidates: () => [CommentsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ post, parent, content }) =>
    wpApi.replyComment({ post, parent, content: content.trim() }).pipe(
      Effect.match({
        onSuccess: () => CommentsMessage.ActionSucceeded({ message: "Reply posted." }),
        onFailure: (err) => CommentsMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

const CommentsPageBase = Html.component({
  name: "CommentsPage",
  props: CommentsPageProps,
  model: CommentsModel,
  message: CommentsMessage,
  queries: {
    comments: {
      query: CommentsListQuery,
      args: ({ model }) => ({
        status: model.statusFilter,
        ...(model.search.trim() ? { search: model.search.trim() } : {}),
        perPage: 50
      })
    }
  }
}).make({
  init: ($) => ({
    statusFilter: $.props.initialStatus || "all",
    search: "",
    replyToId: null,
    replyPostId: 0,
    replyContent: "",
    busy: false
  }),
  update: {
    SetStatusFilter: ($, { status }) => $.evolve({ statusFilter: status, replyToId: null }),
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    Moderated: ($, { id, action }) =>
      $.evolve({ busy: true }).run(ModerateCommentCommand.make({ id, action })),
    OpenedReply: ($, { id, postId }) =>
      $.evolve({ replyToId: id, replyPostId: postId, replyContent: "" }),
    ClosedReply: ($) => $.evolve({ replyToId: null, replyContent: "" }),
    UpdatedReplyContent: ($, { value }) => $.evolve({ replyContent: value }),
    SubmittedReply: ($) => {
      if (!$.model.replyToId || !$.model.replyContent.trim() || $.model.busy) return $.model
      return $.evolve({ busy: true }).run(
        ReplyCommentCommand.make({
          post: $.model.replyPostId,
          parent: $.model.replyToId,
          content: $.model.replyContent
        })
      )
    },
    ActionSucceeded: ($, { message }) =>
      $.evolve({ busy: false, replyToId: null, replyContent: "" })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(message)),
    ActionFailed: ($, { message }) =>
      $.evolve({ busy: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const items = h.queries.comments._tag === "Success" ? h.queries.comments.value.items : []
    const tabs = [
      { key: "all", label: "All" },
      { key: "hold", label: "Pending" },
      { key: "approved", label: "Approved" },
      { key: "spam", label: "Spam" },
      { key: "trash", label: "Trash" }
    ] as const

    return WpAdminShell(h, {
      key: "shell-comments",
      props: { activeSection: "comments", activePath: "comments" },
      slots: {
        main: h.div.class("max-w-[1280px]").children(
          WpPageHeader(h, { title: "Comments" }),
          h.div.class("mt-[6px] mb-[8px] flex flex-wrap items-center justify-between gap-[10px]").children(
            WpSubsubsub(h, {
              items: tabs.map((t) => ({
                key: t.key,
                label: t.label,
                active: model.statusFilter === t.key,
                onClick: CommentsMessage.SetStatusFilter({ status: t.key })
              }))
            }),
            WpSearchBox(h, {
              value: model.search,
              placeholder: "Search comments…",
              onInput: ({ value }) => CommentsMessage.UpdatedSearch({ value })
            })
          ),

          WpListTable(h, {
            columns: [
              { key: "author", label: "Author", widthClass: "w-[200px]" },
              { key: "comment", label: "Comment" },
              { key: "status", label: "Status", widthClass: "w-[120px]" },
              { key: "submitted", label: "Submitted on", widthClass: "w-[160px]" }
            ],
            empty: items.length === 0,
            emptyMessage: "No comments found.",
            rows: items.flatMap((c) => {
              const isReplying = model.replyToId === c.id
              return [
                h.tr
                  .key(String(c.id))
                  .attr("data-comment-id", String(c.id))
                  .class(c.status === "hold" ? wpListTableClasses.trHighlight : wpListTableClasses.tr)
                  .children(
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class("font-semibold text-[#1d2327]").children(c.author_name || "Anonymous"),
                      c.author_email &&
                        h.div.class("break-all text-[12px] text-[#2271b1]").children(c.author_email),
                      h.div
                        .class("mt-[4px] font-[var(--font-editor-mono)] text-[11px] text-[#646970]")
                        .children(c.post > 0 ? `#${c.id} · Post #${c.post}` : `#${c.id}`)
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class("text-[13px] text-[#3c434a]").children(extractDisplayText(c.content)),
                      WpRowActions(h, {
                        items: [
                          c.status === "approved"
                            ? {
                                key: "unapprove",
                                label: "Unapprove",
                                tone: "warning",
                                onClick: CommentsMessage.Moderated({ id: c.id, action: "unapprove" })
                              }
                            : {
                                key: "approve",
                                label: "Approve",
                                tone: "success",
                                onClick: CommentsMessage.Moderated({ id: c.id, action: "approve" })
                              },
                          {
                            key: "reply",
                            label: "Reply",
                            onClick: CommentsMessage.OpenedReply({ id: c.id, postId: c.post })
                          },
                          {
                            key: "spam",
                            label: "Spam",
                            tone: "danger",
                            onClick: CommentsMessage.Moderated({ id: c.id, action: "spam" })
                          },
                          {
                            key: "trash",
                            label: c.status === "trash" ? "Delete Permanently" : "Trash",
                            tone: "danger",
                            onClick: CommentsMessage.Moderated({
                              id: c.id,
                              action: c.status === "trash" ? "delete" : "trash"
                            })
                          }
                        ]
                      })
                    ),
                    h.td.class(`${wpListTableClasses.td} capitalize`).children(c.status),
                    h.td.class(wpListTableClasses.td).children(
                      c.date ? c.date.slice(0, 16).replace("T", " ") : "—"
                    )
                  ),
                ...(isReplying
                  ? [
                      h.tr.key(`reply-${c.id}`).class("bg-[#f6f7f7]").children(
                        h.td.attrs({ colspan: "4" }).class("p-[16px]").children(
                          h.div.class("space-y-[8px]").children(
                            h.div
                              .class("text-[12px] font-semibold text-[#1d2327]")
                              .children(`Reply to ${c.author_name || "Comment"}`),
                            WpTextarea(h, {
                              rows: 3,
                              placeholder: "Write your reply…",
                              value: model.replyContent,
                              onInput: ({ value }) => CommentsMessage.UpdatedReplyContent({ value })
                            }),
                            h.div.class("flex items-center justify-between").children(
                              WpButton(h, {
                                variant: "secondary",
                                onPress: CommentsMessage.ClosedReply()
                              }).children("Cancel"),
                              WpButton(h, {
                                variant: "primary",
                                disabled: model.busy,
                                onPress: CommentsMessage.SubmittedReply()
                              }).children("Reply")
                            )
                          )
                        )
                      )
                    ]
                  : [])
              ]
            })
          })
        )
      }
    })
  }
})

export const CommentsPage = CommentsPageBase.pipe(
  Component.provide(Layer.mergeAll(ModerateCommentCommand.layer, ReplyCommentCommand.layer))
)

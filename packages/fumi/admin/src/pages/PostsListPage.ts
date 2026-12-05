import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { Plus } from "lucide"
import { wpApi } from "#lib/wp-api"
import { extractDisplayText, type WpPost } from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { WpCheckbox, WpFieldLabel, WpInput, WpSelect } from "#ui/input"
import {
  WpListTable,
  WpRowActions,
  WpSearchBox,
  WpSubsubsub,
  WpTablenav,
  wpListTableClasses,
  type WpListTableColumn,
  type WpRowActionItem
} from "#ui/list-table"
import { WpPageHeader } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { AcfRegistryQuery, PostsListQuery, PostsTag, StatusTag, TermsListQuery } from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

export const PostsListPageProps = Schema.Struct({
  postType: Schema.String,
  statusFilter: Schema.optional(Schema.String),
  searchFilter: Schema.optional(Schema.String),
  categoryFilter: Schema.optional(Schema.String)
})

const QuickEditDraftSchema = Schema.Struct({
  id: Schema.Number,
  title: Schema.String,
  slug: Schema.String,
  status: Schema.String,
  categories: Schema.Array(Schema.Number),
  sticky: Schema.Boolean
})

const PostsListModel = Schema.Struct({
  searchInput: Schema.String,
  selectedCategory: Schema.String,
  selectedIds: Schema.Array(Schema.Number),
  bulkAction: Schema.String,
  quickEdit: Schema.NullOr(QuickEditDraftSchema),
  savingQuickEdit: Schema.Boolean,
  busy: Schema.Boolean
})

const PostsListMessage = UiSchema.TaggedEnum({
  UpdatedSearchInput: { value: Schema.String },
  SubmittedSearch: {},
  ChangedCategoryFilter: { value: Schema.String },
  ClickedStatusTab: { status: Schema.String },
  ToggledRowSelect: { id: Schema.Number, checked: Schema.Boolean },
  ToggledSelectAll: { checked: Schema.Boolean },
  ChangedBulkAction: { value: Schema.String },
  AppliedBulkAction: {},
  OpenedQuickEdit: {
    id: Schema.Number,
    title: Schema.String,
    slug: Schema.String,
    status: Schema.String,
    categories: Schema.Array(Schema.Number),
    sticky: Schema.Boolean
  },
  ClosedQuickEdit: {},
  UpdatedQuickEditTitle: { value: Schema.String },
  UpdatedQuickEditSlug: { value: Schema.String },
  UpdatedQuickEditStatus: { value: Schema.String },
  ToggledQuickEditCategory: { id: Schema.Number, checked: Schema.Boolean },
  ToggledQuickEditSticky: { checked: Schema.Boolean },
  SavedQuickEditSubmit: {},
  TrashedPost: { id: Schema.Number },
  RestoredPost: { id: Schema.Number },
  DeletedPostForever: { id: Schema.Number },
  DuplicatedPost: { id: Schema.Number },
  ActionSucceeded: { message: Schema.String },
  ActionFailed: { message: Schema.String },
  ClickedAddNew: {},
  ClickedEditPost: { id: Schema.Number }
})

class QuickEditPostCommand extends Command.Service<QuickEditPostCommand>()("posts/QuickEdit", {
  args: {
    postType: Schema.String,
    id: Schema.Number,
    title: Schema.String,
    slug: Schema.String,
    status: Schema.String,
    categories: Schema.Array(Schema.Number),
    sticky: Schema.Boolean
  },
  success: PostsListMessage,
  mode: "queue",
  invalidates: () => [PostsTag, StatusTag]
}) {
  static readonly layer = this.toLayer((args) => {
    const payload: Record<string, unknown> = {
      title: args.title,
      slug: args.slug,
      status: args.status
    }
    if (args.postType === "post") {
      payload.categories = [...args.categories]
      payload.sticky = args.sticky
    }
    return wpApi.updatePost(args.postType, args.id, payload).pipe(
      Effect.match({
        onSuccess: () => PostsListMessage.ActionSucceeded({ message: "Updated successfully." }),
        onFailure: (err) => PostsListMessage.ActionFailed({ message: err.message })
      })
    )
  })
}

class MutatePostsCommand extends Command.Service<MutatePostsCommand>()("posts/Mutate", {
  args: {
    postType: Schema.String,
    ids: Schema.Array(Schema.Number),
    action: Schema.Literals(["trash", "restore", "delete"])
  },
  success: PostsListMessage,
  mode: "queue",
  invalidates: () => [PostsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ postType, ids, action }) =>
    Effect.forEach(ids, (id) => {
      if (action === "trash") return wpApi.deletePost(postType, id, false)
      if (action === "delete") return wpApi.deletePost(postType, id, true)
      return wpApi.updatePost(postType, id, { status: "draft" })
    }).pipe(
      Effect.match({
        onSuccess: () =>
          PostsListMessage.ActionSucceeded({
            message:
              action === "trash"
                ? `Moved ${ids.length} item(s) to Trash.`
                : action === "restore"
                  ? `Restored ${ids.length} item(s) as draft.`
                  : `Permanently deleted ${ids.length} item(s).`
          }),
        onFailure: (err) => PostsListMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

class DuplicatePostCommand extends Command.Service<DuplicatePostCommand>()("posts/Duplicate", {
  args: { id: Schema.Number },
  success: PostsListMessage,
  mode: "queue",
  invalidates: () => [PostsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ id }) =>
    wpApi.duplicatePost(id).pipe(
      Effect.match({
        onSuccess: () => PostsListMessage.ActionSucceeded({ message: "Duplicated as draft." }),
        onFailure: (err) => PostsListMessage.ActionFailed({ message: err.message })
      })
    )
  )
}

function statusBadge(status: string): string {
  switch (status) {
    case "publish":
      return "Published"
    case "draft":
      return "Draft"
    case "pending":
      return "Pending"
    case "future":
      return "Scheduled"
    case "private":
      return "Private"
    case "trash":
      return "Trash"
    default:
      return status
  }
}

const PostsListPageBase = Html.component({
  name: "PostsListPage",
  props: PostsListPageProps,
  model: PostsListModel,
  message: PostsListMessage,
  queries: {
    posts: {
      query: PostsListQuery,
      args: ({ props }) => ({
        postType: props.postType,
        status: props.statusFilter && props.statusFilter !== "all" ? props.statusFilter : "any",
        ...(props.searchFilter ? { search: props.searchFilter } : {}),
        ...(props.categoryFilter ? { categories: props.categoryFilter } : {}),
        perPage: 50
      })
    },
    categories: {
      query: TermsListQuery,
      args: () => ({ taxonomy: "category" as const })
    },
    acfRegistry: {
      query: AcfRegistryQuery,
      args: () => ({})
    }
  }
}).make({
  init: ($) => ({
    searchInput: $.props.searchFilter ?? "",
    selectedCategory: $.props.categoryFilter ?? "",
    selectedIds: [],
    bulkAction: "",
    quickEdit: null,
    savingQuickEdit: false,
    busy: false
  }),
  update: {
    UpdatedSearchInput: ($, { value }) => $.evolve({ searchInput: value }),
    SubmittedSearch: ($) =>
      $.run(
        AdminNavigation.EditList.push({
          search: {
            ...($.props.postType !== "post" ? { post_type: $.props.postType } : {}),
            ...($.props.statusFilter ? { post_status: $.props.statusFilter } : {}),
            ...($.model.searchInput.trim() ? { s: $.model.searchInput.trim() } : {}),
            ...($.model.selectedCategory ? { cat: $.model.selectedCategory } : {})
          }
        }).pipe(Command.asNoop)
      ),
    ChangedCategoryFilter: ($, { value }) =>
      $.evolve({ selectedCategory: value }).run(
        AdminNavigation.EditList.push({
          search: {
            ...($.props.postType !== "post" ? { post_type: $.props.postType } : {}),
            ...($.props.statusFilter ? { post_status: $.props.statusFilter } : {}),
            ...($.model.searchInput.trim() ? { s: $.model.searchInput.trim() } : {}),
            ...(value ? { cat: value } : {})
          }
        }).pipe(Command.asNoop)
      ),
    ClickedStatusTab: ($, { status }) =>
      $.evolve({ selectedIds: [], quickEdit: null }).run(
        AdminNavigation.EditList.push({
          search: {
            ...($.props.postType !== "post" ? { post_type: $.props.postType } : {}),
            ...(status !== "all" ? { post_status: status } : {}),
            ...($.model.searchInput.trim() ? { s: $.model.searchInput.trim() } : {})
          }
        }).pipe(Command.asNoop)
      ),
    ToggledRowSelect: ($, { id, checked }) =>
      $.evolve({
        selectedIds: checked
          ? $.model.selectedIds.includes(id)
            ? $.model.selectedIds
            : [...$.model.selectedIds, id]
          : $.model.selectedIds.filter((x) => x !== id)
      }),
    ToggledSelectAll: ($, { checked }) => {
      const items = $.queries.posts._tag === "Success" ? $.queries.posts.value.items : []
      return $.evolve({ selectedIds: checked ? items.map((p) => p.id) : [] })
    },
    ChangedBulkAction: ($, { value }) => $.evolve({ bulkAction: value }),
    AppliedBulkAction: ($) => {
      if ($.model.selectedIds.length === 0) {
        return $.send(ToastProvider, toastError("Select at least one item first."))
      }
      if ($.model.bulkAction !== "trash" && $.model.bulkAction !== "restore" && $.model.bulkAction !== "delete") {
        return $.model
      }
      return $.evolve({ busy: true }).run(
        MutatePostsCommand.make({
          postType: $.props.postType,
          ids: [...$.model.selectedIds],
          action: $.model.bulkAction
        })
      )
    },
    OpenedQuickEdit: ($, { id, title, slug, status, categories, sticky }) =>
      $.evolve({ quickEdit: { id, title, slug, status, categories: [...categories], sticky } }),
    ClosedQuickEdit: ($) => $.evolve({ quickEdit: null }),
    UpdatedQuickEditTitle: ($, { value }) =>
      $.model.quickEdit ? $.evolve({ quickEdit: { ...$.model.quickEdit, title: value } }) : $.model,
    UpdatedQuickEditSlug: ($, { value }) =>
      $.model.quickEdit ? $.evolve({ quickEdit: { ...$.model.quickEdit, slug: value } }) : $.model,
    UpdatedQuickEditStatus: ($, { value }) =>
      $.model.quickEdit ? $.evolve({ quickEdit: { ...$.model.quickEdit, status: value } }) : $.model,
    ToggledQuickEditCategory: ($, { id, checked }) => {
      const qe = $.model.quickEdit
      if (!qe) return $.model
      const next = checked
        ? qe.categories.includes(id)
          ? qe.categories
          : [...qe.categories, id]
        : qe.categories.filter((c) => c !== id)
      return $.evolve({ quickEdit: { ...qe, categories: next } })
    },
    ToggledQuickEditSticky: ($, { checked }) =>
      $.model.quickEdit ? $.evolve({ quickEdit: { ...$.model.quickEdit, sticky: checked } }) : $.model,
    SavedQuickEditSubmit: ($) => {
      const qe = $.model.quickEdit
      if (!qe || $.model.savingQuickEdit) return $.model
      return $.evolve({ savingQuickEdit: true }).run(
        QuickEditPostCommand.make({
          postType: $.props.postType,
          id: qe.id,
          title: qe.title,
          slug: qe.slug,
          status: qe.status,
          categories: [...qe.categories],
          sticky: qe.sticky
        })
      )
    },
    TrashedPost: ($, { id }) =>
      $.evolve({ busy: true }).run(
        MutatePostsCommand.make({ postType: $.props.postType, ids: [id], action: "trash" })
      ),
    RestoredPost: ($, { id }) =>
      $.evolve({ busy: true }).run(
        MutatePostsCommand.make({ postType: $.props.postType, ids: [id], action: "restore" })
      ),
    DeletedPostForever: ($, { id }) =>
      $.evolve({ busy: true }).run(
        MutatePostsCommand.make({ postType: $.props.postType, ids: [id], action: "delete" })
      ),
    DuplicatedPost: ($, { id }) =>
      $.evolve({ busy: true }).run(DuplicatePostCommand.make({ id })),
    ActionSucceeded: ($, { message }) =>
      $.evolve({ busy: false, savingQuickEdit: false, quickEdit: null, selectedIds: [], bulkAction: "" })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(message)),
    ActionFailed: ($, { message }) =>
      $.evolve({ busy: false, savingQuickEdit: false }).send(ToastProvider, toastError(message)),
    ClickedAddNew: ($) =>
      $.run(
        AdminNavigation.PostNew.push({
          search: $.props.postType !== "post" ? { post_type: $.props.postType } : {}
        }).pipe(Command.asNoop)
      ),
    ClickedEditPost: ($, { id }) =>
      $.run(
        AdminNavigation.PostEdit.push({
          search: {
            post: String(id),
            action: "edit",
            ...($.props.postType !== "post" ? { post_type: $.props.postType } : {})
          }
        }).pipe(Command.asNoop)
      )
  },
  view: (h, model) => {
    const isStandardPost = h.props.postType === "post"
    const isPage = h.props.postType === "page"
    const cptDef =
      h.queries.acfRegistry._tag === "Success"
        ? h.queries.acfRegistry.value.postTypes.find((t) => t.slug === h.props.postType)
        : undefined
    const labelPlural = isStandardPost ? "Posts" : isPage ? "Pages" : cptDef?.pluralLabel || h.props.postType
    const labelSingular = isStandardPost ? "Post" : isPage ? "Page" : cptDef?.singularLabel || h.props.postType
    const hasCategories = isStandardPost
    const activeStatus = h.props.statusFilter || "all"
    const postsResult = h.queries.posts._tag === "Success" ? h.queries.posts.value : null
    const allItems: ReadonlyArray<WpPost> = postsResult?.items ?? []
    const visibleItems =
      activeStatus === "all" ? allItems.filter((p) => p.status !== "trash") : allItems
    const categories = h.queries.categories._tag === "Success" ? h.queries.categories.value : []
    const categoryNameById = new Map(categories.map((c) => [c.id, c.name]))
    const allSelected =
      visibleItems.length > 0 && visibleItems.every((item) => model.selectedIds.includes(item.id))

    const columns: ReadonlyArray<WpListTableColumn> = [
      { key: "title", label: "Title" },
      ...(hasCategories ? [{ key: "categories", label: "Categories", widthClass: "w-[160px]" }] : []),
      { key: "status", label: "Status", widthClass: "w-[112px]" },
      { key: "date", label: "Date", widthClass: "w-[160px]" }
    ]

    const statusTabs = [
      { key: "all", label: "All" },
      { key: "publish", label: "Published" },
      { key: "draft", label: "Drafts" },
      { key: "future", label: "Scheduled" },
      { key: "trash", label: "Trash" }
    ] as const

    const bulkOptions =
      activeStatus === "trash"
        ? [
            { value: "", label: "Bulk actions" },
            { value: "restore", label: "Restore" },
            { value: "delete", label: "Delete permanently" }
          ]
        : [
            { value: "", label: "Bulk actions" },
            { value: "trash", label: "Move to Trash" }
          ]

    return WpAdminShell(h, {
      key: `shell-list-${h.props.postType}`,
      props: {
        activeSection: isStandardPost ? "posts" : isPage ? "pages" : `cpt:${h.props.postType}`,
        activePath: isStandardPost ? "posts:all" : isPage ? "pages:all" : `cpt:${h.props.postType}:all`
      },
      slots: {
        main: h.div.class("max-w-[1280px]").children(
          WpPageHeader(h, {
            title: labelPlural,
            action: {
              label: `Add New ${labelSingular}`,
              href: AdminRoute.PostNew.href({
                search: !isStandardPost ? { post_type: h.props.postType } : {}
              }),
              icon: Plus,
              onClick: PostsListMessage.ClickedAddNew()
            }
          }),

          h.div.class("flex flex-wrap items-center justify-between gap-[10px]").children(
            WpSubsubsub(h, {
              items: statusTabs.map((tab) => ({
                key: tab.key,
                label: tab.label,
                active: activeStatus === tab.key,
                onClick: PostsListMessage.ClickedStatusTab({ status: tab.key })
              }))
            }),
            WpSearchBox(h, {
              value: model.searchInput,
              placeholder: `Search ${labelPlural}…`,
              buttonLabel: `Search ${labelPlural}`,
              onInput: ({ value }) => PostsListMessage.UpdatedSearchInput({ value }),
              onSubmit: PostsListMessage.SubmittedSearch()
            })
          ),

          WpTablenav(h, {
            bulkActions: bulkOptions,
            bulkValue: model.bulkAction,
            bulkBusy: model.busy,
            onBulkChange: ({ value }) => PostsListMessage.ChangedBulkAction({ value }),
            onBulkApply: PostsListMessage.AppliedBulkAction(),
            itemCount: visibleItems.length,
            filters:
              hasCategories
                ? WpSelect(h, {
                    value: model.selectedCategory,
                    ariaLabel: "Filter by category",
                    onChange: ({ value }) => PostsListMessage.ChangedCategoryFilter({ value }),
                    class: "ml-[8px] w-[170px]",
                    options: [
                      { value: "", label: "All Categories" },
                      ...categories.map((cat) => ({ value: String(cat.id), label: cat.name }))
                    ]
                  })
                : undefined
          }),

          WpListTable(h, {
            columns,
            selectable: {
              allSelected,
              onToggleAll: ({ checked }) => PostsListMessage.ToggledSelectAll({ checked })
            },
            loading: h.queries.posts._tag === "Initial",
            loadingMessage: `Loading ${labelPlural.toLowerCase()}…`,
            empty: visibleItems.length === 0,
            emptyMessage: `No ${labelPlural.toLowerCase()} found.`,
            rows: visibleItems.flatMap((post) => {
              const isQuickEditing = model.quickEdit?.id === post.id
              const titleText = extractDisplayText(post.title) || "(no title)"
              const catLabels = (post.categories ?? [])
                .map((cid) => categoryNameById.get(cid))
                .filter((x): x is string => Boolean(x))

              if (isQuickEditing && model.quickEdit) {
                const qe = model.quickEdit
                return [
                  h.tr.key(`qe-${post.id}`).class("bg-[#f6f7f7]").children(
                    h.td.attrs({ colspan: hasCategories ? "5" : "4" }).class("p-[16px]").children(
                      h.div.class("space-y-[12px]").children(
                        h.div
                          .class("text-[12px] font-semibold uppercase tracking-wide text-[#1d2327]")
                          .children("Quick Edit"),
                        h.div.class("grid grid-cols-1 gap-[16px] md:grid-cols-3").children(
                          h.div.class("space-y-[8px]").children(
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Title"),
                              WpInput(h, {
                                type: "text",
                                size: "full",
                                value: qe.title,
                                onUpdate: ({ value }) => PostsListMessage.UpdatedQuickEditTitle({ value })
                              })
                            ),
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Slug"),
                              WpInput(h, {
                                type: "text",
                                size: "full",
                                value: qe.slug,
                                onUpdate: ({ value }) => PostsListMessage.UpdatedQuickEditSlug({ value })
                              })
                            )
                          ),

                          hasCategories &&
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Categories"),
                              h.div
                                .class(
                                  "max-h-[112px] space-y-[4px] overflow-y-auto rounded-[2px] border border-[#c3c4c7] bg-white p-[8px]"
                                )
                                .children(
                                  categories.map((cat) =>
                                    h.div.key(String(cat.id)).children(
                                      WpCheckbox(h, {
                                        checked: qe.categories.includes(cat.id),
                                        label: cat.name,
                                        onChange: ({ checked }) =>
                                          PostsListMessage.ToggledQuickEditCategory({ id: cat.id, checked })
                                      })
                                    )
                                  )
                                )
                            ),

                          h.div.class("space-y-[8px]").children(
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Status"),
                              WpSelect(h, {
                                value: qe.status,
                                onChange: ({ value }) => PostsListMessage.UpdatedQuickEditStatus({ value }),
                                class: "w-full",
                                options: [
                                  { value: "publish", label: "Published" },
                                  { value: "draft", label: "Draft" },
                                  { value: "pending", label: "Pending Review" },
                                  { value: "private", label: "Private" }
                                ]
                              })
                            ),
                            hasCategories &&
                              WpCheckbox(h, {
                                checked: qe.sticky,
                                label: "Make this post sticky",
                                onChange: ({ checked }) =>
                                  PostsListMessage.ToggledQuickEditSticky({ checked }),
                                class: "pt-[4px]"
                              })
                          )
                        ),

                        h.div
                          .class("flex items-center justify-between border-t border-[#dcdcde] pt-[10px]")
                          .children(
                            WpButton(h, {
                              variant: "secondary",
                              onPress: PostsListMessage.ClosedQuickEdit()
                            }).children("Cancel"),
                            WpButton(h, {
                              variant: "primary",
                              loading: model.savingQuickEdit,
                              onPress: PostsListMessage.SavedQuickEditSubmit()
                            }).children(model.savingQuickEdit ? "Updating…" : "Update")
                          )
                      )
                    )
                  )
                ]
              }

              const editHref = AdminRoute.PostEdit.href({
                search: {
                  post: String(post.id),
                  action: "edit",
                  ...(!isStandardPost ? { post_type: h.props.postType } : {})
                }
              })

              const rowActionItems: Array<WpRowActionItem<typeof PostsListMessage.Type>> =
                post.status === "trash"
                  ? [
                      {
                        key: "restore",
                        label: "Restore",
                        onClick: PostsListMessage.RestoredPost({ id: post.id })
                      },
                      {
                        key: "delete",
                        label: "Delete Permanently",
                        tone: "danger",
                        onClick: PostsListMessage.DeletedPostForever({ id: post.id })
                      }
                    ]
                  : [
                      {
                        key: "edit",
                        label: "Edit",
                        href: editHref,
                        onClick: PostsListMessage.ClickedEditPost({ id: post.id })
                      },
                      {
                        key: "quick-edit",
                        label: "Quick Edit",
                        onClick: PostsListMessage.OpenedQuickEdit({
                          id: post.id,
                          title: titleText,
                          slug: post.slug,
                          status: post.status,
                          categories: [...(post.categories ?? [])],
                          sticky: Boolean(post.sticky)
                        })
                      },
                      {
                        key: "duplicate",
                        label: "Duplicate",
                        onClick: PostsListMessage.DuplicatedPost({ id: post.id })
                      },
                      {
                        key: "trash",
                        label: "Trash",
                        tone: "danger",
                        onClick: PostsListMessage.TrashedPost({ id: post.id })
                      },
                      ...(post.link
                        ? [
                            {
                              key: "view",
                              label: "View",
                              href: post.link,
                              target: "_blank"
                            }
                          ]
                        : [])
                    ]

              return [
                h.tr.key(String(post.id)).attr("data-post-id", String(post.id)).class(wpListTableClasses.tr).children(
                  h.td.class(wpListTableClasses.td).children(
                    WpCheckbox(h, {
                      checked: model.selectedIds.includes(post.id),
                      ariaLabel: `Select ${titleText}`,
                      onChange: ({ checked }) =>
                        PostsListMessage.ToggledRowSelect({ id: post.id, checked })
                    })
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    h.div.children(
                      h.a
                        .attrs({ href: editHref })
                        .on("click", PostsListMessage.ClickedEditPost({ id: post.id }), {
                          preventDefault: "always"
                        })
                        .class(wpListTableClasses.rowTitle)
                        .children(titleText),
                      post.status !== "publish" &&
                        h.span
                          .class("ml-[6px] text-[13px] font-semibold text-[#50575e]")
                          .children(`— ${statusBadge(post.status)}`)
                    ),
                    WpRowActions(h, { items: rowActionItems })
                  ),
                  hasCategories &&
                    h.td.class(wpListTableClasses.td).children(
                      catLabels.length > 0 ? catLabels.join(", ") : "—"
                    ),
                  h.td.class(wpListTableClasses.td).children(statusBadge(post.status)),
                  h.td.class(wpListTableClasses.td).children(
                    post.date ? post.date.slice(0, 16).replace("T", " ") : "—"
                  )
                )
              ]
            })
          })
        )
      }
    })
  }
})

export const PostsListPage = PostsListPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      QuickEditPostCommand.layer,
      MutatePostsCommand.layer,
      DuplicatePostCommand.layer
    )
  )
)

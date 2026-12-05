import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { wpApi } from "#lib/wp-api"
import { WpButton } from "#ui/button"
import { WpDescription, WpFieldLabel, WpInput, WpSelect, WpTextarea } from "#ui/input"
import {
  WpListTable,
  WpRowActions,
  WpSearchBox,
  WpTablenav,
  wpListTableClasses
} from "#ui/list-table"
import { WpPageHeader } from "#ui/page"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import { StatusTag, TermsListQuery, TermsTag } from "~/queries"

export const TaxonomyPageProps = Schema.Struct({
  taxonomy: Schema.Literals(["category", "post_tag"])
})

const TaxonomyModel = Schema.Struct({
  name: Schema.String,
  slug: Schema.String,
  parent: Schema.String,
  description: Schema.String,
  search: Schema.String,
  editingId: Schema.NullOr(Schema.Number),
  submitting: Schema.Boolean
})

const TaxonomyMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedSlug: { value: Schema.String },
  UpdatedParent: { value: Schema.String },
  UpdatedDescription: { value: Schema.String },
  UpdatedSearch: { value: Schema.String },
  StartedEdit: {
    id: Schema.Number,
    name: Schema.String,
    slug: Schema.String,
    parent: Schema.Number,
    description: Schema.String
  },
  CancelledEdit: {},
  SubmittedForm: {},
  DeletedTerm: { id: Schema.Number },
  Succeeded: { message: Schema.String },
  Failed: { message: Schema.String }
})

class SaveTermCommand extends Command.Service<SaveTermCommand>()("taxonomy/SaveTerm", {
  args: {
    taxonomy: Schema.Literals(["category", "post_tag"]),
    id: Schema.NullOr(Schema.Number),
    name: Schema.String,
    slug: Schema.String,
    parent: Schema.Number,
    description: Schema.String
  },
  success: TaxonomyMessage,
  mode: "queue",
  invalidates: () => [TermsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ taxonomy, id, name, slug, parent, description }) => {
    const payload = {
      name: name.trim(),
      ...(slug.trim() ? { slug: slug.trim() } : {}),
      ...(description.trim() ? { description: description.trim() } : {}),
      ...(taxonomy === "category" && parent > 0 ? { parent } : {})
    }
    const req =
      id !== null ? wpApi.updateTerm(taxonomy, id, payload) : wpApi.createTerm(taxonomy, payload)
    return req.pipe(
      Effect.match({
        onSuccess: (term) =>
          TaxonomyMessage.Succeeded({
            message: id !== null ? `Updated "${term.name}".` : `Created "${term.name}".`
          }),
        onFailure: (err) => TaxonomyMessage.Failed({ message: err.message })
      })
    )
  })
}

class DeleteTermCommand extends Command.Service<DeleteTermCommand>()("taxonomy/DeleteTerm", {
  args: { taxonomy: Schema.Literals(["category", "post_tag"]), id: Schema.Number },
  success: TaxonomyMessage,
  mode: "queue",
  invalidates: () => [TermsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ taxonomy, id }) =>
    wpApi.deleteTerm(taxonomy, id).pipe(
      Effect.match({
        onSuccess: () => TaxonomyMessage.Succeeded({ message: "Deleted term." }),
        onFailure: (err) => TaxonomyMessage.Failed({ message: err.message })
      })
    )
  )
}

const TaxonomyPageBase = Html.component({
  name: "TaxonomyPage",
  props: TaxonomyPageProps,
  model: TaxonomyModel,
  message: TaxonomyMessage,
  queries: {
    terms: {
      query: TermsListQuery,
      args: ({ props, model }) => ({
        taxonomy: props.taxonomy,
        ...(model.search.trim() ? { search: model.search.trim() } : {})
      })
    }
  }
}).make({
  init: () => ({
    name: "",
    slug: "",
    parent: "0",
    description: "",
    search: "",
    editingId: null,
    submitting: false
  }),
  update: {
    UpdatedName: ($, { value }) => $.evolve({ name: value }),
    UpdatedSlug: ($, { value }) => $.evolve({ slug: value }),
    UpdatedParent: ($, { value }) => $.evolve({ parent: value }),
    UpdatedDescription: ($, { value }) => $.evolve({ description: value }),
    UpdatedSearch: ($, { value }) => $.evolve({ search: value }),
    StartedEdit: ($, { id, name, slug, parent, description }) =>
      $.evolve({ editingId: id, name, slug, parent: String(parent), description }),
    CancelledEdit: ($) =>
      $.evolve({ editingId: null, name: "", slug: "", parent: "0", description: "" }),
    SubmittedForm: ($) => {
      if (!$.model.name.trim() || $.model.submitting) {
        return $.send(ToastProvider, toastError("Name is required."))
      }
      return $.evolve({ submitting: true }).run(
        SaveTermCommand.make({
          taxonomy: $.props.taxonomy,
          id: $.model.editingId,
          name: $.model.name,
          slug: $.model.slug,
          parent: Number.parseInt($.model.parent, 10) || 0,
          description: $.model.description
        })
      )
    },
    DeletedTerm: ($, { id }) =>
      $.run(DeleteTermCommand.make({ taxonomy: $.props.taxonomy, id })),
    Succeeded: ($, { message }) =>
      $.evolve({
        submitting: false,
        editingId: null,
        name: "",
        slug: "",
        parent: "0",
        description: ""
      })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(message)),
    Failed: ($, { message }) =>
      $.evolve({ submitting: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const isTag = h.props.taxonomy === "post_tag"
    const plural = isTag ? "Tags" : "Categories"
    const singular = isTag ? "Tag" : "Category"
    const terms = h.queries.terms._tag === "Success" ? h.queries.terms.value : []

    return WpAdminShell(h, {
      key: `shell-tax-${h.props.taxonomy}`,
      props: {
        activeSection: "posts",
        activePath: isTag ? "posts:post_tag" : "posts:category"
      },
      slots: {
        main: h.div.class("max-w-[1280px] space-y-[14px]").children(
          WpPageHeader(h, { title: plural }),
          h.div.class("grid grid-cols-1 gap-[24px] lg:grid-cols-[360px_1fr]").children(
            // Left Add/Edit Form (directly on #f0f0f1 like upstream edit-tags.php)
            h.form
              .on("submit", TaxonomyMessage.SubmittedForm(), { preventDefault: "always" })
              .class("space-y-[14px]")
              .children(
                h.h2
                  .class("m-0 text-[15px] font-semibold text-[#1d2327]")
                  .children(model.editingId !== null ? `Edit ${singular}` : `Add New ${singular}`),
                h.div.children(
                  WpFieldLabel(h, { htmlFor: "tag-name" }).children("Name"),
                  WpInput(h, {
                    id: "tag-name",
                    type: "text",
                    required: true,
                    size: "full",
                    value: model.name,
                    onUpdate: ({ value }) => TaxonomyMessage.UpdatedName({ value })
                  }),
                  WpDescription(h).children("The name is how it appears on your site.")
                ),
                h.div.children(
                  WpFieldLabel(h, { htmlFor: "tag-slug" }).children("Slug"),
                  WpInput(h, {
                    id: "tag-slug",
                    type: "text",
                    size: "full",
                    value: model.slug,
                    onUpdate: ({ value }) => TaxonomyMessage.UpdatedSlug({ value })
                  })
                ),
                !isTag &&
                  h.div.children(
                    WpFieldLabel(h, { htmlFor: "tag-parent" }).children("Parent Category"),
                    WpSelect(h, {
                      id: "tag-parent",
                      value: model.parent,
                      onChange: ({ value }) => TaxonomyMessage.UpdatedParent({ value }),
                      class: "w-full",
                      options: [
                        { value: "0", label: "None" },
                        ...terms.map((t) => ({ value: String(t.id), label: t.name }))
                      ]
                    })
                  ),
                h.div.children(
                  WpFieldLabel(h, { htmlFor: "tag-description" }).children("Description"),
                  WpTextarea(h, {
                    id: "tag-description",
                    rows: 3,
                    value: model.description,
                    onInput: ({ value }) => TaxonomyMessage.UpdatedDescription({ value })
                  })
                ),
                h.div.class("flex items-center gap-[8px] pt-[4px]").children(
                  WpButton(h, {
                    type: "submit",
                    variant: "primary",
                    loading: model.submitting
                  }).children(model.editingId !== null ? `Update ${singular}` : `Add New ${singular}`),
                  model.editingId !== null &&
                    WpButton(h, {
                      variant: "secondary",
                      onPress: TaxonomyMessage.CancelledEdit()
                    }).children("Cancel")
                )
              ),

            // Right Table (.widefat with thead & tfoot)
            h.div.class("space-y-[8px]").children(
              WpTablenav(h, {
                itemCount: terms.length,
                trailing: WpSearchBox(h, {
                  value: model.search,
                  placeholder: `Search ${plural}…`,
                  onInput: ({ value }) => TaxonomyMessage.UpdatedSearch({ value })
                })
              }),
              WpListTable(h, {
                columns: [
                  { key: "name", label: "Name" },
                  { key: "description", label: "Description" },
                  { key: "slug", label: "Slug", widthClass: "w-[144px]" },
                  { key: "count", label: "Count", widthClass: "w-[80px]" }
                ],
                empty: terms.length === 0,
                emptyMessage: `No ${plural.toLowerCase()} found.`,
                rows: terms.map((term) =>
                  h.tr.key(String(term.id)).class(wpListTableClasses.tr).children(
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class(wpListTableClasses.rowTitle).children(term.name),
                      WpRowActions(h, {
                        items: [
                          {
                            key: "edit",
                            label: "Edit",
                            onClick: TaxonomyMessage.StartedEdit({
                              id: term.id,
                              name: term.name,
                              slug: term.slug,
                              parent: term.parent ?? 0,
                              description: term.description || ""
                            })
                          },
                          ...(term.slug !== "uncategorized"
                            ? [
                                {
                                  key: "delete",
                                  label: "Delete",
                                  tone: "danger" as const,
                                  onClick: TaxonomyMessage.DeletedTerm({ id: term.id })
                                }
                              ]
                            : [])
                        ]
                      })
                    ),
                    h.td.class(wpListTableClasses.td).children(term.description || "—"),
                    h.td
                      .class(`${wpListTableClasses.td} font-[var(--font-editor-mono)] text-[12px]`)
                      .children(term.slug),
                    h.td.class(wpListTableClasses.td).children(String(term.count))
                  )
                )
              })
            )
          )
        )
      }
    })
  }
})

export const TaxonomyPage = TaxonomyPageBase.pipe(
  Component.provide(Layer.mergeAll(SaveTermCommand.layer, DeleteTermCommand.layer))
)

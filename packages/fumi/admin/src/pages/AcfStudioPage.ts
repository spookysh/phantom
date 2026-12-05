import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import { Database, Layers, Plus, Trash2 } from "lucide"
import { wpApi } from "#lib/wp-api"
import {
  typedJson,
  type AcfFieldDef,
  type AcfFieldGroupDef,
  type AcfFieldType,
  type AcfLocationRule,
  type CustomPostTypeDef,
  type CustomTaxonomyDef
} from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { WpFormRow, WpFormTable, WpSubmitRow } from "#ui/form"
import { Icon } from "#ui/icons"
import { WpCheckbox, WpFieldLabel, WpInput, WpSelect, WpTextarea } from "#ui/input"
import { WpListTable, WpRowActions, wpListTableClasses } from "#ui/list-table"
import { WpBadge, WpPageHeader } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { WpNavTabs } from "#ui/tabs"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { WpAdminShell } from "~/components/WpAdminShell"
import { AcfRegistryQuery, AcfTag, StatusTag } from "~/queries"
import { AdminNavigation, AdminRoute } from "~/routes"

export const AcfStudioPageProps = Schema.Struct({
  initialTab: Schema.optional(Schema.Literals(["field-groups", "post-types", "taxonomies"]))
})

const ACF_FIELD_TYPES: ReadonlyArray<{ readonly value: AcfFieldType; readonly label: string }> = [
  { value: "text", label: "Text" },
  { value: "textarea", label: "Text Area" },
  { value: "number", label: "Number" },
  { value: "url", label: "URL" },
  { value: "email", label: "Email" },
  { value: "boolean", label: "True / False" },
  { value: "date", label: "Date Picker" },
  { value: "select", label: "Select" },
  { value: "image", label: "Image" },
  { value: "relationship", label: "Relationship" },
  { value: "repeater", label: "Repeater" }
]

interface DraftSubField {
  readonly key: string
  readonly label: string
  readonly name: string
  readonly type: AcfFieldType
}

interface DraftField {
  readonly key: string
  readonly label: string
  readonly name: string
  readonly type: AcfFieldType
  readonly required: boolean
  readonly instructions: string
  readonly choicesText: string
  readonly subFields: ReadonlyArray<DraftSubField>
}

const AcfStudioModel = Schema.Struct({
  tab: Schema.Literals(["field-groups", "post-types", "taxonomies"]),
  busy: Schema.Boolean,

  // Field Group editor
  editingGroupId: Schema.NullOr(Schema.String),
  groupTitle: Schema.String,
  groupActive: Schema.Boolean,
  locationRules: Schema.Array(typedJson<AcfLocationRule>()),
  fields: Schema.Array(typedJson<DraftField>()),

  // CPT editor
  cptSlug: Schema.String,
  cptSingular: Schema.String,
  cptPlural: Schema.String,
  cptRestBase: Schema.String,
  cptPublic: Schema.Boolean,
  cptHasArchive: Schema.Boolean,

  // Taxonomy editor
  taxSlug: Schema.String,
  taxSingular: Schema.String,
  taxPlural: Schema.String,
  taxRestBase: Schema.String,
  taxHierarchical: Schema.Boolean,
  taxPostTypes: Schema.String
})

const AcfStudioMessage = UiSchema.TaggedEnum({
  SetTab: { tab: Schema.Literals(["field-groups", "post-types", "taxonomies"]) },

  // Field group form
  UpdatedGroupTitle: { value: Schema.String },
  ToggledGroupActive: { checked: Schema.Boolean },
  AddedLocationRule: {},
  RemovedLocationRule: { index: Schema.Number },
  UpdatedLocationRule: { index: Schema.Number, rule: typedJson<AcfLocationRule>() },
  AddedField: {},
  RemovedField: { index: Schema.Number },
  UpdatedField: { index: Schema.Number, field: typedJson<DraftField>() },
  AddedSubField: { fieldIndex: Schema.Number },
  RemovedSubField: { fieldIndex: Schema.Number, subIndex: Schema.Number },
  UpdatedSubField: {
    fieldIndex: Schema.Number,
    subIndex: Schema.Number,
    subField: typedJson<DraftSubField>()
  },
  StartedEditGroup: { group: typedJson<AcfFieldGroupDef>() },
  ResetGroupForm: {},
  SubmittedFieldGroup: {},
  DeletedFieldGroup: { id: Schema.String },

  // CPT form
  UpdatedCptSlug: { value: Schema.String },
  UpdatedCptSingular: { value: Schema.String },
  UpdatedCptPlural: { value: Schema.String },
  UpdatedCptRestBase: { value: Schema.String },
  ToggledCptPublic: { checked: Schema.Boolean },
  ToggledCptHasArchive: { checked: Schema.Boolean },
  SubmittedCpt: {},
  DeletedCpt: { slug: Schema.String },
  OpenedCptList: { slug: Schema.String },

  // Taxonomy form
  UpdatedTaxSlug: { value: Schema.String },
  UpdatedTaxSingular: { value: Schema.String },
  UpdatedTaxPlural: { value: Schema.String },
  UpdatedTaxRestBase: { value: Schema.String },
  ToggledTaxHierarchical: { checked: Schema.Boolean },
  UpdatedTaxPostTypes: { value: Schema.String },
  SubmittedTax: {},
  DeletedTax: { slug: Schema.String },

  Succeeded: { message: Schema.String, resetKind: Schema.Literals(["none", "group", "cpt", "tax"]) },
  Failed: { message: Schema.String }
})

function slugifyFieldName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
}

function slugifyUrlIdent(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function parseChoicesText(raw: string): Readonly<Record<string, string>> | undefined {
  const out: Record<string, string> = {}
  for (const line of raw.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const sepIdx = trimmed.indexOf(":")
    if (sepIdx > 0) {
      const k = trimmed.slice(0, sepIdx).trim()
      const v = trimmed.slice(sepIdx + 1).trim()
      if (k) out[k] = v || k
    } else {
      out[trimmed] = trimmed
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function formatChoicesText(choices?: Readonly<Record<string, string>>): string {
  if (!choices) return ""
  return Object.entries(choices)
    .map(([k, v]) => (k === v ? k : `${k}: ${v}`))
    .join("\n")
}

let fieldSeq = 0
function makeDraftField(label = "", name = "", type: AcfFieldType = "text"): DraftField {
  fieldSeq += 1
  return {
    key: `field_${Date.now().toString(36)}_${fieldSeq}`,
    label,
    name,
    type,
    required: false,
    instructions: "",
    choicesText: "",
    subFields: []
  }
}

function draftToFieldDef(f: DraftField, idx: number): AcfFieldDef {
  const name = slugifyFieldName(f.name || f.label || `field_${idx + 1}`) || `field_${idx + 1}`
  const choices = f.type === "select" ? parseChoicesText(f.choicesText) : undefined
  const subFields: ReadonlyArray<AcfFieldDef> | undefined =
    f.type === "repeater" && f.subFields.length > 0
      ? f.subFields.map((sf, sIdx) => ({
          key: sf.key || `sub_${idx}_${sIdx}`,
          name: slugifyFieldName(sf.name || sf.label || `sub_${sIdx + 1}`) || `sub_${sIdx + 1}`,
          label: sf.label.trim() || sf.name || `Sub Field ${sIdx + 1}`,
          type: sf.type
        }))
      : undefined

  return {
    key: f.key || `field_${name}`,
    name,
    label: f.label.trim() || name,
    type: f.type,
    ...(f.required ? { required: true } : {}),
    ...(f.instructions.trim() ? { instructions: f.instructions.trim() } : {}),
    ...(choices ? { choices } : {}),
    ...(subFields ? { subFields } : {}),
    showInRest: true
  }
}

function fieldDefToDraft(f: AcfFieldDef): DraftField {
  return {
    key: f.key,
    label: f.label,
    name: f.name,
    type: f.type,
    required: f.required === true,
    instructions: f.instructions ?? "",
    choicesText: formatChoicesText(f.choices),
    subFields: (f.subFields ?? []).map((sf) => ({
      key: sf.key,
      label: sf.label,
      name: sf.name,
      type: sf.type
    }))
  }
}

class SaveFieldGroupCommand extends Command.Service<SaveFieldGroupCommand>()("acf/SaveFieldGroup", {
  args: {
    group: typedJson<Omit<AcfFieldGroupDef, "id"> & { readonly id?: string | undefined }>()
  },
  success: AcfStudioMessage,
  mode: "queue",
  invalidates: () => [AcfTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ group }) =>
    wpApi.upsertFieldGroup(group).pipe(
      Effect.match({
        onSuccess: ({ fieldGroup }) =>
          AcfStudioMessage.Succeeded({
            message: `Saved field group "${fieldGroup.title}".`,
            resetKind: "group"
          }),
        onFailure: (err) => AcfStudioMessage.Failed({ message: err.message })
      })
    )
  )
}

class DeleteFieldGroupCommand extends Command.Service<DeleteFieldGroupCommand>()(
  "acf/DeleteFieldGroup",
  {
    args: { id: Schema.String },
    success: AcfStudioMessage,
    mode: "queue",
    invalidates: () => [AcfTag]
  }
) {
  static readonly layer = this.toLayer(({ id }) =>
    wpApi.deleteFieldGroup(id).pipe(
      Effect.match({
        onSuccess: () =>
          AcfStudioMessage.Succeeded({ message: "Deleted field group.", resetKind: "none" }),
        onFailure: (err) => AcfStudioMessage.Failed({ message: err.message })
      })
    )
  )
}

class SaveCptCommand extends Command.Service<SaveCptCommand>()("acf/SaveCpt", {
  args: { cpt: typedJson<CustomPostTypeDef>() },
  success: AcfStudioMessage,
  mode: "queue",
  invalidates: () => [AcfTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ cpt }) =>
    wpApi.upsertCustomPostType(cpt).pipe(
      Effect.match({
        onSuccess: ({ postType }) =>
          AcfStudioMessage.Succeeded({
            message: `Registered post type "${postType.pluralLabel}" (/wp/v2/${postType.restBase}).`,
            resetKind: "cpt"
          }),
        onFailure: (err) => AcfStudioMessage.Failed({ message: err.message })
      })
    )
  )
}

class DeleteCptCommand extends Command.Service<DeleteCptCommand>()("acf/DeleteCpt", {
  args: { slug: Schema.String },
  success: AcfStudioMessage,
  mode: "queue",
  invalidates: () => [AcfTag]
}) {
  static readonly layer = this.toLayer(({ slug }) =>
    wpApi.deleteCustomPostType(slug).pipe(
      Effect.match({
        onSuccess: () =>
          AcfStudioMessage.Succeeded({ message: `Removed post type "${slug}".`, resetKind: "none" }),
        onFailure: (err) => AcfStudioMessage.Failed({ message: err.message })
      })
    )
  )
}

class SaveTaxCommand extends Command.Service<SaveTaxCommand>()("acf/SaveTax", {
  args: { tax: typedJson<CustomTaxonomyDef>() },
  success: AcfStudioMessage,
  mode: "queue",
  invalidates: () => [AcfTag]
}) {
  static readonly layer = this.toLayer(({ tax }) =>
    wpApi.upsertCustomTaxonomy(tax).pipe(
      Effect.match({
        onSuccess: ({ taxonomy }) =>
          AcfStudioMessage.Succeeded({
            message: `Registered taxonomy "${taxonomy.pluralLabel}".`,
            resetKind: "tax"
          }),
        onFailure: (err) => AcfStudioMessage.Failed({ message: err.message })
      })
    )
  )
}

class DeleteTaxCommand extends Command.Service<DeleteTaxCommand>()("acf/DeleteTax", {
  args: { slug: Schema.String },
  success: AcfStudioMessage,
  mode: "queue",
  invalidates: () => [AcfTag]
}) {
  static readonly layer = this.toLayer(({ slug }) =>
    wpApi.deleteCustomTaxonomy(slug).pipe(
      Effect.match({
        onSuccess: () =>
          AcfStudioMessage.Succeeded({ message: `Removed taxonomy "${slug}".`, resetKind: "none" }),
        onFailure: (err) => AcfStudioMessage.Failed({ message: err.message })
      })
    )
  )
}

const AcfStudioPageBase = Html.component({
  name: "AcfStudioPage",
  props: AcfStudioPageProps,
  model: AcfStudioModel,
  message: AcfStudioMessage,
  queries: {
    registry: {
      query: AcfRegistryQuery,
      args: () => ({})
    }
  }
}).make({
  init: ($) => ({
    tab: $.props.initialTab ?? "field-groups",
    busy: false,
    editingGroupId: null,
    groupTitle: "",
    groupActive: true,
    locationRules: [{ param: "post_type" as const, operator: "==" as const, value: "post" }],
    fields: [makeDraftField("", "", "text")],
    cptSlug: "",
    cptSingular: "",
    cptPlural: "",
    cptRestBase: "",
    cptPublic: true,
    cptHasArchive: true,
    taxSlug: "",
    taxSingular: "",
    taxPlural: "",
    taxRestBase: "",
    taxHierarchical: true,
    taxPostTypes: "post"
  }),
  update: {
    SetTab: ($, { tab }) =>
      $.evolve({ tab }).run(
        AdminNavigation.AcfStudio.replace({ search: { tab } }).pipe(Command.asNoop)
      ),
    UpdatedGroupTitle: ($, { value }) => $.evolve({ groupTitle: value }),
    ToggledGroupActive: ($, { checked }) => $.evolve({ groupActive: checked }),
    AddedLocationRule: ($) =>
      $.evolve({
        locationRules: [
          ...$.model.locationRules,
          { param: "post_type" as const, operator: "==" as const, value: "post" }
        ]
      }),
    RemovedLocationRule: ($, { index }) =>
      $.evolve({
        locationRules: $.model.locationRules.filter((_, i) => i !== index)
      }),
    UpdatedLocationRule: ($, { index, rule }) =>
      $.evolve({
        locationRules: $.model.locationRules.map((r, i) => (i === index ? rule : r))
      }),
    AddedField: ($) =>
      $.evolve({
        fields: [...$.model.fields, makeDraftField("", "", "text")]
      }),
    RemovedField: ($, { index }) =>
      $.evolve({
        fields: $.model.fields.filter((_, i) => i !== index)
      }),
    UpdatedField: ($, { index, field }) =>
      $.evolve({
        fields: $.model.fields.map((f, i) => (i === index ? field : f))
      }),
    AddedSubField: ($, { fieldIndex }) =>
      $.evolve({
        fields: $.model.fields.map((f, i) =>
          i === fieldIndex
            ? {
                ...f,
                subFields: [
                  ...f.subFields,
                  {
                    key: `sub_${Date.now().toString(36)}_${f.subFields.length + 1}`,
                    label: "",
                    name: "",
                    type: "text" as const
                  }
                ]
              }
            : f
        )
      }),
    RemovedSubField: ($, { fieldIndex, subIndex }) =>
      $.evolve({
        fields: $.model.fields.map((f, i) =>
          i === fieldIndex
            ? { ...f, subFields: f.subFields.filter((_, si) => si !== subIndex) }
            : f
        )
      }),
    UpdatedSubField: ($, { fieldIndex, subIndex, subField }) =>
      $.evolve({
        fields: $.model.fields.map((f, i) =>
          i === fieldIndex
            ? {
                ...f,
                subFields: f.subFields.map((sf, si) => (si === subIndex ? subField : sf))
              }
            : f
        )
      }),
    StartedEditGroup: ($, { group }) =>
      $.evolve({
        tab: "field-groups" as const,
        editingGroupId: group.id,
        groupTitle: group.title,
        groupActive: group.active,
        locationRules:
          group.locationRules.length > 0
            ? [...group.locationRules]
            : [{ param: "post_type" as const, operator: "==" as const, value: "post" }],
        fields:
          group.fields.length > 0
            ? group.fields.map(fieldDefToDraft)
            : [makeDraftField("", "", "text")]
      }),
    ResetGroupForm: ($) =>
      $.evolve({
        editingGroupId: null,
        groupTitle: "",
        groupActive: true,
        locationRules: [{ param: "post_type" as const, operator: "==" as const, value: "post" }],
        fields: [makeDraftField("", "", "text")]
      }),
    SubmittedFieldGroup: ($) => {
      if ($.model.busy) return $.model
      if (!$.model.groupTitle.trim()) {
        return $.send(ToastProvider, toastError("Field Group title is required."))
      }
      const defs = $.model.fields
        .filter((f) => f.label.trim() || f.name.trim())
        .map((f, idx) => draftToFieldDef(f, idx))
      if (defs.length === 0) {
        return $.send(ToastProvider, toastError("Add at least one field with a label or name."))
      }
      return $.evolve({ busy: true }).run(
        SaveFieldGroupCommand.make({
          group: {
            ...($.model.editingGroupId ? { id: $.model.editingGroupId } : {}),
            title: $.model.groupTitle.trim(),
            active: $.model.groupActive,
            locationRules: [...$.model.locationRules],
            fields: defs
          }
        })
      )
    },
    DeletedFieldGroup: ($, { id }) =>
      $.evolve({ busy: true }).run(DeleteFieldGroupCommand.make({ id })),

    UpdatedCptSlug: ($, { value }) => $.evolve({ cptSlug: value }),
    UpdatedCptSingular: ($, { value }) =>
      $.evolve({
        cptSingular: value,
        ...(!$.model.cptSlug ? { cptSlug: slugifyUrlIdent(value) } : {})
      }),
    UpdatedCptPlural: ($, { value }) =>
      $.evolve({
        cptPlural: value,
        ...(!$.model.cptRestBase ? { cptRestBase: slugifyUrlIdent(value) } : {})
      }),
    UpdatedCptRestBase: ($, { value }) => $.evolve({ cptRestBase: value }),
    ToggledCptPublic: ($, { checked }) => $.evolve({ cptPublic: checked }),
    ToggledCptHasArchive: ($, { checked }) => $.evolve({ cptHasArchive: checked }),
    SubmittedCpt: ($) => {
      if ($.model.busy) return $.model
      const slug = slugifyUrlIdent($.model.cptSlug || $.model.cptSingular)
      const singular = $.model.cptSingular.trim() || slug
      const plural = $.model.cptPlural.trim() || `${singular}s`
      const restBase = slugifyUrlIdent($.model.cptRestBase || plural) || slug
      if (!slug) {
        return $.send(ToastProvider, toastError("Post Type slug and label are required."))
      }
      return $.evolve({ busy: true }).run(
        SaveCptCommand.make({
          cpt: {
            slug,
            singularLabel: singular,
            pluralLabel: plural,
            restBase,
            public: $.model.cptPublic,
            hasArchive: $.model.cptHasArchive,
            supports: ["title", "editor", "excerpt", "thumbnail", "custom-fields"],
            taxonomies: []
          }
        })
      )
    },
    DeletedCpt: ($, { slug }) => $.evolve({ busy: true }).run(DeleteCptCommand.make({ slug })),
    OpenedCptList: ($, { slug }) =>
      $.run(AdminNavigation.EditList.push({ search: { post_type: slug } }).pipe(Command.asNoop)),

    UpdatedTaxSlug: ($, { value }) => $.evolve({ taxSlug: value }),
    UpdatedTaxSingular: ($, { value }) =>
      $.evolve({
        taxSingular: value,
        ...(!$.model.taxSlug ? { taxSlug: slugifyUrlIdent(value) } : {})
      }),
    UpdatedTaxPlural: ($, { value }) =>
      $.evolve({
        taxPlural: value,
        ...(!$.model.taxRestBase ? { taxRestBase: slugifyUrlIdent(value) } : {})
      }),
    UpdatedTaxRestBase: ($, { value }) => $.evolve({ taxRestBase: value }),
    ToggledTaxHierarchical: ($, { checked }) => $.evolve({ taxHierarchical: checked }),
    UpdatedTaxPostTypes: ($, { value }) => $.evolve({ taxPostTypes: value }),
    SubmittedTax: ($) => {
      if ($.model.busy) return $.model
      const slug = slugifyUrlIdent($.model.taxSlug || $.model.taxSingular)
      const singular = $.model.taxSingular.trim() || slug
      const plural = $.model.taxPlural.trim() || `${singular}s`
      const restBase = slugifyUrlIdent($.model.taxRestBase || plural) || slug
      const postTypes = $.model.taxPostTypes
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
      if (!slug) {
        return $.send(ToastProvider, toastError("Taxonomy slug and label are required."))
      }
      return $.evolve({ busy: true }).run(
        SaveTaxCommand.make({
          tax: {
            slug,
            singularLabel: singular,
            pluralLabel: plural,
            restBase,
            hierarchical: $.model.taxHierarchical,
            postTypes: postTypes.length > 0 ? postTypes : ["post"]
          }
        })
      )
    },
    DeletedTax: ($, { slug }) => $.evolve({ busy: true }).run(DeleteTaxCommand.make({ slug })),

    Succeeded: ($, { message, resetKind }) => {
      const resetPatch =
        resetKind === "group"
          ? {
              editingGroupId: null,
              groupTitle: "",
              groupActive: true,
              locationRules: [
                { param: "post_type" as const, operator: "==" as const, value: "post" }
              ],
              fields: [makeDraftField("", "", "text")]
            }
          : resetKind === "cpt"
            ? {
                cptSlug: "",
                cptSingular: "",
                cptPlural: "",
                cptRestBase: "",
                cptPublic: true,
                cptHasArchive: true
              }
            : resetKind === "tax"
              ? {
                  taxSlug: "",
                  taxSingular: "",
                  taxPlural: "",
                  taxRestBase: "",
                  taxHierarchical: true,
                  taxPostTypes: "post"
                }
              : {}
      return $.evolve({ busy: false, ...resetPatch }).send(ToastProvider, toastSuccess(message))
    },
    Failed: ($, { message }) =>
      $.evolve({ busy: false }).send(ToastProvider, toastError(message))
  },
  view: (h, model) => {
    const registry =
      h.queries.registry._tag === "Success"
        ? h.queries.registry.value
        : { postTypes: [], taxonomies: [], fieldGroups: [] }

    const postTypeChoices = [
      { value: "post", label: "Post (post)" },
      { value: "page", label: "Page (page)" },
      ...registry.postTypes.map((pt) => ({
        value: pt.slug,
        label: `${pt.singularLabel} (${pt.slug})`
      }))
    ]

    return WpAdminShell(h, {
      key: "shell-acf-studio",
      props: { activeSection: "acf", activePath: `acf:${model.tab}` },
      slots: {
        main: h.div.attr("id", "wp-acf-studio").class("max-w-[1200px] space-y-[16px]").children(
          WpPageHeader(h, {
            title: "ACF Studio",
            count: registry.fieldGroups.length + registry.postTypes.length + registry.taxonomies.length,
            trailing: WpBadge(h, { tone: "shard", pill: true }).children("wp_posts_ext.fields_json")
          }),

          WpNavTabs(h, {
            variant: "classic",
            ariaLabel: "ACF Studio sections",
            items: [
              {
                key: "field-groups",
                label: `Field Groups (${registry.fieldGroups.length})`,
                active: model.tab === "field-groups",
                onClick: AcfStudioMessage.SetTab({ tab: "field-groups" })
              },
              {
                key: "post-types",
                label: `Post Types (${registry.postTypes.length})`,
                active: model.tab === "post-types",
                onClick: AcfStudioMessage.SetTab({ tab: "post-types" })
              },
              {
                key: "taxonomies",
                label: `Taxonomies (${registry.taxonomies.length})`,
                active: model.tab === "taxonomies",
                onClick: AcfStudioMessage.SetTab({ tab: "taxonomies" })
              }
            ]
          }),

          // ===================================================================
          // TAB 1: Field Groups
          // ===================================================================
          model.tab === "field-groups" && [
            WpListTable(h, {
              columns: [
                { key: "title", label: "Title" },
                { key: "rules", label: "Location Rules", widthClass: "w-[260px]" },
                { key: "fields", label: "Fields" },
                { key: "status", label: "Status", widthClass: "w-[100px]" }
              ],
              empty: registry.fieldGroups.length === 0,
              emptyMessage: "No field groups yet. Create your first field group below.",
              rows: registry.fieldGroups.map((group) =>
                h.tr
                  .key(group.id)
                  .attr("data-acf-group-id", group.id)
                  .class(wpListTableClasses.tr)
                  .children(
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class(wpListTableClasses.rowTitle).children(group.title),
                      WpRowActions(h, {
                        items: [
                          {
                            key: "edit",
                            label: "Edit",
                            onClick: AcfStudioMessage.StartedEditGroup({ group })
                          },
                          {
                            key: "delete",
                            label: "Delete",
                            tone: "danger",
                            onClick: AcfStudioMessage.DeletedFieldGroup({ id: group.id })
                          }
                        ]
                      })
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class("flex flex-wrap gap-[4px]").children(
                        group.locationRules.map((r, i) =>
                          WpBadge(h, { tone: "info", mono: true })
                            .key(String(i))
                            .children(`${r.param} ${r.operator} ${r.value}`)
                        )
                      )
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class("flex flex-wrap items-center gap-[4px]").children(
                        group.fields.map((f) =>
                          WpBadge(h, { tone: "default", mono: true })
                            .key(f.key)
                            .children(`${f.name}:${f.type}`)
                        )
                      )
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      WpBadge(h, { tone: group.active ? "success" : "warning", pill: true }).children(
                        group.active ? "Active" : "Inactive"
                      )
                    )
                  )
              )
            }),

            WpPostbox(h, {
              id: "acf-field-group-form",
              title: model.editingGroupId ? `Edit Field Group (${model.editingGroupId})` : "Add New Field Group",
              icon: Database,
              headerAction: model.editingGroupId
                ? WpButton(h, {
                    variant: "secondary",
                    size: "sm",
                    onPress: AcfStudioMessage.ResetGroupForm()
                  }).children("New Group")
                : undefined,
              bodyClass: "space-y-[16px] p-[16px]",
              body: h.form
                .on("submit", AcfStudioMessage.SubmittedFieldGroup(), { preventDefault: "always" })
                .class("space-y-[16px]")
                .children(
                  h.div.class("grid grid-cols-1 gap-[14px] md:grid-cols-[1fr_auto] md:items-end").children(
                    h.div.children(
                      WpFieldLabel(h, { htmlFor: "acf-fg-title" }).children("Field Group Title"),
                      WpInput(h, {
                        id: "acf-fg-title",
                        type: "text",
                        size: "full",
                        placeholder: "e.g. Event Details",
                        value: model.groupTitle,
                        onUpdate: ({ value }) => AcfStudioMessage.UpdatedGroupTitle({ value })
                      })
                    ),
                    WpCheckbox(h, {
                      id: "acf-fg-active",
                      checked: model.groupActive,
                      label: "Active",
                      onChange: ({ checked }) => AcfStudioMessage.ToggledGroupActive({ checked }),
                      class: "pb-[6px]"
                    })
                  ),

                  // Location Rules
                  h.div.class("space-y-[8px] rounded-[2px] border border-[#dcdcde] bg-[#f6f7f7] p-[12px]").children(
                    h.div.class("flex items-center justify-between").children(
                      h.span.class("text-[13px] font-semibold text-[#1d2327]").children(
                        "Location Rules (Show this field group if)"
                      ),
                      WpButton(h, {
                        variant: "secondary",
                        size: "sm",
                        onPress: AcfStudioMessage.AddedLocationRule()
                      }).children(Icon(h, Plus, { class: "h-3 w-3" }), h.span("Add Rule"))
                    ),
                    ...model.locationRules.map((rule, idx) =>
                      h.div
                        .key(`loc-${idx}`)
                        .class("flex flex-wrap items-center gap-[8px]")
                        .children(
                          WpSelect(h, {
                            value: rule.param,
                            ariaLabel: "Location rule parameter",
                            onChange: ({ value }) =>
                              AcfStudioMessage.UpdatedLocationRule({
                                index: idx,
                                rule: {
                                  ...rule,
                                  param: value === "page_template" ? "page_template" : "post_type"
                                }
                              }),
                            options: [
                              { value: "post_type", label: "Post Type" },
                              { value: "page_template", label: "Page Template" }
                            ]
                          }),
                          WpSelect(h, {
                            value: rule.operator,
                            ariaLabel: "Location rule operator",
                            onChange: ({ value }) =>
                              AcfStudioMessage.UpdatedLocationRule({
                                index: idx,
                                rule: { ...rule, operator: value === "!=" ? "!=" : "==" }
                              }),
                            options: [
                              { value: "==", label: "is equal to" },
                              { value: "!=", label: "is not equal to" }
                            ]
                          }),
                          rule.param === "post_type"
                            ? WpSelect(h, {
                                id: idx === 0 ? "acf-fg-location-value" : undefined,
                                value: rule.value,
                                ariaLabel: "Location post type",
                                onChange: ({ value }) =>
                                  AcfStudioMessage.UpdatedLocationRule({
                                    index: idx,
                                    rule: { ...rule, value }
                                  }),
                                options: postTypeChoices,
                                class: "min-w-[180px]"
                              })
                            : WpInput(h, {
                                type: "text",
                                size: "full",
                                value: rule.value,
                                placeholder: "template slug (e.g. default)",
                                onUpdate: ({ value }) =>
                                  AcfStudioMessage.UpdatedLocationRule({
                                    index: idx,
                                    rule: { ...rule, value }
                                  }),
                                class: "w-[220px]"
                              }),
                          model.locationRules.length > 1 &&
                            WpButton(h, {
                              variant: "icon",
                              ariaLabel: "Remove rule",
                              onPress: AcfStudioMessage.RemovedLocationRule({ index: idx })
                            }).children(Icon(h, Trash2, { class: "h-3.5 w-3.5 text-[#d63638]" }))
                        )
                    )
                  ),

                  // Dynamic Fields Builder
                  h.div.class("space-y-[10px]").children(
                    h.div.class("flex items-center justify-between").children(
                      h.span.class("text-[13px] font-semibold text-[#1d2327]").children(
                        `Fields (${model.fields.length})`
                      ),
                      WpButton(h, {
                        id: "acf-add-field-btn",
                        variant: "secondary",
                        size: "sm",
                        onPress: AcfStudioMessage.AddedField()
                      }).children(Icon(h, Plus, { class: "h-3 w-3" }), h.span("Add Field"))
                    ),
                    ...model.fields.map((field, idx) =>
                      h.div
                        .key(field.key)
                        .attr("data-acf-field-row", String(idx))
                        .class("space-y-[10px] rounded-[2px] border border-[#c3c4c7] bg-white p-[12px]")
                        .children(
                          h.div.class("grid grid-cols-1 gap-[10px] md:grid-cols-[1fr_1fr_160px_auto] md:items-end").children(
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Field Label"),
                              WpInput(h, {
                                id: `acf-field-label-${idx}`,
                                type: "text",
                                size: "full",
                                placeholder: "e.g. Event Date",
                                value: field.label,
                                onUpdate: ({ value }) =>
                                  AcfStudioMessage.UpdatedField({
                                    index: idx,
                                    field: {
                                      ...field,
                                      label: value,
                                      name: field.name || slugifyFieldName(value)
                                    }
                                  })
                              })
                            ),
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Field Name (API key)"),
                              WpInput(h, {
                                id: `acf-field-name-${idx}`,
                                type: "text",
                                size: "full",
                                mono: true,
                                placeholder: "e.g. event_date",
                                value: field.name,
                                onUpdate: ({ value }) =>
                                  AcfStudioMessage.UpdatedField({
                                    index: idx,
                                    field: { ...field, name: value }
                                  })
                              })
                            ),
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children("Type"),
                              WpSelect(h, {
                                id: `acf-field-type-${idx}`,
                                value: field.type,
                                onChange: ({ value }) =>
                                  AcfStudioMessage.UpdatedField({
                                    index: idx,
                                    field: { ...field, type: value as AcfFieldType }
                                  }),
                                class: "w-full",
                                options: ACF_FIELD_TYPES
                              })
                            ),
                            h.div.class("flex items-center gap-[8px] pb-[4px]").children(
                              WpCheckbox(h, {
                                checked: field.required,
                                label: "Req",
                                onChange: ({ checked }) =>
                                  AcfStudioMessage.UpdatedField({
                                    index: idx,
                                    field: { ...field, required: checked }
                                  })
                              }),
                              model.fields.length > 1 &&
                                WpButton(h, {
                                  variant: "icon",
                                  ariaLabel: "Remove field",
                                  onPress: AcfStudioMessage.RemovedField({ index: idx })
                                }).children(Icon(h, Trash2, { class: "h-3.5 w-3.5 text-[#d63638]" }))
                            )
                          ),
                          h.div.children(
                            WpFieldLabel(h, { variant: "compact" }).children("Instructions (optional)"),
                            WpInput(h, {
                              type: "text",
                              size: "full",
                              placeholder: "Helper note shown in the Block Editor",
                              value: field.instructions,
                              onUpdate: ({ value }) =>
                                AcfStudioMessage.UpdatedField({
                                  index: idx,
                                  field: { ...field, instructions: value }
                                })
                            })
                          ),
                          field.type === "select" &&
                            h.div.children(
                              WpFieldLabel(h, { variant: "compact" }).children(
                                "Choices (one per line, `value: Label`)"
                              ),
                              WpTextarea(h, {
                                rows: 3,
                                mono: true,
                                placeholder: "in_person: In Person\nvirtual: Virtual",
                                value: field.choicesText,
                                onInput: ({ value }) =>
                                  AcfStudioMessage.UpdatedField({
                                    index: idx,
                                    field: { ...field, choicesText: value }
                                  })
                              })
                            ),
                          field.type === "repeater" &&
                            h.div.class("space-y-[8px] rounded-[2px] border border-[#dcdcde] bg-[#f6f7f7] p-[10px]").children(
                              h.div.class("flex items-center justify-between").children(
                                h.span.class("text-[12px] font-semibold text-[#1d2327]").children(
                                  "Repeater Sub-Fields"
                                ),
                                WpButton(h, {
                                  variant: "secondary",
                                  size: "sm",
                                  onPress: AcfStudioMessage.AddedSubField({ fieldIndex: idx })
                                }).children(Icon(h, Plus, { class: "h-3 w-3" }), h.span("Add Sub-Field"))
                              ),
                              ...field.subFields.map((sf, sIdx) =>
                                h.div
                                  .key(sf.key)
                                  .class("grid grid-cols-1 gap-[8px] sm:grid-cols-[1fr_1fr_140px_auto] sm:items-center")
                                  .children(
                                    WpInput(h, {
                                      type: "text",
                                      size: "full",
                                      placeholder: "Sub-field label",
                                      value: sf.label,
                                      onUpdate: ({ value }) =>
                                        AcfStudioMessage.UpdatedSubField({
                                          fieldIndex: idx,
                                          subIndex: sIdx,
                                          subField: {
                                            ...sf,
                                            label: value,
                                            name: sf.name || slugifyFieldName(value)
                                          }
                                        })
                                    }),
                                    WpInput(h, {
                                      type: "text",
                                      size: "full",
                                      mono: true,
                                      placeholder: "sub_field_name",
                                      value: sf.name,
                                      onUpdate: ({ value }) =>
                                        AcfStudioMessage.UpdatedSubField({
                                          fieldIndex: idx,
                                          subIndex: sIdx,
                                          subField: { ...sf, name: value }
                                        })
                                    }),
                                    WpSelect(h, {
                                      value: sf.type,
                                      onChange: ({ value }) =>
                                        AcfStudioMessage.UpdatedSubField({
                                          fieldIndex: idx,
                                          subIndex: sIdx,
                                          subField: { ...sf, type: value as AcfFieldType }
                                        }),
                                      options: ACF_FIELD_TYPES.filter((t) => t.value !== "repeater")
                                    }),
                                    WpButton(h, {
                                      variant: "icon",
                                      ariaLabel: "Remove sub-field",
                                      onPress: AcfStudioMessage.RemovedSubField({
                                        fieldIndex: idx,
                                        subIndex: sIdx
                                      })
                                    }).children(Icon(h, Trash2, { class: "h-3.5 w-3.5 text-[#d63638]" }))
                                  )
                              )
                            )
                        )
                    )
                  ),

                  h.div.class("flex items-center gap-[8px] border-t border-[#dcdcde] pt-[12px]").children(
                    WpButton(h, {
                      id: "acf-save-field-group-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.busy
                    }).children(model.editingGroupId ? "Update Field Group" : "Save Field Group"),
                    model.editingGroupId &&
                      WpButton(h, {
                        variant: "secondary",
                        onPress: AcfStudioMessage.ResetGroupForm()
                      }).children("Cancel")
                  )
                )
            })
          ],

          // ===================================================================
          // TAB 2: Custom Post Types
          // ===================================================================
          model.tab === "post-types" && [
            WpListTable(h, {
              columns: [
                { key: "label", label: "Post Type" },
                { key: "slug", label: "Slug", widthClass: "w-[140px]" },
                { key: "rest", label: "REST Endpoint", widthClass: "w-[220px]" },
                { key: "flags", label: "Visibility", widthClass: "w-[180px]" }
              ],
              empty: registry.postTypes.length === 0,
              emptyMessage: "No custom post types registered yet (e.g. Event, Recipe, Case Study).",
              rows: registry.postTypes.map((pt) =>
                h.tr
                  .key(pt.slug)
                  .attr("data-acf-cpt-slug", pt.slug)
                  .class(wpListTableClasses.tr)
                  .children(
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class(wpListTableClasses.rowTitle).children(pt.pluralLabel),
                      WpRowActions(h, {
                        items: [
                          {
                            key: "open",
                            label: `Open ${pt.pluralLabel}`,
                            href: AdminRoute.EditList.href({ search: { post_type: pt.slug } }),
                            onClick: AcfStudioMessage.OpenedCptList({ slug: pt.slug })
                          },
                          {
                            key: "delete",
                            label: "Delete",
                            tone: "danger",
                            onClick: AcfStudioMessage.DeletedCpt({ slug: pt.slug })
                          }
                        ]
                      })
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      WpBadge(h, { tone: "default", mono: true }).children(pt.slug)
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      WpBadge(h, { tone: "shard" }).children(`/wp/v2/${pt.restBase}`)
                    ),
                    h.td.class(wpListTableClasses.td).children(
                      h.div.class("flex flex-wrap gap-[4px]").children(
                        WpBadge(h, { tone: pt.public ? "success" : "warning", pill: true }).children(
                          pt.public ? "Public" : "Private"
                        ),
                        pt.hasArchive && WpBadge(h, { tone: "info", pill: true }).children("Archive")
                      )
                    )
                  )
              )
            }),

            WpPostbox(h, {
              id: "acf-cpt-form",
              title: "Register Custom Post Type",
              icon: Layers,
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", AcfStudioMessage.SubmittedCpt(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: [
                      WpFormRow(h, {
                        label: "Singular Label",
                        htmlFor: "acf-cpt-singular",
                        control: WpInput(h, {
                          id: "acf-cpt-singular",
                          type: "text",
                          size: "regular",
                          placeholder: "Event",
                          value: model.cptSingular,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedCptSingular({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Plural Label",
                        htmlFor: "acf-cpt-plural",
                        control: WpInput(h, {
                          id: "acf-cpt-plural",
                          type: "text",
                          size: "regular",
                          placeholder: "Events",
                          value: model.cptPlural,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedCptPlural({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Post Type Slug",
                        htmlFor: "acf-cpt-slug",
                        description: "Used in URLs (/<slug>/) and post_type queries.",
                        control: WpInput(h, {
                          id: "acf-cpt-slug",
                          type: "text",
                          size: "regular",
                          mono: true,
                          placeholder: "event",
                          value: model.cptSlug,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedCptSlug({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "REST Base",
                        htmlFor: "acf-cpt-rest-base",
                        description: "Exposed at /wp-json/wp/v2/<restBase>.",
                        control: WpInput(h, {
                          id: "acf-cpt-rest-base",
                          type: "text",
                          size: "regular",
                          mono: true,
                          placeholder: "events",
                          value: model.cptRestBase,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedCptRestBase({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Visibility",
                        control: h.div.class("flex flex-wrap gap-[16px]").children(
                          WpCheckbox(h, {
                            checked: model.cptPublic,
                            label: "Publicly queryable",
                            onChange: ({ checked }) => AcfStudioMessage.ToggledCptPublic({ checked })
                          }),
                          WpCheckbox(h, {
                            checked: model.cptHasArchive,
                            label: "Has archive page (/<slug>/)",
                            onChange: ({ checked }) => AcfStudioMessage.ToggledCptHasArchive({ checked })
                          })
                        )
                      })
                    ]
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "acf-save-cpt-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.busy
                    }).children("Register Post Type")
                  )
                )
            })
          ],

          // ===================================================================
          // TAB 3: Custom Taxonomies
          // ===================================================================
          model.tab === "taxonomies" && [
            WpListTable(h, {
              columns: [
                { key: "label", label: "Taxonomy" },
                { key: "slug", label: "Slug", widthClass: "w-[140px]" },
                { key: "rest", label: "REST Base", widthClass: "w-[200px]" },
                { key: "postTypes", label: "Post Types" }
              ],
              empty: registry.taxonomies.length === 0,
              emptyMessage: "No custom taxonomies registered yet.",
              rows: registry.taxonomies.map((tax) =>
                h.tr.key(tax.slug).class(wpListTableClasses.tr).children(
                  h.td.class(wpListTableClasses.td).children(
                    h.div.class(wpListTableClasses.rowTitle).children(tax.pluralLabel),
                    WpRowActions(h, {
                      items: [
                        {
                          key: "delete",
                          label: "Delete",
                          tone: "danger",
                          onClick: AcfStudioMessage.DeletedTax({ slug: tax.slug })
                        }
                      ]
                    })
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    WpBadge(h, { tone: "default", mono: true }).children(tax.slug)
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    WpBadge(h, { tone: "shard" }).children(`/wp/v2/${tax.restBase}`)
                  ),
                  h.td.class(wpListTableClasses.td).children(
                    `${tax.postTypes.join(", ")} · ${tax.hierarchical ? "Hierarchical" : "Flat"}`
                  )
                )
              )
            }),

            WpPostbox(h, {
              id: "acf-tax-form",
              title: "Register Custom Taxonomy",
              bodyClass: "p-[16px]",
              body: h.form
                .on("submit", AcfStudioMessage.SubmittedTax(), { preventDefault: "always" })
                .children(
                  WpFormTable(h, {
                    rows: [
                      WpFormRow(h, {
                        label: "Singular Label",
                        htmlFor: "acf-tax-singular",
                        control: WpInput(h, {
                          id: "acf-tax-singular",
                          type: "text",
                          size: "regular",
                          placeholder: "Topic",
                          value: model.taxSingular,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedTaxSingular({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Plural Label",
                        htmlFor: "acf-tax-plural",
                        control: WpInput(h, {
                          id: "acf-tax-plural",
                          type: "text",
                          size: "regular",
                          placeholder: "Topics",
                          value: model.taxPlural,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedTaxPlural({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Taxonomy Slug",
                        htmlFor: "acf-tax-slug",
                        control: WpInput(h, {
                          id: "acf-tax-slug",
                          type: "text",
                          size: "regular",
                          mono: true,
                          placeholder: "topic",
                          value: model.taxSlug,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedTaxSlug({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "REST Base",
                        htmlFor: "acf-tax-rest-base",
                        control: WpInput(h, {
                          id: "acf-tax-rest-base",
                          type: "text",
                          size: "regular",
                          mono: true,
                          placeholder: "topics",
                          value: model.taxRestBase,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedTaxRestBase({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Attached Post Types",
                        htmlFor: "acf-tax-post-types",
                        description: "Comma-separated post type slugs (e.g. post, event).",
                        control: WpInput(h, {
                          id: "acf-tax-post-types",
                          type: "text",
                          size: "regular",
                          mono: true,
                          value: model.taxPostTypes,
                          onUpdate: ({ value }) => AcfStudioMessage.UpdatedTaxPostTypes({ value })
                        })
                      }),
                      WpFormRow(h, {
                        label: "Hierarchy",
                        control: WpCheckbox(h, {
                          checked: model.taxHierarchical,
                          label: "Hierarchical (like Categories; uncheck for Tags)",
                          onChange: ({ checked }) =>
                            AcfStudioMessage.ToggledTaxHierarchical({ checked })
                        })
                      })
                    ]
                  }),
                  WpSubmitRow(h, { class: "pt-[12px]" }).children(
                    WpButton(h, {
                      id: "acf-save-tax-btn",
                      type: "submit",
                      variant: "primary",
                      loading: model.busy
                    }).children("Register Taxonomy")
                  )
                )
            })
          ]
        )
      }
    })
  }
})

export const AcfStudioPage = AcfStudioPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      SaveFieldGroupCommand.layer,
      DeleteFieldGroupCommand.layer,
      SaveCptCommand.layer,
      DeleteCptCommand.layer,
      SaveTaxCommand.layer,
      DeleteTaxCommand.layer
    )
  )
)

import { Command, Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Schema } from "effect"
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowUp,
  Code2,
  Copy,
  Database,
  Eye,
  FileCode,
  Globe,
  History,
  Image as ImageIcon,
  ListTree,
  Loader2,
  PanelRight,
  Plus,
  Redo2,
  Trash2,
  Undo2,
  X
} from "lucide"
import { cn } from "#lib/cn"
import { wpApi } from "#lib/wp-api"
import {
  extractDisplayText,
  extractRendered,
  typedJson,
  type AcfFieldDef,
  type AcfFieldGroupDef,
  type AcfRegistry,
  type PostSeoMeta,
  type WpMediaItem,
  type WpPost,
  type WpRevision
} from "#lib/wp-types"
import { WpButton } from "#ui/button"
import { Icon, RocketGhostMark } from "#ui/icons"
import { WpCheckbox, WpDescription, WpFieldLabel, WpInput, WpSelect, WpTextarea } from "#ui/input"
import { WpBadge } from "#ui/page"
import { WpPostbox } from "#ui/postbox"
import { ToastProvider, toastError, toastSuccess } from "#ui/toaster"
import { wpStyles } from "#ui/wp-styles"
import { MediaModal } from "~/components/MediaModal"
import {
  BLOCK_CATALOG,
  computeDocumentStats,
  createEmptyBlock,
  nextBlockId,
  parseGutenbergContent,
  serializeGutenbergBlocks,
  type EditorBlock,
  type InsertableBlockType
} from "~/lib/block-codec"
import { SessionMessage, SessionProvider } from "~/providers/SessionProvider"
import {
  AcfRegistryQuery,
  PostsTag,
  RevisionsTag,
  StatusTag,
  TermsListQuery,
  TermsTag
} from "~/queries"
import { AdminNavigation } from "~/routes"

export const BlockEditorPageProps = Schema.Struct({
  postId: Schema.optional(Schema.Number),
  postType: Schema.String
})

const MediaPickerTargetSchema = Schema.NullOr(
  Schema.Union([
    Schema.Struct({ kind: Schema.Literal("featured") }),
    Schema.Struct({ kind: Schema.Literal("block"), blockId: Schema.String })
  ])
)

const BlockEditorModel = Schema.Struct({
  loadedPostId: Schema.NullOr(Schema.Number),
  postType: Schema.String,
  loading: Schema.Boolean,
  saving: Schema.Boolean,
  dirty: Schema.Boolean,

  // Post fields
  title: Schema.String,
  slug: Schema.String,
  status: Schema.String,
  date: Schema.String,
  excerpt: Schema.String,
  categories: Schema.Array(Schema.Number),
  tags: Schema.Array(Schema.Number),
  featuredMediaId: Schema.Number,
  featuredMediaUrl: Schema.String,
  template: Schema.String,
  commentStatus: Schema.Literals(["open", "closed"]),
  pingStatus: Schema.Literals(["open", "closed"]),
  permalink: Schema.String,

  // ACF custom fields payload (`wp_posts_ext.fields_json`)
  acfValues: typedJson<Record<string, unknown>>(),

  // SEO & Social (`_spooky_seo_*`)
  seoTitle: Schema.String,
  seoDescription: Schema.String,
  seoOgImage: Schema.String,
  seoCanonicalUrl: Schema.String,
  seoNoindex: Schema.Boolean,
  seoDirty: Schema.Boolean,
  savingSeo: Schema.Boolean,

  // Block canvas & Undo/Redo history
  blocks: Schema.Array(typedJson<EditorBlock>()),
  undoStack: Schema.Array(Schema.Array(typedJson<EditorBlock>())),
  redoStack: Schema.Array(Schema.Array(typedJson<EditorBlock>())),
  selectedBlockId: Schema.NullOr(Schema.String),
  editorMode: Schema.Literals(["visual", "code"]),
  rawCodeBuffer: Schema.String,

  // Drawers & Sidebars
  inserterOpen: Schema.Boolean,
  inserterSearch: Schema.String,
  outlineOpen: Schema.Boolean,
  inspectorOpen: Schema.Boolean,
  inspectorTab: Schema.Literals(["post", "block"]),

  // Inline category & tag creation
  newCategoryOpen: Schema.Boolean,
  newCategoryName: Schema.String,
  creatingCategory: Schema.Boolean,
  newTagName: Schema.String,

  // Revisions & Media Modal
  revisions: Schema.Array(typedJson<WpRevision>()),
  mediaPickerTarget: MediaPickerTargetSchema
})

const BlockEditorMessage = UiSchema.TaggedEnum({
  LoadedPost: { post: typedJson<WpPost>() },
  FailedLoadPost: { message: Schema.String },
  LoadedRevisions: { revisions: Schema.Array(typedJson<WpRevision>()) },
  LoadedFeaturedMedia: { url: Schema.String },
  LoadedPostSeo: { seo: typedJson<PostSeoMeta>() },

  // ACF & SEO fields
  UpdatedAcfField: { name: Schema.String, value: Schema.Unknown },
  UpdatedSeoField: {
    field: Schema.Literals(["seoTitle", "seoDescription", "seoOgImage", "seoCanonicalUrl"]),
    value: Schema.String
  },
  ToggledSeoNoindex: { checked: Schema.Boolean },
  ClickedSaveSeo: {},
  SavedSeo: {},

  // Post fields
  UpdatedTitle: { value: Schema.String },
  UpdatedSlug: { value: Schema.String },
  UpdatedStatus: { value: Schema.String },
  UpdatedDate: { value: Schema.String },
  UpdatedExcerpt: { value: Schema.String },
  ToggledCategory: { id: Schema.Number, checked: Schema.Boolean },
  ToggledTag: { id: Schema.Number, checked: Schema.Boolean },
  UpdatedTemplate: { value: Schema.String },
  ToggledComments: { checked: Schema.Boolean },
  ToggledPingbacks: { checked: Schema.Boolean },

  // Inline category/tag creation
  ToggledNewCategory: {},
  UpdatedNewCategoryName: { value: Schema.String },
  SubmittedNewCategory: {},
  CreatedCategory: { id: Schema.Number, name: Schema.String },
  UpdatedNewTagName: { value: Schema.String },
  SubmittedNewTag: {},
  CreatedTag: { id: Schema.Number, name: Schema.String },

  // Editor chrome
  ToggledInserter: {},
  UpdatedInserterSearch: { value: Schema.String },
  ToggledOutline: {},
  ToggledInspector: {},
  SwitchedInspectorTab: { tab: Schema.Literals(["post", "block"]) },
  SwitchedEditorMode: { mode: Schema.Literals(["visual", "code"]) },
  UpdatedRawCodeBuffer: { value: Schema.String },

  // Block operations
  SelectedBlock: { id: Schema.NullOr(Schema.String) },
  InsertedBlock: {
    blockType: Schema.String,
    afterId: Schema.optional(Schema.String)
  },
  ReplacedBlockWithType: {
    targetId: Schema.String,
    blockType: Schema.String
  },
  UpdatedBlock: { block: typedJson<EditorBlock>() },
  MovedBlock: { id: Schema.String, direction: Schema.Literals(["up", "down"]) },
  DuplicatedBlock: { id: Schema.String },
  DeletedBlock: { id: Schema.String },
  ClickedUndo: {},
  ClickedRedo: {},

  // Media Picker Modal
  OpenedMediaPicker: { target: MediaPickerTargetSchema },
  ClosedMediaPicker: {},
  PickedMedia: { media: typedJson<WpMediaItem>() },
  ClearedFeaturedMedia: {},

  // Revisions & Save/Publish
  RestoredRevision: { revision: typedJson<WpRevision>() },
  ClickedSave: { targetStatus: Schema.optional(Schema.String) },
  SavedPost: { post: typedJson<WpPost>(), actionLabel: Schema.String },
  FailedAction: { message: Schema.String },
  ClickedBackToList: {}
})

class LoadPostCommand extends Command.Service<LoadPostCommand>()("editor/LoadPost", {
  args: { id: Schema.Number, postType: Schema.String },
  success: BlockEditorMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(({ id, postType }) =>
    wpApi.getPost(id, postType).pipe(
      Effect.match({
        onSuccess: (post) => BlockEditorMessage.LoadedPost({ post }),
        onFailure: (err) => BlockEditorMessage.FailedLoadPost({ message: err.message })
      })
    )
  )
}

class LoadRevisionsCommand extends Command.Service<LoadRevisionsCommand>()("editor/LoadRevisions", {
  args: { id: Schema.Number, postType: Schema.String },
  success: BlockEditorMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(({ id, postType }) =>
    wpApi.listRevisions(postType, id).pipe(
      Effect.match({
        onSuccess: (revisions) => BlockEditorMessage.LoadedRevisions({ revisions: [...revisions] }),
        onFailure: () => BlockEditorMessage.LoadedRevisions({ revisions: [] })
      })
    )
  )
}

class LoadPostSeoCommand extends Command.Service<LoadPostSeoCommand>()("editor/LoadPostSeo", {
  args: { postId: Schema.Number },
  success: BlockEditorMessage,
  mode: "switch"
}) {
  static readonly layer = this.toLayer(({ postId }) =>
    wpApi.getPostSeo(postId).pipe(
      Effect.match({
        onSuccess: (seo) => BlockEditorMessage.LoadedPostSeo({ seo }),
        onFailure: () => BlockEditorMessage.LoadedPostSeo({ seo: {} })
      })
    )
  )
}

class SavePostSeoCommand extends Command.Service<SavePostSeoCommand>()("editor/SavePostSeo", {
  args: { postId: Schema.Number, seo: typedJson<PostSeoMeta>() },
  success: BlockEditorMessage,
  mode: "queue"
}) {
  static readonly layer = this.toLayer(({ postId, seo }) =>
    wpApi.updatePostSeo(postId, seo).pipe(
      Effect.match({
        onSuccess: () => BlockEditorMessage.SavedSeo(),
        onFailure: (err) => BlockEditorMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class SavePostCommand extends Command.Service<SavePostCommand>()("editor/SavePost", {
  args: {
    postId: Schema.NullOr(Schema.Number),
    postType: Schema.String,
    restBase: Schema.optional(Schema.String),
    payload: typedJson<Record<string, unknown>>(),
    actionLabel: Schema.String
  },
  success: BlockEditorMessage,
  mode: "queue",
  invalidates: () => [PostsTag, RevisionsTag, StatusTag]
}) {
  static readonly layer = this.toLayer(({ postId, postType, restBase, payload, actionLabel }) => {
    const req =
      postId !== null
        ? wpApi.updatePost(postType, postId, payload, restBase)
        : wpApi.createPost(postType, payload, restBase)
    return req.pipe(
      Effect.match({
        onSuccess: (post) => BlockEditorMessage.SavedPost({ post, actionLabel }),
        onFailure: (err) => BlockEditorMessage.FailedAction({ message: err.message })
      })
    )
  })
}

class CreateInlineCategoryCommand extends Command.Service<CreateInlineCategoryCommand>()(
  "editor/CreateCategory",
  {
    args: { name: Schema.String },
    success: BlockEditorMessage,
    mode: "queue",
    invalidates: () => [TermsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ name }) =>
    wpApi.createTerm("category", { name: name.trim() }).pipe(
      Effect.match({
        onSuccess: (term) => BlockEditorMessage.CreatedCategory({ id: term.id, name: term.name }),
        onFailure: (err) => BlockEditorMessage.FailedAction({ message: err.message })
      })
    )
  )
}

class CreateInlineTagCommand extends Command.Service<CreateInlineTagCommand>()(
  "editor/CreateTag",
  {
    args: { name: Schema.String },
    success: BlockEditorMessage,
    mode: "queue",
    invalidates: () => [TermsTag, StatusTag]
  }
) {
  static readonly layer = this.toLayer(({ name }) =>
    wpApi.createTerm("post_tag", { name: name.trim() }).pipe(
      Effect.match({
        onSuccess: (term) => BlockEditorMessage.CreatedTag({ id: term.id, name: term.name }),
        onFailure: (err) => BlockEditorMessage.FailedAction({ message: err.message })
      })
    )
  )
}

const COLOR_SWATCHES = [
  { label: "Default", value: "" },
  { label: "Ink", value: "#111111" },
  { label: "Slate", value: "#50575e" },
  { label: "WP Blue", value: "#2271b1" },
  { label: "Forest", value: "#1f6f43" },
  { label: "Amber", value: "#b45309" },
  { label: "Crimson", value: "#b91c1c" },
  { label: "Soft Cream", value: "#f6f5f0" },
  { label: "Soft Blue", value: "#eef5fc" }
] as const

function cloneBlockWithNewId(block: EditorBlock): EditorBlock {
  return { ...block, id: nextBlockId(block.type) }
}

function pushUndo(
  stack: ReadonlyArray<ReadonlyArray<EditorBlock>>,
  current: ReadonlyArray<EditorBlock>
): Array<Array<EditorBlock>> {
  const next = [...stack.map((s) => [...s]), [...current]]
  return next.length > 40 ? next.slice(next.length - 40) : next
}

function matchFieldGroupsForEditor(
  registry: AcfRegistry | null | undefined,
  postType: string,
  pageTemplate?: string
): ReadonlyArray<AcfFieldGroupDef> {
  if (!registry || registry.fieldGroups.length === 0) return []
  const normalizedTpl = (pageTemplate || "default").replace(/\.html$/i, "") || "default"
  return registry.fieldGroups.filter((group) => {
    if (!group.active) return false
    if (group.locationRules.length === 0) return true
    return group.locationRules.every((rule) => {
      const actual = rule.param === "post_type" ? postType : normalizedTpl
      return rule.operator === "==" ? actual === rule.value : actual !== rule.value
    })
  })
}

const BlockEditorPageBase = Html.component({
  name: "BlockEditorPage",
  props: BlockEditorPageProps,
  model: BlockEditorModel,
  message: BlockEditorMessage,
  queries: {
    categories: {
      query: TermsListQuery,
      args: () => ({ taxonomy: "category" as const })
    },
    tags: {
      query: TermsListQuery,
      args: () => ({ taxonomy: "post_tag" as const })
    },
    acfRegistry: {
      query: AcfRegistryQuery,
      args: () => ({})
    }
  }
}).make({
  init: ($) => {
    const initialBlock = createEmptyBlock("paragraph")
    const baseModel = {
      loadedPostId: $.props.postId ?? null,
      postType: $.props.postType,
      loading: $.props.postId !== undefined,
      saving: false,
      dirty: false,
      title: "",
      slug: "",
      status: "draft",
      date: "",
      excerpt: "",
      categories: [] as number[],
      tags: [] as number[],
      featuredMediaId: 0,
      featuredMediaUrl: "",
      template: "",
      commentStatus: "open" as const,
      pingStatus: "open" as const,
      permalink: "",
      acfValues: {} as Record<string, unknown>,
      seoTitle: "",
      seoDescription: "",
      seoOgImage: "",
      seoCanonicalUrl: "",
      seoNoindex: false,
      seoDirty: false,
      savingSeo: false,
      blocks: [initialBlock],
      undoStack: [] as Array<Array<EditorBlock>>,
      redoStack: [] as Array<Array<EditorBlock>>,
      selectedBlockId: initialBlock.id as string | null,
      editorMode: "visual" as const,
      rawCodeBuffer: "",
      inserterOpen: false,
      inserterSearch: "",
      outlineOpen: false,
      inspectorOpen: true,
      inspectorTab: "post" as const,
      newCategoryOpen: false,
      newCategoryName: "",
      creatingCategory: false,
      newTagName: "",
      revisions: [] as WpRevision[],
      mediaPickerTarget: null
    }
    if ($.props.postId !== undefined) {
      return $.set(baseModel)
        .run(LoadPostCommand.make({ id: $.props.postId, postType: $.props.postType }))
        .run(LoadPostSeoCommand.make({ postId: $.props.postId }))
    }
    return baseModel
  },

  update: {
    LoadedPost: ($, { post }) => {
      const parsed = parseGutenbergContent(extractRendered(post.content))
      const blocks = parsed.length > 0 ? [...parsed] : [createEmptyBlock("paragraph")]
      const resolvedType = post.type || $.model.postType || "post"
      return $.evolve({
        loadedPostId: post.id,
        postType: resolvedType,
        loading: false,
        dirty: false,
        title: extractDisplayText(post.title),
        slug: post.slug || "",
        status: post.status || "draft",
        date: post.date || "",
        excerpt: extractDisplayText(post.excerpt),
        categories: [...(post.categories ?? [])],
        tags: [...(post.tags ?? [])],
        featuredMediaId: post.featured_media || 0,
        template: post.template || "",
        commentStatus: post.comment_status === "closed" ? ("closed" as const) : ("open" as const),
        pingStatus: post.ping_status === "closed" ? ("closed" as const) : ("open" as const),
        permalink: post.link || "",
        acfValues: post.acf && typeof post.acf === "object" ? { ...post.acf } : {},
        blocks,
        selectedBlockId: blocks[0]?.id ?? null,
        rawCodeBuffer: serializeGutenbergBlocks(blocks)
      }).run(LoadRevisionsCommand.make({ id: post.id, postType: resolvedType }))
    },

    FailedLoadPost: ($, { message }) =>
      $.evolve({ loading: false }).send(ToastProvider, toastError(message)),

    LoadedRevisions: ($, { revisions }) => $.evolve({ revisions: [...revisions] }),
    LoadedFeaturedMedia: ($, { url }) => $.evolve({ featuredMediaUrl: url }),
    LoadedPostSeo: ($, { seo }) =>
      $.evolve({
        seoTitle: seo.seoTitle ?? "",
        seoDescription: seo.seoDescription ?? "",
        seoOgImage: seo.ogImage ?? "",
        seoCanonicalUrl: seo.canonicalUrl ?? "",
        seoNoindex: seo.noindex === true,
        seoDirty: false
      }),
    UpdatedAcfField: ($, { name, value }) =>
      $.evolve({
        acfValues: { ...$.model.acfValues, [name]: value },
        dirty: true
      }),
    UpdatedSeoField: ($, { field, value }) =>
      $.evolve({
        [field]: value,
        seoDirty: true,
        dirty: true
      }),
    ToggledSeoNoindex: ($, { checked }) =>
      $.evolve({ seoNoindex: checked, seoDirty: true, dirty: true }),
    ClickedSaveSeo: ($) => {
      if ($.model.loadedPostId === null || $.model.savingSeo) return $.model
      return $.evolve({ savingSeo: true }).run(
        SavePostSeoCommand.make({
          postId: $.model.loadedPostId,
          seo: {
            seoTitle: $.model.seoTitle.trim() || null,
            seoDescription: $.model.seoDescription.trim() || null,
            ogImage: $.model.seoOgImage.trim() || null,
            canonicalUrl: $.model.seoCanonicalUrl.trim() || null,
            noindex: $.model.seoNoindex
          }
        })
      )
    },
    SavedSeo: ($) =>
      $.evolve({ savingSeo: false, seoDirty: false }).send(
        ToastProvider,
        toastSuccess("SEO settings saved.")
      ),

    UpdatedTitle: ($, { value }) => $.evolve({ title: value, dirty: true }),
    UpdatedSlug: ($, { value }) => $.evolve({ slug: value, dirty: true }),
    UpdatedStatus: ($, { value }) => $.evolve({ status: value, dirty: true }),
    UpdatedDate: ($, { value }) => $.evolve({ date: value, dirty: true }),
    UpdatedExcerpt: ($, { value }) => $.evolve({ excerpt: value, dirty: true }),
    ToggledCategory: ($, { id, checked }) =>
      $.evolve({
        dirty: true,
        categories: checked
          ? $.model.categories.includes(id)
            ? $.model.categories
            : [...$.model.categories, id]
          : $.model.categories.filter((c) => c !== id)
      }),
    ToggledTag: ($, { id, checked }) =>
      $.evolve({
        dirty: true,
        tags: checked
          ? $.model.tags.includes(id)
            ? $.model.tags
            : [...$.model.tags, id]
          : $.model.tags.filter((t) => t !== id)
      }),
    UpdatedTemplate: ($, { value }) => $.evolve({ template: value, dirty: true }),
    ToggledComments: ($, { checked }) =>
      $.evolve({ commentStatus: checked ? ("open" as const) : ("closed" as const), dirty: true }),
    ToggledPingbacks: ($, { checked }) =>
      $.evolve({ pingStatus: checked ? ("open" as const) : ("closed" as const), dirty: true }),

    ToggledNewCategory: ($) => $.evolve({ newCategoryOpen: (v) => !v }),
    UpdatedNewCategoryName: ($, { value }) => $.evolve({ newCategoryName: value }),
    SubmittedNewCategory: ($) => {
      if (!$.model.newCategoryName.trim() || $.model.creatingCategory) return $.model
      return $.evolve({ creatingCategory: true }).run(
        CreateInlineCategoryCommand.make({ name: $.model.newCategoryName })
      )
    },
    CreatedCategory: ($, { id, name }) =>
      $.evolve({
        creatingCategory: false,
        newCategoryName: "",
        newCategoryOpen: false,
        categories: $.model.categories.includes(id) ? $.model.categories : [...$.model.categories, id],
        dirty: true
      }).send(ToastProvider, toastSuccess(`Category "${name}" added.`)),

    UpdatedNewTagName: ($, { value }) => $.evolve({ newTagName: value }),
    SubmittedNewTag: ($) => {
      if (!$.model.newTagName.trim()) return $.model
      return $.run(CreateInlineTagCommand.make({ name: $.model.newTagName }))
    },
    CreatedTag: ($, { id, name }) =>
      $.evolve({
        newTagName: "",
        tags: $.model.tags.includes(id) ? $.model.tags : [...$.model.tags, id],
        dirty: true
      }).send(ToastProvider, toastSuccess(`Tag "${name}" added.`)),

    ToggledInserter: ($) => $.evolve({ inserterOpen: (v) => !v, outlineOpen: false }),
    UpdatedInserterSearch: ($, { value }) => $.evolve({ inserterSearch: value }),
    ToggledOutline: ($) => $.evolve({ outlineOpen: (v) => !v, inserterOpen: false }),
    ToggledInspector: ($) => $.evolve({ inspectorOpen: (v) => !v }),
    SwitchedInspectorTab: ($, { tab }) => $.evolve({ inspectorTab: tab, inspectorOpen: true }),

    SwitchedEditorMode: ($, { mode }) => {
      if (mode === $.model.editorMode) return $.model
      if (mode === "code") {
        return $.evolve({
          editorMode: "code" as const,
          rawCodeBuffer: serializeGutenbergBlocks($.model.blocks)
        })
      }
      const parsed = parseGutenbergContent($.model.rawCodeBuffer)
      const blocks = parsed.length > 0 ? [...parsed] : [createEmptyBlock("paragraph")]
      return $.evolve({
        editorMode: "visual" as const,
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks,
        selectedBlockId: blocks[0]?.id ?? null,
        dirty: true
      })
    },

    UpdatedRawCodeBuffer: ($, { value }) => $.evolve({ rawCodeBuffer: value, dirty: true }),

    SelectedBlock: ($, { id }) =>
      $.evolve({
        selectedBlockId: id,
        inspectorTab: id !== null ? ("block" as const) : ("post" as const)
      }),

    InsertedBlock: ($, { blockType, afterId }) => {
      const created = createEmptyBlock(blockType as InsertableBlockType)
      const list = [...$.model.blocks]
      const targetId = afterId ?? $.model.selectedBlockId
      const idx = targetId ? list.findIndex((b) => b.id === targetId) : -1
      if (idx >= 0) {
        list.splice(idx + 1, 0, created)
      } else {
        list.push(created)
      }
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: list,
        selectedBlockId: created.id,
        inspectorTab: "block" as const,
        dirty: true
      })
    },

    ReplacedBlockWithType: ($, { targetId, blockType }) => {
      const created = createEmptyBlock(blockType as InsertableBlockType)
      const list = $.model.blocks.map((b) => (b.id === targetId ? created : b))
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: list,
        selectedBlockId: created.id,
        inspectorTab: "block" as const,
        dirty: true
      })
    },

    UpdatedBlock: ($, { block }) => {
      const list = $.model.blocks.map((b) => (b.id === block.id ? block : b))
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: list,
        dirty: true
      })
    },

    MovedBlock: ($, { id, direction }) => {
      const list = [...$.model.blocks]
      const idx = list.findIndex((b) => b.id === id)
      if (idx < 0) return $.model
      const swapIdx = direction === "up" ? idx - 1 : idx + 1
      if (swapIdx < 0 || swapIdx >= list.length) return $.model
      const tmp = list[idx]!
      list[idx] = list[swapIdx]!
      list[swapIdx] = tmp
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: list,
        dirty: true
      })
    },

    DuplicatedBlock: ($, { id }) => {
      const list = [...$.model.blocks]
      const idx = list.findIndex((b) => b.id === id)
      if (idx < 0) return $.model
      const copy = cloneBlockWithNewId(list[idx]!)
      list.splice(idx + 1, 0, copy)
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: list,
        selectedBlockId: copy.id,
        dirty: true
      })
    },

    DeletedBlock: ($, { id }) => {
      const filtered = $.model.blocks.filter((b) => b.id !== id)
      const nextBlocks = filtered.length > 0 ? filtered : [createEmptyBlock("paragraph")]
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: nextBlocks,
        selectedBlockId: nextBlocks[0]?.id ?? null,
        dirty: true
      })
    },

    ClickedUndo: ($) => {
      if ($.model.undoStack.length === 0) return $.model
      const prev = $.model.undoStack[$.model.undoStack.length - 1]!
      const nextUndo = $.model.undoStack.slice(0, -1).map((s) => [...s])
      const nextRedo = [...$.model.redoStack.map((s) => [...s]), [...$.model.blocks]]
      return $.evolve({
        blocks: [...prev],
        undoStack: nextUndo,
        redoStack: nextRedo,
        dirty: true
      })
    },

    ClickedRedo: ($) => {
      if ($.model.redoStack.length === 0) return $.model
      const next = $.model.redoStack[$.model.redoStack.length - 1]!
      const nextRedo = $.model.redoStack.slice(0, -1).map((s) => [...s])
      const nextUndo = [...$.model.undoStack.map((s) => [...s]), [...$.model.blocks]]
      return $.evolve({
        blocks: [...next],
        undoStack: nextUndo,
        redoStack: nextRedo,
        dirty: true
      })
    },

    OpenedMediaPicker: ($, { target }) => $.evolve({ mediaPickerTarget: target }),
    ClosedMediaPicker: ($) => $.evolve({ mediaPickerTarget: null }),
    PickedMedia: ($, { media }) => {
      const target = $.model.mediaPickerTarget
      if (!target) return $.model
      if (target.kind === "featured") {
        return $.evolve({
          mediaPickerTarget: null,
          featuredMediaId: media.id,
          featuredMediaUrl: media.source_url,
          dirty: true
        })
      }
      const nextBlocks = $.model.blocks.map((b) =>
        b.id === target.blockId && b.type === "image"
          ? {
              ...b,
              mediaId: media.id,
              url: media.source_url,
              alt: media.alt_text || extractDisplayText(media.title)
            }
          : b
      )
      return $.evolve({
        mediaPickerTarget: null,
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        blocks: nextBlocks,
        dirty: true
      })
    },
    ClearedFeaturedMedia: ($) =>
      $.evolve({ featuredMediaId: 0, featuredMediaUrl: "", dirty: true }),

    RestoredRevision: ($, { revision }) => {
      const parsed = parseGutenbergContent(extractRendered(revision.content))
      const blocks = parsed.length > 0 ? [...parsed] : [createEmptyBlock("paragraph")]
      return $.evolve({
        undoStack: pushUndo($.model.undoStack, $.model.blocks),
        redoStack: [],
        title: extractDisplayText(revision.title) || $.model.title,
        blocks,
        dirty: true
      }).send(ToastProvider, toastSuccess(`Restored revision #${revision.id}. Click Update to save.`))
    },

    ClickedSave: ($, { targetStatus }) => {
      if ($.model.saving) return $.model
      const finalStatus = targetStatus ?? $.model.status
      const contentHtml =
        $.model.editorMode === "code"
          ? $.model.rawCodeBuffer
          : serializeGutenbergBlocks($.model.blocks)

      const payload: Record<string, unknown> = {
        title: $.model.title.trim() || "(Untitled)",
        content: contentHtml,
        status: finalStatus,
        excerpt: $.model.excerpt,
        comment_status: $.model.commentStatus,
        ping_status: $.model.pingStatus
      }
      if ($.model.slug.trim()) payload.slug = $.model.slug.trim()
      if ($.model.date.trim()) payload.date = $.model.date.trim()
      if ($.model.template.trim()) payload.template = $.model.template.trim()
      if ($.model.featuredMediaId > 0) payload.featured_media = $.model.featuredMediaId
      if ($.model.postType === "post") {
        payload.categories = [...$.model.categories]
        payload.tags = [...$.model.tags]
      }
      if (Object.keys($.model.acfValues).length > 0) {
        payload.acf = { ...$.model.acfValues }
      }

      const cptDef =
        $.queries.acfRegistry._tag === "Success"
          ? $.queries.acfRegistry.value.postTypes.find((t) => t.slug === $.model.postType)
          : undefined

      const actionLabel =
        finalStatus === "publish"
          ? $.model.loadedPostId !== null
            ? "Post updated"
            : "Post published"
          : "Draft saved"

      return $.evolve({ saving: true, status: finalStatus }).run(
        SavePostCommand.make({
          postId: $.model.loadedPostId,
          postType: $.model.postType,
          ...(cptDef?.restBase ? { restBase: cptDef.restBase } : {}),
          payload,
          actionLabel
        })
      )
    },

    SavedPost: ($, { post, actionLabel }) => {
      const wasNew = $.model.loadedPostId === null
      const baseStep = $.evolve({
        saving: false,
        dirty: false,
        loadedPostId: post.id,
        slug: post.slug || $.model.slug,
        status: post.status || $.model.status,
        date: post.date || $.model.date,
        permalink: post.link || $.model.permalink,
        ...(post.acf && typeof post.acf === "object" ? { acfValues: { ...post.acf } } : {})
      })
        .send(SessionProvider, SessionMessage.RequestedRefresh())
        .send(ToastProvider, toastSuccess(`${actionLabel}!`))
        .run(LoadRevisionsCommand.make({ id: post.id, postType: $.model.postType }))

      const afterSeo = $.model.seoDirty
        ? baseStep.run(
            SavePostSeoCommand.make({
              postId: post.id,
              seo: {
                seoTitle: $.model.seoTitle.trim() || null,
                seoDescription: $.model.seoDescription.trim() || null,
                ogImage: $.model.seoOgImage.trim() || null,
                canonicalUrl: $.model.seoCanonicalUrl.trim() || null,
                noindex: $.model.seoNoindex
              }
            })
          )
        : baseStep

      if (wasNew) {
        return afterSeo.run(
          AdminNavigation.PostEdit.replace({
            search: {
              post: String(post.id),
              action: "edit",
              ...($.model.postType !== "post" ? { post_type: $.model.postType } : {})
            }
          }).pipe(Command.asNoop)
        )
      }
      return afterSeo
    },

    FailedAction: ($, { message }) =>
      $.evolve({ saving: false, savingSeo: false, creatingCategory: false }).send(
        ToastProvider,
        toastError(message)
      ),

    ClickedBackToList: ($) =>
      $.run(
        AdminNavigation.EditList.push({
          search: $.model.postType !== "post" ? { post_type: $.model.postType } : {}
        }).pipe(Command.asNoop)
      )
  },

  view: (h, model) => {
    const categories = h.queries.categories._tag === "Success" ? h.queries.categories.value : []
    const tags = h.queries.tags._tag === "Success" ? h.queries.tags.value : []
    const acfRegistry = h.queries.acfRegistry._tag === "Success" ? h.queries.acfRegistry.value : null
    const matchedGroups = matchFieldGroupsForEditor(acfRegistry, model.postType, model.template)
    const cptDef = acfRegistry?.postTypes.find((t) => t.slug === model.postType)
    const selectedBlock = model.blocks.find((b) => b.id === model.selectedBlockId) ?? null
    const stats = computeDocumentStats(model.blocks)
    const isStandardPost = model.postType === "post"
    const isPage = model.postType === "page"
    const entityLabel = isStandardPost ? "Post" : isPage ? "Page" : cptDef?.singularLabel || model.postType

    const filteredCatalog = BLOCK_CATALOG.filter((entry) => {
      const q = model.inserterSearch.trim().toLowerCase()
      if (!q) return true
      return (
        entry.label.toLowerCase().includes(q) ||
        entry.keywords.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
      )
    })

    const renderBlockVisual = (block: EditorBlock, index: number) => {
      const isSelected = block.id === model.selectedBlockId
      const slashQuery =
        block.type === "paragraph" && block.text.startsWith("/")
          ? block.text.slice(1).trim().toLowerCase()
          : null
      const slashMatches =
        slashQuery !== null
          ? BLOCK_CATALOG.filter(
              (c) =>
                c.type !== "paragraph" &&
                (slashQuery.length === 0 ||
                  c.label.toLowerCase().includes(slashQuery) ||
                  c.keywords.toLowerCase().includes(slashQuery))
            ).slice(0, 6)
          : []

      const updateThis = (next: EditorBlock) => BlockEditorMessage.UpdatedBlock({ block: next })

      return h.div
        .key(block.id)
        .on("click", BlockEditorMessage.SelectedBlock({ id: block.id }))
        .class(
          cn(
            "group relative rounded-[2px] border px-3 py-2 transition-colors",
            isSelected
              ? "border-[#2271b1] bg-[#fcfdff] ring-1 ring-[#2271b1]/30"
              : "border-transparent hover:border-[#dcdcde]"
          )
        )
        .children(
          // Floating Block Toolbar when selected
          isSelected &&
            h.div
              .class(
                "mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[#1d2327] bg-white px-2 py-1 text-[12px] shadow-sm"
              )
              .children(
                h.div.class("flex items-center gap-1").children(
                  h.span
                    .class("rounded bg-[#f0f0f1] px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-[#1d2327]")
                    .children(block.type === "opaque" ? block.blockName : block.type),
                  h.button
                    .attrs({ type: "button", title: "Move up" })
                    .prop("disabled", index === 0)
                    .on("click", BlockEditorMessage.MovedBlock({ id: block.id, direction: "up" }))
                    .class("rounded p-1 text-[#1d2327] hover:bg-[#f0f0f1] disabled:opacity-35")
                    .children(Icon(h, ArrowUp, { class: "h-3.5 w-3.5" })),
                  h.button
                    .attrs({
                      type: "button",
                      title: "Move down"
                    })
                    .prop("disabled", index === model.blocks.length - 1)
                    .on("click", BlockEditorMessage.MovedBlock({ id: block.id, direction: "down" }))
                    .class("rounded p-1 text-[#1d2327] hover:bg-[#f0f0f1] disabled:opacity-35")
                    .children(Icon(h, ArrowDown, { class: "h-3.5 w-3.5" })),

                  // Quick inline Heading level selector
                  block.type === "heading" &&
                    h.div.class("ml-1 flex items-center gap-0.5 border-l border-[#dcdcde] pl-1.5").children(
                      ([1, 2, 3, 4, 5, 6] as const).map((lvl) =>
                        h.button
                          .key(String(lvl))
                          .attrs({ type: "button" })
                          .on("click", updateThis({ ...block, level: lvl }))
                          .class(
                            cn(
                              "rounded px-1.5 py-0.5 text-[11px] font-semibold",
                              block.level === lvl
                                ? "bg-[#1d2327] text-white"
                                : "text-[#50575e] hover:bg-[#f0f0f1]"
                            )
                          )
                          .children(`H${lvl}`)
                      )
                    ),

                  // Quick alignment buttons for paragraph/heading/quote
                  (block.type === "paragraph" || block.type === "heading" || block.type === "quote") &&
                    h.div.class("ml-1 flex items-center gap-0.5 border-l border-[#dcdcde] pl-1.5").children(
                      (
                        [
                          { a: "left" as const, icon: AlignLeft },
                          { a: "center" as const, icon: AlignCenter },
                          { a: "right" as const, icon: AlignRight }
                        ] as const
                      ).map(({ a, icon }) =>
                        h.button
                          .key(a)
                          .attrs({ type: "button", title: `Align ${a}` })
                          .on("click", updateThis({ ...block, align: a }))
                          .class(
                            cn(
                              "rounded p-1",
                              block.align === a
                                ? "bg-[#1d2327] text-white"
                                : "text-[#50575e] hover:bg-[#f0f0f1]"
                            )
                          )
                          .children(Icon(h, icon, { class: "h-3.5 w-3.5" }))
                      )
                    )
                ),

                h.div.class("flex items-center gap-1").children(
                  h.button
                    .attrs({ type: "button", title: "Insert paragraph after" })
                    .on(
                      "click",
                      BlockEditorMessage.InsertedBlock({ blockType: "paragraph", afterId: block.id })
                    )
                    .class("rounded p-1 text-[#1d2327] hover:bg-[#f0f0f1]")
                    .children(Icon(h, Plus, { class: "h-3.5 w-3.5" })),
                  h.button
                    .attrs({ type: "button", title: "Duplicate block" })
                    .on("click", BlockEditorMessage.DuplicatedBlock({ id: block.id }))
                    .class("rounded p-1 text-[#1d2327] hover:bg-[#f0f0f1]")
                    .children(Icon(h, Copy, { class: "h-3.5 w-3.5" })),
                  h.button
                    .attrs({ type: "button", title: "Delete block" })
                    .on("click", BlockEditorMessage.DeletedBlock({ id: block.id }))
                    .class("rounded p-1 text-[#d63638] hover:bg-[#fcf0f1]")
                    .children(Icon(h, Trash2, { class: "h-3.5 w-3.5" }))
                )
              ),

          // Block Body Renderer by type
          (() => {
            switch (block.type) {
              case "paragraph":
                return h.div.children(
                  h.textarea
                    .attrs({
                      rows: String(Math.max(2, block.text.split("\n").length)),
                      placeholder: "Type / to choose a block, or start writing…",
                      "data-block-type": "paragraph",
                      style: [
                        block.align ? `text-align:${block.align}` : "",
                        block.textColor ? `color:${block.textColor}` : "",
                        block.backgroundColor ? `background-color:${block.backgroundColor};padding:8px 12px;border-radius:3px` : ""
                      ]
                        .filter(Boolean)
                        .join(";")
                    })
                    .prop("value", block.text)
                    .on("input", ({ value }) => updateThis({ ...block, text: value }))
                    .class("w-full resize-none border-0 bg-transparent text-[17px] leading-[1.7] text-[#1e1e1e] outline-none"),
                  // Inline Slash-Inserter Popover
                  slashMatches.length > 0 &&
                    h.div.class("mt-1.5 rounded border border-[#c3c4c7] bg-white p-1.5 shadow-lg").children(
                      h.div.class("px-2 py-1 text-[11px] font-semibold uppercase text-[#646970]").children(
                        "Slash Inserter — Choose a block"
                      ),
                      h.div.class("grid grid-cols-2 gap-1 sm:grid-cols-3").children(
                        slashMatches.map((entry) =>
                          h.button
                            .key(entry.type)
                            .attrs({ type: "button" })
                            .on(
                              "click",
                              BlockEditorMessage.ReplacedBlockWithType({
                                targetId: block.id,
                                blockType: entry.type
                              })
                            )
                            .class("rounded px-2.5 py-1.5 text-left text-[12.5px] font-medium text-[#1d2327] hover:bg-[#f0f6fc] hover:text-[#2271b1]")
                            .children(entry.label)
                        )
                      )
                    )
                )

              case "heading": {
                const sizeClass =
                  block.level === 1
                    ? "text-[34px] font-bold"
                    : block.level === 2
                      ? "text-[26px] font-bold"
                      : block.level === 3
                        ? "text-[21px] font-semibold"
                        : "text-[18px] font-semibold"
                return h.input
                  .attrs({
                    type: "text",
                    placeholder: `Heading ${block.level}`,
                    "data-block-type": "heading",
                    style: [
                      block.align ? `text-align:${block.align}` : "",
                      block.textColor ? `color:${block.textColor}` : "",
                      block.backgroundColor ? `background-color:${block.backgroundColor};padding:6px 10px` : ""
                    ]
                      .filter(Boolean)
                      .join(";")
                  })
                  .prop("value", block.text)
                  .on("input", ({ value }) => updateThis({ ...block, text: value }))
                  .class(cn("w-full border-0 bg-transparent outline-none", sizeClass))
              }

              case "image":
                return h.div.class("space-y-2").children(
                  block.url
                    ? h.figure.class("m-0 space-y-2").children(
                        h.img
                          .attrs({
                            src: block.url,
                            alt: block.alt || "",
                            style: block.width ? `width:${block.width}` : undefined
                          })
                          .class("max-h-[420px] max-w-full rounded border border-[#dcdcde] object-contain"),
                        h.input
                          .attrs({ type: "text", placeholder: "Add caption…" })
                          .prop("value", block.caption)
                          .on("input", ({ value }) => updateThis({ ...block, caption: value }))
                          .class("w-full border-0 bg-transparent text-center text-[13px] text-[#646970] outline-none")
                      )
                    : h.div.class("flex flex-col items-center justify-center rounded border border-dashed border-[#8c8f94] bg-[#f6f7f7] px-6 py-8 text-center").children(
                        Icon(h, ImageIcon, { class: "mb-2 h-8 w-8 text-[#646970]" }),
                        h.p.class("m-0 text-[14px] font-medium text-[#1d2327]").children("Image"),
                        h.p.class("mt-1 mb-3 text-[12.5px] text-[#646970]").children(
                          "Upload an image, pick one from your Media Library, or paste a URL."
                        ),
                        h.div.class("flex flex-wrap items-center justify-center gap-2").children(
                          h.button
                            .attrs({ type: "button" })
                            .on(
                              "click",
                              BlockEditorMessage.OpenedMediaPicker({
                                target: { kind: "block", blockId: block.id }
                              })
                            )
                            .class(wpStyles.buttonPrimary)
                            .children("Media Library / Upload")
                        )
                      ),
                  h.div.class("flex flex-wrap items-center gap-[8px] pt-[4px]").children(
                    h.input
                      .attrs({ type: "url", placeholder: "Image URL…" })
                      .prop("value", block.url)
                      .on("input", ({ value }) => updateThis({ ...block, url: value }))
                      .class(`${wpStyles.input} flex-1 text-[12.5px]`),
                    h.button
                      .attrs({ type: "button" })
                      .on(
                        "click",
                        BlockEditorMessage.OpenedMediaPicker({
                          target: { kind: "block", blockId: block.id }
                        })
                      )
                      .class(wpStyles.buttonSmall)
                      .children("Replace from Library")
                  )
                )

              case "list":
                return h.div.class("space-y-[6px]").children(
                  h.div.class("flex items-center gap-[8px] text-[12px]").children(
                    h.button
                      .attrs({ type: "button" })
                      .on("click", updateThis({ ...block, ordered: false }))
                      .class(cn(wpStyles.buttonSmall, !block.ordered && "bg-[#f0f6fc] font-semibold"))
                      .children("Bulleted"),
                    h.button
                      .attrs({ type: "button" })
                      .on("click", updateThis({ ...block, ordered: true }))
                      .class(cn(wpStyles.buttonSmall, block.ordered && "bg-[#f0f6fc] font-semibold"))
                      .children("Numbered"),
                    h.button
                      .attrs({ type: "button" })
                      .on("click", updateThis({ ...block, items: [...block.items, ""] }))
                      .class("text-[#2271b1] hover:underline")
                      .children("+ Add item")
                  ),
                  h.div.class("space-y-1 pl-3").children(
                    block.items.map((item, idx) =>
                      h.div.key(String(idx)).class("flex items-center gap-2").children(
                        h.span.class("w-5 text-[13px] text-[#646970]").children(
                          block.ordered ? `${idx + 1}.` : "•"
                        ),
                        h.input
                          .attrs({ type: "text", placeholder: "List item…" })
                          .prop("value", item)
                          .on("input", ({ value }) => {
                            const nextItems = block.items.map((v, i) => (i === idx ? value : v))
                            return updateThis({ ...block, items: nextItems })
                          })
                          .class("flex-1 border-0 border-b border-transparent bg-transparent text-[15px] outline-none focus:border-[#c3c4c7]"),
                        block.items.length > 1 &&
                          h.button
                            .attrs({ type: "button", title: "Remove item" })
                            .on(
                              "click",
                              updateThis({
                                ...block,
                                items: block.items.filter((_, i) => i !== idx)
                              })
                            )
                            .class("text-[#646970] hover:text-[#d63638]")
                            .children(Icon(h, X, { class: "h-3.5 w-3.5" }))
                      )
                    )
                  )
                )

              case "quote":
                return h.blockquote.class("m-0 border-l-4 border-[#1d2327] pl-4 space-y-1.5").children(
                  h.textarea
                    .attrs({ rows: "2", placeholder: "Write quote…", "data-block-type": "quote" })
                    .prop("value", block.text)
                    .on("input", ({ value }) => updateThis({ ...block, text: value }))
                    .class("w-full resize-none border-0 bg-transparent text-[18px] italic leading-relaxed text-[#1d2327] outline-none"),
                  h.input
                    .attrs({ type: "text", placeholder: "Add citation…" })
                    .prop("value", block.citation)
                    .on("input", ({ value }) => updateThis({ ...block, citation: value }))
                    .class("w-full border-0 bg-transparent text-[13px] text-[#646970] outline-none")
                )

              case "code":
                return h.div.class("rounded-[2px] border border-[#dcdcde] bg-[#f6f7f7] p-[12px]").children(
                  h.textarea
                    .attrs({ rows: String(Math.max(3, block.content.split("\n").length)), placeholder: "Write code…" })
                    .prop("value", block.content)
                    .on("input", ({ value }) => updateThis({ ...block, content: value }))
                    .class("w-full resize-y border-0 bg-transparent font-[var(--font-editor-mono)] text-[13px] leading-relaxed text-[#1d2327] outline-none")
                )

              case "columns":
                return h.div.class("grid grid-cols-1 gap-3 md:grid-cols-2").children(
                  block.columns.map((colBlocks, colIdx) => {
                    const firstText =
                      colBlocks[0]?.type === "paragraph" ? colBlocks[0].text : ""
                    return h.div
                      .key(String(colIdx))
                      .class("rounded border border-dashed border-[#c3c4c7] bg-[#fafafa] p-3")
                      .children(
                        h.div.class("mb-1 text-[11px] font-semibold uppercase text-[#646970]").children(
                          `Column ${colIdx + 1}`
                        ),
                        h.textarea
                          .attrs({ rows: "3", placeholder: `Column ${colIdx + 1} content…` })
                          .prop("value", firstText)
                          .on("input", ({ value }) => {
                            const nextCols = block.columns.map((c, ci) =>
                              ci === colIdx
                                ? [
                                    {
                                      type: "paragraph" as const,
                                      id: c[0]?.id ?? nextBlockId("paragraph"),
                                      text: value
                                    }
                                  ]
                                : c
                            )
                            return updateThis({ ...block, columns: nextCols })
                          })
                          .class("w-full resize-none border-0 bg-transparent text-[14px] outline-none")
                      )
                  })
                )

              case "group": {
                const firstInner = block.innerBlocks[0]
                const textVal = firstInner?.type === "paragraph" ? firstInner.text : ""
                return h.div
                  .attr(
                    "style",
                    [
                      block.backgroundColor ? `background-color:${block.backgroundColor}` : "",
                      block.textColor ? `color:${block.textColor}` : ""
                    ]
                      .filter(Boolean)
                      .join(";")
                  )
                  .class("rounded border border-dashed border-[#8c8f94] p-4")
                  .children(
                    h.div.class("mb-1 text-[11px] font-semibold uppercase text-[#646970]").children(
                      `Group (${block.layoutType ?? "constrained"})`
                    ),
                    h.textarea
                      .attrs({ rows: "2", placeholder: "Group container content…" })
                      .prop("value", textVal)
                      .on("input", ({ value }) =>
                        updateThis({
                          ...block,
                          innerBlocks: [
                            {
                              type: "paragraph",
                              id: firstInner?.id ?? nextBlockId("paragraph"),
                              text: value
                            }
                          ]
                        })
                      )
                      .class("w-full resize-none border-0 bg-transparent text-[15px] outline-none")
                  )
              }

              case "buttons":
                return h.div.class("space-y-2").children(
                  h.div.class("flex flex-wrap items-center gap-2").children(
                    block.buttons.map((btn, bIdx) =>
                      h.div.key(btn.id).class("flex items-center gap-1.5 rounded border border-[#c3c4c7] bg-[#f6f7f7] p-1.5").children(
                        h.input
                          .attrs({ type: "text", placeholder: "Button label" })
                          .prop("value", btn.text)
                          .on("input", ({ value }) =>
                            updateThis({
                              ...block,
                              buttons: block.buttons.map((x, i) => (i === bIdx ? { ...x, text: value } : x))
                            })
                          )
                          .class("w-28 rounded bg-[#1d2327] px-2.5 py-1 text-[13px] font-medium text-white outline-none"),
                        h.input
                          .attrs({ type: "url", placeholder: "https://…" })
                          .prop("value", btn.url)
                          .on("input", ({ value }) =>
                            updateThis({
                              ...block,
                              buttons: block.buttons.map((x, i) => (i === bIdx ? { ...x, url: value } : x))
                            })
                          )
                          .class(`${wpStyles.input} w-[160px] text-[12px]`)
                      )
                    ),
                    h.button
                      .attrs({ type: "button" })
                      .on(
                        "click",
                        updateThis({
                          ...block,
                          buttons: [
                            ...block.buttons,
                            { id: nextBlockId("btn"), text: "Action", url: "#" }
                          ]
                        })
                      )
                      .class(wpStyles.buttonSmall)
                      .children("+ Button")
                  )
                )

              case "separator":
                return h.div.class("py-3").children(
                  block.style === "dots"
                    ? h.div.class("text-center tracking-[1.2em] text-[#50575e]").children("···")
                    : h.hr.class(
                        cn(
                          "border-0 border-t-2 border-[#1d2327]",
                          block.style === "wide" ? "w-full" : "mx-auto w-28"
                        )
                      )
                )

              case "spacer":
                return h.div
                  .attr("style", `height:${block.height}px`)
                  .class("flex items-center justify-center rounded border border-dashed border-[#c3c4c7] bg-[#f6f7f7] text-[12px] text-[#646970]")
                  .children(`Spacer (${block.height}px)`)

              case "table":
                return h.div.class("space-y-2 overflow-x-auto").children(
                  h.table.class("w-full border-collapse border border-[#c3c4c7] text-[13px]").children(
                    block.hasHeader &&
                      h.thead.children(
                        h.tr.class("bg-[#f6f7f7]").children(
                          block.headers.map((headerCell, cIdx) =>
                            h.th.key(String(cIdx)).class("border border-[#c3c4c7] p-1").children(
                              h.input
                                .attrs({ type: "text" })
                                .prop("value", headerCell)
                                .on("input", ({ value }) =>
                                  updateThis({
                                    ...block,
                                    headers: block.headers.map((v, i) => (i === cIdx ? value : v))
                                  })
                                )
                                .class("w-full border-0 bg-transparent px-1 font-semibold outline-none")
                            )
                          )
                        )
                      ),
                    h.tbody.children(
                      block.rows.map((row, rIdx) =>
                        h.tr.key(String(rIdx)).children(
                          row.map((cell, cIdx) =>
                            h.td.key(String(cIdx)).class("border border-[#c3c4c7] p-1").children(
                              h.input
                                .attrs({ type: "text" })
                                .prop("value", cell)
                                .on("input", ({ value }) =>
                                  updateThis({
                                    ...block,
                                    rows: block.rows.map((r, ri) =>
                                      ri === rIdx ? r.map((v, ci) => (ci === cIdx ? value : v)) : r
                                    )
                                  })
                                )
                                .class("w-full border-0 bg-transparent px-1 outline-none")
                            )
                          )
                        )
                      )
                    )
                  ),
                  h.div.class("flex items-center gap-[8px] text-[12px]").children(
                    h.button
                      .attrs({ type: "button" })
                      .on(
                        "click",
                        updateThis({
                          ...block,
                          rows: [...block.rows, block.headers.map(() => "")]
                        })
                      )
                      .class(wpStyles.buttonSmall)
                      .children("+ Add Row"),
                    h.button
                      .attrs({ type: "button" })
                      .on(
                        "click",
                        updateThis({
                          ...block,
                          headers: [...block.headers, `Col ${block.headers.length + 1}`],
                          rows: block.rows.map((r) => [...r, ""])
                        })
                      )
                      .class(wpStyles.buttonSmall)
                      .children("+ Add Column")
                  )
                )

              case "html":
                return h.div.class("rounded-[2px] border border-[#c3c4c7] bg-[#f6f7f7] p-[10px]").children(
                  h.div.class("mb-[4px] text-[11px] font-semibold uppercase text-[#646970]").children("Custom HTML"),
                  h.textarea
                    .attrs({ rows: "4" })
                    .prop("value", block.content)
                    .on("input", ({ value }) => updateThis({ ...block, content: value }))
                    .class("w-full resize-y border-0 bg-white p-[8px] font-[var(--font-editor-mono)] text-[12.5px] outline-none")
                )

              case "shortcode":
                return h.div.class("rounded-[2px] border border-[#c3c4c7] bg-[#f6f7f7] p-[10px]").children(
                  h.div.class("mb-[4px] text-[11px] font-semibold uppercase text-[#646970]").children("Shortcode"),
                  h.input
                    .attrs({ type: "text", placeholder: "[shortcode]" })
                    .prop("value", block.text)
                    .on("input", ({ value }) => updateThis({ ...block, text: value }))
                    .class(`${wpStyles.input} font-[var(--font-editor-mono)] text-[13px]`)
                )

              case "opaque":
                return h.div.class("rounded border border-[#c3c4c7] bg-[#f6f7f7] p-3").children(
                  h.div.class("mb-1 flex items-center justify-between text-[12px]").children(
                    h.span.class("font-mono font-semibold text-[#1d2327]").children(block.blockName),
                    h.span.class("text-[#646970]").children("Preserved lossless block")
                  ),
                  h.pre.class("m-0 max-h-32 overflow-auto rounded bg-white p-2 font-mono text-[11.5px] text-[#50575e]").children(
                    block.rawMarkup
                  )
                )
            }
          })()
        )
    }

    return h.div.class("flex h-screen flex-col overflow-hidden bg-white text-[#1e1e1e]").children(
      // Top Gutenberg Editor Header Bar (60px)
      h.header.class("flex h-[60px] shrink-0 items-center justify-between border-b border-[#e0e0e0] bg-white px-3").children(
        h.div.class("flex items-center gap-1.5").children(
          h.button
            .attrs({ type: "button", title: `Back to ${isPage ? "Pages" : "Posts"}`, id: "editor-back-btn" })
            .on("click", BlockEditorMessage.ClickedBackToList())
            .class("flex h-[60px] w-[60px] -ml-[12px] items-center justify-center bg-[#1e1e1e] text-white hover:bg-[#2271b1]")
            .children(RocketGhostMark(h, { class: "h-[28px] w-[28px]", inverted: true })),

          h.button
            .attrs({
              type: "button",
              id: "toggle-block-inserter",
              title: "Toggle block inserter",
              "aria-pressed": model.inserterOpen ? "true" : "false"
            })
            .on("click", BlockEditorMessage.ToggledInserter())
            .class(
              cn(
                "ml-2 flex h-8 w-8 items-center justify-center rounded-[2px] text-white transition-colors",
                model.inserterOpen ? "bg-[#1d2327]" : "bg-[#2271b1] hover:bg-[#135e96]"
              )
            )
            .children(Icon(h, Plus, { class: "h-4.5 w-4.5" })),

          h.button
            .attrs({ type: "button", title: "Undo" })
            .prop("disabled", model.undoStack.length === 0)
            .on("click", BlockEditorMessage.ClickedUndo())
            .class("flex h-8 w-8 items-center justify-center rounded text-[#1e1e1e] hover:bg-[#f0f0f1] disabled:opacity-35")
            .children(Icon(h, Undo2, { class: "h-4 w-4" })),

          h.button
            .attrs({ type: "button", title: "Redo" })
            .prop("disabled", model.redoStack.length === 0)
            .on("click", BlockEditorMessage.ClickedRedo())
            .class("flex h-8 w-8 items-center justify-center rounded text-[#1e1e1e] hover:bg-[#f0f0f1] disabled:opacity-35")
            .children(Icon(h, Redo2, { class: "h-4 w-4" })),

          h.button
            .attrs({ type: "button", title: "Document Overview", "aria-pressed": model.outlineOpen ? "true" : "false" })
            .on("click", BlockEditorMessage.ToggledOutline())
            .class(
              cn(
                "flex h-8 items-center gap-1.5 rounded px-2 text-[12.5px] font-medium",
                model.outlineOpen ? "bg-[#1e1e1e] text-white" : "text-[#1e1e1e] hover:bg-[#f0f0f1]"
              )
            )
            .children(Icon(h, ListTree, { class: "h-4 w-4" })),

          h.button
            .attrs({ type: "button", title: "Toggle Visual / Code Editor" })
            .on(
              "click",
              BlockEditorMessage.SwitchedEditorMode({
                mode: model.editorMode === "visual" ? "code" : "visual"
              })
            )
            .class(
              cn(
                "flex h-8 items-center gap-1.5 rounded px-2.5 text-[12px] font-medium",
                model.editorMode === "code" ? "bg-[#1e1e1e] text-white" : "text-[#50575e] hover:bg-[#f0f0f1]"
              )
            )
            .children(
              Icon(h, model.editorMode === "code" ? FileCode : Code2, { class: "h-4 w-4" }),
              h.span(model.editorMode === "code" ? "Exit Code" : "Code")
            )
        ),

        h.div.class("flex items-center gap-2").children(
          h.button
            .attrs({ type: "button", id: "editor-save-draft" })
            .prop("disabled", model.saving)
            .on("click", BlockEditorMessage.ClickedSave({ targetStatus: "draft" }))
            .class("rounded px-3 py-1.5 text-[13px] font-medium text-[#2271b1] hover:bg-[#f0f6fc] disabled:opacity-50")
            .children(model.saving ? "Saving…" : "Save draft"),

          model.permalink &&
            h.a
              .attrs({ href: model.permalink, target: "_blank", rel: "noopener" })
              .class("inline-flex items-center gap-1 rounded px-2.5 py-1.5 text-[13px] text-[#1e1e1e] no-underline hover:bg-[#f0f0f1]")
              .children(Icon(h, Eye, { class: "h-4 w-4" }), h.span("Preview")),

          h.button
            .attrs({ type: "button", id: "editor-publish-btn" })
            .prop("disabled", model.saving)
            .on("click", BlockEditorMessage.ClickedSave({ targetStatus: "publish" }))
            .class(`${wpStyles.buttonPrimary} px-[16px]`)
            .children(
              model.saving && Icon(h, Loader2, { class: "h-3.5 w-3.5 animate-spin" }),
              h.span(
                model.loadedPostId !== null && model.status === "publish" ? "Update" : "Publish"
              )
            ),

          h.button
            .attrs({ type: "button", title: "Settings Sidebar", "aria-pressed": model.inspectorOpen ? "true" : "false" })
            .on("click", BlockEditorMessage.ToggledInspector())
            .class(
              cn(
                "flex h-8 w-8 items-center justify-center rounded",
                model.inspectorOpen ? "bg-[#1e1e1e] text-white" : "text-[#1e1e1e] hover:bg-[#f0f0f1]"
              )
            )
            .children(Icon(h, PanelRight, { class: "h-4 w-4" }))
        )
      ),

      // Main 3-Pane Editor Body
      h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
        // Left Drawer: Block Inserter OR Document Outline
        model.inserterOpen &&
          h.aside.class("flex w-[300px] shrink-0 flex-col border-r border-[#e0e0e0] bg-white").children(
            h.div.class("border-b border-[#e0e0e0] p-3").children(
              h.div.class("mb-2 flex items-center justify-between").children(
                h.span.class("text-[13px] font-semibold text-[#1d2327]").children("Blocks"),
                h.button
                  .attrs({ type: "button" })
                  .on("click", BlockEditorMessage.ToggledInserter())
                  .class("rounded p-0.5 text-[#646970] hover:bg-[#f0f0f1]")
                  .children(Icon(h, X, { class: "h-4 w-4" }))
              ),
              h.input
                .attrs({ type: "search", placeholder: "Search blocks…" })
                .prop("value", model.inserterSearch)
                .on("input", ({ value }) => BlockEditorMessage.UpdatedInserterSearch({ value }))
                .class(`${wpStyles.input} text-[13px]`)
            ),
            h.div.class("flex-1 overflow-y-auto p-3 space-y-4").children(
              (["Text", "Media", "Design", "Widgets"] as const).map((cat) => {
                const entries = filteredCatalog.filter((e) => e.category === cat)
                if (entries.length === 0) return null
                return h.div.key(cat).children(
                  h.div.class("mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#646970]").children(cat),
                  h.div.class("grid grid-cols-2 gap-1.5").children(
                    entries.map((entry) =>
                      h.button
                        .key(entry.type)
                        .attrs({ type: "button", "data-insert-block": entry.type, title: entry.description })
                        .on("click", BlockEditorMessage.InsertedBlock({ blockType: entry.type }))
                        .class(
                          "flex flex-col items-start rounded border border-[#e0e0e0] bg-[#fafafa] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#1d2327] hover:border-[#2271b1] hover:bg-[#f0f6fc] hover:text-[#2271b1]"
                        )
                        .children(entry.label)
                    )
                  )
                )
              })
            )
          ),

        model.outlineOpen &&
          h.aside.class("flex w-[280px] shrink-0 flex-col border-r border-[#e0e0e0] bg-white").children(
            h.div.class("flex items-center justify-between border-b border-[#e0e0e0] px-4 py-3").children(
              h.span.class("text-[13px] font-semibold text-[#1d2327]").children("Document Overview"),
              h.button
                .attrs({ type: "button" })
                .on("click", BlockEditorMessage.ToggledOutline())
                .class("rounded p-0.5 text-[#646970] hover:bg-[#f0f0f1]")
                .children(Icon(h, X, { class: "h-4 w-4" }))
            ),
            h.div.class("grid grid-cols-3 gap-2 border-b border-[#e0e0e0] bg-[#fafafa] px-4 py-3 text-center").children(
              h.div.children(
                h.div.class("text-[16px] font-semibold text-[#1d2327]").children(String(stats.words)),
                h.div.class("text-[11px] text-[#646970]").children("Words")
              ),
              h.div.children(
                h.div.class("text-[16px] font-semibold text-[#1d2327]").children(String(stats.characters)),
                h.div.class("text-[11px] text-[#646970]").children("Chars")
              ),
              h.div.children(
                h.div.class("text-[16px] font-semibold text-[#1d2327]").children(String(stats.blocks)),
                h.div.class("text-[11px] text-[#646970]").children("Blocks")
              )
            ),
            h.div.class("flex-1 overflow-y-auto p-3 space-y-1").children(
              h.div.class("mb-1.5 text-[11px] font-semibold uppercase text-[#646970]").children("List View"),
              ...model.blocks.map((b, i) =>
                h.button
                  .key(b.id)
                  .attrs({ type: "button" })
                  .on("click", BlockEditorMessage.SelectedBlock({ id: b.id }))
                  .class(
                    cn(
                      "flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[12.5px]",
                      b.id === model.selectedBlockId
                        ? "bg-[#2271b1] text-white"
                        : "text-[#1d2327] hover:bg-[#f0f0f1]"
                    )
                  )
                  .children(
                    h.span.class("capitalize").children(`${i + 1}. ${b.type}`),
                    b.type === "heading" && h.span.class("text-[11px] opacity-80").children(`H${b.level}`)
                  )
              )
            )
          ),

        // Center Canvas (Manrope + Fira Code)
        h.main.class("flex-1 overflow-y-auto bg-white px-[24px] py-[40px]").children(
          model.loading
            ? h.div.class("py-[96px] text-center text-[14px] text-[#646970]").children("Loading editor…")
            : h.div.class(cn(wpStyles.editorCanvas, "mx-auto max-w-[740px] space-y-[16px]")).children(
                // Post Title Input (wrapping textarea like Gutenberg)
                h.textarea
                  .attrs({
                    id: "editor-post-title",
                    rows: String(Math.max(1, Math.ceil((model.title.length || 1) / 36))),
                    placeholder: "Add title"
                  })
                  .prop("value", model.title)
                  .on("input", ({ value }) =>
                    BlockEditorMessage.UpdatedTitle({ value: value.replace(/\r?\n/g, " ") })
                  )
                  .class("w-full resize-none overflow-hidden border-0 bg-transparent text-[36px] leading-[1.2] font-bold text-[#1e1e1e] placeholder:text-[#949494] outline-none"),

                model.editorMode === "code"
                  ? h.div.class("space-y-2").children(
                      h.div.class("text-[12px] font-medium text-[#50575e]").children(
                        "Editing raw Gutenberg Block HTML (<!-- wp:... -->)"
                      ),
                      h.textarea
                        .attrs({ rows: "22", id: "editor-code-textarea" })
                        .prop("value", model.rawCodeBuffer)
                        .on("input", ({ value }) => BlockEditorMessage.UpdatedRawCodeBuffer({ value }))
                        .class("w-full rounded border border-[#8c8f94] bg-[#fafafa] p-4 font-mono text-[13px] leading-relaxed text-[#1d2327] outline-none")
                    )
                  : h.div.class("space-y-2.5").children(
                      ...model.blocks.map((block, idx) => renderBlockVisual(block, idx)),
                      // Quick bottom block appender
                      h.div.class("flex flex-wrap items-center gap-[8px] pt-[16px]").children(
                        h.button
                          .attrs({ type: "button", id: "canvas-add-paragraph" })
                          .on("click", BlockEditorMessage.InsertedBlock({ blockType: "paragraph" }))
                          .class(wpStyles.buttonSmall)
                          .children("+ Paragraph"),
                        h.button
                          .attrs({ type: "button", id: "canvas-add-heading" })
                          .on("click", BlockEditorMessage.InsertedBlock({ blockType: "heading" }))
                          .class(wpStyles.buttonSmall)
                          .children("+ Heading"),
                        h.button
                          .attrs({ type: "button", id: "canvas-add-image" })
                          .on("click", BlockEditorMessage.InsertedBlock({ blockType: "image" }))
                          .class(wpStyles.buttonSmall)
                          .children("+ Image"),
                        h.button
                          .attrs({ type: "button", id: "canvas-add-quote" })
                          .on("click", BlockEditorMessage.InsertedBlock({ blockType: "quote" }))
                          .class(wpStyles.buttonSmall)
                          .children("+ Quote"),
                        h.button
                          .attrs({ type: "button", id: "canvas-add-list" })
                          .on("click", BlockEditorMessage.InsertedBlock({ blockType: "list" }))
                          .class(wpStyles.buttonSmall)
                          .children("+ List")
                      )
                    ),

                // Auto-Rendered ACF Field Groups (below canvas, #ui/postbox)
                matchedGroups.length > 0 &&
                  h.div.attr("id", "editor-acf-metaboxes").class("mt-[28px] space-y-[16px] border-t border-[#dcdcde] pt-[20px]").children(
                    ...matchedGroups.map((group) => {
                      const renderAcfControl = (field: AcfFieldDef) => {
                        const rawVal = model.acfValues[field.name]
                        const inputId = `acf-input-${field.name}`

                        if (field.type === "textarea") {
                          return WpTextarea(h, {
                            id: inputId,
                            rows: 3,
                            value: typeof rawVal === "string" ? rawVal : "",
                            onInput: ({ value }) =>
                              BlockEditorMessage.UpdatedAcfField({ name: field.name, value })
                          })
                        }
                        if (field.type === "boolean") {
                          return WpCheckbox(h, {
                            id: inputId,
                            checked: rawVal === true || rawVal === "true" || rawVal === 1,
                            label: field.label,
                            onChange: ({ checked }) =>
                              BlockEditorMessage.UpdatedAcfField({ name: field.name, value: checked })
                          })
                        }
                        if (field.type === "select") {
                          const choiceOpts = Object.entries(field.choices ?? {}).map(([v, lbl]) => ({
                            value: v,
                            label: lbl
                          }))
                          return WpSelect(h, {
                            id: inputId,
                            value: typeof rawVal === "string" ? rawVal : "",
                            onChange: ({ value }) =>
                              BlockEditorMessage.UpdatedAcfField({ name: field.name, value }),
                            class: "w-full",
                            options: [{ value: "", label: "— Select —" }, ...choiceOpts]
                          })
                        }
                        if (field.type === "repeater") {
                          const rows = Array.isArray(rawVal)
                            ? (rawVal as ReadonlyArray<Record<string, unknown>>)
                            : []
                          const subFields = field.subFields ?? []
                          return h.div.class("space-y-[8px]").children(
                            ...rows.map((row, rIdx) =>
                              h.div
                                .key(`rep-${field.name}-${rIdx}`)
                                .class("space-y-[6px] rounded-[2px] border border-[#dcdcde] bg-[#f6f7f7] p-[10px]")
                                .children(
                                  h.div.class("flex items-center justify-between text-[11.5px] font-semibold text-[#50575e]").children(
                                    h.span(`Row ${rIdx + 1}`),
                                    WpButton(h, {
                                      variant: "link",
                                      onPress: BlockEditorMessage.UpdatedAcfField({
                                        name: field.name,
                                        value: rows.filter((_, i) => i !== rIdx)
                                      }),
                                      class: "text-[11.5px] text-[#d63638]"
                                    }).children("Remove")
                                  ),
                                  h.div.class("grid grid-cols-1 gap-[8px] sm:grid-cols-2").children(
                                    ...subFields.map((sf) =>
                                      h.div.key(sf.key).children(
                                        WpFieldLabel(h, { variant: "compact" }).children(sf.label),
                                        WpInput(h, {
                                          type: sf.type === "number" ? "number" : sf.type === "date" ? "date" : "text",
                                          size: "full",
                                          value: row[sf.name] !== undefined && row[sf.name] !== null ? String(row[sf.name]) : "",
                                          onUpdate: ({ value }) => {
                                            const nextRows = rows.map((r, i) =>
                                              i === rIdx ? { ...r, [sf.name]: value } : r
                                            )
                                            return BlockEditorMessage.UpdatedAcfField({
                                              name: field.name,
                                              value: nextRows
                                            })
                                          }
                                        })
                                      )
                                    )
                                  )
                                )
                            ),
                            WpButton(h, {
                              variant: "secondary",
                              size: "sm",
                              onPress: BlockEditorMessage.UpdatedAcfField({
                                name: field.name,
                                value: [...rows, {}]
                              })
                            }).children(Icon(h, Plus, { class: "h-3 w-3" }), h.span(`Add ${field.label} Row`))
                          )
                        }
                        if (field.type === "relationship") {
                          const strVal = Array.isArray(rawVal)
                            ? rawVal.join(", ")
                            : typeof rawVal === "string" || typeof rawVal === "number"
                              ? String(rawVal)
                              : ""
                          return WpInput(h, {
                            id: inputId,
                            type: "text",
                            size: "full",
                            mono: true,
                            placeholder: "Comma-separated Post IDs (e.g. 1, 2)",
                            value: strVal,
                            onUpdate: ({ value }) => {
                              const ids = value
                                .split(",")
                                .map((s) => Number.parseInt(s.trim(), 10))
                                .filter((n) => Number.isFinite(n) && n > 0)
                              return BlockEditorMessage.UpdatedAcfField({
                                name: field.name,
                                value: ids
                              })
                            }
                          })
                        }
                        const htmlType =
                          field.type === "number"
                            ? "number"
                            : field.type === "date"
                              ? "date"
                              : field.type === "email"
                                ? "email"
                                : field.type === "url" || field.type === "image"
                                  ? "url"
                                  : "text"
                        const displayVal =
                          typeof rawVal === "object" && rawVal !== null && "url" in rawVal
                            ? String((rawVal as { url?: unknown }).url ?? "")
                            : rawVal !== undefined && rawVal !== null
                              ? String(rawVal)
                              : ""
                        return WpInput(h, {
                          id: inputId,
                          type: htmlType,
                          size: "full",
                          placeholder: field.type === "image" ? "https://... or Attachment ID" : undefined,
                          value: displayVal,
                          onUpdate: ({ value }) =>
                            BlockEditorMessage.UpdatedAcfField({
                              name: field.name,
                              value: field.type === "number" && value !== "" ? Number(value) : value
                            })
                        })
                      }

                      return WpPostbox(h, {
                        title: group.title,
                        icon: Database,
                        headerAction: WpBadge(h, { tone: "shard" }).children("ACF"),
                        bodyClass: "space-y-[12px] p-[16px]",
                        body: group.fields.map((field) =>
                          h.div
                            .key(field.key)
                            .attr("data-acf-field", field.name)
                            .children(
                              field.type !== "boolean" &&
                                WpFieldLabel(h, { htmlFor: `acf-input-${field.name}` }).children(
                                  field.required ? `${field.label} *` : field.label
                                ),
                              renderAcfControl(field),
                              field.instructions && WpDescription(h).children(field.instructions)
                            )
                        )
                      })
                    })
                  )
              )
        ),

        // Right-Hand Inspector Sidebar (Post/Page + Block)
        model.inspectorOpen &&
          h.aside.class("flex w-[290px] shrink-0 flex-col border-l border-[#e0e0e0] bg-white").children(
            // Inspector Tabs
            h.div.class("flex border-b border-[#e0e0e0]").children(
              h.button
                .attrs({ type: "button" })
                .on("click", BlockEditorMessage.SwitchedInspectorTab({ tab: "post" }))
                .class(
                  cn(
                    "flex-1 py-2.5 text-[13px] font-medium border-b-2",
                    model.inspectorTab === "post"
                      ? "border-[#2271b1] text-[#1d2327]"
                      : "border-transparent text-[#50575e] hover:text-[#1d2327]"
                  )
                )
                .children(entityLabel),
              h.button
                .attrs({ type: "button" })
                .on("click", BlockEditorMessage.SwitchedInspectorTab({ tab: "block" }))
                .class(
                  cn(
                    "flex-1 py-2.5 text-[13px] font-medium border-b-2",
                    model.inspectorTab === "block"
                      ? "border-[#2271b1] text-[#1d2327]"
                      : "border-transparent text-[#50575e] hover:text-[#1d2327]"
                  )
                )
                .children("Block")
            ),

            h.div.class("flex-1 overflow-y-auto divide-y divide-[#e0e0e0] text-[13px]").children(
              model.inspectorTab === "post"
                ? [
                    // Summary: Status, Date, Slug, Template
                    h.div.key("summary").class("p-4 space-y-3").children(
                      h.div.class("font-semibold text-[#1d2327]").children("Summary"),
                      h.label.class("block").children(
                        h.span.class("mb-1 block text-[12px] text-[#50575e]").children("Status"),
                        h.select
                          .prop("value", model.status)
                          .on("change", ({ value }) => BlockEditorMessage.UpdatedStatus({ value }))
                          .class(`${wpStyles.select} w-full text-[12.5px]`)
                          .children(
                            h.option.attrs({ value: "draft" }).children("Draft"),
                            h.option.attrs({ value: "publish" }).children("Published"),
                            h.option.attrs({ value: "pending" }).children("Pending Review"),
                            h.option.attrs({ value: "future" }).children("Scheduled"),
                            h.option.attrs({ value: "private" }).children("Private")
                          )
                      ),
                      h.label.class("block").children(
                        h.span.class("mb-1 block text-[12px] text-[#50575e]").children("URL Slug"),
                        h.input
                          .attrs({ type: "text", placeholder: "auto-generated-from-title" })
                          .prop("value", model.slug)
                          .on("input", ({ value }) => BlockEditorMessage.UpdatedSlug({ value }))
                          .class(`${wpStyles.input} text-[12.5px]`)
                      ),
                      h.label.class("block").children(
                        h.span.class("mb-1 block text-[12px] text-[#50575e]").children("Publish Date"),
                        h.input
                          .attrs({ type: "text", placeholder: "YYYY-MM-DDTHH:MM:SS" })
                          .prop("value", model.date)
                          .on("input", ({ value }) => BlockEditorMessage.UpdatedDate({ value }))
                          .class(`${wpStyles.input} text-[12.5px]`)
                      ),
                      h.label.class("block").children(
                        h.span.class("mb-1 block text-[12px] text-[#50575e]").children("Template"),
                        h.select
                          .prop("value", model.template)
                          .on("change", ({ value }) => BlockEditorMessage.UpdatedTemplate({ value }))
                          .class(`${wpStyles.select} w-full text-[12.5px]`)
                          .children(
                            h.option.attrs({ value: "" }).children("Default template"),
                            h.option.attrs({ value: "page-no-title" }).children("Page (No Title)"),
                            h.option.attrs({ value: "single-with-sidebar" }).children("Single with Sidebar"),
                            h.option.attrs({ value: "blank" }).children("Blank")
                          )
                      )
                    ),

                    // Categories (Posts only)
                    isStandardPost &&
                      h.div.key("categories").class("p-4 space-y-2.5").children(
                        h.div.class("font-semibold text-[#1d2327]").children("Categories"),
                        h.div.class("max-h-36 overflow-y-auto space-y-1").children(
                          categories.map((cat) =>
                            h.label.key(String(cat.id)).class("flex items-center gap-2 text-[12.5px]").children(
                              h.input
                                .attrs({ type: "checkbox" })
                                .prop("checked", model.categories.includes(cat.id))
                                .on("change", ({ checked }) =>
                                  BlockEditorMessage.ToggledCategory({ id: cat.id, checked })
                                ),
                              h.span(cat.name)
                            )
                          )
                        ),
                        h.button
                          .attrs({ type: "button" })
                          .on("click", BlockEditorMessage.ToggledNewCategory())
                          .class("text-[12.5px] font-medium text-[#2271b1] underline")
                          .children("+ Add New Category"),
                        model.newCategoryOpen &&
                          h.div.class("space-y-[8px] pt-[4px]").children(
                            h.input
                              .attrs({ type: "text", placeholder: "New Category Name" })
                              .prop("value", model.newCategoryName)
                              .on("input", ({ value }) => BlockEditorMessage.UpdatedNewCategoryName({ value }))
                              .class(`${wpStyles.input} text-[12.5px]`),
                            h.button
                              .attrs({ type: "button" })
                              .prop("disabled", model.creatingCategory)
                              .on("click", BlockEditorMessage.SubmittedNewCategory())
                              .class(wpStyles.buttonSmall)
                              .children("Add New Category")
                          )
                      ),

                    // Tags (Posts only)
                    isStandardPost &&
                      h.div.key("tags").class("p-4 space-y-2.5").children(
                        h.div.class("font-semibold text-[#1d2327]").children("Tags"),
                        tags.length > 0 &&
                          h.div.class("flex flex-wrap gap-1.5").children(
                            tags.map((t) => {
                              const active = model.tags.includes(t.id)
                              return h.button
                                .key(String(t.id))
                                .attrs({ type: "button" })
                                .on("click", BlockEditorMessage.ToggledTag({ id: t.id, checked: !active }))
                                .class(
                                  cn(
                                    "rounded-full border px-2 py-0.5 text-[11.5px]",
                                    active
                                      ? "border-[#2271b1] bg-[#2271b1] text-white"
                                      : "border-[#c3c4c7] bg-[#f6f7f7] text-[#50575e]"
                                  )
                                )
                                .children(t.name)
                            })
                          ),
                        h.div.class("flex items-center gap-[6px]").children(
                          h.input
                            .attrs({ type: "text", placeholder: "Add new tag…" })
                            .prop("value", model.newTagName)
                            .on("input", ({ value }) => BlockEditorMessage.UpdatedNewTagName({ value }))
                            .class(`${wpStyles.input} text-[12.5px]`),
                          h.button
                            .attrs({ type: "button" })
                            .on("click", BlockEditorMessage.SubmittedNewTag())
                            .class(wpStyles.buttonSmall)
                            .children("Add")
                        )
                      ),

                    // Featured Image
                    h.div.key("featured").class("p-4 space-y-2.5").children(
                      h.div.class("font-semibold text-[#1d2327]").children("Featured image"),
                      model.featuredMediaId > 0
                        ? h.div.class("space-y-2").children(
                            model.featuredMediaUrl &&
                              h.img
                                .attrs({ src: model.featuredMediaUrl, alt: "Featured image" })
                                .class("max-h-36 w-full rounded border border-[#c3c4c7] object-cover"),
                            h.div.class("text-[12px] text-[#646970]").children(
                              `Attachment #${model.featuredMediaId}`
                            ),
                            h.div.class("flex items-center gap-2").children(
                              h.button
                                .attrs({ type: "button" })
                                .on(
                                  "click",
                                  BlockEditorMessage.OpenedMediaPicker({ target: { kind: "featured" } })
                                )
                                .class(wpStyles.buttonSmall)
                                .children("Replace"),
                              h.button
                                .attrs({ type: "button" })
                                .on("click", BlockEditorMessage.ClearedFeaturedMedia())
                                .class("text-[12px] text-[#d63638] hover:underline")
                                .children("Remove")
                            )
                          )
                        : h.button
                            .attrs({ type: "button" })
                            .on(
                              "click",
                              BlockEditorMessage.OpenedMediaPicker({ target: { kind: "featured" } })
                            )
                            .class("w-full rounded border border-dashed border-[#8c8f94] bg-[#f6f7f7] py-6 text-[12.5px] text-[#2271b1] hover:bg-[#f0f6fc]")
                            .children("Set featured image")
                    ),

                    // Excerpt & Discussion
                    h.div.key("excerpt").class("p-4 space-y-2.5").children(
                      h.div.class("font-semibold text-[#1d2327]").children("Excerpt"),
                      h.textarea
                        .attrs({ rows: "3", placeholder: "Write an excerpt (optional)" })
                        .prop("value", model.excerpt)
                        .on("input", ({ value }) => BlockEditorMessage.UpdatedExcerpt({ value }))
                        .class(`${wpStyles.textarea} text-[12.5px]`)
                    ),

                    h.div.key("discussion").class("p-4 space-y-2").children(
                      h.div.class("font-semibold text-[#1d2327]").children("Discussion"),
                      h.label.class("flex items-center gap-2 text-[12.5px]").children(
                        h.input
                          .attrs({ type: "checkbox" })
                          .prop("checked", model.commentStatus === "open")
                          .on("change", ({ checked }) => BlockEditorMessage.ToggledComments({ checked })),
                        h.span("Allow comments")
                      ),
                      h.label.class("flex items-center gap-2 text-[12.5px]").children(
                        h.input
                          .attrs({ type: "checkbox" })
                          .prop("checked", model.pingStatus === "open")
                          .on("change", ({ checked }) => BlockEditorMessage.ToggledPingbacks({ checked })),
                        h.span("Allow pingbacks & trackbacks")
                      )
                    ),

                    // SEO & Social (`_spooky_seo_*`)
                    h.div.key("seo-social").attr("id", "editor-seo-panel").class("p-4 space-y-2.5").children(
                      h.div.class("flex items-center justify-between").children(
                        h.div.class("flex items-center gap-1.5 font-semibold text-[#1d2327]").children(
                          Icon(h, Globe, { class: "h-4 w-4 text-[#2271b1]" }),
                          h.span("SEO & Social")
                        ),
                        WpBadge(h, { tone: "info" }).children("JSON-LD")
                      ),
                      h.div.children(
                        WpFieldLabel(h, { htmlFor: "seo-title-input", variant: "compact" }).children("SEO Title"),
                        WpInput(h, {
                          id: "seo-title-input",
                          type: "text",
                          size: "full",
                          placeholder: "Override <title> & og:title",
                          value: model.seoTitle,
                          onUpdate: ({ value }) =>
                            BlockEditorMessage.UpdatedSeoField({ field: "seoTitle", value }),
                          class: "text-[12.5px]"
                        })
                      ),
                      h.div.children(
                        WpFieldLabel(h, { htmlFor: "seo-description-input", variant: "compact" }).children("Meta Description"),
                        WpTextarea(h, {
                          id: "seo-description-input",
                          rows: 2,
                          placeholder: "Search snippet & og:description",
                          value: model.seoDescription,
                          onInput: ({ value }) =>
                            BlockEditorMessage.UpdatedSeoField({ field: "seoDescription", value }),
                          class: "text-[12.5px]"
                        })
                      ),
                      h.div.children(
                        WpFieldLabel(h, { htmlFor: "seo-og-image-input", variant: "compact" }).children("OG Image URL"),
                        WpInput(h, {
                          id: "seo-og-image-input",
                          type: "url",
                          size: "full",
                          placeholder: "https://.../og.png",
                          value: model.seoOgImage,
                          onUpdate: ({ value }) =>
                            BlockEditorMessage.UpdatedSeoField({ field: "seoOgImage", value }),
                          class: "text-[12.5px]"
                        })
                      ),
                      h.div.children(
                        WpFieldLabel(h, { htmlFor: "seo-canonical-input", variant: "compact" }).children("Canonical URL"),
                        WpInput(h, {
                          id: "seo-canonical-input",
                          type: "url",
                          size: "full",
                          placeholder: "Optional canonical URL",
                          value: model.seoCanonicalUrl,
                          onUpdate: ({ value }) =>
                            BlockEditorMessage.UpdatedSeoField({ field: "seoCanonicalUrl", value }),
                          class: "text-[12.5px]"
                        })
                      ),
                      WpCheckbox(h, {
                        id: "seo-noindex-checkbox",
                        checked: model.seoNoindex,
                        label: "Noindex (hide from search engines)",
                        onChange: ({ checked }) => BlockEditorMessage.ToggledSeoNoindex({ checked }),
                        class: "text-[12.5px]"
                      }),
                      model.loadedPostId !== null &&
                        WpButton(h, {
                          id: "editor-save-seo-btn",
                          variant: "secondary",
                          size: "sm",
                          loading: model.savingSeo,
                          onPress: BlockEditorMessage.ClickedSaveSeo()
                        }).children("Save SEO Meta")
                    ),

                    // Revisions
                    model.revisions.length > 0 &&
                      h.div.key("revisions").class("p-4 space-y-2").children(
                        h.div.class("flex items-center gap-1.5 font-semibold text-[#1d2327]").children(
                          Icon(h, History, { class: "h-4 w-4 text-[#50575e]" }),
                          h.span(`Revisions (${model.revisions.length})`)
                        ),
                        h.div.class("space-y-1.5 max-h-40 overflow-y-auto").children(
                          model.revisions.slice(0, 8).map((rev) =>
                            h.div
                              .key(String(rev.id))
                              .class("flex items-center justify-between rounded border border-[#e0e0e0] px-2.5 py-1.5 text-[12px]")
                              .children(
                                h.span.class("text-[#50575e]").children(
                                  rev.date ? rev.date.slice(0, 16).replace("T", " ") : `#${rev.id}`
                                ),
                                h.button
                                  .attrs({ type: "button" })
                                  .on("click", BlockEditorMessage.RestoredRevision({ revision: rev }))
                                  .class("text-[#2271b1] hover:underline")
                                  .children("Restore")
                              )
                          )
                        )
                      )
                  ]
                : [
                    // Block Settings Inspector (rich Gutenberg controls for EVERY block type)
                    selectedBlock === null
                      ? h.div.key("no-block").class("p-[24px] text-center text-[13px] text-[#646970]").children(
                          "Select a block on the canvas to configure its typography, color, layout, and advanced settings."
                        )
                      : h.div.key(`blk-settings-${selectedBlock.id}`).class("divide-y divide-[#e0e0e0]").children(
                          // Block summary header
                          h.div.class("p-[16px]").children(
                            h.div.class("text-[13px] font-semibold capitalize text-[#1d2327]").children(
                              selectedBlock.type === "opaque"
                                ? selectedBlock.blockName
                                : `${selectedBlock.type} Block`
                            ),
                            h.p.class("mt-[4px] mb-0 text-[12px] leading-[1.4] text-[#646970]").children(
                              BLOCK_CATALOG.find((c) => c.type === selectedBlock.type)?.description ??
                                "Configure typography, color palette, and advanced HTML attributes."
                            )
                          ),

                          // Block-specific quick settings (List / Heading / Image / Separator / Spacer)
                          selectedBlock.type === "list" &&
                            h.div.class("p-[16px] space-y-[10px]").children(
                              h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                                "List Settings"
                              ),
                              h.div.class("flex items-center gap-[6px]").children(
                                h.button
                                  .attrs({ type: "button" })
                                  .on(
                                    "click",
                                    BlockEditorMessage.UpdatedBlock({
                                      block: { ...selectedBlock, ordered: false }
                                    })
                                  )
                                  .class(cn(wpStyles.buttonSmall, "flex-1", !selectedBlock.ordered && "bg-[#f0f6fc] font-semibold"))
                                  .children("Unordered"),
                                h.button
                                  .attrs({ type: "button" })
                                  .on(
                                    "click",
                                    BlockEditorMessage.UpdatedBlock({
                                      block: { ...selectedBlock, ordered: true }
                                    })
                                  )
                                  .class(cn(wpStyles.buttonSmall, "flex-1", selectedBlock.ordered && "bg-[#f0f6fc] font-semibold"))
                                  .children("Ordered")
                              ),
                              h.div.class("text-[12px] text-[#646970]").children(
                                `${selectedBlock.items.length} list item${selectedBlock.items.length === 1 ? "" : "s"}`
                              )
                            ),

                          selectedBlock.type === "heading" &&
                            h.div.class("p-[16px] space-y-[8px]").children(
                              h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                                "Heading Level"
                              ),
                              h.div.class("grid grid-cols-6 gap-[4px]").children(
                                ([1, 2, 3, 4, 5, 6] as const).map((lvl) =>
                                  h.button
                                    .key(`insp-h${lvl}`)
                                    .attrs({ type: "button" })
                                    .on(
                                      "click",
                                      BlockEditorMessage.UpdatedBlock({
                                        block: { ...selectedBlock, level: lvl }
                                      })
                                    )
                                    .class(
                                      cn(
                                        "rounded-[2px] border py-[4px] text-[12px] font-semibold",
                                        selectedBlock.level === lvl
                                          ? "border-[#1d2327] bg-[#1d2327] text-white"
                                          : "border-[#c3c4c7] bg-white text-[#3c434a] hover:border-[#2271b1]"
                                      )
                                    )
                                    .children(`H${lvl}`)
                                )
                              )
                            ),

                          // Alignment controls for alignable blocks
                          (selectedBlock.type === "paragraph" ||
                            selectedBlock.type === "heading" ||
                            selectedBlock.type === "quote" ||
                            selectedBlock.type === "buttons") &&
                            h.div.class("p-[16px] space-y-[8px]").children(
                              h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                                "Alignment"
                              ),
                              h.div.class("grid grid-cols-3 gap-[6px]").children(
                                (["left", "center", "right"] as const).map((a) =>
                                  h.button
                                    .key(`insp-align-${a}`)
                                    .attrs({ type: "button" })
                                    .on(
                                      "click",
                                      BlockEditorMessage.UpdatedBlock({
                                        block: { ...selectedBlock, align: a }
                                      })
                                    )
                                    .class(
                                      cn(
                                        "rounded-[2px] border py-[5px] text-[12px] capitalize",
                                        selectedBlock.align === a
                                          ? "border-[#2271b1] bg-[#f0f6fc] font-semibold text-[#135e96]"
                                          : "border-[#c3c4c7] bg-white text-[#3c434a] hover:border-[#2271b1]"
                                      )
                                    )
                                    .children(a)
                                )
                              )
                            ),

                          // Color Swatches (universal across blocks)
                          h.div.class("p-[16px] space-y-[12px]").children(
                            h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                              "Color"
                            ),
                            h.div.children(
                              h.div.class("mb-[6px] text-[12px] font-medium text-[#50575e]").children("Text"),
                              h.div.class("flex flex-wrap gap-[6px]").children(
                                COLOR_SWATCHES.map((sw) =>
                                  h.button
                                    .key(`tc-${sw.label}`)
                                    .attrs({
                                      type: "button",
                                      title: sw.label,
                                      style: sw.value ? `background-color:${sw.value}` : undefined
                                    })
                                    .on(
                                      "click",
                                      BlockEditorMessage.UpdatedBlock({
                                        block: {
                                          ...selectedBlock,
                                          textColor: sw.value || undefined
                                        }
                                      })
                                    )
                                    .class(
                                      cn(
                                        "h-[24px] w-[24px] rounded-full border border-[#c3c4c7]",
                                        !sw.value && "bg-white",
                                        selectedBlock.textColor === sw.value && "ring-2 ring-[#2271b1] ring-offset-1"
                                      )
                                    )
                                )
                              )
                            ),
                            h.div.children(
                              h.div.class("mb-[6px] text-[12px] font-medium text-[#50575e]").children("Background"),
                              h.div.class("flex flex-wrap gap-[6px]").children(
                                COLOR_SWATCHES.map((sw) =>
                                  h.button
                                    .key(`bg-${sw.label}`)
                                    .attrs({
                                      type: "button",
                                      title: sw.label,
                                      style: sw.value ? `background-color:${sw.value}` : undefined
                                    })
                                    .on(
                                      "click",
                                      BlockEditorMessage.UpdatedBlock({
                                        block: {
                                          ...selectedBlock,
                                          backgroundColor: sw.value || undefined
                                        }
                                      })
                                    )
                                    .class(
                                      cn(
                                        "h-[24px] w-[24px] rounded-full border border-[#c3c4c7]",
                                        !sw.value && "bg-white",
                                        selectedBlock.backgroundColor === sw.value &&
                                          "ring-2 ring-[#2271b1] ring-offset-1"
                                      )
                                    )
                                )
                              )
                            )
                          ),

                          // Typography controls (universal font size + dropCap for paragraph)
                          h.div.class("p-[16px] space-y-[10px]").children(
                            h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                              "Typography"
                            ),
                            h.label.class("block").children(
                              h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("Font Size"),
                              h.select
                                .prop("value", selectedBlock.fontSize ?? "")
                                .on("change", ({ value }) =>
                                  BlockEditorMessage.UpdatedBlock({
                                    block: { ...selectedBlock, fontSize: value || undefined }
                                  })
                                )
                                .class(`${wpStyles.select} w-full text-[12.5px]`)
                                .children(
                                  h.option.attrs({ value: "" }).children("Default"),
                                  h.option.attrs({ value: "small" }).children("Small (S)"),
                                  h.option.attrs({ value: "medium" }).children("Medium (M)"),
                                  h.option.attrs({ value: "large" }).children("Large (L)"),
                                  h.option.attrs({ value: "x-large" }).children("Extra Large (XL)")
                                )
                            ),
                            selectedBlock.type === "paragraph" &&
                              h.label.class("flex items-center gap-[8px] pt-[2px] text-[12.5px]").children(
                                h.input
                                  .attrs({ type: "checkbox" })
                                  .prop("checked", Boolean(selectedBlock.dropCap))
                                  .on("change", ({ checked }) =>
                                    BlockEditorMessage.UpdatedBlock({
                                      block: { ...selectedBlock, dropCap: checked }
                                    })
                                  ),
                                h.span("Drop cap")
                              )
                          ),

                          // Image settings
                          selectedBlock.type === "image" &&
                            h.div.class("p-[16px] space-y-[10px]").children(
                              h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                                "Image Settings"
                              ),
                              h.label.class("block").children(
                                h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("Alternative Text"),
                                h.textarea
                                  .attrs({ rows: "2" })
                                  .prop("value", selectedBlock.alt)
                                  .on("input", ({ value }) =>
                                    BlockEditorMessage.UpdatedBlock({
                                      block: { ...selectedBlock, alt: value }
                                    })
                                  )
                                  .class(`${wpStyles.textarea} text-[12.5px]`)
                              ),
                              h.label.class("block").children(
                                h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("Width (e.g. 600px or 80%)"),
                                h.input
                                  .attrs({ type: "text", placeholder: "auto" })
                                  .prop("value", selectedBlock.width ?? "")
                                  .on("input", ({ value }) =>
                                    BlockEditorMessage.UpdatedBlock({
                                      block: { ...selectedBlock, width: value || undefined }
                                    })
                                  )
                                  .class(`${wpStyles.input} text-[12.5px]`)
                              )
                            ),

                          // Separator style
                          selectedBlock.type === "separator" &&
                            h.div.class("p-[16px]").children(
                              h.label.class("block").children(
                                h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("Style"),
                                h.select
                                  .prop("value", selectedBlock.style)
                                  .on("change", ({ value }) =>
                                    BlockEditorMessage.UpdatedBlock({
                                      block: {
                                        ...selectedBlock,
                                        style:
                                          value === "wide" || value === "dots" ? value : "default"
                                      }
                                    })
                                  )
                                  .class(`${wpStyles.select} w-full text-[12.5px]`)
                                  .children(
                                    h.option.attrs({ value: "default" }).children("Default"),
                                    h.option.attrs({ value: "wide" }).children("Wide Line"),
                                    h.option.attrs({ value: "dots" }).children("Dots")
                                  )
                              )
                            ),

                          // Spacer height
                          selectedBlock.type === "spacer" &&
                            h.div.class("p-[16px]").children(
                              h.label.class("block").children(
                                h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("Height (px)"),
                                h.input
                                  .attrs({ type: "number", min: "8", max: "600" })
                                  .prop("value", String(selectedBlock.height))
                                  .on("input", ({ value }) => {
                                    const n = Number.parseInt(value, 10)
                                    return BlockEditorMessage.UpdatedBlock({
                                      block: {
                                        ...selectedBlock,
                                        height: Number.isFinite(n) && n >= 8 ? n : 64
                                      }
                                    })
                                  })
                                  .class(`${wpStyles.input} text-[12.5px]`)
                              )
                            ),

                          // Advanced (HTML Anchor & Additional CSS Class(es))
                          h.div.class("p-[16px] space-y-[10px]").children(
                            h.div.class("text-[11px] font-semibold uppercase tracking-wide text-[#50575e]").children(
                              "Advanced"
                            ),
                            h.label.class("block").children(
                              h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("HTML anchor"),
                              h.input
                                .attrs({ type: "text", placeholder: "section-id" })
                                .prop("value", selectedBlock.anchor ?? "")
                                .on("input", ({ value }) =>
                                  BlockEditorMessage.UpdatedBlock({
                                    block: { ...selectedBlock, anchor: value || undefined }
                                  })
                                )
                                .class(`${wpStyles.input} font-[var(--font-editor-mono)] text-[12px]`)
                            ),
                            h.label.class("block").children(
                              h.span.class("mb-[4px] block text-[12px] text-[#50575e]").children("Additional CSS class(es)"),
                              h.input
                                .attrs({ type: "text", placeholder: "is-style-default" })
                                .prop("value", selectedBlock.className ?? "")
                                .on("input", ({ value }) =>
                                  BlockEditorMessage.UpdatedBlock({
                                    block: { ...selectedBlock, className: value || undefined }
                                  })
                                )
                                .class(`${wpStyles.input} font-[var(--font-editor-mono)] text-[12px]`)
                            )
                          )
                        )
                  ]
            )
          )
      ),

      // Media Library Picker Modal
      model.mediaPickerTarget !== null &&
        MediaModal(h, {
          key: "editor-media-modal",
          props: {
            open: true,
            title:
              model.mediaPickerTarget.kind === "featured"
                ? "Select Featured Image"
                : "Select or Upload Image",
            selectLabel:
              model.mediaPickerTarget.kind === "featured"
                ? "Set featured image"
                : "Insert image"
          },
          onEmit: {
            Closed: () => BlockEditorMessage.ClosedMediaPicker(),
            SelectedMedia: ({ media }) => BlockEditorMessage.PickedMedia({ media })
          }
        })
    )
  }
})

export const BlockEditorPage = BlockEditorPageBase.pipe(
  Component.provide(
    Layer.mergeAll(
      LoadPostCommand.layer,
      LoadRevisionsCommand.layer,
      LoadPostSeoCommand.layer,
      SavePostSeoCommand.layer,
      SavePostCommand.layer,
      CreateInlineCategoryCommand.layer,
      CreateInlineTagCommand.layer
    )
  )
)

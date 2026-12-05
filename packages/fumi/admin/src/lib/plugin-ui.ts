/**
 * Mirrored Tier-1 WASM Plugin Manifest, Capability, Deterministic `#ui/*` AST,
 * and Admin REST Wire Schemas (1:1 with `src/extensions/plugin-ui-schema.ts`).
 *
 * Zero raw HTML / JS execution from plugins: every `PluginUiScreen` is strictly
 * validated against `PluginUiScreenSchema` before rendering via `#ui/*` primitives.
 */
import type {
  PluginUiBadgeVariant,
  PluginUiFormField as CorePluginUiFormField,
  PluginUiNode as CorePluginUiNode,
  PluginUiScreen as CorePluginUiScreen
} from "@spookysh/core/extensions"
import { Option, Schema } from "effect"

export type {
  CorePluginUiFormField,
  CorePluginUiNode,
  CorePluginUiScreen,
  PluginUiBadgeVariant
}

export const CorePluginUiBadgeVariantSchema = Schema.Literals([
  "neutral",
  "info",
  "ok",
  "warn",
  "danger"
])

export const CorePluginUiFormFieldSchema = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(["text", "textarea", "number", "checkbox", "select"]),
  defaultValue: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
  placeholder: Schema.optional(Schema.String),
  options: Schema.optional(
    Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String }))
  )
})

export const CorePluginUiNodeSchema: Schema.Codec<
  CorePluginUiNode,
  CorePluginUiNode,
  never,
  never
> = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("heading"),
    text: Schema.String,
    level: Schema.optional(Schema.Literals([1, 2, 3]))
  }),
  Schema.Struct({
    kind: Schema.Literal("text"),
    text: Schema.String,
    muted: Schema.optional(Schema.Boolean)
  }),
  Schema.Struct({
    kind: Schema.Literal("badge"),
    label: Schema.String,
    variant: Schema.optional(CorePluginUiBadgeVariantSchema)
  }),
  Schema.Struct({
    kind: Schema.Literal("callout"),
    title: Schema.String,
    message: Schema.String,
    variant: Schema.optional(CorePluginUiBadgeVariantSchema)
  }),
  Schema.Struct({
    kind: Schema.Literal("stat_row"),
    stats: Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String }))
  }),
  Schema.Struct({
    kind: Schema.Literal("key_value"),
    entries: Schema.Array(Schema.Struct({ key: Schema.String, value: Schema.String }))
  }),
  Schema.Struct({
    kind: Schema.Literal("table"),
    columns: Schema.Array(Schema.String),
    rows: Schema.Array(Schema.Array(Schema.String))
  }),
  Schema.Struct({
    kind: Schema.Literal("code"),
    code: Schema.String,
    language: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    kind: Schema.Literal("form"),
    actionId: Schema.String,
    submitLabel: Schema.String,
    fields: Schema.Array(CorePluginUiFormFieldSchema)
  }),
  Schema.Struct({
    kind: Schema.Literal("card"),
    title: Schema.optional(Schema.String),
    children: Schema.Array(
      Schema.suspend(
        (): Schema.Codec<CorePluginUiNode, CorePluginUiNode, never, never> =>
          CorePluginUiNodeSchema
      )
    )
  }),
  Schema.Struct({
    kind: Schema.Literal("stack"),
    direction: Schema.optional(Schema.Literals(["vertical", "horizontal"])),
    children: Schema.Array(
      Schema.suspend(
        (): Schema.Codec<CorePluginUiNode, CorePluginUiNode, never, never> =>
          CorePluginUiNodeSchema
      )
    )
  })
])

export const CorePluginUiScreenSchema: Schema.Codec<
  CorePluginUiScreen,
  CorePluginUiScreen,
  never,
  never
> = Schema.Struct({
  pluginSlug: Schema.String,
  title: Schema.String,
  subtitle: Schema.optional(Schema.String),
  root: CorePluginUiNodeSchema
})

export type PluginCapability =
  | "kv"
  | "filters:the_content"
  | "filters:render_page"
  | "shortcodes"
  | "blocks"
  | "rest"
  | "admin_ui"

export const PLUGIN_CAPABILITIES: ReadonlyArray<PluginCapability> = [
  "kv",
  "filters:the_content",
  "filters:render_page",
  "shortcodes",
  "blocks",
  "rest",
  "admin_ui"
]

export const PluginCapabilitySchema = Schema.Literals([
  "kv",
  "filters:the_content",
  "filters:render_page",
  "shortcodes",
  "blocks",
  "rest",
  "admin_ui"
])

export interface PluginCapabilityInfo {
  readonly capability: PluginCapability
  readonly label: string
  readonly badgeTone: "default" | "info" | "success" | "warning" | "error" | "shard"
  readonly description: string
}

export const PLUGIN_CAPABILITY_INFO: Record<PluginCapability, PluginCapabilityInfo> = {
  kv: {
    capability: "kv",
    label: "Scoped KV Storage",
    badgeTone: "shard",
    description: "Read and write keys inside an isolated Extension Storage namespace scoped exclusively to this plugin."
  },
  "filters:the_content": {
    capability: "filters:the_content",
    label: "Post Content Filter",
    badgeTone: "info",
    description: "Transform rendered post and page body HTML during `the_content` filtering."
  },
  "filters:render_page": {
    capability: "filters:render_page",
    label: "Page HTML Filter",
    badgeTone: "warning",
    description: "Inject or transform full frontend page HTML during `render.pageHtml` (e.g. banners or bars)."
  },
  shortcodes: {
    capability: "shortcodes",
    label: "Shortcodes",
    badgeTone: "info",
    description: "Register and render custom `[shortcode]` tags inside post content."
  },
  blocks: {
    capability: "blocks",
    label: "Dynamic Blocks",
    badgeTone: "info",
    description: "Render dynamic Gutenberg blocks (`<!-- wp:namespace/block -->`) on the frontend."
  },
  rest: {
    capability: "rest",
    label: "REST API Endpoints",
    badgeTone: "warning",
    description: "Expose custom HTTP routes under `/wp-json/<namespace>/*` handled inside the WASM sandbox."
  },
  admin_ui: {
    capability: "admin_ui",
    label: "Admin Settings UI",
    badgeTone: "success",
    description: "Render a declarative, zero-XSS settings screen inside `/wp-admin/plugin.php` using `#ui/*` primitives."
  }
}

export interface PluginFilterHookDecl {
  readonly hook: "the_content" | "render.pageHtml"
  readonly priority?: number | undefined
}

export const PluginFilterHookDeclSchema = Schema.Struct({
  hook: Schema.Literals(["the_content", "render.pageHtml"]),
  priority: Schema.optional(Schema.Number)
})

export interface PluginRestRouteDecl {
  readonly path: string
  readonly methods: ReadonlyArray<string>
}

export const PluginRestRouteDeclSchema = Schema.Struct({
  path: Schema.String,
  methods: Schema.Array(Schema.String)
})

export interface PluginAdminPageDecl {
  readonly id: string
  readonly title: string
  readonly menuLabel: string
}

export const PluginAdminPageDeclSchema = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  menuLabel: Schema.String
})

export interface PluginManifestHooks {
  readonly filters?: ReadonlyArray<PluginFilterHookDecl> | undefined
  readonly shortcodes?: ReadonlyArray<string> | undefined
  readonly blocks?: ReadonlyArray<string> | undefined
  readonly restNamespace?: string | undefined
  readonly restRoutes?: ReadonlyArray<PluginRestRouteDecl> | undefined
  readonly adminPages?: ReadonlyArray<PluginAdminPageDecl> | undefined
}

export const PluginManifestHooksSchema = Schema.Struct({
  filters: Schema.optional(Schema.Array(PluginFilterHookDeclSchema)),
  shortcodes: Schema.optional(Schema.Array(Schema.String)),
  blocks: Schema.optional(Schema.Array(Schema.String)),
  restNamespace: Schema.optional(Schema.String),
  restRoutes: Schema.optional(Schema.Array(PluginRestRouteDeclSchema)),
  adminPages: Schema.optional(Schema.Array(PluginAdminPageDeclSchema))
})

export interface PluginExecutionLimits {
  readonly fuelPerCall: number
  readonly maxMemoryPages: number
}

export const PluginExecutionLimitsSchema = Schema.Struct({
  fuelPerCall: Schema.Number,
  maxMemoryPages: Schema.Number
})

export interface PluginManifest {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly abiVersion: 1
  readonly execution: PluginExecutionLimits
  readonly capabilities: ReadonlyArray<PluginCapability>
  readonly hooks: PluginManifestHooks
}

export const PluginManifestSchema = Schema.Struct({
  slug: Schema.String,
  name: Schema.String,
  version: Schema.String,
  description: Schema.String,
  author: Schema.String,
  abiVersion: Schema.Literal(1),
  execution: PluginExecutionLimitsSchema,
  capabilities: Schema.Array(PluginCapabilitySchema),
  hooks: PluginManifestHooksSchema
})

// ---- Deterministic `#ui/*` Admin UI AST (Zero Raw HTML / Zero JS) ----

export interface PluginFormSelectOption {
  readonly value: string
  readonly label: string
}

export const PluginFormSelectOptionSchema = Schema.Struct({
  value: Schema.String,
  label: Schema.String
})

export type PluginFormField =
  | {
      readonly _tag: "Input"
      readonly name: string
      readonly value: string
      readonly placeholder?: string | undefined
      readonly size?: "regular" | "small" | "full" | undefined
    }
  | {
      readonly _tag: "Textarea"
      readonly name: string
      readonly value: string
      readonly rows?: number | undefined
      readonly placeholder?: string | undefined
    }
  | {
      readonly _tag: "Select"
      readonly name: string
      readonly value: string
      readonly options: ReadonlyArray<PluginFormSelectOption>
    }
  | {
      readonly _tag: "Checkbox"
      readonly name: string
      readonly checked: boolean
      readonly label: string
    }

export const PluginFormFieldSchema = Schema.Union([
  Schema.Struct({
    _tag: Schema.Literal("Input"),
    name: Schema.String,
    value: Schema.String,
    placeholder: Schema.optional(Schema.String),
    size: Schema.optional(Schema.Literals(["regular", "small", "full"]))
  }),
  Schema.Struct({
    _tag: Schema.Literal("Textarea"),
    name: Schema.String,
    value: Schema.String,
    rows: Schema.optional(Schema.Number),
    placeholder: Schema.optional(Schema.String)
  }),
  Schema.Struct({
    _tag: Schema.Literal("Select"),
    name: Schema.String,
    value: Schema.String,
    options: Schema.Array(PluginFormSelectOptionSchema)
  }),
  Schema.Struct({
    _tag: Schema.Literal("Checkbox"),
    name: Schema.String,
    checked: Schema.Boolean,
    label: Schema.String
  })
])

export interface PluginUiFormRow {
  readonly label: string
  readonly description?: string | undefined
  readonly field: PluginFormField
}

export const PluginUiFormRowSchema = Schema.Struct({
  label: Schema.String,
  description: Schema.optional(Schema.String),
  field: PluginFormFieldSchema
})

export interface PluginUiActionButton {
  readonly label: string
  readonly actionId: string
  readonly variant?: "primary" | "secondary" | "danger" | undefined
}

export const PluginUiActionButtonSchema = Schema.Struct({
  label: Schema.String,
  actionId: Schema.String,
  variant: Schema.optional(Schema.Literals(["primary", "secondary", "danger"]))
})

export interface PluginUiListTableRow {
  readonly cells: ReadonlyArray<string>
  readonly action?: {
    readonly label: string
    readonly actionId: string
    readonly tone?: "default" | "danger" | undefined
  } | undefined
}

export const PluginUiListTableRowSchema = Schema.Struct({
  cells: Schema.Array(Schema.String),
  action: Schema.optional(
    Schema.Struct({
      label: Schema.String,
      actionId: Schema.String,
      tone: Schema.optional(Schema.Literals(["default", "danger"]))
    })
  )
})

export interface PluginUiTabItem {
  readonly id: string
  readonly label: string
}

export const PluginUiTabItemSchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String
})

export interface PluginUiStatItem {
  readonly label: string
  readonly value: string
  readonly badge?: string | undefined
}

export const PluginUiStatItemSchema = Schema.Struct({
  label: Schema.String,
  value: Schema.String,
  badge: Schema.optional(Schema.String)
})

export type PluginUiNode =
  | {
      readonly _tag: "PageHeader"
      readonly title: string
      readonly subtitle?: string | undefined
      readonly badge?: string | undefined
      readonly action?: PluginUiActionButton | undefined
    }
  | {
      readonly _tag: "Notice"
      readonly tone: "info" | "success" | "warning" | "error"
      readonly message: string
    }
  | {
      readonly _tag: "Badge"
      readonly tone: "default" | "info" | "success" | "warning" | "error" | "shard"
      readonly label: string
    }
  | {
      readonly _tag: "Postbox"
      readonly title: string
      readonly badge?: string | undefined
      readonly children: ReadonlyArray<PluginUiNode>
    }
  | {
      readonly _tag: "FormTable"
      readonly actionId: string
      readonly submitLabel: string
      readonly rows: ReadonlyArray<PluginUiFormRow>
    }
  | {
      readonly _tag: "ListTable"
      readonly columns: ReadonlyArray<string>
      readonly rows: ReadonlyArray<PluginUiListTableRow>
      readonly emptyText?: string | undefined
    }
  | {
      readonly _tag: "Tabs"
      readonly activeTab: string
      readonly actionId: string
      readonly tabs: ReadonlyArray<PluginUiTabItem>
    }
  | {
      readonly _tag: "StatGrid"
      readonly items: ReadonlyArray<PluginUiStatItem>
    }
  | {
      readonly _tag: "Text"
      readonly text: string
      readonly muted?: boolean | undefined
      readonly code?: boolean | undefined
    }
  | {
      readonly _tag: "ActionRow"
      readonly actions: ReadonlyArray<PluginUiActionButton>
    }

export const PluginUiNodeSchema: Schema.Codec<PluginUiNode, PluginUiNode, never, never> =
  Schema.Union([
    Schema.Struct({
      _tag: Schema.Literal("PageHeader"),
      title: Schema.String,
      subtitle: Schema.optional(Schema.String),
      badge: Schema.optional(Schema.String),
      action: Schema.optional(PluginUiActionButtonSchema)
    }),
    Schema.Struct({
      _tag: Schema.Literal("Notice"),
      tone: Schema.Literals(["info", "success", "warning", "error"]),
      message: Schema.String
    }),
    Schema.Struct({
      _tag: Schema.Literal("Badge"),
      tone: Schema.Literals(["default", "info", "success", "warning", "error", "shard"]),
      label: Schema.String
    }),
    Schema.Struct({
      _tag: Schema.Literal("Postbox"),
      title: Schema.String,
      badge: Schema.optional(Schema.String),
      children: Schema.Array(
        Schema.suspend((): Schema.Codec<PluginUiNode, PluginUiNode, never, never> => PluginUiNodeSchema)
      )
    }),
    Schema.Struct({
      _tag: Schema.Literal("FormTable"),
      actionId: Schema.String,
      submitLabel: Schema.String,
      rows: Schema.Array(PluginUiFormRowSchema)
    }),
    Schema.Struct({
      _tag: Schema.Literal("ListTable"),
      columns: Schema.Array(Schema.String),
      rows: Schema.Array(PluginUiListTableRowSchema),
      emptyText: Schema.optional(Schema.String)
    }),
    Schema.Struct({
      _tag: Schema.Literal("Tabs"),
      activeTab: Schema.String,
      actionId: Schema.String,
      tabs: Schema.Array(PluginUiTabItemSchema)
    }),
    Schema.Struct({
      _tag: Schema.Literal("StatGrid"),
      items: Schema.Array(PluginUiStatItemSchema)
    }),
    Schema.Struct({
      _tag: Schema.Literal("Text"),
      text: Schema.String,
      muted: Schema.optional(Schema.Boolean),
      code: Schema.optional(Schema.Boolean)
    }),
    Schema.Struct({
      _tag: Schema.Literal("ActionRow"),
      actions: Schema.Array(PluginUiActionButtonSchema)
    })
  ])

export interface PluginUiToast {
  readonly tone: "success" | "error" | "info"
  readonly message: string
}

export const PluginUiToastSchema = Schema.Struct({
  tone: Schema.Literals(["success", "error", "info"]),
  message: Schema.String
})

export interface LegacyPluginUiScreen {
  readonly title: string
  readonly nodes: ReadonlyArray<PluginUiNode>
  readonly toast?: PluginUiToast | undefined
}

export const LegacyPluginUiScreenSchema = Schema.Struct({
  title: Schema.String,
  nodes: Schema.Array(PluginUiNodeSchema),
  toast: Schema.optional(PluginUiToastSchema)
})

export type AnyPluginUiScreen = CorePluginUiScreen | LegacyPluginUiScreen
export type PluginUiScreen = AnyPluginUiScreen

export const AnyPluginUiScreenSchema: Schema.Codec<AnyPluginUiScreen, AnyPluginUiScreen, never, never> =
  Schema.Union([CorePluginUiScreenSchema, LegacyPluginUiScreenSchema])
export const PluginUiScreenSchema = AnyPluginUiScreenSchema

export const decodePluginUiScreen = Schema.decodeUnknownOption(AnyPluginUiScreenSchema)
export const decodePluginUiScreenEffect = Schema.decodeUnknownEffect(AnyPluginUiScreenSchema)

export function isCorePluginUiScreen(screen: AnyPluginUiScreen): screen is CorePluginUiScreen {
  return "root" in screen && typeof screen.pluginSlug === "string"
}

/**
 * Extracts initial controlled form state (`Record<string, string | boolean>`)
 * from either a `@spookysh/core/extensions` `PluginUiScreen` (`kind: "form"`)
 * or a legacy `nodes`-based screen (`_tag: "FormTable"`).
 */
export function extractCorePluginFormValues(
  root: CorePluginUiNode
): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {}
  const walk = (node: CorePluginUiNode) => {
    if (node.kind === "form") {
      for (const field of node.fields) {
        if (field.kind === "checkbox") {
          values[field.name] = Boolean(field.defaultValue)
        } else if (field.defaultValue !== undefined) {
          values[field.name] = String(field.defaultValue)
        } else {
          values[field.name] = ""
        }
      }
    } else if (node.kind === "card" || node.kind === "stack") {
      for (const child of node.children) {
        walk(child)
      }
    }
  }
  walk(root)
  return values
}

export function extractLegacyPluginFormValues(
  nodes: ReadonlyArray<PluginUiNode>
): Record<string, string | boolean> {
  const values: Record<string, string | boolean> = {}
  const walk = (list: ReadonlyArray<PluginUiNode>) => {
    for (const node of list) {
      if (node._tag === "FormTable") {
        for (const row of node.rows) {
          const field = row.field
          if (field._tag === "Checkbox") {
            values[field.name] = field.checked
          } else {
            values[field.name] = field.value
          }
        }
      } else if (node._tag === "Postbox") {
        walk(node.children)
      }
    }
  }
  walk(nodes)
  return values
}

export function extractPluginFormValues(
  input: AnyPluginUiScreen | ReadonlyArray<PluginUiNode>
): Record<string, string | boolean> {
  if (Array.isArray(input)) {
    return extractLegacyPluginFormValues(input)
  }
  const screen = input as AnyPluginUiScreen
  return isCorePluginUiScreen(screen)
    ? extractCorePluginFormValues(screen.root)
    : extractLegacyPluginFormValues(screen.nodes)
}

/**
 * Extracts stringified values for submitting to `POST /wp-json/wp-cf/v1/plugins/:slug/action`
 * while preserving booleans as `"true" | "false"` or raw boolean depending on form state.
 */
export function serializePluginActionValues(
  values: Readonly<Record<string, string | boolean>>
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(values)) {
    out[k] = typeof v === "boolean" ? (v ? "true" : "false") : v
  }
  return out
}

// ---- Admin REST Wire Types (`/wp-json/wp-cf/v1/plugins*`) ----

export type InstalledPluginStatus = "active" | "inactive" | "faulted"

export interface InstalledPluginWire {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly status: InstalledPluginStatus
  readonly manifest: PluginManifest
  readonly approvedGrants: ReadonlyArray<PluginCapability>
  readonly wasmBlobKey?: string | undefined
  readonly wasmSha256: string
  readonly walrusBlobId?: string | null | undefined
  readonly packageWalrusBlobId?: string | null | undefined
  readonly wasmBytesLen: number
  readonly faultCount: number
  readonly totalFuelUsed: number
  readonly lastError?: string | null | undefined
  readonly installedAt: string
  readonly updatedAt: string
}

export interface CatalogPluginWire {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly author: string
  readonly manifest: PluginManifest
  readonly wasmBytesLen: number
  readonly walrusBlobId?: string | undefined
  readonly packageWalrusBlobId?: string | undefined
  readonly installed?: boolean | undefined
}

export interface WalrusInstallResponse {
  readonly ok: true
  readonly plugin: InstalledPluginWire
  readonly verifiedBlobId: string
}

export interface PluginsListResponse {
  readonly installed: ReadonlyArray<InstalledPluginWire>
  readonly catalog: ReadonlyArray<CatalogPluginWire>
}

export interface PluginUiResponse {
  readonly screen: PluginUiScreen
  readonly toast?: PluginUiToast | undefined
  readonly fuelUsed: number
  readonly durationMs: number
}

export function formatWasmSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B"
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

export function formatFuel(fuel: number): string {
  if (!Number.isFinite(fuel) || fuel <= 0) return "0"
  if (fuel >= 1_000_000) return `${(fuel / 1_000_000).toFixed(2)}M`
  if (fuel >= 1_000) return `${(fuel / 1_000).toFixed(1)}K`
  return String(Math.round(fuel))
}

export function isValidPluginUiScreen(input: unknown): input is PluginUiScreen {
  return Option.isSome(decodePluginUiScreen(input))
}

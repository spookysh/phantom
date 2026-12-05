import { Schema } from "effect"

export const PluginUiBadgeVariantSchema = Schema.Literals(["neutral", "info", "ok", "warn", "danger"])
export type PluginUiBadgeVariant = typeof PluginUiBadgeVariantSchema.Type

export const PluginUiFormFieldSchema = Schema.Struct({
  name: Schema.String,
  label: Schema.String,
  kind: Schema.Literals(["text", "textarea", "number", "checkbox", "select"]),
  defaultValue: Schema.optional(Schema.Union([Schema.String, Schema.Number, Schema.Boolean])),
  placeholder: Schema.optional(Schema.String),
  options: Schema.optional(Schema.Array(Schema.Struct({ label: Schema.String, value: Schema.String })))
})
export type PluginUiFormField = typeof PluginUiFormFieldSchema.Type

export type PluginUiNode =
  | { readonly kind: "heading"; readonly text: string; readonly level?: 1 | 2 | 3 }
  | { readonly kind: "text"; readonly text: string; readonly muted?: boolean }
  | { readonly kind: "badge"; readonly label: string; readonly variant?: PluginUiBadgeVariant }
  | { readonly kind: "callout"; readonly title: string; readonly message: string; readonly variant?: PluginUiBadgeVariant }
  | { readonly kind: "stat_row"; readonly stats: ReadonlyArray<{ readonly label: string; readonly value: string }> }
  | { readonly kind: "key_value"; readonly entries: ReadonlyArray<{ readonly key: string; readonly value: string }> }
  | { readonly kind: "table"; readonly columns: ReadonlyArray<string>; readonly rows: ReadonlyArray<ReadonlyArray<string>> }
  | { readonly kind: "code"; readonly code: string; readonly language?: string }
  | {
      readonly kind: "form"
      readonly actionId: string
      readonly submitLabel: string
      readonly fields: ReadonlyArray<PluginUiFormField>
    }
  | { readonly kind: "card"; readonly title?: string; readonly children: ReadonlyArray<PluginUiNode> }
  | { readonly kind: "stack"; readonly direction?: "vertical" | "horizontal"; readonly children: ReadonlyArray<PluginUiNode> }

export const PluginUiNodeSchema: Schema.Codec<PluginUiNode> = Schema.suspend(() =>
  Schema.Union([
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
      variant: Schema.optional(PluginUiBadgeVariantSchema)
    }),
    Schema.Struct({
      kind: Schema.Literal("callout"),
      title: Schema.String,
      message: Schema.String,
      variant: Schema.optional(PluginUiBadgeVariantSchema)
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
      fields: Schema.Array(PluginUiFormFieldSchema)
    }),
    Schema.Struct({
      kind: Schema.Literal("card"),
      title: Schema.optional(Schema.String),
      children: Schema.Array(PluginUiNodeSchema)
    }),
    Schema.Struct({
      kind: Schema.Literal("stack"),
      direction: Schema.optional(Schema.Literals(["vertical", "horizontal"])),
      children: Schema.Array(PluginUiNodeSchema)
    })
  ])
)

export const PluginUiScreenSchema = Schema.Struct({
  pluginSlug: Schema.String,
  title: Schema.String,
  subtitle: Schema.optional(Schema.String),
  root: PluginUiNodeSchema
})
export type PluginUiScreen = typeof PluginUiScreenSchema.Type

export interface InstalledWasmPluginManifest {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly walrusBlobId: string | null
  readonly sha256Hex: string
  readonly enabled: boolean
  readonly hooks: ReadonlyArray<string>
  readonly fuelBudget: number
}

export * from "./tier0.ts"
export * from "./tier1.ts"

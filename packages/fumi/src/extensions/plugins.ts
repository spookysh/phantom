/**
 * Tier-1 WASM Plugin Metadata, Declarative `PluginUiScreen` rendering/actions,
 * and Extension KV persistence via `@spookysh/core/ports` (`ExtensionStoragePort`).
 */
import { Effect } from "effect"
import { SqlClient, type SqlError } from "effect/sql"
import type { InstalledWasmPluginManifest, PluginUiNode, PluginUiScreen } from "@spookysh/core/extensions"
import { ExtensionStoragePort, PortError } from "@spookysh/core/ports"
import { isRecord, nowIso, safeJsonParse, sha256Hex, slugify } from "../ports.ts"
import type { FumiHookRegistry } from "./hooks.ts"

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

interface PluginRow {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly walrus_blob_id: string | null
  readonly sha256_hex: string
  readonly enabled: number
  readonly hooks_json: string
  readonly fuel_budget: number
  readonly manifest_json: string
  readonly installed_at: string
  readonly updated_at: string
}

const rowToManifest = (row: PluginRow): InstalledWasmPluginManifest => ({
  slug: row.slug,
  name: row.name,
  version: row.version,
  description: row.description,
  walrusBlobId: row.walrus_blob_id,
  sha256Hex: row.sha256_hex,
  enabled: row.enabled === 1,
  hooks: safeJsonParse<ReadonlyArray<string>>(row.hooks_json, []),
  fuelBudget: Number(row.fuel_budget) || 1_000_000
})

export const listWasmPlugins = (): Effect.Effect<
  ReadonlyArray<InstalledWasmPluginManifest>,
  SqlError.SqlError,
  SqlClient.SqlClient
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PluginRow>`SELECT * FROM fumi_wasm_plugins ORDER BY installed_at ASC`
    return rows.map(rowToManifest)
  })

export const getWasmPlugin = (
  slug: string
): Effect.Effect<InstalledWasmPluginManifest | null, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PluginRow>`SELECT * FROM fumi_wasm_plugins WHERE slug = ${slug} LIMIT 1`
    const row = rows[0]
    return row ? rowToManifest(row) : null
  })

export interface InstallWasmPluginInput {
  readonly slug?: string
  readonly name: string
  readonly version?: string
  readonly description?: string
  readonly walrusBlobId?: string | null
  readonly sha256Hex?: string
  readonly enabled?: boolean
  readonly hooks?: ReadonlyArray<string>
  readonly fuelBudget?: number
  readonly wasmBytes?: Uint8Array
  readonly sealMeta?: Record<string, string>
  readonly manifest?: Record<string, unknown>
}

export const installWasmPlugin = (
  input: InstallWasmPluginInput
): Effect.Effect<
  InstalledWasmPluginManifest,
  SqlError.SqlError | PortError,
  SqlClient.SqlClient | ExtensionStoragePort
> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const extStorage = yield* ExtensionStoragePort
    const slug = slugify(input.slug || input.name, "plugin")

    let shaHex = input.sha256Hex ?? ""
    if (input.wasmBytes && input.wasmBytes.byteLength > 0) {
      if (extStorage.verifyWasmBinary) {
        yield* extStorage.verifyWasmBinary(slug, input.wasmBytes, input.sealMeta ?? {})
      }
      if (!shaHex) {
        shaHex = yield* Effect.promise(() => sha256Hex(input.wasmBytes!))
      }
      yield* extStorage.kvSet(slug, "__binary.wasm", input.wasmBytes)
    } else if (!shaHex) {
      shaHex = yield* Effect.promise(() => sha256Hex(`${slug}:${input.version ?? "1.0.0"}`))
    }

    const now = nowIso()
    const version = input.version ?? "1.0.0"
    const description = input.description ?? ""
    const walrusBlobId = input.walrusBlobId ?? null
    const enabled = input.enabled ? 1 : 0
    const hooks = input.hooks ?? ["fumi:the_content", "fumi:rest_action"]
    const fuelBudget = input.fuelBudget ?? 1_000_000
    const manifestJson = JSON.stringify(input.manifest ?? { slug, name: input.name, version, hooks })

    yield* sql`
      INSERT INTO fumi_wasm_plugins (
        slug, name, version, description, walrus_blob_id, sha256_hex,
        enabled, hooks_json, fuel_budget, manifest_json, installed_at, updated_at
      ) VALUES (
        ${slug}, ${input.name}, ${version}, ${description}, ${walrusBlobId}, ${shaHex},
        ${enabled}, ${JSON.stringify(hooks)}, ${fuelBudget}, ${manifestJson}, ${now}, ${now}
      )
      ON CONFLICT(slug) DO UPDATE SET
        name = excluded.name,
        version = excluded.version,
        description = excluded.description,
        walrus_blob_id = excluded.walrus_blob_id,
        sha256_hex = excluded.sha256_hex,
        enabled = excluded.enabled,
        hooks_json = excluded.hooks_json,
        fuel_budget = excluded.fuel_budget,
        manifest_json = excluded.manifest_json,
        updated_at = excluded.updated_at
    `

    const saved = yield* getWasmPlugin(slug)
    return saved!
  })

export const toggleWasmPlugin = (
  slug: string,
  enabled?: boolean
): Effect.Effect<InstalledWasmPluginManifest | null, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* getWasmPlugin(slug)
    if (!existing) return null
    const nextEnabled = enabled !== undefined ? enabled : !existing.enabled
    const now = nowIso()
    yield* sql`
      UPDATE fumi_wasm_plugins
      SET enabled = ${nextEnabled ? 1 : 0}, updated_at = ${now}
      WHERE slug = ${slug}
    `
    return { ...existing, enabled: nextEnabled }
  })

export const deleteWasmPlugin = (
  slug: string
): Effect.Effect<boolean, SqlError.SqlError, SqlClient.SqlClient> =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient
    const existing = yield* getWasmPlugin(slug)
    if (!existing) return false
    yield* sql`DELETE FROM fumi_wasm_plugins WHERE slug = ${slug}`
    return true
  })

export const readPluginKvJson = (
  slug: string,
  key: string
): Effect.Effect<Record<string, unknown>, PortError, ExtensionStoragePort> =>
  Effect.gen(function* () {
    const extStorage = yield* ExtensionStoragePort
    const raw = yield* extStorage.kvGet(slug, key)
    if (!raw) return {}
    const parsed = safeJsonParse<unknown>(textDecoder.decode(raw), {})
    return isRecord(parsed) ? parsed : {}
  })

export const writePluginKvJson = (
  slug: string,
  key: string,
  value: Record<string, unknown>
): Effect.Effect<void, PortError, ExtensionStoragePort> =>
  Effect.gen(function* () {
    const extStorage = yield* ExtensionStoragePort
    yield* extStorage.kvSet(slug, key, textEncoder.encode(JSON.stringify(value)))
  })

export const renderPluginUiScreen = (
  slug: string
): Effect.Effect<PluginUiScreen | null, SqlError.SqlError | PortError, SqlClient.SqlClient | ExtensionStoragePort> =>
  Effect.gen(function* () {
    const plugin = yield* getWasmPlugin(slug)
    if (!plugin) return null
    const extStorage = yield* ExtensionStoragePort
    const settings = yield* readPluginKvJson(slug, "settings")
    const keys = yield* extStorage.kvList(slug, "", 50)

    const bannerText = typeof settings["bannerText"] === "string" ? settings["bannerText"] : ""
    const mode = typeof settings["mode"] === "string" ? settings["mode"] : "standard"
    const enabledNote = plugin.enabled ? "Active" : "Inactive"

    const kvEntries = Object.entries(settings).map(([k, v]) => ({
      key: k,
      value: typeof v === "string" ? v : JSON.stringify(v)
    }))

    const children: PluginUiNode[] = [
      {
        kind: "stat_row",
        stats: [
          { label: "Status", value: enabledNote },
          { label: "Version", value: plugin.version },
          { label: "Hooks", value: String(plugin.hooks.length) },
          { label: "KV Keys", value: String(keys.length) }
        ]
      },
      {
        kind: "card",
        title: "Plugin Settings",
        children: [
          {
            kind: "form",
            actionId: "save_settings",
            submitLabel: "Save Settings",
            fields: [
              {
                name: "bannerText",
                label: "Banner / Injection Text",
                kind: "text",
                defaultValue: bannerText,
                placeholder: "Optional text rendered by plugin hooks"
              },
              {
                name: "mode",
                label: "Execution Mode",
                kind: "select",
                defaultValue: mode,
                options: [
                  { label: "Standard", value: "standard" },
                  { label: "Strict", value: "strict" }
                ]
              }
            ]
          }
        ]
      }
    ]

    if (kvEntries.length > 0) {
      children.push({
        kind: "card",
        title: "Stored Extension KV",
        children: [{ kind: "key_value", entries: kvEntries }]
      })
    }

    return {
      pluginSlug: plugin.slug,
      title: plugin.name,
      subtitle: plugin.description || `Version ${plugin.version}`,
      root: {
        kind: "stack",
        direction: "vertical",
        children
      }
    }
  })

export const dispatchPluginUiAction = (
  slug: string,
  actionId: string,
  payload: Readonly<Record<string, unknown>>,
  hookRegistry?: FumiHookRegistry
): Effect.Effect<
  { readonly ok: boolean; readonly message: string; readonly data?: Record<string, unknown>; readonly screen: PluginUiScreen } | null,
  SqlError.SqlError | PortError,
  SqlClient.SqlClient | ExtensionStoragePort
> =>
  Effect.gen(function* () {
    const plugin = yield* getWasmPlugin(slug)
    if (!plugin) return null

    if (hookRegistry) {
      const hookResult = yield* Effect.promise(() =>
        hookRegistry.dispatchRestAction({ pluginSlug: slug, actionId, payload })
      )
      if (hookResult.handled) {
        const screen = (yield* renderPluginUiScreen(slug))!
        return {
          ok: hookResult.ok ?? true,
          message: hookResult.message ?? "Action executed.",
          ...(hookResult.data ? { data: hookResult.data } : {}),
          screen
        }
      }
    }

    const extStorage = yield* ExtensionStoragePort

    if (actionId === "save_settings") {
      const current = yield* readPluginKvJson(slug, "settings")
      const next: Record<string, unknown> = { ...current, ...payload }
      yield* writePluginKvJson(slug, "settings", next)
      const screen = (yield* renderPluginUiScreen(slug))!
      return { ok: true, message: "Settings saved.", data: next, screen }
    }

    if (actionId === "kv_set" && typeof payload["key"] === "string") {
      const val =
        typeof payload["value"] === "string"
          ? payload["value"]
          : JSON.stringify(payload["value"] ?? "")
      yield* extStorage.kvSet(slug, payload["key"], textEncoder.encode(val))
      const screen = (yield* renderPluginUiScreen(slug))!
      return { ok: true, message: `Saved key '${payload["key"]}'.`, screen }
    }

    if (actionId === "kv_delete" && typeof payload["key"] === "string") {
      yield* extStorage.kvDelete(slug, payload["key"])
      const screen = (yield* renderPluginUiScreen(slug))!
      return { ok: true, message: `Deleted key '${payload["key"]}'.`, screen }
    }

    // Default: persist action payload into settings
    const current = yield* readPluginKvJson(slug, "settings")
    const next = { ...current, ...payload, _lastAction: actionId }
    yield* writePluginKvJson(slug, "settings", next)
    const screen = (yield* renderPluginUiScreen(slug))!
    return { ok: true, message: `Executed '${actionId}'.`, data: next, screen }
  })

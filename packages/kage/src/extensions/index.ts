import { Effect } from "effect"
import { SqlClient } from "effect/sql"
import type { InstalledWasmPluginManifest } from "@spookysh/core/extensions"
import { ExtensionStoragePort } from "@spookysh/core/ports"
import { nowIso } from "../types.ts"

export type KageHookName = "kage:post_html" | "kage:head_foot" | "kage:webhook_payload"

export interface KagePostHtmlHookContext {
  readonly postId: string
  readonly slug: string
  readonly title: string
  readonly html: string
}

export interface KageHeadFootHookContext {
  readonly path: string
  readonly head: string
  readonly foot: string
}

export interface KageWebhookPayloadHookContext {
  readonly event: string
  readonly payload: Record<string, unknown>
}

export interface KageHookMap {
  readonly "kage:post_html": (ctx: KagePostHtmlHookContext) => string | Promise<string>
  readonly "kage:head_foot": (
    ctx: KageHeadFootHookContext
  ) => { readonly head: string; readonly foot: string } | Promise<{ readonly head: string; readonly foot: string }>
  readonly "kage:webhook_payload": (
    ctx: KageWebhookPayloadHookContext
  ) => Record<string, unknown> | Promise<Record<string, unknown>>
}

interface RegisteredHook<K extends KageHookName> {
  readonly pluginSlug: string
  readonly priority: number
  readonly handler: KageHookMap[K]
}

export class KageHookRegistry {
  private readonly hooks: { [K in KageHookName]: Array<RegisteredHook<K>> } = {
    "kage:post_html": [],
    "kage:head_foot": [],
    "kage:webhook_payload": []
  }

  register<K extends KageHookName>(
    hook: K,
    pluginSlug: string,
    handler: KageHookMap[K],
    priority = 10
  ): void {
    const list = this.hooks[hook]
    list.push({ pluginSlug, priority, handler })
    list.sort((a, b) => a.priority - b.priority)
  }

  unregisterPlugin(pluginSlug: string): void {
    for (const key of Object.keys(this.hooks) as KageHookName[]) {
      const list = this.hooks[key]
      for (let i = list.length - 1; i >= 0; i--) {
        if (list[i]!.pluginSlug === pluginSlug) list.splice(i, 1)
      }
    }
  }

  async runPostHtml(ctx: KagePostHtmlHookContext): Promise<string> {
    let html = ctx.html
    for (const entry of this.hooks["kage:post_html"]) {
      html = await entry.handler({ ...ctx, html })
    }
    return html
  }

  async runHeadFoot(ctx: KageHeadFootHookContext): Promise<{ readonly head: string; readonly foot: string }> {
    let head = ctx.head
    let foot = ctx.foot
    for (const entry of this.hooks["kage:head_foot"]) {
      const next = await entry.handler({ ...ctx, head, foot })
      head = next.head
      foot = next.foot
    }
    return { head, foot }
  }

  async runWebhookPayload(ctx: KageWebhookPayloadHookContext): Promise<Record<string, unknown>> {
    let payload = ctx.payload
    for (const entry of this.hooks["kage:webhook_payload"]) {
      payload = await entry.handler({ ...ctx, payload })
    }
    return payload
  }

  listRegistered(): Record<KageHookName, ReadonlyArray<string>> {
    return {
      "kage:post_html": this.hooks["kage:post_html"].map((h) => h.pluginSlug),
      "kage:head_foot": this.hooks["kage:head_foot"].map((h) => h.pluginSlug),
      "kage:webhook_payload": this.hooks["kage:webhook_payload"].map((h) => h.pluginSlug)
    }
  }
}

interface PluginDbRow {
  readonly slug: string
  readonly name: string
  readonly version: string
  readonly description: string
  readonly walrus_blob_id: string | null
  readonly sha256_hex: string
  readonly enabled: number
  readonly hooks_json: string
  readonly fuel_budget: number
}

const rowToManifest = (r: PluginDbRow): InstalledWasmPluginManifest => {
  let hooks: string[] = []
  try {
    const parsed = JSON.parse(r.hooks_json)
    if (Array.isArray(parsed)) hooks = parsed.map(String)
  } catch {
    hooks = []
  }
  return {
    slug: r.slug,
    name: r.name,
    version: r.version,
    description: r.description,
    walrusBlobId: r.walrus_blob_id,
    sha256Hex: r.sha256_hex,
    enabled: r.enabled === 1,
    hooks,
    fuelBudget: r.fuel_budget
  }
}

export const listInstalledPlugins = () =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const rows = yield* sql<PluginDbRow>`SELECT * FROM kage_wasm_plugins ORDER BY slug ASC`
    return rows.map(rowToManifest)
  })

export const upsertInstalledPlugin = (manifest: InstalledWasmPluginManifest) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    const now = nowIso()
    yield* sql`
      INSERT INTO kage_wasm_plugins (
        slug, name, version, description, walrus_blob_id, sha256_hex, enabled, hooks_json, fuel_budget, created_at, updated_at
      )
      VALUES (
        ${manifest.slug}, ${manifest.name}, ${manifest.version}, ${manifest.description},
        ${manifest.walrusBlobId}, ${manifest.sha256Hex}, ${manifest.enabled ? 1 : 0},
        ${JSON.stringify(manifest.hooks)}, ${manifest.fuelBudget}, ${now}, ${now}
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
        updated_at = excluded.updated_at
    `
    return manifest
  })

export const deleteInstalledPlugin = (slug: string) =>
  Effect.gen(function*() {
    const sql = yield* SqlClient.SqlClient
    yield* sql`DELETE FROM kage_wasm_plugins WHERE slug = ${slug}`
  })

export const getPluginKvText = (pluginSlug: string, key: string) =>
  Effect.gen(function*() {
    const ext = yield* ExtensionStoragePort
    const raw = yield* ext.kvGet(pluginSlug, key)
    return raw ? new TextDecoder().decode(raw) : null
  })

export const setPluginKvText = (pluginSlug: string, key: string, value: string) =>
  Effect.gen(function*() {
    const ext = yield* ExtensionStoragePort
    yield* ext.kvSet(pluginSlug, key, new TextEncoder().encode(value))
  })

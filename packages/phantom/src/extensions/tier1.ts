import { Data, Effect, Schema } from "effect"
import { ExtensionStoragePort, PortError } from "../ports/index.ts"
import {
  loadPhantomWasm,
  type WasmPluginExecutionResult,
  type WasmPluginValidationInfo
} from "../wasm/phantom.ts"
import { PluginUiScreenSchema, type InstalledWasmPluginManifest, type PluginUiScreen } from "./schema.ts"

export class WasmPluginError extends Data.TaggedError("WasmPluginError")<{
  readonly pluginSlug: string
  readonly stage: "VERIFY" | "VALIDATE" | "EXECUTE" | "UI_SCHEMA"
  readonly message: string
}> {}

export interface Tier1ExecutionOptions {
  readonly fuelLimit?: number
  readonly maxMemoryPages?: number
  readonly allowKv?: boolean
  readonly kvPrefix?: string
  readonly maxKvKeys?: number
  readonly sealMeta?: Record<string, string>
  readonly ed25519?: {
    readonly publicKey: Uint8Array
    readonly signature: Uint8Array
  }
}

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

/**
 * Computes the Walrus Reed-Solomon content-addressed Blob ID (43-char base64url)
 * for a Tier-1 WASM plugin binary.
 */
export function computePluginWalrusBlobId(
  wasmBytes: Uint8Array,
  nShards = 1000
): Effect.Effect<string, WasmPluginError> {
  return Effect.tryPromise({
    try: async () => {
      const wasm = await loadPhantomWasm()
      return wasm.walrusBlobId(wasmBytes, nShards)
    },
    catch: (err) =>
      new WasmPluginError({
        pluginSlug: "walrus",
        stage: "VALIDATE",
        message: `Failed to compute Walrus Blob ID: ${String(err)}`
      })
  })
}

/**
 * Validates a Tier-1 WASM plugin binary against ABI v1 rules (`phantom-ext-host`),
 * optional Ed25519 signature verification, and optional host `ExtensionStoragePort.verifyWasmBinary`.
 */
export function validateTier1Plugin(
  pluginSlug: string,
  wasmBytes: Uint8Array,
  opts?: {
    readonly sealMeta?: Record<string, string>
    readonly ed25519?: { readonly publicKey: Uint8Array; readonly signature: Uint8Array }
  }
): Effect.Effect<WasmPluginValidationInfo, WasmPluginError | PortError, ExtensionStoragePort> {
  return Effect.gen(function* () {
    const storage = yield* ExtensionStoragePort
    if (storage.verifyWasmBinary) {
      yield* storage.verifyWasmBinary(pluginSlug, wasmBytes, opts?.sealMeta ?? {})
    }

    const wasm = yield* Effect.tryPromise({
      try: () => loadPhantomWasm(),
      catch: (err) =>
        new WasmPluginError({
          pluginSlug,
          stage: "VALIDATE",
          message: `Failed to load WASM plugin host: ${String(err)}`
        })
    })

    if (opts?.ed25519) {
      yield* Effect.try({
        try: () => wasm.wasmPluginVerifyEd25519(opts.ed25519!.publicKey, wasmBytes, opts.ed25519!.signature),
        catch: (err) =>
          new WasmPluginError({
            pluginSlug,
            stage: "VERIFY",
            message: `Ed25519 signature verification failed: ${String(err)}`
          })
      })
    }

    return yield* Effect.try({
      try: () => wasm.wasmPluginValidate(wasmBytes),
      catch: (err) =>
        new WasmPluginError({
          pluginSlug,
          stage: "VALIDATE",
          message: `Plugin ABI validation failed: ${String(err)}`
        })
    })
  })
}

function loadPluginKvSnapshot(
  pluginSlug: string,
  opts?: Tier1ExecutionOptions
): Effect.Effect<Record<string, string>, PortError, ExtensionStoragePort> {
  return Effect.gen(function* () {
    if (!opts?.allowKv) return {}
    const storage = yield* ExtensionStoragePort
    const keys = yield* storage.kvList(pluginSlug, opts.kvPrefix ?? "", opts.maxKvKeys ?? 128)
    const snapshot: Record<string, string> = {}
    for (const key of keys) {
      const raw = yield* storage.kvGet(pluginSlug, key)
      if (raw !== null) {
        snapshot[key] = textDecoder.decode(raw)
      }
    }
    return snapshot
  })
}

function flushPluginKvOps(
  pluginSlug: string,
  result: WasmPluginExecutionResult
): Effect.Effect<void, PortError, ExtensionStoragePort> {
  return Effect.gen(function* () {
    if (result.kvOps.length === 0) return
    const storage = yield* ExtensionStoragePort
    for (const op of result.kvOps) {
      if (op.op === "put" && op.value !== undefined) {
        yield* storage.kvSet(pluginSlug, op.key, textEncoder.encode(op.value))
      } else if (op.op === "delete") {
        yield* storage.kvDelete(pluginSlug, op.key)
      }
    }
  })
}

/**
 * Runs a Tier-1 WASM plugin filter hook (`phantom:post_html`, `phantom:head_foot`, etc.)
 * inside the fuel-metered `phantom-ext-host` sandbox, syncing KV mutations back to `ExtensionStoragePort`.
 */
export function runTier1PluginFilter(
  manifest: Pick<InstalledWasmPluginManifest, "slug" | "fuelBudget">,
  wasmBytes: Uint8Array,
  hook: string,
  input: string,
  ctx: Record<string, unknown> = {},
  opts?: Tier1ExecutionOptions
): Effect.Effect<WasmPluginExecutionResult, WasmPluginError | PortError, ExtensionStoragePort> {
  return Effect.gen(function* () {
    const storage = yield* ExtensionStoragePort
    if (storage.verifyWasmBinary) {
      yield* storage.verifyWasmBinary(manifest.slug, wasmBytes, opts?.sealMeta ?? {})
    }

    const wasm = yield* Effect.tryPromise({
      try: () => loadPhantomWasm(),
      catch: (err) =>
        new WasmPluginError({
          pluginSlug: manifest.slug,
          stage: "EXECUTE",
          message: `Failed to load WASM plugin host: ${String(err)}`
        })
    })

    if (opts?.ed25519) {
      yield* Effect.try({
        try: () => wasm.wasmPluginVerifyEd25519(opts.ed25519!.publicKey, wasmBytes, opts.ed25519!.signature),
        catch: (err) =>
          new WasmPluginError({
            pluginSlug: manifest.slug,
            stage: "VERIFY",
            message: `Ed25519 verification failed: ${String(err)}`
          })
      })
    }

    const kvSnapshot = yield* loadPluginKvSnapshot(manifest.slug, opts)
    const result = yield* Effect.try({
      try: () =>
        wasm.wasmPluginRunFilter(
          wasmBytes,
          hook,
          input,
          JSON.stringify(ctx),
          JSON.stringify(kvSnapshot),
          {
            fuelLimit: opts?.fuelLimit ?? manifest.fuelBudget,
            maxMemoryPages: Math.min(opts?.maxMemoryPages ?? 32, 64),
            allowKv: opts?.allowKv ?? false
          }
        ),
      catch: (err) =>
        new WasmPluginError({
          pluginSlug: manifest.slug,
          stage: "EXECUTE",
          message: `Plugin filter '${hook}' failed: ${String(err)}`
        })
    })

    if (opts?.allowKv) {
      yield* flushPluginKvOps(manifest.slug, result)
    }

    return result
  })
}

/**
 * Runs a Tier-1 WASM plugin structured dispatch (`admin_render`, `admin_action`, `rest`)
 * inside `phantom-ext-host`, persisting KV mutations through `ExtensionStoragePort`.
 */
export function dispatchTier1Plugin(
  manifest: Pick<InstalledWasmPluginManifest, "slug" | "fuelBudget">,
  wasmBytes: Uint8Array,
  request: Record<string, unknown>,
  opts?: Tier1ExecutionOptions
): Effect.Effect<WasmPluginExecutionResult, WasmPluginError | PortError, ExtensionStoragePort> {
  return Effect.gen(function* () {
    const storage = yield* ExtensionStoragePort
    if (storage.verifyWasmBinary) {
      yield* storage.verifyWasmBinary(manifest.slug, wasmBytes, opts?.sealMeta ?? {})
    }

    const wasm = yield* Effect.tryPromise({
      try: () => loadPhantomWasm(),
      catch: (err) =>
        new WasmPluginError({
          pluginSlug: manifest.slug,
          stage: "EXECUTE",
          message: `Failed to load WASM plugin host: ${String(err)}`
        })
    })

    if (opts?.ed25519) {
      yield* Effect.try({
        try: () => wasm.wasmPluginVerifyEd25519(opts.ed25519!.publicKey, wasmBytes, opts.ed25519!.signature),
        catch: (err) =>
          new WasmPluginError({
            pluginSlug: manifest.slug,
            stage: "VERIFY",
            message: `Ed25519 verification failed: ${String(err)}`
          })
      })
    }

    const kvSnapshot = yield* loadPluginKvSnapshot(manifest.slug, opts)
    const result = yield* Effect.try({
      try: () =>
        wasm.wasmPluginDispatch(wasmBytes, JSON.stringify(request), JSON.stringify(kvSnapshot), {
          fuelLimit: opts?.fuelLimit ?? manifest.fuelBudget,
          maxMemoryPages: Math.min(opts?.maxMemoryPages ?? 32, 64),
          allowKv: opts?.allowKv ?? false
        }),
      catch: (err) =>
        new WasmPluginError({
          pluginSlug: manifest.slug,
          stage: "EXECUTE",
          message: `Plugin dispatch failed: ${String(err)}`
        })
    })

    if (opts?.allowKv) {
      yield* flushPluginKvOps(manifest.slug, result)
    }

    return result
  })
}

/**
 * Dispatches `plugin:admin_screen` / `admin_render` to a Tier-1 WASM plugin and validates
 * its returned JSON strictly against `PluginUiScreenSchema` (zero raw HTML / XSS).
 */
export function renderTier1PluginAdminScreen(
  manifest: Pick<InstalledWasmPluginManifest, "slug" | "fuelBudget">,
  wasmBytes: Uint8Array,
  opts?: Tier1ExecutionOptions
): Effect.Effect<{ readonly screen: PluginUiScreen; readonly fuelUsed: number }, WasmPluginError | PortError, ExtensionStoragePort> {
  return Effect.gen(function* () {
    const res = yield* dispatchTier1Plugin(
      manifest,
      wasmBytes,
      { kind: "admin_render", pluginSlug: manifest.slug },
      { ...opts, allowKv: opts?.allowKv ?? true }
    )
    const parsed = yield* Effect.try({
      try: () => JSON.parse(res.output) as unknown,
      catch: (err) =>
        new WasmPluginError({
          pluginSlug: manifest.slug,
          stage: "UI_SCHEMA",
          message: `Plugin admin_render did not return valid JSON: ${String(err)}`
        })
    })
    const screen = yield* Schema.decodeUnknownEffect(PluginUiScreenSchema)(parsed).pipe(
      Effect.mapError(
        (err) =>
          new WasmPluginError({
            pluginSlug: manifest.slug,
            stage: "UI_SCHEMA",
            message: `Plugin admin screen violated PluginUiScreenSchema: ${String(err)}`
          })
      )
    )
    return { screen, fuelUsed: res.fuelUsed }
  })
}

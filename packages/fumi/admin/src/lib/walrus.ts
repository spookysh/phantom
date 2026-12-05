import { Data, Effect } from "effect"

export class WalrusEncoderError extends Data.TaggedError("WalrusEncoderError")<{
  readonly message: string
}> {}

export type WalrusNetwork = "mainnet" | "testnet"

const WALRUS_BLOB_ID_RE = /^[A-Za-z0-9_-]{43,44}$/

export function isValidWalrusBlobId(value: string): boolean {
  return WALRUS_BLOB_ID_RE.test(value.trim())
}

export function formatShortBlobId(blobId: string): string {
  const trimmed = blobId.trim()
  if (trimmed.length <= 16) return trimmed
  return `${trimmed.slice(0, 8)}…${trimmed.slice(-6)}`
}

export function shardsForWalrusNetwork(network: WalrusNetwork): number {
  return network === "testnet" ? 1000 : 1000
}

interface WalrusWasmModule {
  readonly default: (
    moduleOrPath?:
      | { readonly module_or_path: string | URL | Request | Response | BufferSource }
      | string
      | URL
      | Request
      | Response
      | BufferSource
  ) => Promise<unknown>
  readonly walrus_blob_id: (bytes: Uint8Array, nShards: number) => string
}

let loadedModule: WalrusWasmModule | null = null
let initPromise: Promise<WalrusWasmModule> | null = null

/**
 * Loads the standalone browser `wp_walrus_wasm` module (built from
 * `unconfirmedlabs/walrus-blob-encoder` with `default-features = false`).
 * Served from `/wp-admin/wp_walrus_wasm.js` + `/wp-admin/wp_walrus_wasm_bg.wasm`.
 */
function ensureWalrusWasmLoaded(): Effect.Effect<WalrusWasmModule, WalrusEncoderError> {
  if (loadedModule !== null) {
    return Effect.succeed(loadedModule)
  }

  return Effect.tryPromise({
    try: async () => {
      if (initPromise === null) {
        const jsUrl = "/wp-admin/wp_walrus_wasm.js"
        const wasmUrl = "/wp-admin/wp_walrus_wasm_bg.wasm"
        initPromise = (import(/* @vite-ignore */ jsUrl) as Promise<WalrusWasmModule>).then(
          async (mod) => {
            await mod.default({ module_or_path: wasmUrl })
            loadedModule = mod
            return mod
          }
        )
      }
      return initPromise
    },
    catch: (err) => {
      initPromise = null
      return new WalrusEncoderError({
        message:
          err instanceof Error
            ? `Unable to initialize browser Walrus WASM encoder: ${err.message}`
            : "Unable to initialize browser Walrus WASM encoder"
      })
    }
  })
}

/**
 * Computes the content-addressed 43-char URL-safe base64 Walrus Blob ID
 * directly in the browser using `unconfirmedlabs/walrus-blob-encoder`.
 */
export function computeClientWalrusBlobId(
  bytes: Uint8Array,
  nShards = 1000
): Effect.Effect<string, WalrusEncoderError> {
  return ensureWalrusWasmLoaded().pipe(
    Effect.flatMap((mod) =>
      Effect.try({
        try: () => mod.walrus_blob_id(bytes, nShards),
        catch: (err) =>
          new WalrusEncoderError({
            message: err instanceof Error ? err.message : "Failed to compute Walrus Blob ID"
          })
      })
    )
  )
}

/**
 * Reads a browser `File` into bytes and computes its client-side Walrus Blob ID.
 */
export function computeClientFileWalrusBlobId(
  file: File,
  nShards = 1000
): Effect.Effect<string, WalrusEncoderError> {
  return Effect.tryPromise({
    try: () => file.arrayBuffer().then((buf) => new Uint8Array(buf)),
    catch: (err) =>
      new WalrusEncoderError({
        message: err instanceof Error ? err.message : "Failed to read file bytes"
      })
  }).pipe(Effect.flatMap((bytes) => computeClientWalrusBlobId(bytes, nShards)))
}

/**
 * Optional dynamic loader for `crates/fumi-wasm/pkg` if built on disk.
 * Always falls back cleanly to pure-TypeScript implementations when absent.
 */

export interface FumiWasmBindings {
  readonly wasm_parse_blocks?: (document: string) => string
  readonly wasm_serialize_blocks?: (blocksJson: string) => string
  readonly wasm_wpautop?: (text: string, br: boolean) => string
}

let cachedBindings: FumiWasmBindings | null | undefined = undefined
let loadAttempted = false

export const getLoadedFumiWasm = (): FumiWasmBindings | null => cachedBindings ?? null

export const tryLoadFumiWasm = async (): Promise<FumiWasmBindings | null> => {
  if (loadAttempted) return cachedBindings ?? null
  loadAttempted = true
  try {
    // Dynamic specifier prevents static bundler/tsc resolution errors when wasm pkg is not built
    const specifier = ["..", "..", "..", "..", "crates", "fumi-wasm", "pkg", "fumi_wasm.js"].join("/")
    const mod = (await import(specifier)) as FumiWasmBindings
    if (mod && typeof mod.wasm_parse_blocks === "function") {
      cachedBindings = mod
      return cachedBindings
    }
  } catch {
    // Pure-TS fallback is always available
  }
  cachedBindings = null
  return null
}

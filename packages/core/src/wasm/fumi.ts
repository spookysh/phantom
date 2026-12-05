import initFumi, {
  crc32_update,
  csv_parse_bytes,
  decode_html_entities,
  downsize_html,
  extract_search_document,
  html_to_plaintext,
  initSync,
  php_is_serialized,
  php_maybe_serialize_json,
  php_maybe_unserialize_json,
  php_rewrite_urls,
  php_serialize_json,
  php_unserialize_json,
  reading_minutes,
  render_markdown,
  safe_unzip,
  sanitize_caption_html,
  verify_bcrypt,
  walrus_blob_id,
  wasm_append_suffix_selectors,
  wasm_combine_descendant_selectors,
  wasm_compute_fluid_font_size,
  wasm_enhance_links_and_images,
  wasm_inject_heading_anchors,
  wasm_parse_blocks,
  wasm_parse_wxr,
  wasm_plugin_dispatch,
  wasm_plugin_run_filter,
  wasm_plugin_validate,
  wasm_plugin_verify_ed25519,
  wasm_resolve_wp_css_var,
  wasm_sanitize_sandbox_html,
  wasm_scope_raw_css,
  wasm_serialize_blocks,
  wasm_wpautop,
  wp_check_password,
  wp_create_nonce,
  wp_fast_hash,
  wp_generate_auth_cookie,
  wp_hash_password,
  wp_md5_hex,
  wp_phpass_hash,
  wp_sha256_hex,
  wp_verify_auth_cookie,
  wp_verify_fast_hash,
  wp_verify_nonce,
  zstd_blob_decode,
  zstd_blob_encode,
  type InitInput,
  type InitOutput,
  type SyncInitInput
} from "../../../../crates/fumi-wasm/pkg/fumi_wasm.js"

let initializedOutput: InitOutput | null = null
let initPromise: Promise<InitOutput> | null = null

/**
 * Synchronously initializes the `fumi-wasm` module from pre-compiled `WebAssembly.Module` or bytes.
 */
export function initFumiWasmSync(module: SyncInitInput): InitOutput {
  if (initializedOutput !== null) return initializedOutput
  initializedOutput = initSync({ module })
  return initializedOutput
}

/**
 * Lazily initializes the `fumi-wasm` module.
 *
 * - If `source` is provided (bytes, `WebAssembly.Module`, `Response`, or `URL`), initializes from it.
 * - Otherwise loads `crates/fumi-wasm/pkg/fumi_wasm_bg.wasm` from disk in Node/Bun runtimes.
 */
export async function ensureFumiWasm(source?: InitInput): Promise<InitOutput> {
  if (initializedOutput !== null) return initializedOutput
  if (initPromise !== null) return initPromise

  initPromise = (async () => {
    if (source !== undefined) {
      const out = await initFumi({ module_or_path: source })
      initializedOutput = out
      return out
    }
    const wasmUrl = new URL("../../../../crates/fumi-wasm/pkg/fumi_wasm_bg.wasm", import.meta.url)
    if (wasmUrl.protocol === "file:") {
      const fsMod = `node:${"fs/promises"}`
      const { readFile } = (await import(/* @vite-ignore */ fsMod)) as {
        readonly readFile: (p: URL) => Promise<Uint8Array>
      }
      const bytes = await readFile(wasmUrl)
      const out = initSync({ module: bytes })
      initializedOutput = out
      return out
    }
    const out = await initFumi({ module_or_path: wasmUrl })
    initializedOutput = out
    return out
  })()

  try {
    return await initPromise
  } catch (err) {
    initPromise = null
    throw err
  }
}

export interface WasmPluginValidationInfo {
  readonly abiVersion: number
  readonly hasFilter: boolean
  readonly hasDispatch: boolean
  readonly imports: ReadonlyArray<string>
}

export interface WasmPluginKvOp {
  readonly op: "put" | "delete"
  readonly key: string
  readonly value?: string
}

export interface WasmPluginExecutionResult {
  readonly output: string
  readonly kvOps: ReadonlyArray<WasmPluginKvOp>
  readonly fuelUsed: number
}

export interface FumiWasmApi {
  readonly memory: WebAssembly.Memory
  // HTML & Markdown
  readonly decodeHtmlEntities: (text: string) => string
  readonly htmlToPlaintext: (html: string) => string
  readonly sanitizeCaptionHtml: (raw: string) => string
  readonly sanitizeSandboxHtml: (html: string) => string
  readonly downsizeHtml: (html: string, words: number, characters: number) => string
  readonly readingMinutes: (html: string, additionalImages?: number) => number
  readonly extractSearchDocument: (html: string) => Record<string, unknown>
  readonly renderMarkdown: (markdown: string) => string
  // Gutenberg Blocks & HTML tag processor
  readonly parseBlocks: (document: string) => ReadonlyArray<Record<string, unknown>>
  readonly serializeBlocks: (blocks: ReadonlyArray<Record<string, unknown>>) => string
  readonly injectHeadingAnchors: (html: string) => {
    readonly html: string
    readonly headings: ReadonlyArray<{ readonly id: string; readonly level: number; readonly text: string }>
  }
  readonly enhanceLinksAndImages: (html: string, siteUrl: string) => string
  readonly wpautop: (text: string, br?: boolean) => string
  // theme.json v2/v3 CSS compiler helpers
  readonly appendSuffixSelectors: (selectorList: string, suffix: string) => string
  readonly combineDescendantSelectors: (parentList: string, childList: string) => string
  readonly scopeRawCss: (selector: string, rawCss: string) => string
  readonly resolveWpCssVar: (value: string) => string
  readonly computeFluidFontSize: (
    size: string,
    opts?: {
      readonly minOverride?: string
      readonly maxOverride?: string
      readonly minVw?: string
      readonly maxVw?: string
      readonly minFontSize?: string
    }
  ) => string
  // PHP Serialization & Length-Safe URL Rewriting
  readonly phpSerializeJson: (value: unknown) => string
  readonly phpUnserializeJson: (input: string) => unknown
  readonly phpIsSerialized: (data: string, strict?: boolean) => boolean
  readonly phpMaybeSerializeJson: (value: unknown) => string
  readonly phpMaybeUnserializeJson: (data: string) => unknown
  readonly phpRewriteUrls: (
    data: string,
    from: string,
    to: string
  ) => { readonly value: string; readonly replacements: number }
  // WXR 1.2 XML parser
  readonly parseWxr: (xml: string) => Record<string, unknown>
  // WordPress 7.1.5-compatible crypto
  readonly verifyBcrypt: (password: string, hash: string) => boolean
  readonly wpHashPassword: (password: string, cost: number, salt16: Uint8Array) => string
  readonly wpCheckPassword: (password: string, storedHash: string) => boolean
  readonly wpPhpassHash: (password: string, countLog2: number, salt8: Uint8Array) => string
  readonly wpFastHash: (message: string) => string
  readonly wpVerifyFastHash: (message: string, storedHash: string) => boolean
  readonly wpCreateNonce: (tick: number, action: string, uid: number, token: string, nonceSalt: string) => string
  readonly wpVerifyNonce: (
    nonce: string,
    tick: number,
    action: string,
    uid: number,
    token: string,
    nonceSalt: string
  ) => number
  readonly wpGenerateAuthCookie: (
    userLogin: string,
    userPass: string,
    expiration: number,
    token: string,
    schemeSalt: string
  ) => string
  readonly wpVerifyAuthCookie: (
    cookie: string,
    userPass: string,
    nowSec: number,
    schemeSalt: string
  ) => string | undefined
  readonly wpMd5Hex: (data: string) => string
  readonly wpSha256Hex: (data: string) => string
  // Kernels: Zstd, ZIP, CRC-32, CSV, Walrus
  readonly safeUnzip: (
    bytes: Uint8Array,
    opts?: { readonly maxEntries?: number; readonly maxFileBytes?: number; readonly maxTotalBytes?: number }
  ) => Uint8Array
  readonly crc32Update: (previousCrc: number, bytes: Uint8Array) => number
  readonly zstdBlobEncode: (input: Uint8Array) => Uint8Array
  readonly zstdBlobDecode: (input: Uint8Array) => Uint8Array
  readonly parseCsvRows: (bytes: Uint8Array) => { readonly status: number; readonly rows: number }
  readonly walrusBlobId: (bytes: Uint8Array, nShards?: number) => string
  // Tier-1 WASM Plugin Sandbox (`spooky-ext-host`)
  readonly wasmPluginValidate: (wasmBytes: Uint8Array) => WasmPluginValidationInfo
  readonly wasmPluginVerifyEd25519: (publicKey: Uint8Array, payload: Uint8Array, signature: Uint8Array) => void
  readonly wasmPluginRunFilter: (
    wasmBytes: Uint8Array,
    hook: string,
    input: string,
    ctxJson: string,
    kvJson: string,
    limits?: { readonly fuelLimit?: number; readonly maxMemoryPages?: number; readonly allowKv?: boolean }
  ) => WasmPluginExecutionResult
  readonly wasmPluginDispatch: (
    wasmBytes: Uint8Array,
    reqJson: string,
    kvJson: string,
    limits?: { readonly fuelLimit?: number; readonly maxMemoryPages?: number; readonly allowKv?: boolean }
  ) => WasmPluginExecutionResult
}

/**
 * Returns a ready-to-use typed facade over `crates/fumi-wasm` (Gutenberg blocks, `theme.json` CSS,
 * `fumi-phpser`, WXR 1.2, WordPress 7.1.5-compatible crypto, Zstd/ZIP/CSV, Walrus, and `spooky-ext-host`).
 */
export async function loadFumiWasm(source?: InitInput): Promise<FumiWasmApi> {
  const out = await ensureFumiWasm(source)
  return {
    memory: out.memory,
    decodeHtmlEntities: decode_html_entities,
    htmlToPlaintext: html_to_plaintext,
    sanitizeCaptionHtml: sanitize_caption_html,
    sanitizeSandboxHtml: wasm_sanitize_sandbox_html,
    downsizeHtml: downsize_html,
    readingMinutes: (html, additionalImages = 0) => reading_minutes(html, additionalImages),
    extractSearchDocument: (html) => JSON.parse(extract_search_document(html)),
    renderMarkdown: render_markdown,
    parseBlocks: (doc) => JSON.parse(wasm_parse_blocks(doc)),
    serializeBlocks: (blocks) => wasm_serialize_blocks(JSON.stringify(blocks)),
    injectHeadingAnchors: (html) => JSON.parse(wasm_inject_heading_anchors(html)),
    enhanceLinksAndImages: wasm_enhance_links_and_images,
    wpautop: (text, br = true) => wasm_wpautop(text, br),
    appendSuffixSelectors: wasm_append_suffix_selectors,
    combineDescendantSelectors: wasm_combine_descendant_selectors,
    scopeRawCss: wasm_scope_raw_css,
    resolveWpCssVar: wasm_resolve_wp_css_var,
    computeFluidFontSize: (size, opts) =>
      wasm_compute_fluid_font_size(
        size,
        opts?.minOverride ?? "",
        opts?.maxOverride ?? "",
        opts?.minVw ?? "320px",
        opts?.maxVw ?? "1600px",
        opts?.minFontSize ?? "14px"
      ),
    phpSerializeJson: (value) => php_serialize_json(typeof value === "string" ? value : JSON.stringify(value)),
    phpUnserializeJson: (input) => JSON.parse(php_unserialize_json(input)),
    phpIsSerialized: (data, strict = true) => php_is_serialized(data, strict),
    phpMaybeSerializeJson: (value) =>
      php_maybe_serialize_json(typeof value === "string" ? value : JSON.stringify(value)),
    phpMaybeUnserializeJson: (data) => JSON.parse(php_maybe_unserialize_json(data)),
    phpRewriteUrls: (data, from, to) => JSON.parse(php_rewrite_urls(data, from, to)),
    parseWxr: (xml) => JSON.parse(wasm_parse_wxr(xml)),
    verifyBcrypt: verify_bcrypt,
    wpHashPassword: wp_hash_password,
    wpCheckPassword: wp_check_password,
    wpPhpassHash: wp_phpass_hash,
    wpFastHash: wp_fast_hash,
    wpVerifyFastHash: wp_verify_fast_hash,
    wpCreateNonce: wp_create_nonce,
    wpVerifyNonce: wp_verify_nonce,
    wpGenerateAuthCookie: wp_generate_auth_cookie,
    wpVerifyAuthCookie: wp_verify_auth_cookie,
    wpMd5Hex: wp_md5_hex,
    wpSha256Hex: wp_sha256_hex,
    safeUnzip: (bytes, opts) =>
      safe_unzip(
        bytes,
        opts?.maxEntries ?? 1024,
        opts?.maxFileBytes ?? 16 * 1024 * 1024,
        opts?.maxTotalBytes ?? 64 * 1024 * 1024
      ),
    crc32Update: crc32_update,
    zstdBlobEncode: zstd_blob_encode,
    zstdBlobDecode: zstd_blob_decode,
    parseCsvRows: (bytes) => {
      const res = csv_parse_bytes(bytes)
      try {
        return { status: res.status, rows: res.rows }
      } finally {
        res.free()
      }
    },
    walrusBlobId: (bytes, nShards = 1000) => walrus_blob_id(bytes, nShards),
    wasmPluginValidate: (wasmBytes) => JSON.parse(wasm_plugin_validate(wasmBytes)),
    wasmPluginVerifyEd25519: wasm_plugin_verify_ed25519,
    wasmPluginRunFilter: (wasmBytes, hook, input, ctxJson, kvJson, limits) =>
      JSON.parse(
        wasm_plugin_run_filter(
          wasmBytes,
          hook,
          input,
          ctxJson,
          kvJson,
          limits?.fuelLimit ?? 1_500_000,
          limits?.maxMemoryPages ?? 32,
          limits?.allowKv ?? false
        )
      ),
    wasmPluginDispatch: (wasmBytes, reqJson, kvJson, limits) =>
      JSON.parse(
        wasm_plugin_dispatch(
          wasmBytes,
          reqJson,
          kvJson,
          limits?.fuelLimit ?? 1_500_000,
          limits?.maxMemoryPages ?? 32,
          limits?.allowKv ?? false
        )
      )
  }
}

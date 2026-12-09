import initPhantom, {
  crc32_update,
  csv_parse_bytes,
  decode_html_entities,
  downsize_html,
  extract_media_urls,
  extract_search_document,
  html_to_plaintext,
  initSync,
  lexical_from_html,
  lexical_to_markdown,
  markdown_to_lexical,
  merge_lexical_documents,
  parse_lexical_document,
  reading_minutes,
  render_lexical_fast,
  render_lexical_full,
  render_markdown,
  render_mobiledoc,
  render_post_bundle,
  rewrite_document_urls,
  safe_unzip,
  sanitize_caption_html,
  scan_spooky_directives,
  serialize_lexical_document,
  verify_bcrypt,
  walrus_blob_id,
  wasm_plugin_dispatch,
  wasm_plugin_run_filter,
  wasm_plugin_validate,
  wasm_plugin_verify_ed25519,
  wasm_sanitize_sandbox_html,
  zstd_blob_decode,
  zstd_blob_encode,
  type InitInput,
  type InitOutput,
  type SyncInitInput
} from "../../../../crates/phantom-wasm/pkg/phantom_wasm.js"

let initializedOutput: InitOutput | null = null
let initPromise: Promise<InitOutput> | null = null

/**
 * Synchronously initializes the `phantom-wasm` module from pre-compiled `WebAssembly.Module` or bytes.
 */
export function initPhantomWasmSync(module: SyncInitInput): InitOutput {
  if (initializedOutput !== null) return initializedOutput
  initializedOutput = initSync({ module })
  return initializedOutput
}

/**
 * Lazily initializes the `phantom-wasm` module.
 *
 * - If `source` is provided (bytes, `WebAssembly.Module`, `Response`, or `URL`), initializes from it.
 * - Otherwise loads `crates/phantom-wasm/pkg/phantom_wasm_bg.wasm` from disk in Node/Bun runtimes.
 */
export async function ensurePhantomWasm(source?: InitInput): Promise<InitOutput> {
  if (initializedOutput !== null) return initializedOutput
  if (initPromise !== null) return initPromise

  initPromise = (async () => {
    if (source !== undefined) {
      const out = await initPhantom({ module_or_path: source })
      initializedOutput = out
      return out
    }
    const wasmUrl = new URL("../../../../crates/phantom-wasm/pkg/phantom_wasm_bg.wasm", import.meta.url)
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
    const out = await initPhantom({ module_or_path: wasmUrl })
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

export interface PhantomWasmApi {
  readonly memory: WebAssembly.Memory
  readonly decodeHtmlEntities: (text: string) => string
  readonly htmlToPlaintext: (html: string) => string
  readonly sanitizeCaptionHtml: (raw: string) => string
  readonly sanitizeSandboxHtml: (html: string) => string
  readonly downsizeHtml: (html: string, words: number, characters: number) => string
  readonly readingMinutes: (html: string, additionalImages?: number) => number
  readonly scanSpookyDirectives: (html: string) => unknown
  readonly extractSearchDocument: (html: string) => {
    readonly plaintext: string
    readonly excerpt: string
    readonly headings: ReadonlyArray<string>
  }
  readonly renderMarkdown: (markdown: string) => string
  readonly lexicalFromHtml: (html: string) => string
  readonly renderMobiledoc: (raw: string) => string
  readonly renderLexicalFast: (lexicalJson: string, siteUrl: string) => string | undefined
  readonly renderLexicalFull: (lexicalJson: string, siteUrl: string) => string
  readonly parseLexicalDocument: (lexicalJson: string) => unknown
  readonly serializeLexicalDocument: (doc: unknown) => string
  readonly lexicalToMarkdown: (lexicalJson: string) => {
    readonly markdown: string
    readonly preservedCards: ReadonlyArray<unknown>
  }
  readonly markdownToLexical: (markdown: string, preservedCards?: ReadonlyArray<unknown>) => string
  readonly renderPostBundle: (input: Record<string, unknown>) => Record<string, unknown>
  readonly extractMediaUrls: (lexicalJson: string) => ReadonlyArray<string>
  readonly rewriteDocumentUrls: (lexicalJson: string, fromPrefix: string, toPrefix: string) => string
  readonly mergeLexicalDocuments: (baseJson: string, localJson: string, remoteJson: string) => Record<string, unknown>
  readonly safeUnzip: (
    bytes: Uint8Array,
    opts?: { readonly maxEntries?: number; readonly maxFileBytes?: number; readonly maxTotalBytes?: number }
  ) => Uint8Array
  readonly crc32Update: (previousCrc: number, bytes: Uint8Array) => number
  readonly zstdBlobEncode: (input: Uint8Array) => Uint8Array
  readonly zstdBlobDecode: (input: Uint8Array) => Uint8Array
  readonly verifyBcrypt: (password: string, hash: string) => boolean
  readonly parseCsvRows: (bytes: Uint8Array) => { readonly status: number; readonly rows: number }
  readonly walrusBlobId: (bytes: Uint8Array, nShards?: number) => string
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
 * Returns a ready-to-use typed facade over `crates/phantom-wasm` (Koenig 22 cards, Lexical,
 * CommonMark/GFM Markdown, SIMD HTML, Zstd, ZIP, CSV, bcrypt, Walrus Blob IDs, and `phantom-ext-host`).
 */
export async function loadPhantomWasm(source?: InitInput): Promise<PhantomWasmApi> {
  const out = await ensurePhantomWasm(source)
  return {
    memory: out.memory,
    decodeHtmlEntities: decode_html_entities,
    htmlToPlaintext: html_to_plaintext,
    sanitizeCaptionHtml: sanitize_caption_html,
    sanitizeSandboxHtml: wasm_sanitize_sandbox_html,
    downsizeHtml: downsize_html,
    readingMinutes: (html, additionalImages = 0) => reading_minutes(html, additionalImages),
    scanSpookyDirectives: (html) => JSON.parse(scan_spooky_directives(html)),
    extractSearchDocument: (html) => JSON.parse(extract_search_document(html)),
    renderMarkdown: render_markdown,
    lexicalFromHtml: lexical_from_html,
    renderMobiledoc: render_mobiledoc,
    renderLexicalFast: render_lexical_fast,
    renderLexicalFull: render_lexical_full,
    parseLexicalDocument: (lexicalJson) => JSON.parse(parse_lexical_document(lexicalJson)),
    serializeLexicalDocument: (doc) =>
      serialize_lexical_document(typeof doc === "string" ? doc : JSON.stringify(doc)),
    lexicalToMarkdown: (lexicalJson) => JSON.parse(lexical_to_markdown(lexicalJson)),
    markdownToLexical: (markdown, preservedCards = []) =>
      markdown_to_lexical(markdown, JSON.stringify(preservedCards)),
    renderPostBundle: (input) => JSON.parse(render_post_bundle(JSON.stringify(input))),
    extractMediaUrls: (lexicalJson) => JSON.parse(extract_media_urls(lexicalJson)),
    rewriteDocumentUrls: rewrite_document_urls,
    mergeLexicalDocuments: (baseJson, localJson, remoteJson) =>
      JSON.parse(merge_lexical_documents(baseJson, localJson, remoteJson)),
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
    verifyBcrypt: verify_bcrypt,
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

/* tslint:disable */
/* eslint-disable */

export class Crc32ScratchBuffer {
    free(): void;
    [Symbol.dispose](): void;
    cap(): number;
    constructor(cap: number);
    ptr(): number;
    update(previous_crc: number, len: number): number;
}

/**
 * Reusable input buffer in WASM linear memory so JS can write UTF-8 directly via
 * `TextEncoder.encodeInto` without `wasm-bindgen`'s byte-by-byte JS charCode loop.
 */
export class CsvInputBuffer {
    free(): void;
    [Symbol.dispose](): void;
    cap(): number;
    constructor(cap: number);
    ptr(): number;
    reserve_total(written: number, new_cap: number): number;
}

/**
 * Output buffers and parse status returned from WASM to JS.
 */
export class CsvParseResult {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    data_len(): number;
    data_ptr(): number;
    meta_len(): number;
    meta_ptr(): number;
    readonly rows: number;
    readonly status: number;
}

export function crc32_update(previous_crc: number, bytes: Uint8Array): number;

export function csv_parse_bytes(bytes: Uint8Array): CsvParseResult;

export function csv_parse_owned_input(input: CsvInputBuffer, len: number): CsvParseResult;

export function decode_html_entities(text: string): string;

export function downsize_html(html_in: string, words: number, characters: number): string;

export function extract_media_urls(lexical_json: string): string;

export function extract_search_document(html_in: string): string;

export function html_to_plaintext(html_in: string): string;

export function lexical_from_html(html_in: string): string;

export function lexical_to_markdown(lexical_json: string): string;

export function markdown_to_lexical(markdown: string, preserved_cards_json: string): string;

export function merge_lexical_documents(base_json: string, local_json: string, remote_json: string): string;

export function parse_lexical_document(lexical_json: string): string;

export function reading_minutes(html_in: string, additional_images: number): number;

export function render_lexical_fast(lexical_json: string, site_url: string): string | undefined;

export function render_lexical_full(lexical_json: string, site_url: string): string;

export function render_markdown(markdown: string): string;

export function render_mobiledoc(raw: string): string;

export function render_post_bundle(input_json: string): string;

export function rewrite_document_urls(lexical_json: string, from_prefix: string, to_prefix: string): string;

export function safe_unzip(bytes: Uint8Array, max_entries: number, max_file_bytes: number, max_total_bytes: number): Uint8Array;

export function sanitize_caption_html(raw: string): string;

export function scan_spooky_directives(html_in: string): string;

export function serialize_lexical_document(doc_json: string): string;

export function verify_bcrypt(password: string, hash: string): boolean;

export function walrus_blob_id(bytes: Uint8Array, n_shards: number): string;

export function wasm_plugin_dispatch(wasm_bytes: Uint8Array, req_json: string, kv_json: string, fuel_limit: number, max_memory_pages: number, allow_kv: boolean): string;

export function wasm_plugin_run_filter(wasm_bytes: Uint8Array, hook: string, input: string, ctx_json: string, kv_json: string, fuel_limit: number, max_memory_pages: number, allow_kv: boolean): string;

export function wasm_plugin_validate(wasm_bytes: Uint8Array): string;

export function wasm_plugin_verify_ed25519(public_key: Uint8Array, payload: Uint8Array, signature: Uint8Array): void;

export function wasm_sanitize_sandbox_html(html_in: string): string;

export function zstd_blob_decode(input: Uint8Array): Uint8Array;

export function zstd_blob_encode(input: Uint8Array): Uint8Array;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_crc32scratchbuffer_free: (a: number, b: number) => void;
    readonly __wbg_csvinputbuffer_free: (a: number, b: number) => void;
    readonly __wbg_csvparseresult_free: (a: number, b: number) => void;
    readonly crc32_update: (a: number, b: number, c: number) => number;
    readonly crc32scratchbuffer_cap: (a: number) => number;
    readonly crc32scratchbuffer_new: (a: number) => number;
    readonly crc32scratchbuffer_ptr: (a: number) => number;
    readonly crc32scratchbuffer_update: (a: number, b: number, c: number) => number;
    readonly csv_parse_bytes: (a: number, b: number) => number;
    readonly csv_parse_owned_input: (a: number, b: number) => number;
    readonly csvinputbuffer_cap: (a: number) => number;
    readonly csvinputbuffer_new: (a: number) => number;
    readonly csvinputbuffer_ptr: (a: number) => number;
    readonly csvinputbuffer_reserve_total: (a: number, b: number, c: number) => number;
    readonly csvparseresult_data_len: (a: number) => number;
    readonly csvparseresult_data_ptr: (a: number) => number;
    readonly csvparseresult_meta_len: (a: number) => number;
    readonly csvparseresult_meta_ptr: (a: number) => number;
    readonly csvparseresult_rows: (a: number) => number;
    readonly csvparseresult_status: (a: number) => number;
    readonly decode_html_entities: (a: number, b: number, c: number) => void;
    readonly downsize_html: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly extract_media_urls: (a: number, b: number, c: number) => void;
    readonly extract_search_document: (a: number, b: number, c: number) => void;
    readonly html_to_plaintext: (a: number, b: number, c: number) => void;
    readonly lexical_from_html: (a: number, b: number, c: number) => void;
    readonly lexical_to_markdown: (a: number, b: number, c: number) => void;
    readonly markdown_to_lexical: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly merge_lexical_documents: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly parse_lexical_document: (a: number, b: number, c: number) => void;
    readonly reading_minutes: (a: number, b: number, c: number) => number;
    readonly render_lexical_fast: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly render_lexical_full: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly render_markdown: (a: number, b: number, c: number) => void;
    readonly render_mobiledoc: (a: number, b: number, c: number) => void;
    readonly render_post_bundle: (a: number, b: number, c: number) => void;
    readonly rewrite_document_urls: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly safe_unzip: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly sanitize_caption_html: (a: number, b: number, c: number) => void;
    readonly scan_spooky_directives: (a: number, b: number, c: number) => void;
    readonly serialize_lexical_document: (a: number, b: number, c: number) => void;
    readonly verify_bcrypt: (a: number, b: number, c: number, d: number) => number;
    readonly walrus_blob_id: (a: number, b: number, c: number, d: number) => void;
    readonly wasm_plugin_dispatch: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasm_plugin_run_filter: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number) => void;
    readonly wasm_plugin_validate: (a: number, b: number, c: number) => void;
    readonly wasm_plugin_verify_ed25519: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly wasm_sanitize_sandbox_html: (a: number, b: number, c: number) => void;
    readonly zstd_blob_decode: (a: number, b: number, c: number) => void;
    readonly zstd_blob_encode: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export: (a: number, b: number) => number;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export2: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;

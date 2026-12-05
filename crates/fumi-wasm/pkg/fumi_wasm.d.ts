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

export class CsvInputBuffer {
    free(): void;
    [Symbol.dispose](): void;
    cap(): number;
    constructor(cap: number);
    ptr(): number;
    reserve_total(written: number, new_cap: number): number;
}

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

export function extract_search_document(html_in: string): string;

export function html_to_plaintext(html_in: string): string;

export function php_is_serialized(data: string, strict: boolean): boolean;

export function php_maybe_serialize_json(json: string): string;

export function php_maybe_unserialize_json(data: string): string;

export function php_rewrite_urls(data: string, from: string, to: string): string;

export function php_serialize_json(json: string): string;

export function php_unserialize_json(input: string): string;

export function reading_minutes(html_in: string, additional_images: number): number;

export function render_markdown(markdown: string): string;

export function safe_unzip(bytes: Uint8Array, max_entries: number, max_file_bytes: number, max_total_bytes: number): Uint8Array;

export function sanitize_caption_html(raw: string): string;

export function verify_bcrypt(password: string, hash: string): boolean;

export function walrus_blob_id(bytes: Uint8Array, n_shards: number): string;

export function wasm_append_suffix_selectors(selector_list: string, suffix: string): string;

export function wasm_combine_descendant_selectors(parent_list: string, child_list: string): string;

export function wasm_compute_fluid_font_size(size: string, min_override: string, max_override: string, min_vw: string, max_vw: string, min_font_size: string): string;

export function wasm_enhance_links_and_images(html: string, site_url: string): string;

export function wasm_inject_heading_anchors(html: string): string;

export function wasm_parse_blocks(document: string): string;

export function wasm_parse_wxr(xml: string): string;

export function wasm_plugin_dispatch(wasm_bytes: Uint8Array, req_json: string, kv_json: string, fuel_limit: number, max_memory_pages: number, allow_kv: boolean): string;

export function wasm_plugin_run_filter(wasm_bytes: Uint8Array, hook: string, input: string, ctx_json: string, kv_json: string, fuel_limit: number, max_memory_pages: number, allow_kv: boolean): string;

export function wasm_plugin_validate(wasm_bytes: Uint8Array): string;

export function wasm_plugin_verify_ed25519(public_key: Uint8Array, payload: Uint8Array, signature: Uint8Array): void;

export function wasm_resolve_wp_css_var(value: string): string;

export function wasm_sanitize_sandbox_html(html_in: string): string;

export function wasm_scope_raw_css(selector: string, raw_css: string): string;

export function wasm_serialize_blocks(blocks_json: string): string;

export function wasm_wpautop(text: string, br: boolean): string;

export function wp_check_password(password: string, stored_hash: string): boolean;

export function wp_create_nonce(tick: number, action: string, uid: number, token: string, nonce_salt: string): string;

export function wp_fast_hash(message: string): string;

export function wp_generate_auth_cookie(user_login: string, user_pass: string, expiration: number, token: string, scheme_salt: string): string;

export function wp_hash_password(password: string, cost: number, salt16: Uint8Array): string;

export function wp_md5_hex(data: string): string;

export function wp_phpass_hash(password: string, count_log2: number, salt8: Uint8Array): string;

export function wp_sha256_hex(data: string): string;

export function wp_verify_auth_cookie(cookie: string, user_pass: string, now_sec: number, scheme_salt: string): string | undefined;

export function wp_verify_fast_hash(message: string, stored_hash: string): boolean;

export function wp_verify_nonce(nonce: string, tick: number, action: string, uid: number, token: string, nonce_salt: string): number;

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
    readonly extract_search_document: (a: number, b: number, c: number) => void;
    readonly html_to_plaintext: (a: number, b: number, c: number) => void;
    readonly php_is_serialized: (a: number, b: number, c: number) => number;
    readonly php_maybe_serialize_json: (a: number, b: number, c: number) => void;
    readonly php_maybe_unserialize_json: (a: number, b: number, c: number) => void;
    readonly php_rewrite_urls: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly php_serialize_json: (a: number, b: number, c: number) => void;
    readonly php_unserialize_json: (a: number, b: number, c: number) => void;
    readonly reading_minutes: (a: number, b: number, c: number) => number;
    readonly render_markdown: (a: number, b: number, c: number) => void;
    readonly safe_unzip: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly sanitize_caption_html: (a: number, b: number, c: number) => void;
    readonly verify_bcrypt: (a: number, b: number, c: number, d: number) => number;
    readonly walrus_blob_id: (a: number, b: number, c: number, d: number) => void;
    readonly wasm_append_suffix_selectors: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wasm_combine_descendant_selectors: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wasm_compute_fluid_font_size: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number) => void;
    readonly wasm_enhance_links_and_images: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wasm_inject_heading_anchors: (a: number, b: number, c: number) => void;
    readonly wasm_parse_blocks: (a: number, b: number, c: number) => void;
    readonly wasm_parse_wxr: (a: number, b: number, c: number) => void;
    readonly wasm_plugin_dispatch: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wasm_plugin_run_filter: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number, k: number, l: number, m: number, n: number) => void;
    readonly wasm_plugin_validate: (a: number, b: number, c: number) => void;
    readonly wasm_plugin_verify_ed25519: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => void;
    readonly wasm_resolve_wp_css_var: (a: number, b: number, c: number) => void;
    readonly wasm_sanitize_sandbox_html: (a: number, b: number, c: number) => void;
    readonly wasm_scope_raw_css: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly wasm_serialize_blocks: (a: number, b: number, c: number) => void;
    readonly wasm_wpautop: (a: number, b: number, c: number, d: number) => void;
    readonly wp_check_password: (a: number, b: number, c: number, d: number) => number;
    readonly wp_create_nonce: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => void;
    readonly wp_fast_hash: (a: number, b: number, c: number) => void;
    readonly wp_generate_auth_cookie: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => void;
    readonly wp_hash_password: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wp_md5_hex: (a: number, b: number, c: number) => void;
    readonly wp_phpass_hash: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly wp_sha256_hex: (a: number, b: number, c: number) => void;
    readonly wp_verify_auth_cookie: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => void;
    readonly wp_verify_fast_hash: (a: number, b: number, c: number, d: number) => number;
    readonly wp_verify_nonce: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number, j: number) => number;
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

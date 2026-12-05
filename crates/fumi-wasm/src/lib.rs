//! Thin WebAssembly facade over `spooky-html`, `spooky-markdown`, `spooky-kernels`,
//! `spooky-ext-host`, `fumi-crypto`, `fumi-phpser`, `fumi-blocks`, `fumi-theme-css`,
//! `fumi-wxr`, and Walrus Blob ID encoding.

use spooky_html as html;
use spooky_kernels::{bcrypt, csv, zip, zstd_codec};
use wasm_bindgen::prelude::*;

// ---- CSV Streaming Input/Output Buffers ----

#[wasm_bindgen]
pub struct CsvInputBuffer {
    inner: csv::CsvInputBuffer,
}

#[wasm_bindgen]
impl CsvInputBuffer {
    #[wasm_bindgen(constructor)]
    pub fn new(cap: usize) -> Self {
        Self {
            inner: csv::CsvInputBuffer::new(cap),
        }
    }

    pub fn ptr(&mut self) -> *mut u8 {
        self.inner.ptr()
    }

    pub fn cap(&self) -> usize {
        self.inner.cap()
    }

    pub fn reserve_total(&mut self, written: usize, new_cap: usize) -> *mut u8 {
        self.inner.reserve_total(written, new_cap)
    }
}

#[wasm_bindgen]
pub struct CsvParseResult {
    inner: csv::CsvParseResult,
}

#[wasm_bindgen]
impl CsvParseResult {
    #[wasm_bindgen(getter)]
    pub fn status(&self) -> u8 {
        self.inner.status()
    }

    #[wasm_bindgen(getter)]
    pub fn rows(&self) -> u32 {
        self.inner.rows()
    }

    pub fn data_ptr(&self) -> *const u8 {
        self.inner.data_ptr()
    }

    pub fn data_len(&self) -> usize {
        self.inner.data_len()
    }

    pub fn meta_ptr(&self) -> *const u32 {
        self.inner.meta_ptr()
    }

    pub fn meta_len(&self) -> usize {
        self.inner.meta_len()
    }
}

#[wasm_bindgen]
pub fn csv_parse_owned_input(input: CsvInputBuffer, len: usize) -> CsvParseResult {
    CsvParseResult {
        inner: csv::parse_owned_input(input.inner, len),
    }
}

#[wasm_bindgen]
pub fn csv_parse_bytes(bytes: &[u8]) -> CsvParseResult {
    CsvParseResult {
        inner: csv::parse_bytes(bytes),
    }
}

// ---- HTML & Markdown Kernels ----

#[wasm_bindgen]
pub fn decode_html_entities(text: &str) -> String {
    html::decode_html_entities(text)
}

#[wasm_bindgen]
pub fn html_to_plaintext(html_in: &str) -> String {
    html::html_to_plaintext(html_in)
}

#[wasm_bindgen]
pub fn sanitize_caption_html(raw: &str) -> String {
    html::sanitize_caption_html(raw)
}

#[wasm_bindgen]
pub fn wasm_sanitize_sandbox_html(html_in: &str) -> String {
    html::sanitize_sandbox_html(html_in)
}

#[wasm_bindgen]
pub fn downsize_html(html_in: &str, words: u32, characters: u32) -> String {
    html::downsize_html(html_in, words, characters)
}

#[wasm_bindgen]
pub fn reading_minutes(html_in: &str, additional_images: u32) -> u32 {
    html::reading_minutes(html_in, additional_images)
}

#[wasm_bindgen]
pub fn extract_search_document(html_in: &str) -> String {
    html::extract_search_document(html_in)
}

#[wasm_bindgen]
pub fn render_markdown(markdown: &str) -> String {
    spooky_markdown::render_markdown(markdown)
}

// ---- ZIP, CRC32 & Zstd Kernels ----

#[wasm_bindgen]
pub fn safe_unzip(
    bytes: &[u8],
    max_entries: u32,
    max_file_bytes: u32,
    max_total_bytes: u32,
) -> Result<Vec<u8>, JsError> {
    zip::safe_unzip(bytes, max_entries, max_file_bytes, max_total_bytes)
        .map_err(|msg| JsError::new(&msg))
}

#[wasm_bindgen]
pub struct Crc32ScratchBuffer {
    inner: zip::Crc32ScratchBuffer,
}

#[wasm_bindgen]
impl Crc32ScratchBuffer {
    #[wasm_bindgen(constructor)]
    pub fn new(cap: usize) -> Self {
        Self {
            inner: zip::Crc32ScratchBuffer::new(cap),
        }
    }

    pub fn ptr(&mut self) -> *mut u8 {
        self.inner.ptr()
    }

    pub fn cap(&self) -> usize {
        self.inner.cap()
    }

    pub fn update(&self, previous_crc: u32, len: usize) -> u32 {
        self.inner.update(previous_crc, len)
    }
}

#[wasm_bindgen]
pub fn crc32_update(previous_crc: u32, bytes: &[u8]) -> u32 {
    zip::crc32_ieee_update(previous_crc, bytes)
}

#[wasm_bindgen]
pub fn zstd_blob_encode(input: &[u8]) -> Result<Vec<u8>, JsError> {
    zstd_codec::encode_blob(input).map_err(|msg| JsError::new(&msg))
}

#[wasm_bindgen]
pub fn zstd_blob_decode(input: &[u8]) -> Result<Vec<u8>, JsError> {
    zstd_codec::decode_blob(input).map_err(|msg| JsError::new(&msg))
}

// ---- WordPress 7.1.5-Compatible Cryptography (`crates/fumi-crypto`) ----

#[wasm_bindgen]
pub fn verify_bcrypt(password: &str, hash: &str) -> bool {
    bcrypt::verify_bcrypt(password, hash)
}

#[wasm_bindgen]
pub fn wp_hash_password(password: &str, cost: u8, salt16: &[u8]) -> Result<String, JsError> {
    if salt16.len() != 16 {
        return Err(JsError::new("salt16 must be exactly 16 bytes"));
    }
    let mut arr = [0u8; 16];
    arr.copy_from_slice(salt16);
    fumi_crypto::wp_hash_password_with_salt(password, cost, &arr).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn wp_check_password(password: &str, stored_hash: &str) -> bool {
    fumi_crypto::wp_check_password(password, stored_hash)
}

#[wasm_bindgen]
pub fn wp_phpass_hash(password: &str, count_log2: u8, salt8: &[u8]) -> Result<String, JsError> {
    if salt8.len() != 8 {
        return Err(JsError::new("salt8 must be exactly 8 bytes"));
    }
    let mut arr = [0u8; 8];
    arr.copy_from_slice(salt8);
    fumi_crypto::phpass_hash(password, count_log2, &arr).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn wp_fast_hash(message: &str) -> String {
    fumi_crypto::wp_fast_hash(message)
}

#[wasm_bindgen]
pub fn wp_verify_fast_hash(message: &str, stored_hash: &str) -> bool {
    fumi_crypto::wp_verify_fast_hash(message, stored_hash)
}

#[wasm_bindgen]
pub fn wp_create_nonce(
    tick: f64,
    action: &str,
    uid: f64,
    token: &str,
    nonce_salt: &str,
) -> String {
    fumi_crypto::wp_create_nonce(tick as u64, action, uid as u64, token, nonce_salt)
}

#[wasm_bindgen]
pub fn wp_verify_nonce(
    nonce: &str,
    tick: f64,
    action: &str,
    uid: f64,
    token: &str,
    nonce_salt: &str,
) -> u8 {
    fumi_crypto::wp_verify_nonce(nonce, tick as u64, action, uid as u64, token, nonce_salt)
}

#[wasm_bindgen]
pub fn wp_generate_auth_cookie(
    user_login: &str,
    user_pass: &str,
    expiration: f64,
    token: &str,
    scheme_salt: &str,
) -> String {
    fumi_crypto::wp_generate_auth_cookie(
        user_login,
        user_pass,
        expiration as u64,
        token,
        scheme_salt,
    )
}

#[wasm_bindgen]
pub fn wp_verify_auth_cookie(
    cookie: &str,
    user_pass: &str,
    now_sec: f64,
    scheme_salt: &str,
) -> Option<String> {
    fumi_crypto::wp_verify_auth_cookie(cookie, user_pass, now_sec as u64, scheme_salt).map(
        |(login, exp, tok)| format!("{login}|{exp}|{tok}"),
    )
}

#[wasm_bindgen]
pub fn wp_md5_hex(data: &str) -> String {
    let d = fumi_crypto::md5(data.as_bytes());
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(32);
    for b in d {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

#[wasm_bindgen]
pub fn wp_sha256_hex(data: &str) -> String {
    let d = fumi_crypto::sha256(data.as_bytes());
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(64);
    for b in d {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

// ---- PHP Serialization (`crates/fumi-phpser`) ----

#[wasm_bindgen]
pub fn php_serialize_json(json: &str) -> Result<String, JsError> {
    fumi_phpser::serialize_from_json(json).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn php_unserialize_json(input: &str) -> Result<String, JsError> {
    fumi_phpser::unserialize_to_json(input).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn php_is_serialized(data: &str, strict: bool) -> bool {
    fumi_phpser::is_serialized(data, strict)
}

#[wasm_bindgen]
pub fn php_maybe_serialize_json(json: &str) -> Result<String, JsError> {
    fumi_phpser::maybe_serialize_json(json).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn php_maybe_unserialize_json(data: &str) -> Result<String, JsError> {
    fumi_phpser::maybe_unserialize_to_json(data).map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn php_rewrite_urls(data: &str, from: &str, to: &str) -> String {
    let (rewritten, count) = fumi_phpser::rewrite_urls_in_serialized(data, from, to);
    let mut out = String::with_capacity(rewritten.len() + 32);
    out.push_str("{\"value\":");
    spooky_json::push_json_str(&mut out, &rewritten);
    out.push_str(",\"replacements\":");
    spooky_json::push_json_u64(&mut out, count as u64);
    out.push('}');
    out
}

// ---- Tier-1 WASM Plugin Sandbox (`crates/spooky-ext-host`) ----

#[wasm_bindgen]
pub fn wasm_plugin_validate(wasm_bytes: &[u8]) -> Result<String, JsError> {
    spooky_ext_host::validate_plugin_wasm(wasm_bytes)
        .map(|info| info.to_json())
        .map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn wasm_plugin_verify_ed25519(
    public_key: &[u8],
    payload: &[u8],
    signature: &[u8],
) -> Result<(), JsError> {
    spooky_ext_host::verify_ed25519_signature(public_key, payload, signature)
        .map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
#[allow(clippy::too_many_arguments)]
pub fn wasm_plugin_run_filter(
    wasm_bytes: &[u8],
    hook: &str,
    input: &str,
    ctx_json: &str,
    kv_json: &str,
    fuel_limit: f64,
    max_memory_pages: u32,
    allow_kv: bool,
) -> Result<String, JsError> {
    let limits = spooky_ext_host::ExecutionLimits {
        fuel_limit: if fuel_limit.is_finite() && fuel_limit > 0.0 {
            fuel_limit as u64
        } else {
            spooky_ext_host::DEFAULT_FUEL_LIMIT
        },
        max_memory_pages: if max_memory_pages > 0 {
            max_memory_pages
        } else {
            spooky_ext_host::DEFAULT_MAX_MEMORY_PAGES
        },
        allow_kv,
    };
    spooky_ext_host::run_filter(wasm_bytes, hook, input, ctx_json, kv_json, limits)
        .map(|res| res.to_json())
        .map_err(|e| JsError::new(&e))
}

#[wasm_bindgen]
pub fn wasm_plugin_dispatch(
    wasm_bytes: &[u8],
    req_json: &str,
    kv_json: &str,
    fuel_limit: f64,
    max_memory_pages: u32,
    allow_kv: bool,
) -> Result<String, JsError> {
    let limits = spooky_ext_host::ExecutionLimits {
        fuel_limit: if fuel_limit.is_finite() && fuel_limit > 0.0 {
            fuel_limit as u64
        } else {
            spooky_ext_host::DEFAULT_FUEL_LIMIT
        },
        max_memory_pages: if max_memory_pages > 0 {
            max_memory_pages
        } else {
            spooky_ext_host::DEFAULT_MAX_MEMORY_PAGES
        },
        allow_kv,
    };
    spooky_ext_host::run_dispatch(wasm_bytes, req_json, kv_json, limits)
        .map(|res| res.to_json())
        .map_err(|e| JsError::new(&e))
}

// ---- Walrus Content-Addressed Blob IDs ----

#[wasm_bindgen]
pub fn walrus_blob_id(bytes: &[u8], n_shards: u16) -> Result<String, JsError> {
    let encoder = if n_shards == 0 || n_shards == 1000 {
        walrus_blob_encoder::BlobEncoder::mainnet()
    } else {
        let nz = core::num::NonZeroU16::new(n_shards)
            .ok_or_else(|| JsError::new("n_shards must be non-zero"))?;
        walrus_blob_encoder::BlobEncoder::new(nz)
            .map_err(|e| JsError::new(&format!("Invalid Walrus shard count {n_shards}: {e:?}")))?
    };
    let blob_id = encoder
        .blob_id(bytes)
        .map_err(|e| JsError::new(&format!("Walrus blob_id encoding failed: {e:?}")))?;
    Ok(blob_id.to_string())
}

// ---- Gutenberg Block Grammar & Single-Pass HTML Tag Processor (`crates/fumi-blocks`) ----

#[wasm_bindgen]
pub fn wasm_parse_blocks(document: &str) -> String {
    fumi_blocks::parse_blocks_json(document)
}

#[wasm_bindgen]
pub fn wasm_serialize_blocks(blocks_json: &str) -> String {
    fumi_blocks::serialize_blocks_from_json(blocks_json)
}

#[wasm_bindgen]
pub fn wasm_inject_heading_anchors(html: &str) -> String {
    fumi_blocks::inject_heading_anchors_json(html)
}

#[wasm_bindgen]
pub fn wasm_enhance_links_and_images(html: &str, site_url: &str) -> String {
    fumi_blocks::enhance_links_and_images(html, site_url)
}

#[wasm_bindgen]
pub fn wasm_wpautop(text: &str, br: bool) -> String {
    fumi_blocks::wpautop(text, br)
}

// ---- theme.json v2/v3 Selector-List Scoping & Fluid CSS (`crates/fumi-theme-css`) ----

#[wasm_bindgen]
pub fn wasm_append_suffix_selectors(selector_list: &str, suffix: &str) -> String {
    fumi_theme_css::append_suffix_to_selector_list(selector_list, suffix)
}

#[wasm_bindgen]
pub fn wasm_combine_descendant_selectors(parent_list: &str, child_list: &str) -> String {
    fumi_theme_css::combine_descendant_selectors(parent_list, child_list)
}

#[wasm_bindgen]
pub fn wasm_scope_raw_css(selector: &str, raw_css: &str) -> String {
    fumi_theme_css::scope_raw_css(selector, raw_css)
}

#[wasm_bindgen]
pub fn wasm_resolve_wp_css_var(value: &str) -> String {
    fumi_theme_css::resolve_wp_css_var(value)
}

#[wasm_bindgen]
pub fn wasm_compute_fluid_font_size(
    size: &str,
    min_override: &str,
    max_override: &str,
    min_vw: &str,
    max_vw: &str,
    min_font_size: &str,
) -> String {
    let min_opt = if min_override.is_empty() { None } else { Some(min_override) };
    let max_opt = if max_override.is_empty() { None } else { Some(max_override) };
    fumi_theme_css::compute_fluid_font_size(size, min_opt, max_opt, min_vw, max_vw, min_font_size)
}

// ---- Streaming Zero-DOM WXR 1.2 XML Parser (`crates/fumi-wxr`) ----

#[wasm_bindgen]
pub fn wasm_parse_wxr(xml: &str) -> Result<String, JsError> {
    fumi_wxr::parse_wxr_json(xml).map_err(|e| JsError::new(&e))
}

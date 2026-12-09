//! Fuel-metered, memory-capped, capability-gated pure-Rust `wasmi` sandbox host
//! for Spooky Phantom Tier-1 WASM plugins.
//!
//! Compiles identically to native targets and `wasm32-unknown-unknown`.
//! Features:
//! - Deterministic instruction fuel metering (`<= 5_000_000`)
//! - Strict linear memory cap (`<= 64` WASM pages / 4 MiB)
//! - Scoped KV host imports on the `spooky_host` module
//! - Optional Ed25519 public-key signature verification (`verify_ed25519_signature`)
//! - 16-slot compiled `wasmi::Module` LRU cache keyed by SHA-256 of the binary

use ed25519_dalek::{Signature, VerifyingKey};
use phantom_json::{parse_json, push_json_str, push_json_u64};
use std::cell::RefCell;
use std::collections::BTreeMap;
use wasmi::{Caller, Config, Engine, Error, Linker, Memory, Module, Store, StoreLimits, StoreLimitsBuilder};

pub const EXPECTED_ABI_VERSION: u32 = 1;
pub const DEFAULT_FUEL_LIMIT: u64 = 1_500_000;
pub const MAX_FUEL_LIMIT: u64 = 5_000_000;
pub const DEFAULT_MAX_MEMORY_PAGES: u32 = 32; // 2 MiB (accommodates default 1 MiB Rust wasm32 stack + heap)
pub const MAX_MEMORY_PAGES: u32 = 64; // 4 MiB hard ceiling
pub const MODULE_CACHE_CAPACITY: usize = 16;

const MAX_KV_KEY_BYTES: usize = 256;
const MAX_KV_VAL_BYTES: usize = 65_536;
const MAX_KV_OPS_PER_CALL: usize = 64;
const MAX_OUTPUT_BYTES: usize = 1024 * 1024; // 1 MiB

#[derive(Debug, Clone, Copy)]
pub struct ExecutionLimits {
    pub fuel_limit: u64,
    pub max_memory_pages: u32,
    pub allow_kv: bool,
}

impl Default for ExecutionLimits {
    fn default() -> Self {
        Self {
            fuel_limit: DEFAULT_FUEL_LIMIT,
            max_memory_pages: DEFAULT_MAX_MEMORY_PAGES,
            allow_kv: false,
        }
    }
}

impl ExecutionLimits {
    fn clamped(self) -> Self {
        Self {
            fuel_limit: self.fuel_limit.clamp(1_000, MAX_FUEL_LIMIT),
            max_memory_pages: self.max_memory_pages.clamp(1, MAX_MEMORY_PAGES),
            allow_kv: self.allow_kv,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct KvOp {
    pub op: &'static str, // "put" | "delete"
    pub key: String,
    pub value: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PluginRunResult {
    pub output: String,
    pub kv_ops: Vec<KvOp>,
    pub fuel_used: u64,
}

impl PluginRunResult {
    pub fn to_json(&self) -> String {
        let mut out = String::with_capacity(self.output.len() + 96);
        out.push_str("{\"output\":");
        push_json_str(&mut out, &self.output);
        out.push_str(",\"kvOps\":[");
        for (i, op) in self.kv_ops.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            out.push_str("{\"op\":");
            push_json_str(&mut out, op.op);
            out.push_str(",\"key\":");
            push_json_str(&mut out, &op.key);
            if let Some(v) = &op.value {
                out.push_str(",\"value\":");
                push_json_str(&mut out, v);
            }
            out.push('}');
        }
        out.push_str("],\"fuelUsed\":");
        push_json_u64(&mut out, self.fuel_used);
        out.push('}');
        out
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ValidationInfo {
    pub abi_version: u32,
    pub has_filter: bool,
    pub has_dispatch: bool,
    pub imports: Vec<String>,
}

impl ValidationInfo {
    pub fn to_json(&self) -> String {
        let mut out = String::with_capacity(128);
        out.push_str("{\"abiVersion\":");
        push_json_u64(&mut out, self.abi_version as u64);
        out.push_str(",\"hasFilter\":");
        out.push_str(if self.has_filter { "true" } else { "false" });
        out.push_str(",\"hasDispatch\":");
        out.push_str(if self.has_dispatch { "true" } else { "false" });
        out.push_str(",\"imports\":[");
        for (i, imp) in self.imports.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            push_json_str(&mut out, imp);
        }
        out.push_str("]}");
        out
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModuleCacheStats {
    pub entries: usize,
    pub hits: u64,
    pub misses: u64,
}

// ---- Pure-Rust SHA-256 for Module LRU Cache Keying ----

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

fn sha256_digest(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut padded = Vec::with_capacity((data.len() + 9).div_ceil(64) * 64);
    padded.extend_from_slice(data);
    padded.push(0x80);
    while (padded.len() % 64) != 56 {
        padded.push(0);
    }
    padded.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in padded.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

// ---- 16-Slot `wasmi::Module` LRU Cache ----

struct CachedModule {
    key: [u8; 32],
    module: Module,
    imports: Vec<String>,
}

struct ModuleLruCache {
    engine: Engine,
    entries: Vec<CachedModule>,
    hits: u64,
    misses: u64,
}

impl ModuleLruCache {
    fn new() -> Self {
        let mut cfg = Config::default();
        cfg.consume_fuel(true);
        Self {
            engine: Engine::new(&cfg),
            entries: Vec::with_capacity(MODULE_CACHE_CAPACITY),
            hits: 0,
            misses: 0,
        }
    }

    fn get_or_compile(&mut self, wasm_bytes: &[u8]) -> Result<(Engine, Module, Vec<String>), String> {
        let key = sha256_digest(wasm_bytes);
        if let Some(pos) = self.entries.iter().position(|e| e.key == key) {
            self.hits += 1;
            let entry = self.entries.remove(pos);
            let result = (self.engine.clone(), entry.module.clone(), entry.imports.clone());
            self.entries.push(entry);
            return Ok(result);
        }

        self.misses += 1;
        let module = Module::new(&self.engine, wasm_bytes)
            .map_err(|e| format!("Invalid WASM module: {e}"))?;
        let imports = check_allowed_imports(&module)?;

        if self.entries.len() >= MODULE_CACHE_CAPACITY {
            self.entries.remove(0);
        }
        let result = (self.engine.clone(), module.clone(), imports.clone());
        self.entries.push(CachedModule { key, module, imports });
        Ok(result)
    }
}

thread_local! {
    static MODULE_CACHE: RefCell<ModuleLruCache> = RefCell::new(ModuleLruCache::new());
}

/// Returns current thread-local 16-slot `wasmi::Module` LRU cache statistics.
pub fn module_cache_stats() -> ModuleCacheStats {
    MODULE_CACHE.with(|cell| {
        let cache = cell.borrow();
        ModuleCacheStats {
            entries: cache.entries.len(),
            hits: cache.hits,
            misses: cache.misses,
        }
    })
}

/// Clears the thread-local 16-slot `wasmi::Module` LRU cache (useful for tests).
pub fn clear_module_cache() {
    MODULE_CACHE.with(|cell| {
        let mut cache = cell.borrow_mut();
        cache.entries.clear();
        cache.hits = 0;
        cache.misses = 0;
    });
}

fn load_cached_module(wasm_bytes: &[u8]) -> Result<(Engine, Module, Vec<String>), String> {
    MODULE_CACHE.with(|cell| cell.borrow_mut().get_or_compile(wasm_bytes))
}

// ---- Optional Public Ed25519 Signature Verification ----

/// Verifies an Ed25519 signature over `payload` using a 32-byte public key and 64-byte signature.
///
/// Used by open-source and self-hosted plugin registries to verify signed community WASM plugins
/// without any host secret key material.
pub fn verify_ed25519_signature(
    public_key: &[u8],
    payload: &[u8],
    signature: &[u8],
) -> Result<(), String> {
    let pk_bytes: [u8; 32] = public_key
        .try_into()
        .map_err(|_| format!("Ed25519 public key must be 32 bytes (got {})", public_key.len()))?;
    let sig_bytes: [u8; 64] = signature
        .try_into()
        .map_err(|_| format!("Ed25519 signature must be 64 bytes (got {})", signature.len()))?;

    let verifying_key = VerifyingKey::from_bytes(&pk_bytes)
        .map_err(|e| format!("Invalid Ed25519 public key: {e}"))?;
    let sig = Signature::from_bytes(&sig_bytes);
    verifying_key
        .verify_strict(payload, &sig)
        .map_err(|e| format!("Ed25519 signature verification failed: {e}"))
}

// ---- Host State & Linker ----

struct HostState {
    limits: StoreLimits,
    allow_kv: bool,
    kv: BTreeMap<String, String>,
    kv_ops: Vec<KvOp>,
}

fn parse_kv_map(kv_json: &str) -> Result<BTreeMap<String, String>, String> {
    let trimmed = kv_json.trim();
    if trimmed.is_empty() || trimmed == "{}" {
        return Ok(BTreeMap::new());
    }
    let doc = parse_json(trimmed).ok_or_else(|| String::from("Invalid kv_json payload"))?;
    let obj = doc
        .root()
        .as_object()
        .ok_or_else(|| String::from("kv_json must be a JSON object"))?;
    let mut map = BTreeMap::new();
    for (k, v) in obj.iter() {
        if let Some(s) = v.as_str() {
            map.insert(k.to_string(), s.to_string());
        }
    }
    Ok(map)
}

fn read_guest_str(
    memory: &Memory,
    store: &impl wasmi::AsContext,
    ptr: u32,
    len: u32,
    max_len: usize,
) -> Result<String, Error> {
    let len_usize = len as usize;
    if len_usize > max_len {
        return Err(Error::new("guest string exceeds maximum allowed length"));
    }
    let start = ptr as usize;
    let end = start
        .checked_add(len_usize)
        .ok_or_else(|| Error::new("guest pointer overflow"))?;
    let data = memory.data(store);
    if end > data.len() {
        return Err(Error::new("guest slice out of memory bounds"));
    }
    let s = core::str::from_utf8(&data[start..end])
        .map_err(|_| Error::new("guest string is not valid UTF-8"))?;
    Ok(s.to_string())
}

fn host_kv_get(
    mut caller: Caller<'_, HostState>,
    key_ptr: u32,
    key_len: u32,
    out_ptr: u32,
    out_cap: u32,
) -> Result<i32, Error> {
    if !caller.data().allow_kv {
        return Err(Error::new("capability 'kv' not granted"));
    }
    let memory = caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
        .ok_or_else(|| Error::new("guest missing exported memory"))?;
    let key = read_guest_str(&memory, &caller, key_ptr, key_len, MAX_KV_KEY_BYTES)?;
    let Some(val) = caller.data().kv.get(&key).cloned() else {
        return Ok(-1);
    };
    let bytes = val.as_bytes();
    if bytes.len() > i32::MAX as usize {
        return Err(Error::new("kv value too large"));
    }
    if bytes.len() <= out_cap as usize {
        let start = out_ptr as usize;
        let end = start
            .checked_add(bytes.len())
            .ok_or_else(|| Error::new("out_ptr overflow"))?;
        let mem_mut = memory.data_mut(&mut caller);
        if end > mem_mut.len() {
            return Err(Error::new("out_ptr out of memory bounds"));
        }
        mem_mut[start..end].copy_from_slice(bytes);
    }
    Ok(bytes.len() as i32)
}

fn host_kv_put(
    mut caller: Caller<'_, HostState>,
    key_ptr: u32,
    key_len: u32,
    val_ptr: u32,
    val_len: u32,
) -> Result<i32, Error> {
    if !caller.data().allow_kv {
        return Err(Error::new("capability 'kv' not granted"));
    }
    if caller.data().kv_ops.len() >= MAX_KV_OPS_PER_CALL {
        return Err(Error::new("exceeded max KV operations per call"));
    }
    let memory = caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
        .ok_or_else(|| Error::new("guest missing exported memory"))?;
    let key = read_guest_str(&memory, &caller, key_ptr, key_len, MAX_KV_KEY_BYTES)?;
    let val = read_guest_str(&memory, &caller, val_ptr, val_len, MAX_KV_VAL_BYTES)?;
    let state = caller.data_mut();
    state.kv.insert(key.clone(), val.clone());
    state.kv_ops.push(KvOp {
        op: "put",
        key,
        value: Some(val),
    });
    Ok(0)
}

fn host_kv_delete(
    mut caller: Caller<'_, HostState>,
    key_ptr: u32,
    key_len: u32,
) -> Result<i32, Error> {
    if !caller.data().allow_kv {
        return Err(Error::new("capability 'kv' not granted"));
    }
    if caller.data().kv_ops.len() >= MAX_KV_OPS_PER_CALL {
        return Err(Error::new("exceeded max KV operations per call"));
    }
    let memory = caller
        .get_export("memory")
        .and_then(|e| e.into_memory())
        .ok_or_else(|| Error::new("guest missing exported memory"))?;
    let key = read_guest_str(&memory, &caller, key_ptr, key_len, MAX_KV_KEY_BYTES)?;
    let state = caller.data_mut();
    state.kv.remove(&key);
    state.kv_ops.push(KvOp {
        op: "delete",
        key,
        value: None,
    });
    Ok(0)
}

fn build_linker(engine: &Engine) -> Result<Linker<HostState>, String> {
    let mut linker = Linker::<HostState>::new(engine);

    for get_name in ["spooky_kv_get", "kv_get"] {
        linker
            .func_wrap("spooky_host", get_name, host_kv_get)
            .map_err(|e| format!("Failed to register spooky_host::{get_name}: {e}"))?;
    }
    for put_name in ["spooky_kv_put", "kv_put"] {
        linker
            .func_wrap("spooky_host", put_name, host_kv_put)
            .map_err(|e| format!("Failed to register spooky_host::{put_name}: {e}"))?;
    }
    for del_name in ["spooky_kv_delete", "kv_delete"] {
        linker
            .func_wrap("spooky_host", del_name, host_kv_delete)
            .map_err(|e| format!("Failed to register spooky_host::{del_name}: {e}"))?;
    }

    Ok(linker)
}

fn check_allowed_imports(module: &Module) -> Result<Vec<String>, String> {
    let mut imports = Vec::new();
    for imp in module.imports() {
        let mod_name = imp.module();
        let field_name = imp.name();
        let allowed = mod_name == "spooky_host"
            && matches!(
                field_name,
                "spooky_kv_get" | "spooky_kv_put" | "spooky_kv_delete" | "kv_get" | "kv_put" | "kv_delete"
            );
        if !allowed {
            return Err(format!(
                "Disallowed WASM import `{mod_name}::{field_name}` (only `spooky_host` KV imports allowed)"
            ));
        }
        imports.push(format!("{mod_name}::{field_name}"));
    }
    Ok(imports)
}

fn write_guest_bytes(
    store: &mut Store<HostState>,
    memory: &Memory,
    alloc_fn: &wasmi::TypedFunc<u32, u32>,
    bytes: &[u8],
) -> Result<(u32, u32), String> {
    if bytes.is_empty() {
        return Ok((0, 0));
    }
    let len = u32::try_from(bytes.len()).map_err(|_| String::from("Input exceeds u32 length"))?;
    let ptr = alloc_fn
        .call(&mut *store, len)
        .map_err(|e| format!("Guest spooky_alloc failed: {e}"))?;
    if ptr == 0 {
        return Err(String::from("Guest spooky_alloc returned null pointer"));
    }
    let start = ptr as usize;
    let end = start
        .checked_add(bytes.len())
        .ok_or_else(|| String::from("Guest memory pointer overflow"))?;
    let mem_mut = memory.data_mut(&mut *store);
    if end > mem_mut.len() {
        return Err(String::from("Guest spooky_alloc returned out-of-bounds slice"));
    }
    mem_mut[start..end].copy_from_slice(bytes);
    Ok((ptr, len))
}

fn read_and_free_packed_result(
    store: &mut Store<HostState>,
    memory: &Memory,
    dealloc_fn: &wasmi::TypedFunc<(u32, u32), ()>,
    packed: u64,
) -> Result<String, String> {
    let out_ptr = (packed >> 32) as u32;
    let out_len = (packed & 0xffff_ffff) as u32;
    if out_len == 0 || out_ptr == 0 {
        return Ok(String::new());
    }
    if (out_len as usize) > MAX_OUTPUT_BYTES {
        return Err(format!(
            "Plugin output length ({out_len} bytes) exceeds limit ({MAX_OUTPUT_BYTES} bytes)"
        ));
    }
    let start = out_ptr as usize;
    let end = start
        .checked_add(out_len as usize)
        .ok_or_else(|| String::from("Output pointer overflow"))?;
    let output = {
        let data = memory.data(&*store);
        if end > data.len() {
            return Err(String::from("Plugin returned out-of-bounds output slice"));
        }
        core::str::from_utf8(&data[start..end])
            .map_err(|_| String::from("Plugin returned invalid UTF-8"))?
            .to_string()
    };
    let _ = dealloc_fn.call(&mut *store, (out_ptr, out_len));
    Ok(output)
}

/// Validates a Tier-1 WASM plugin binary against ABI v1 and import allowlist rules.
pub fn validate_plugin_wasm(wasm_bytes: &[u8]) -> Result<ValidationInfo, String> {
    let (engine, module, imports) = load_cached_module(wasm_bytes)?;

    let mut has_memory = false;
    let mut has_abi = false;
    let mut has_alloc = false;
    let mut has_dealloc = false;
    let mut has_filter = false;
    let mut has_dispatch = false;

    for exp in module.exports() {
        match exp.name() {
            "memory" => has_memory = true,
            "spooky_abi_version" => has_abi = true,
            "spooky_alloc" => has_alloc = true,
            "spooky_dealloc" => has_dealloc = true,
            "spooky_filter_utf8" => has_filter = true,
            "spooky_dispatch" => has_dispatch = true,
            _ => {}
        }
    }

    if !has_memory || !has_abi || !has_alloc || !has_dealloc {
        return Err(String::from(
            "WASM plugin must export `memory`, `spooky_abi_version`, `spooky_alloc`, and `spooky_dealloc`",
        ));
    }
    if !has_filter && !has_dispatch {
        return Err(String::from(
            "WASM plugin must export at least one of `spooky_filter_utf8` or `spooky_dispatch`",
        ));
    }

    let linker = build_linker(&engine)?;
    let limits = StoreLimitsBuilder::new()
        .memory_size((DEFAULT_MAX_MEMORY_PAGES as usize) * 65_536)
        .instances(1)
        .tables(4)
        .build();
    let mut store = Store::new(
        &engine,
        HostState {
            limits,
            allow_kv: false,
            kv: BTreeMap::new(),
            kv_ops: Vec::new(),
        },
    );
    store.limiter(|s| &mut s.limits);
    store
        .set_fuel(50_000)
        .map_err(|e| format!("Failed to set validation fuel: {e}"))?;

    let instance = linker
        .instantiate_and_start(&mut store, &module)
        .map_err(|e| format!("Plugin instantiation failed: {e}"))?;
    let abi_fn = instance
        .get_typed_func::<(), u32>(&store, "spooky_abi_version")
        .map_err(|e| format!("Invalid spooky_abi_version signature: {e}"))?;
    let abi_version = abi_fn
        .call(&mut store, ())
        .map_err(|e| format!("spooky_abi_version trapped: {e}"))?;
    if abi_version != EXPECTED_ABI_VERSION {
        return Err(format!(
            "Unsupported plugin ABI version {abi_version} (expected {EXPECTED_ABI_VERSION})"
        ));
    }

    Ok(ValidationInfo {
        abi_version,
        has_filter,
        has_dispatch,
        imports,
    })
}

/// Runs `spooky_filter_utf8(hook, input, ctx_json)` inside a fuel-metered `wasmi` sandbox.
pub fn run_filter(
    wasm_bytes: &[u8],
    hook: &str,
    input: &str,
    ctx_json: &str,
    kv_json: &str,
    limits: ExecutionLimits,
) -> Result<PluginRunResult, String> {
    let lim = limits.clamped();
    let (engine, module, _) = load_cached_module(wasm_bytes)?;

    let kv = parse_kv_map(kv_json)?;
    let linker = build_linker(&engine)?;
    let store_limits = StoreLimitsBuilder::new()
        .memory_size((lim.max_memory_pages as usize) * 65_536)
        .instances(1)
        .tables(4)
        .build();
    let mut store = Store::new(
        &engine,
        HostState {
            limits: store_limits,
            allow_kv: lim.allow_kv,
            kv,
            kv_ops: Vec::new(),
        },
    );
    store.limiter(|s| &mut s.limits);
    store
        .set_fuel(lim.fuel_limit)
        .map_err(|e| format!("Failed to set fuel: {e}"))?;

    let instance = linker
        .instantiate_and_start(&mut store, &module)
        .map_err(|e| format!("Plugin instantiation failed: {e}"))?;
    let memory = instance
        .get_memory(&store, "memory")
        .ok_or_else(|| String::from("Plugin missing exported memory"))?;
    let alloc_fn = instance
        .get_typed_func::<u32, u32>(&store, "spooky_alloc")
        .map_err(|e| format!("Missing spooky_alloc: {e}"))?;
    let dealloc_fn = instance
        .get_typed_func::<(u32, u32), ()>(&store, "spooky_dealloc")
        .map_err(|e| format!("Missing spooky_dealloc: {e}"))?;
    let filter_fn = instance
        .get_typed_func::<(u32, u32, u32, u32, u32, u32), u64>(&store, "spooky_filter_utf8")
        .map_err(|e| format!("Missing spooky_filter_utf8: {e}"))?;

    let (hook_ptr, hook_len) = write_guest_bytes(&mut store, &memory, &alloc_fn, hook.as_bytes())?;
    let (in_ptr, in_len) = write_guest_bytes(&mut store, &memory, &alloc_fn, input.as_bytes())?;
    let (ctx_ptr, ctx_len) =
        write_guest_bytes(&mut store, &memory, &alloc_fn, ctx_json.as_bytes())?;

    let packed = filter_fn
        .call(
            &mut store,
            (hook_ptr, hook_len, in_ptr, in_len, ctx_ptr, ctx_len),
        )
        .map_err(|e| format!("Plugin spooky_filter_utf8 trapped: {e}"))?;

    let _ = dealloc_fn.call(&mut store, (hook_ptr, hook_len));
    let _ = dealloc_fn.call(&mut store, (in_ptr, in_len));
    let _ = dealloc_fn.call(&mut store, (ctx_ptr, ctx_len));

    let output = read_and_free_packed_result(&mut store, &memory, &dealloc_fn, packed)?;
    let remaining = store.get_fuel().unwrap_or(0);
    let fuel_used = lim.fuel_limit.saturating_sub(remaining);
    let kv_ops = core::mem::take(&mut store.data_mut().kv_ops);

    Ok(PluginRunResult {
        output,
        kv_ops,
        fuel_used,
    })
}

/// Runs `spooky_dispatch(req_json)` inside a fuel-metered `wasmi` sandbox.
pub fn run_dispatch(
    wasm_bytes: &[u8],
    req_json: &str,
    kv_json: &str,
    limits: ExecutionLimits,
) -> Result<PluginRunResult, String> {
    let lim = limits.clamped();
    let (engine, module, _) = load_cached_module(wasm_bytes)?;

    let kv = parse_kv_map(kv_json)?;
    let linker = build_linker(&engine)?;
    let store_limits = StoreLimitsBuilder::new()
        .memory_size((lim.max_memory_pages as usize) * 65_536)
        .instances(1)
        .tables(4)
        .build();
    let mut store = Store::new(
        &engine,
        HostState {
            limits: store_limits,
            allow_kv: lim.allow_kv,
            kv,
            kv_ops: Vec::new(),
        },
    );
    store.limiter(|s| &mut s.limits);
    store
        .set_fuel(lim.fuel_limit)
        .map_err(|e| format!("Failed to set fuel: {e}"))?;

    let instance = linker
        .instantiate_and_start(&mut store, &module)
        .map_err(|e| format!("Plugin instantiation failed: {e}"))?;
    let memory = instance
        .get_memory(&store, "memory")
        .ok_or_else(|| String::from("Plugin missing exported memory"))?;
    let alloc_fn = instance
        .get_typed_func::<u32, u32>(&store, "spooky_alloc")
        .map_err(|e| format!("Missing spooky_alloc: {e}"))?;
    let dealloc_fn = instance
        .get_typed_func::<(u32, u32), ()>(&store, "spooky_dealloc")
        .map_err(|e| format!("Missing spooky_dealloc: {e}"))?;
    let dispatch_fn = instance
        .get_typed_func::<(u32, u32), u64>(&store, "spooky_dispatch")
        .map_err(|e| format!("Missing spooky_dispatch: {e}"))?;

    let (req_ptr, req_len) =
        write_guest_bytes(&mut store, &memory, &alloc_fn, req_json.as_bytes())?;
    let packed = dispatch_fn
        .call(&mut store, (req_ptr, req_len))
        .map_err(|e| format!("Plugin spooky_dispatch trapped: {e}"))?;
    let _ = dealloc_fn.call(&mut store, (req_ptr, req_len));

    let output = read_and_free_packed_result(&mut store, &memory, &dealloc_fn, packed)?;
    let remaining = store.get_fuel().unwrap_or(0);
    let fuel_used = lim.fuel_limit.saturating_sub(remaining);
    let kv_ops = core::mem::take(&mut store.data_mut().kv_ops);

    Ok(PluginRunResult {
        output,
        kv_ops,
        fuel_used,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn push_leb_u32(out: &mut Vec<u8>, mut val: u32) {
        loop {
            let mut byte = (val & 0x7f) as u8;
            val >>= 7;
            if val != 0 {
                byte |= 0x80;
            }
            out.push(byte);
            if val == 0 {
                break;
            }
        }
    }

    fn push_section(out: &mut Vec<u8>, id: u8, payload: &[u8]) {
        out.push(id);
        push_leb_u32(out, payload.len() as u32);
        out.extend_from_slice(payload);
    }

    /// Minimal ABI v1 WASM plugin with an infinite loop in `spooky_dispatch`.
    fn infinite_loop_guest_wasm() -> Vec<u8> {
        let mut w = Vec::new();
        w.extend_from_slice(b"\0asm\x01\x00\x00\x00");

        let types: &[u8] = &[
            4,
            0x60, 0, 1, 0x7f,
            0x60, 1, 0x7f, 1, 0x7f,
            0x60, 2, 0x7f, 0x7f, 0,
            0x60, 2, 0x7f, 0x7f, 1, 0x7e,
        ];
        push_section(&mut w, 1, types);
        push_section(&mut w, 3, &[4, 0, 1, 2, 3]);
        push_section(&mut w, 5, &[1, 0x00, 1]);

        let mut exps = vec![5];
        let mut add_exp = |name: &str, kind: u8, idx: u8| {
            exps.push(name.len() as u8);
            exps.extend_from_slice(name.as_bytes());
            exps.push(kind);
            exps.push(idx);
        };
        add_exp("memory", 0x02, 0);
        add_exp("spooky_abi_version", 0x00, 0);
        add_exp("spooky_alloc", 0x00, 1);
        add_exp("spooky_dealloc", 0x00, 2);
        add_exp("spooky_dispatch", 0x00, 3);
        push_section(&mut w, 7, &exps);

        let mut code = vec![4];
        for body in [
            &[0, 0x41, 0x01, 0x0b][..],
            &[0, 0x41, 0x80, 0x08, 0x0b][..],
            &[0, 0x0b][..],
            &[0, 0x03, 0x40, 0x0c, 0x00, 0x0b, 0x42, 0x00, 0x0b][..],
        ] {
            code.push(body.len() as u8);
            code.extend_from_slice(body);
        }
        push_section(&mut w, 10, &code);
        w
    }

    /// Minimal ABI v1 WASM plugin that imports `spooky_host::{kv_field}`, writes `"k" -> "v"`,
    /// and returns `"ok"` from `spooky_dispatch`. `salt_byte` distinguishes unique binaries for LRU tests.
    fn kv_echo_guest_wasm(kv_field: &str, salt_byte: u8) -> Vec<u8> {
        let mut w = Vec::new();
        w.extend_from_slice(b"\0asm\x01\x00\x00\x00");

        // Types:
        // 0: (i32, i32, i32, i32) -> i32  (spooky_kv_put)
        // 1: () -> i32                    (spooky_abi_version)
        // 2: (i32) -> i32                 (spooky_alloc)
        // 3: (i32, i32) -> ()             (spooky_dealloc)
        // 4: (i32, i32) -> i64            (spooky_dispatch)
        let types: &[u8] = &[
            5,
            0x60, 4, 0x7f, 0x7f, 0x7f, 0x7f, 1, 0x7f,
            0x60, 0, 1, 0x7f,
            0x60, 1, 0x7f, 1, 0x7f,
            0x60, 2, 0x7f, 0x7f, 0,
            0x60, 2, 0x7f, 0x7f, 1, 0x7e,
        ];
        push_section(&mut w, 1, types);

        // Import section (id=2): func 0 = spooky_host::{kv_field} (type 0)
        let import_mod = "spooky_host";
        let mut imp = vec![1];
        imp.push(import_mod.len() as u8);
        imp.extend_from_slice(import_mod.as_bytes());
        imp.push(kv_field.len() as u8);
        imp.extend_from_slice(kv_field.as_bytes());
        imp.push(0x00);
        imp.push(0x00);
        push_section(&mut w, 2, &imp);

        // Function section (id=3): funcs 1..=4
        push_section(&mut w, 3, &[4, 1, 2, 3, 4]);
        // Memory section (id=5): 1 page
        push_section(&mut w, 5, &[1, 0x00, 1]);

        // Export section (id=7)
        let mut exps = vec![5];
        let mut add_exp = |name: &str, kind: u8, idx: u8| {
            exps.push(name.len() as u8);
            exps.extend_from_slice(name.as_bytes());
            exps.push(kind);
            exps.push(idx);
        };
        add_exp("memory", 0x02, 0);
        add_exp("spooky_abi_version", 0x00, 1);
        add_exp("spooky_alloc", 0x00, 2);
        add_exp("spooky_dealloc", 0x00, 3);
        add_exp("spooky_dispatch", 0x00, 4);
        push_section(&mut w, 7, &exps);

        // Code section (id=10)
        // Data segment writes at offset 16: "k", offset 20: "v", offset 24: "ok", offset 32: [salt_byte]
        let mut code = vec![4];
        // func 1: spooky_abi_version -> 1
        let f1: &[u8] = &[0, 0x41, 0x01, 0x0b];
        // func 2: spooky_alloc -> 1024
        let f2: &[u8] = &[0, 0x41, 0x80, 0x08, 0x0b];
        // func 3: spooky_dealloc -> nop
        let f3: &[u8] = &[0, 0x0b];
        // func 4: spooky_dispatch -> call 0 (16, 1, 20, 1); drop; return (24 << 32) | 2
        let packed: i64 = (24i64 << 32) | 2i64;
        let mut f4 = vec![
            0, // 0 locals
            0x41, 16, // key_ptr = 16
            0x41, 1,  // key_len = 1
            0x41, 20, // val_ptr = 20
            0x41, 1,  // val_len = 1
            0x10, 0,  // call spooky_kv_put
            0x1a,     // drop
            0x42,     // i64.const
        ];
        // Signed LEB128 for positive i64
        let mut v = packed;
        loop {
            let byte = (v & 0x7f) as u8;
            v >>= 7;
            if (v == 0 && (byte & 0x40) == 0) || (v == -1 && (byte & 0x40) != 0) {
                f4.push(byte);
                break;
            }
            f4.push(byte | 0x80);
        }
        f4.push(0x0b);

        for body in [f1, f2, f3, &f4] {
            code.push(body.len() as u8);
            code.extend_from_slice(body);
        }
        push_section(&mut w, 10, &code);

        // Data section (id=11): active segment at offset 16
        let mut data_sec = vec![
            1,    // 1 segment
            0x00, // mem 0 active
            0x41, 16, 0x0b, // offset 16
            17,   // 17 bytes
            b'k', 0, 0, 0,
            b'v', 0, 0, 0,
            b'o', b'k', 0, 0, 0, 0, 0, 0,
            salt_byte,
        ];
        push_section(&mut w, 11, &data_sec);
        let _ = &mut data_sec;

        w
    }

    #[test]
    fn infinite_loop_guest_traps_on_out_of_fuel() {
        let wasm = infinite_loop_guest_wasm();
        let info = validate_plugin_wasm(&wasm).expect("should validate ABI v1");
        assert_eq!(info.abi_version, 1);
        assert!(info.has_dispatch);

        let err = run_dispatch(
            &wasm,
            "{}",
            "{}",
            ExecutionLimits {
                fuel_limit: 5_000,
                max_memory_pages: 4,
                allow_kv: false,
            },
        )
        .expect_err("infinite loop must trap out of fuel");
        let lower = err.to_ascii_lowercase();
        assert!(lower.contains("fuel"), "expected fuel exhaustion error, got: {err}");
    }

    #[test]
    fn rejects_disallowed_wasi_import() {
        let mut w = Vec::new();
        w.extend_from_slice(b"\0asm\x01\x00\x00\x00");
        push_section(&mut w, 1, &[1, 0x60, 0, 0]);
        let mut imp = vec![1];
        let m = b"wasi_snapshot_preview1";
        let f = b"fd_write";
        imp.push(m.len() as u8);
        imp.extend_from_slice(m);
        imp.push(f.len() as u8);
        imp.extend_from_slice(f);
        imp.push(0x00);
        imp.push(0x00);
        push_section(&mut w, 2, &imp);

        let err = validate_plugin_wasm(&w).expect_err("WASI import must be rejected");
        assert!(err.contains("Disallowed WASM import"), "got: {err}");
    }

    #[test]
    fn supports_spooky_host_kv_imports_with_kv_gating() {
        for kv_field in ["spooky_kv_put", "kv_put"] {
            let wasm = kv_echo_guest_wasm(kv_field, 0);
            let info = validate_plugin_wasm(&wasm).expect("valid plugin");
            assert_eq!(info.imports, vec![format!("spooky_host::{kv_field}")]);

            // Denied without allow_kv
            let denied = run_dispatch(
                &wasm,
                "{}",
                "{}",
                ExecutionLimits {
                    fuel_limit: 50_000,
                    max_memory_pages: 8,
                    allow_kv: false,
                },
            );
            assert!(denied.is_err(), "{kv_field} must trap when allow_kv=false");

            // Allowed with allow_kv=true
            let ok = run_dispatch(
                &wasm,
                "{}",
                "{}",
                ExecutionLimits {
                    fuel_limit: 50_000,
                    max_memory_pages: 8,
                    allow_kv: true,
                },
            )
            .expect("kv dispatch should succeed");
            assert_eq!(ok.output, "ok");
            assert!(ok.fuel_used > 0);
            assert_eq!(
                ok.kv_ops,
                vec![KvOp {
                    op: "put",
                    key: "k".to_string(),
                    value: Some("v".to_string()),
                }]
            );
        }
    }

    #[test]
    fn module_lru_cache_hits_and_evicts_at_16_slots() {
        clear_module_cache();

        for i in 0u8..18 {
            let wasm = kv_echo_guest_wasm("spooky_kv_put", i);
            validate_plugin_wasm(&wasm).expect("valid");
        }
        let stats = module_cache_stats();
        assert_eq!(stats.entries, MODULE_CACHE_CAPACITY);
        assert_eq!(stats.misses, 18);
        assert_eq!(stats.hits, 0);

        // Most recently used module (salt 17) must hit the LRU cache
        let hot = kv_echo_guest_wasm("spooky_kv_put", 17);
        validate_plugin_wasm(&hot).expect("hot hit");
        let stats2 = module_cache_stats();
        assert_eq!(stats2.hits, 1);
        assert_eq!(stats2.misses, 18);
    }

    #[test]
    fn ed25519_signature_verification_passes_and_rejects_tampering() {
        let signing_key = SigningKey::from_bytes(&[7u8; 32]);
        let verifying_key = signing_key.verifying_key();
        let payload = kv_echo_guest_wasm("spooky_kv_put", 42);
        let signature = signing_key.sign(&payload);

        verify_ed25519_signature(verifying_key.as_bytes(), &payload, &signature.to_bytes())
            .expect("valid signature must pass");

        let mut tampered = payload.clone();
        tampered[0] ^= 0xff;
        assert!(
            verify_ed25519_signature(verifying_key.as_bytes(), &tampered, &signature.to_bytes())
                .is_err(),
            "tampered payload must fail Ed25519 verification"
        );
    }
}

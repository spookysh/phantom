//! Host-provided scoped KV storage bindings (`spooky_host` / `wp_host` WASM imports).

use alloc::string::String;
use alloc::vec;

#[cfg(all(target_arch = "wasm32", not(feature = "wp-host-imports")))]
#[link(wasm_import_module = "spooky_host")]
unsafe extern "C" {
    fn wp_kv_get(key_ptr: u32, key_len: u32, out_ptr: u32, out_cap: u32) -> i32;
    fn wp_kv_put(key_ptr: u32, key_len: u32, val_ptr: u32, val_len: u32) -> i32;
    fn wp_kv_delete(key_ptr: u32, key_len: u32) -> i32;
}

#[cfg(all(target_arch = "wasm32", feature = "wp-host-imports"))]
#[link(wasm_import_module = "wp_host")]
unsafe extern "C" {
    fn wp_kv_get(key_ptr: u32, key_len: u32, out_ptr: u32, out_cap: u32) -> i32;
    fn wp_kv_put(key_ptr: u32, key_len: u32, val_ptr: u32, val_len: u32) -> i32;
    fn wp_kv_delete(key_ptr: u32, key_len: u32) -> i32;
}

/// Reads a UTF-8 value from the plugin's isolated extension KV namespace.
pub fn get(key: &str) -> Option<String> {
    #[cfg(target_arch = "wasm32")]
    {
        let mut stack_buf = [0u8; 1024];
        let k = key.as_bytes();
        let n = unsafe {
            wp_kv_get(
                k.as_ptr() as u32,
                k.len() as u32,
                stack_buf.as_mut_ptr() as u32,
                stack_buf.len() as u32,
            )
        };
        if n < 0 {
            return None;
        }
        let len = n as usize;
        if len <= stack_buf.len() {
            return core::str::from_utf8(&stack_buf[..len])
                .ok()
                .map(String::from);
        }
        let mut heap_buf = vec![0u8; len];
        let n2 = unsafe {
            wp_kv_get(
                k.as_ptr() as u32,
                k.len() as u32,
                heap_buf.as_mut_ptr() as u32,
                heap_buf.len() as u32,
            )
        };
        if n2 < 0 {
            return None;
        }
        let actual = (n2 as usize).min(heap_buf.len());
        heap_buf.truncate(actual);
        String::from_utf8(heap_buf).ok()
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = key;
        let _ = vec![0u8; 0];
        None
    }
}

/// Reads a KV key with a fallback default value.
pub fn get_or(key: &str, default: &str) -> String {
    get(key).unwrap_or_else(|| String::from(default))
}

/// Reads a boolean KV key (`"true"` / `"1"` => true).
pub fn get_bool(key: &str, default: bool) -> bool {
    match get(key).as_deref() {
        Some("true") | Some("1") => true,
        Some("false") | Some("0") => false,
        _ => default,
    }
}

/// Reads an integer KV key with a fallback default.
pub fn get_i64(key: &str, default: i64) -> i64 {
    get(key)
        .and_then(|s| s.trim().parse::<i64>().ok())
        .unwrap_or(default)
}

/// Writes a UTF-8 value into the plugin's isolated KV namespace.
pub fn put(key: &str, value: &str) -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        let k = key.as_bytes();
        let v = value.as_bytes();
        let rc = unsafe {
            wp_kv_put(
                k.as_ptr() as u32,
                k.len() as u32,
                v.as_ptr() as u32,
                v.len() as u32,
            )
        };
        rc == 0
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = (key, value);
        true
    }
}

/// Deletes a key from the plugin's isolated KV namespace.
pub fn delete(key: &str) -> bool {
    #[cfg(target_arch = "wasm32")]
    {
        let k = key.as_bytes();
        let rc = unsafe { wp_kv_delete(k.as_ptr() as u32, k.len() as u32) };
        rc == 0
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        let _ = key;
        true
    }
}

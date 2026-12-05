//! Zero-dependency `#![no_std]` + `alloc` Tier-1 WASM Plugin SDK for Spooky CMS (`kage` & `fumi`).
//!
//! Implement `SpookyPlugin` (or its alias `WpPlugin`) on a unit struct and invoke
//! `export_plugin!(MyPlugin);` to export the canonical ABI v1 entrypoints
//! (`wp_abi_version`, `wp_alloc`, `wp_dealloc`, `wp_filter_utf8`, `wp_dispatch`).

#![no_std]

extern crate alloc;

pub mod json;
pub mod kv;
pub mod ui;

use alloc::alloc::{Layout, alloc, dealloc};
use alloc::string::String;
use core::slice;

pub const SPOOKY_PLUGIN_ABI_VERSION: u32 = 1;
pub const WP_PLUGIN_ABI_VERSION: u32 = SPOOKY_PLUGIN_ABI_VERSION;

/// Trait implemented by Tier-1 Spooky CMS WASM plugins (compatible with both `kage` and `fumi`).
pub trait WpPlugin {
    /// Filters UTF-8 HTML/content (`the_content`, `kage:post_html`, `render.pageHtml`).
    fn filter(_hook: &str, input: &str, _ctx_json: &str) -> String {
        String::from(input)
    }

    /// Dispatches structured JSON requests (`shortcode`, `render_block`, `rest`, `admin_render`, `admin_action`).
    fn dispatch(_req_json: &str) -> String {
        String::from("null")
    }
}

/// Engine-neutral trait alias for `WpPlugin`.
pub trait SpookyPlugin: WpPlugin {}
impl<T: WpPlugin> SpookyPlugin for T {}

/// Allocates `len` bytes in linear memory for host-to-guest copies.
pub fn sdk_alloc(len: u32) -> u32 {
    if len == 0 {
        return 0;
    }
    let Ok(layout) = Layout::from_size_align(len as usize, 1) else {
        return 0;
    };
    let ptr = unsafe { alloc(layout) };
    ptr as u32
}

/// Frees a buffer previously allocated by `sdk_alloc` or `pack_utf8_result`.
pub fn sdk_dealloc(ptr: u32, len: u32) {
    if ptr == 0 || len == 0 {
        return;
    }
    if let Ok(layout) = Layout::from_size_align(len as usize, 1) {
        unsafe { dealloc(ptr as *mut u8, layout) };
    }
}

/// Reads a UTF-8 slice passed from the host.
///
/// # Safety
/// The caller (`wasmi` host) guarantees `(ptr, len)` points to valid readable linear memory.
pub unsafe fn read_utf8<'a>(ptr: u32, len: u32) -> &'a str {
    if ptr == 0 || len == 0 {
        return "";
    }
    let bytes = unsafe { slice::from_raw_parts(ptr as *const u8, len as usize) };
    core::str::from_utf8(bytes).unwrap_or("")
}

/// Copies a Rust `String` into a newly `sdk_alloc`'d buffer and returns `(ptr << 32) | len`.
pub fn pack_utf8_result(s: String) -> u64 {
    let bytes = s.as_bytes();
    let len = bytes.len() as u32;
    if len == 0 {
        return 0;
    }
    let ptr = sdk_alloc(len);
    if ptr == 0 {
        return 0;
    }
    unsafe {
        core::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr as *mut u8, len as usize);
    }
    ((ptr as u64) << 32) | (len as u64)
}

/// Exports the canonical Spooky CMS Tier-1 WASM Plugin ABI v1 C symbols for `P: WpPlugin`.
#[macro_export]
macro_rules! export_plugin {
    ($plugin:ty) => {
        #[unsafe(no_mangle)]
        pub extern "C" fn wp_abi_version() -> u32 {
            $crate::WP_PLUGIN_ABI_VERSION
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn wp_alloc(len: u32) -> u32 {
            $crate::sdk_alloc(len)
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn wp_dealloc(ptr: u32, len: u32) {
            $crate::sdk_dealloc(ptr, len);
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn wp_filter_utf8(
            hook_ptr: u32,
            hook_len: u32,
            in_ptr: u32,
            in_len: u32,
            ctx_ptr: u32,
            ctx_len: u32,
        ) -> u64 {
            let hook = unsafe { $crate::read_utf8(hook_ptr, hook_len) };
            let input = unsafe { $crate::read_utf8(in_ptr, in_len) };
            let ctx = unsafe { $crate::read_utf8(ctx_ptr, ctx_len) };
            let out = <$plugin as $crate::WpPlugin>::filter(hook, input, ctx);
            $crate::pack_utf8_result(out)
        }

        #[unsafe(no_mangle)]
        pub extern "C" fn wp_dispatch(req_ptr: u32, req_len: u32) -> u64 {
            let req = unsafe { $crate::read_utf8(req_ptr, req_len) };
            let out = <$plugin as $crate::WpPlugin>::dispatch(req);
            $crate::pack_utf8_result(out)
        }
    };
}

//! Tiny standalone browser & server helper for computing Walrus content-addressed Blob IDs
//! using `unconfirmedlabs/walrus-blob-encoder` (Apache-2.0, pure Rust, zero OS dependencies).

use core::num::NonZeroU16;
use walrus_blob_encoder::BlobEncoder;
use wasm_bindgen::prelude::*;

/// Computes the 43-char URL-safe base64 Walrus Blob ID for `bytes` on `n_shards`
/// (`0` or `1000` uses Walrus Mainnet 1000 shards).
pub fn compute_walrus_blob_id(bytes: &[u8], n_shards: u16) -> Result<String, String> {
    let encoder = if n_shards == 0 || n_shards == 1000 {
        BlobEncoder::mainnet()
    } else {
        let nz = NonZeroU16::new(n_shards)
            .ok_or_else(|| String::from("n_shards must be non-zero"))?;
        BlobEncoder::new(nz).map_err(|e| format!("Invalid Walrus shard count {n_shards}: {e:?}"))?
    };
    let blob_id = encoder
        .blob_id(bytes)
        .map_err(|e| format!("Walrus blob_id encoding failed: {e:?}"))?;
    Ok(blob_id.to_string())
}

#[wasm_bindgen]
pub fn walrus_blob_id(bytes: &[u8], n_shards: u16) -> Result<String, JsError> {
    compute_walrus_blob_id(bytes, n_shards).map_err(|e| JsError::new(&e))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mainnet_walrus_blob_id_is_deterministic_43_char_base64url() {
        let id1 = compute_walrus_blob_id(b"hello spooky cms", 1000).expect("blob id");
        let id2 = compute_walrus_blob_id(b"hello spooky cms", 0).expect("default mainnet");
        assert_eq!(id1, id2);
        assert_eq!(id1.len(), 43, "expected 43-char base64url blob id, got: {id1}");
        assert!(
            id1.chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'),
            "expected URL-safe base64 characters, got: {id1}"
        );
        let id3 = compute_walrus_blob_id(b"different payload", 1000).expect("blob id 3");
        assert_ne!(id1, id3);
    }
}

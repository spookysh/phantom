//! Clean-room WordPress 7.1.5 cryptography primitives:
//! - `$wp$2y$` (`base64(HMAC-SHA384(password.trim(), "wp-sha384"))` + Blowfish bcrypt)
//! - Legacy `$P$` / `$H$` portable phpass MD5 stretching
//! - Legacy 32-hex MD5 password hashes
//! - BLAKE2b-240 `wp_fast_hash` (`$generic$` + URL-safe unpadded base64)
//! - Constant-time `wp_create_nonce` / `wp_verify_nonce` & `wordpress_logged_in_*` auth cookie HMACs

use spooky_kernels::bcrypt::{hash_bcrypt, verify_bcrypt};

// ---- Constant-time comparison ----

#[inline]
pub fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for i in 0..a.len() {
        diff |= core::hint::black_box(a[i] ^ b[i]);
    }
    core::hint::black_box(diff) == 0
}

fn hex_lower(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

// ---- Base64 (standard & URL-safe unpadded) ----

fn base64_encode_alphabet(input: &[u8], alphabet: &[u8; 64], pad: bool) -> String {
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    let mut i = 0usize;
    while i + 3 <= input.len() {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | (input[i + 2] as u32);
        out.push(alphabet[((n >> 18) & 0x3f) as usize] as char);
        out.push(alphabet[((n >> 12) & 0x3f) as usize] as char);
        out.push(alphabet[((n >> 6) & 0x3f) as usize] as char);
        out.push(alphabet[(n & 0x3f) as usize] as char);
        i += 3;
    }
    match input.len() - i {
        1 => {
            let n = (input[i] as u32) << 16;
            out.push(alphabet[((n >> 18) & 0x3f) as usize] as char);
            out.push(alphabet[((n >> 12) & 0x3f) as usize] as char);
            if pad {
                out.push('=');
                out.push('=');
            }
        }
        2 => {
            let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8);
            out.push(alphabet[((n >> 18) & 0x3f) as usize] as char);
            out.push(alphabet[((n >> 12) & 0x3f) as usize] as char);
            out.push(alphabet[((n >> 6) & 0x3f) as usize] as char);
            if pad {
                out.push('=');
            }
        }
        _ => {}
    }
    out
}

pub fn base64_std(input: &[u8]) -> String {
    const STD: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    base64_encode_alphabet(input, STD, true)
}

pub fn base64_urlsafe_nopad(input: &[u8]) -> String {
    const URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    base64_encode_alphabet(input, URL, false)
}

// ---- Pure-Rust MD5 (RFC 1321) ----

const MD5_S: [u32; 64] = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

const MD5_K: [u32; 64] = [
    0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee,
    0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
    0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be,
    0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
    0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa,
    0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
    0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed,
    0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
    0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c,
    0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
    0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05,
    0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
    0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039,
    0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
    0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1,
    0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
];

pub fn md5(data: &[u8]) -> [u8; 16] {
    let mut a0 = 0x67452301u32;
    let mut b0 = 0xefcdab89u32;
    let mut c0 = 0x98badcfeu32;
    let mut d0 = 0x10325476u32;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, w) in m.iter_mut().enumerate() {
            let off = i * 4;
            *w = u32::from_le_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            let sum = a.wrapping_add(f).wrapping_add(MD5_K[i]).wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(MD5_S[i]));
            a = temp;
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut out = [0u8; 16];
    out[0..4].copy_from_slice(&a0.to_le_bytes());
    out[4..8].copy_from_slice(&b0.to_le_bytes());
    out[8..12].copy_from_slice(&c0.to_le_bytes());
    out[12..16].copy_from_slice(&d0.to_le_bytes());
    out
}

// ---- Pure-Rust SHA-256 (FIPS 180-4) ----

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

pub fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(((data.len() + 9 + 63) / 64) * 64);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            let off = i * 4;
            w[i] = u32::from_be_bytes([chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(SHA256_K[i]).wrapping_add(w[i]);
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

// ---- Pure-Rust SHA-384 (FIPS 180-4) ----

const SHA512_K: [u64; 80] = [
    0x428a2f98d728ae22, 0x7137449123ef65cd, 0xb5c0fbcfec4d3b2f, 0xe9b5dba58189dbbc,
    0x3956c25bf348b538, 0x59f111f1b605d019, 0x923f82a4af194f9b, 0xab1c5ed5da6d8118,
    0xd807aa98a3030242, 0x12835b0145706fbe, 0x243185be4ee4b28c, 0x550c7dc3d5ffb4e2,
    0x72be5d74f27b896f, 0x80deb1fe3b1696b1, 0x9bdc06a725c71235, 0xc19bf174cf692694,
    0xe49b69c19ef14ad2, 0xefbe4786384f25e3, 0x0fc19dc68b8cd5b5, 0x240ca1cc77ac9c65,
    0x2de92c6f592b0275, 0x4a7484aa6ea6e483, 0x5cb0a9dcbd41fbd4, 0x76f988da831153b5,
    0x983e5152ee66dfab, 0xa831c66d2db43210, 0xb00327c898fb213f, 0xbf597fc7beef0ee4,
    0xc6e00bf33da88fc2, 0xd5a79147930aa725, 0x06ca6351e003826f, 0x142929670a0e6e70,
    0x27b70a8546d22ffc, 0x2e1b21385c26c926, 0x4d2c6dfc5ac42aed, 0x53380d139d95b3df,
    0x650a73548baf63de, 0x766a0abb3c77b2a8, 0x81c2c92e47edaee6, 0x92722c851482353b,
    0xa2bfe8a14cf10364, 0xa81a664bbc423001, 0xc24b8b70d0f89791, 0xc76c51a30654be30,
    0xd192e819d6ef5218, 0xd69906245565a910, 0xf40e35855771202a, 0x106aa07032bbd1b8,
    0x19a4c116b8d2d0c8, 0x1e376c085141ab53, 0x2748774cdf8eeb99, 0x34b0bcb5e19b48a8,
    0x391c0cb3c5c95a63, 0x4ed8aa4ae3418acb, 0x5b9cca4f7763e373, 0x682e6ff3d6b2b8a3,
    0x748f82ee5defb2fc, 0x78a5636f43172f60, 0x84c87814a1f0ab72, 0x8cc702081a6439ec,
    0x90befffa23631e28, 0xa4506cebde82bde9, 0xbef9a3f7b2c67915, 0xc67178f2e372532b,
    0xca273eceea26619c, 0xd186b8c721c0c207, 0xeada7dd6cde0eb1e, 0xf57d4f7fee6ed178,
    0x06f067aa72176fba, 0x0a637dc5a2c898a6, 0x113f9804bef90dae, 0x1b710b35131c471b,
    0x28db77f523047d84, 0x32caab7b40c72493, 0x3c9ebe0a15c9bebc, 0x431d67c49c100d4c,
    0x4cc5d4becb3e42b6, 0x597f299cfc657e2a, 0x5fcb6fab3ad6faec, 0x6c44198c4a475817,
];

pub fn sha384(data: &[u8]) -> [u8; 48] {
    let mut h: [u64; 8] = [
        0xcbbb9d5dc1059ed8, 0x629a292a367cd507, 0x9159015a3070dd17, 0x152fecd8f70e5939,
        0x67332667ffc00b31, 0x8eb44a8768581511, 0xdb0c2e0d64f98fa7, 0x47b5481dbefa4fa4,
    ];
    let bit_len = (data.len() as u128).wrapping_mul(8);
    let mut msg = Vec::with_capacity(((data.len() + 17 + 127) / 128) * 128);
    msg.extend_from_slice(data);
    msg.push(0x80);
    while (msg.len() % 128) != 112 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(128) {
        let mut w = [0u64; 80];
        for i in 0..16 {
            let off = i * 8;
            w[i] = u64::from_be_bytes([
                chunk[off], chunk[off + 1], chunk[off + 2], chunk[off + 3],
                chunk[off + 4], chunk[off + 5], chunk[off + 6], chunk[off + 7],
            ]);
        }
        for i in 16..80 {
            let s0 = w[i - 15].rotate_right(1) ^ w[i - 15].rotate_right(8) ^ (w[i - 15] >> 7);
            let s1 = w[i - 2].rotate_right(19) ^ w[i - 2].rotate_right(61) ^ (w[i - 2] >> 6);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..80 {
            let s1 = e.rotate_right(14) ^ e.rotate_right(18) ^ e.rotate_right(41);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(SHA512_K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(28) ^ a.rotate_right(34) ^ a.rotate_right(39);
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

    let mut out = [0u8; 48];
    for (i, word) in h[..6].iter().enumerate() {
        out[i * 8..i * 8 + 8].copy_from_slice(&word.to_be_bytes());
    }
    out
}

// ---- HMAC helpers ----

pub fn hmac_md5(key: &[u8], msg: &[u8]) -> [u8; 16] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        k_block[..16].copy_from_slice(&md5(key));
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    for &b in &k_block {
        inner.push(b ^ 0x36);
    }
    inner.extend_from_slice(msg);
    let inner_hash = md5(&inner);

    let mut outer = [0u8; 64 + 16];
    for i in 0..64 {
        outer[i] = k_block[i] ^ 0x5c;
    }
    outer[64..].copy_from_slice(&inner_hash);
    md5(&outer)
}

pub fn hmac_sha256(key: &[u8], msg: &[u8]) -> [u8; 32] {
    let mut k_block = [0u8; 64];
    if key.len() > 64 {
        k_block[..32].copy_from_slice(&sha256(key));
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Vec::with_capacity(64 + msg.len());
    for &b in &k_block {
        inner.push(b ^ 0x36);
    }
    inner.extend_from_slice(msg);
    let inner_hash = sha256(&inner);

    let mut outer = [0u8; 64 + 32];
    for i in 0..64 {
        outer[i] = k_block[i] ^ 0x5c;
    }
    outer[64..].copy_from_slice(&inner_hash);
    sha256(&outer)
}

pub fn hmac_sha384(key: &[u8], msg: &[u8]) -> [u8; 48] {
    let mut k_block = [0u8; 128];
    if key.len() > 128 {
        k_block[..48].copy_from_slice(&sha384(key));
    } else {
        k_block[..key.len()].copy_from_slice(key);
    }
    let mut inner = Vec::with_capacity(128 + msg.len());
    for &b in &k_block {
        inner.push(b ^ 0x36);
    }
    inner.extend_from_slice(msg);
    let inner_hash = sha384(&inner);

    let mut outer = [0u8; 128 + 48];
    for i in 0..128 {
        outer[i] = k_block[i] ^ 0x5c;
    }
    outer[128..].copy_from_slice(&inner_hash);
    sha384(&outer)
}

// ---- Pure-Rust BLAKE2b (RFC 7693) ----

const BLAKE2B_IV: [u64; 8] = [
    0x6a09e667f3bcc908, 0xbb67ae8584caa73b, 0x3c6ef372fe94f82b, 0xa54ff53a5f1d36f1,
    0x510e527fade682d1, 0x9b05688c2b3e6c1f, 0x1f83d9abfb41bd6b, 0x5be0cd19137e2179,
];

const BLAKE2B_SIGMA: [[usize; 16]; 12] = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
    [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
    [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
    [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
    [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
    [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
    [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
    [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
    [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];

#[inline(always)]
fn blake2b_g(v: &mut [u64; 16], a: usize, b: usize, c: usize, d: usize, x: u64, y: u64) {
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(x);
    v[d] = (v[d] ^ v[a]).rotate_right(32);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(24);
    v[a] = v[a].wrapping_add(v[b]).wrapping_add(y);
    v[d] = (v[d] ^ v[a]).rotate_right(16);
    v[c] = v[c].wrapping_add(v[d]);
    v[b] = (v[b] ^ v[c]).rotate_right(63);
}

fn blake2b_compress(h: &mut [u64; 8], block: &[u8; 128], t: u128, last: bool) {
    let mut m = [0u64; 16];
    for i in 0..16 {
        let off = i * 8;
        m[i] = u64::from_le_bytes([
            block[off], block[off + 1], block[off + 2], block[off + 3],
            block[off + 4], block[off + 5], block[off + 6], block[off + 7],
        ]);
    }
    let mut v = [0u64; 16];
    v[..8].copy_from_slice(h);
    v[8..].copy_from_slice(&BLAKE2B_IV);
    v[12] ^= t as u64;
    v[13] ^= (t >> 64) as u64;
    if last {
        v[14] = !v[14];
    }

    for s in &BLAKE2B_SIGMA {
        blake2b_g(&mut v, 0, 4, 8, 12, m[s[0]], m[s[1]]);
        blake2b_g(&mut v, 1, 5, 9, 13, m[s[2]], m[s[3]]);
        blake2b_g(&mut v, 2, 6, 10, 14, m[s[4]], m[s[5]]);
        blake2b_g(&mut v, 3, 7, 11, 15, m[s[6]], m[s[7]]);
        blake2b_g(&mut v, 0, 5, 10, 15, m[s[8]], m[s[9]]);
        blake2b_g(&mut v, 1, 6, 11, 12, m[s[10]], m[s[11]]);
        blake2b_g(&mut v, 2, 7, 8, 13, m[s[12]], m[s[13]]);
        blake2b_g(&mut v, 3, 4, 9, 14, m[s[14]], m[s[15]]);
    }

    for i in 0..8 {
        h[i] ^= v[i] ^ v[i + 8];
    }
}

pub fn blake2b(data: &[u8], key: &[u8], out_len: usize) -> Vec<u8> {
    assert!((1..=64).contains(&out_len));
    assert!(key.len() <= 64);

    let mut h = BLAKE2B_IV;
    h[0] ^= 0x0101_0000 ^ ((key.len() as u64) << 8) ^ (out_len as u64);

    let mut buf = [0u8; 128];
    let mut buf_len = 0usize;
    let mut t = 0u128;

    if !key.is_empty() {
        buf[..key.len()].copy_from_slice(key);
        buf_len = 128;
    }

    let mut pos = 0usize;
    while pos < data.len() {
        if buf_len == 128 {
            t += 128;
            blake2b_compress(&mut h, &buf, t, false);
            buf = [0u8; 128];
            buf_len = 0;
        }
        let take = (128 - buf_len).min(data.len() - pos);
        buf[buf_len..buf_len + take].copy_from_slice(&data[pos..pos + take]);
        buf_len += take;
        pos += take;
    }

    t += buf_len as u128;
    for b in &mut buf[buf_len..] {
        *b = 0;
    }
    blake2b_compress(&mut h, &buf, t, true);

    let mut full = [0u8; 64];
    for (i, word) in h.iter().enumerate() {
        full[i * 8..i * 8 + 8].copy_from_slice(&word.to_le_bytes());
    }
    full[..out_len].to_vec()
}

// ---- Legacy WordPress Portable Phpass ($P$ / $H$) ----

const PHPASS_ITOA64: &[u8; 64] =
    b"./0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

fn phpass_encode64(input: &[u8]) -> String {
    let mut out = String::with_capacity((input.len() * 4 + 2) / 3);
    let mut i = 0usize;
    while i < input.len() {
        let mut value = input[i] as u32;
        i += 1;
        out.push(PHPASS_ITOA64[(value & 0x3f) as usize] as char);
        if i < input.len() {
            value |= (input[i] as u32) << 8;
        }
        out.push(PHPASS_ITOA64[((value >> 6) & 0x3f) as usize] as char);
        if i >= input.len() {
            break;
        }
        i += 1;
        if i < input.len() {
            value |= (input[i] as u32) << 16;
        }
        out.push(PHPASS_ITOA64[((value >> 12) & 0x3f) as usize] as char);
        if i >= input.len() {
            break;
        }
        i += 1;
        out.push(PHPASS_ITOA64[((value >> 18) & 0x3f) as usize] as char);
    }
    out
}

fn phpass_crypt_private(password: &str, setting: &str) -> Option<String> {
    let sb = setting.as_bytes();
    if sb.len() < 12 {
        return None;
    }
    if !(&sb[0..3] == b"$P$" || &sb[0..3] == b"$H$") {
        return None;
    }
    let count_log2 = PHPASS_ITOA64.iter().position(|&c| c == sb[3])?;
    if !(7..=30).contains(&count_log2) {
        return None;
    }
    let salt = &sb[4..12];
    let pw = password.as_bytes();

    let mut buf = Vec::with_capacity(salt.len().max(16) + pw.len());
    buf.extend_from_slice(salt);
    buf.extend_from_slice(pw);
    let mut hash = md5(&buf);

    let count = 1u32 << count_log2;
    for _ in 0..count {
        buf.clear();
        buf.extend_from_slice(&hash);
        buf.extend_from_slice(pw);
        hash = md5(&buf);
    }

    let mut out = String::with_capacity(34);
    out.push_str(&setting[..12]);
    out.push_str(&phpass_encode64(&hash));
    Some(out)
}

pub fn phpass_hash(password: &str, count_log2: u8, salt8: &[u8; 8]) -> Result<String, String> {
    if !(7..=30).contains(&count_log2) {
        return Err(format!("invalid phpass count_log2: {count_log2}"));
    }
    let mut setting = String::with_capacity(12);
    setting.push_str("$P$");
    setting.push(PHPASS_ITOA64[count_log2 as usize] as char);
    for &b in salt8 {
        setting.push(PHPASS_ITOA64[(b & 0x3f) as usize] as char);
    }
    phpass_crypt_private(password, &setting).ok_or_else(|| "phpass generation failed".to_string())
}

pub fn phpass_verify(password: &str, stored_hash: &str) -> bool {
    if password.len() > 4096 || stored_hash.len() != 34 {
        return false;
    }
    let Some(computed) = phpass_crypt_private(password, stored_hash) else {
        return false;
    };
    ct_eq(computed.as_bytes(), stored_hash.as_bytes())
}

// ---- WordPress 7.1.5 Password Hashing & Verification ----

const WP_BCRYPT_HMAC_KEY: &[u8] = b"wp-sha384";
const WP_FAST_HASH_KEY: &[u8] = b"wp_fast_hash_6.8+";

fn wp_prehash_password(password: &str) -> String {
    let digest = hmac_sha384(WP_BCRYPT_HMAC_KEY, password.trim().as_bytes());
    base64_std(&digest)
}

/// Hashes a password in WordPress 7.1.5 `$wp$2y$` format using caller-provided 16-byte CSPRNG salt.
pub fn wp_hash_password_with_salt(password: &str, cost: u8, salt16: &[u8; 16]) -> Result<String, String> {
    if password.len() > 4096 {
        return Err("password exceeds 4096 bytes".to_string());
    }
    let prehashed = wp_prehash_password(password);
    let bcrypt_hash = hash_bcrypt(&prehashed, cost, salt16, "$2y$")?;
    Ok(format!("$wp{bcrypt_hash}"))
}

/// Verifies a password against any WordPress 7.1.5 / legacy hash format in constant time:
/// - `$wp$2y$` / `$wp$2b$` / `$wp$2a$` (WP 6.8+ / 7.1.5 HMAC-SHA384 + bcrypt)
/// - `$P$` / `$H$` (legacy portable phpass MD5 stretching)
/// - 32-char lowercase hex MD5 (legacy pre-2.5)
/// - Raw `$2a$` / `$2b$` / `$2y$` bcrypt
pub fn wp_check_password(password: &str, stored_hash: &str) -> bool {
    if stored_hash.is_empty() || password.len() > 4096 {
        return false;
    }
    if stored_hash.len() == 32 && stored_hash.bytes().all(|b| b.is_ascii_hexdigit()) {
        let computed = hex_lower(&md5(password.as_bytes()));
        return ct_eq(computed.as_bytes(), stored_hash.to_ascii_lowercase().as_bytes());
    }
    if let Some(inner_bcrypt) = stored_hash.strip_prefix("$wp") {
        let prehashed = wp_prehash_password(password);
        return verify_bcrypt(&prehashed, inner_bcrypt);
    }
    if stored_hash.starts_with("$P$") || stored_hash.starts_with("$H$") {
        return phpass_verify(password, stored_hash);
    }
    verify_bcrypt(password, stored_hash)
}

/// WordPress 6.8+ / 7.1.5 `wp_fast_hash`: keyed BLAKE2b-240 (30 bytes) encoded in URL-safe unpadded Base64.
pub fn wp_fast_hash(message: &str) -> String {
    let digest = blake2b(message.as_bytes(), WP_FAST_HASH_KEY, 30);
    format!("$generic${}", base64_urlsafe_nopad(&digest))
}

/// WordPress `wp_verify_fast_hash`: verifies `$generic$` BLAKE2b-240 hashes (or legacy phpass fallback).
pub fn wp_verify_fast_hash(message: &str, stored_hash: &str) -> bool {
    if !stored_hash.starts_with("$generic$") {
        return phpass_verify(message, stored_hash);
    }
    let expected = wp_fast_hash(message);
    ct_eq(expected.as_bytes(), stored_hash.as_bytes())
}

// ---- WordPress Nonce & Auth Cookie Helpers ----

/// WordPress `wp_hash($data, $scheme)` = `hash_hmac('md5', $data, $salt)`.
pub fn wp_hash_md5_hex(data: &str, salt: &str) -> String {
    hex_lower(&hmac_md5(salt.as_bytes(), data.as_bytes()))
}

/// WordPress `wp_create_nonce`: `substr(wp_hash("{tick}|{action}|{uid}|{token}", nonce_salt), -12, 10)`.
pub fn wp_create_nonce(tick: u64, action: &str, uid: u64, token: &str, nonce_salt: &str) -> String {
    let payload = format!("{tick}|{action}|{uid}|{token}");
    let h = wp_hash_md5_hex(&payload, nonce_salt);
    h[h.len() - 12..h.len() - 2].to_string()
}

/// WordPress `wp_verify_nonce`: returns `1` (current tick), `2` (previous tick), or `0` (invalid).
pub fn wp_verify_nonce(
    nonce: &str,
    tick: u64,
    action: &str,
    uid: u64,
    token: &str,
    nonce_salt: &str,
) -> u8 {
    if nonce.len() != 10 {
        return 0;
    }
    let expected_cur = wp_create_nonce(tick, action, uid, token, nonce_salt);
    if ct_eq(nonce.as_bytes(), expected_cur.as_bytes()) {
        return 1;
    }
    if tick > 0 {
        let expected_prev = wp_create_nonce(tick - 1, action, uid, token, nonce_salt);
        if ct_eq(nonce.as_bytes(), expected_prev.as_bytes()) {
            return 2;
        }
    }
    0
}

fn pass_fragment(user_pass: &str) -> &str {
    if (user_pass.starts_with("$P$") || user_pass.starts_with("$2y$")) && user_pass.len() >= 12 {
        &user_pass[8..12]
    } else if user_pass.len() >= 4 {
        &user_pass[user_pass.len() - 4..]
    } else {
        user_pass
    }
}

/// Generates a WordPress `wordpress_logged_in_*` / auth cookie value:
/// `{user_login}|{expiration}|{token}|{HMAC-SHA256}`
pub fn wp_generate_auth_cookie(
    user_login: &str,
    user_pass: &str,
    expiration: u64,
    token: &str,
    scheme_salt: &str,
) -> String {
    let frag = pass_fragment(user_pass);
    let key = wp_hash_md5_hex(
        &format!("{user_login}|{frag}|{expiration}|{token}"),
        scheme_salt,
    );
    let mac = hex_lower(&hmac_sha256(
        key.as_bytes(),
        format!("{user_login}|{expiration}|{token}").as_bytes(),
    ));
    format!("{user_login}|{expiration}|{token}|{mac}")
}

/// Verifies a WordPress auth cookie value in constant time, returning `(user_login, expiration, token)` if valid and unexpired.
pub fn wp_verify_auth_cookie(
    cookie: &str,
    user_pass: &str,
    now_sec: u64,
    scheme_salt: &str,
) -> Option<(String, u64, String)> {
    let mut parts = cookie.split('|');
    let user_login = parts.next()?;
    let exp_str = parts.next()?;
    let token = parts.next()?;
    let mac = parts.next()?;
    if parts.next().is_some() || user_login.is_empty() || token.is_empty() || mac.len() != 64 {
        return None;
    }
    let expiration = exp_str.parse::<u64>().ok()?;
    if expiration < now_sec {
        return None;
    }
    let frag = pass_fragment(user_pass);
    let key = wp_hash_md5_hex(
        &format!("{user_login}|{frag}|{expiration}|{token}"),
        scheme_salt,
    );
    let expected = hex_lower(&hmac_sha256(
        key.as_bytes(),
        format!("{user_login}|{expiration}|{token}").as_bytes(),
    ));
    if !ct_eq(mac.as_bytes(), expected.as_bytes()) {
        return None;
    }
    Some((user_login.to_string(), expiration, token.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc_hash_vectors() {
        assert_eq!(hex_lower(&md5(b"")), "d41d8cd98f00b204e9800998ecf8427e");
        assert_eq!(hex_lower(&md5(b"abc")), "900150983cd24fb0d6963f7d28e17f72");
        assert_eq!(
            hex_lower(&sha256(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            hex_lower(&sha384(b"abc")),
            "cb00753f45a35e8bb5a03d699ac65007272c32ab0eded1631a8b605a43ff5bed8086072ba1e7cc2358baeca134c825a7"
        );
        // RFC 7693 BLAKE2b-512("abc")
        assert_eq!(
            hex_lower(&blake2b(b"abc", b"", 64)),
            "ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d17d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923"
        );
    }

    #[test]
    fn wp_715_bcrypt_hash_and_verify() {
        let salt = [0x11u8; 16];
        let hash = wp_hash_password_with_salt("correct horse battery staple", 4, &salt).unwrap();
        assert!(hash.starts_with("$wp$2y$04$"));
        assert_eq!(hash.len(), 63);
        assert!(wp_check_password("correct horse battery staple", &hash));
        assert!(wp_check_password("  correct horse battery staple  ", &hash));
        assert!(!wp_check_password("wrong password", &hash));

        // Long password > 72 bytes preserves entropy beyond byte 72 via HMAC-SHA384
        let long_a = format!("{}A", "x".repeat(80));
        let long_b = format!("{}B", "x".repeat(80));
        let long_hash = wp_hash_password_with_salt(&long_a, 4, &salt).unwrap();
        assert!(wp_check_password(&long_a, &long_hash));
        assert!(!wp_check_password(&long_b, &long_hash));
    }

    #[test]
    fn legacy_phpass_and_md5() {
        let ph = phpass_hash("secret123", 8, b"12345678").unwrap();
        assert!(ph.starts_with("$P$"));
        assert_eq!(ph.len(), 34);
        assert!(wp_check_password("secret123", &ph));
        assert!(!wp_check_password("secret124", &ph));

        // $H$ variant (phpBB / WP compat)
        let h_variant = format!("$H${}", &ph[3..]);
        assert!(wp_check_password("secret123", &h_variant));

        // Legacy raw MD5
        assert!(wp_check_password("abc", "900150983cd24fb0d6963f7d28e17f72"));
        assert!(!wp_check_password("abd", "900150983cd24fb0d6963f7d28e17f72"));
    }

    #[test]
    fn fast_hash_blake2b_240() {
        let h = wp_fast_hash("app-password-token-1234");
        assert!(h.starts_with("$generic$"));
        // 30 bytes base64 unpadded = 40 chars
        assert_eq!(h.len(), "$generic$".len() + 40);
        assert!(wp_verify_fast_hash("app-password-token-1234", &h));
        assert!(!wp_verify_fast_hash("app-password-token-1235", &h));
    }

    #[test]
    fn nonce_and_auth_cookie_roundtrip() {
        let salt = "test-nonce-salt";
        let nonce = wp_create_nonce(100, "wp_rest", 1, "sess-abc", salt);
        assert_eq!(nonce.len(), 10);
        assert_eq!(wp_verify_nonce(&nonce, 100, "wp_rest", 1, "sess-abc", salt), 1);
        assert_eq!(wp_verify_nonce(&nonce, 101, "wp_rest", 1, "sess-abc", salt), 2);
        assert_eq!(wp_verify_nonce(&nonce, 102, "wp_rest", 1, "sess-abc", salt), 0);
        assert_eq!(wp_verify_nonce(&nonce, 100, "other", 1, "sess-abc", salt), 0);

        let pass_hash = wp_hash_password_with_salt("adminpass", 4, &[7u8; 16]).unwrap();
        let cookie = wp_generate_auth_cookie("admin", &pass_hash, 2_000_000_000, "tok123", "logged-in-salt");
        let parsed = wp_verify_auth_cookie(&cookie, &pass_hash, 1_700_000_000, "logged-in-salt");
        assert_eq!(parsed, Some(("admin".to_string(), 2_000_000_000, "tok123".to_string())));
        // Expired
        assert_eq!(wp_verify_auth_cookie(&cookie, &pass_hash, 2_000_000_001, "logged-in-salt"), None);
        // Password rotated
        assert_eq!(wp_verify_auth_cookie(&cookie, "$wp$2y$04$changed", 1_700_000_000, "logged-in-salt"), None);
    }
}

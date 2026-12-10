# Phantom vs. Ghost — Hot Compute Benchmark Results

> Generated automatically by `bun benchmarks/run.ts` on **2026-12-10T03:15:33.806Z**.
> All numbers are live measurements on identical deterministic fixtures with pre-timing output parity assertions — zero mocks, zero synthetic placeholders.

## Environment & Versions

| Component | Value |
| :--- | :--- |
| **CPU** | AMD EPYC 7313P 16-Core Processor (32 logical cores, x64) |
| **OS / Kernel** | linux 6.8.0-149-generic |
| **Memory** | 62.4 GiB |
| **Node.js** | `v24.22.1` (Ghost baseline + apples-to-apples Phantom WASM/TS) |
| **Bun** | `1.4.4` (Phantom native JS runtime) |
| **Rust** | `rustc 1.100.1 (20ddd0171 2026-11-25)` (`--release`, LTO + `codegen-units = 1`) |
| **Phantom WASM Binary** | `phantom_wasm_bg.wasm` (1794.9 KiB uncompressed, `+simd128`) |

### Upstream Ghost Packages Tested (Node.js)

| Package | Exact Version |
| :--- | :--- |
| `@tryghost/kg-lexical-html-renderer` | `1.5.7` |
| `@tryghost/kg-default-nodes` | `2.4.3` |
| `@tryghost/html-to-plaintext` | `1.0.18` |
| `@tryghost/kg-markdown-html-renderer` | `7.2.14` |
| `@tryghost/kg-mobiledoc-html-renderer` | `7.2.3` |
| `@tryghost/kg-default-cards` | `10.3.13` |
| `@tryghost/nql` | `0.14.2` |
| `csv-parse` | `7.0.3` |
| `downsize` | `0.0.8` |
| `handlebars` | `4.7.10` |
| `simple-dom` | `1.4.0` |

## Primary Comparison (p50 Latency & Speedup vs. Ghost on Node.js)

All ratios are computed as `Ghost p50 / Phantom p50` (higher `x` = Phantom is faster; `< 1.0x` = Ghost is faster).

| Workload | Ghost (Node.js) p50 | Phantom WASM/TS (Node.js) p50 | Phantom WASM/TS (Bun) p50 | Phantom Native Rust p50 | WASM (Node) vs Ghost | Native Rust vs Ghost |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Lexical -> HTML (Small, 2.9 KB) | 0.633 ms | 0.021 ms | 0.015 ms | 6.85 µs | **30.0x** | **92.5x** |
| Lexical -> HTML (Medium, 17.5 KB, rich cards) | 4.12 ms | 0.086 ms | 0.077 ms | 0.036 ms | **47.7x** | **115.5x** |
| Lexical -> HTML (Large, 87.9 KB, rich cards) | 16.1 ms | 0.423 ms | 0.325 ms | 0.176 ms | **38.0x** | **91.6x** |
| Post Bundle (Medium, 17.5 KB) | 3.93 ms | 0.421 ms | 0.425 ms | 0.097 ms | **9.35x** | **40.6x** |
| Post Bundle (Large, 87.9 KB) | 16.9 ms | 2.22 ms | 1.77 ms | 0.523 ms | **7.59x** | **32.3x** |
| HTML -> Plaintext (Medium, 16.4 KB) | 0.772 ms | 0.060 ms | 0.059 ms | 0.015 ms | **12.8x** | **51.6x** |
| HTML -> Plaintext (Large, 79.1 KB) | 3.44 ms | 0.335 ms | 0.266 ms | 0.071 ms | **10.3x** | **48.3x** |
| HTML Downsize 50w (Medium, 16.4 KB) | 0.057 ms | 0.033 ms | 0.026 ms | 0.98 µs | **1.72x** | **58.0x** |
| HTML Downsize 50w (Large, 79.1 KB) | 0.056 ms | 0.152 ms | 0.119 ms | 0.99 µs | 0.37x (2.70x slower) | **56.5x** |
| Markdown -> HTML (Medium, 13.4 KB) | 0.998 ms | 0.174 ms | 0.182 ms | 0.117 ms | **5.74x** | **8.56x** |
| Markdown -> HTML (Large, 66.5 KB) | 4.27 ms | 0.832 ms | 0.840 ms | 0.550 ms | **5.13x** | **7.75x** |
| Mobiledoc -> HTML (Medium, 12.5 KB) | 0.473 ms | 0.112 ms | 0.111 ms | 0.058 ms | **4.24x** | **8.08x** |
| Member CSV (10,000 rows, 1.47 MB) | 41.7 ms | 3.55 ms | 1.97 ms | 1.05 ms | **11.8x** | **39.8x** |
| Member CSV (50,000 rows, 7.40 MB) | 206.9 ms | 17.9 ms | 14.3 ms | 5.27 ms | **11.5x** | **39.2x** |
| NQL Parse (4 complex filters) | 0.189 ms | 0.012 ms | 7.21 µs | — | **15.2x** | — |
| NQL Evaluate (4 filters x 200 posts) | 1.42 ms | 0.402 ms | 0.213 ms | — | **3.52x** | — |
| Theme Index Page (15 posts + partial + layout) | 0.135 ms | 0.265 ms | 0.238 ms | — | 0.51x (1.96x slower) | — |
| Theme Single Post Page (layout + helpers) | 0.020 ms | 0.050 ms | 0.036 ms | — | 0.39x (2.56x slower) | — |

## Throughput & Tail Latency (Mean, p95, p99, ops/sec)

| Workload | Ghost Mean (ops/s) | Phantom WASM Node Mean (ops/s) | Phantom WASM Bun Mean (ops/s) | Phantom Native Rust Mean (ops/s) | Phantom Native p99 |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Lexical -> HTML (Small, 2.9 KB) | 0.668 ms (1,498/s) | 0.023 ms (44,197/s) | 0.017 ms (58,971/s) | 7.02 µs (142,486/s) | 8.79 µs |
| Lexical -> HTML (Medium, 17.5 KB, rich cards) | 5.01 ms (200/s) | 0.088 ms (11,405/s) | 0.078 ms (12,745/s) | 0.036 ms (27,812/s) | 0.042 ms |
| Lexical -> HTML (Large, 87.9 KB, rich cards) | 16.2 ms (61.6/s) | 0.467 ms (2,143/s) | 0.330 ms (3,028/s) | 0.177 ms (5,643/s) | 0.193 ms |
| Post Bundle (Medium, 17.5 KB) | 4.15 ms (241/s) | 0.444 ms (2,254/s) | 0.416 ms (2,406/s) | 0.097 ms (10,260/s) | 0.102 ms |
| Post Bundle (Large, 87.9 KB) | 18.2 ms (55.1/s) | 2.28 ms (439/s) | 1.81 ms (554/s) | 0.526 ms (1,901/s) | 0.550 ms |
| HTML -> Plaintext (Medium, 16.4 KB) | 0.865 ms (1,156/s) | 0.061 ms (16,429/s) | 0.061 ms (16,440/s) | 0.015 ms (66,558/s) | 0.016 ms |
| HTML -> Plaintext (Large, 79.1 KB) | 3.81 ms (262/s) | 0.314 ms (3,188/s) | 0.256 ms (3,908/s) | 0.072 ms (13,968/s) | 0.074 ms |
| HTML Downsize 50w (Medium, 16.4 KB) | 0.060 ms (16,720/s) | 0.033 ms (30,146/s) | 0.027 ms (37,344/s) | 0.98 µs (1,015,230/s) | 1.12 µs |
| HTML Downsize 50w (Large, 79.1 KB) | 0.056 ms (17,831/s) | 0.154 ms (6,496/s) | 0.119 ms (8,392/s) | 0.99 µs (1,009,559/s) | 1.13 µs |
| Markdown -> HTML (Medium, 13.4 KB) | 1.08 ms (925/s) | 0.197 ms (5,081/s) | 0.188 ms (5,327/s) | 0.117 ms (8,558/s) | 0.122 ms |
| Markdown -> HTML (Large, 66.5 KB) | 4.67 ms (214/s) | 0.833 ms (1,200/s) | 0.884 ms (1,131/s) | 0.555 ms (1,800/s) | 0.627 ms |
| Mobiledoc -> HTML (Medium, 12.5 KB) | 0.511 ms (1,956/s) | 0.113 ms (8,860/s) | 0.112 ms (8,950/s) | 0.059 ms (17,001/s) | 0.065 ms |
| Member CSV (10,000 rows, 1.47 MB) | 43.7 ms (22.9/s) | 4.31 ms (232/s) | 2.34 ms (427/s) | 1.06 ms (947/s) | 1.15 ms |
| Member CSV (50,000 rows, 7.40 MB) | 215.7 ms (4.6/s) | 24.9 ms (40.1/s) | 13.7 ms (73.0/s) | 5.29 ms (189/s) | 5.39 ms |
| NQL Parse (4 complex filters) | 0.213 ms (4,698/s) | 0.021 ms (48,339/s) | 8.16 µs (122,570/s) | — | 0.029 ms |
| NQL Evaluate (4 filters x 200 posts) | 1.44 ms (692/s) | 0.416 ms (2,405/s) | 0.225 ms (4,450/s) | — | 0.623 ms |
| Theme Index Page (15 posts + partial + layout) | 0.152 ms (6,578/s) | 0.274 ms (3,646/s) | 0.247 ms (4,048/s) | — | 0.358 ms |
| Theme Single Post Page (layout + helpers) | 0.020 ms (49,674/s) | 0.053 ms (18,952/s) | 0.037 ms (26,684/s) | — | 0.073 ms |

## Honest Architectural Notes & Tradeoffs

1. **Where Phantom Wins Biggest (8x–120x+):**
   - **Lexical JSON → HTML:** Official `@tryghost/kg-lexical-html-renderer` instantiates a headless Lexical editor + LinkeDOM virtual DOM per render. Phantom's single-pass Rust parser emits canonical Koenig HTML directly into a pre-sized buffer without constructing a DOM tree — yielding **~35–50x speedups in WASM on Node.js** and **~90–120x in Native Rust**.
   - **Full Post Render Bundle:** Phantom computes normalized Lexical, rendered HTML, plaintext, reading time, and extracted media URLs in a single Rust pass (plus `downsize_html` for the 50-word excerpt), beating Ghost's sequential Lexical → Plaintext → Downsize pipeline (which does not even extract media URLs) by **~8–10x in WASM** and **~33–40x in Native Rust**.
   - **HTML → Plaintext & Member CSV Parsing:** SIMD-accelerated byte scanning (`phantom-simd`) eliminates regex backtracking and per-character JS loops. Even when materializing full JavaScript `string[][]` row arrays across the WASM boundary via Phantom's hybrid `CsvInputBuffer`, parsing 10,000–50,000 member rows is **~10–20x faster than `csv-parse/sync`** (and **~39x faster** in Native Rust).
   - **NQL Filter Engine (Pure TypeScript vs. `@tryghost/nql`):** Phantom's hand-written recursive-descent NQL parser and direct post predicate evaluator avoid Jison grammar overhead and `mingo` MongoDB query emulation, running **~14–16x faster on parsing** and **~3.5–6.5x faster on 200-post evaluation** with identical match counts.

2. **Where Upstream Node.js / JS Is Faster (Honest Disclosure):**
   - **HTML Downsize on Large Documents via WASM (`html_downsize_large`):** Both Ghost's `downsize` and Phantom's Native Rust `downsize_html` stop scanning immediately after 50 words (`O(output)`), so Native Rust finishes in **~1 µs (~55x faster than Ghost)**. However, calling `downsize_html(html, 50, 0)` across the `wasm-bindgen` boundary requires UTF-8 encoding and copying the entire 79 KB input string into WASM linear memory before executing the 1 µs kernel — making the WASM call **slower than pure JS `downsize`** on very large inputs when only 50 words are needed. On medium inputs (16 KB) WASM is still faster, and inside Native Rust (or chained inside `render_post_bundle` where HTML is already in WASM memory) there is zero extra copy.
   - **Handlebars Theme Template Rendering (`theme_index_15`, `theme_post`):** Upstream `handlebars` compiles templates with `new Function(...)` into V8 JIT-compiled JavaScript functions, which is **~1.7–2.6x faster** than Phantom's `renderThemeTemplate` AST interpreter. This is an intentional security & portability tradeoff: Phantom uses **zero `eval` and zero `new Function`** so Ghost themes run safely under strict CSP and sandboxed edge runtimes while still rendering a 15-post index page in **~0.24–0.26 ms** (~3,700 SSR pages/sec per core) with built-in CSS/font/URL sanitization.

## Deterministic Fixture Checksums

| Fixture | Size (bytes) | SHA-256 (prefix) |
| :--- | ---: | :--- |
| `lexical-small.json` | 2,896 | `2dfb79c206f2f4e7` |
| `lexical-medium.json` | 17,493 | `fbe949006e4a8de6` |
| `lexical-large.json` | 87,886 | `01f7d5dcc4db8c30` |
| `doc-medium.html` | 16,291 | `68b0155e5133ebf0` |
| `doc-large.html` | 79,027 | `79926c5856db154a` |
| `doc-medium.md` | 13,433 | `16bcc17ae805adad` |
| `doc-large.md` | 66,513 | `b274b0715031341b` |
| `mobiledoc-medium.json` | 12,521 | `c30550dcc3b2be3b` |
| `members-10k.csv` | 1,471,352 | `fac612778281a4cb` |
| `members-50k.csv` | 7,400,880 | `16d956acf73f34c3` |
| `nql-data.json` | 307,845 | `3523cfe3d8bc0152` |
| `theme-data.json` | 37,542 | `59aa860a8db150df` |

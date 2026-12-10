# Phantom vs. Ghost — Hot Compute Benchmark Suite

A reproducible, apples-to-apples benchmark suite comparing **`spookysh/phantom`** (Native Rust & WebAssembly `+simd128` + TypeScript) against **official upstream Ghost npm packages** running on **Node.js**.

See [**RESULTS.md**](./RESULTS.md) for the latest measured numbers, hardware/runtime disclosure, and honest architectural takeaways.

---

## Methodology

1. **Real Upstream Ghost Packages (Zero Mocks):**
   - Every Ghost baseline runs the actual npm packages used by Ghost 6.x on **Node.js** (V8):
     - `@tryghost/kg-lexical-html-renderer` + `@tryghost/kg-default-nodes`
     - `@tryghost/html-to-plaintext`
     - `@tryghost/kg-markdown-html-renderer`
     - `@tryghost/kg-mobiledoc-html-renderer` + `@tryghost/kg-default-cards` + `simple-dom`
     - `@tryghost/nql`
     - `csv-parse/sync`
     - `downsize`
     - `handlebars` (precompiled JIT templates)
   - `benchmarks/package.json` is intentionally isolated outside `pnpm-workspace.yaml` so these benchmark-only dependencies never enter `@spookysh/phantom`.

2. **Apples-to-Apples Runtimes:**
   - **Ghost (Node.js):** Official upstream packages on Node.js.
   - **Phantom WASM/TS (Node.js):** Same Node.js V8 process running compiled `crates/phantom-wasm/pkg/phantom_wasm_bg.wasm` (`+simd128`) and `@spookysh/phantom` NQL / Theme modules — isolating engine architecture from JS runtime differences.
   - **Phantom WASM/TS (Bun):** Same Phantom WASM/TS runner on Bun (Phantom's standalone server runtime).
   - **Phantom Native Rust:** Standalone `--release` binary (`benchmarks/rust-bench/`, LTO + `codegen-units = 1`) invoking `phantom-core`, `phantom-lexical`, `phantom-html`, `phantom-markdown`, and `phantom-kernels` directly with zero JS/WASM marshalling.

3. **Deterministic Byte-Identical Fixtures:**
   - `benchmarks/fixtures/generate.ts` deterministically generates 12 fixtures (with SHA-256 checksums recorded in `results.json` and `RESULTS.md`) into `benchmarks/.cache/fixtures/` (gitignored):
     - Small (~2.9 KB), Medium (~17.5 KB), and Large (~87.9 KB) rich Koenig Lexical JSON posts (headings, paragraphs, inline formatting, links, lists, blockquotes, code blocks, callout/image/bookmark/toggle cards)
     - Medium (~16.4 KB) and Large (~79.1 KB) rich rendered HTML documents (entities, figures, blockquotes, lists, code, comments, `<style>`/`<script>`)
     - Medium (~13.4 KB) and Large (~66.5 KB) technical Markdown documents (GFM tables, fenced code blocks, nested lists, blockquotes, links)
     - Legacy Ghost 4.x/5.x Mobiledoc v0.3.1 JSON post with Koenig cards
     - 10,000-row (1.47 MB) and 50,000-row (7.40 MB) realistic member CSVs with quoted fields, escaped quotes `""`, multi-label cells, and UTF-8 names
     - 4 complex NQL filter expressions + 200 hydrated Ghost posts
     - Ghost-compatible Handlebars theme (`default.hbs`, `index.hbs`, `post.hbs`, `partials/post-card.hbs`) with 15 index posts + rich single post

4. **Correctness & Timing Rigor:**
   - Every benchmark asserts output validity and cross-engine parity **before** timing starts (zero render errors, exact CSV row counts `10,001` / `50,001`, exact NQL match counts, exact 50-word downsize truncation, card markup checks).
   - Warmup runs prime JIT tiers and allocator caches before sampling.
   - Sub-millisecond operations use fixed-size batches per sample to eliminate clock quantization while reporting **p50, p95, p99, mean, min, max, ops/sec, and MB/sec**.
   - Member CSV WASM benchmarks include **full JS `string[][]` row materialization** (not just returning a row count from WASM) for a fair apples-to-apples comparison against `csv-parse/sync`.

---

## How to Reproduce

### Prerequisites

- Node.js 22+ (tested on Node.js 24)
- Bun 1.2+
- Rust toolchain (`cargo` / `rustc`)
- Compiled WASM bundle (`crates/phantom-wasm/pkg/phantom_wasm_bg.wasm` — run `pnpm build:wasm` from repo root if needed)

### 1. Install Official Ghost Benchmark Dependencies

```bash
cd benchmarks
npm install --no-package-lock
cd ..
```

### 2. Run the Full Suite

From the repository root:

```bash
pnpm bench
```

Or directly:

```bash
bun benchmarks/run.ts
```

This regenerates deterministic fixtures into `benchmarks/.cache/fixtures/`, builds `benchmarks/rust-bench` in `--release` mode, runs all four targets (Rust Native, Ghost on Node.js, Phantom WASM/TS on Node.js, Phantom WASM/TS on Bun), verifies output parity, prints a summary table, and updates:

- [`benchmarks/results.json`](./results.json)
- [`benchmarks/RESULTS.md`](./RESULTS.md)

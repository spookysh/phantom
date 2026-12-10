# Spooky Phantom (`spookysh/phantom`)

MIT open-source, Ghost 6.80-compatible publishing core built with Rust/WebAssembly compute kernels and canonical Effect v4 (`effect@4.2.0`).

`spookysh/phantom` powers [spooky.sh](https://spooky.sh) and runs standalone anywhere via Bun, SQLite, S3, and SMTP.

## Architecture

- **Rust/WASM Core (`crates/`):**
  - `phantom-core`, `phantom-lexical`, `phantom-koenig` — Canonical Lexical & Mobiledoc AST, 22 Koenig card renderers, Markdown round-trip, and 3-way document merge.
  - `phantom-wasm` — WebAssembly facade (`wasm32-unknown-unknown` + `simd128`) combining content kernels, `phantom-ext-host` (fuel-metered `wasmi` Tier-1 plugin sandbox), and Walrus content-addressed Blob ID encoding.
  - `phantom-ffi` — Panic-safe C ABI and Swift 6 FFI bindings (`SpookyFFI`).
  - `phantom-simd`, `phantom-json`, `phantom-html`, `phantom-markdown`, `phantom-kernels`, `phantom-walrus`, `phantom-ext-host`, `phantom-plugin-sdk`.
- **TypeScript Core (`packages/phantom` — `@spookysh/phantom`):**
  - Ghost 6.80-compatible Admin API (`/ghost/api/admin/*`), Content API (`/ghost/api/content/*`), Members API (`/members/api/*`), ActivityPub federation, NQL compiler, CSP-safe Handlebars AST interpreter, and starter themes (`Source`, `Casper`, `Edition`, `Headline`).
  - Clean Effect v4 ports (`@spookysh/phantom/ports`), schemas (`@spookysh/phantom/schema`), Tier-0 & Tier-1 WASM extensions (`@spookysh/phantom/extensions`), `@effect/ui` plugin UI kit (`@spookysh/phantom/ui-kit`), utilities (`@spookysh/phantom/utils`), and WASM loader (`@spookysh/phantom/wasm`).
- **Self-Hosted Adapters & Standalone Server:**
  - `adapters/sqlite-local` (`@spookysh/adapter-sqlite-local`) — Local SQLite + filesystem media implementation of all ports.
  - `adapters/s3-smtp` (`@spookysh/adapter-s3-smtp`) — S3-compatible SigV4 object storage + SMTP mail port adapters.
  - `apps/standalone` (`@spookysh/standalone`, bin `spooky-phantom`) & `Dockerfile` — Zero-config single-container self-hosted deployment.

## Quick Start

```bash
# Install workspace dependencies
pnpm install

# Run Rust tests and build WebAssembly bundles
cargo test --workspace
pnpm build:wasm

# Run firewall check, TypeScript typecheck, and unit tests
pnpm check
```

### Run Standalone (Bun)

```bash
bun apps/standalone/src/cli.ts --port 3000 --db ./data/spooky.db --title "My Publication"
```

### Run with Docker

```bash
docker build -t spooky-phantom .
docker run -p 3000:3000 -v phantom-data:/data spooky-phantom
```

### Benchmarks (Phantom vs. Official Ghost)

A reproducible hot-compute benchmark suite comparing Phantom (Native Rust, WASM `+simd128`, and TypeScript) against official upstream `@tryghost/*` packages on Node.js lives in [`benchmarks/`](./benchmarks/README.md) with measured results in [`benchmarks/RESULTS.md`](./benchmarks/RESULTS.md):

```bash
cd benchmarks && npm install --no-package-lock && cd ..
pnpm bench
```

## License

MIT — see [LICENSE](./LICENSE).

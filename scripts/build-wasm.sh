#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

WASM_OPT=""
if command -v wasm-opt >/dev/null 2>&1; then
  WASM_OPT="$(command -v wasm-opt)"
else
  for candidate in "$HOME"/.bun/install/cache/binaryen@*/bin/wasm-opt; do
    if [ -x "$candidate" ]; then
      WASM_OPT="$candidate"
      break
    fi
  done
fi

build_pkg() {
  local pkg_name="$1"
  local bin_stem="$2"
  local out_dir="$3"
  local opt_level="$4"
  local extra_rustflags="$5"
  local extra_opt_flags="$6"

  echo "==> Building ${pkg_name} -> ${out_dir}"
  if [ -n "$extra_rustflags" ]; then
    RUSTFLAGS="${RUSTFLAGS:+$RUSTFLAGS }${extra_rustflags}" \
    cargo build \
      --manifest-path "$ROOT/Cargo.toml" \
      -p "$pkg_name" \
      --target wasm32-unknown-unknown \
      --profile wasm-release
  else
    cargo build \
      --manifest-path "$ROOT/Cargo.toml" \
      -p "$pkg_name" \
      --target wasm32-unknown-unknown \
      --profile wasm-release
  fi

  mkdir -p "$out_dir"
  rm -f "$out_dir/${bin_stem}"*

  wasm-bindgen \
    "$ROOT/target/wasm32-unknown-unknown/wasm-release/${bin_stem}.wasm" \
    --target web \
    --out-dir "$out_dir"

  rm -f "$out_dir/.gitignore"

  if [ -n "$WASM_OPT" ]; then
    # shellcheck disable=SC2086
    "$WASM_OPT" "$opt_level" $extra_opt_flags "$out_dir/${bin_stem}_bg.wasm" -o "$out_dir/${bin_stem}_bg.wasm"
  fi

  ls -lh "$out_dir/${bin_stem}_bg.wasm"
  gzip -c "$out_dir/${bin_stem}_bg.wasm" | wc -c | awk -v name="$pkg_name" '{printf "%s gzipped .wasm: %.2f KiB\n", name, $1/1024}'
}

build_pkg "kage-wasm" "kage_wasm" "$ROOT/crates/kage-wasm/pkg" "-O3" "-C target-feature=+simd128" "--enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int"
build_pkg "fumi-wasm" "fumi_wasm" "$ROOT/crates/fumi-wasm/pkg" "-O3" "-C target-feature=+simd128" "--enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int"
build_pkg "spooky-walrus" "spooky_walrus" "$ROOT/crates/spooky-walrus/pkg" "-Oz" "" "--enable-bulk-memory --enable-nontrapping-float-to-int"

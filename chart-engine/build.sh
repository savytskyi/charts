#!/usr/bin/env bash
# Copyright (c) 2026 Kyrylo Savytskyi
# SPDX-License-Identifier: MIT

# Builds the chart engine WASM module into src/engine/wasm/ (committed artifacts).
#
#   chart-engine/build.sh          rebuild only when the engine sources changed (stamp in BUILD_INFO.json)
#   chart-engine/build.sh --force  rebuild unconditionally
#   chart-engine/build.sh --check  exit 1 when the committed artifacts are stale (no Rust needed)
#
# Needs the toolchain pinned in rust-toolchain.toml and the matching wasm-bindgen CLI.
# Normal frontend work never runs this: the frontend imports the committed artifacts.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
out="$here/../src/engine/wasm"
mode="${1:-}"
artifacts=(chart_wasm.js chart_wasm.d.ts chart_wasm_bg.wasm chart_wasm_bg.wasm.d.ts)

case "$mode" in
  ""|--force|--check) ;;
  *) echo "usage: $0 [--force|--check]" >&2; exit 2 ;;
esac

# Hash of everything that determines the binary: manifests, lockfile, toolchain pin and Rust sources.
source_hash() {
  (cd "$here" && { printf '%s\n' build.sh Cargo.lock rust-toolchain.toml Cargo.toml
    find crates -type f \( -name '*.rs' -o -name 'Cargo.toml' \); } \
    | LC_ALL=C sort | while read -r f; do printf '%s\n' "$f"; shasum -a 256 "$f" | cut -d' ' -f1; done) \
    | shasum -a 256 | cut -d' ' -f1
}

artifact_hash() {
  local file
  for file in "${artifacts[@]}"; do
    [[ -f "$1/$file" ]] || return 1
  done
  (cd "$1" && shasum -a 256 "${artifacts[@]}") | shasum -a 256 | cut -d' ' -f1
}

stamp_field() {
  sed -n "s/.*\"$1\": *\"\\([^\"]*\\)\".*/\\1/p" "$out/BUILD_INFO.json" 2>/dev/null || true
}

hash="$(source_hash)"
if [[ "$mode" != "--force" && "$(stamp_field sourceHash)" == "$hash" ]]; then
  if artifacts_hash="$(artifact_hash "$out")" && [[ "$(stamp_field artifactsSha256)" == "$artifacts_hash" ]]; then
    echo "chart engine WASM is up to date ($hash)"
    exit 0
  fi
fi
if [[ "$mode" == "--check" ]]; then
  echo "chart engine WASM is stale: run chart-engine/build.sh" >&2
  exit 1
fi

export PATH="$HOME/.cargo/bin:$PATH"
bindgen_version="$(sed -n 's/^wasm-bindgen = "=\([^"]*\)"/\1/p' "$here/Cargo.toml")"
if ! command -v wasm-bindgen >/dev/null || [[ "$(wasm-bindgen --version)" != "wasm-bindgen $bindgen_version" ]]; then
  echo "Install the matching CLI: cargo install wasm-bindgen-cli --version $bindgen_version --locked" >&2
  exit 1
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
# Path remapping keeps the checkout location out of the binary (reproducible across worktrees and machines).
export CARGO_ENCODED_RUSTFLAGS="$(printf '%s\037%s\037%s' \
  "--remap-path-prefix=$here=/chart-engine" \
  "--remap-path-prefix=${CARGO_HOME:-$HOME/.cargo}=/cargo" \
  "--remap-path-prefix=${RUSTUP_HOME:-$HOME/.rustup}=/rustup")"
(
  cd "$here"
  # A single codegen unit keeps function and data ordering stable across hosts.
  cargo build --locked --release --package chart-wasm --target wasm32-unknown-unknown --target-dir "$here/target" \
    --config profile.release.codegen-units=1 --config profile.release.incremental=false
  # Names can include host-dependent symbol hashes. CLI distributions also embed different producer metadata.
  wasm-bindgen --target web --remove-name-section --remove-producers-section --out-dir "$tmp/pkg" \
    "$here/target/wasm32-unknown-unknown/release/chart_wasm.wasm"
)

mkdir -p "$out"
artifacts_hash="$(artifact_hash "$tmp/pkg")"
for f in "${artifacts[@]}"; do cp "$tmp/pkg/$f" "$out/$f"; done
wasm_hash="$(shasum -a 256 "$out/chart_wasm_bg.wasm" | cut -d' ' -f1)"
cat > "$out/BUILD_INFO.json" <<EOF
{
  "sourceHash": "$hash",
  "wasmSha256": "$wasm_hash",
  "artifactsSha256": "$artifacts_hash",
  "rustc": "$(cd "$here" && rustc --version)",
  "wasmBindgen": "$(wasm-bindgen --version)",
  "command": "chart-engine/build.sh"
}
EOF
echo "built chart engine WASM $wasm_hash (sources $hash)"

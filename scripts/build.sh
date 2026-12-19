#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
tonk_dir="${TONK_DIR:-$root/tonk}"
if [ ! -f "$tonk_dir/Cargo.toml" ]; then
  echo "Missing Tonk checkout at $tonk_dir. Run: git submodule update --init --recursive" >&2
  exit 1
fi
out="$root/extension/runtime"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$tonk_dir/target/trails}"
export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_DEV_OPT_LEVEL=0
# Unoptimized Dialog reconciliation exceeds the default 1 MiB WASM stack.
(cd "$tonk_dir" && cargo rustc --locked -p tonk-ui --bin worker --target wasm32-unknown-unknown -- -C link-arg=-zstack-size=16777216)
stage=$(mktemp -d "$CARGO_TARGET_DIR/runtime.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
wasm-bindgen --target web --no-typescript --out-dir "$stage" "$CARGO_TARGET_DIR/wasm32-unknown-unknown/debug/worker.wasm"
rm -rf "$root/extension/library" "$root/extension/fonts"
mkdir -p "$root/extension/library" "$root/extension/fonts"
cp "$tonk_dir"/rust/tonk-ui/assets/in-agent/fonts/* "$root/extension/fonts/"
cp -R "$tonk_dir"/rust/tonk-core/assets/library/. "$root/extension/library/"
TONK_DIR="$tonk_dir" node "$root/scripts/build-prose.mjs"
node "$root/scripts/build-freeze-dry.mjs"
node "$root/scripts/publish-runtime.mjs" "$stage" "$out"

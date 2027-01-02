#!/bin/sh
# 当たり判定の計算(native/sim-core)を wasm にして、src/sim/sim-core.wasm.ts へ埋め込む。
# CI に Rust は無いので、Rust を直したら手元でこれを動かし、できた物を一緒に commit する。
set -eu
cd "$(dirname "$0")/.."
CRATE=native/sim-core
RUSTFLAGS="-C target-feature=+simd128 --remap-path-prefix=$PWD=." \
  cargo build --release --locked --target wasm32-unknown-unknown --manifest-path "$CRATE/Cargo.toml"
node scripts/embed-sim.mjs "$CRATE/target/wasm32-unknown-unknown/release/sim_core.wasm"

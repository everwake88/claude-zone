#!/usr/bin/env sh
# Compiles the cloth solver to WebAssembly and stores it as web/js/cloth.wasm.js
# (text, so the studio needs no special server settings). Needs clang and wasm-ld.
set -eu
cd "$(dirname "$0")"
TMP="$(mktemp -d)"
clang --target=wasm32 -O3 -ffast-math -msimd128 -mbulk-memory -nostdlib -fno-builtin-memset -fno-builtin-memcpy \
  -Wall -Wextra -Wno-unused-function -Wl,--no-entry -Wl,--export-memory -Wl,--initial-memory=4194304 -Wl,-z,stack-size=65536 \
  -o "$TMP/cloth.wasm" cloth.c
node -e '
const b=require("fs").readFileSync(process.argv[1]);
require("fs").writeFileSync("../web/js/cloth.wasm.js","// Built from engine/cloth.c by engine/build.sh. Do not edit.\nexport default \""+b.toString("base64")+"\";\n");
console.log("cloth.wasm",b.length,"bytes");' "$TMP/cloth.wasm"

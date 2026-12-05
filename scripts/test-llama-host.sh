#!/usr/bin/env bash
# Builds the phone's llama.cpp engine for this computer and runs its checks against real GGUF files (decision 296):
#   scripts/test-llama-host.sh model.gguf [more.gguf…]
# Needs scripts/fetch-llama.sh first, cmake and a C++ compiler.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
src="$here/android/app/src/main/cpp/host-test"
out="${LLAMA_HOST_BUILD:-$here/.cache/llama-host}"
mkdir -p "$(dirname "$out")"
cmake -S "$src" -B "$out" -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=ON > "$out.log" 2>&1 || { tail -30 "$out.log"; exit 1; }
cmake --build "$out" --target engine_test -j"$(nproc)" >> "$out.log" 2>&1 || { grep -E "error|Error" "$out.log" | head -30; exit 1; }
rc=0
for m in "$@"; do
  echo "=== $(basename "$m")"
  "$out/engine_test" "$m" 2>"$out.stderr" || rc=1
done
exit $rc

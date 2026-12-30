#!/usr/bin/env bash
# Builds the phone's llama.cpp engine for this computer and runs its checks against real GGUF files (decision 296):
#   scripts/test-llama-host.sh model.gguf [more.gguf…]
# Needs scripts/fetch-llama.sh first, cmake and a C++ compiler.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
src="$here/android/app/src/main/cpp/host-test"
out="${LLAMA_HOST_BUILD:-$here/.cache/llama-host}"
mkdir -p "$(dirname "$out")"
# one fixed CPU target (AVX2, FMA, F16C – no AVX-512), not this machine's own (decision 381): the checks compare a warm
# engine's greedy reply with a cold one's word for word, and a tiny model's near-ties fall either way with each CPU's
# rounding, so a build for the CI runner's CPU passed or failed by which machine it got. LLAMA_HOST_NATIVE=ON for speed.
cmake -S "$src" -B "$out" -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE="${LLAMA_HOST_NATIVE:-OFF}" > "$out.log" 2>&1 || { tail -30 "$out.log"; exit 1; }
cmake --build "$out" --target engine_test asr_test asr_npu_test -j"$(nproc)" >> "$out.log" 2>&1 || { grep -E "error|Error" "$out.log" | head -30; exit 1; }
rc=0
# the speech-to-text engine's own checks (decision 421): no model needed
echo "=== asr_test"
"$out/asr_test" || rc=1
# the NPU speech engine's log-mel, tokens and mask (decision 426)
echo "=== asr_npu_test"
"$out/asr_npu_test" || rc=1
for m in "$@"; do
  echo "=== $(basename "$m")"
  "$out/engine_test" "$m" 2>"$out.stderr" || rc=1
done
# a chat's memory kept in files and brought back (decisions 562, 690), with the first model
if [ $# -gt 0 ]; then
  echo "=== $(basename "$1"), chats kept in files"
  kept="$(mktemp -d)"
  "$out/engine_test" "$1" keep "$kept" 2>"$out.stderr" || rc=1
  rm -rf "$kept"
fi
exit $rc

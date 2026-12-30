#!/usr/bin/env bash
# The Anima Turbo engine's parts that need no NPU, built and run on this computer (decision 324): both tokenizers
# against Hugging Face's ids (host-test/fixture.json), the noise levels, patches, samplers and prompt rows, and the
# LoRA reader (decision 369).
#   scripts/test-anima-host.sh <folder with qwen_tokenizer.json and t5_tokenizer.json>
# The tokenizer files are the model's own (sebekblessing/anima-qnn-8elite, models/); the QNN headers come from
# scripts/fetch-qnn.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
TOK=${1:?usage: scripts/test-anima-host.sh <folder with qwen_tokenizer.json and t5_tokenizer.json>}
A=android/app/src/main/cpp/anima
L=android/app/src/main/cpp/llama.cpp
Q=android/app/src/main/cpp/qnn-sdk/include/QNN
[ -d "$Q" ] || scripts/fetch-qnn.sh
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
g++ -std=c++17 -O1 -o "$OUT/schedule_test" "$A/host-test/schedule_test.cpp" "$A/schedule.cpp" && "$OUT/schedule_test" # decision 541
g++ -std=c++17 -O1 -I"$L/vendor" -I"$Q" -o "$OUT/anima_test" "$A/host-test/anima_test.cpp" "$A/pipeline.cpp" "$A/schedule.cpp" "$A/lora.cpp" "$A/diskcache.cpp" "$A/qnn.cpp" "$A/tokenize.cpp" "$L/src/unicode.cpp" "$L/src/unicode-data.cpp" -ldl -pthread
"$OUT/anima_test" "$TOK/qwen_tokenizer.json" "$TOK/t5_tokenizer.json" "$A/host-test/fixture.json"
JSON_INCLUDE="$PWD/$L/vendor" "$A/host-test/swap_test.sh" # the speed switch swap-one-piece

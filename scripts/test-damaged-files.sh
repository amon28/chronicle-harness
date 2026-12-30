#!/usr/bin/env bash
# Cut and damaged files given to the image and speech engines' readers (LoRAs, the engine's caches, the speech model's
# vocabulary), with the address and undefined-behaviour checkers. Needs scripts/fetch-llama.sh and scripts/fetch-qnn.sh
# run before (for headers); CPP=<another checkout's src/main/cpp> uses its.
set -euo pipefail
cd "$(dirname "$0")/.."
C=android/app/src/main/cpp
H=${CPP:-$C}
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
g++ -std=c++17 -O1 -g -Wall -fsanitize=address,undefined -fno-sanitize-recover=all -I"$H/llama.cpp/vendor" -I"$H/qnn-sdk/include/QNN" \
  "$C/host-test/damaged_files_test.cpp" "$C/anima/lora.cpp" "$C/anima/diskcache.cpp" "$C/anima/qnn.cpp" "$C/asr_npu/front.cpp" -ldl -pthread -o "$OUT/damaged"
"$OUT/damaged"

#!/usr/bin/env bash
# What scripts/neutts-tune.patch adds to the voice engine (decision 658), on a computer: the real engine with a toy model of
# random weights. It speaks noise, but in words with lengths and pauses, so pace, pauses, liveliness and detail can be
# measured. Needs cmake, a C++ compiler, python3 with numpy, and the patched source of scripts/fetch-neutts.sh (NEUTTS_SRC).
# The first run builds the engine (some minutes; NEUTTS_HOST keeps it), the test itself takes half a minute.
set -euo pipefail
cd "$(dirname "$0")/.."
T=$PWD/android/app/src/main/cpp/neutts/host-test
SRC=${NEUTTS_SRC:-$PWD/.cache/neutts}
B=${NEUTTS_HOST:-$PWD/.cache/neutts-tune}
cmake -S "$SRC/runtime" -B "$B" -DCMAKE_BUILD_TYPE=Release -DNEUTTS_SHARED=OFF -DNEUTTS_CLI=ON -DNEUTTS_TESTS=OFF -DNEUTTS_CHINESE=OFF -DNEUTTS_JAPANESE=OFF -DNEUTTS_TELEMETRY_DEFAULT=-1 -DNEUTTS_TELEMETRY_URL= > /dev/null
cmake --build "$B" --target neutts-cli -j"$(nproc)" | tail -1
g++ -O1 -std=c++17 -Wall -I"$SRC/runtime/include" -c "$T/tune_test.cpp" -o "$B/tune_test.o"
(cd "$B" && eval "g++ tune_test.o -o tune_test $(sed 's/.*-o neutts //' CMakeFiles/neutts-cli.dir/link.txt)")
# as the phone's files are (8 bits), and as they were made: other code runs for each
for k in q8 f32; do
  PYTHONPATH=$PWD/android/app/src/main/cpp/llama.cpp/gguf-py python3 "$T/toy_model.py" "$B/toy-$k" "$k"
  "$B/tune_test" "$B/toy-$k" "$SRC/neutts/voices" "$B/neutts-data"
done

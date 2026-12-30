#!/usr/bin/env bash
# The speed switch swap-one-piece, checked on this computer: the engine's pipeline.cpp with a stand-in for the NPU.
#   android/app/src/main/cpp/anima/host-test/swap_test.sh            the checks
#   android/app/src/main/cpp/anima/host-test/swap_test.sh bench      what is opened, switch off and on
#   … bench <commit>                                                 the same for the pipeline of that commit, first
# Needs g++ and nlohmann/json (JSON_INCLUDE=<folder>, or scripts/fetch-llama.sh run before). Nothing of Qualcomm's.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
anima="$(dirname "$here")"
json="${JSON_INCLUDE:-$anima/../llama.cpp/vendor}"
if [ ! -f "$json/nlohmann/json.hpp" ]; then
  echo "nlohmann/json.hpp is not there: run scripts/fetch-llama.sh, or give JSON_INCLUDE" >&2
  exit 3
fi
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
build() { # <folder with the pipeline> <program> [options]
  local from="$1" to="$2"
  shift 2
  g++ -std=c++17 -O1 "$@" -I"$json" -o "$to" "$from"/host-test/{swap_test,npu_standin}.cpp "$from"/{pipeline,schedule,lora,diskcache}.cpp -pthread
}
if [ "${1:-test}" = bench ]; then
  if [ -n "${2:-}" ]; then
    mkdir -p "$out/base/host-test"
    for f in pipeline.cpp pipeline.h schedule.cpp schedule.h lora.cpp lora.h diskcache.cpp diskcache.h qnn.h tokenize.h; do
      git -C "$anima" show "$2:./$f" > "$out/base/$f"
    done
    cp "$here"/{swap_test.cpp,npu_standin.cpp,npu_standin.h} "$out/base/host-test/"
    build "$out/base" "$out/base/swap_test" -DBASE
    "$out/base/swap_test" bench 2> /dev/null
  fi
  build "$anima" "$out/swap_test" -Wall
  "$out/swap_test" bench 2> /dev/null
else
  build "$anima" "$out/swap_test" -Wall
  "$out/swap_test" test 2> "$out/log" || { tail -40 "$out/log" >&2; exit 1; }
fi

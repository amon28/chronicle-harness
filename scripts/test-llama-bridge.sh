#!/usr/bin/env bash
# The bridges between the app's Java and its engines, on a computer, without a phone or a model:
#  1. every "native" method in Java against the C++ that answers it: the name is all Android compares when the app runs,
#     so another number, order or type of arguments is only found when it crashes there
#  2. the chat engine's bridge (chronicle_llama.cpp) run against a stand-in for the engine: every setting in its place,
#     text as UTF-8, pictures with their messages, errors, an exception out of the callback, no references kept
# Needs g++, a JDK and org.json (ORG_JSON=<jar>, else from Gradle's cache). The second engines' headers (llama.cpp,
# neutts) come from scripts/fetch-llama.sh and scripts/fetch-neutts.sh; CPP=<another checkout's src/main/cpp> uses its.
set -euo pipefail
cd "$(dirname "$0")/.."
C=$PWD/android/app/src/main/cpp
J=$PWD/android/app/src/main/java/dev/chronicle/app
H=${CPP:-$C}
JSON=${ORG_JSON:-$(find "${GRADLE_USER_HOME:-$HOME/.gradle}/caches/modules-2" -name 'json-2*.jar' ! -name '*sources*' 2>/dev/null | sort | tail -1)}
JH=${JAVA_HOME:-$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")}
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
mkdir -p "$OUT/src" "$OUT/classes" "$OUT/h"

# the native methods alone, as the app declares them (the plugins themselves need all of Android)
for c in LlamaPlugin AsrPlugin CaptionService; do
  { echo "package dev.chronicle.app; class $c {"; grep -E '^ *(public |private )?static native ' "$J/$c.java"; echo "}"; } > "$OUT/src/$c.java"
done
"$JH/bin/javac" -h "$OUT/h" -d "$OUT/classes" "$OUT"/src/*.java "$J/NeuTts.java"
[ "$(grep -hE '\bnative [^ ]+ [A-Za-z]+\(' "$J"/*.java | grep -vc '^ *[/*]')" = "$(grep -h '^JNIEXPORT' "$OUT"/h/*.h | wc -l)" ] || { echo "a native method in a class this script does not know"; exit 1; }

INC=(-I"$JH/include" -I"$JH/include/linux" -I"$C")
compare() { # <C++ file> <classes…>: the headers made from Java before the C++ – another signature does not compile
  local f=$1 h i
  shift
  local pre=()
  for h in "$@"; do pre+=(-include "$OUT/h/dev_chronicle_app_$h.h"); done
  g++ -std=c++17 -fsyntax-only "${INC[@]}" -I"$H/llama.cpp/include" -I"$H/llama.cpp/ggml/include" -I"$H/llama.cpp/tools/mtmd" -I"$H/neutts/include" "${pre[@]}" "$f"
  for h in "$@"; do
    for i in $(grep -oE 'Java_[A-Za-z0-9_]+' "$OUT/h/dev_chronicle_app_$h.h" | sort -u); do
      grep -qE "\b$i\(" "$f" || { echo "$i is declared in Java and not written in $(basename "$f")"; exit 1; }
    done
  done
  echo "$(basename "$f") answers $*"
}
compare "$C/chronicle_llama.cpp" LlamaPlugin
if [ -d "$H/llama.cpp" ]; then compare "$C/asr_jni.cpp" AsrPlugin CaptionService; else echo "asr_jni.cpp not compared: no llama.cpp (scripts/fetch-llama.sh)"; fi
if [ -d "$H/neutts/include" ]; then compare "$C/neutts/neutts_jni.cpp" NeuTts; else echo "neutts_jni.cpp not compared: no neutts (scripts/fetch-neutts.sh)"; fi

g++ -std=c++17 -Wall -Wextra -shared -fPIC "${INC[@]}" "$C/chronicle_llama.cpp" "$C/host-test/fake_llama_engine.cpp" -o "$OUT/libbridge.so"
"$JH/bin/javac" -cp "$OUT/classes:$JSON" -d "$OUT/classes" "$C/host-test/LlamaBridgeHost.java"
"$JH/bin/java" -Xcheck:jni -Xmx64m -Dfile.encoding=UTF-8 -cp "$OUT/classes:$JSON" dev.chronicle.app.LlamaBridgeHost "$OUT/libbridge.so" > "$OUT/log" 2>&1 || { grep -v '^Picked up' "$OUT/log" | head -40; exit 1; }
# (Java 24 and newer also warn that a library is loaded at all)
if grep -qE '^WARNING in native|^FATAL' "$OUT/log"; then grep -E -A4 '^WARNING in native|^FATAL' "$OUT/log" | head -20; exit 1; fi
tail -1 "$OUT/log"

#!/usr/bin/env bash
# The bridge to the on-device voice (neutts_jni.cpp, decision 655) on a computer, against a stand-in for the engine: words
# as UTF-8, stopping, errors, an exception out of the callback, no references kept. Needs gcc, a JDK, and
# scripts/fetch-neutts.sh run before (for the header).
set -euo pipefail
cd "$(dirname "$0")/.."
N=$PWD/android/app/src/main/cpp/neutts
J=$PWD/android/app/src/main/java/dev/chronicle/app
JH=${JAVA_HOME:-$(dirname "$(dirname "$(readlink -f "$(command -v javac)")")")}
OUT=$PWD/.cache/neutts-host
mkdir -p "$OUT/classes"
gcc -Wall -shared -fPIC -I"$N/include" "$N/host-test/fake_neutts.c" -o "$OUT/libneutts.so"
g++ -std=c++17 -Wall -Wextra -shared -fPIC -I"$N/include" -I"$JH/include" -I"$JH/include/linux" "$N/neutts_jni.cpp" -L"$OUT" -lneutts -Wl,-rpath,'$ORIGIN' -o "$OUT/libchronicle_neutts.so"
"$JH/bin/javac" -d "$OUT/classes" "$J/NeuTts.java" "$N/host-test/NeuTtsHost.java"
"$JH/bin/java" -Xcheck:jni -Xmx64m -Djava.library.path="$OUT" -cp "$OUT/classes" dev.chronicle.app.NeuTtsHost

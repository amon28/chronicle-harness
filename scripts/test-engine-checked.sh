#!/usr/bin/env bash
# The phone's engine under the memory and thread checkers, with what goes wrong in the middle of things (engine_test.cpp,
# "trouble"): Stop, failures and exceptions at every step, the model let go while it writes, a full disk, cut and damaged
# files. llama.cpp itself is the plain library: only the app's own code is watched.
#   REPO=<checkout with llama.cpp and .cache/llama-host> SMALL=<a small GGUF> [MODEL=<one with a guessing head>] scripts/test-engine-checked.sh [part…]
#   part: one of engine_test's (stop fail length switch unload disk broken headless models); none: all of them, and more
#   CHECKERS="address thread"   WORK: where it builds (about 40 MB, and up to 80 MB of kept chats while it runs)
set -uo pipefail
here="$(cd "$(dirname "$0")" && pwd)"; app="$(dirname "$here")"
REPO="${REPO:-$app}"; WORK="${WORK:-$app/.cache/engine-checked}"; MODEL="${MODEL:-}"; CHECKERS="${CHECKERS:-address thread}"
cpp="$app/android/app/src/main/cpp"; L="$REPO/android/app/src/main/cpp/llama.cpp"
[ -f "${SMALL:-}" ] || { echo "SMALL=<a small GGUF, as SmolLM2 135M> is missing"; exit 2; }
mkdir -p "$WORK"
if [ ! -e "$WORK/lib/.avx2" ]; then # the libraries scripts/test-llama-host.sh made, with the CPU part built again for AVX2
  libs="$REPO/.cache/llama-host/bin"
  [ -e "$libs/libllama-common.so.1" ] || { echo "run scripts/test-llama-host.sh first (it builds the libraries)"; exit 1; }
  mkdir -p "$WORK/lib" "$WORK/ggml-src"; cp -a "$libs"/*.so* "$WORK/lib/"; rm -f "$WORK"/lib/libggml-cpu.so*
  cp -r "$L/ggml/." "$WORK/ggml-src/"; touch "$WORK/ggml-src/ggml.pc.in"
  cmake -S "$WORK/ggml-src" -B "$WORK/ggml" -DCMAKE_BUILD_TYPE=Release -DGGML_NATIVE=OFF -DGGML_BUILD_TESTS=OFF -DGGML_BUILD_EXAMPLES=OFF > "$WORK/ggml.log" 2>&1
  grep -q 'GGML_AVX2:BOOL=ON' "$WORK/ggml/CMakeCache.txt" || { echo "no AVX2 in the CPU part"; exit 1; }
  nice cmake --build "$WORK/ggml" --target ggml-cpu -j2 >> "$WORK/ggml.log" 2>&1 || { tail -20 "$WORK/ggml.log"; exit 1; }
  find "$WORK/ggml" -name 'libggml-cpu.so*' -type f -exec cp {} "$WORK/lib/libggml-cpu.so.1" \;
  rm -rf "$WORK/ggml" "$WORK/ggml-src"; touch "$WORK/lib/.avx2"
fi
f=(-O1 -g1 -fno-omit-frame-pointer -std=gnu++17 -w -DGGML_BACKEND_SHARED -DGGML_SHARED -DGGML_USE_CPU -DLLAMA_SHARED -DLLAMA_SUBPROCESS -I"$cpp" -I"$cpp/host-test" -I"$L/common" -I"$L/include" -I"$L/ggml/include" -I"$L/ggml/src" -I"$L/vendor" -I"$L/tools/mtmd")
export LD_LIBRARY_PATH="$WORK/lib" TMPDIR="$WORK" THREADS="${THREADS:-1}" OMP_WAIT_POLICY=passive # (one thread that waits asleep: quicker on a busy computer)
rc=0
run() { # <name> <program and what it is given…>: its lines that say something, and what the checker wrote
  local name="$1" t=$SECONDS; shift
  rm -f "$WORK/$name".checker.*
  ASAN_OPTIONS="detect_stack_use_after_return=1:log_path=$WORK/$name.checker" UBSAN_OPTIONS="print_stacktrace=1:log_path=$WORK/$name.checker" \
    TSAN_OPTIONS="ignore_noninstrumented_modules=1:log_path=$WORK/$name.checker" nice "$@" > "$WORK/$name.out" 2> "$WORK/$name.err"
  local r=$?
  grep -v '^  ok' "$WORK/$name.out" | grep FAIL
  if compgen -G "$WORK/$name.checker.*" > /dev/null; then r=1; grep -h -A12 'ERROR\|WARNING\|runtime error' "$WORK/$name".checker.* | head -60; fi
  echo "$name: $([ $r = 0 ] && echo fine || echo "FAILED ($r)"), $(grep -c '^  ok' "$WORK/$name.out") checks, $((SECONDS - t)) s"
  [ $r = 0 ] || rc=1
  rm -rf "$WORK/$name.d" "$WORK/$name.d-long" "$WORK/$name.d-deleted"
}
for c in $CHECKERS; do
  s="-fsanitize=$c"; [ "$c" = address ] && s="-fsanitize=address,undefined -fno-sanitize=vptr"
  for x in llama_engine host-test/engine_test; do nice g++ "${f[@]}" $s -c "$cpp/$x.cpp" -o "$WORK/$c-$(basename $x).o" || exit 1; done
  g++ $s "$WORK/$c-engine_test.o" "$WORK/$c-llama_engine.o" -o "$WORK/$c-test" -L"$WORK/lib" -lmtmd -lllama-common -lllama -lggml -lggml-base -ldl -lpthread -Wl,-rpath-link,"$WORK/lib" || exit 1
  run "$c-small-trouble" "$WORK/$c-test" "$SMALL" trouble "$WORK/$c-small-trouble.d" "$@"
  [ $# = 0 ] && run "$c-small-keep" "$WORK/$c-test" "$SMALL" keep "$WORK/$c-small-keep.d"
  if [ -n "$MODEL" ]; then # (the thread checker: only what other threads touch, a head changes nothing there)
    if [ "$c" = address ]; then
      run "$c-head-trouble" "$WORK/$c-test" "$MODEL" trouble "$WORK/$c-head-trouble.d" "$@"
      [ $# = 0 ] && run "$c-head-count" "$WORK/$c-test" "$MODEL" count
    elif [ $# = 0 ]; then
      run "$c-head-trouble" "$WORK/$c-test" "$MODEL" trouble "$WORK/$c-head-trouble.d" unload
    fi
  fi
  if [ $# = 0 ]; then # the pictures' engine, with its stand-in for the NPU
    a="$cpp/anima"
    nice g++ -std=c++17 -O1 -g1 -w $s -I"$L/vendor" -o "$WORK/$c-swap" "$a"/host-test/{swap_test,npu_standin}.cpp "$a"/{pipeline,schedule,lora,diskcache}.cpp -pthread || exit 1
    run "$c-pictures" "$WORK/$c-swap" test
  fi
done
exit $rc

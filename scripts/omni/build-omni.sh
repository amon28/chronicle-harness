#!/usr/bin/env bash
# Builds libasr_omni.so – Qwen3-ASR 0.6B on LiteRT-LM's Omni engine, for Chronicle (decision 463) – on a PC.
# For Ubuntu (WSL2 on Windows is fine). Run it from this folder:
#
#   bash build-omni.sh [a short audio or video file to test with on the PC]
#
# What it does, each step skipped when its result is already there:
#   1. LiteRT-LM's source at a pinned commit, Bazel 7.6.1 (through bazelisk) and, unless ANDROID_NDK_HOME is set,
#      the Android NDK r28b – all into ./work.
#   2. Builds asr_omni for this PC and, given an audio file, runs it on its first 30 seconds with the 0.6B model
#      (downloaded once, 960 MB, checked by its SHA-256): the text should be what is said.
#   3. Builds asr_omni for Android (arm64) and copies it to ./out/libasr_omni.so, with its SHA-256 and the libraries
#      it needs. Send that file back to the chat.
#
# Needs: git, curl, unzip, python3, build-essential, clang 16 or newer (LiteRT-LM builds with clang on Linux; Ubuntu
# 24.04's is 18), ffmpeg for the test; about 40 GB free and a few hours on 4 cores the first time. If the build is killed for memory, run it again with JOBS=2 (or give WSL more memory).
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$HERE/work}"
OUT="$HERE/out"
LITERT_LM_COMMIT=8ae7193173e922c00ffe9f7813f65dbbdb438bb2
BAZELISK_VERSION=v1.27.0
NDK_ZIP=android-ndk-r28b-linux.zip
MODEL_URL=https://huggingface.co/litert-community/Qwen3-ASR-0.6B/resolve/5028edc410addd0f9cf0b35a58a38aeb8bea4604/qwen3_asr_0.6b_5s_i8.litertlm
MODEL_SHA=d4444d51f0c08142f57e16097673150f3ea02900a00b29a58a41f6e7578db251
JOBS="${JOBS:-}"
TEST_AUDIO="${1:-}"

say() { printf '\n== %s\n' "$*"; }
for tool in git curl unzip python3 g++ clang clang++; do
  command -v "$tool" >/dev/null || { echo "Missing $tool – install them (sudo apt install git curl unzip python3 build-essential clang ffmpeg) and run again."; exit 1; }
done
CLANG_MAJOR=$(clang -dumpversion | cut -d. -f1)
[ "$CLANG_MAJOR" -ge 16 ] || { echo "clang $CLANG_MAJOR is too old for LiteRT-LM (16 or newer; Ubuntu 24.04 has 18)."; exit 1; }
mkdir -p "$WORK" "$OUT"

say "1/3 LiteRT-LM $LITERT_LM_COMMIT, Bazel, the NDK"
if [ ! -d "$WORK/LiteRT-LM/.git" ]; then
  git init -q "$WORK/LiteRT-LM"
  git -C "$WORK/LiteRT-LM" remote add origin https://github.com/google-ai-edge/LiteRT-LM.git
fi
if [ "$(git -C "$WORK/LiteRT-LM" rev-parse -q --verify HEAD 2>/dev/null || true)" != "$LITERT_LM_COMMIT" ]; then
  GIT_LFS_SKIP_SMUDGE=1 git -C "$WORK/LiteRT-LM" fetch -q --depth 1 origin "$LITERT_LM_COMMIT"
  GIT_LFS_SKIP_SMUDGE=1 git -C "$WORK/LiteRT-LM" checkout -q FETCH_HEAD
fi
rm -rf "$WORK/LiteRT-LM/chronicle"
mkdir -p "$WORK/LiteRT-LM/chronicle"
cp "$HERE/asr_omni.cc" "$HERE/BUILD" "$WORK/LiteRT-LM/chronicle/"

BAZEL="$WORK/bazelisk"
if [ ! -x "$BAZEL" ]; then
  curl -fsSL -o "$BAZEL" "https://github.com/bazelbuild/bazelisk/releases/download/$BAZELISK_VERSION/bazelisk-linux-amd64"
  chmod +x "$BAZEL"
fi
export USE_BAZEL_VERSION=7.6.1

if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  if [ ! -d "$WORK/android-ndk-r28b" ]; then
    curl -fL -o "$WORK/$NDK_ZIP" "https://dl.google.com/android/repository/$NDK_ZIP"
    unzip -q "$WORK/$NDK_ZIP" -d "$WORK"
    rm -f "$WORK/$NDK_ZIP"
  fi
  export ANDROID_NDK_HOME="$WORK/android-ndk-r28b"
fi
echo "NDK: $ANDROID_NDK_HOME"

cd "$WORK/LiteRT-LM"
ROOT=(--output_user_root="$WORK/bazel-root")
OPTS=(-c opt)
[ -n "$JOBS" ] && OPTS+=(--jobs="$JOBS")

say "2/3 asr_omni for this PC"
"$BAZEL" "${ROOT[@]}" build "${OPTS[@]}" //chronicle:asr_omni
HOST_BIN="$WORK/asr_omni-host"
cp -f bazel-bin/chronicle/asr_omni "$HOST_BIN"
chmod +w "$HOST_BIN"
if [ -n "$TEST_AUDIO" ]; then
  command -v ffmpeg >/dev/null || { echo "The test needs ffmpeg (sudo apt install ffmpeg)."; exit 1; }
  MODEL="$WORK/qwen3_asr_0.6b_5s_i8.litertlm"
  if [ ! -f "$MODEL" ] || [ "$(sha256sum "$MODEL" | cut -d' ' -f1)" != "$MODEL_SHA" ]; then
    curl -fL -o "$MODEL" "$MODEL_URL"
    [ "$(sha256sum "$MODEL" | cut -d' ' -f1)" = "$MODEL_SHA" ] || { echo "The model download does not match its SHA-256."; exit 1; }
  fi
  ffmpeg -v error -y -i "$TEST_AUDIO" -t 30 -ac 1 -ar 16000 -f f32le "$WORK/test.f32"
  N=$(( $(stat -c %s "$WORK/test.f32") / 4 ))
  # two pieces, as the app sends them
  HALF=$(( N / 2 ))
  printf '0 %d\n%d %d\n' "$HALF" "$HALF" "$N" | "$HOST_BIN" --model "$MODEL" --pcm "$WORK/test.f32" --cache_dir "$WORK/omni-cache" \
    > "$WORK/test.jsonl" 2> "$WORK/test.log" || { echo "The test run failed – the end of its log:"; tail -20 "$WORK/test.log"; cat "$WORK/test.jsonl"; exit 1; }
  echo "The test said:"
  python3 -I -c "
import json, sys
for l in open(sys.argv[1]):
    d = json.loads(l)
    print(' ', d if 'hex' not in d else 'piece %d (%d ms): %s' % (d['piece'], d['ms'], bytes.fromhex(d['hex']).decode('utf-8', 'replace')))
" "$WORK/test.jsonl"
fi

say "3/3 asr_omni for Android (arm64)"
"$BAZEL" "${ROOT[@]}" build "${OPTS[@]}" --config=android_arm64 //chronicle:asr_omni
cp -f bazel-bin/chronicle/asr_omni "$OUT/libasr_omni.so"
chmod +w "$OUT/libasr_omni.so"
(cd "$OUT" && sha256sum libasr_omni.so > libasr_omni.so.sha256)
{
  echo "LiteRT-LM $LITERT_LM_COMMIT, built $(date -u +%Y-%m-%dT%H:%MZ)"
  file "$OUT/libasr_omni.so" 2>/dev/null || true
  echo "Needs:"
  "$ANDROID_NDK_HOME"/toolchains/llvm/prebuilt/linux-x86_64/bin/llvm-readelf -d "$OUT/libasr_omni.so" | grep NEEDED || true
} > "$OUT/libasr_omni.txt"
cat "$OUT/libasr_omni.txt"
ls -la "$OUT"
say "Done. Send $OUT/libasr_omni.so (and libasr_omni.txt) back to the chat."

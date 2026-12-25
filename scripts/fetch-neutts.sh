#!/usr/bin/env bash
# NeuTTS Mini 1, the on-device voice (decision 655): Neuphonic's runtime (https://github.com/neuphonic/neutts, NeuTTS Open
# License 1.1, see docs/THIRD_PARTY.md) at a pinned commit, built here for arm64 phones:
# - libneutts.so and its header → cpp/neutts/ (built into the app by android/app/src/main/cpp/CMakeLists.txt);
# - the word lists, the stock voices and every licence and notice → assets/neutts/.
# The usage reports are compiled out (NEUTTS_TELEMETRY_DEFAULT=-1, no address) and its Android layer, which sends them, is
# not used at all. The model files are not fetched: they are given out on Hugging Face to people who accept the terms
# there, so each user downloads them and picks them in the app.
# Needs the NDK (r28 or newer), the Android SDK, a JDK, CMake, make, zip, unzip and clang. About 5 minutes.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$PWD
COMMIT=508ae30ef672c0c523365d1671fbbd29851ada4d
CPP=$ROOT/android/app/src/main/cpp/neutts
ASSETS=$ROOT/android/app/src/main/assets/neutts
STAMP=$CPP/lib/.commit
# neutts-tune.patch: liveliness, rhythm, likeness, pace, pauses and detail, which the runtime keeps to itself or cannot do (decisions 657, 658)
PATCH=$ROOT/scripts/neutts-tune.patch
WANT="$COMMIT $(sha256sum < "$PATCH" | cut -c1-16)"
if [ "$(cat "$STAMP" 2>/dev/null)" = "$WANT" ] && [ -s "$CPP/lib/arm64-v8a/libneutts.so" ] && [ -s "$ASSETS/voices/voices.json" ]; then echo "NeuTTS already present"; exit 0; fi
export ANDROID_HOME=${ANDROID_HOME:-/opt/android/sdk}
export ANDROID_NDK=${ANDROID_NDK:-$(ls -d "$ANDROID_HOME"/ndk/* | sort -V | tail -1)}
SRC=${NEUTTS_SRC:-$ROOT/.cache/neutts}
if [ "$(git -C "$SRC" rev-parse HEAD 2>/dev/null)" != "$COMMIT" ]; then
  mkdir -p "$SRC"
  [ -d "$SRC/.git" ] || git -C "$SRC" init -q
  git -C "$SRC" fetch -q --depth 1 https://github.com/neuphonic/neutts.git "$COMMIT"
  git -C "$SRC" -c advice.detachedHead=false checkout -q -f FETCH_HEAD
fi
[ "$(git -C "$SRC" rev-parse HEAD)" = "$COMMIT" ] || { echo "NeuTTS is not the pinned commit" >&2; exit 1; }
git -C "$SRC" checkout -q -- $(sed -n "s#^+++ b/##p" "$PATCH")
git -C "$SRC" apply "$PATCH"
git -C "$SRC" submodule update -q --init --depth 1
OUT=$SRC/runtime/dist/android
NEUTTS_TELEMETRY_URL='' NEUTTS_TELEMETRY_DEFAULT=-1 "$SRC/runtime/scripts/build_android.sh" --abi arm64-v8a --out "$OUT"
# nothing of the reports may be in what is shipped
if strings "$OUT/libs/arm64-v8a/libneutts.so" | grep -qi 'supabase\|https\?://.*telemetry'; then echo "the library names a place to send reports to" >&2; exit 1; fi
rm -rf "$CPP/lib" "$CPP/include" "$ASSETS"
mkdir -p "$CPP/lib/arm64-v8a" "$CPP/include" "$ASSETS/voices" "$ASSETS/licenses"
cp "$OUT/libs/arm64-v8a/libneutts.so" "$CPP/lib/arm64-v8a/"
grep -q neutts_voice_sound "$OUT/include/neutts.h"
cp "$OUT/include/neutts.h" "$CPP/include/"
cp -R "$OUT/neutts-data" "$ASSETS/data"
cp "$SRC"/neutts/voices/*.mtv "$SRC/neutts/voices/voices.json" "$SRC/neutts/voices/VOICES.md" "$ASSETS/voices/"
cp "$SRC/runtime/LICENSE" "$SRC/runtime/THIRD_PARTY_NOTICES.md" "$SRC"/runtime/licenses/* "$ASSETS/licenses/"
echo "$WANT" > "$STAMP"
echo "NeuTTS ready: $(du -h "$CPP/lib/arm64-v8a/libneutts.so" | cut -f1) library, $(du -sh "$ASSETS" | cut -f1) voices and word lists"

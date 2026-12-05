#!/usr/bin/env bash
# The on-device image engine (decisions 292, 312): local-dream v3 (https://github.com/xororz/local-dream, CC BY-NC 4.0 –
# non-commercial use with credit, see docs/THIRD_PARTY.md), taken from its own signed release APK at a pinned tag:
# - the engine (libstable_diffusion_core.so – a program, so it ships as a lib*.so like proot) and its DiT engine
#   (libdit_engine.so, stable-diffusion.cpp for Z-Image and FLUX.2 Klein) → jniLibs;
# - Qualcomm's NPU runtime 2.51 for the Snapdragon 8 Elite only (Hexagon V79) and the DiT engine's V79 NPU part, with
#   Qualcomm's licence and notices → assets/ldrt (copied to internal storage on first use).
# Every file is checked against its SHA-256. Where GitHub's release files cannot be reached, LD_APK=<path to the APK>
# uses a copy (it is checked against the same SHA-256).
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=v3.0.0-alpha.8
APK_NAME=LocalDream_armv8a_3.0.0-alpha.8.apk
APK_SHA=3fc1a1de5a69f525a69a6ff8d64e507b31386080fdeb15115eb3fdded1824f7b
LIBS=android/app/src/main/jniLibs/arm64-v8a
RT=android/app/src/main/assets/ldrt
# what – where in the APK – where it goes – its SHA-256
FILES=(
  "lib/arm64-v8a/libstable_diffusion_core.so $LIBS/libstable_diffusion_core.so a5e7f5cc9ded4d9ed56ee45edd00a6f35d30ad4ef2baa07a492f9e3fae293876"
  "lib/arm64-v8a/libdit_engine.so $LIBS/libdit_engine.so 78547bd5820d8852c7c700bd67dbd3cbfddff8a9853866d1975d9a249a43df5e"
  "assets/qnnlibs/libQnnHtp.so $RT/libQnnHtp.so 06bd420b3e8f19a6ab0e8181d1aac37d7fccd55b5958a102458b4125bbd7373f"
  "assets/qnnlibs/libQnnSystem.so $RT/libQnnSystem.so 199371bf2d3e61188bdfd19fbc6c34273d53ba11794444d85ef60e482807ce54"
  "assets/qnnlibs/libQnnHtpV79.so $RT/libQnnHtpV79.so d0780ea697d27ac716fe2d3332ec80fa89f79d299b26d3c4fb7b3ee78eedc7a4"
  "assets/qnnlibs/libQnnHtpV79Skel.so $RT/libQnnHtpV79Skel.so a90f3493f6f5c38672eca8d1bf61d645e7c5b2838db3fc89e62638187110f3d1"
  "assets/qnnlibs/libQnnHtpV79Stub.so $RT/libQnnHtpV79Stub.so bb7deaf56f7a507bffd2b125e1064cdcb8d82dfefeb03678f2f140c6992fa05f"
  "assets/ditlibs/libggml-htp-v79.so $RT/libggml-htp-v79.so 883891ac015df8f44468301b41f1aad6b9658146edb6b0b8593ea81e8a906ffa"
  "assets/licenses/qnn-2.51.0.260929/LICENSE.pdf $RT/licenses/QNN_LICENSE.pdf ec1dccfdcba5c6e64126e84199b8362bf4999107bfa567ebe831dbb4c461692b"
  "assets/licenses/qnn-2.51.0.260929/QNN_NOTICE.txt $RT/licenses/QNN_NOTICE.txt 0c5e8aad3506d0ab881cabaf0dae8de64e1784dc1ee6c873caf24a78fbf01924"
)
ok() { echo "$2  $1" | sha256sum -c --status 2>/dev/null; }
have=1
for f in "${FILES[@]}"; do set -- $f; ok "$2" "$3" || have=0; done
if [ $have = 1 ]; then echo "image engine already present"; exit 0; fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
apk="$tmp/$APK_NAME"
if [ -n "${LD_APK:-}" ]; then cp "$LD_APK" "$apk"; else curl -fsSL "https://github.com/xororz/local-dream/releases/download/$TAG/$APK_NAME" -o "$apk"; fi
echo "$APK_SHA  $apk" | sha256sum -c --status || { echo "the local-dream APK did not match its checksum" >&2; exit 1; }
mkdir -p "$LIBS" "$RT/licenses"
for f in "${FILES[@]}"; do
  set -- $f
  unzip -p "$apk" "$1" > "$2"
  ok "$2" "$3" || { echo "$1 did not match its checksum" >&2; rm -f "$2"; exit 1; }
done
chmod 755 "$LIBS/libstable_diffusion_core.so"
echo "image engine ready: local-dream $TAG"

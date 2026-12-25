#!/usr/bin/env bash
# The app's engine programs (decision 331) are started as processes of their own, with only the NPU runtime and the
# phone's system folders on their library path – not the app's own library folder. Each may need only libraries the
# phone itself has. Run on a built APK: scripts/check-engines.sh path/to/app.apk
set -euo pipefail
APK=${1:?usage: scripts/check-engines.sh app.apk}
READELF=$(ls "${ANDROID_HOME:-/opt/android/sdk}"/ndk/*/toolchains/llvm/prebuilt/*/bin/llvm-readelf 2>/dev/null | tail -1 || true)
[ -n "$READELF" ] && [ -x "$READELF" ] || { echo "llvm-readelf not found (install the NDK)"; exit 2; }
[ -s "$APK" ] || { echo "no APK at $APK"; exit 2; }
# what Android itself provides to a process (the NDK's stable system libraries)
SYSTEM=" libc.so libm.so libdl.so liblog.so libandroid.so libEGL.so libGLESv2.so libGLESv3.so libvulkan.so libz.so libjnigraphics.so libmediandk.so libnativewindow.so libsync.so "
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
bad=0
for so in libanima_engine.so libdit_engine.so libstable_diffusion_core.so libasr_npu.so; do
  if ! unzip -p "$APK" "lib/arm64-v8a/$so" > "$TMP/$so" 2>/dev/null || [ ! -s "$TMP/$so" ]; then
    # the speech engine on the NPU (decision 426) needs nothing fetched: always built
    if [ "$so" = libasr_npu.so ]; then echo "$so: missing"; bad=1; continue; fi
    # the Anima Turbo engine is built only with Qualcomm's headers (scripts/fetch-qnn.sh): a release without it is a fault
    if [ "$so" = libanima_engine.so ] && [ -z "${ALLOW_NO_ANIMA:-}" ]; then echo "$so: missing (were the QNN headers fetched?)"; bad=1; continue; fi
    echo "$so: not in this APK (skipped)"
    continue
  fi
  need=$("$READELF" -d "$TMP/$so" | sed -n 's/.*(NEEDED).*\[\(.*\)\]/\1/p')
  this=0
  for n in $need; do
    case "$SYSTEM" in
      *" $n "*) ;;
      *) echo "$so needs $n, which a phone does not have on the engine's library path"; bad=1; this=1 ;;
    esac
  done
  [ $this = 0 ] && echo "$so: $(echo $need | tr '\n' ' ')"
done
# llama.cpp's Snapdragon NPU backend (decision 425): built only with Qualcomm's Hexagon SDK (scripts/fetch-hexagon.sh);
# a release without it, or without the NPU-side library of a Hexagon version, is a fault
for so in libchronicle_npu_hexagon.so libggml-htp-v73.so libggml-htp-v75.so libggml-htp-v79.so libggml-htp-v81.so; do
  if ! unzip -l "$APK" "lib/arm64-v8a/$so" >/dev/null 2>&1; then
    if [ -z "${ALLOW_NO_NPU:-}" ]; then echo "$so: missing (was the Hexagon SDK fetched?)"; bad=1; else echo "$so: not in this APK (skipped)"; fi
  fi
done
# what libasr_npu.so opens at run time (decision 426): LiteRT (LiteRT-LM brings it) and LiteRT's Qualcomm dispatch
for so in libLiteRt.so libLiteRtDispatch_Qualcomm.so; do
  unzip -l "$APK" "lib/arm64-v8a/$so" >/dev/null 2>&1 || { echo "$so: missing (the NPU speech engine needs it)"; bad=1; }
done
# and the QNN runtime LiteRT's dispatch is built against (decision 456: QAIRT 2.52, scripts/fetch-qnn-speech.sh)
for so in libQnnHtp.so libQnnSystem.so libQnnHtpV79Skel.so libQnnHtpV79Stub.so; do
  unzip -l "$APK" "assets/qnn252/$so" >/dev/null 2>&1 || { echo "assets/qnn252/$so: missing (was scripts/fetch-qnn-speech.sh run?)"; bad=1; }
done
# the on-device voice (decision 655, scripts/fetch-neutts.sh): the engine, our bridge to it, its voices and its licence
for f in lib/arm64-v8a/libneutts.so lib/arm64-v8a/libchronicle_neutts.so assets/neutts/voices/voices.json assets/neutts/data/zh_g2p.bin assets/neutts/licenses/LICENSE; do
  unzip -l "$APK" "$f" >/dev/null 2>&1 || { if [ -z "${ALLOW_NO_NEUTTS:-}" ]; then echo "$f: missing (was scripts/fetch-neutts.sh run?)"; bad=1; fi; }
done
exit $bad

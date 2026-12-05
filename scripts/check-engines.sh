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
for so in libanima_engine.so libdit_engine.so libstable_diffusion_core.so; do
  if ! unzip -p "$APK" "lib/arm64-v8a/$so" > "$TMP/$so" 2>/dev/null || [ ! -s "$TMP/$so" ]; then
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
exit $bad

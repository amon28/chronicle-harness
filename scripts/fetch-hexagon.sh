#!/usr/bin/env bash
# Qualcomm's Hexagon SDK, to build llama.cpp's Snapdragon NPU backend (ggml-hexagon, decision 425) against. It is
# Qualcomm's, so it is not in git: it is copied out of Qualcomm's public build image (the one llama.cpp's own
# Snapdragon guide uses, docs/backend/snapdragon), pinned by digest, into android/app/src/main/cpp/hexagon-sdk/.
# Needs Docker. Without it the app builds as before, with no NPU for GGUF models (CMakeLists.txt).
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=android/app/src/main/cpp/hexagon-sdk
IMG=ghcr.io/snapdragon-toolchain/arm64-android@sha256:e39e5e9c0957550a92c0de756b7556d81196c7c7f7328ed80de252bfb4878adf
VER=6.7.0.0
if [ -f "$DIR/hexagon_sdk.json" ] && [ -d "$DIR/tools/HEXAGON_Tools" ]; then echo "Hexagon SDK $VER already present"; exit 0; fi
rm -rf "$DIR"
docker pull --platform linux/amd64 "$IMG" >/dev/null
id=$(docker create --platform linux/amd64 "$IMG")
trap 'docker rm -f "$id" >/dev/null' EXIT
# streamed through tar (decision 466): `docker cp` into a folder keeps the image's read-only folders read-only while it
# copies into them, which only root gets past – CI's runner is not root ("mkdir …/build: permission denied"). GNU tar
# writes into such a folder first and gives it its own permissions after; then they are made writable (to move it)
tmp=$(mktemp -d "$(dirname "$DIR")/.hexagon.XXXXXX")
docker cp "$id:/opt/hexagon/$VER" - | tar -x -C "$tmp"
chmod -R u+w "$tmp"
mv "$tmp/$VER" "$DIR"
rmdir "$tmp"
# the Android NDK the SDK carries is not used (the app builds with its own)
rm -rf "$DIR/tools/android-ndk-"*
echo "Hexagon SDK $VER in $DIR ($(du -sh "$DIR" | cut -f1))"

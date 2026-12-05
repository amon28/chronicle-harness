#!/usr/bin/env bash
# llama.cpp (MIT, https://github.com/ggml-org/llama.cpp), the on-device GGUF engine (decision 296): its source at a
# pinned release, built with the app by android/app/src/main/cpp/CMakeLists.txt. Checked against the commit.
set -euo pipefail
cd "$(dirname "$0")/.."
DIR=android/app/src/main/cpp/llama.cpp
TAG=b12973
COMMIT=59b716523f1ba73be12a9f0f51eb4c072b7fa523
# Khronos' OpenCL headers and loader (Apache-2.0), only to build llama.cpp's GPU backend against (decision 309): the
# loader itself is not shipped – on the phone the backend uses the phone's own OpenCL driver.
CL=android/app/src/main/cpp/opencl
fetch_cl() { # name tag commit
  if [ -d "$CL/$1/.git" ] && [ "$(git -C "$CL/$1" rev-parse HEAD)" = "$3" ]; then return; fi
  rm -rf "${CL:?}/$1"
  git -c advice.detachedHead=false clone -q --depth 1 --branch "$2" "https://github.com/KhronosGroup/$1.git" "$CL/$1"
  [ "$(git -C "$CL/$1" rev-parse HEAD)" = "$3" ] || { echo "$1 $2 is not the pinned commit" >&2; rm -rf "${CL:?}/$1"; exit 1; }
}
fetch_cl OpenCL-Headers v2026.05.29 6fe718c31a45fe25151362a72ef041c3a1047cbd
fetch_cl OpenCL-ICD-Loader v2026.05.29 b7bd2803acc779c03d96588e9ca9e9568a18698a
if [ -d "$DIR/.git" ] && [ "$(git -C "$DIR" rev-parse HEAD)" = "$COMMIT" ]; then echo "llama.cpp $TAG already present"; exit 0; fi
rm -rf "$DIR"
git -c advice.detachedHead=false clone -q --depth 1 --branch "$TAG" https://github.com/ggml-org/llama.cpp.git "$DIR"
[ "$(git -C "$DIR" rev-parse HEAD)" = "$COMMIT" ] || { echo "llama.cpp $TAG is not the pinned commit" >&2; rm -rf "$DIR"; exit 1; }
echo "llama.cpp $TAG ready: $DIR"

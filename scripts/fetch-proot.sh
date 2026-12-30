#!/usr/bin/env bash
# Builds proot for the app (the in-app Linux) from pinned sources: Termux's proot by tag, with the patches in scripts/proot/,
# and Termux's libtalloc and libandroid-shmem, kept in scripts/proot/. Every input and every result has its SHA-256 here.
# Android only lets an app execute files that ship inside the APK as lib*.so. Output: android/app/src/main/jniLibs/arm64-v8a/
#
# A newer proot: change TAG and SOURCE, run with PROOT_NEW=1 (it prints the new hashes instead of comparing them), put
# those in RESULT, run killed.sh, same.sh and freeze.sh in research/bench/proot-seccomp, and try it on a phone.
set -euo pipefail
cd "$(dirname "$0")/.."
TAG=v5.1.107.105
SOURCE=48430ffaf43d5454912119b621046230f67fba538e914fdb8d993a9e986a585d
TALLOC=9e1a28ccd53d96cf3f45ee51275f006f642cada4ee551dc38a1a96d4978d753d
SHMEM=0da3a24d558b93c92bcf8d611e0826a99ff96e396b148e6cdf33b47c47c57ff6
RESULT='
0bd211431c1436f7fa8032b5f2a15b64c7dcd989dfef00d5388dd7085b8ce976  libandroid-shmem.so
88daa1c6c95603dfe80e96246109b28bf77f30af92561a1cf304b298ffd39708  libproot-loader.so
522d9ceb9e052032decdb13bb19d093c02e0fccb4e4803da62541ff8fb874d40  libproot.so
e063a2673f6e58056c550bfc33516fcc1cc41a70db5917b6e62e0e39d94332d5  libtalloc.so
'
NDK_VERSION=30.0.16248370 # the app's (android/app/build.gradle); another one makes other files
PATCHELF=0.17.2.4
OUT=android/app/src/main/jniLibs/arm64-v8a
KEPT=$PWD/scripts/proot

right() { (cd "$OUT" 2>/dev/null && grep . <<< "$RESULT" | sha256sum -c --status 2>/dev/null); }
if [ -z "${PROOT_NEW:-}" ] && right; then echo "proot $TAG with Chronicle's patches is already there"; exit 0; fi

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
SDK=${ANDROID_HOME:-${ANDROID_SDK_ROOT:-/opt/android/sdk}}
NDK=$SDK/ndk/$NDK_VERSION
if [ ! -d "$NDK" ] && [ -x "$SDK/cmdline-tools/latest/bin/sdkmanager" ]; then
  yes | "$SDK/cmdline-tools/latest/bin/sdkmanager" --install "ndk;$NDK_VERSION" > /dev/null || true
fi
BIN=$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin
[ -x "$BIN/clang" ] || { echo "proot is built with the NDK $NDK_VERSION, which is not in $SDK/ndk (Linux only)" >&2; exit 1; }

check() { echo "$2  $1" | sha256sum -c --quiet || { echo "$1 is not the pinned file" >&2; exit 1; }; }
curl -fsSL "https://codeload.github.com/termux/proot/tar.gz/refs/tags/$TAG" -o "$TMP/proot.tgz"
check "$TMP/proot.tgz" "$SOURCE"
mkdir "$TMP/src" "$TMP/dep"
tar xzf "$TMP/proot.tgz" -C "$TMP/src" --strip-components=1
for p in "$KEPT"/chronicle.patch "$KEPT"/stat-*.patch "$KEPT"/freeze-*.patch; do patch -d "$TMP/src" -p1 --quiet < "$p"; done
deb() { # file, hash → its files in $TMP/dep
  check "$KEPT/$1" "$2"
  mkdir "$TMP/deb" && (cd "$TMP/deb" && ar x "$KEPT/$1" && tar xf data.tar.* -C "$TMP/dep") && rm -rf "$TMP/deb"
}
deb libtalloc_2.6.0_aarch64.deb $TALLOC
deb libandroid-shmem_0.7_aarch64.deb $SHMEM
USR=$TMP/dep/data/data/com.termux/files/usr

# as Termux builds it (packages/proot/build.sh); the loader's path is only a default, the app names its own (PROOT_LOADER)
export PROOT_UNBUNDLE_LOADER=/data/data/com.termux/files/usr/libexec/proot
export CPPFLAGS="-DARG_MAX=131072 -DVERSION=\\\"${TAG#v}-chronicle3\\\""
export CFLAGS="-fstack-protector-strong -Oz -I$USR/include"
export LDFLAGS="-L$USR/lib -Wl,--as-needed -Wl,-z,relro,-z,now"
CC=$BIN/aarch64-linux-android24-clang
make -C "$TMP/src/src" CC="$CC" LD="$CC" STRIP="$BIN/llvm-strip" OBJCOPY="$BIN/llvm-objcopy" OBJDUMP="$BIN/llvm-objdump" GIT=false \
  PROOT_WITH_LIBANDROID_SHMEM=true proot loader/loader > "$TMP/make.log" 2>&1 || { tail -30 "$TMP/make.log" >&2; exit 1; }
grep -q '=[1-9][0-9]*;' "$TMP/src/src/loader/loader-info.c" || { echo "proot's loader offset is missing (loader-info.awk)" >&2; exit 1; }

NEW=$TMP/out
mkdir "$NEW"
"$BIN/llvm-strip" -o "$NEW/libproot.so" "$TMP/src/src/proot"
"$BIN/llvm-strip" -o "$NEW/libproot-loader.so" "$TMP/src/src/loader/loader"
cp "$(ls "$USR"/lib/libtalloc.so.*.* | head -1)" "$NEW/libtalloc.so"
cp "$USR/lib/libandroid-shmem.so" "$NEW/libandroid-shmem.so"
# the dynamic linker looks libraries up by file name inside the app's lib folder
pip install --quiet --disable-pip-version-check --root-user-action=ignore --target "$TMP/pip" "patchelf==$PATCHELF"
pe() { "$TMP/pip/bin/patchelf" "$@"; }
pe --set-soname libtalloc.so "$NEW/libtalloc.so"
pe --replace-needed libtalloc.so.2 libtalloc.so --remove-rpath "$NEW/libproot.so"
pe --remove-rpath "$NEW/libtalloc.so" "$NEW/libandroid-shmem.so"
chmod 755 "$NEW"/*.so
if [ -n "${PROOT_NEW:-}" ]; then (cd "$NEW" && sha256sum -- *.so)
else (cd "$NEW" && grep . <<< "$RESULT" | sha256sum -c --quiet) || { echo "proot did not come out as pinned" >&2; exit 1; }; fi
mkdir -p "$OUT"
cp "$NEW"/*.so "$OUT/"
echo "proot ready:"; ls -l "$OUT"/libproot*.so "$OUT/libtalloc.so" "$OUT/libandroid-shmem.so"

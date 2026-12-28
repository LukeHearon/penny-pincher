#!/bin/sh
# Builds the voice helper that ships inside the Mac app: penny-cohere, from a pinned transcribe.cpp with
# our patch, put where Tauri looks for it (src-tauri/tauri.macos.conf.json, externalBin).
# It runs on Apple silicon only. The universal app also needs the file under its two other names; on an
# Intel Mac the app doesn't start it and says why (src-tauri/src/voice.rs).
# Does nothing when the helper is newer than everything it is made from.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
COMMIT=fcdf11ce393741db1bf7a84c9d3b6d74c6684866 # transcribe.cpp 0.6.0
T="$here/build/transcribe.cpp"
out="$here/../src-tauri/binaries"
bin="$out/penny-cohere-aarch64-apple-darwin"
fresh=1
for f in "$here/penny-cohere.cpp" "$here/transcribe-scoring.patch" "$here/build-cohere.sh" "$here/bundle.sh"; do
  [ "$bin" -nt "$f" ] || fresh=
done
[ -n "$fresh" ] && exit 0

mkdir -p "$T" "$out"
[ -d "$T/.git" ] || git -C "$T" init -q
git -C "$T" cat-file -e "$COMMIT^{commit}" 2>/dev/null || git -C "$T" fetch -q --depth 1 https://github.com/handy-computer/transcribe.cpp "$COMMIT"
git -C "$T" checkout -q -f "$COMMIT"
git -C "$T" apply "$here/transcribe-scoring.patch"

# Accelerate's current LAPACK interface needs 13.3; without this the helper would need the build Mac's version.
export MACOSX_DEPLOYMENT_TARGET=13.3
export CMAKE_BUILD_PARALLEL_LEVEL="$(sysctl -n hw.physicalcpu)"
PENNY_TRANSCRIBE_DIR="$T" PENNY_HELPER_OUT="$bin.tmp" sh "$here/build-cohere.sh"
mv "$bin.tmp" "$bin"
cp "$bin" "$out/penny-cohere-universal-apple-darwin"
cp "$bin" "$out/penny-cohere-x86_64-apple-darwin"

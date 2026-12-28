#!/bin/sh
# Builds voice/build/penny-cohere, the voice helper on Cohere Transcribe 2 (macOS).
# It needs a transcribe.cpp checkout (https://github.com/handy-computer/transcribe.cpp) with
# voice/transcribe-scoring.patch applied:
#   git clone https://github.com/handy-computer/transcribe.cpp ../transcribe.cpp
#   git -C ../transcribe.cpp apply "$PWD/voice/transcribe-scoring.patch"
# PENNY_TRANSCRIBE_DIR points at the checkout (default: ../transcribe.cpp next to this project).
# The library is built in <checkout>/build-penny (git ignores it there); Metal is used automatically.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
T="${PENNY_TRANSCRIBE_DIR:-$here/../../transcribe.cpp}"
T="$(cd "$T" && pwd)"
if ! grep -q transcribe_score_phrases "$T/include/transcribe.h"; then
  echo "$T has no transcribe_score_phrases. Apply the patch: git -C $T apply $here/transcribe-scoring.patch" >&2
  exit 1
fi
B="$T/build-penny"
bin="${PENNY_HELPER_OUT:-$here/build/penny-cohere}"
cmake -S "$T" -B "$B" -DCMAKE_BUILD_TYPE=Release -DTRANSCRIBE_BUILD_TESTS=OFF -DTRANSCRIBE_BUILD_EXAMPLES=OFF >&2
cmake --build "$B" --target transcribe -j ${CMAKE_BUILD_PARALLEL_LEVEL:-} >&2
mkdir -p "$here/build"
libs="$B/src/libtranscribe.a $B/ggml/src/libggml.a $B/ggml/src/libggml-cpu.a $B/ggml/src/libggml-base.a"
[ -f "$B/ggml/src/ggml-metal/libggml-metal.a" ] && libs="$libs $B/ggml/src/ggml-metal/libggml-metal.a"
${CXX:-c++} -std=c++17 -O2 -I"$T/include" "$here/penny-cohere.cpp" -o "$bin" \
  $libs -lm -framework Foundation -framework Metal -framework MetalKit -framework Accelerate >&2
echo "$bin"

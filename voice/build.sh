#!/bin/sh
# Builds voice/build/penny-voice against a built whisper.cpp checkout.
# WHISPER_DIR defaults to ../whisper.cpp next to this project.
set -e
here="$(cd "$(dirname "$0")" && pwd)"
W="${PENNY_WHISPER_DIR:-$here/../../whisper.cpp}"
W="$(cd "$W" && pwd)"
B="$W/build"
if [ ! -f "$B/src/libwhisper.dylib" ] && [ ! -f "$B/src/libwhisper.so" ]; then
  echo "whisper.cpp is not built in $B. Run: cmake -B build && cmake --build build -j --config Release (in $W)" >&2
  exit 1
fi
mkdir -p "$here/build"
rpaths=""
for d in "$B/src" "$B/ggml/src" "$B/ggml/src/ggml-metal" "$B/ggml/src/ggml-blas"; do
  [ -d "$d" ] && rpaths="$rpaths -L$d -Wl,-rpath,$d"
done
${CXX:-c++} -std=c++17 -O2 -Wno-deprecated-literal-operator \
  -I"$W/include" -I"$W/ggml/include" -I"$W/examples" \
  "$here/penny-voice.cpp" -o "$here/build/penny-voice" \
  $rpaths -lwhisper
echo "$here/build/penny-voice"

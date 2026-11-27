#!/bin/sh
# Builds Box3D to single-threaded WASM, scalar and SIMD, exporting the whole public API
# so the binary size reflects a full binding rather than just the benchmark harness.
set -e
cd "$(dirname "$0")"

BOX3D_COMMIT=905a3b5cf4597143f0152bf4e33e5b3ffd9ad5c3
SRC=vendor/box3d

if [ ! -d "$SRC" ]; then
	git clone https://github.com/erincatto/box3d "$SRC"
	git -C "$SRC" checkout --quiet "$BOX3D_COMMIT"
fi

# emcc needs python >= 3.10, the Xcode one is older
if [ -z "$EMSDK_PYTHON" ]; then
	for p in python3.14 python3.13 python3.12 python3.11 python3.10; do
		if command -v $p >/dev/null; then export EMSDK_PYTHON="$(command -v $p)"; break; fi
	done
fi

# two declared symbols are compiled out of release builds
API=$(cat "$SRC"/include/box3d/*.h | grep -oE '^B3_API [^(]*\b(b3[A-Za-z0-9_]+)\(' | grep -oE 'b3[A-Za-z0-9_]+\($' | tr -d '(' | sort -u | grep -vE '^(b3InternalAssert|b3World_DumpShapeBounds)$' | sed 's/^/_/' | paste -sd, -)

mkdir -p dist
build() {
	name=$1; shift
	emcc -O3 -DNDEBUG -std=gnu17 -ffp-contract=off "$@" \
		-I"$SRC/include" -I"$SRC/src" \
		"$SRC"/src/*.c src/box3d_bench.c \
		-sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,node \
		-sALLOW_MEMORY_GROWTH -sSTACK_SIZE=1MB \
		-sEXPORTED_FUNCTIONS="_malloc,_free,$API" \
		-sEXPORTED_RUNTIME_METHODS=HEAPF32 \
		-Wno-undefined \
		-o "dist/$name.mjs"
	ls -l "dist/$name.wasm" "dist/$name.mjs" | awk '{print $5, $9}'
}

build box3d -DBOX3D_DISABLE_SIMD
build box3d-simd -msimd128 -msse2

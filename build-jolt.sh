#!/bin/sh
# Builds JoltPhysics.js single-threaded with SIMD. npm ships single-threaded without SIMD
# and multi-threaded with it, and the other engines here run single-threaded. Its heap is fixed at
# 128 MB by default, too little for the capacities the larger scenes need.
set -e
cd "$(dirname "$0")"

JOLT_VERSION=1.1.2
SRC=vendor/JoltPhysics.js

if [ ! -d "$SRC" ]; then
	git clone --recursive --depth 1 --branch "$JOLT_VERSION" https://github.com/jrouwe/JoltPhysics.js "$SRC"
fi

# emcc needs python >= 3.10, the Xcode one is older
if [ -z "$EMSDK_PYTHON" ]; then
	for p in python3.14 python3.13 python3.12 python3.11 python3.10; do
		if command -v $p >/dev/null; then export EMSDK_PYTHON="$(command -v $p)"; break; fi
	done
fi

# The step's scratch allocator is a fixed 10 MB that the binding doesn't expose, and Jolt
# aborts when a scene with raised contact limits outgrows it.
sed -i.bak 's/mTempAllocatorSize = 10 \* 1024 \* 1024/mTempAllocatorSize = 64 * 1024 * 1024/' "$SRC/JoltJS.h"

mkdir -p dist "$SRC/dist"
# Jolt's CMake assumes an emsdk checkout; em-config also finds a Homebrew install
rm -rf "$SRC/Build/ST-SIMD"
cmake -S "$SRC" -B "$SRC/Build/ST-SIMD" -DENABLE_SIMD=ON -DALLOW_MEMORY_GROWTH=ON -DCMAKE_BUILD_TYPE=Distribution \
	-DEMSCRIPTEN_ROOT="$(em-config EMSCRIPTEN_ROOT)"
cmake --build "$SRC/Build/ST-SIMD" -j"$(getconf _NPROCESSORS_ONLN)"

cp "$SRC/dist/jolt-physics.wasm.js" dist/jolt-simd.mjs
cp "$SRC/dist/jolt-physics.wasm.wasm" dist/jolt-physics.wasm.wasm
ls -l dist/jolt-simd.mjs dist/jolt-physics.wasm.wasm | awk '{print $5, $9}'

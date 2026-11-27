# js-headless-physics-benchmarks

Physics engines for JavaScript, benchmarked in Node with no renderer attached: the
cost of stepping a world on a server, and of everything a server does around the step.

**Results: https://endel.github.io/js-headless-physics-benchmarks/**

## Engines

| Engine | Kind | Build |
|---|---|---|
| [Box3D](https://github.com/erincatto/box3d) | WASM | built here, with and without SIMD |
| [Rapier](https://rapier.rs) | WASM | npm, plain, SIMD and deterministic |
| [Jolt](https://github.com/jrouwe/JoltPhysics.js) | WASM | built here, single-threaded with SIMD |
| [PhysX](https://github.com/fabmax/physx-js-webidl) | WASM | npm, PGS and TGS solvers |
| [Havok](https://www.npmjs.com/package/@babylonjs/havok) | WASM | npm |
| [tumble](https://github.com/isaac-mason/tumble) | WASM | npm canary |
| [crashcat](https://github.com/isaac-mason/crashcat) | JS | npm |
| [bounce](https://codeberg.org/perplexdotgg/bounce) | JS | npm |
| [cannon-es](https://github.com/pmndrs/cannon-es) | JS | npm |

## What is measured

Ten simulation scenes, timed per step: box, sphere, mixed and convex hull piles, a
pyramid, 400 separate towers, a city of 10,000 static blocks, a world falling asleep,
and chains of ball joints. Around them: closest-hit raycasts, the step cost of an idle
world, cold start, memory, body creation, and reading positions back out.

Every engine runs single-threaded at 1/60 s with its own default solver settings. Each
number is the fastest of three fresh processes, run interleaved, after a discarded
warm-up world. The results page lists the caveats; the main one is that solver effort
is not equalised, so a faster step can partly come from doing less work.

## Running it

```sh
npm install
npm run bench            # everything; about an hour
npm run report           # results/latest.json -> site/index.html
npm run publish-report   # rebuild the page and push it to gh-pages
```

To add or re-measure some engines without repeating everything, merge a run of just
those into the published results:

```sh
node run.mjs all --merge --engines tumble
```

A partial run takes filters, and writes `results/partial.json` so it never replaces
the published numbers:

```sh
node run.mjs scenes --kind wasm --scenes boxes-1024,chains-2048 --rounds 1
node run.mjs load --engines box3d-simd,havok
```

`--timeout` (seconds, default 60) is the limit for one run of one scene; an engine
that exceeds it is reported as such and skipped for that scene.

The Box3D and Jolt builds are committed under `dist/`. Rebuilding them needs
Emscripten and CMake: `npm run build`.

## Adding to it

- **An engine** is an adapter in `engines.mjs`: create a world, add boxes, spheres,
  hulls and ball joints, step, raycast, read positions. Declare what it `lacks` and
  the scenes that need it are skipped.
- **A scene** is a builder in `scenes.mjs` written against that adapter, so it runs
  on every engine unchanged.

## Notes on the builds

- Box3D is driven through a small C shim (`src/box3d_bench.c`) rather than a full
  binding, so its numbers are the engine's.
- Jolt's npm package has no single-threaded SIMD build. `build-jolt.sh` makes one,
  with a growable heap and a larger scratch allocator: the defaults abort or drop
  contacts in the 5,120-body scenes.
- PhysX's npm build refuses to start under Node; its adapter gives it browser globals
  while it initialises. Its binding has no closest-hit raycast, so the adapter fetches
  every hit and picks the nearest.

## License

MIT. The binaries in `dist/` are builds of Box3D and Jolt Physics, both MIT licensed.

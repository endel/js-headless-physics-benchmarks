import { engines } from "./engines.mjs";
import { scenes } from "./scenes.mjs";

const now = () => performance.now();
const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

// Cold-start timings for one engine: module import, WASM init, first world + step.
export async function measureLoad(engineName) {
  const def = engines[engineName];
  const t0 = now();
  const mod = await def.import();
  const t1 = now();
  const engine = await def.init(mod);
  const t2 = now();
  const w = engine.createWorld();
  w.addBox(false, 0, -1, 0, 10, 1, 10);
  w.addBox(true, 0, 2, 0, 0.5, 0.5, 0.5);
  w.step();
  const t3 = now();
  return { engine: engineName, import: t1 - t0, init: t2 - t1, firstStep: t3 - t2, total: t3 - t0 };
}

const WARMUP_STEPS = 60;

// One timed run from a fresh world, after a short discarded one that warms the JIT and
// grows the WASM heap, so every engine is timed over the same stretch of the scene.
export async function runScene(engineName, sceneName) {
  const def = engines[engineName];
  const scene = scenes[sceneName];
  const missing = (scene.needs ?? []).filter((n) => def.lacks?.includes(n));
  if (missing.length) return { engine: engineName, scene: sceneName, error: `no ${missing.join(", ")}` };

  const rss = () => globalThis.process?.memoryUsage?.rss() ?? null;
  const rssBefore = rss();
  const engine = await def.init(await def.import());
  const options = { sleep: scene.sleep ?? false };

  const warm = engine.createWorld(options);
  scene.build(warm);
  for (let i = 0; i < Math.min(WARMUP_STEPS, scene.steps); i++) warm.step();
  warm.destroy();
  globalThis.gc?.();

  const t0 = now();
  const w = engine.createWorld(options);
  scene.build(w);
  const build = now() - t0;

  const times = new Float64Array(scene.steps);
  const start = now();
  for (let i = 0; i < scene.steps; i++) {
    const s = now();
    w.step();
    times[i] = now() - s;
  }
  const total = now() - start;

  const n = w.count();
  const out = new Float32Array(n * 3);
  const reps = 20;
  let s = now();
  for (let i = 0; i < reps; i++) w.readEach(out);
  const readEach = (now() - s) / reps;
  let readBulk = null;
  if (w.readBulk) {
    const copy = new Float32Array(n * 7);
    s = now();
    for (let i = 0; i < reps; i++) copy.set(w.readBulk());
    readBulk = (now() - s) / reps;
  }

  // closest-hit raycasts against the stepped world; hits and the fraction sum should agree across engines
  let rayUs = null, rayHits = null, rayFractions = null;
  if (scene.rays) {
    const rays = scene.rays, count = rays.length / 6;
    const castAll = () => {
      let hits = 0, sum = 0;
      for (let i = 0; i < rays.length; i += 6) {
        const f = w.raycast(rays[i], rays[i + 1], rays[i + 2], rays[i + 3], rays[i + 4], rays[i + 5]);
        if (f >= 0) hits++, (sum += f);
      }
      return [hits, sum];
    };
    castAll();
    s = now();
    for (let i = 0; i < 5; i++) [rayHits, rayFractions] = castAll();
    rayUs = (1000 * (now() - s)) / (5 * count);
  }
  const rssMB = rssBefore == null ? null : (rss() - rssBefore) / 2 ** 20;

  // escaped: a body that blew up or tunnelled out, which makes the step time meaningless
  let minY = Infinity, maxY = -Infinity, sumY = 0, escaped = 0;
  for (let i = 0; i < n; i++) {
    const x = out[i * 3], y = out[i * 3 + 1], z = out[i * 3 + 2];
    if (!Number.isFinite(x + y + z) || Math.abs(x) > 1000 || Math.abs(y) > 1000 || Math.abs(z) > 1000 || y < -5) {
      escaped++;
      continue;
    }
    minY = Math.min(minY, y), maxY = Math.max(maxY, y), sumY += y;
  }
  w.destroy();

  const tail = times.slice(-100);
  const sorted = Float64Array.from(times).sort();
  return {
    engine: engineName, scene: sceneName, bodies: n, steps: scene.steps, build,
    mean: total / scene.steps, p50: pct(sorted, 0.5), p95: pct(sorted, 0.95), max: sorted[sorted.length - 1],
    settled: tail.reduce((a, b) => a + b, 0) / tail.length,
    readEach, readBulk, escaped, minY, maxY, meanY: sumY / Math.max(1, n - escaped),
    rayUs, rayHits, rayFractions, rssMB,
  };
}

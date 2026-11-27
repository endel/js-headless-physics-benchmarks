export const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const f = (x, d = 2) => (x == null ? "-" : x.toFixed(d));

export function table(rows, columns) {
  const cells = [columns.map((c) => c[0]), ...rows.map((r) => columns.map((c) => String(c[1](r))))];
  const widths = columns.map((_, i) => Math.max(...cells.map((row) => row[i].length)));
  return cells.map((row) => row.map((c, i) => (i ? c.padStart(widths[i]) : c.padEnd(widths[i]))).join("  ")).join("\n");
}

export const loadColumns = [
  ["engine", (r) => r.engine],
  ["import ms", (r) => f(r.import)],
  ["init ms", (r) => f(r.init)],
  ["first step ms", (r) => f(r.firstStep)],
  ["total ms", (r) => f(r.total)],
  ["min total", (r) => f(r.minTotal)],
];

export const sceneColumns = [
  ["scene", (r) => r.scene],
  ["engine", (r) => r.engine],
  ["bodies", (r) => r.bodies ?? "-"],
  ["mean ms/step", (r) => (r.error ? r.error : f(r.mean, 3))],
  ["p95", (r) => f(r.p95, 3)],
  ["settled", (r) => f(r.settled, 3)],
  ["build ms", (r) => f(r.build, 1)],
  ["read/body ms", (r) => f(r.readEach, 3)],
  ["read bulk ms", (r) => f(r.readBulk, 3)],
  ["meanY", (r) => f(r.meanY, 2)],
  ["maxY", (r) => f(r.maxY, 2)],
  ["escaped", (r) => r.escaped ?? "-"],
  ["us/ray", (r) => f(r.rayUs, 3)],
  ["ray hits", (r) => r.rayHits ?? "-"],
  ["rss MB", (r) => f(r.rssMB, 0)],
  ["spread", (r) => (r.spread == null ? "-" : `${f(r.spread)}x`)],
];

// The fastest of an engine's runs of a scene; spread is its slowest mean over its fastest.
export function summarizeScene(samples) {
  if (samples[0].error) return samples[0];
  const best = samples.reduce((a, b) => (b.mean < a.mean ? b : a));
  return { ...best, spread: Math.max(...samples.map((s) => s.mean)) / best.mean };
}

// Step time relative to `baseline`, one row per scene and one column per engine.
export function ratioTable(rows, baseline) {
  const names = [...new Set(rows.map((r) => r.engine))];
  const byScene = Map.groupBy(rows, (r) => r.scene);
  const columns = [["scene", (s) => s], ...names.map((e) => [e, (s) => {
    const mine = byScene.get(s).find((r) => r.engine === e), base = byScene.get(s).find((r) => r.engine === baseline);
    return mine?.mean && base?.mean ? `${f(mine.mean / base.mean)}x` : "-";
  }])];
  return table([...byScene.keys()], columns);
}

// Median of each numeric field across samples.
export function summarizeLoad(samples) {
  const out = { engine: samples[0].engine, minTotal: Math.min(...samples.map((s) => s.total)) };
  for (const k of ["import", "init", "firstStep", "total"]) out[k] = median(samples.map((s) => s[k]));
  return out;
}

// Turns a results file into a self-contained comparison page.
// usage: node build-report.mjs [results.json] [out.html] [--fragment]
// --fragment leaves out the document wrapper, for hosts that supply their own.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const fragment = process.argv.includes("--fragment");
const [input = "results/latest.json", output = "site/index.html"] = args;
const REPO = "https://github.com/endel/js-headless-physics-benchmarks";
const results = JSON.parse(readFileSync(input, "utf8"));

// [title, what it is]
const scenes = {
  "pyramid-1275": ["Pyramid", "1,275 boxes in one tall, tightly coupled stack."],
  "boxes-1024": ["Box pile", "1,024 boxes dropped into a walled pit."],
  "boxes-5120": ["Big box pile", "5,120 boxes dropped into a walled pit."],
  "spheres-5120": ["Big sphere pile", "5,120 spheres dropped into a walled pit."],
  "mixed-2048": ["Mixed pile", "1,024 boxes and 1,024 spheres in a pit."],
  "hulls-2048": ["Convex hull pile", "2,048 irregular twelve-point shapes in a pit."],
  "stacks-3200": ["400 towers", "3,200 boxes in separate eight-box towers: many small groups instead of one big one."],
  "city-10k-static": ["City", "10,000 static blocks with 512 boxes falling among them, like a game level."],
  "resting-5120-sleep": ["Going to sleep", "5,120 boxes at rest with sleeping allowed, from first step until they are all asleep."],
  "chains-2048": ["Joint chains", "64 chains of 32 links on ball joints. Links never touch, so this times joints alone."],
};

// [display name, family, main build of its family, note]
const engines = {
  "box3d-simd": ["Box3D", "Box3D", true, "Built from source with SIMD, driven through a small C shim."],
  "box3d": ["Box3D, no SIMD", "Box3D", false, "Built from source without SIMD, driven through a small C shim."],
  "rapier-simd": ["Rapier", "Rapier", true, "Published npm SIMD build."],
  "rapier": ["Rapier, no SIMD", "Rapier", false, "Published npm build."],
  "rapier-deterministic": ["Rapier, deterministic", "Rapier", false, "Published npm build with cross-platform determinism."],
  "jolt-simd": ["Jolt", "Jolt", true, "Built from source: npm has no single-threaded SIMD build. Body, pair and contact limits and the scratch allocator are raised, because the defaults drop contacts in the 5,120-body scenes."],
  "physx-pgs": ["PhysX", "PhysX", true, "Published npm build with its default PGS solver. It refuses to start under Node, so it is given browser globals during start-up. Its binding has no closest-hit raycast: all hits are fetched and the nearest picked in JS."],
  "physx-tgs": ["PhysX, TGS solver", "PhysX", false, "Same build as PhysX with the TGS solver."],
  "havok": ["Havok", "Havok", true, "Published npm build. Closed source; solver settings are not exposed."],
  "tumble": ["tumble", "tumble", true, "Published npm canary build; the engine is pre-release."],
  "crashcat": ["crashcat", "crashcat", true, "Pure JavaScript."],
  "bounce": ["bounce", "bounce", true, "Pure JavaScript."],
  "cannon-es": ["cannon-es", "cannon-es", true, "Pure JavaScript, unmaintained since 2022. Given its sweep-and-prune broadphase instead of the all-pairs default. No convex hull scene."],
};

const data = { ...results, sceneInfo: scenes, engineInfo: engines, generated: results.date ?? new Date().toISOString().slice(0, 10), repo: REPO };

const page = String.raw`<title>Headless Physics Benchmark</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;600;700&family=JetBrains+Mono:wght@400;600&display=swap">
<style>
/* layout: summary cards first (who wins, how far ahead), then the full tables, then the fine print */
:root {
  --bg: #f4f6f9; --surface: #ffffff; --fg: #171a21; --muted: #5d6471; --line: #e1e5eb; --track: #edf0f4;
  --heat: 37, 125, 224; --best: #006c10; --warn: #a45a00; --accent: #1b64be;
  --c1: #257de0; --c2: #f47230; --c3: #00b894; --c4: #f2a600; --c5: #ee7fac; --c6: #008a17; --c7: #6a4ce2; --c8: #ec4647;
  --display: "Space Grotesk", "Inter", system-ui, sans-serif;
  --body: "Inter", system-ui, -apple-system, "Segoe UI", sans-serif;
  --mono: "JetBrains Mono", ui-monospace, "SF Mono", Menlo, monospace;
}
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) {
  --bg: #121419; --surface: #1b1e24; --fg: #eceef2; --muted: #9aa1ad; --line: #2c3038; --track: #262a32;
  --heat: 51, 140, 237; --best: #53c556; --warn: #fbb315; --accent: #6aabf1;
  --c1: #338ced; --c2: #e76624; --c3: #00a888; --c4: #d28e05; --c5: #e24d8b; --c6: #0aac23; --c7: #9887ef; --c8: #eb6263; color-scheme: dark } }
:root[data-theme="dark"] {
  --bg: #121419; --surface: #1b1e24; --fg: #eceef2; --muted: #9aa1ad; --line: #2c3038; --track: #262a32;
  --heat: 51, 140, 237; --best: #53c556; --warn: #fbb315; --accent: #6aabf1;
  --c1: #338ced; --c2: #e76624; --c3: #00a888; --c4: #d28e05; --c5: #e24d8b; --c6: #0aac23; --c7: #9887ef; --c8: #eb6263; color-scheme: dark }

body { background: var(--bg); color: var(--fg); font: 15px/1.55 var(--body); padding-block: 44px 72px;
  padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
main { max-width: 1120px; margin: 0 auto; display: grid; gap: 48px; min-width: 0; }
section, header { display: grid; gap: 16px; min-width: 0; }
h1 { font: 700 34px/1.1 var(--display); margin: 0; text-wrap: balance; letter-spacing: -0.02em; }
h2 { font: 600 21px/1.25 var(--display); margin: 0; text-wrap: balance; letter-spacing: -0.01em; }
h3 { font: 600 14px/1.3 var(--body); margin: 0; }
p { margin: 0; max-width: 66ch; }
.lede { font-size: 18px; line-height: 1.5; }
.meta, .hint { color: var(--muted); font-size: 13px; }
code { font: 13px var(--mono); }
a { color: var(--accent); }
.dot { display: inline-block; width: 10px; height: 10px; border-radius: 3px; flex: none; }

.card { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 22px; display: grid; gap: 16px; min-width: 0; align-content: start; }
.duo { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 20px; align-items: start; }
@media (max-width: 820px) { .duo { grid-template-columns: minmax(0, 1fr); } }

.pie { display: flex; flex-wrap: wrap; gap: 20px 28px; align-items: center; justify-content: center; }
.pie svg { width: 200px; height: 200px; flex: none; max-width: 100%; }
.pie path { stroke: var(--surface); stroke-width: 2; cursor: default; }
.pie .total { font: 700 30px var(--display); fill: var(--fg); }
.pie .sub { font: 500 11px var(--body); fill: var(--muted); letter-spacing: 0.06em; text-transform: uppercase; }
.pie .slice-label { font: 600 13px var(--body); fill: #ffffff; pointer-events: none; }
.legend-list { display: grid; gap: 10px; min-width: 150px; }
.legend-list div { display: grid; grid-template-columns: auto 1fr auto; gap: 10px; align-items: center; font-size: 14px; }
.legend-list b { font: 600 14px var(--mono); }
.legend-list small { color: var(--muted); font-size: 12px; }

.wins { display: grid; gap: 0; }
.wins h3 { color: var(--muted); font-size: 11px; letter-spacing: 0.07em; text-transform: uppercase; padding: 4px 0 6px; }
.wins h3:not(:first-child) { margin-top: 14px; }
.win { display: grid; grid-template-columns: minmax(0, 1fr) auto auto; gap: 12px; align-items: center; padding: 7px 0; border-top: 1px solid var(--line); font-size: 14px; }
.win .who { display: inline-flex; gap: 7px; align-items: center; font-weight: 500; white-space: nowrap; }
.win .by { font: 12px var(--mono); color: var(--muted); min-width: 92px; text-align: right; white-space: nowrap; }

.bars { display: grid; gap: 10px; }
.bar { display: grid; grid-template-columns: 96px minmax(0, 1fr) 64px; gap: 12px; align-items: center; font-size: 14px; }
.bar .name { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bar .track { height: 18px; border-radius: 4px; background: var(--track); overflow: hidden; }
.bar .fill { display: block; height: 100%; border-radius: 0 4px 4px 0; background: rgb(var(--heat)); min-width: 3px; }
.bar .val { font: 600 13px var(--mono); text-align: right; }
.bar small { grid-column: 2 / -1; color: var(--muted); font-size: 12px; margin-top: -6px; }

.controls { display: flex; flex-wrap: wrap; gap: 10px 20px; align-items: center; }
.seg { display: inline-flex; border: 1px solid var(--line); border-radius: 9px; overflow: hidden; background: var(--surface); }
.seg button { font: 500 13px var(--body); color: var(--muted); background: none; border: 0; padding: 8px 14px; cursor: pointer; }
.seg button[aria-pressed="true"] { background: var(--fg); color: var(--bg); }
.seg button:focus-visible, label.check:focus-within, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
label.check { display: inline-flex; gap: 7px; align-items: center; font-size: 13px; color: var(--muted); cursor: pointer; }

.scroll { overflow-x: auto; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); }
table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
th, td { padding: 10px 14px; text-align: right; white-space: nowrap; border-bottom: 1px solid var(--line); }
tr:last-child > td, tr:last-child > th { border-bottom: 0; }
thead th { font: 600 13px var(--body); vertical-align: bottom; background: var(--surface); }
thead th small { display: block; font: 400 11px var(--body); color: var(--muted); }
th.row { text-align: left; font: 600 14px var(--body); position: sticky; left: 0; background: var(--surface); z-index: 1; }
th.row small { display: block; font-weight: 400; color: var(--muted); font-size: 12px; white-space: normal; min-width: 150px; max-width: 240px; line-height: 1.4; }
td.num { font: 13px var(--mono); }
td.num.best { font-weight: 600; }
td.num.best::after { content: "fastest"; display: block; font: 600 10px var(--body); letter-spacing: 0.05em; text-transform: uppercase; color: var(--best); }
td.num.best.low::after { content: "lowest"; }
td.none { color: var(--muted); font: 12px var(--body); }
.flag { color: var(--warn); font-weight: 600; }
.sep { border-left: 1px solid var(--line); }
table.plain td, table.plain th { text-align: left; white-space: normal; vertical-align: top; font-size: 14px; }
table.plain td:first-child { white-space: nowrap; font-weight: 600; }
table.plain td:nth-child(3) { font: 13px var(--mono); }

.legend { display: flex; flex-wrap: wrap; gap: 6px 18px; align-items: center; color: var(--muted); font-size: 12px; }
.ramp { display: inline-flex; align-items: center; gap: 6px; }
.ramp i { display: inline-block; width: 22px; height: 12px; border-radius: 3px; border: 1px solid var(--line); }
details { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; }
summary { cursor: pointer; padding: 16px 20px; font: 600 16px var(--display); border-radius: 14px; }
details > div { padding: 0 20px 20px; display: grid; gap: 14px; min-width: 0; }
ul { margin: 0; padding-left: 20px; max-width: 72ch; display: grid; gap: 8px; }
#tip { position: fixed; z-index: 20; pointer-events: none; background: var(--fg); color: var(--bg); font: 12px/1.5 var(--mono);
  padding: 8px 10px; border-radius: 7px; white-space: pre; max-width: calc(100vw - 32px); }
</style>

<main>
  <header>
    <h1>Headless Physics Benchmark</h1>
    <p class="lede" id="lede"></p>
    <p class="meta" id="meta"></p>
  </header>

  <section>
    <h2>Who wins</h2>
    <div class="duo">
      <div class="card">
        <h3>Share of tests won</h3>
        <div class="pie"><svg id="pie" viewBox="0 0 200 200" role="img" aria-label="Share of tests won by each engine"></svg><div class="legend-list" id="pie-legend"></div></div>
        <p class="hint" id="pie-note"></p>
      </div>
      <div class="card">
        <h3>Winner of each test, and its lead over the next engine</h3>
        <div class="wins" id="wins"></div>
      </div>
    </div>
  </section>

  <section>
    <h2>How far apart they are</h2>
    <div class="card">
      <p>Typical step time compared with the fastest engine, averaged over the ten simulation scenes. <b>2×</b> means a step usually takes twice as long.</p>
      <div class="bars" id="bars"></div>
    </div>
  </section>

  <section>
    <h2>Time per simulation step</h2>
    <p>Milliseconds to advance the world by one 60 Hz tick. Lower is better: a 60 Hz server has 16.7 ms per tick for everything it does.</p>
    <div class="controls">
      <div class="seg" role="group" aria-label="Cell value">
        <button type="button" id="mode-ms" aria-pressed="true">Milliseconds</button>
        <button type="button" id="mode-x" aria-pressed="false">× fastest</button>
      </div>
      <label class="check"><input type="checkbox" id="show-variants"> Show every build (no-SIMD, deterministic, other solvers)</label>
      <label class="check"><input type="checkbox" id="show-js" checked> Show pure-JS engines</label>
    </div>
    <div class="scroll"><table id="steps"></table></div>
    <div class="legend">
      <span class="ramp">Shading: <i style="background:rgba(var(--heat),0)"></i>fastest <i style="background:rgba(var(--heat),.22)"></i>4× slower <i style="background:rgba(var(--heat),.45)"></i>16× or more</span>
      <span><span class="flag">†</span> ended at a clearly different height from the others, so it did different work</span>
      <span>Hover a cell for details</span>
    </div>
  </section>

  <section>
    <h2>Beyond the step</h2>
    <p>What a server pays around the simulation: queries, idle worlds, start-up, memory, and reading state back out to send to clients. Lower is better in every row.</p>
    <div class="scroll"><table id="other"></table></div>
  </section>

  <section>
    <details>
      <summary>Engines as tested</summary>
      <div><div class="scroll"><table id="engines" class="plain"></table></div></div>
    </details>
    <details open>
      <summary>How to read this</summary>
      <div><ul>
        <li>Every engine runs single-threaded at a fixed 1/60 s step with sleeping off, except in the sleep scene. Each number is the fastest of three fresh Node processes, run interleaved, each after a discarded warm-up world. Engines added later are measured in their own run and say so in the engine list.</li>
        <li>Solver effort is not equalised. Each engine runs its own default iteration counts, because the counts mean different things in different solvers. A faster step can partly come from doing less work per step.</li>
        <li>Box3D is driven through a thin C shim rather than the <code>@endel/box3d</code> bindings, so its numbers are the engine's, not the package's.</li>
        <li>Memory is how much the Node process grew from before the engine loaded to the end of the 5,120-box run. It includes the engine's own code and varies between runs, so read it as rough.</li>
        <li>Raycasts are 10,000 closest-hit rays through the city scene. Every engine reported the same hits, which is what makes the timings comparable.</li>
        <li>One machine, one Node version. Treat differences under about 10% as noise.</li>
      </ul></div>
    </details>
    <p class="meta">Tooling, raw results and instructions for running it yourself: <a id="repo"></a></p>
  </section>
</main>
<div id="tip" hidden></div>

<script id="data" type="application/json">__DATA__</script>
<script>
const D = JSON.parse(document.getElementById("data").textContent);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const ids = D.engines.map((e) => e.engine);
const kindOf = Object.fromEntries(D.engines.map((e) => [e.engine, e.kind]));
const label = (e) => D.engineInfo[e]?.[0] ?? e, family = (e) => D.engineInfo[e]?.[1] ?? e, isMain = (e) => D.engineInfo[e]?.[2] ?? true;
// colour follows the engine family, in a fixed order, whoever happens to win
const families = [...new Set(Object.values(D.engineInfo).map((i) => i[1]))];
// eight hues is the palette's limit; families past it share the muted ink
const colour = (fam) => (families.indexOf(fam) < 8 ? "var(--c" + (families.indexOf(fam) + 1) + ")" : "var(--muted)");
const stepScenes = Object.keys(D.sceneInfo).filter((s) => D.scenes.some((r) => r.scene === s));
const cell = (scene, engine) => D.scenes.find((r) => r.scene === scene && r.engine === engine);
const fmt = (v) => (v == null ? "–" : v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v >= 1 ? v.toFixed(2) : v.toFixed(3));
const times = (r) => (r >= 100 ? r.toFixed(0) : r >= 10 ? r.toFixed(1) : r.toFixed(2)) + "×";
const heat = (ratio) => "rgba(var(--heat)," + (Math.min(1, Math.log2(Math.max(1, ratio)) / 4) * 0.45).toFixed(3) + ")";
const median = (xs) => xs.slice().sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// every test as a row: { label, note, group, floor, values: engine -> { v, tip, flag, why } }, lower is better
function stepRows() {
  return stepScenes.map((scene) => {
    const done = ids.map((e) => cell(scene, e)).filter((r) => r && r.mean != null);
    const typicalY = median(done.filter((r) => kindOf[r.engine] === "wasm").map((r) => r.meanY));
    const values = {};
    for (const engine of ids) {
      const r = cell(scene, engine);
      if (!r) continue;
      if (r.mean == null) { values[engine] = { why: r.error === "crashed" ? "crashed" : r.error?.startsWith("over") ? "over 60 s" : "not supported" }; continue; }
      const off = Math.abs(r.meanY - typicalY) > Math.max(0.15 * Math.abs(typicalY), 0.2) || r.escaped > 0;
      values[engine] = { v: r.mean, flag: off, tip: label(engine) + " · " + D.sceneInfo[scene][0] + "\nmean      " + fmt(r.mean) + " ms\n95% under " + fmt(r.p95) + " ms\nlast 100  " + fmt(r.settled) + " ms\nrun spread " + r.spread.toFixed(2) + "×\nrest height " + r.meanY.toFixed(2) + (r.escaped ? "\nescaped   " + r.escaped + " bodies" : "") };
    }
    return { label: D.sceneInfo[scene][0], note: D.sceneInfo[scene][1], group: "Simulation scenes", values };
  });
}
function otherRows() {
  const pick = (scene, key, unit) => Object.fromEntries(ids.map((engine) => {
    const r = cell(scene, engine);
    return [engine, r && r[key] != null ? { v: r[key], tip: label(engine) + "\n" + fmt(r[key]) + " " + unit } : { why: r?.error ? "no result" : "–" }];
  }));
  const load = Object.fromEntries(D.load.map((r) => [r.engine, { v: r.total, tip: label(r.engine) + "\nimport     " + fmt(r.import) + " ms\ninitialise " + fmt(r.init) + " ms\nfirst step " + fmt(r.firstStep) + " ms" }]));
  return [
    { label: "Raycast", unit: "µs per ray", note: "Closest hit, 10,000 rays through the city.", values: pick("raycast-city", "rayUs", "µs per ray") },
    { label: "Idle world", unit: "ms per step", floor: 0.01, note: "Step time once all 5,120 resting bodies are asleep.", values: pick("resting-5120-sleep", "settled", "ms") },
    { label: "Cold start", unit: "ms", note: "Import, initialise and take a first step in a fresh process.", values: load },
    { label: "Memory", unit: "MB", note: "Process growth after loading the engine and running 5,120 boxes.", values: pick("boxes-5120", "rssMB", "MB") },
    { label: "Create 5,120 bodies", unit: "ms", note: "Building the big box pile.", values: pick("boxes-5120", "build", "ms") },
    { label: "Read 5,120 positions", unit: "ms", note: "One call per body, the way most bindings are used.", values: pick("boxes-5120", "readEach", "ms") },
    { label: "Bulk read 5,120 positions", unit: "ms", note: "One pass over the engine's own transform buffer, where it has one.", values: pick("boxes-5120", "readBulk", "ms") },
  ].map((r) => ({ ...r, group: "Server costs" }));
}
const STEP = stepRows(), OTHER = otherRows();

// winner per test by engine family; values under a row's floor are below timer resolution and tie
function verdict(row) {
  const floor = row.floor ?? 0, byFamily = {};
  for (const e of ids) {
    const c = row.values[e];
    if (!c || c.v == null) continue;
    const v = Math.max(c.v, floor), fam = family(e);
    if (byFamily[fam] == null || v < byFamily[fam]) byFamily[fam] = v;
  }
  const ranked = Object.entries(byFamily).sort((a, b) => a[1] - b[1]);
  if (ranked.length < 2) return null;
  const winners = ranked.filter(([, v]) => v === ranked[0][1]).map(([f]) => f);
  const next = ranked[winners.length];
  return { winners, lead: next ? next[1] / ranked[0][1] : null, runnerUp: next?.[0] };
}

let mode = "ms";
function visibleEngines() {
  return ids.filter((e) => ($("show-js").checked || kindOf[e] !== "js") && ($("show-variants").checked || isMain(e)));
}
function head(engines) {
  return "<thead><tr><th class='row'></th>" + engines.map((e, i) =>
    "<th" + (kindOf[e] === "js" && kindOf[engines[i - 1]] !== "js" ? " class='sep'" : "") + ">" + esc(label(e)) + "<small>" + (kindOf[e] === "js" ? "JavaScript" : "WebAssembly") + "</small></th>").join("") + "</tr></thead>";
}
function body(rows, engines, bestWord) {
  return "<tbody>" + rows.map((row) => {
    const floor = row.floor ?? 0, at = (v) => Math.max(v, floor);
    const best = Math.min(...engines.map((e) => row.values[e]).filter((c) => c && c.v != null).map((c) => at(c.v)));
    return "<tr><th class='row'>" + esc(row.label) + (row.unit ? ", " + esc(row.unit) : "") + (row.note ? "<small>" + esc(row.note) + "</small>" : "") + "</th>" + engines.map((e, i) => {
      const c = row.values[e], sep = kindOf[e] === "js" && kindOf[engines[i - 1]] !== "js" ? " sep" : "";
      if (!c || c.v == null) return "<td class='none" + sep + "'>" + esc(c?.why ?? "–") + "</td>";
      const ratio = best > 0 ? at(c.v) / best : 1;
      const text = mode === "x" ? times(ratio) : c.v < floor ? "<" + floor : fmt(c.v);
      return "<td class='num" + sep + (at(c.v) === best ? " best" + (bestWord === "lowest" ? " low" : "") : "") + "' style='background:" + heat(ratio) + "' data-tip=\"" + esc(c.tip ?? "") + "\">" +
        text + (c.flag ? "<span class='flag'> †</span>" : "") + "</td>";
    }).join("") + "</tr>";
  }).join("") + "</tbody>";
}
function render() {
  const engines = visibleEngines();
  $("steps").innerHTML = head(engines) + body(STEP, engines, "fastest");
  $("other").innerHTML = head(engines) + body(OTHER, engines, "lowest");
}

// pie of tests won, the per-test winners list, and the headline: all from the same verdicts
(() => {
  const tests = [...STEP, ...OTHER].map((row) => ({ row, verdict: verdict(row) })).filter((t) => t.verdict);
  const wins = {};
  for (const t of tests) for (const f of t.verdict.winners) wins[f] = (wins[f] ?? 0) + 1;
  const ranked = Object.entries(wins).sort((a, b) => b[1] - a[1] || families.indexOf(a[0]) - families.indexOf(b[0]));
  const total = ranked.reduce((n, [, w]) => n + w, 0), shared = tests.filter((t) => t.verdict.winners.length > 1);

  const R = 92, r = 54, C = 100, point = (rad, a) => (C + rad * Math.sin(a)).toFixed(2) + " " + (C - rad * Math.cos(a)).toFixed(2);
  let angle = 0, svg = "";
  for (const [fam, n] of ranked) {
    const sweep = (n / total) * 2 * Math.PI, a0 = angle, a1 = angle + Math.min(sweep, 2 * Math.PI - 0.0001), big = sweep > Math.PI ? 1 : 0;
    svg += "<path fill='" + colour(fam) + "' d='M" + point(R, a0) + "A" + R + " " + R + " 0 " + big + " 1 " + point(R, a1) + "L" + point(r, a1) + "A" + r + " " + r + " 0 " + big + " 0 " + point(r, a0) + "Z' data-tip=\"" +
      esc(fam + "\n" + n + " of " + total + " wins (" + Math.round((100 * n) / total) + "%)") + "\"></path>";
    if (sweep > 0.5) svg += "<text class='slice-label' text-anchor='middle' dominant-baseline='central' x='" + (C + ((R + r) / 2) * Math.sin(a0 + sweep / 2)).toFixed(1) + "' y='" + (C - ((R + r) / 2) * Math.cos(a0 + sweep / 2)).toFixed(1) + "'>" + n + "</text>";
    angle += sweep;
  }
  svg += "<text class='total' text-anchor='middle' x='100' y='102'>" + tests.length + "</text><text class='sub' text-anchor='middle' x='100' y='120'>tests</text>";
  $("pie").innerHTML = svg;
  $("pie-legend").innerHTML = ranked.map(([fam, n]) => "<div><span class='dot' style='background:" + colour(fam) + "'></span><span>" + esc(fam) + "</span><span><b>" + n + "</b> <small>" + (n === 1 ? "win" : "wins") + "</small></span></div>").join("");
  $("pie-note").textContent = "Ten simulation scenes and seven server costs, with the best build of each engine counted." +
    (shared.length ? " " + shared.map((t) => t.row.label).join(" and ") + (shared.length > 1 ? " are ties" : " is a tie") + " below what the timer can resolve, so each tied engine gets a win." : "");

  let html = "", group = "";
  for (const { row, verdict: v } of tests) {
    if (row.group !== group) html += "<h3>" + esc((group = row.group)) + "</h3>";
    html += "<div class='win'><span>" + esc(row.label) + "</span><span class='who'>" + v.winners.map((f) => "<span class='dot' style='background:" + colour(f) + "'></span>" + esc(f)).join(" ") + "</span><span class='by' title='" +
      esc(v.runnerUp ? "next: " + v.runnerUp : "") + "'>" + (v.lead ? (v.winners.length > 1 ? "tied · " : "") + times(v.lead) + " ahead" : "") + "</span></div>";
  }
  $("wins").innerHTML = html;

  const top = ranked[0], rest = ranked.slice(1).map(([f, n]) => f + " " + n).join(", ");
  $("lede").textContent = families.length + " physics engines stepped in Node with no renderer attached, across " + tests.length + " tests. " + top[0] + " wins " + top[1] + " of them" + (rest ? " (" + rest + ")." : ".");
  $("meta").textContent = D.cpu + " · Node " + D.node.replace(/^v/, "") + " · " + ids.length + " builds · measured " + D.generated;
})();

// typical slowdown: geometric mean of step time over the fastest, across the scenes each engine finished
(() => {
  const rows = ids.filter(isMain).map((e) => {
    const ratios = STEP.map((row) => {
      const best = Math.min(...ids.map((x) => row.values[x]?.v).filter((v) => v != null));
      return row.values[e]?.v != null ? row.values[e].v / best : null;
    }).filter((x) => x != null);
    return { e, n: ratios.length, g: Math.exp(ratios.reduce((s, x) => s + Math.log(x), 0) / ratios.length) };
  }).filter((x) => x.n).sort((a, b) => a.g - b.g);
  const max = Math.log2(Math.max(...rows.map((x) => x.g))) || 1;
  $("bars").innerHTML = rows.map((x) =>
    "<div class='bar' data-tip=\"" + esc(label(x.e) + "\n" + times(x.g) + " the fastest step, typically\nfinished " + x.n + " of " + STEP.length + " scenes") + "\"><span class='name'>" + esc(label(x.e)) + "</span><span class='track'><span class='fill' style='width:" +
    Math.max(1, (100 * Math.log2(x.g)) / max).toFixed(1) + "%'></span></span><span class='val'>" + times(x.g) + "</span>" +
    (x.n < STEP.length ? "<small>finished " + x.n + " of " + STEP.length + " scenes within the time limit, so this understates it</small>" : "") + "</div>").join("") +
    "<p class='hint'>Bar length is on a doubling scale: each equal step along the bar is another 2× slower.</p>";
})();

$("repo").href = D.repo;
$("repo").textContent = D.repo.replace("https://", "");

$("engines").innerHTML = "<thead><tr><th>Engine</th><th>Kind</th><th>Version</th><th>Solver effort per step</th><th>Notes</th></tr></thead><tbody>" +
  D.engines.map((e) => "<tr><td>" + esc(label(e.engine)) + "</td><td>" + (e.kind === "js" ? "JavaScript" : "WebAssembly") + "</td><td>" + esc(e.version) + "</td><td>" + esc(e.settings) + "</td><td>" + esc((D.engineInfo[e.engine]?.[3] ?? "") + (D.merged?.[e.engine] ? " Measured in a later run on the same machine, " + D.merged[e.engine] + ". " + (D.mergedNotes?.[e.engine] ?? "") : "")) + "</td></tr>").join("") + "</tbody>";

for (const id of ["mode-ms", "mode-x"]) $(id).addEventListener("click", () => {
  mode = id === "mode-x" ? "x" : "ms";
  $("mode-ms").setAttribute("aria-pressed", mode === "ms");
  $("mode-x").setAttribute("aria-pressed", mode === "x");
  render();
});
$("show-js").addEventListener("change", render);
$("show-variants").addEventListener("change", render);

const tip = $("tip");
document.addEventListener("pointermove", (ev) => {
  const el = ev.target.closest?.("[data-tip]");
  if (!el || !el.dataset.tip) return void (tip.hidden = true);
  tip.textContent = el.dataset.tip;
  tip.hidden = false;
  const w = tip.offsetWidth, h = tip.offsetHeight;
  tip.style.left = Math.max(8, Math.min(innerWidth - w - 8, ev.clientX + 14)) + "px";
  tip.style.top = (ev.clientY + h + 24 > innerHeight ? ev.clientY - h - 12 : ev.clientY + 16) + "px";
});
document.addEventListener("pointerleave", () => (tip.hidden = true));
render();
</script>
`;

const content = page.replace("__DATA__", () => JSON.stringify(data).replace(/</g, "\\u003c"));
const document = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<style>body { margin: 0 }</style>
${content}`;
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, fragment ? content : document);
console.log(`${output}: ${results.engines.length} engines, ${results.scenes.length} scene results`);

// usage: node run.mjs [load|scenes|all] [--engines a,b] [--scenes a,b] [--kind wasm|js] [--rounds n] [--timeout s] [--merge]
// --merge folds a run of some engines into results/latest.json, replacing only their rows
import { execFile } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { cpus } from "node:os";
import { promisify } from "node:util";
import { engines } from "./engines.mjs";
import { scenes } from "./scenes.mjs";
import { loadColumns, ratioTable, sceneColumns, summarizeLoad, summarizeScene, table } from "./report.mjs";

const args = process.argv.slice(2);
const what = args[0] && !args[0].startsWith("--") ? args.shift() : "all";
const opt = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const list = (name, all) => opt(name)?.split(",") ?? all;

const kind = opt("kind");
const engineNames = list("engines", Object.keys(engines)).filter((e) => !kind || engines[e].kind === kind);
const sceneNames = list("scenes", Object.keys(scenes));
const rounds = Number(opt("rounds") ?? 3);
const timeout = 1000 * Number(opt("timeout") ?? 60);
for (const e of engineNames) if (!engines[e]) throw new Error(`unknown engine ${e}`);
for (const s of sceneNames) if (!scenes[s]) throw new Error(`unknown scene ${s}`);

// printed and kept, so the tables are saved next to the numbers
const lines = [];
const say = (text) => (console.log(text), lines.push(text));

const run = promisify(execFile);
const child = async (...a) =>
  JSON.parse((await run(process.execPath, ["--expose-gc", "child.mjs", ...a], { encoding: "utf8", timeout })).stdout);

const version = (def) => def.version ?? JSON.parse(readFileSync(`node_modules/${def.pkg}/package.json`, "utf8")).version;
const info = engineNames.map((e) => ({ engine: e, kind: engines[e].kind, version: version(engines[e]), settings: engines[e].settings }));
const results = { date: new Date().toISOString().slice(0, 10), node: process.version, cpu: cpus()[0].model, engines: info, load: [], scenes: [] };
say(`\nEngines, ${results.cpu}\n` + table(info, [["engine", (r) => r.engine], ["kind", (r) => r.kind], ["version", (r) => r.version], ["solver", (r) => r.settings]]));

if (what !== "scenes") {
  const samples = Object.fromEntries(engineNames.map((e) => [e, []]));
  for (let i = 0; i < 20; i++) for (const e of engineNames) samples[e].push(await child("load", e));
  results.load = Object.values(samples).map(summarizeLoad);
  say(`\nLoad, Node ${process.version}, median of 20 fresh processes\n` + table(results.load, loadColumns));
}

if (what !== "load") {
  for (const scene of sceneNames) {
    // rounds are interleaved across engines, so a busy moment on the machine lands on all of them
    const samples = Object.fromEntries(engineNames.map((e) => [e, []]));
    const failed = {};
    for (let i = 0; i < rounds; i++) {
      for (const e of engineNames) {
        if (failed[e]) continue;
        try {
          samples[e].push(await child("scene", e, scene));
        } catch (err) {
          failed[e] = err.killed ? `over ${timeout / 1000}s` : "crashed";
        }
      }
    }
    for (const e of engineNames) {
      results.scenes.push(failed[e] ? { engine: e, scene, error: failed[e] } : summarizeScene(samples[e]));
    }
    process.stderr.write(`${scene} done\n`);
  }
  say(`\nSimulation, Node ${process.version}, fastest of ${rounds} fresh processes each\n` + table(results.scenes, sceneColumns));
  if (engineNames.includes("box3d-simd")) say(`\nStep time relative to box3d-simd\n` + ratioTable(results.scenes, "box3d-simd"));
}

// only a complete run replaces the published results
const complete = what === "all" && !opt("engines") && !opt("scenes") && !kind;
const merge = args.includes("--merge");
if (merge && (what !== "all" || opt("scenes"))) throw new Error("--merge needs a run of every scene and the load test");
mkdirSync("results", { recursive: true });
if (merge) {
  const latest = JSON.parse(readFileSync("results/latest.json", "utf8"));
  const fresh = (rows) => [...rows.filter((r) => !engineNames.includes(r.engine)), ...results[rows === latest.load ? "load" : "scenes"]];
  const order = Object.keys(engines), byOrder = (a, b) => order.indexOf(a.engine) - order.indexOf(b.engine);
  const sceneOrder = Object.keys(scenes);
  latest.engines = [...latest.engines.filter((e) => !engineNames.includes(e.engine)), ...info].sort(byOrder);
  latest.load = fresh(latest.load).sort(byOrder);
  latest.scenes = fresh(latest.scenes).sort((a, b) => sceneOrder.indexOf(a.scene) - sceneOrder.indexOf(b.scene) || byOrder(a, b));
  latest.merged = { ...latest.merged, ...Object.fromEntries(engineNames.map((e) => [e, results.date])) };
  writeFileSync("results/latest.json", JSON.stringify(latest, null, 2));
  writeFileSync(`results/merged-${engineNames.join("+")}.log`, lines.join("\n").trimStart() + "\n");
} else {
  const name = complete ? "latest" : "partial";
  writeFileSync(`results/${name}.json`, JSON.stringify(results, null, 2));
  writeFileSync(`results/${name}.log`, lines.join("\n").trimStart() + "\n");
}

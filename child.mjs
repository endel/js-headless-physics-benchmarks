// One measurement per process so every sample starts from a cold JIT and heap.
import { measureLoad, runScene } from "./core.mjs";

const [mode, engine, scene] = process.argv.slice(2);
const result = mode === "load" ? await measureLoad(engine) : await runScene(engine, scene);
console.log(JSON.stringify(result));

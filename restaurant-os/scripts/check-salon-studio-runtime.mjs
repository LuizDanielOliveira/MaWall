import { spawnSync } from "node:child_process";
import { join, posix } from "node:path";
import { pathToFileURL } from "node:url";
import { readBuiltStudioGraph } from "./check-salon-studio-bundle.mjs";

// This is an emitted-module evaluation gate, not a browser/GPU/FPS benchmark.
// A semantic Three.js chunk split without strict execution order previously
// passed every size budget but threw "Class extends value undefined" at import.
// Each engine root runs in a fresh Node process so an earlier successful import
// cannot hide an initialization-order failure through the module cache.
try {
  const graph = readBuiltStudioGraph();
  const featureGraph = graph.closure([graph.studio, graph.imported, graph.software]);
  const roots = [...featureGraph].filter(name => /\/studio-three-/.test(name)).sort();
  if (!roots.length) throw new Error("No emitted Three.js engine chunks found. Run the integrated web build first.");

  for (const name of roots) {
    const dependencies = graph.closure([name]);
    // An engine chunk may import only other Three chunks and Rolldown's
    // runtime. The THREE namespace barrel has its own chunk
    // (studio-three-namespace) and react-use-measure moved into studio-fiber,
    // so no generic dist-* chunk, and with it no React, is exempt any more.
    const pureVendor = dependency => /\/studio-three-|\/rolldown-runtime-/.test(dependency);
    const forbidden = [...dependencies].filter(dependency => !pureVendor(dependency));
    if (forbidden.length) throw new Error(`Engine-only initialization would load unrelated code: ${name} -> ${forbidden.join(", ")}`);
    const entry = pathToFileURL(join(graph.dist, name)).href;
    const program = `globalThis.fetch = () => { throw new Error("Network is forbidden during engine initialization"); }; await import(${JSON.stringify(entry)});`;
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", program], {
      encoding: "utf8", timeout: 15_000, maxBuffer: 1_048_576,
    });
    if (result.error || result.status !== 0) throw new Error(
      `${posix.basename(name)} failed actual module initialization:\n${result.stderr?.trim() || result.error?.message || `exit ${result.status}`}`,
    );
  }
  console.log(`PASS salon studio runtime: ${roots.length} emitted Three.js engine/addon roots initialized in isolated processes`);
  console.log("No application boot, API request, canvas or GPU rendering was performed.");
} catch (error) {
  console.error(`FAIL salon studio runtime: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

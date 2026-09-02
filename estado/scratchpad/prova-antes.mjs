import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { fileURLToPath } from "node:url";
const requireFromApp = createRequire(process.cwd() + "/package.json");
const esbuild = createRequire(requireFromApp.resolve("vite/package.json"))("esbuild");
registerHooks({
  resolve(s, c, n) { try { return n(s, c); } catch (e) { if (s.startsWith(".")) { try { return n(s + ".ts", c); } catch {} } throw e; } },
  load(url, c, n) { if (url.endsWith(".ts")) { const f = fileURLToPath(url); return { format: "module", shortCircuit: true, source: esbuild.transformSync(readFileSync(f, "utf8"), { loader: "ts", format: "esm", sourcefile: f }).code }; } return n(url, c); },
});
const model = await import(process.cwd() + "/src/components/brain/shift-command-model.ts");
const t = (k) => k;
const data = { metrics: { mesasAbertas: 0, pedidosAtivos: 0 }, kitchenLoad: { activeCount: 0 }, shiftState: "open" };
// API caida: brain null, briefing null, agents [] -> degraded=false no codigo antigo
const status = model.buildShiftStatus({ t, data, brain: null, degraded: false, priorities: [], phase: "live", staleReadingMin: null });
console.log("ANTES:", status.health, status.label, status.sentence);

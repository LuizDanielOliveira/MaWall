#!/usr/bin/env node
/*
 * RODADA 3, AGENTE C — a tabela de c-map.mjs: medianas por braco x modo.
 * Uso: node c-tabela.mjs c-runs/mapa-hw.json [c-runs/mapa-swiftshader.json ...]
 */
import { readFileSync } from "node:fs";

const median = (values) => {
  const list = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : Math.round(((list[mid - 1] + list[mid]) / 2) * 10) / 10;
};
const fmt = (v) => (v === null || v === undefined ? "—" : String(v).replace(".", ","));

for (const file of process.argv.slice(2)) {
  const report = JSON.parse(readFileSync(file, "utf8"));
  console.log(`\n### ${file} — ${report.chromeArgs || "GPU de hardware"} (${report.browser}, CPU ${report.cpu}x)\n`);
  console.log("| Braco | Modo | n | Parado: quadros/s | Parado: quadros do mapa/s | Parado: rAF/s | Parado: thread principal % | Parado: GPU (processo) % | Animacoes infinitas | Vidros com blur sobre o mapa | Arrasto: quadros | Arrasto: CPU da GPU ms | GPU ms / quadro do mapa | Canvas px/px CSS | MSAA | powerPreference | Projecao |");
  console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
  const groups = new Map();
  for (const run of report.runs) {
    if (run.error) continue;
    // So conta o modo que de fato vigorou (o atributo do painel).
    const key = `${run.arm}|${run.mode}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(run);
  }
  for (const [key, runs] of groups) {
    const [arm, mode] = key.split("|");
    const pick = (fn) => median(runs.map(fn));
    const first = runs[0];
    const ctx = first.verify?.contexts?.find((c) => /mapboxgl/.test(c.cls)) ?? first.verify?.contexts?.[0];
    console.log(
      `| ${arm} | ${mode === "lite" ? "leve" : "completo"} | ${runs.length} | ${fmt(pick((r) => r.idle?.framesPerSec))} | ${fmt(pick((r) => r.idle?.mapFramesPerSec))} | ${fmt(pick((r) => r.idle?.rafPerSec))} | ${fmt(pick((r) => r.idle?.mainPct))} | ${fmt(pick((r) => r.idle?.gpuProcessPct))} | ${fmt(pick((r) => r.idle?.infinitePersistent?.length))} | ${fmt(pick((r) => (Array.isArray(r.glass) ? r.glass.length : null)))} | ${fmt(pick((r) => r.pan?.frames))} | ${fmt(pick((r) => r.pan?.gpuMs))} | ${fmt(pick((r) => r.pan?.gpuMsPerMapFrame))} | ${fmt(first.verify?.canvas?.ratio)} | ${ctx?.actual?.antialias ?? "—"} | ${ctx?.actual?.powerPreference ?? "—"} | ${first.verify?.projection ?? "—"} |`,
    );
  }
  const modesSeen = report.runs.map((r) => `${r.arm}/${r.mode}#${r.rep}=${r.verify?.rosPower ?? "sem atributo"}`);
  console.log(`\nAtributo data-ros-power por volta: ${modesSeen.join(", ")}`);
}

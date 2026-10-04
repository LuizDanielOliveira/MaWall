#!/usr/bin/env node
/**
 * Monta a tabela de orcamento (antes da passada 1 / depois da passada 1 /
 * depois da passada 2) a partir de uma rodada com bracos da bancada
 * `scripts/check-web-mac-intel-smoothness.mjs --arms=...`.
 *
 * Uso: node lisura-tabela.mjs lisura-runs/comparacao.json > tabela.md
 */
import { readFileSync } from "node:fs";

const file = process.argv[2] ?? "lisura-runs/comparacao.json";
const data = JSON.parse(readFileSync(file, "utf8"));
const arms = Object.keys(data);
const budgets = data[arms[0]].budgets;

const fmt = (value) => (value === null || value === undefined ? "—" : String(value).replace(".", ","));
const mark = (ok) => (ok ? "ok" : "**FALHA**");
const lines = [];
const header = `| Tela | Medida | Orcamento | ${arms.join(" | ")} |`;
lines.push(header, `|${"---|".repeat(3 + arms.length)}`);

const missesByArm = arms.map(() => 0);
const okOf = (value, budget) => {
  const [op, raw] = budget.split(" ");
  const limit = Number(raw);
  if (value === null || value === undefined) return true;
  return op === "<=" ? value <= limit : op === ">=" ? value >= limit : value === limit;
};
const row = (screen, metric, budget, values, ok) => {
  values.forEach((value, index) => {
    if (!okOf(value, budget)) missesByArm[index] += 1;
  });
  lines.push(`| ${screen} | ${metric} | ${budget} | ${values.map((v, i) => (i === values.length - 1 ? `${fmt(v)} (${mark(ok)})` : fmt(v))).join(" | ")} |`);
};

const screenOf = (arm, id) => data[arm].screens.find((s) => s.id === id);
for (const screen of data[arms[0]].screens) {
  const id = screen.id;
  const last = screenOf(arms.at(-1), id);
  const pick = (fn) => arms.map((arm) => {
    const s = screenOf(arm, id);
    try { return s ? fn(s) : null; } catch { return null; }
  });
  if (last?.idle) {
    row(id, "parado: thread principal %", `<= ${budgets.idleMainPct}`, pick((s) => s.idle.mainPct), last.idle.mainPct <= budgets.idleMainPct);
    row(id, "parado: quadros/s", `<= ${budgets.idleFramesPerSec}`, pick((s) => s.idle.framesPerSec), last.idle.framesPerSec <= budgets.idleFramesPerSec);
    row(id, "parado: animacoes infinitas", `= 0`, pick((s) => s.idle.infiniteAnimations), last.idle.infiniteAnimations === 0);
    row(id, "parado: rAF/s (JS)", `<= ${budgets.idleRafPerSec}`, pick((s) => s.idle.rafPerSec), last.idle.rafPerSec <= budgets.idleRafPerSec);
  }
  if (last?.scroll && !last.scroll.skipped) {
    row(id, "rolagem: quadros/s p50", `>= ${budgets.scrollFpsP50}`, pick((s) => s.scroll.fpsP50), last.scroll.fpsP50 >= budgets.scrollFpsP50);
    row(id, "rolagem: maior tarefa ms", `<= ${budgets.scrollLongTaskMs}`, pick((s) => s.scroll.longTaskMaxMs), last.scroll.longTaskMaxMs <= budgets.scrollLongTaskMs);
  }
  for (const name of Object.keys(last?.clicks ?? {})) {
    row(id, `clique ${name}: INP p95 ms`, `<= ${budgets.clickInpP95}`, pick((s) => s.clicks[name].p95), last.clicks[name].p95 <= budgets.clickInpP95);
  }
}
for (const id of Object.keys(data[arms.at(-1)].switch ?? {})) {
  const last = data[arms.at(-1)].switch[id];
  const pick = (fn) => arms.map((arm) => {
    const s = data[arm].switch?.[id];
    return s ? fn(s) : null;
  });
  const via = last.via ? ` (via ${last.via})` : "";
  row(`${id}${via}`, "troca de tela: INP p95 ms", `<= ${budgets.switchInpP95}`, pick((s) => s.inpP95), last.inpP95 <= budgets.switchInpP95);
  row(`${id}${via}`, "troca de tela: 1o quadro p95 ms", `<= ${budgets.switchFirstPaintP95}`, pick((s) => s.firstPaintP95), last.firstPaintP95 <= budgets.switchFirstPaintP95);
}
for (const id of Object.keys(data[arms.at(-1)].cold ?? {})) {
  const last = data[arms.at(-1)].cold[id];
  row(id, "abertura fria com cache: TBT ms (mediana)", `<= ${budgets.coldOpenTbt}`, arms.map((arm) => data[arm].cold?.[id]?.tbtMedian), last.tbtMedian <= budgets.coldOpenTbt);
}
if (data[arms.at(-1)].memory) {
  const last = data[arms.at(-1)].memory;
  row("painel", `memoria em ${last.minutes} min: crescimento %`, `<= ${budgets.memoryGrowthPct}`, arms.map((arm) => data[arm].memory?.growthPct), last.growthPct <= budgets.memoryGrowthPct);
}
const misses = arms.map((arm, index) => `${arm}: ${missesByArm[index]} fora do orcamento`);
lines.push("", misses.join(" · "));
process.stdout.write(`${lines.join("\n")}\n`);

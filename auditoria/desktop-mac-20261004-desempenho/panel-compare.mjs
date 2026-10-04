#!/usr/bin/env node
/**
 * Junta rodadas da bancada (panel-bench.mjs) em um resumo por tela e por
 * variante, com MEDIANA quando a mesma variante rodou mais de uma vez.
 *
 * Uso: node panel-compare.mjs --out=panel-summary.json antes=a1.json,a2.json depois=d1.json lite=l1.json
 */
import { readFileSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const outArg = args.find((a) => a.startsWith("--out="));
const out = outArg ? outArg.slice(6) : "panel-summary.json";
const variants = args
  .filter((a) => !a.startsWith("--"))
  .map((a) => {
    const [name, files] = a.split("=");
    return { name, runs: files.split(",").map((f) => JSON.parse(readFileSync(f, "utf8"))) };
  });

const median = (values) => {
  const list = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (!list.length) return null;
  const mid = Math.floor(list.length / 2);
  const value = list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
  return Math.round(value * 10) / 10;
};

const pick = {
  readyMs: (s) => s.load?.readyMs,
  lcpMs: (s) => s.load?.lcpMs,
  loadTbtMs: (s) => s.load?.tbtMs,
  loadLongtaskMaxMs: (s) => s.load?.longtaskMaxMs,
  jsFiles: (s) => s.load?.jsFiles,
  jsDecodedKB: (s) => s.load?.jsDecodedKB,
  idleMainBusyPct: (s) => s.idle?.taskBusyPct,
  idleMainFramesPerSec: (s) => s.idle?.mainFramesPerSec,
  idleDrawnFramesPerSec: (s) => s.idle?.framesDrawnPerSec,
  idleStyleRecalcsPerSec: (s) => (s.idle ? (s.idle.styleCount * 1000) / s.idle.windowMs : null),
  idleTimerFires: (s) => (s.idle ? s.idle.timeoutFires + s.idle.intervalFires : null),
  idleFetches: (s) => s.idle?.fetches,
  idleInfiniteAnimations: (s) => s.idle?.animations?.infinite,
  idleInfiniteMainThread: (s) => s.idle?.animations?.infiniteMainThread,
  idleRendererPctUnthrottled: (s) => s.idle?.processesUnthrottled?.renderer?.pctOfOneCore,
  idleGpuPctUnthrottled: (s) => s.idle?.processesUnthrottled?.GPU?.pctOfOneCore,
  hiddenMainBusyPct: (s) => s.hidden?.taskBusyPct,
  hiddenRafPerSec: (s) => s.hidden?.rafPerSec,
  hiddenFetches: (s) => s.hidden?.fetches,
  hiddenAnimationsRunning: (s) => s.hidden?.animations?.running,
  layers: (s) => s.layers?.layers,
  layerAreaViewports: (s) => s.layers?.drawnAreaViewports,
  scrollDroppedPct: (s) => s.interact?.scroll?.framesDuringScroll?.droppedPct,
  clickInpMs: (s) => s.interact?.drawer?.inpLikeMs,
  clickLongtaskMaxMs: (s) => s.interact?.drawer?.longtaskMaxMs,
  clickWarmListenerMs: (s) =>
    s.interact?.drawer?.loafTop?.flatMap((l) => l.scripts ?? [])
      .filter((x) => /web-.*\.js/.test(x.src) && x.invoker === "DOMWindow.onpointerdown")
      .reduce((sum, x) => sum + x.d, 0) ?? null,
  resizeDroppedPct: (s) => s.interact?.resize?.framesDuringResize?.droppedPct,
  resizeTbtMs: (s) => s.interact?.resize?.tbtMs,
  resizeLongtasks: (s) => s.interact?.resize?.longtaskCount,
  resizeScriptMs: (s) => s.interact?.resize?.scriptMs,
};

const screens = [...new Set(variants.flatMap((v) => v.runs.flatMap((r) => r.screens.map((s) => s.id))))];
const summary = { generatedAt: new Date().toISOString(), variants: variants.map((v) => ({ name: v.name, runs: v.runs.length, config: v.runs[0].config, browser: v.runs[0].browser })), screens: {}, tour: {} };
for (const id of screens) {
  summary.screens[id] = {};
  for (const variant of variants) {
    const samples = variant.runs.map((r) => r.screens.find((s) => s.id === id)).filter(Boolean);
    const row = {};
    for (const [key, fn] of Object.entries(pick)) row[key] = median(samples.map((s) => fn(s)));
    row.infiniteAnimationGroups = [...new Set(samples.flatMap((s) => Object.keys(s.idle?.animations?.groups ?? {})))];
    summary.screens[id][variant.name] = row;
  }
}
for (const variant of variants) {
  const tours = variant.runs.map((r) => r.tour).filter((t) => t && t.rounds);
  if (!tours.length) continue;
  const steps = {};
  for (const tour of tours) {
    tour.rounds.forEach((round, index) => {
      for (const step of round) {
        const key = `${step.to}#${index + 1}`;
        (steps[key] ??= { switchMs: [], inpLikeMs: [], tbtMs: [] });
        steps[key].switchMs.push(step.switchMs);
        steps[key].inpLikeMs.push(step.inpLikeMs);
        steps[key].tbtMs.push(step.tbtMs);
      }
    });
  }
  summary.tour[variant.name] = Object.fromEntries(
    Object.entries(steps).map(([key, v]) => [key, { switchMs: median(v.switchMs), inpLikeMs: median(v.inpLikeMs), tbtMs: median(v.tbtMs) }]),
  );
}
writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);

// Tabela markdown no stdout, uma linha por tela x metrica escolhida.
const metrics = process.env.METRICS
  ? process.env.METRICS.split(",")
  : ["readyMs", "loadTbtMs", "idleMainBusyPct", "idleMainFramesPerSec", "idleDrawnFramesPerSec", "idleRendererPctUnthrottled", "idleGpuPctUnthrottled", "clickInpMs", "clickWarmListenerMs", "resizeDroppedPct", "resizeTbtMs", "layers"];
for (const metric of metrics) {
  console.log(`\n| ${metric} | ${variants.map((v) => v.name).join(" | ")} |`);
  console.log(`|---|${variants.map(() => "---:").join("|")}|`);
  for (const id of screens) {
    console.log(`| ${id} | ${variants.map((v) => summary.screens[id][v.name]?.[metric] ?? "-").join(" | ")} |`);
  }
}

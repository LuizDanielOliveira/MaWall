#!/usr/bin/env node
/*
 * RODADA 3, AGENTE B — COMO O BLINK ESCOLHE QUAIS REGRAS TENTAR EM CADA
 * ELEMENTO (micro-bancada, pagina sintetica, mesmo Chrome da bancada).
 *
 * Duas perguntas, medidas e nao supostas:
 *   1. "balde": a regra e tentada em TODO elemento (balde universal) ou so nos
 *      que tem a classe/tag do composto da direita? Conta `match_attempts` do
 *      "selector stats" (disabled-by-default-blink.debug) de cada variante.
 *   2. "multiplicador": quanto custa o recalculo inteiro (UpdateLayoutTree) de
 *      3.000 elementos com e sem cada regra suspeita (reset universal de
 *      ::before/::after, ::selection universal), CPU 4x, mediana de 7.
 *
 * Uso: node b-bucket.mjs [--out=<arquivo.json>]
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const argv = Object.fromEntries(process.argv.slice(2).map((e) => { const [k, ...r] = e.replace(/^--/, "").split("="); return [k, r.join("=") || "1"]; }));
const { lib } = await import("./b-lib.mjs");
const { openBrowser, closeBrowser, openTab, closeTab, evaluate, sleep, startTrace, stopTrace } = lib;

// 3.000 elementos num escopo: listas de cartoes como as telas do painel.
function page(css) {
  let body = "";
  for (let i = 0; i < 300; i++) {
    body += `<article class="card ${i % 50 === 0 ? "k1 k3 k4" : ""}"><header class="head"><span class="kicker">#${i}</span><strong>Mesa ${i}</strong></header>`;
    body += `<p class="${i % 60 === 0 ? "k2" : ""}">Linha <em>${i}</em> de texto <b>forte</b></p><footer><button class="btn">Abrir</button><small>ha 3 min</small></footer></article>`;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><style>${css}</style></head><body><main class="scope" data-ui-version="2"><div id="list">${body}</div></main></body></html>`;
}

const BUCKET_CSS = `
.scope :where(.k1, .k2) { --v1: 1 }
:where(.scope) .k1, :where(.scope) .k2 { --v2: 1 }
.scope :where(.k3) { --v3: 1 }
.scope :is(.k4) { --v4: 1 }
.scope :where(small) { --v5: 1 }
.scope :is(.head span, footer small) { --v6: 1 }
:where(.scope) :is(.head) span { --v7: 1 }
.scope ::selection { color: red }
:root::selection { color: blue }
::view-transition-group(.vt) { animation-duration: 1s }
html::view-transition-group(.vt2) { animation-duration: 1s }
.scope *::before { box-sizing: border-box }
.scope .kicker::after { content: ""; box-sizing: border-box }
.scope :where(.card.k1) { --v8: 1 }
:where(.scope) .card:where(.k1) { --v9: 1 }
`;

async function recalc(cdp, categories) {
  // Tira e devolve a lista: recalculo de estilo inteiro dos 3.000 elementos.
  await startTrace(cdp, categories);
  await evaluate(cdp, `(() => { const l = document.getElementById("list"); const p = l.parentNode; l.remove(); void document.body.offsetHeight; p.append(l); void document.body.offsetHeight; return true })()`);
  await sleep(150);
  return stopTrace(cdp);
}

function mainKey(events) {
  const names = new Map();
  for (const e of events) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args?.name);
  const counts = new Map();
  for (const e of events) { const k = `${e.pid}:${e.tid}`; if (names.get(k) === "CrRendererMain") counts.set(k, (counts.get(k) ?? 0) + 1); }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}
const styleMs = (events) => { const k = mainKey(events); let ms = 0; for (const e of events) if (e.ph === "X" && `${e.pid}:${e.tid}` === k && e.name === "UpdateLayoutTree") ms += e.dur / 1000; return Math.round(ms * 100) / 100; };

const dir = await mkdtemp(join(tmpdir(), "r3b-bucket-"));
const profile = await mkdtemp(join(tmpdir(), "r3b-bucket-prof-"));
const browser = await openBrowser(profile);
const out = { attempts: {}, multiplier: {} };
try {
  // 1. Balde: tentativas por seletor.
  {
    const file = join(dir, "bucket.html");
    await writeFile(file, page(BUCKET_CSS));
    const cdp = await openTab(browser, { ready: "body" });
    try {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      await cdp.send("Page.navigate", { url: pathToFileURL(file).href });
      await sleep(1200);
      const events = await recalc(cdp, ["disabled-by-default-blink.debug"]);
      const elements = await evaluate(cdp, "document.querySelectorAll('*').length");
      out.elements = elements;
      for (const e of events) {
        const list = e.args?.selector_stats?.selector_timings;
        if (!Array.isArray(list)) continue;
        for (const s of list) {
          const sum = (out.attempts[s.selector] ??= { attempts: 0, matches: 0 });
          sum.attempts += Number(s.match_attempts ?? 0);
          sum.matches += Number(s.match_count ?? 0);
        }
      }
    } finally {
      await closeTab(cdp);
    }
  }
  // 2. Multiplicador: o recalculo inteiro com e sem a regra suspeita.
  const BASE = `.card{display:block;padding:8px;border:1px solid #ccc}.head{display:flex;gap:4px}.btn{padding:4px 8px}
  .scope .kicker::before{content:"";display:inline-block;width:6px;height:6px;box-sizing:border-box}`;
  const variants = {
    base: BASE,
    "pseudo-universal (X *::before, X *::after)": `${BASE} .scope *, .scope *::before, .scope *::after { box-sizing: border-box }`,
    "so X * (sem pseudo)": `${BASE} .scope * { box-sizing: border-box }`,
    "selection universal (X ::selection)": `${BASE} .scope ::selection { background: #fc9; color: #222 }`,
    "selection na raiz (:root::selection)": `${BASE} :root::selection { background: #fc9; color: #222 }`,
    "scrollbar universal (X ::-webkit-scrollbar)": `${BASE} .scope ::-webkit-scrollbar { width: 8px }`,
  };
  for (const [label, css] of Object.entries(variants)) {
    const file = join(dir, `m-${Object.keys(out.multiplier).length}.html`);
    await writeFile(file, page(css));
    const cdp = await openTab(browser, { ready: "body" });
    try {
      await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
      await cdp.send("Page.navigate", { url: pathToFileURL(file).href });
      await sleep(1200);
      const runs = [];
      for (let i = 0; i < 7; i++) runs.push(styleMs(await recalc(cdp, [])));
      runs.sort((a, b) => a - b);
      out.multiplier[label] = { medianMs: runs[3], runs };
      process.stderr.write(`[multiplicador] ${label}: ${runs[3]} ms\n`);
    } finally {
      await closeTab(cdp);
    }
  }
} finally {
  await closeBrowser(browser);
  await rm(dir, { recursive: true, force: true }).catch(() => {});
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
const text = JSON.stringify(out, null, 1);
if (argv.out) await writeFile(argv.out, `${text}\n`);
process.stdout.write(`${text}\n`);

#!/usr/bin/env node
/*
 * RODADA 3, AGENTE B — QUANTO CUSTA O ESTILO NA TROCA DE TELA, E SE O VISUAL
 * FICOU IDENTICO.
 *
 * Tres modos, todos com o MESMO proxi do Mac Intel da bancada
 * (b-lib.mjs importa as funcoes dela):
 *
 *   --mode=time   volta pelo trilho (Pedidos, Salao, Cozinha, Entregas, Mesas,
 *                 Inicio), com trace leve em cada troca: soma de
 *                 UpdateLayoutTree (recalculo de estilo) e elementos
 *                 recalculados, do toque ate a tela nova assentar. Bracos
 *                 intercalados por volta (a deriva da maquina cai igual).
 *   --mode=stats  uma volta com "selector stats" (disabled-by-default-blink.debug):
 *                 os seletores que mais custaram no recalculo, somados nas 6
 *                 trocas (tempo, tentativas, casamentos, rejeicoes rapidas).
 *   --mode=diff   estilo COMPUTADO de todo elemento (e ::before/::after) das
 *                 telas, com animacoes congeladas no inicio: prova de que a
 *                 reescrita nao mudou nada que se veja.
 *
 * Uso: node b-style.mjs --mode=time --arms="base:<dist>;novo:<dist>" --rounds=4
 *      --out=<arquivo.json> [--theme=dark] [--screens=pedidos,salao]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const argv = Object.fromEntries(
  process.argv.slice(2).map((entry) => {
    const [key, ...rest] = entry.replace(/^--/, "").split("=");
    return [key, rest.length ? rest.join("=") : "1"];
  }),
);
const { lib } = await import("./b-lib.mjs");
const {
  SCREENS, SWITCH_ORDER, openBrowser, closeBrowser, openTab, closeTab, openScreen,
  waitReady, waitFetchQuiet, evaluate, sleep, startTrace, stopTrace, mainThreadSelfTime,
  locate, clickAt, pressEscape, startCompressedPreview, stopPreview, availablePort, waitForHttp,
} = lib;

const mode = argv.mode ?? "time";
const rounds = Number(argv.rounds ?? 3);
const outFile = resolve(argv.out ?? join(tmpdir(), `r3b-${mode}-${Date.now()}.json`));
const arms = (argv.arms ?? "").split(";").filter(Boolean).map((spec) => {
  const [label, ...rest] = spec.split(":");
  // --patch-<rotulo>=<arquivo.js>: experimento A/B sem rebuild, avaliado
  // depois da volta fria (todas as folhas das telas ja carregadas).
  const patchFile = argv[`patch-${label}`];
  return { label, dist: resolve(rest.join(":")), patch: patchFile ? readFileSync(patchFile, "utf8") : null };
});
if (!arms.length) throw new Error("--arms obrigatorio");

function mainThreadKey(events) {
  const names = new Map();
  for (const e of events) if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args?.name);
  const counts = new Map();
  for (const e of events) {
    const key = `${e.pid}:${e.tid}`;
    if (names.get(key) === "CrRendererMain") counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** Soma do recalculo de estilo na thread principal (eventos de topo). */
function styleOf(events) {
  const main = mainThreadKey(events);
  let ms = 0;
  let elements = 0;
  let count = 0;
  let layoutMs = 0;
  for (const e of events) {
    if (e.ph !== "X" || `${e.pid}:${e.tid}` !== main) continue;
    if (e.name === "UpdateLayoutTree") {
      ms += e.dur / 1000;
      count++;
      elements += Number(e.args?.elementCount ?? e.args?.endData?.elementCount ?? 0);
    } else if (e.name === "Layout") layoutMs += e.dur / 1000;
  }
  return { styleMs: Math.round(ms * 10) / 10, elements, recalcs: count, layoutMs: Math.round(layoutMs * 10) / 10 };
}

function selectorsOf(events, sink) {
  for (const event of events) {
    const stats = event.args?.selector_stats?.selector_timings;
    if (!Array.isArray(stats)) continue;
    for (const entry of stats) {
      const key = `${entry.selector}  @${entry.style_sheet_id ?? "?"}`;
      const sum = (sink[key] ??= { us: 0, attempts: 0, matches: 0, fastRejects: 0 });
      sum.us += Number(entry["elapsed (us)"] ?? entry.elapsed ?? 0);
      sum.attempts += Number(entry.match_attempts ?? 0);
      sum.matches += Number(entry.match_count ?? 0);
      sum.fastRejects += Number(entry.fast_reject_count ?? 0);
    }
  }
}

async function switchTo(cdp, id) {
  const screen = SCREENS.find((s) => s.id === id);
  let link = await locate(cdp, [`a.ros-rail-link[href="${screen.path}"]`]);
  let via = "trilho";
  if (!link) {
    const modules = await locate(cdp, [".ros-rail-modules"]);
    if (modules) {
      await clickAt(cdp, modules.x, modules.y);
      await sleep(900);
      link = await locate(cdp, [`#ros-modules-center a[href="${screen.path}"]`, `[role=dialog] a[href="${screen.path}"]`, `a[href="${screen.path}"]`]);
      via = "todos-os-modulos";
    }
  }
  if (!link) {
    await pressEscape(cdp);
    return null;
  }
  return { screen, link, via };
}

async function runSwitchRound(cdp, { traceCategories, collect }) {
  for (const id of SWITCH_ORDER) {
    const target = await switchTo(cdp, id);
    if (!target) {
      collect(id, { error: "sem link" });
      continue;
    }
    await evaluate(cdp, `__perf.armSwitch(${JSON.stringify(target.screen.ready)})`);
    if (traceCategories) await startTrace(cdp, traceCategories);
    await clickAt(cdp, target.link.x, target.link.y);
    let result = null;
    const started = Date.now();
    while (!result && Date.now() - started < 15_000) {
      await sleep(50);
      result = await evaluate(cdp, "__perf.switchResult");
    }
    // A tela nova assenta (dados, encaixe do KDS, mapa): o estilo que ela
    // ainda pede depois do 1o quadro tambem e custo da troca.
    await waitFetchQuiet(cdp, 800, 6000);
    await sleep(400);
    const events = traceCategories ? await stopTrace(cdp) : null;
    collect(id, {
      via: target.via,
      firstPaint: result && result.t0 !== null ? Math.round(result.paintAt - result.t0) : null,
      events,
    });
    await sleep(300);
  }
}

async function withArms(fn) {
  for (const arm of arms) {
    const port = await availablePort();
    arm.preview = await startCompressedPreview(port, arm.dist);
    arm.url = `http://127.0.0.1:${port}`;
    await waitForHttp(`${arm.url}/login`, 20_000, "PREVIEW_NOT_READY");
  }
  const profile = await mkdtemp(join(tmpdir(), "r3b-"));
  const browser = await openBrowser(profile);
  try {
    // Aquecimento: cada tela uma vez por braco (cache de arquivos e de codigo).
    if (argv.warm !== "0") {
      for (const arm of arms) {
        for (const screen of SCREENS.filter((s) => s.id !== "login")) {
          const cdp = await openTab(browser, screen);
          try {
            await cdp.send("Page.navigate", { url: `${arm.url}${screen.path}` });
            await waitReady(cdp, 30_000);
            await sleep(800);
          } catch {} finally {
            await closeTab(cdp);
          }
        }
      }
    }
    return await fn(browser);
  } finally {
    await closeBrowser(browser);
    for (const arm of arms) await stopPreview(arm.preview);
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

async function timeMode(browser) {
  const out = Object.fromEntries(arms.map((arm) => [arm.label, {}]));
  // Cada braco abre o Inicio e da uma volta fria (CSS das telas carregado); as
  // voltas medidas sao revisitas — o dono troca de tela o turno inteiro.
  for (let round = 0; round < rounds; round++) {
    for (const arm of arms) {
      process.stderr.write(`[time ${arm.label}] volta ${round + 1}/${rounds}\n`);
      const start = SCREENS.find((s) => s.id === "inicio");
      const { cdp } = await openScreen(browser, start, arm.url);
      try {
        await sleep(1500);
        await runSwitchRound(cdp, { traceCategories: null, collect: () => {} });
        if (arm.patch) process.stderr.write(`[patch ${arm.label}] ${JSON.stringify(await evaluate(cdp, arm.patch))}\n`);
        await runSwitchRound(cdp, {
          traceCategories: [],
          collect: (id, r) => {
            const entry = (out[arm.label][id] ??= { styleMs: [], elements: [], layoutMs: [], firstPaint: [], selfTime: [] });
            if (r.error) return void (entry.error = r.error);
            const s = styleOf(r.events);
            entry.styleMs.push(s.styleMs);
            entry.elements.push(s.elements);
            entry.layoutMs.push(s.layoutMs);
            entry.firstPaint.push(r.firstPaint);
            if (entry.selfTime.length < 2) entry.selfTime.push(mainThreadSelfTime(r.events));
            entry.via = r.via;
          },
        });
      } finally {
        await closeTab(cdp);
      }
    }
  }
  const median = (list) => {
    const s = list.filter((v) => typeof v === "number").sort((a, b) => a - b);
    return s.length ? s[Math.floor(s.length / 2)] : null;
  };
  const summary = {};
  for (const arm of arms) {
    summary[arm.label] = {};
    let total = 0;
    for (const [id, entry] of Object.entries(out[arm.label])) {
      const styleMed = median(entry.styleMs);
      total += styleMed ?? 0;
      summary[arm.label][id] = { styleMsMedian: styleMed, elementsMedian: median(entry.elements), layoutMsMedian: median(entry.layoutMs), firstPaintMedian: median(entry.firstPaint) };
    }
    summary[arm.label].totalStyleMsMedian = Math.round(total);
  }
  return { raw: out, summary };
}

async function statsMode(browser) {
  const out = {};
  for (const arm of arms) {
    const start = SCREENS.find((s) => s.id === "inicio");
    const { cdp } = await openScreen(browser, start, arm.url);
    const selectors = {};
    const perScreen = {};
    const sheets = {};
    try {
      await sleep(1500);
      await runSwitchRound(cdp, { traceCategories: null, collect: () => {} });
      if (arm.patch) process.stderr.write(`[patch ${arm.label}] ${JSON.stringify(await evaluate(cdp, arm.patch))}\n`);
      await runSwitchRound(cdp, {
        traceCategories: ["disabled-by-default-blink.debug"],
        collect: (id, r) => {
          if (r.error) return;
          const local = {};
          selectorsOf(r.events, local);
          selectorsOf(r.events, selectors);
          perScreen[id] = { ...styleOf(r.events), top: Object.entries(local).sort((a, b) => b[1].us - a[1].us).slice(0, 25) };
        },
      });
      // Qual folha e cada style_sheet_id: o href (ou trecho) de cada uma.
      Object.assign(sheets, await evaluate(cdp, `[...document.styleSheets].map((s, i) => ({ i, href: s.href, rules: (() => { try { return s.cssRules.length } catch { return -1 } })() }))`));
    } finally {
      await closeTab(cdp);
    }
    const ranked = Object.entries(selectors).sort((a, b) => b[1].us - a[1].us);
    const totalUs = ranked.reduce((sum, [, v]) => sum + v.us, 0);
    out[arm.label] = { totalSelectorMs: Math.round(totalUs / 1000), top: ranked.slice(0, Number(argv.top ?? 150)), perScreen, sheets };
  }
  return out;
}

/* ------------------------------------------------------------ diff */
const SNAPSHOT = `(() => {
  // Congela tudo no inicio: animacoes e transicoes no quadro 0, sem hover.
  for (const a of document.getAnimations()) { try { a.pause(); a.currentTime = 0; } catch {} }
  const dict = new Map();
  const words = [];
  const id = (s) => { let n = dict.get(s); if (n === undefined) { n = words.length; words.push(s); dict.set(s, n); } return n; };
  const pathOf = (el) => {
    const parts = [];
    for (let node = el; node && node.nodeType === 1 && node !== document.documentElement; node = node.parentElement) {
      let i = 0; for (let s = node; (s = s.previousElementSibling); ) i++;
      parts.push(node.tagName.toLowerCase() + ":" + i);
    }
    return parts.reverse().join("/");
  };
  const read = (cs) => { const out = []; for (let i = 0; i < cs.length; i++) { const p = cs[i]; out.push(id(p + ":" + cs.getPropertyValue(p))); } return out; };
  const elements = {};
  const all = [document.documentElement, ...document.querySelectorAll("*")];
  for (const el of all) {
    if (el.closest("script,style,head,noscript")) continue;
    const key = pathOf(el) + "|" + (typeof el.className === "string" ? el.className : el.getAttribute("class") || "");
    const entry = { s: read(getComputedStyle(el)) };
    // ::selection entra: a reescrita do destaque (regra na raiz + heranca de
    // destaque do Chrome 134+) tem de dar a MESMA cor de selecao em todo
    // elemento.
    for (const pseudo of ["::before", "::after", "::marker", "::placeholder", "::selection"]) {
      const cs = getComputedStyle(el, pseudo);
      if (pseudo === "::marker" && cs.content === "normal" && getComputedStyle(el).display !== "list-item") continue;
      if ((pseudo === "::before" || pseudo === "::after") && (cs.content === "none" || cs.content === "normal")) continue;
      if (pseudo === "::placeholder" && !(el.tagName === "INPUT" || el.tagName === "TEXTAREA")) continue;
      entry[pseudo] = read(cs);
    }
    elements[key] = entry;
  }
  return { words, elements, count: all.length, power: document.documentElement.getAttribute("data-ros-power") };
})()`;

async function diffMode(browser) {
  const ids = (argv.screens ?? "inicio,pedidos,salao,mesas,cozinha,entregas").split(",");
  const out = {};
  for (const id of ids) {
    const screen = SCREENS.find((s) => s.id === id) ?? { id, path: argv[`path-${id}`], ready: argv[`ready-${id}`] ?? "body" };
    const snaps = {};
    for (const arm of arms) {
      const { cdp } = await openScreen(browser, screen, arm.url);
      try {
        await sleep(Number(argv.settle ?? 3000));
        if (argv.prepare) await evaluate(cdp, argv.prepare);
        await clickAt(cdp, 1, 1).catch(() => {});
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1439, y: 899 });
        await sleep(400);
        snaps[arm.label] = await evaluate(cdp, SNAPSHOT);
      } finally {
        await closeTab(cdp);
      }
    }
    const [a, b] = arms.map((arm) => snaps[arm.label]);
    const decode = (snap, list) => new Map(list.map((n) => {
      const word = snap.words[n];
      const at = word.indexOf(":");
      return [word.slice(0, at), word.slice(at + 1)];
    }));
    const diffs = [];
    let compared = 0;
    const onlyA = [];
    const onlyB = [];
    for (const [key, ea] of Object.entries(a.elements)) {
      const eb = b.elements[key];
      if (!eb) { onlyA.push(key); continue; }
      for (const part of new Set([...Object.keys(ea), ...Object.keys(eb)])) {
        compared++;
        if (!ea[part] || !eb[part]) { diffs.push({ key, part, missing: ea[part] ? "b" : "a" }); continue; }
        const ma = decode(a, ea[part]);
        const mb = decode(b, eb[part]);
        const props = [];
        for (const [prop, value] of ma) if (mb.get(prop) !== value) props.push(`${prop}: ${value} -> ${mb.get(prop)}`);
        for (const [prop, value] of mb) if (!ma.has(prop)) props.push(`${prop}: (ausente) -> ${value}`);
        if (props.length) diffs.push({ key, part, props: props.slice(0, 12) });
      }
    }
    for (const key of Object.keys(b.elements)) if (!a.elements[key]) onlyB.push(key);
    out[id] = { elements: [a.count, b.count], power: [a.power, b.power], compared, diffs: diffs.length, onlyA: onlyA.length, onlyB: onlyB.length, sample: diffs.slice(0, 60), onlyASample: onlyA.slice(0, 15), onlyBSample: onlyB.slice(0, 15) };
    process.stderr.write(`[diff] ${id}: ${a.count}/${b.count} elementos, ${diffs.length} diferencas, so-A ${onlyA.length}, so-B ${onlyB.length}\n`);
  }
  return out;
}

/* ------------------------------------------------------------ probe */
// --mode=probe --probe=<arquivo.js>: avalia o script em cada tela e braco
// (ex.: varredura de sombra/filtro/backdrop dentro do que rola).
async function probeMode(browser) {
  const ids = (argv.screens ?? "inicio,pedidos,salao,mesas,cozinha,entregas").split(",");
  const script = readFileSync(argv.probe, "utf8");
  const out = {};
  for (const id of ids) {
    const screen = SCREENS.find((s) => s.id === id);
    for (const arm of arms) {
      const { cdp } = await openScreen(browser, screen, arm.url);
      try {
        await sleep(Number(argv.settle ?? 2500));
        (out[id] ??= {})[arm.label] = await evaluate(cdp, script);
      } finally {
        await closeTab(cdp);
      }
    }
    process.stderr.write(`[probe] ${id}\n`);
  }
  return out;
}

const result = await withArms((browser) => (mode === "time" ? timeMode(browser) : mode === "stats" ? statsMode(browser) : mode === "probe" ? probeMode(browser) : diffMode(browser)));
writeFileSync(outFile, `${JSON.stringify(result, null, 1)}\n`);
process.stdout.write(`${outFile}\n`);
if (mode === "time") process.stdout.write(`${JSON.stringify(result.summary, null, 1)}\n`);
if (mode === "stats") for (const [label, v] of Object.entries(result)) {
  process.stdout.write(`\n== ${label}: ${v.totalSelectorMs} ms em seletores\n`);
  for (const [sel, s] of v.top.slice(0, 40)) process.stdout.write(`${Math.round(s.us / 1000)}ms a${s.attempts} m${s.matches} fr${s.fastRejects} ${sel.slice(0, 160)}\n`);
}

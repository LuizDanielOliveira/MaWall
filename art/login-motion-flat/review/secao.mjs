#!/usr/bin/env node
/**
 * Compostos da SEÇÃO: um quadro do filme dentro da seção do site, nos tamanhos medidos
 * (art/site-motions/secoes.json, 00-secoes.md; enquadramento em src/secao-layout.mjs).
 *
 *   node review/secao.mjs --film jornada [--frames q0,q240] [--vistas 1440x900,390x844] [--out DIR]
 *
 * O quadro entra em VETOR (o próprio SVG do filme, preserveAspectRatio do enquadramento
 * recomendado), nítido na densidade da captura (2× no tablet e no celular). Nas vistas
 * em que a caixa recomendada é mais baixa que o visual de hoje, o resto da seção sobe,
 * como subiria no site. O composto mostra a seção do topo até 240 px abaixo da caixa.
 * Saída (padrão <render do filme>/secao/): <secao>-<W>x<H>-q<NNNN>.png por vista e
 * folha-q<NNNN>.png com todas lado a lado. Precisa de SECTION no módulo do filme.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ROOT, toFrame } from "../capture.mjs";
import { openFilm, filmArg, withoutFilm, SITE_FILMS } from "../src/film-node.mjs";
import { sectionComposite, compositeHtml, aspectOf, vistasDe } from "../src/secao-layout.mjs";

const argv = process.argv.slice(2);
const args = withoutFilm(argv);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const F = await openFilm(filmArg(argv));
const M = F.meta;
if (!M.section) throw new Error(`${F.paths.rel}: o filme não declara SECTION (#jornada, #visao, #sinapse, #canais)`);
const key = M.section.replace(/^#/, "");
const all = JSON.parse(await readFile(resolve(SITE_FILMS, "secoes.json"), "utf8"));
const sec = all.secoes[key];
if (!sec) throw new Error(`secoes.json não tem a seção ${key}`);
if (sec.master && (sec.master.w / sec.master.h).toFixed(3) !== (M.w / M.h).toFixed(3)) console.log(`aviso: master do filme ${M.w}×${M.h} ≠ recomendado para #${key} ${sec.master.w}×${sec.master.h} (00-secoes.md)`);
if (sec.bg && sec.bg.toLowerCase() !== M.background.toLowerCase()) console.log(`aviso: BACKGROUND do filme ${M.background} ≠ fundo real de #${key} ${sec.bg}: a borda do filme vai aparecer`);
const frames = (opt("--frames") || `q${M.poster}`).split(",").filter(Boolean).map(toFrame);
const vistas = opt("--vistas") ? opt("--vistas").split(",") : vistasDe(sec);
const OUT = opt("--out") ? F.at(opt("--out")) : F.out("secao");
await mkdir(OUT, { recursive: true });
const R = F.renderer(F.build());
const url = (src) => pathToFileURL(resolve(SITE_FILMS, src)).href;
const shoot = (html, png, w, h) => {
  const r = spawnSync(process.execPath, [resolve(ROOT, "review/render.mjs"), html, png, String(w), String(h)], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
};

for (const q of frames) {
  const svg = R.render(q / 30);
  const made = [];
  for (const vista of vistas) {
    const comp = sectionComposite(sec, vista);
    const k = comp.scale;
    const film = svg.replace(/ width="\d+" height="\d+"/, ` width="100%" height="100%" preserveAspectRatio="${aspectOf(comp.fit)}"`);
    const viewH = Math.min(comp.height, Math.ceil(comp.box.y + comp.box.h + 240));
    const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${comp.bg}}</style><div style="width:${comp.width * k}px;height:${viewH * k}px;overflow:hidden"><div style="transform:scale(${k});transform-origin:0 0">${compositeHtml(comp, { url, filmHtml: film })}</div></div>`;
    const name = `${key}-${vista}-q${String(q).padStart(4, "0")}`;
    const file = resolve(OUT, `${name}.html`);
    await writeFile(file, html);
    shoot(file, resolve(OUT, `${name}.png`), Math.round(comp.width * k), Math.round(viewH * k));
    made.push({ vista, png: resolve(OUT, `${name}.png`), w: comp.width, h: viewH, label: comp.label });
  }
  // folha: as vistas lado a lado, na mesma escala de tela (px CSS × 0,5)
  const s = 0.5;
  const cells = made.map((m) => `<figure><img src="${pathToFileURL(m.png).href}" style="width:${m.w * s}px;height:${m.h * s}px"><figcaption>${m.label}</figcaption></figure>`).join("");
  const sheet = `<!doctype html><meta charset="utf-8"><style>body{margin:0;padding:14px;background:#e9e5dd;font:13px/1.3 Segoe UI,system-ui,sans-serif;color:#211b1c}h1{font-size:15px;margin:0 0 10px}.g{display:flex;gap:14px;align-items:flex-start;flex-wrap:nowrap}figure{margin:0}img{display:block;outline:1px solid rgba(33,27,28,.15)}figcaption{padding:4px 2px 0;max-width:${Math.max(...made.map((m) => m.w)) * s}px}</style><h1>#${key} · ${F.paths.rel} · q ${q} (${(q / 30).toFixed(2)} s) · vistas medidas em 00-secoes.md, metade do tamanho de tela</h1><div class="g">${cells}</div>`;
  const sheetHtml = resolve(OUT, `folha-q${String(q).padStart(4, "0")}.html`);
  await writeFile(sheetHtml, sheet);
  const W = made.reduce((a, m) => a + m.w * s + 14, 14);
  const H = Math.max(...made.map((m) => m.h * s)) + 90;
  shoot(sheetHtml, resolve(OUT, `folha-q${String(q).padStart(4, "0")}.png`), Math.ceil(W), Math.ceil(H));
  console.log(`q ${q}: ${made.length} vistas + folha em ${OUT}`);
}

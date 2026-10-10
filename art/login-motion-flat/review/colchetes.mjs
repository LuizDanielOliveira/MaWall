#!/usr/bin/env node
/**
 * Tinta debaixo dos L / colchetes da marca, quadro a quadro.
 *
 * Para cada quadro rasteriza (Chrome sem cabeça, canvas) duas versões do filme:
 * só os cantos (buildFilm isolate "cantos") e tudo menos os cantos ("sem-cantos").
 * Conta os pixels ESCUROS (luminância < 110: traço carvão, cabelo, contorno de rosto
 * e de objeto) que ficam debaixo da máscara dos cantos, fora das molduras das janelas
 * (com o cacho montado, q 56–415, a moldura em repouso fica sob o colchete de propósito).
 *
 *   novo  = tinta sob a parte da máscara que NÃO é o colchete em repouso (q 350):
 *           o que a batida e o eco do clique cobrem a mais. Tem de ser 0.
 *   conteúdo novo = na mesma parte, qualquer pixel que não seja fundo liso (o papel fora das
 *           janelas, o fundo da janela dentro dela): mapa, peça, chão, coifa. Tem de ser 0.
 *   total = tinta sob a máscara inteira (inclui o colchete em repouso e, na viagem, o L).
 *
 * Uso: node review/colchetes.mjs [--from 0 --to 480 --step 1] [--list 350,364]
 *      [--png 364,140 --dir render/colchetes]   (sobreposição: máscara em azul; tinta sob o colchete
 *      em repouso em laranja, tinta nova em magenta, conteúdo não-papel novo em verde)
 * Sai com código 1 se algum quadro com o cacho montado tiver "novo" ou "conteúdo novo" > 0.
 * Na viagem (q < 56 e q ≥ 416) só informa a tinta sob o L: conferir com --png.
 */
import { spawn } from "node:child_process";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { createRenderer } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { buildFilm, TOTAL } from "../../../restaurant-os/apps/web/src/auth/brand-motion/film.js";
import { loadArt } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art-loader.js";
import { listArt } from "../src/server.mjs";
import { LAYOUT_FINAL, WINDOW_FILL } from "../../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs";

const ROOT = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const from = Number(opt("--from", 0));
const to = Number(opt("--to", TOTAL));
const step = Number(opt("--step", 1));
const list = opt("--list", null);
const frames = list ? list.split(",").map((s) => Number(s.replace(/^q/, ""))) : Array.from({ length: Math.ceil((to - from) / step) }, (_, i) => from + i * step);
const pngs = new Set((opt("--png", "") || "").split(",").filter(Boolean).map((s) => Number(s.replace(/^q/, ""))));
const outDir = resolve(ROOT, opt("--dir", "render/colchetes"));
const REF = 350; // os quatro colchetes em repouso, sem eco nem batida
const OPEN = [56, 416]; // cacho montado: as janelas no lugar (molduras conhecidas)

const files = await listArt(ROOT);
const art = await loadArt({ list: files, importer: (r) => import(pathToFileURL(resolve(ROOT, r)).href) });
const Rc = createRenderer(buildFilm({ art, raw: true, isolate: "cantos" }));
const Rn = createRenderer(buildFilm({ art, raw: true, isolate: "sem-cantos" }));

// molduras das janelas no cacho montado: retângulos com o canto-memória r 48 e o fundo de cada
// uma (dentro da janela, "conteúdo" = o que difere do fundo dela; fora, o que difere do papel)
const MEMORY = { S1: "tl", C2: "tr", E1: "br", K1: "bl" };
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const RECTS = Object.entries(LAYOUT_FINAL.W).map(([id, r]) => ({ ...r, corner: MEMORY[id] || null, fill: rgb(WINDOW_FILL[id].fundo) }));

/* ---- Chrome por CDP (como review/render.mjs) ---- */
const { findBrowserExecutable } = await import(pathToFileURL(resolve(ROOT, "../../restaurant-os/scripts/lib/headless-browser.mjs")).href);
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const profile = await mkdtemp(join(tmpdir(), "colchetes-"));
const browser = spawn(findBrowserExecutable(), ["--headless=new", "--no-first-run", "--disable-extensions", "--disable-gpu", "--force-color-profile=srgb", "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank"], { windowsHide: true, stdio: "ignore" });
let port;
for (let i = 0; i < 150 && !port; i++) {
  try {
    port = Number((await readFile(join(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
  } catch {
    await pause(100);
  }
}
const targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
const socket = new WebSocket(targets.find((t) => t.type === "page").webSocketDebuggerUrl);
await new Promise((ok, ko) => {
  socket.addEventListener("open", ok, { once: true });
  socket.addEventListener("error", ko, { once: true });
});
let seq = 0;
const pending = new Map();
socket.addEventListener("message", ({ data }) => {
  const m = JSON.parse(String(data));
  const p = m.id && pending.get(m.id);
  if (!p) return;
  pending.delete(m.id);
  if (m.error) p.ko(new Error(m.error.message));
  else p.ok(m.result);
});
const send = (method, params = {}) =>
  new Promise((ok, ko) => {
    const id = ++seq;
    pending.set(id, { ok, ko });
    socket.send(JSON.stringify({ id, method, params }));
  });
const evaluate = async (expression) => {
  const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
};

/* ---- no navegador: rasteriza, mede, desenha a sobreposição ---- */
const PAGE = `
window.cv = document.createElement("canvas"); cv.width = cv.height = 1440;
window.cx2 = cv.getContext("2d", { willReadFrequently: true });
window.rast = async (svg) => {
  const img = new Image();
  img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await img.decode();
  cx2.clearRect(0, 0, 1440, 1440); cx2.drawImage(img, 0, 0, 1440, 1440);
  return cx2.getImageData(0, 0, 1440, 1440).data;
};
const PAPEL = [0xfb, 0xf9, 0xf5];
window.maskOf = (d) => { const m = new Uint8Array(1440 * 1440); for (let i = 0, j = 0; j < m.length; i += 4, j++) { const dv = Math.abs(d[i] - PAPEL[0]) + Math.abs(d[i + 1] - PAPEL[1]) + Math.abs(d[i + 2] - PAPEL[2]); m[j] = dv > 30 ? 1 : 0; } return m; };
// distância ao contorno de um retângulo com um canto arredondado (r 48)
const distOutline = (x, y, r) => {
  const R = 48; let px = x, py = y;
  const cxs = { tl: [r.x + R, r.y + R], tr: [r.x + r.w - R, r.y + R], br: [r.x + r.w - R, r.y + r.h - R], bl: [r.x + R, r.y + r.h - R] };
  if (r.corner) { const [ccx, ccy] = cxs[r.corner]; const inX = r.corner[1] === "l" ? x < ccx : x > ccx; const inY = r.corner[0] === "t" ? y < ccy : y > ccy; if (inX && inY) return Math.abs(Math.hypot(x - ccx, y - ccy) - R); }
  const dx = Math.min(Math.abs(x - r.x), Math.abs(x - r.x - r.w)); const dy = Math.min(Math.abs(y - r.y), Math.abs(y - r.y - r.h));
  const inside = x >= r.x - 3 && x <= r.x + r.w + 3 && y >= r.y - 3 && y <= r.y + r.h + 3;
  if (!inside) return 99;
  return Math.min(y >= r.y - 3 && y <= r.y + r.h + 3 ? dx : 99, x >= r.x - 3 && x <= r.x + r.w + 3 ? dy : 99);
};
const insideRect = (x, y, r) => {
  if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) return false;
  if (!r.corner) return true;
  const R = 48; const cxs = { tl: [r.x + R, r.y + R], tr: [r.x + r.w - R, r.y + R], br: [r.x + r.w - R, r.y + r.h - R], bl: [r.x + R, r.y + r.h - R] };
  const [ccx, ccy] = cxs[r.corner]; const inX = r.corner[1] === "l" ? x < ccx : x > ccx; const inY = r.corner[0] === "t" ? y < ccy : y > ccy;
  return !(inX && inY) || Math.hypot(x - ccx, y - ccy) <= R;
};
window.measure = async (svgC, svgN, rects, restMaskKey, open, overlay) => {
  const m = maskOf(await rast(svgC));
  const u = await rast(svgN);
  const rest = window[restMaskKey];
  const out = { mask: 0, total: 0, novo: 0, novoFora: 0, cantos: { tl: [0, 0, 0], tr: [0, 0, 0], br: [0, 0, 0], bl: [0, 0, 0] } };
  const hit = overlay ? new Uint8Array(1440 * 1440) : null;
  for (let y = 0; y < 1440; y++) for (let x = 0; x < 1440; x++) {
    const j = y * 1440 + x; if (!m[j]) continue; out.mask++;
    const i = j * 4; const lum = 0.2126 * u[i] + 0.7152 * u[i + 1] + 0.0722 * u[i + 2];
    let bg = PAPEL;
    if (open) for (const r of rects) if (insideRect(x + 0.5, y + 0.5, r)) { bg = r.fill; break; }
    const paper = Math.abs(u[i] - bg[0]) + Math.abs(u[i + 1] - bg[1]) + Math.abs(u[i + 2] - bg[2]) <= 30; // fundo liso (papel ou o fundo da janela)
    const fresh = !rest || !rest[j];
    if (lum >= 110 && (paper || !fresh)) continue;
    if (open) { let near = false; for (const r of rects) if (distOutline(x + 0.5, y + 0.5, r) <= 2.6) { near = true; break; } if (near) continue; }
    const k = (y < 650 ? "t" : "b") + (x < 760 ? "l" : "r");
    // fora do colchete em repouso, qualquer coisa que não seja papel (fundo de janela, mapa, peça, chão)
    if (open && fresh && !paper) { out.novoFora++; out.cantos[k][2]++; if (hit) hit[j] = 3; }
    if (lum >= 110) continue;
    out.total++; out.cantos[k][0]++;
    if (fresh) { out.novo++; out.cantos[k][1]++; if (hit) hit[j] = 2; } else if (hit) hit[j] = 1;
  }
  if (overlay) {
    const id = cx2.createImageData(1440, 1440);
    for (let j = 0, i = 0; j < m.length; j++, i += 4) {
      let r = u[i], g = u[i + 1], b = u[i + 2];
      if (m[j]) { r = r * 0.45 + 40 * 0.55; g = g * 0.45 + 120 * 0.55; b = b * 0.45 + 255 * 0.55; }
      if (hit[j] === 1) { r = 255; g = 150; b = 0; }
      if (hit[j] === 3) { r = 0; g = 190; b = 110; }
      if (hit[j] === 2) { r = 255; g = 0; b = 200; }
      id.data[i] = r; id.data[i + 1] = g; id.data[i + 2] = b; id.data[i + 3] = 255;
    }
    cx2.putImageData(id, 0, 0);
    out.png = cv.toDataURL("image/png").split(",")[1];
  }
  return out;
};
// o colchete em repouso, dilatado 1 px: a borda antisserrilhada do mesmo contorno de dentro pode
// cair 1 pixel para lá ou para cá quando o resto do caminho muda (não é cobertura)
window.setRest = async (svgC) => {
  const m = maskOf(await rast(svgC));
  const d = new Uint8Array(m.length);
  for (let y = 0; y < 1440; y++) for (let x = 0; x < 1440; x++) {
    if (!m[y * 1440 + x]) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const yy = y + dy, xx = x + dx;
      if (yy >= 0 && yy < 1440 && xx >= 0 && xx < 1440) d[yy * 1440 + xx] = 1;
    }
  }
  window.__rest = d;
  return true;
};
true;`;

const rows = [];
try {
  await send("Page.enable");
  await send("Runtime.enable");
  await evaluate(PAGE);
  await evaluate(`setRest(${JSON.stringify(Rc.render(REF / 30))})`);
  if (pngs.size) await mkdir(outDir, { recursive: true });
  for (const q of frames) {
    const open = q >= OPEN[0] && q < OPEN[1];
    const r = await evaluate(`measure(${JSON.stringify(Rc.render(q / 30))}, ${JSON.stringify(Rn.render(q / 30))}, ${JSON.stringify(RECTS)}, ${open ? '"__rest"' : "null"}, ${open}, ${pngs.has(q)})`);
    if (r.png) {
      const file = resolve(outDir, `q${String(q).padStart(4, "0")}.png`);
      await writeFile(file, Buffer.from(r.png, "base64"));
      delete r.png;
    }
    rows.push({ q, open, ...r });
  }
} finally {
  socket.close();
  browser.kill();
  await pause(300);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}

const fmtQ = (o) => Object.entries(o).filter(([, v]) => v[0] || v[2]).map(([k, v]) => `${k} ${v[0]}${v[1] ? ` (${v[1]} novo)` : ""}${v[2] ? ` +${v[2]} fora` : ""}`).join(", ");
// na viagem (q < 56, q ≥ 416) não há colchete em repouso para comparar: só a tinta sob o L
// (inclui as molduras das janelas encolhidas), para olhar nas sobreposições
for (const r of rows) if ((r.open && (r.novo > 0 || r.novoFora > 0)) || list) console.log(`q ${String(r.q).padStart(3)}${r.open ? "" : " (viagem)"}  máscara ${r.mask}  tinta sob o L ${r.total}${r.open ? `  novo ${r.novo}  conteúdo novo ${r.novoFora}` : ""}${r.total || r.novoFora ? "  · " + fmtQ(r.cantos) : ""}`);
const bad = rows.filter((r) => r.open && (r.novo > 0 || r.novoFora > 0));
const trip = rows.filter((r) => !r.open && r.total > 0);
if (trip.length) console.log(`viagem: tinta sob o L em ${trip.length} quadros (maior: ${[...trip].sort((a, b) => b.total - a.total).slice(0, 4).map((r) => `q ${r.q} = ${r.total}`).join(", ")}) — conferir com --png`);
const worst = [...rows].sort((a, b) => b.total - a.total).slice(0, 5);
console.log(`\n${rows.length} quadros medidos; com o cacho montado (q ${OPEN[0]}–${OPEN[1] - 1}), quadros em que a batida/eco cobre algo além do colchete em repouso: ${bad.length ? bad.map((r) => r.q).join(",") : "nenhum"}`);
console.log(`maior tinta sob o L: ${worst.map((r) => `q ${r.q} = ${r.total}`).join(", ")}`);
await mkdir(resolve(ROOT, "render/validate"), { recursive: true });
await writeFile(resolve(ROOT, "render/validate/colchetes.json"), JSON.stringify({ ref: REF, open: OPEN, rows }, null, 1));
process.exitCode = bad.length ? 1 : 0;

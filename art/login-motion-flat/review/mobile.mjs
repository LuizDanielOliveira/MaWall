#!/usr/bin/env node
/**
 * O celular medido nos tamanhos REAIS do login.css (revisão 09/10 b: a rodada
 * anterior media um 390 × 240 que não existe; a faixa de 240 px é de 641 a
 * 820 px de largura, a de 200 px dos celulares, a de 140 px das telas baixas).
 *
 * Para cada tamanho de src/mobile-boxes.mjs (MOBILE_SIZES), com o recorte e a
 * regra de enquadramento de style.js FRAME.mobile, mede nos quadros do PEDIDO
 * (q CUES.hand[0] – CUES.hold[0]):
 *   - quanto do movimento do pedido fica VISÍVEL na faixa (cobertura);
 *   - quanto fica debaixo da marca (círculo de 44 px) e do pausar;
 * e, para a pílula com texto, só a parte debaixo dela (alternativa).
 *
 *   node review/mobile.mjs [--frames render/frames] [--json render/mobile.json]
 */
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT, FFMPEG } from "../capture.mjs";
import { CUES } from "../../../restaurant-os/apps/web/src/auth/brand-motion/film.js";
import { FRAME } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { mobileBoxes, MOBILE_SIZES } from "../src/mobile-boxes.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DIR = resolve(ROOT, opt("--frames", "render/frames"));
const man = JSON.parse(await readFile(resolve(DIR, "manifest.json"), "utf8"));
const S = 360; // análise a 1/4 (1 px = 4 px do master)
const K = 1440 / S;
const Q0 = CUES.hand[0];
const Q1 = CUES.hold[0] + 1;

const lum = (b, j) => 0.2126 * b[j] + 0.7152 * b[j + 1] + 0.0722 * b[j + 2];
const heat = new Float32Array(S * S);
let prev = null;
await new Promise((done, fail) => {
  const size = S * S * 3;
  const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-framerate", "30", "-start_number", String(man.start + Q0 - 1), "-i", resolve(DIR, man.pattern), "-frames:v", String(Q1 - Q0 + 1), "-vf", `scale=${S}:${S}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let pend = Buffer.alloc(0);
  p.stdout.on("data", (c) => {
    pend = pend.length ? Buffer.concat([pend, c]) : c;
    while (pend.length >= size) {
      const buf = pend.subarray(0, size);
      pend = pend.subarray(size);
      const L = new Float32Array(S * S);
      for (let i = 0, j = 0; i < L.length; i++, j += 3) L[i] = lum(buf, j);
      if (prev) for (let i = 0; i < L.length; i++) if (Math.abs(L[i] - prev[i]) > 6) heat[i] += 1;
      prev = L;
    }
  });
  p.on("close", (c) => (c === 0 ? done() : fail(new Error("ffmpeg " + c))));
  p.on("error", fail);
});
const total = heat.reduce((a, b) => a + b, 0);
const sumBox = (b) => {
  let s = 0;
  const x0 = Math.max(0, Math.floor(b.x0 / K));
  const x1 = Math.min(S, Math.ceil(b.x1 / K));
  const y0 = Math.max(0, Math.floor(b.y0 / K));
  const y1 = Math.min(S, Math.ceil(b.y1 / K));
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) s += heat[y * S + x];
  return s;
};

const rows = [];
console.log(`movimento do pedido (q ${Q0}–${Q1}) em ${S}² (1 px = ${K} px do master); recorte ${JSON.stringify(FRAME.mobile.crop)}, borda de baixo = y ${FRAME.mobile.bottom}`);
console.log("tamanho     faixa y      vê do pedido   sob a marca (círculo)   sob o pausar   sob a pílula c/ texto");
for (const { W, H, nome } of MOBILE_SIZES) {
  const b = mobileBoxes(W, H);
  const pill = mobileBoxes(W, H, { marca: "pilula" }).marca;
  const vis = sumBox(b.visible);
  const um = sumBox(b.marca);
  const up = sumBox(b.pausar);
  const ul = sumBox(pill);
  const r = { W, H, nome, top: +b.view.top.toFixed(1), bottom: +b.view.bottom.toFixed(1), coverage: +((vis - um - up) / total).toFixed(4), underMarca: +(um / total).toFixed(5), underPausar: +(up / total).toFixed(5), underPilula: +(ul / total).toFixed(5) };
  rows.push(r);
  const pc = (v) => `${(v * 100).toFixed(2)} %`;
  console.log(`${`${W}×${H}`.padEnd(11)} ${`${r.top.toFixed(0)}–${r.bottom.toFixed(0)}`.padEnd(12)} ${pc(r.coverage).padStart(10)}     ${pc(r.underMarca).padStart(10)}              ${pc(r.underPausar).padStart(8)}       ${pc(r.underPilula).padStart(8)}   ${nome}${H === 140 ? " (proposta: pôster parado)" : ""}`);
}
const j = opt("--json", "render/mobile.json");
await writeFile(resolve(ROOT, j), JSON.stringify({ q: [Q0, Q1], crop: FRAME.mobile.crop, bottom: FRAME.mobile.bottom, sizes: rows }, null, 1));
console.log(`→ ${j}`);

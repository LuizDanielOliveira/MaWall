#!/usr/bin/env node
/**
 * Sequência do celular: os momentos do pedido nas faixas reais de 200 px
 * (390 × 200, iPhone) e de 240 px (820 × 240, iPad Air em pé), com a regra de
 * enquadramento de src/mobile-boxes.mjs e a marca no círculo de papel.
 *
 *   node review/mobile-seq.mjs   → review/login-mobile-sequencia.png
 */
import { writeFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ROOT } from "../capture.mjs";

const MOMENTS = [[0, "pôster"], [140, "CHEGA"], [190, "COZINHA"], [226, "PRONTO"], [272, "ENTREGUE"], [324, "PAGO"], [362, "a batida"], [382, "clímax parado"]];
const dir = resolve(ROOT, "render/validate/mobile-seq");
await mkdir(dir, { recursive: true });
for (const [q] of MOMENTS) {
  const r = spawnSync(process.execPath, [resolve(ROOT, "review/login.mjs"), "--frame", resolve(ROOT, `render/frames/f${String(q).padStart(5, "0")}.png`), "--tag", `q${q}`, "--only", "m390x200,m820x240", "--outdir", dir], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
}
const cell = (f, w, h) => `<img src="${pathToFileURL(resolve(dir, f)).href}" style="width:${w}px;height:${h}px;display:block;outline:1px solid rgba(33,27,28,.15)">`;
const rows = MOMENTS.map(([q, name]) => `<div class="r"><div class="l">q ${q}<br><b>${name}</b></div>${cell(`login-mobile-390x200-q${q}.png`, 390, 200)}${cell(`login-mobile-820x240-q${q}.png`, 820, 240)}</div>`).join("");
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#e9e5dd;font:13px/1.35 Segoe UI,system-ui,sans-serif;color:#211b1c;padding:14px}h1{font-size:15px;margin:0 0 12px}.r{display:flex;gap:14px;align-items:flex-start;margin-bottom:14px}.l{width:96px;padding-top:6px}</style><h1>Celular, tamanhos reais · 390 × 200 (iPhone) e 820 × 240 (iPad Air em pé) · regra: a borda de baixo da faixa mostra o y 830 do master · marca no círculo de papel</h1>${rows}`;
const htmlFile = resolve(ROOT, "review/login-mobile-sequencia.html");
await writeFile(htmlFile, html);
const H = 14 * 2 + 30 + MOMENTS.length * (240 + 14);
const r = spawnSync(process.execPath, [resolve(ROOT, "review/render.mjs"), htmlFile, resolve(ROOT, "review/login-mobile-sequencia.png"), String(96 + 390 + 820 + 14 * 2 + 28), String(H)], { encoding: "utf8" });
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");

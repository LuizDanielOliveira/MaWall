#!/usr/bin/env node
/**
 * Energia de movimento por quadro (para julgar o ritmo): lê render/frames
 * (ou --frames DIR) a 360 px e mede, entre quadros vizinhos, a fração de
 * pixels que mudou (Δluma > 6) no quadro inteiro e nas zonas do login.
 *   node review/energy.mjs [--frames render/frames] [--json out.json] [--film F]
 * Imprime uma linha por segundo com barras (cada caractere = 1 quadro).
 * --film: os quadros do render/ daquele filme (src/film-node.mjs), na proporção do master.
 */
import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { FFMPEG } from "../capture.mjs";
import { openFilm, filmArg, withoutFilm } from "../src/film-node.mjs";

const argv = process.argv.slice(2);
const args = withoutFilm(argv);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const F = await openFilm(filmArg(argv));
const M = F.meta;
const DIR = opt("--frames") ? F.at(opt("--frames")) : F.out("frames");
const man = JSON.parse(await readFile(resolve(DIR, "manifest.json"), "utf8"));
const S = 360;
const SH = M.isDefault ? S : Math.round((S * M.h) / M.w);
const size = S * SH * 3;
const lum = (b, j) => 0.2126 * b[j] + 0.7152 * b[j + 1] + 0.0722 * b[j + 2];
let prev = null;
const out = [];
await new Promise((done, fail) => {
  const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", "-framerate", "30", "-start_number", String(man.start), "-i", resolve(DIR, man.pattern), "-frames:v", String(man.count), "-vf", `scale=${S}:${SH}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let pend = Buffer.alloc(0);
  let k = 0;
  p.stdout.on("data", (c) => {
    pend = pend.length ? Buffer.concat([pend, c]) : c;
    while (pend.length >= size) {
      const buf = Buffer.from(pend.subarray(0, size));
      pend = pend.subarray(size);
      const L = new Float32Array(S * SH);
      for (let i = 0, j = 0; i < L.length; i++, j += 3) L[i] = lum(buf, j);
      let all = 0, sx = 0, sy = 0;
      if (prev) for (let i = 0; i < L.length; i++) if (Math.abs(L[i] - prev[i]) > 6) { all++; sx += i % S; sy += (i / S) | 0; }
      out.push({ q: man.start + k, move: all / L.length, cx: all ? (sx / all) * (M.w / S) : null, cy: all ? (sy / all) * (M.h / SH) : null });
      prev = L;
      k++;
    }
  });
  p.on("close", (c) => (c === 0 ? done() : fail(new Error("ffmpeg " + c))));
  p.on("error", fail);
});
const ch = " .:-=+*#%@";
let line = "";
for (let i = 0; i < out.length; i++) {
  const v = out[i].move;
  const lvl = v <= 0.0002 ? 0 : Math.min(9, 1 + Math.floor(Math.log2(v / 0.0004 + 1)));
  line += ch[lvl];
  if ((out[i].q + 1) % 30 === 0 || i === out.length - 1) {
    const q0 = out[i].q - line.length + 1;
    const sum = out.slice(i - line.length + 1, i + 1).reduce((a, b) => a + b.move, 0);
    console.log(`${String(q0).padStart(4)} |${line.padEnd(30)}| ${(sum * 100).toFixed(1).padStart(6)}`);
    line = "";
  }
}
const still = [];
let run = null;
for (const o of out) {
  if (o.move <= 0.0002) { if (!run) run = [o.q, o.q]; else run[1] = o.q; }
  else { if (run && run[1] - run[0] >= 5) still.push(run); run = null; }
}
if (run && run[1] - run[0] >= 5) still.push(run);
console.log("trechos parados (≥ 6 q):", still.map(([a, b]) => `${a}–${b} (${b - a + 1})`).join(", "));
const j = opt("--json", null);
if (j) await writeFile(F.at(j), JSON.stringify(out));

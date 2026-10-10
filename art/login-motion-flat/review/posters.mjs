#!/usr/bin/env node
/**
 * Pôsteres do login (revisão 09/10 b, painel: "o PNG de 1440 é esticado 1,32×
 * no Retina do dono e amolece o traço"):
 *
 *   review/poster.svg / poster-climax.svg   o próprio quadro em SVG (render(t) é SVG puro):
 *                                           nítido em qualquer densidade; usar como <img src>
 *                                           (os ids de clipPath ficam isolados no arquivo)
 *   review/poster@2x.webp / -climax@2x.webp 2880² sem perdas (WebP), para quem preferir bitmap
 *   review/poster.png / poster-climax.png   1440², a referência de pixel (q 0 e q POSTER_CLIMAX)
 *
 *   node review/posters.mjs
 */
import { mkdir, writeFile, copyFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ROOT, FFMPEG } from "../capture.mjs";
import { createRenderer } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { buildFilm, POSTER_CLIMAX } from "../../../restaurant-os/apps/web/src/auth/brand-motion/film.js";
import { loadArt } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art-loader.js";
import { listArt } from "../src/server.mjs";

const list = await listArt(ROOT);
const art = await loadArt({ list, importer: (r) => import(pathToFileURL(resolve(ROOT, r)).href) });
const R = createRenderer(buildFilm({ art }));
const OUT = resolve(ROOT, "review");
const posters = [["poster", 0], ["poster-climax", POSTER_CLIMAX]];
for (const [name, q] of posters) {
  const svg = R.render(q / 30).replace('width="1440" height="1440"', "");
  await writeFile(resolve(OUT, `${name}.svg`), svg);
}
// 2× pelo navegador sem cabeça (o mesmo palco da captura) → WebP sem perdas
const tmp = resolve(ROOT, "render/stills-2x");
await mkdir(tmp, { recursive: true });
const r = spawnSync(process.execPath, [resolve(ROOT, "capture.mjs"), "--stills", posters.map(([, q]) => `q${q}`).join(","), "--res", "2880", "--frames", tmp], { encoding: "utf8" });
if (r.status !== 0) throw new Error(r.stderr || r.stdout);
for (const [name, q] of posters) {
  const png = resolve(tmp, `q${String(q).padStart(4, "0")}.png`);
  const webp = resolve(OUT, `${name}@2x.webp`);
  const e = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-c:v", "libwebp", "-lossless", "1", "-compression_level", "6", webp], { encoding: "utf8" });
  if (e.status !== 0) throw new Error(e.stderr);
  await copyFile(resolve(ROOT, `render/frames/f${String(q).padStart(5, "0")}.png`), resolve(OUT, `${name}.png`));
}
for (const [name] of posters) {
  const sz = async (f) => `${((await stat(resolve(OUT, f))).size / 1024).toFixed(1)} KiB`;
  console.log(`${name}: svg ${await sz(`${name}.svg`)} · @2x.webp ${await sz(`${name}@2x.webp`)} · png ${await sz(`${name}.png`)}`);
}

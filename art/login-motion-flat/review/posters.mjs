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
 *   node review/posters.mjs --film jornada   pôster de um filme de seção (POSTER e, se for outro,
 *                                            o quadro de abertura START_FRAME) em
 *                                            <render do filme>/poster/{poster,abertura}.svg|@2x.webp|.png
 */
import { mkdir, writeFile, copyFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { ROOT, FFMPEG } from "../capture.mjs";
import { openFilm, filmArg } from "../src/film-node.mjs";

const F = await openFilm(filmArg());
const M = F.meta;
const R = F.renderer(F.build());
const OUT = M.isDefault ? resolve(ROOT, "review") : F.out("poster");
await mkdir(OUT, { recursive: true });
const posters = M.isDefault ? [["poster", 0], ["poster-climax", F.mod.POSTER_CLIMAX]] : [["poster", M.poster], ...(M.start !== M.poster ? [["abertura", M.start]] : [])];
for (const [name, q] of posters) {
  const svg = R.render(q / 30).replace(`width="${M.w}" height="${M.h}"`, "");
  await writeFile(resolve(OUT, `${name}.svg`), svg);
}
// 2× (e, num filme de seção, 1×) pelo navegador sem cabeça (o mesmo palco da captura) → WebP sem perdas
const filmArgs = M.isDefault ? [] : ["--film", F.paths.rel];
const shoot = (res, dir) => {
  const r = spawnSync(process.execPath, [resolve(ROOT, "capture.mjs"), "--stills", posters.map(([, q]) => `q${q}`).join(","), "--res", String(res), "--frames", dir, ...filmArgs], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr || r.stdout);
};
const tmp = M.isDefault ? resolve(ROOT, "render/stills-2x") : F.out("stills-2x");
await mkdir(tmp, { recursive: true });
shoot(2 * M.w, tmp);
const one = M.isDefault ? null : F.out("stills");
if (one) shoot(M.w, one);
for (const [name, q] of posters) {
  const png = resolve(tmp, `q${String(q).padStart(4, "0")}.png`);
  const webp = resolve(OUT, `${name}@2x.webp`);
  const e = spawnSync(FFMPEG, ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-c:v", "libwebp", "-lossless", "1", "-compression_level", "6", webp], { encoding: "utf8" });
  if (e.status !== 0) throw new Error(e.stderr);
  const src = M.isDefault ? resolve(ROOT, `render/frames/f${String(q).padStart(5, "0")}.png`) : resolve(one, `q${String(q).padStart(4, "0")}.png`);
  await copyFile(src, resolve(OUT, `${name}.png`));
}
for (const [name] of posters) {
  const sz = async (f) => `${((await stat(resolve(OUT, f))).size / 1024).toFixed(1)} KiB`;
  console.log(`${name}: svg ${await sz(`${name}.svg`)} · @2x.webp ${await sz(`${name}@2x.webp`)} · png ${await sz(`${name}.png`)}`);
}

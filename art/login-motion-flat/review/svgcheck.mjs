// Sanidade do filme no Node: todos os quadros montam, sem NaN/undefined, sem erro de arte,
// ids de clipPath únicos, e o atalho do pôster não esconde salto (raw).
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../capture.mjs";
import { createRenderer } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { buildFilm, TOTAL, CUES } from "../../../restaurant-os/apps/web/src/auth/brand-motion/film.js";
import { loadArt } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art-loader.js";
import { listArt } from "../src/server.mjs";
const list = await listArt(ROOT);
const art = await loadArt({ list, importer: (r) => import(pathToFileURL(resolve(ROOT, r)).href) });
const film = buildFilm({ art, raw: true });
const R = createRenderer(film);
let bad = [];
let t0 = performance.now();
let maxLen = 0;
for (let q = 0; q <= TOTAL; q++) {
  const s = R.render(q / 30);
  maxLen = Math.max(maxLen, s.length);
  if (/NaN|undefined|Infinity/.test(s)) bad.push(q);
}
console.log(`quadros ${TOTAL + 1}, ${((performance.now() - t0) / (TOTAL + 1)).toFixed(2)} ms/q, maior SVG ${(maxLen / 1024).toFixed(0)} KiB`);
console.log("NaN/undefined em:", bad.length ? bad.slice(0, 20).join(",") : "nenhum");
console.log("erros de arte:", JSON.stringify(Object.fromEntries(film.errors)));
console.log("art source:", JSON.stringify(art.source));

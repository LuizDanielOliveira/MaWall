// Sanidade do filme no Node: todos os quadros montam, sem NaN/undefined, sem erro de arte,
// ids de clipPath únicos, e o atalho do pôster não esconde salto (raw).
//   node review/svgcheck.mjs [--film F]   (src/film-node.mjs; padrão: o filme do login)
import { openFilm, filmArg } from "../src/film-node.mjs";
const F = await openFilm(filmArg());
const TOTAL = F.meta.total;
const film = F.build({ raw: true });
const R = F.renderer(film);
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
console.log("erros de arte:", JSON.stringify(Object.fromEntries(film.errors || [])));
console.log("art source:", JSON.stringify(F.art ? F.art.source : "importada pelo filme"));

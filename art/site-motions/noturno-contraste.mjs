#!/usr/bin/env node
/**
 * Confere a paleta noturna (style-noturno.js): mesmas chaves do style.js do motor,
 * fundo e traço iguais aos tokens da seção #sinapse no CSS do site, acesos mantidos,
 * contraste de cada token, paridade do alfa do traço e paraNoite() sobre a arte real
 * (quadros do filme do login traduzidos: nenhuma cor fora da paleta).
 *
 *   node art/site-motions/noturno-contraste.mjs [--site C:\caminho\siteMaWall]
 *
 * Só lê. Sai com 1 se alguma regra falhar.
 */
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import * as NOITE from "./style-noturno.js";
import * as DIA from "../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const siteArg = args.includes("--site") ? args[args.indexOf("--site") + 1] : null;
const SITE = siteArg || resolve(HERE, "../../../siteMaWall");
const { PALETTE: N, contrast, INK_ALPHA, paraNoite, coresDesconhecidas } = NOITE;
const D = DIA.PALETTE;
const fails = [];
const ok = (cond, msg) => {
  if (!cond) fails.push(msg);
  return cond ? "ok" : "FALHA";
};
const f2 = (v) => v.toFixed(2).replace(".", ",");

// 1. mesmas chaves
const missing = Object.keys(DIA).filter((k) => !(k in NOITE));
console.log(`chaves de style.js presentes em style-noturno.js: ${Object.keys(DIA).length - missing.length}/${Object.keys(DIA).length} ${ok(!missing.length, `faltam ${missing.join(", ")}`)}`);
const pk = Object.keys(D).filter((k) => !(k in N));
console.log(`chaves de PALETTE: ${Object.keys(N).length} (dia ${Object.keys(D).length}) ${ok(!pk.length && Object.keys(N).length === Object.keys(D).length, `PALETTE difere: ${pk.join(", ")}`)}`);
for (const k of ["STATIONS", "RING", "INK_ALPHA", "MARK", "PEOPLE_COLORS"]) {
  const a = JSON.stringify(Object.keys(DIA[k]));
  const b = JSON.stringify(Object.keys(NOITE[k]));
  ok(a === b, `${k}: chaves diferentes`);
}

// 2. tokens da seção no CSS do site (só leitura)
const css = resolve(SITE, "assets/css/site.css");
if (existsSync(css)) {
  const t = await readFile(css, "utf8");
  const night = t.match(/--night:\s*(#[0-9a-f]{6})/i)?.[1];
  const ink = t.match(/--night-ink:\s*(#[0-9a-f]{6})/i)?.[1];
  const part = resolve(SITE, "assets/css/parts/40-sinapse.css");
  const usesNight = existsSync(part) && /\.sinapse\s*\{[^}]*background:\s*var\(--night\)/.test(await readFile(part, "utf8"));
  console.log(`site: --night ${night}, --night-ink ${ink}; .sinapse usa var(--night) de fundo: ${usesNight ? "sim" : "NÃO"}`);
  console.log(`  papel noturno ${N.papel} = --night ${ok(night?.toLowerCase() === N.papel && usesNight, "papel ≠ fundo real de #sinapse")}; traço ${N.carvao} = --night-ink ${ok(ink?.toLowerCase() === N.carvao, "traço ≠ texto da seção")}`);
} else console.log(`site não encontrado em ${SITE} (use --site): tokens da seção não conferidos`);

// 3. acesos mantidos
for (const k of ["terracota", "terracota500", "mostarda", "salvia"]) ok(N[k] === D[k], `${k} mudou (aceso tem de ser o do dia)`);
console.log(`acesos iguais ao dia (terracota, terracota500, mostarda, salvia): ${fails.some((f) => f.includes("aceso")) ? "FALHA" : "ok"}`);

// 4. contraste de cada token
console.log("\ntoken          dia       noite     × fundo (noite)   traço creme × ele   × papel (dia)");
for (const k of Object.keys(D)) {
  console.log(`${k.padEnd(14)} ${D[k]}   ${N[k]}   ${f2(contrast(N[k], N.papel)).padStart(8)} : 1      ${f2(contrast(N.carvao, N[k])).padStart(8)} : 1     ${f2(contrast(D[k], D.papel)).padStart(6)} : 1`);
}
ok(contrast(N.carvao, N.papel) >= 7, "traço × fundo < 7:1");
for (const k of ["terracota", "terracota500", "mostarda", "salvia", "terracota900", "salvia800"]) ok(contrast(N[k], N.papel) >= 3, `${k} × fundo < 3:1 (objeto gráfico)`);
for (const k of ["marfim", "pedra", "branco", "terracota100", "terracota200", "salvia100", "salvia200", "mostarda100", "mostarda200"]) {
  ok(contrast(N.carvao, N[k]) >= 7, `traço × ${k} < 7:1`);
  ok(contrast(N[k], N.papel) >= 1.1, `${k} não se distingue do fundo (< 1,1:1)`);
}
for (const fam of ["terracota", "salvia", "mostarda"]) ok(NOITE.luminance(N[`${fam}100`]) < NOITE.luminance(N[`${fam}200`]), `${fam}: 100 tem de ser mais escuro que 200 à noite`);
ok(NOITE.luminance(N.marfim) < NOITE.luminance(N.pedra) && NOITE.luminance(N.pedra) < NOITE.luminance(N.branco), "neutros fora de ordem (marfim < pedra < branco)");
console.log("\nrosca: aceso mais forte que apagado (contra o fundo)");
for (const s of NOITE.RING.segments) console.log(`  ${s.id.padEnd(9)} apagado ${s.base} ${f2(contrast(s.base, N.papel))} : 1 · aceso ${s.aceso} ${f2(contrast(s.aceso, N.papel))} : 1 ${ok(contrast(s.aceso, N.papel) > contrast(s.base, N.papel) + 1, `rosca ${s.id}: aceso não vence o apagado`)}`);

// 5. paridade do alfa
console.log("\nalfa do traço: contraste com o fundo, dia × noite");
const mix = (a, b, t) => "#" + [0, 2, 4].map((i) => Math.round(parseInt(a.slice(1 + i, 3 + i), 16) + (parseInt(b.slice(1 + i, 3 + i), 16) - parseInt(a.slice(1 + i, 3 + i), 16)) * t).toString(16).padStart(2, "0")).join("");
for (const k of Object.keys(INK_ALPHA)) {
  const cd = contrast(mix(D.papel, D.carvao, DIA.INK_ALPHA[k]), D.papel);
  const cn = contrast(mix(N.papel, N.carvao, INK_ALPHA[k]), N.papel);
  // traço cheio (alfa 1) é o máximo dos dois lados (creme × #171719 não chega aos 16,1 do carvão × papel)
  const par = DIA.INK_ALPHA[k] >= 1 ? INK_ALPHA[k] === 1 : Math.abs(cd - cn) <= 0.15;
  console.log(`  ${k.padEnd(9)} dia ${DIA.INK_ALPHA[k]} → ${f2(cd)} : 1 · noite ${INK_ALPHA[k]} → ${f2(cn)} : 1 ${ok(par, `alfa ${k}: contraste noite ≠ dia`)}`);
}
const io = NOITE.inkOver(0.55);
console.log(`  inkOver(0,55) noturno ${io} → ${f2(contrast(io, N.papel))} : 1 (o do motor, de dia: ${f2(contrast(mix(D.papel, D.carvao, 0.55), D.papel))} : 1)`);

// 6. paraNoite sobre a arte real: quadros do filme do login
{
  const { openFilm } = await import(pathToFileURL(resolve(HERE, "../login-motion-flat/src/film-node.mjs")).href);
  const F = await openFilm(null);
  const R = F.renderer(F.build());
  let cores = 0;
  const t0 = performance.now();
  const qs = [0, 60, 140, 200, 250, 300, 382, 420];
  for (const q of qs) {
    const svg = R.render(q / 30);
    const out = paraNoite(svg);
    cores += new Set(svg.match(/#[0-9a-f]{6}\b/gi) || []).size;
    ok(!/#fbf9f5|#211b1c|rgba\(33, 27, 28/i.test(out), `paraNoite deixou papel/carvão do dia em q ${q}`);
  }
  const unk = coresDesconhecidas();
  console.log(`\nparaNoite sobre o filme do login (q ${qs.join(", ")}): ${cores} cores distintas por quadro somadas, ${unk.length} fora da paleta ${ok(unk.length === 0, `cores fora da paleta: ${unk.join(", ")}`)}; ${((performance.now() - t0) / qs.length).toFixed(1)} ms/quadro (render + tradução)`);
}

console.log(fails.length ? `\nFALHA (${fails.length}):\n  ${fails.join("\n  ")}` : "\nPASSA: paleta noturna conferida");
process.exit(fails.length ? 1 : 0);

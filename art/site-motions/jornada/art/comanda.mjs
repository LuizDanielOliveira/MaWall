/**
 * As comandas do turno — etiquetas que andam na linha do pedido. O #128 (a Mesa 12) é
 * terracota-viva, o #e4502a da ficha do login; o #232 (o delivery da Marina) é sálvia escura.
 * São os únicos textos do filme, e o texto é DESENHO: os glifos "#", "1", "2", "3" e "8" são
 * caminhos de traço (nada de <text>), para o worker do ao vivo e a régua "sem texto solto".
 *
 *   comanda({ x, y, s, check, fundo, txt, cor }) → SVG absoluto; (x, y) = centro da etiqueta
 *     s      escala (nascimento e clique do encaixe)
 *     check  0–1: o ponto branco do canhoto vira um disco com ✓ (concluído)
 *     fundo  cor do halo (o fundo do filme: a linha passa por trás)
 *
 * Geometria (px do master): 120 × 48, cantos r 7, canhoto de 28 px com picote e dois entalhes
 * r 7 (o recorte clássico de bilhete), contorno carvão 2,75, glifos de 19 px com traço 3,4.
 * Na seção: 65 × 26 px CSS e glifo de 10,3 px em 1440 × 900; 39 × 16 e 6,2 px no celular.
 */
import { PALETTE as P } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { n, n4 } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";

export const W = 120;
export const H = 48;
const R = 7;
const STUB = 28;
const NOTCH = 7;
export const HALO = 8;

/** Contorno do bilhete com os entalhes, em coordenadas locais (0..W, 0..H). */
export const TICKET_D = (() => {
  const a = STUB - NOTCH;
  const b = STUB + NOTCH;
  return (
    `M${R} 0H${a}A${NOTCH} ${NOTCH} 0 0 0 ${b} 0H${W - R}A${R} ${R} 0 0 1 ${W} ${R}V${H - R}A${R} ${R} 0 0 1 ${W - R} ${H}` +
    `H${b}A${NOTCH} ${NOTCH} 0 0 0 ${a} ${H}H${R}A${R} ${R} 0 0 1 0 ${H - R}V${R}A${R} ${R} 0 0 1 ${R} 0Z`
  );
})();

/* --------------------------------------------------------------- glifos --- */

/** Glifos em caixa unitária (x 0..largura, y 0..1), traço redondo. Caminhos só com pares x y. */
const GLYPHS = {
  "#": { w: 0.78, d: [[[0.3, 0.02], [0.2, 0.98]], [[0.66, 0.02], [0.56, 0.98]], [[0.04, 0.34], [0.78, 0.34]], [[0, 0.66], [0.74, 0.66]]] },
  1: { w: 0.42, d: [[[0.02, 0.24], [0.36, 0.02], [0.36, 0.98]]] },
  2: { w: 0.64, c: "M0.04 0.27C0.06 0.08 0.2 0.02 0.33 0.02C0.5 0.02 0.62 0.12 0.62 0.28C0.62 0.44 0.5 0.53 0.33 0.65L0.03 0.98L0.64 0.98" },
  3: { w: 0.64, c: "M0.05 0.18C0.1 0.06 0.2 0.02 0.32 0.02C0.49 0.02 0.6 0.12 0.6 0.25C0.6 0.39 0.48 0.47 0.3 0.47C0.5 0.47 0.63 0.57 0.63 0.72C0.63 0.88 0.5 0.98 0.32 0.98C0.18 0.98 0.07 0.92 0.02 0.8" },
  8: { w: 0.66, c: "M0.33 0.48C0.14 0.48 0.06 0.37 0.06 0.25C0.06 0.11 0.18 0.02 0.33 0.02C0.48 0.02 0.6 0.11 0.6 0.25C0.6 0.37 0.52 0.48 0.33 0.48ZM0.33 0.48C0.55 0.48 0.65 0.6 0.65 0.73C0.65 0.88 0.51 0.98 0.33 0.98C0.15 0.98 0.01 0.88 0.01 0.73C0.01 0.6 0.11 0.48 0.33 0.48Z" },
};

/** Escala um caminho de glifo (pares x y) para a altura h, a partir de (x0, y0). */
function scaleD(d, x0, y0, h) {
  let i = 0;
  return d.replace(/-?\d*\.?\d+/g, (v) => n((i++ % 2 === 0 ? x0 : y0) + parseFloat(v) * h));
}

/** Caminho "d" de um texto curto (glifos acima), começando em (x, y) com altura h. */
export function textoD(txt, x, y, h, gap = 0.22) {
  let d = "";
  let cx = x;
  for (const ch of txt) {
    const g = GLYPHS[ch];
    if (!g) continue;
    if (g.c) d += scaleD(g.c, cx, y, h);
    else for (const pts of g.d) d += pts.map(([u, v], k) => `${k ? "L" : "M"}${n(cx + u * h)} ${n(y + v * h)}`).join("");
    cx += (g.w + gap) * h;
  }
  return d;
}

/** Largura do texto (para centrar). */
export function textoW(txt, h, gap = 0.22) {
  let w = 0;
  for (const ch of txt) w += ((GLYPHS[ch]?.w ?? 0) + gap) * h;
  return w - gap * h;
}

const TXT_H = 19;
const TXT_CACHE = new Map();
function txtD(txt) {
  if (!TXT_CACHE.has(txt)) TXT_CACHE.set(txt, textoD(txt, STUB + (W - STUB - textoW(txt, TXT_H)) / 2 + 1.5, (H - TXT_H) / 2, TXT_H));
  return TXT_CACHE.get(txt);
}

/* -------------------------------------------------------------- etiqueta --- */

/** O corpo da etiqueta em coordenadas locais (sem halo). check 0–1 = o ✓ no canhoto. */
export function corpo({ check = 0, txt = "#128", cor = P.terracota500, okCor = P.salvia } = {}) {
  let s = `<path d="${TICKET_D}" fill="${cor}" stroke="${P.carvao}" stroke-width="2.75" stroke-linejoin="round"/>`;
  s += `<path d="M${STUB} ${NOTCH + 4}V${H - NOTCH - 4}" stroke="${P.branco}" stroke-width="2" stroke-dasharray="3.2 3.4" stroke-linecap="round"/>`;
  const cx = STUB / 2 + 0.5;
  const cy = H / 2;
  if (check <= 0.001) s += `<circle cx="${cx}" cy="${cy}" r="4.8" fill="${P.branco}"/>`;
  else {
    const r = 4.8 + 4.4 * check;
    s += `<circle cx="${cx}" cy="${cy}" r="${n(r)}" fill="${okCor}" stroke="${P.carvao}" stroke-width="1.75"/>`;
    if (check > 0.35) {
      const k = Math.min(1, (check - 0.35) / 0.5);
      s += `<path d="M${n(cx - 4)} ${n(cy + 0.3)}L${n(cx - 1.2)} ${n(cy + 3.2)}L${n(cx + 4.2)} ${n(cy - 3)}" fill="none" stroke="${P.branco}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="${n4(k)} 2"/>`;
    }
  }
  s += `<path d="${txtD(txt)}" fill="none" stroke="${P.branco}" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"/>`;
  return s;
}

/** A etiqueta inteira no lugar: halo na cor do fundo + corpo, centrada em (x, y). */
export function comanda({ x, y, s = 1, check = 0, fundo = P.papel, txt = "#128", cor = P.terracota500, okCor = P.salvia }) {
  if (s <= 0.001) return "";
  const halo = `<path d="${TICKET_D}" fill="${fundo}" stroke="${fundo}" stroke-width="${2 * HALO}" stroke-linejoin="round"/>`;
  const t = Math.abs(s - 1) < 1e-4 ? `translate(${n(x - W / 2)} ${n(y - H / 2)})` : `translate(${n(x)} ${n(y)}) scale(${n4(s)}) translate(${-W / 2} ${-H / 2})`;
  return `<g transform="${t}">${halo}${corpo({ check, txt, cor, okCor })}</g>`;
}

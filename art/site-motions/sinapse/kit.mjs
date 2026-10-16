/**
 * Kit de desenho NOTURNO do filme da Sinapse — cópia adaptada de
 * restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs e kit-b.mjs (o kit do
 * login), com o traço creme da noite (style-noturno.js) no lugar do carvão.
 * O kit do login fica intocado: a regra da campanha é copiar a peça que muda.
 *
 * Duas paletas convivem neste filme, com uma regra só:
 *   N  (noite)  o mundo: fundo #171719, traço creme, janelas e chãos nos tons noturnos
 *   D  (dia)    as TELAS ACESAS (KDS, maquininha, o cartão da Sinapse): são as luzes da
 *               noite, desenhadas com o traço carvão e as cores do dia, como no login.
 *
 * ESM puro, sem dependências além das duas paletas.
 */
import { PALETTE as N, INK_ALPHA as NA, inkOver as inkOverN } from "../style-noturno.js";
import { PALETTE as D, STROKE, INK_ALPHA as DA } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

export { N, D, NA, DA, STROKE, inkOverN };

/** traço da noite (creme) e do dia (carvão) */
export const CREME = N.carvao;
export const CARVAO = D.carvao;
export const SW = STROKE.contorno; // 2.25
export const SD = STROKE.detalhe; // 1.5

/** número curto para o SVG (2 casas; nunca "-0") */
export const n = (v) => {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? "0" : String(r);
};
export const n4 = (v) => {
  const r = Math.round(v * 10000) / 10000;
  return r === 0 ? "0" : String(r);
};
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rad = (d) => (d * Math.PI) / 180;

/** atributos de traço (redondo); cor padrão: creme */
export const st = (w = SW, c = CREME) => `stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
export const OUT = st();
export const DET = st(SD);
export const NOSTROKE = `stroke="none"`;

/* ------------------------------------------------------------------ cor */

const hex2rgb = (h) => {
  const v = h.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
};
const rgb2hex = (r) => `#${r.map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, "0")).join("")}`;

/** mistura de duas cores (t = 0 → a, 1 → b); nas pontas devolve a cor exata */
export function mix(a, b, t) {
  const k = clamp01(t);
  if (k <= 0 || a === b) return a;
  if (k >= 1) return b;
  const A = hex2rgb(a);
  const B = hex2rgb(b);
  return rgb2hex(A.map((c, i) => lerp(c, B[i], k)));
}

/** traço creme com alfa de paridade (style-noturno), já composto sobre o fundo dado */
export const tinta = (alfaDia, fundo = N.papel) => inkOverN(alfaDia, fundo);
/** traço carvão com alfa, composto sobre um fundo do dia (as telas acesas) */
export const tintaDia = (alfa, fundo = D.papel) => mix(fundo, D.carvao, alfa);

/** moldura de janela noturna (55 % do dia → 0,42 creme), opaca sobre o fundo */
export const MOLDURA = tinta(0.55);
export const CONECTOR = tinta(0.4);

/* ------------------------------------------------------------ primitivas */

/** retângulo com contorno (r = raio do canto); stroke "" = sem contorno */
export function caixa(x, y, w, h, fill, { r = 0, sw = SW, stroke = CREME, extra = "" } = {}) {
  const rr = r ? ` rx="${n(r)}"` : "";
  const s = sw ? ` ${st(sw, stroke)}` : "";
  return `<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}"${rr} fill="${fill}"${s}${extra ? ` ${extra}` : ""}/>`;
}

export const circulo = (cx, cy, r, fill, sw = SW, stroke = CREME) =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(Math.max(0, r))}" fill="${fill}"${sw ? ` ${st(sw, stroke)}` : ""}/>`;

export const caminho = (d, fill = "none", sw = SW, stroke = CREME, extra = "") =>
  `<path d="${d}" fill="${fill}"${sw ? ` ${st(sw, stroke)}` : ""}${extra ? ` ${extra}` : ""}/>`;

export const linha = (x1, y1, x2, y2, sw = SW, stroke = CREME) => `<path d="M${n(x1)} ${n(y1)}L${n(x2)} ${n(y2)}" fill="none" ${st(sw, stroke)}/>`;

/** barras que representam texto (nunca texto legível): cor já composta, sem alfa */
export function barras(x, y, nLinhas, len, { cor, gap = 7, esp = 3, ultimo = 0.6 } = {}) {
  let s = "";
  for (let i = 0; i < nLinhas; i++) {
    const L = i === nLinhas - 1 && nLinhas > 1 ? len * ultimo : len;
    s += `<path d="M${n(x)} ${n(y + i * gap)}h${n(L)}" stroke="${cor}" stroke-width="${esp}" stroke-linecap="round"/>`;
  }
  return s;
}

/** tubo de largura constante com contorno (braço, garfo, cano) */
export function tubo(d, largura, cor, { cap = "round", sw = SW, stroke = CREME } = {}) {
  return (
    `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${n(largura + 2 * sw)}" stroke-linecap="${cap}" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${n(largura)}" stroke-linecap="${cap}" stroke-linejoin="round"/>`
  );
}

/** <g> com transformação opcional (vazio some) */
export function grupo(body, attrs = "") {
  if (!body) return "";
  return attrs ? `<g ${attrs}>${body}</g>` : body;
}

export const translate = (x, y) => (Math.abs(x) < 1e-4 && Math.abs(y) < 1e-4 ? "" : `transform="translate(${n(x)} ${n(y)})"`);

/** escala a partir de um ponto (pivô) */
export const escalaEm = (s, px, py, sy = s) =>
  Math.abs(s - 1) < 1e-5 && Math.abs(sy - 1) < 1e-5 ? "" : `transform="matrix(${n4(s)} 0 0 ${n4(sy)} ${n(px - s * px)} ${n(py - sy * py)})"`;

export const giraEm = (deg, px, py) => (Math.abs(deg) < 1e-4 ? "" : `transform="rotate(${n4(deg)} ${n(px)} ${n(py)})"`);

/* ------------------------------------------------------------ geometria */

export const polar = (cx, cy, r, deg) => ({ x: cx + r * Math.cos(rad(deg)), y: cy + r * Math.sin(rad(deg)) });

/** arco aberto (só a linha), de a0 a a1 em graus, horário */
export function arcLine(cx, cy, r, a0, a1) {
  const A = polar(cx, cy, r, a0);
  const B = polar(cx, cy, r, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${n(A.x)} ${n(A.y)}A${n(r)} ${n(r)} 0 ${large} ${sweep} ${n(B.x)} ${n(B.y)}`;
}

/** retângulo com cantos arredondados escolhidos (tl,tr,br,bl em px) */
export function retCantos(x, y, w, h, { tl = 0, tr = 0, br = 0, bl = 0 } = {}) {
  const X = x + w;
  const Y = y + h;
  const a = (r, ex, ey) => (r > 0 ? `A${n(r)} ${n(r)} 0 0 1 ${n(ex)} ${n(ey)}` : `L${n(ex)} ${n(ey)}`);
  return `M${n(x)} ${n(y + tl)}${a(tl, x + tl, y)}H${n(X - tr)}${a(tr, X, y + tr)}V${n(Y - br)}${a(br, X - br, Y)}H${n(x + bl)}${a(bl, x, Y - bl)}Z`;
}

/** relógio pequeno (ícone): círculo + 2 ponteiros */
export function relogio(cx, cy, r, fill, { stroke = CREME, h = -60, m = 90, sw = SD } = {}) {
  const ph = polar(cx, cy, r * 0.5, h);
  const pm = polar(cx, cy, r * 0.72, m);
  return circulo(cx, cy, r, fill, sw, stroke) + `<path d="M${n(ph.x)} ${n(ph.y)}L${n(cx)} ${n(cy)}L${n(pm.x)} ${n(pm.y)}" fill="none" ${st(sw, stroke)}/>`;
}

/** ✓ (check) como caminho, cabe num quadrado de lado s centrado em (cx, cy) */
export function checkD(cx, cy, s) {
  return `M${n(cx - 0.36 * s)} ${n(cy + 0.02 * s)}L${n(cx - 0.1 * s)} ${n(cy + 0.28 * s)}L${n(cx + 0.38 * s)} ${n(cy - 0.26 * s)}`;
}

/**
 * PALETA NOTURNA do motion chapado — para o filme da Sinapse (#sinapse, a seção
 * de fundo escuro do site, `data-dark`). Compatível com o style.js do motor:
 * exporta as MESMAS chaves (FRAME, PALETTE, INK_ALPHA, STATIONS, PEOPLE_COLORS,
 * STROKE, RADIUS, GRID, CALM_ZONES, ALWAYS_VISIBLE, LAYOUT, MARK, RING, FIGURE,
 * DECOR, EASE_CURVES, EASE, DUR, STAGGER, MOTION_RULES, toFrames, cubicBezier,
 * span, lerp, clamp01, ink), com as cores trocadas e o resto reexportado igual.
 * Um filme noturno importa daqui no lugar de style.js:
 *
 *   import { PALETTE as P, STROKE, ink, inkOver, paraNoite } from "../style-noturno.js";
 *
 * DE ONDE VEM (medido no CSS do site, siteMaWall, 16/10/2026):
 *   .sinapse { background: var(--night) }   --night     #171719  (o fundo REAL da seção)
 *   .sinapse { color: var(--night-ink) }    --night-ink #f5f1eb  (o texto da seção)
 *   a seção ainda desenha por cima do fundo uma grade de 72 px em creme a 7 % (×0,66)
 *   recortada em diagonal e a marca fantasma (creme a 3,5 %): o filme NÃO repete isso.
 *
 * A REGRA: inverter a luz, manter o matiz; os acesos ficam.
 *   papel      → #171719, o fundo da seção, exato (a borda do filme some na seção)
 *   carvão     → #f5f1eb, o creme do texto da seção: TODO traço (contorno, moldura,
 *                conector) e o que era "o mais escuro" (cabelo, pneu, tela apagada)
 *   tons claros (100, 200, marfim, pedra, branco) → tons escuros do MESMO matiz: o
 *                fundo das janelas, o chão, as superfícies. Mistura do fundo com a cor
 *                da família (100 ≈ 11–17 %, 200 ≈ 22–34 %); os neutros, mornos
 *                (o "carvão quente": marfim < pedra < branco, o branco é o mais claro,
 *                como de dia é o objeto que salta).
 *   acesos (terracota #c33c18 = marca, terracota500 #e4502a = pedido, mostarda, sálvia)
 *                → os MESMOS hex do dia.
 *   escuros que pontuam (terracota900, salvia800) → o polo claro da família (pêssego e
 *                sálvia clara): continuam "o mais forte" contra o fundo, e o aceso continua
 *                mais forte que o apagado na rosca (pronto, pago).
 *   alfa do traço → paridade de contraste: o contraste da moldura (e do conector, das barras
 *                de texto) com o fundo é o MESMO do dia (moldura 0,55 → 0,42; conector
 *                0,40 → 0,29; texto 0,30 → 0,22). Creme a 0,55 no escuro pesaria 1,7× mais.
 *
 * CONTRASTE (WCAG, luminância relativa; `node art/site-motions/noturno-contraste.mjs` refaz
 * e confere tudo):
 *   traço creme × fundo            15,9 : 1   (o carvão × papel do dia: 16,1 : 1)
 *   moldura (0,42) × fundo          3,8 : 1   (dia, 0,55: 3,8 : 1)
 *   marca terracota × fundo         3,4 : 1   (≥ 3 : 1, objeto gráfico); pedido 4,7 : 1;
 *   mostarda 9,3; sálvia 6,6; terracota900 noturno 10,1; salvia800 noturno 10,6
 *   fundo das janelas (100) × fundo 1,14–1,25 : 1   (dia: 1,08–1,15) — distingue sem gritar
 *   tons 200 × fundo                1,38–1,58 : 1   (dia: 1,21–1,35)
 *   traço creme × superfícies       9,2–14,0 : 1    (o desenho dentro das janelas lê)
 *   traço creme × acesos claros     1,5–2,4 : 1  ← o contorno some sobre mostarda, sálvia e
 *     os 900/800 noturnos: é a silhueta (cor × fundo) que lê, como na ilustração noturna
 *     chapada. Detalhe interno sobre essas cores: use TRACO_SOBRE_CLARO (o próprio fundo).
 *
 * A ARTE DO DIA À NOITE: pessoa.mjs, figurantes.mjs, as janelas do login e o motor
 * importam o style.js do dia. paraNoite(svg) traduz o SVG que eles devolvem: troca cada
 * cor da paleta do dia pela noturna (e as misturas entre duas cores da paleta, como a
 * moldura com alfa já composto de inkOver ou uma cor no meio de uma transição, pela
 * mesma mistura das noturnas; com o carvão numa das pontas, pela paridade de contraste),
 * o rgba() do carvão (ink) e o stroke-/fill-opacity de traço carvão. Pura e
 * determinística (pode rodar dentro de layers(): o worker do ao vivo a executa uma vez
 * por quadro, o thread principal não vê diferença). Cor fora da paleta fica como está e
 * vai para coresDesconhecidas().
 *
 * ESM puro, sem dependências além do style.js do motor.
 */
import * as DIA from "../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

export {
  FRAME,
  STROKE,
  RADIUS,
  GRID,
  CALM_ZONES,
  ALWAYS_VISIBLE,
  LAYOUT,
  FIGURE,
  DECOR,
  EASE_CURVES,
  EASE,
  DUR,
  STAGGER,
  MOTION_RULES,
  toFrames,
  cubicBezier,
  span,
  lerp,
  clamp01,
} from "../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

/* ------------------------------------------------------------------------ */
/* Cor                                                                       */
/* ------------------------------------------------------------------------ */

/** Paleta noturna — as mesmas chaves de style.js PALETTE. */
export const PALETTE = Object.freeze({
  // fundo e neutros (o "carvão quente": superfícies mornas sobre o fundo da seção)
  papel: "#171719", // = --night do site: o fundo real de #sinapse
  marfim: "#26221f", // chão neutro, janelas grandes neutras
  pedra: "#332d29", // base apagada (segmento "pago"), detalhes neutros
  branco: "#433b36", // objetos (prato, papel, dólmã, tela): a superfície mais clara
  // traço: o creme do texto da seção
  carvao: "#f5f1eb", // = --night-ink do site: TODO traço; cabelo, pneu, tela apagada
  // terracota
  terracota900: "#f2b49c", // o polo claro da família (de dia, o escuro que pontua)
  terracota: "#c33c18", // a marca — igual ao dia
  terracota500: "#e4502a", // o pedido — igual ao dia
  terracota200: "#512419", // fundo 34 % terracota
  terracota100: "#341d19", // fundo 17 % terracota (o fundo da janela do Salão)
  // sálvia
  salvia800: "#b9cdb0", // o polo claro da família ("pago" aceso, check)
  salvia: "#8aa57f", // igual ao dia
  salvia200: "#353c34", // fundo 26 % sálvia
  salvia100: "#272b27", // fundo 14 % sálvia (o fundo da janela da Entrega)
  // mostarda
  mostarda: "#e9b23a", // igual ao dia
  mostarda200: "#453920", // fundo 22 % mostarda
  mostarda100: "#2e281d", // fundo 11 % mostarda (o fundo da janela da Cozinha)
});

/** Detalhe interno sobre as cores claras (mostarda, sálvia, terracota900/salvia800 noturnos). */
export const TRACO_SOBRE_CLARO = PALETTE.papel;

/** Alfa do traço creme com o MESMO contraste sobre o fundo que o carvão tem de dia (paridade). */
export const INK_ALPHA = Object.freeze({
  contorno: 1,
  janela: 0.42, // dia 0,55 → moldura 3,8 : 1 sobre o fundo nos dois
  conector: 0.29, // dia 0,40 → 2,5 : 1
  texto: 0.22, // dia 0,30 → 1,9 : 1 (barras que representam texto)
});

const P = PALETTE;

export const STATIONS = Object.freeze({
  salao: Object.freeze({ canto: "tl", fundo: P.terracota100, forte: P.terracota, apoio: P.terracota200 }),
  cozinha: Object.freeze({ canto: "tr", fundo: P.mostarda100, forte: P.mostarda, apoio: P.mostarda200 }),
  entrega: Object.freeze({ canto: "br", fundo: P.salvia100, forte: P.salvia, apoio: P.salvia200 }),
  caixa: Object.freeze({ canto: "bl", fundo: P.branco, forte: P.salvia800, apoio: P.pedra }),
});

export const PEOPLE_COLORS = Object.freeze({
  pele: [P.terracota200, P.mostarda, P.terracota900, P.salvia],
  cabelo: [P.carvao, P.terracota900, P.salvia800, P.mostarda],
});

export const MARK = Object.freeze({ ...DIA.MARK, color: P.terracota });

export const RING = Object.freeze({
  ...DIA.RING,
  segments: Object.freeze([
    { id: "chega", estacao: "salao", from: -170, to: -100, base: P.terracota100, aceso: P.terracota },
    { id: "cozinha", estacao: "cozinha", from: -96, to: -16, base: P.mostarda100, aceso: P.mostarda },
    { id: "pronto", estacao: "cozinha", from: -12, to: 28, base: P.terracota200, aceso: P.terracota900 },
    { id: "entregue", estacao: "entrega", from: 32, to: 112, base: P.salvia100, aceso: P.salvia },
    { id: "pago", estacao: "caixa", from: 116, to: 186, base: P.pedra, aceso: P.salvia800 },
  ]),
});

const CREME_RGB = "245, 241, 235";
/** rgba() do traço creme com o alfa noturno de um papel (janela, conector, texto). */
export const ink = (role) => `rgba(${CREME_RGB}, ${INK_ALPHA[role] ?? 1})`;

/* ------------------------------------------------------------------------ */
/* Cores e contraste (sem depender do motor)                                 */
/* ------------------------------------------------------------------------ */

const hexRgb = (h) => {
  const v = h.replace("#", "");
  const s = v.length === 3 ? v.split("").map((c) => c + c).join("") : v;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
};
const rgbHex = (c) => `#${c.map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}`;
const mixHex = (a, b, t) => {
  if (t <= 0 || a === b) return a;
  if (t >= 1) return b;
  const A = hexRgb(a);
  const B = hexRgb(b);
  return rgbHex(A.map((v, i) => v + (B[i] - v) * t));
};
const lin = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
/** Luminância relativa (WCAG). */
export const luminance = (hex) => {
  const [r, g, b] = hexRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
};
/** Razão de contraste (WCAG) entre duas cores hex. */
export const contrast = (a, b) => {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

/**
 * Alfa noturno com o mesmo contraste: o traço com alfa `a` sobre a base `baseDia`
 * (de dia, carvão sobre ela) → o alfa do creme sobre a base noturna correspondente.
 */
export function alfaNoite(a, baseDia = DIA.PALETTE.papel) {
  if (a <= 0) return 0;
  if (a >= 1) return 1;
  const baseNoite = DIA_PARA_NOITE.get(baseDia.toLowerCase()) || P.papel;
  const alvo = contrast(mixHex(baseDia, DIA.PALETTE.carvao, a), baseDia);
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 30; i++) {
    const m = (lo + hi) / 2;
    if (contrast(mixHex(baseNoite, P.carvao, m), baseNoite) < alvo) lo = m;
    else hi = m;
  }
  return (lo + hi) / 2;
}

/** O carvão com alfa, já composto sobre o fundo (o inkOver do motor, à noite e com paridade). */
export function inkOver(alpha, bg = P.papel) {
  // bg noturno → a base do dia que ele representa (para a paridade); fora da paleta, o papel
  const baseDia = NOITE_PARA_DIA.get(bg.toLowerCase()) || DIA.PALETTE.papel;
  return mixHex(bg, P.carvao, alfaNoite(alpha, baseDia));
}

/* ------------------------------------------------------------------------ */
/* paraNoite(svg): a arte do dia traduzida                                   */
/* ------------------------------------------------------------------------ */

const KEYS = Object.keys(DIA.PALETTE);
/** cor do dia (hex minúsculo) → cor da noite, por chave da paleta */
export const DIA_PARA_NOITE = new Map(KEYS.map((k) => [DIA.PALETTE[k].toLowerCase(), P[k]]));
const NOITE_PARA_DIA = new Map(KEYS.map((k) => [P[k].toLowerCase(), DIA.PALETTE[k].toLowerCase()]));
const DAY = KEYS.map((k) => ({ hex: DIA.PALETTE[k].toLowerCase(), rgb: hexRgb(DIA.PALETTE[k]) }));
const CARVAO = DIA.PALETTE.carvao.toLowerCase();
const cache = new Map();
const unknown = new Set();

/** Cor do dia (qualquer mistura de duas cores da paleta) → noite; null se não for da paleta. */
export function corNoite(hex) {
  const h = hex.toLowerCase();
  const direct = DIA_PARA_NOITE.get(h);
  if (direct) return direct;
  if (cache.has(h)) return cache.get(h);
  const c = hexRgb(h);
  let best = null;
  for (let i = 0; i < DAY.length; i++) {
    for (let j = i + 1; j < DAY.length; j++) {
      const a = DAY[i].rgb;
      const b = DAY[j].rgb;
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const t = Math.max(0, Math.min(1, ((c[0] - a[0]) * d[0] + (c[1] - a[1]) * d[1] + (c[2] - a[2]) * d[2]) / dd));
      const e = Math.hypot(a[0] + d[0] * t - c[0], a[1] + d[1] * t - c[1], a[2] + d[2] * t - c[2]);
      if (!best || e < best.e) best = { e, i, j, t };
    }
  }
  let out = null;
  if (best && best.e <= 1.5) {
    let a = DAY[best.i].hex;
    let b = DAY[best.j].hex;
    let t = best.t;
    // com o carvão numa ponta, a mistura é um traço com alfa: paridade de contraste
    if (a === CARVAO) [a, b, t] = [b, a, 1 - t];
    if (b === CARVAO) t = alfaNoite(t, a);
    out = mixHex(DIA_PARA_NOITE.get(a), DIA_PARA_NOITE.get(b), t);
  } else unknown.add(h);
  cache.set(h, out);
  return out;
}

const HEX = /#[0-9a-fA-F]{6}\b/g;
const INK_RGBA = /rgba\(\s*33\s*,\s*27\s*,\s*28\s*,\s*([\d.]+)\s*\)/g;
const TAG = /<[a-zA-Z][^>]*>/g;
const r4 = (v) => String(Math.round(v * 10000) / 10000);

/**
 * O SVG do dia na paleta da noite (ver o cabeçalho). Num filme noturno:
 *   out[at("gente")] = paraNoite(pessoa({ … }))
 * ou, de uma vez, no fim de layers(): return out.map(paraNoite).
 */
export function paraNoite(svg) {
  if (!svg) return svg;
  // 1. stroke-/fill-opacity de traço carvão: paridade (antes de trocar a cor do traço)
  let s = svg.replace(TAG, (tag) => {
    if (!tag.includes(CARVAO) && !tag.includes(CARVAO.toUpperCase())) return tag;
    return tag
      .replace(/(stroke="#211b1c"[^>]*?stroke-opacity=")([\d.]+)"/i, (_, p, v) => `${p}${r4(alfaNoite(+v))}"`)
      .replace(/(stroke-opacity=")([\d.]+)("[^>]*?stroke="#211b1c")/i, (_, p, v, q) => `${p}${r4(alfaNoite(+v))}${q}`)
      .replace(/(fill="#211b1c"[^>]*?fill-opacity=")([\d.]+)"/i, (_, p, v) => `${p}${r4(alfaNoite(+v))}"`)
      .replace(/(fill-opacity=")([\d.]+)("[^>]*?fill="#211b1c")/i, (_, p, v, q) => `${p}${r4(alfaNoite(+v))}${q}`);
  });
  // 2. rgba() do carvão (ink())
  s = s.replace(INK_RGBA, (_, a) => `rgba(${CREME_RGB}, ${r4(alfaNoite(+a))})`);
  // 3. cada cor da paleta do dia (e misturas entre duas) → a noturna
  return s.replace(HEX, (h) => corNoite(h) ?? h);
}

/** Cores que paraNoite() encontrou fora da paleta do dia (ficaram como estavam). */
export const coresDesconhecidas = () => [...unknown].sort();

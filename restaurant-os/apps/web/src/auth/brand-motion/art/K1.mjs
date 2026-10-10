/**
 * B1 — K1 · Caixa (144×192, canto BL com colchete, balcão pedra).
 * 03-storyboard-final §2.2, §4 Q11 e §9 B1. Maquininha num berço sobre o
 * balcão (tela, teclado 3×3 e as 3 teclas cancela/corrige/confirma), a mão do
 * cliente com o cartão e os 3 arcos de aproximação. Pilha de moedas de apoio.
 *
 * Camadas: chao (balcão) · objetos (maquininha, moedas) · pessoas (mão + arcos).
 * Regra: nada essencial sob o colchete BL (x 0–9 em y 88–192; y 183–192 em
 * x 0–104): a manga entra pela borda esquerda ACIMA dele (y ≈ 64–78).
 */
import { WINDOW_FILL } from "../layout-final.mjs";
import { P, C, n, OUT, DET, WIN, rect, circle, path, tube, textBars, arcLine, stagger, clamp01, mix, g } from "./kit-b.mjs";

export const id = "K1";
export const w = 144;
export const h = 192;
export const canto = "bl";
export const fundo = WINDOW_FILL.K1.fundo;

export const ESTADO = Object.freeze({ tela: "vazia", barra: 1, aprovado: 0, encosta: 0, arcos: 0, papel: 0, moedas: true });
export const PARAMS = Object.freeze({
  tela: '"vazia" | "total" (barra terracota500, q 358) | "aprovado" (barra salvia800, q 371)',
  barra: "0→1 a barra do total cresce do meio (ponto)",
  aprovado: "0→1 a barra passa de terracota500 a salvia800 (alternativa contínua a tela)",
  encosta: "0→1 a mão avança 18 px e o cartão encosta na maquininha (mover, q 358–367)",
  arcos: "0→1 os 3 arcos abrem em cascata (ponto, q 365–371) — ou [a0, a1, a2]",
  papel: "0→1 a bobina sai 10 px pelo topo ao aprovar",
  moedas: "bool — pilha de moedas no balcão",
});

export const GEO = Object.freeze({
  topo: 158, // tampo do balcão
  maq: { x: 52, y: 56, w: 54, h: 95 },
  cartao: { x0: 12, y: 46, w: 30, h: 20, curso: 18 },
});

const est = (e) => ({ ...ESTADO, ...(e || {}) });

export function chao(e) {
  const t = GEO.topo;
  return g(e, "k1.chao", rect(-4, t + 6, w + 8, h - t, P.pedra, { stroke: `stroke="none"` }) + path(`M-4 ${t + 6} H${w + 4}`, "none", WIN) + rect(-4, t, w + 8, 6, P.marfim));
}

function maquininha(e) {
  const { x, y, w: mw, h: mh } = GEO.maq;
  let s = "";
  // bobina serrilhada saindo do topo (atrás do corpo)
  const pp = 3 + 10 * clamp01(e.papel);
  const px0 = x + 22;
  const px1 = x + 44;
  let zig = `M${px0} ${y + 4} V${n(y - pp + 2)}`;
  for (let xx = px0; xx < px1 - 0.01; ) {
    const nx = Math.min(px1, xx + 3.67);
    zig += ` L${n((xx + nx) / 2)} ${n(y - pp - 1.6)} L${n(nx)} ${n(y - pp + 1)}`;
    xx = nx;
  }
  s += g(e, "k1.papel", path(`${zig} V${y + 4} Z`, P.branco, DET));
  s += g(e, "k1.berco", path(`M${x + 6} ${GEO.topo} L${x + 10} ${y + mh - 4} H${x + mw - 10} L${x + mw - 6} ${GEO.topo} Z`, P.pedra));
  s += rect(x, y, mw, mh, C, { r: 8 });
  // tela
  const sx = x + 7;
  const sy = y + 7;
  const sw = mw - 14;
  s += rect(sx, sy, sw, 27, P.salvia200, { r: 3, stroke: `stroke="none"` });
  s += textBars(sx + 5, sy + 6.5, [12], { w: 2.5 });
  let tela = textBars(sx + 5, sy + 17, [20], { w: 2.5 });
  if (e.tela !== "vazia" && e.barra > 0) {
    const ap = e.tela === "aprovado" ? 1 : clamp01(e.aprovado);
    const bw = 26 * clamp01(e.barra);
    tela = rect(sx + sw / 2 - bw / 2, sy + 13, bw, 8, mix(P.terracota500, P.salvia800, ap), { r: 4, stroke: `stroke="none"` });
  }
  s += g(e, "k1.tela", tela);
  // teclado 3×3 + cancela / corrige / confirma
  const kx = [x + 15, x + 27, x + 39];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) s += circle(kx[c], y + 45 + r * 11, 3.3, P.marfim, `stroke="none"`);
  [P.terracota, P.mostarda, P.salvia].forEach((cor, i) => (s += rect(kx[i] - 4.6, y + 76, 9.2, 5.5, cor, { r: 2.75, stroke: `stroke="none"` })));
  return g(e, "k1.maquininha", s);
}

function moedas(e) {
  if (!e.moedas) return "";
  return g(e, "k1.moedas", [113, 115, 112.5].map((x, i) => rect(x, GEO.topo - 5.2 * (i + 1), 17, 5.2, P.mostarda, { r: 2.6 })).join(""));
}

/** prateleira na parede com um vaso (apoio; preenche o alto direito sem tocar o nó) */
function prateleira(e) {
  const y = 46;
  let s = rect(104, y, 48, 5, P.marfim);
  s += path(`M112 ${y + 5} V${y + 12}`, "none", DET);
  // vaso terracota200 com 3 folhas salvia em leque
  s += path(`M122 ${y - 3} C122 ${y - 18} 112 ${y - 26} 109 ${y - 27} C109 ${y - 19} 114 ${y - 8} 122 ${y - 3} Z`, P.salvia);
  s += path(`M124 ${y - 3} C124 ${y - 20} 132 ${y - 30} 137 ${y - 31} C138 ${y - 22} 132 ${y - 9} 124 ${y - 3} Z`, P.salvia);
  s += path(`M123 ${y - 4} C121 ${y - 16} 123 ${y - 28} 125 ${y - 34} C129 ${y - 26} 127 ${y - 13} 123 ${y - 4} Z`, P.salvia800);
  s += path(`M115.5 ${y - 12} H131.5 L129.5 ${y} H117.5 Z`, P.terracota200);
  return g(e, "k1.prateleira", s);
}

export function objetos(e) {
  e = est(e);
  return prateleira(e) + maquininha(e) + moedas(e);
}

function mao(e) {
  const k = GEO.cartao;
  const cx = k.x0 + k.curso * clamp01(e.encosta);
  const cy = k.y;
  const hand = { x: cx + 2, y: cy + 15 };
  let s = "";
  // manga salvia vinda da borda esquerda + punho salvia800
  s += tube(`M-16 ${cy + 25} Q${n(cx - 16)} ${cy + 22} ${n(hand.x - 3)} ${n(hand.y + 1)}`, 10, P.salvia);
  s += tube(`M${n(hand.x - 11)} ${n(hand.y + 3)} L${n(hand.x - 5)} ${n(hand.y + 1.6)}`, 10, P.salvia800);
  // cartão: faixa carvão + barra de texto
  s += g(e, "k1.cartao", rect(cx, cy, k.w, k.h, P.mostarda, { r: 3 }) + rect(cx + 1.2, cy + 4.5, k.w - 2.4, 4, C, { stroke: `stroke="none"` }) + textBars(cx + 15, cy + 14.5, [9], { w: 2.5, alpha: 0.45 }));
  // luva segurando o canto de baixo
  s += `<ellipse cx="${n(hand.x)}" cy="${n(hand.y)}" rx="7.4" ry="6.4" fill="${P.terracota200}" ${OUT} transform="rotate(-18 ${n(hand.x)} ${n(hand.y)})"/>`;
  return g(e, "k1.mao", s);
}

function arcos(e) {
  const v = Array.isArray(e.arcos) ? e.arcos : [0, 1, 2].map((i) => stagger(e.arcos, i, 3, 0.45));
  if (!v.some((a) => a > 0)) return "";
  const k = GEO.cartao;
  const ox = k.x0 + k.curso * clamp01(e.encosta) + k.w - 4;
  const oy = k.y - 3;
  const s = [8, 13, 18]
    .map((r, i) => {
      const a = clamp01(v[i]);
      if (a <= 0) return "";
      const half = 34 * a; // o arco abre a partir do meio
      return `<path d="${arcLine(ox, oy, r, -90 - half, -90 + half)}" fill="none" ${OUT} opacity="${n(Math.min(1, a * 1.6))}"/>`;
    })
    .join("");
  return g(e, "k1.arcos", s);
}

export function pessoas(e) {
  e = est(e);
  return mao(e) + arcos(e);
}

export const camadas = Object.freeze({ chao, objetos, suspensos: () => "", pessoas, porta: () => "" });
export const render = (e) => chao(e) + objetos(e) + pessoas(e);
export default { id, w, h, canto, fundo, ESTADO, PARAMS, GEO, camadas, render };

/**
 * A COMANDA do KDS — o padrão. Todas iguais: o que muda é só o chip da origem e o
 * comprimento de algumas barras (itens diferentes). Os cinco campos da seção, de cima para
 * baixo, sempre nas mesmas linhas:
 *   origem     cabeçalho com o chip (a forma da ficha do canal, na cor dela) e o ponto de estado
 *   cliente    ícone de pessoa + barra
 *   itens      3 linhas: quadradinho de quantidade + barra
 *   pagamento  cartão + barra
 *   prazo      relógio + barra de tempo (cresce com a vaga: o laço fecha sozinho)
 * Nada legível. Coordenadas LOCAIS (0,0 = canto de cima à esquerda), 84 × 152.
 *
 * estado = {
 *   canal      salao | site | delivery | balcao
 *   novo       0..1  o cartão chega terracota-vivo (1) e esfria até o branco (0)
 *   prazo      0..1  a barra de tempo
 *   estado     cor do ponto de estado (novo terracota500, em preparo mostarda, pronto sálvia)
 *   pronto     0..1  o selo sálvia com o check (pop)
 *   linha      [5] 0..1 destaque mostarda claro de cada campo (o clímax "um só padrão")
 *   itens      [3] comprimentos das barras dos itens
 *   chip       escala do chip da origem (1; pulsa no clímax junto com a ficha do canal)
 * }
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { n, el, mixColor, clamp01 } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { chipSvg } from "./fichas.mjs";

export const W = 84;
export const H = 152;
const SD = STROKE.detalhe;
/** O destaque do clímax: 75 % do caminho entre a mostarda clara e a média (rodada da crítica: era 45 %). */
export const DESTAQUE = mixColor(P.mostarda200, P.mostarda, 0.75);
const C = P.carvao;

/** Faixas (y0, y1) de cada campo, para o destaque. */
export const CAMPOS = Object.freeze([
  [1, 26], // origem
  [28, 50], // cliente
  [52, 96], // itens
  [100, 120], // pagamento
  [121, 146], // prazo
]);

const barra = (x, y, len, cor, alfa, w = 3.2) => el("path", { d: `M${n(x)} ${n(y)}h${n(len)}`, stroke: cor, "stroke-opacity": alfa >= 1 ? null : n(alfa), "stroke-width": w, "stroke-linecap": "round" });

export function comandaSvg(e) {
  const novo = clamp01(e.novo ?? 0);
  const fill = mixColor(P.branco, P.terracota500, novo);
  const tinta = novo > 0.5 ? P.branco : C; // barras e ícones: brancos no vivo, carvão no frio
  const alfa = novo > 0.5 ? 0.9 : 0.3;
  const ic = novo > 0.5 ? P.branco : C; // traço dos ícones
  let s = el("rect", { x: 0, y: 0, width: W, height: H, rx: 4, fill, stroke: C, "stroke-width": SD });
  // destaque do clímax (por baixo do conteúdo)
  const L = e.linha || [];
  CAMPOS.forEach(([a, b], i) => {
    const k = clamp01(L[i] ?? 0);
    if (k > 0.002) s += el("rect", { x: 3, y: a + 1, width: W - 6, height: b - a - 2, rx: 2.5, fill: DESTAQUE, "fill-opacity": k < 1 ? n(k) : null });
  });
  // origem: cabeçalho pedra (o mesmo em todas), chip da origem, barra do número, ponto de estado
  s += el("path", { d: `M0.75 26V4.75a4 4 0 0 1 4 -4H${W - 4.75}a4 4 0 0 1 4 4V26Z`, fill: novo > 0.5 ? P.terracota900 : mixColor(P.pedra, P.terracota900, novo * 2) });
  if (L[0] > 0.002) s += el("path", { d: `M0.75 26V4.75a4 4 0 0 1 4 -4H${W - 4.75}a4 4 0 0 1 4 4V26Z`, fill: DESTAQUE, "fill-opacity": L[0] < 1 ? n(L[0]) : null });
  s += el("path", { d: `M0 26H${W}`, stroke: C, "stroke-width": SD });
  s += chipSvg(e.canal, 14, 13.5, 0.6 * (e.chip ?? 1));
  s += barra(29, 13.5, 28, tinta, novo > 0.5 ? 0.9 : 0.42, 3.6);
  s += el("circle", { cx: 72, cy: 13.5, r: 4, fill: e.estado || P.mostarda, stroke: C, "stroke-width": SD });
  // cliente: cabeça + ombros
  s += el("circle", { cx: 14, cy: 35.5, r: 3.6, fill: "none", stroke: ic, "stroke-width": SD });
  s += el("path", { d: "M7.5 46.5c0-4.6 2.9-6.6 6.5-6.6s6.5 2 6.5 6.6", fill: "none", stroke: ic, "stroke-width": SD, "stroke-linecap": "round" });
  s += barra(28, 39, 36, tinta, alfa);
  // itens: quantidade + barra
  const it = e.itens || [44, 32, 38];
  [60, 73, 86].forEach((y, i) => {
    s += el("rect", { x: 9.5, y: y - 4, width: 8, height: 8, rx: 1.5, fill: novo > 0.5 ? P.terracota200 : P.marfim, stroke: ic, "stroke-width": SD });
    s += barra(25, y, it[i], tinta, alfa);
  });
  // separador tracejado
  s += el("path", { d: `M8 98H${W - 8}`, stroke: ic, "stroke-opacity": novo > 0.5 ? 0.7 : 0.35, "stroke-width": SD, "stroke-dasharray": "3 3" });
  // pagamento: cartão
  s += el("rect", { x: 7.5, y: 104.5, width: 14, height: 10, rx: 1.8, fill: novo > 0.5 ? P.mostarda : P.mostarda200, stroke: ic, "stroke-width": SD });
  s += el("path", { d: "M7.5 108H21.5", stroke: ic, "stroke-width": 2 });
  s += barra(28, 109.5, 26, tinta, alfa);
  // prazo: relógio + barra de tempo
  s += el("circle", { cx: 14.5, cy: 133, r: 6, fill: novo > 0.5 ? P.terracota500 : P.branco, stroke: ic, "stroke-width": SD });
  s += el("path", { d: "M14.5 129.6V133H17.4", fill: "none", stroke: ic, "stroke-width": SD, "stroke-linecap": "round", "stroke-linejoin": "round" });
  s += el("path", { d: `M28 133H${W - 9}`, stroke: novo > 0.5 ? P.terracota200 : P.pedra, "stroke-width": 5, "stroke-linecap": "round" });
  const pz = clamp01(e.prazo ?? 0);
  if (pz > 0.01) s += el("path", { d: `M28 133H${n(28 + (W - 37) * pz)}`, stroke: novo > 0.5 ? P.branco : pz > 0.9 ? P.salvia : P.mostarda, "stroke-width": 5, "stroke-linecap": "round" });
  // pronto: selo sálvia com o check, no canto de baixo à direita
  const pr = clamp01(e.pronto ?? 0);
  if (pr > 0.002) {
    const cx = W - 13;
    const cy = H - 15;
    const r = 10 * pr;
    s += el("circle", { cx, cy, r, fill: P.salvia800, stroke: C, "stroke-width": SD });
    if (pr > 0.4) s += el("path", { d: `M${n(cx - 4.4 * pr)} ${n(cy + 0.2 * pr)}L${n(cx - 1.2 * pr)} ${n(cy + 3.4 * pr)}L${n(cx + 4.6 * pr)} ${n(cy - 3 * pr)}`, fill: "none", stroke: P.branco, "stroke-width": 2.2, "stroke-linecap": "round", "stroke-linejoin": "round" });
  }
  return s;
}

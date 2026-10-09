/**
 * A2 — S2, o mapa do salão visto de cima (192×144, fundo marfim). Quatro
 * mesas (2 redondas, 2 quadradas, em xadrez), 8 cadeiras terracota200 com o
 * encosto marcado, um vaso de planta e o ponto de status de cada mesa. A
 * mesa 2 (embaixo à direita, a mais perto do centro da marca e do recorte do
 * celular) ecoa o pedido: pedra → terracota → mostarda → salvia.
 *
 * Camadas: objetos (planta e mesas: no Q05 "as mesas crescem do centro",
 *   uma a uma com a ordem de MESAS). Sem chão.
 * Estado:
 *   status        cor do ponto da mesa 2 (P.pedra no repouso)
 *   statusEscala  1 parado; o "clique" do ponto (ponto: 1 → 1,15 → 1)
 *   mesas         0–1 por mesa [m1, m2, m3, m4] (escala de entrada; padrão 1)
 *   idPrefix
 */
import { PALETTE as P } from "../style.js";
import { C, SW, SD, n, st, grupo, caixa, circulo } from "./util.mjs";

export const id = "S2";
export const w = 192;
export const h = 144;

export const ESTADO = Object.freeze({ status: P.pedra, statusEscala: 1, mesas: [1, 1, 1, 1] });
export const PARAMS = Object.freeze({
  status: "cor do ponto da mesa 2 (pedra | terracota | mostarda | salvia)",
  statusEscala: "escala do ponto da mesa 2 (clique)",
  mesas: "[0–1]×4: entrada de cada mesa crescendo do centro",
});

/** mesas: centro, forma; a de índice 1 é a "mesa 2" */
export const MESAS = Object.freeze([
  { id: "m1", x: 50, y: 44, forma: "redonda" },
  { id: "m2", x: 142, y: 102, forma: "redonda" }, // a mesa do pedido
  { id: "m3", x: 142, y: 44, forma: "quadrada" },
  { id: "m4", x: 50, y: 102, forma: "quadrada" },
]);

const est = (e) => ({ ...ESTADO, ...(e || {}) });

// Revisão 09/10: a 0,66 o mapa virava confete. Mesas maiores (r 19), cadeira
// num bloco só sem o encosto riscado, ponto de status maior — cada mesa lê como
// UM ícone no tamanho do painel.
function cadeiraTopo(cx, cy) {
  return caixa(cx - 6.5, cy - 9, 13, 18, P.terracota200, { r: 4, sw: SD });
}

function mesa(m, cor, escala, statusEscala) {
  let s = cadeiraTopo(m.x - 27, m.y) + cadeiraTopo(m.x + 27, m.y);
  s += m.forma === "redonda" ? circulo(m.x, m.y, 19, P.branco) : caixa(m.x - 18, m.y - 18, 36, 36, P.branco, { r: 3 });
  const r = 6.5 * statusEscala;
  s += circulo(m.x, m.y, r, cor, SD);
  return escala >= 0.999 ? s : `<g transform="translate(${m.x} ${m.y}) scale(${n(Math.max(0.001, escala))}) translate(${-m.x} ${-m.y})">${s}</g>`;
}

function planta(cx, cy) {
  // vaso visto de cima: 6 folhas sálvia em volta de um miolo salvia800
  let s = circulo(cx, cy, 9, P.terracota900);
  for (let i = 0; i < 6; i++) {
    const a = i * 60 + 15;
    s += `<ellipse cx="${n(cx + 6 * Math.cos((a * Math.PI) / 180))}" cy="${n(cy + 6 * Math.sin((a * Math.PI) / 180))}" rx="6" ry="3.2" transform="rotate(${a} ${n(cx + 6 * Math.cos((a * Math.PI) / 180))} ${n(cy + 6 * Math.sin((a * Math.PI) / 180))})" fill="${P.salvia}" ${st(SD)}/>`;
  }
  s += circulo(cx, cy, 3, P.salvia800, SD);
  return s;
}

export function objetos(e) {
  e = est(e);
  let s = grupo(e, "s2.planta", planta(96, 73));
  MESAS.forEach((m, i) => {
    const cor = i === 1 ? e.status : P.pedra;
    const sc = (e.mesas && e.mesas[i]) ?? 1;
    s += grupo(e, i === 1 ? "s2.mesa2" : `s2.${m.id}`, mesa(m, cor, sc, i === 1 ? e.statusEscala : 1));
  });
  return grupo(e, "s2.objetos", s);
}

export const camadas = Object.freeze({ chao: () => "", objetos, suspensos: () => "", pessoas: () => "", porta: () => "" });
export const render = (e) => objetos(e);
export default { id, w, h, ESTADO, PARAMS, MESAS, camadas, render };

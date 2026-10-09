/**
 * B4 — E2 ◆ porta da Entrega (96×144, fundo salvia200). Revisão 09/10: o
 * braço solto (tubo rosa que subia da borda) virou um BUSTO da cliente em
 * casa, segurando o celular com a luva por cima — o "busto maior dentro de
 * uma janela" da referência. O celular recebe dois avisos:
 *   CHEGA     o pedido sai do app: um cartão terracota-vivo sobe na tela e
 *             esfria (o pedido também chega pelo celular, não só pela mesa)
 *   ENTREGUE  o aviso de "chegou" desce do topo, com o ponto que esfria para salvia
 *
 * Camada: porta (busto + celular; sobem juntos da borda de baixo).
 */
import { WINDOW_FILL } from "../layout-final.mjs";
import { P, C, n, rect, textBars, clamp01, mix, g, pid } from "./kit-b.mjs";
import { pessoa } from "./pessoa.mjs";

export const id = "E2";
export const w = 96;
export const h = 144;
export const canto = null;
export const fundo = WINDOW_FILL.E2.fundo;

export const ESTADO = Object.freeze({ envio: 0, envioFrio: 0, notif: 0, notifFrio: 0 });
export const PARAMS = Object.freeze({
  envio: "0→1 o cartão do pedido sobe na tela (CHEGA: o pedido sai do app)",
  envioFrio: "0 terracota500 → 1 salvia200",
  notif: "0→1 o aviso de entrega desce do topo da tela (ENTREGUE)",
  notifFrio: "0 ponto terracota500 → 1 salvia",
});

const H = 25;
// revisão 09/10 b: o busto andou 14 px para a direita (o nó de porta da Entrega, no meio da
// borda esquerda, cobria o ombro e o cotovelo); cabelo e braço de trás ficam ≥ 8 px do nó
const X = 44; // eixo do corpo
const BASE = 232; // a janela corta no quadril
export const GEO = Object.freeze({ corpo: { x: 57, y: 58, w: 32, h: 56 }, tela: { x: 61, y: 65, w: 24, h: 42 }, mao: { x: 62, y: 103 } });

const est = (e) => ({ ...ESTADO, ...(e || {}) });

function celular(e) {
  const { corpo: b, tela: t } = GEO;
  let s = rect(b.x, b.y, b.w, b.h, C, { r: 6 });
  s += rect(t.x, t.y, t.w, t.h, P.branco, { r: 3, stroke: `stroke="none"` });
  s += rect(b.x + b.w / 2 - 5, t.y + 2, 10, 2.5, C, { r: 1.25, stroke: `stroke="none"` });
  // tela do app: 2 barras no alto
  s += textBars(t.x + 4, t.y + 9, [14, 9], { w: 2.4, gap: 5.5 });
  const clip = pid(e, "e2-tela");
  let inner = "";
  const ke = clamp01(e.envio);
  if (ke > 0) {
    // CHEGA: cartão do pedido sobe da base da tela e esfria
    const dy = 26 * (1 - ke);
    const cor = mix(P.terracota500, P.salvia200, e.envioFrio);
    inner += g(e, "e2.envio", rect(t.x + 2.5, t.y + 26 + dy, t.w - 5, 13, cor, { r: 2.5, stroke: `stroke="${C}" stroke-width="1.5"` }) + `<circle cx="${n(t.x + 8)}" cy="${n(t.y + 32.5 + dy)}" r="2.2" fill="${P.branco}"/>` + textBars(t.x + 12.5, t.y + 30.5 + dy, [8, 5], { w: 2, gap: 4, color: e.envioFrio > 0.5 ? C : P.branco, alpha: e.envioFrio > 0.5 ? 0.3 : 0.95 }));
  }
  const k = clamp01(e.notif);
  if (k > 0) {
    // ENTREGUE: aviso desce do topo da tela, por cima de tudo
    const dy = -24 * (1 - k);
    const cor = mix(P.terracota500, P.salvia, e.notifFrio);
    inner += g(e, "e2.notif", rect(t.x + 2, t.y + 5 + dy, t.w - 4, 15, P.branco, { r: 2.5 }) + `<circle cx="${n(t.x + 8.5)}" cy="${n(t.y + 12.5 + dy)}" r="3.2" fill="${cor}"/>` + textBars(t.x + 14, t.y + 10.5 + dy, [8, 5], { w: 2, gap: 4 }));
  }
  if (inner) s += `<clipPath id="${clip}"><rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="3"/></clipPath><g clip-path="url(#${clip})">${inner}</g>`;
  return g(e, "e2.celular", s);
}

export function porta(e) {
  e = est(e);
  // a luva segura o celular pela lateral (desenhada por cima do aparelho)
  const body = pessoa({
    x: X,
    base: BASE,
    H,
    lado: 1,
    cores: { pele: P.terracota900, cabelo: C, camisa: P.mostarda, calca: C, manga: "longa", gola: "camiseta", cabeloEstilo: "longo" },
    pose: { tipo: "emPe", frente: { alvo: GEO.mao }, tras: { a1: -4, a2: 16 }, inclinaCabeca: 6 },
    segura: { frente: () => `<g transform="translate(${-X} 0)">${celular(e)}</g>` },
    maoSobreObjeto: true,
    estado: e,
    id: "e2.cliente",
  });
  return body;
}

export const camadas = Object.freeze({ chao: () => "", objetos: () => "", suspensos: () => "", pessoas: () => "", porta });
export const render = (e) => porta(e);
export default { id, w, h, canto, fundo, ESTADO, PARAMS, GEO, camadas, render };

/**
 * A4 — C1, a tela da cozinha / KDS (192×144, fundo mostarda100). Monitor
 * carvão pendurado num suporte de teto, sobre a bancada mostarda200 (o nó
 * de porta fica no meio da borda de baixo: nada pousa ali). Três colunas: dois
 * cartões brancos (faixa de status + 3 barras + barra de tempo) e uma vaga
 * tracejada. O pedido chega como cartão terracota-vivo que sobe na vaga
 * (Q08), esfria para salvia200 e sai por cima quando vai para o passe (Q09).
 *
 * Camadas: chao (prateleira), objetos (monitor, cartões e o novo, recortados
 *   pela tela).
 * Estado:
 *   novo      0 abaixo da tela → 1 na vaga (sobe mascarado)
 *   novoFrio  0 terracota500 → 1 salvia200
 *   novoSai   0 na vaga → 1 saiu por cima (mascarado)
 *   tempo     0–1 progresso das barras de tempo dos 2 cartões (micro-laço)
 *   idPrefix
 */
import { PALETTE as P, ink, STROKE, INK_ALPHA } from "../style.js";
import { C, SW, SD, n, st, grupo, caixa, circulo, barras, mix } from "./util.mjs";

export const id = "C1";
export const w = 192;
export const h = 144;

export const ESTADO = Object.freeze({ novo: 0, novoFrio: 0, novoSai: 0, tempo: 0, prateleira: 1, aoVivo: 1 });
export const PARAMS = Object.freeze({
  novo: "0 abaixo → 1 na vaga (sobe mascarado pela tela)",
  novoFrio: "0 terracota500 → 1 salvia200",
  novoSai: "0 na vaga → 1 fora por cima (vai para o passe)",
  tempo: "0–1 barras de tempo dos cartões (cresce)",
  prateleira: "0→1 a prateleira cresce da esquerda como barra (entrada do Q05)",
  aoVivo: "0–1 opacidade do indicador ao vivo do KDS (pisca devagar no repouso)",
});

export const GEO = Object.freeze({
  monitor: { x: 22, y: 10, w: 148, h: 98 },
  tela: { x: 28, y: 16, w: 136, h: 86 },
  colunas: [31, 77, 123],
  colY: 32,
  colW: 38,
  colH: 64,
  prateleira: 128,
});

const est = (e) => ({ ...ESTADO, ...(e || {}) });

function cartao(x, y, faixa, prog, corBarra) {
  const { colW: cw, colH: ch } = GEO;
  let s = caixa(x, y, cw, ch, P.branco, { r: 2.5, sw: SD });
  s += `<path d="M${n(x + 0.75)} ${n(y + 11)}V${n(y + 3)}a2.25 2.25 0 0 1 2.25 -2.25H${n(x + cw - 3)}a2.25 2.25 0 0 1 2.25 2.25V${n(y + 11)}Z" fill="${faixa}"/>`;
  s += `<path d="M${n(x)} ${n(y + 11)}H${n(x + cw)}" stroke="${C}" stroke-width="${SD}"/>`;
  s += barras(x + 6, y + 20, 3, 26, { gap: 7, esp: 3 });
  // barra de tempo
  s += `<path d="M${n(x + 6)} ${n(y + ch - 9)}H${n(x + cw - 6)}" stroke="${P.pedra}" stroke-width="4" stroke-linecap="round"/>`;
  s += `<path d="M${n(x + 6)} ${n(y + ch - 9)}H${n(x + 6 + (cw - 12) * prog)}" stroke="${corBarra}" stroke-width="4" stroke-linecap="round"/>`;
  return s;
}

/** o cartão do pedido em formato de coluna (vivo → frio) */
function cartaoNovo(x, y, frio) {
  const { colW: cw, colH: ch } = GEO;
  let s = caixa(x, y, cw, ch, mix(P.terracota500, P.salvia200, frio), { r: 2.5, sw: SD });
  s += `<path d="M${n(x)} ${n(y + 11)}H${n(x + cw)}" stroke="${C}" stroke-width="${SD}"/>`;
  s += circulo(x + 8, y + 5.6, 2.4, P.branco, 0);
  s += barras(x + 6, y + 20, 3, 26, { cor: P.branco, alfa: 1 - frio, gap: 7, esp: 3 });
  if (frio > 0) s += barras(x + 6, y + 20, 3, 26, { alfa: INK_ALPHA.texto * frio, gap: 7, esp: 3 });
  s += `<path d="M${n(x + 6)} ${n(y + ch - 9)}H${n(x + cw - 6)}" stroke="${P.branco}" stroke-opacity="${n(0.55 * (1 - frio))}" stroke-width="4" stroke-linecap="round"/>`;
  return s;
}

export function chao(e) {
  e = est(e);
  const y = GEO.prateleira;
  const k = Math.max(0, Math.min(1, e.prateleira));
  if (k <= 0) return "";
  return grupo(e, "c1.prateleira", `<rect x="-2" y="${y}" width="${n((w + 4) * k)}" height="${h - y + 2}" fill="${P.mostarda200}" stroke="${ink("janela")}" stroke-width="${STROKE.janela}"/>`);
}

export function objetos(e) {
  e = est(e);
  const { monitor: m, tela: t, colunas, colY, colW, colH } = GEO;
  const clip = `${e.idPrefix || ""}c1-tela`;
  let s = "";
  // suporte de teto (revisão 09/10 b): o KDS pende do alto, sobre o passe. A haste com pé
  // de antes pousava exatamente onde fica o nó de porta da Cozinha (meio da borda de baixo).
  s += caixa(m.x + m.w / 2 - 4, -4, 8, m.y + 6, C, { sw: 0 });
  s += caixa(m.x + m.w / 2 - 15, -4, 30, 5, C, { r: 1.5, sw: 0 });
  // monitor
  s += caixa(m.x, m.y, m.w, m.h, C, { r: 8 });
  s += `<clipPath id="${clip}"><rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="3"/></clipPath>`;
  // cabeçalho do KDS: barra + indicador ao vivo
  s += barras(t.x + 4, t.y + 7, 1, 30, { cor: P.branco, alfa: 0.35, esp: 3 });
  s += `<circle cx="${n(t.x + t.w - 8)}" cy="${n(t.y + 7)}" r="2.6" fill="${P.mostarda}"${e.aoVivo < 1 ? ` fill-opacity="${n(e.aoVivo)}"` : ""}/>`;
  // 2 cartões + vaga
  const tp = e.tempo;
  s += cartao(colunas[0], colY, P.salvia, Math.min(1, 0.78 + 0.22 * tp), P.salvia);
  s += cartao(colunas[1], colY, P.mostarda, 0.38 + 0.3 * tp, P.mostarda);
  s += `<rect x="${colunas[2]}" y="${colY}" width="${colW}" height="${colH}" rx="2.5" fill="none" stroke="${P.branco}" stroke-opacity=".35" stroke-width="${SD}" stroke-dasharray="4 4"/>`;
  // o pedido: sobe de baixo para a vaga e sai por cima (recortado pela tela)
  if (e.novo > 0 && e.novoSai < 1) {
    const yIn = t.y + t.h + 4;
    const y = colY + (1 - e.novo) * (yIn - colY) - e.novoSai * (colY + colH - t.y + 4);
    s += `<g clip-path="url(#${clip})">${grupo(e, "c1.novo", cartaoNovo(colunas[2], y, e.novoFrio))}</g>`;
  }
  return grupo(e, "c1.kds", s);
}

export const camadas = Object.freeze({ chao, objetos, suspensos: () => "", pessoas: () => "", porta: () => "" });
export const render = (e) => chao(e) + objetos(e);
export default { id, w, h, ESTADO, PARAMS, GEO, camadas, render };

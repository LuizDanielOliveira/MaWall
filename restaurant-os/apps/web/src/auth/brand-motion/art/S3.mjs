/**
 * A3 — S3 ◆ porta do Salão (96×96, fundo branco): o tablet do garçom. É por
 * aqui que o pedido entra (Q07): o cartão terracota-vivo desce para dentro
 * da tela e depois esfria para salvia200. Ícone chapado e grande (o tablet
 * ocupa ~69 % da porta) para ler a ~63 px na tela de 1440×900.
 *
 * Camada: porta (tablet + vaga + cartão, recortado pela tela).
 * Estado:
 *   cartao      0 fora (acima da tela) → 1 no lugar
 *   cartaoFrio  0 terracota500 (novo) → 1 salvia200 (atendido)
 *   idPrefix    também nomeia o clipPath da tela (ids únicos por cópia)
 */
import { PALETTE as P, INK_ALPHA } from "../style.js";
import { C, SW, SD, n, st, grupo, caixa, circulo, barras, mix, idAttr, cuboChapado } from "./util.mjs";

export const id = "S3";
export const w = 96;
export const h = 96;

export const ESTADO = Object.freeze({ cartao: 0, cartaoFrio: 0 });
export const PARAMS = Object.freeze({
  cartao: "0 fora (acima) → 1 na vaga; desce mascarado pela tela",
  cartaoFrio: "0 terracota500 → 1 salvia200",
});

export const GEO = Object.freeze({
  corpo: { x: 22, y: 14, w: 52, h: 68 },
  tela: { x: 27, y: 21, w: 42, h: 54 },
  vaga: { x: 31, y: 25, w: 34, h: 20 },
});

const est = (e) => ({ ...ESTADO, ...(e || {}) });

/** o cartão do pedido (também usado pelo C1 em escala maior) */
export function cartaoSvg(x, y, cw, ch, frio) {
  const fill = mix(P.terracota500, P.salvia200, frio);
  let s = caixa(x, y, cw, ch, fill, { r: 2.5, sw: SD });
  // ponto (a mesa) + 2 barras: brancas no cartão vivo, carvão 30 % no frio
  const dot = circulo(x + 7, y + ch / 2, 3, P.branco, SD);
  const wb = barras(x + 14, y + ch / 2 - 3.5, 2, cw - 19, { cor: P.branco, alfa: 1 - frio, gap: 7, esp: 3 });
  const cb = frio > 0 ? barras(x + 14, y + ch / 2 - 3.5, 2, cw - 19, { alfa: INK_ALPHA.texto * frio, gap: 7, esp: 3 }) : "";
  return s + dot + wb + cb;
}

/**
 * Revisão 09/10: a porta do Salão também entra rolando como cubo chapado (o
 * painel elogiou o giro de C3/K2 e pediu mais um lugar): `entra` 0 → 1 vai
 * da face vazia (branca) para o tablet.
 */
export function porta(e) {
  e = est(e);
  const u = e.entra ?? 1;
  if (u < 1) return grupo(e, "s3.cubo", cuboChapado(w, h, Math.max(0, u), { faceSai: null, faceEntra: () => tablet(e), fundoSai: P.branco, fundoEntra: P.branco }));
  return tablet(e);
}

function tablet(e) {
  const { corpo: b, tela: t, vaga: v } = GEO;
  const clip = `${e.idPrefix || ""}s3-tela`;
  let s = caixa(b.x, b.y, b.w, b.h, C, { r: 8 });
  s += circulo(b.x + b.w / 2, b.y + 3.6, 1.2, P.salvia200, 0);
  s += `<clipPath id="${clip}"><rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="3"/></clipPath>`;
  s += `<rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="3" fill="${P.salvia200}"/>`;
  // vaga tracejada + 2 barras de "texto" embaixo
  s += `<rect x="${v.x}" y="${v.y}" width="${v.w}" height="${v.h}" rx="2.5" fill="none" stroke="${C}" stroke-opacity=".28" stroke-width="${SD}" stroke-dasharray="3 3"/>`;
  s += barras(t.x + 6, v.y + v.h + 11, 2, 26, { gap: 8, esp: 3.4 });
  // o cartão desce de cima (fora da tela) até a vaga
  if (e.cartao > 0) {
    const y = v.y - (1 - e.cartao) * (v.h + 8);
    s += `<g clip-path="url(#${clip})">${grupo(e, "s3.cartao", cartaoSvg(v.x, y, v.w, v.h, e.cartaoFrio))}</g>`;
  }
  return grupo(e, "s3.tablet", s);
}

export const camadas = Object.freeze({ chao: () => "", objetos: () => "", suspensos: () => "", pessoas: () => "", porta });
export const render = (e) => porta(e);
export default { id, w, h, ESTADO, PARAMS, GEO, camadas, render };

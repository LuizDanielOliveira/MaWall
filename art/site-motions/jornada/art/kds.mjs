/**
 * KDS — a tela da cozinha (252 × 240, fundo mostarda100, bancada mostarda200). "Um pedido. Três
 * praças. Um só ritmo." Três colunas, cada uma com a cor da sua praça no cabeçalho: GRELHA
 * (terracota900), FRITADEIRA (mostarda) e BAR (sálvia), com um cartão de outro pedido embaixo. O
 * #128 sobe inteiro no meio da tela e SE DIVIDE em três: cada pedaço desliza para a sua coluna e
 * enche a barra de tempo no ritmo da praça (bar primeiro, depois fritadeira, por último grelha);
 * pronto, vira sálvia com ✓. Com os três prontos, saem juntos pela direita, para o passe.
 *
 * Estado (e.ctx = recortes da camada):
 *   chega    0 → 1 o cartão inteiro sobe por baixo da tela até o meio
 *   divide   0 → 1 os três pedaços vão para as colunas
 *   tempo    [g, f, b] 0..1 o tempo de cada praça (1 = pronto)
 *   sai      0 → 1 os três saem pela direita
 *   aoVivo   0–1 opacidade do indicador "ao vivo" (pisca só com a estação ativa)
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { C, SD, n, st, caixa, barras, clamp01, lerp } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";

export const w = 252;
export const h = 240;
export const fundo = P.mostarda100;

export const GEO = Object.freeze({
  monitor: { x: 24, y: 18, w: 204, h: 160 },
  tela: { x: 31, y: 25, w: 190, h: 146 },
  colunas: [38, 98, 158],
  colW: 56,
  slotY: 50,
  slotH: 58,
  ghostY: 116,
  bancada: 200,
});
export const PRACAS = Object.freeze([
  { id: "grelha", cor: P.terracota900 },
  { id: "fritadeira", cor: P.mostarda },
  { id: "bar", cor: P.salvia },
]);

function ghost(x, y) {
  const { colW: cw } = GEO;
  let s = caixa(x, y, cw, 48, P.branco, { r: 3, sw: SD });
  s += barras(x + 7, y + 12, 3, 38, { gap: 9, esp: 3.5 });
  return s;
}

/** um pedaço do #128 (vivo → sálvia com ✓ quando a praça termina) */
function pedaco(x, y, cw, ch, t) {
  const pronto = t >= 1;
  const cor = pronto ? P.salvia : P.terracota500;
  let s = caixa(x, y, cw, ch, cor, { r: 3, sw: SD });
  s += `<circle cx="${n(x + 9)}" cy="${n(y + 9)}" r="2.8" fill="${P.branco}"/>`;
  s += barras(x + 15, y + 9, 1, cw - 24, { cor: P.branco, alfa: 0.95, esp: 3 });
  s += barras(x + 7, y + 21, 1, cw - 18, { cor: P.branco, alfa: 0.95, esp: 3 });
  if (!pronto) {
    // barra de tempo: trilho claro e o tempo que já passou em branco
    s += `<path d="M${n(x + 7)} ${n(y + ch - 11)}H${n(x + cw - 7)}" stroke="${P.branco}" stroke-opacity=".38" stroke-width="5" stroke-linecap="round"/>`;
    if (t > 0.01) s += `<path d="M${n(x + 7)} ${n(y + ch - 11)}H${n(x + 7 + (cw - 14) * t)}" stroke="${P.branco}" stroke-width="5" stroke-linecap="round"/>`;
  } else {
    const cx = x + cw / 2;
    const cy = y + ch - 13;
    s += `<path d="M${n(cx - 6)} ${n(cy)}L${n(cx - 1.5)} ${n(cy + 4.5)}L${n(cx + 7)} ${n(cy - 4.5)}" fill="none" stroke="${P.branco}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
  }
  return s;
}

export function chao() {
  const y = GEO.bancada;
  let s = `<rect x="-2" y="${y}" width="${w + 4}" height="${h - y + 2}" fill="${P.mostarda200}"/><path d="M-2 ${y}H${w + 2}" stroke="${inkOver(0.55, P.mostarda200)}" stroke-width="${STROKE.janela}"/>`;
  for (let i = 0; i < 3; i++) s += caixa(30, y - 8 - i * 6.5, 44, 6.5, P.branco, { r: 3.25, sw: SD });
  s += `<path d="M200 ${y - 30}L196 ${y - 46}M206 ${y - 30}L209 ${y - 48}M212 ${y - 30}L219 ${y - 42}" fill="none" ${st(SD)}/>`;
  s += caixa(194, y - 31, 24, 31, P.salvia, { r: 3 });
  return s;
}

export function objetos(e) {
  const { monitor: m, tela: t, colunas, colW, slotY, slotH, ghostY } = GEO;
  let s = caixa(m.x + m.w / 2 - 5, -4, 10, m.y + 6, C, { sw: 0 });
  s += caixa(m.x + m.w / 2 - 20, -4, 40, 6, C, { r: 1.5, sw: 0 });
  s += caixa(m.x, m.y, m.w, m.h, C, { r: 9 });
  s += barras(t.x + 7, t.y + 9, 1, 44, { cor: P.branco, alfa: 0.35, esp: 3.5 });
  s += `<circle cx="${n(t.x + t.w - 11)}" cy="${n(t.y + 9)}" r="3.6" fill="${P.mostarda}"${e.aoVivo < 1 ? ` fill-opacity="${n(e.aoVivo)}"` : ""}/>`;
  PRACAS.forEach((p, i) => {
    const x = colunas[i];
    s += `<path d="M${x} ${slotY - 8}H${x + colW}" stroke="${p.cor}" stroke-width="5" stroke-linecap="round"/>`;
    s += `<rect x="${x}" y="${slotY}" width="${colW}" height="${slotH}" rx="3" fill="none" stroke="${P.branco}" stroke-opacity=".3" stroke-width="${SD}" stroke-dasharray="4 4"/>`;
    s += ghost(x, ghostY);
  });
  const chega = clamp01(e.chega || 0);
  const divide = clamp01(e.divide || 0);
  const sai = clamp01(e.sai || 0);
  if (chega > 0 && sai < 1) {
    const k = e.ctx.clip(`<rect x="${t.x}" y="${t.y}" width="${t.w}" height="${t.h}" rx="3"/>`);
    let card = "";
    const tempo = e.tempo || [0, 0, 0];
    if (divide <= 0) {
      // o cartão inteiro (o #128) sobe por baixo da tela até o meio
      const cw = 116;
      const ch = slotH;
      const x = t.x + t.w / 2 - cw / 2;
      const y = lerp(t.y + t.h + 6, slotY, chega);
      card = caixa(x, y, cw, ch, P.terracota500, { r: 3, sw: SD }) + `<circle cx="${n(x + 10)}" cy="${n(y + 10)}" r="3" fill="${P.branco}"/>` + barras(x + 18, y + 10, 1, 46, { cor: P.branco, alfa: 0.95, esp: 3.5 }) + barras(x + 9, y + 24, 3, 96, { cor: P.branco, alfa: 0.95, esp: 3.5, gap: 9, ultimo: 0.55 });
    } else {
      const cx0 = t.x + t.w / 2 - colW / 2;
      PRACAS.forEach((p, i) => {
        const x = lerp(cx0, colunas[i], divide) + sai * (t.w + 10);
        card += pedaco(x, slotY, colW, slotH, tempo[i]);
      });
    }
    s += `<g clip-path="${k}">${card}</g>`;
  }
  return s;
}


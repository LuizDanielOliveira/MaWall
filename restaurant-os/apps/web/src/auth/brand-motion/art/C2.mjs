/**
 * A5 — C2, a cena da Cozinha (192×240, canto TR com o arco r 48 e o
 * colchete). Elevação com chão mostarda200: cozinheiro(a) de dólmã, touca e
 * avental terracota, frigideira na mão sobre a boca acesa; fogão marfim com
 * forno, botões e 2 bocas; panela sálvia com tampa e vapor; coifa marfim
 * pendurada pelo duto (x 56–140, fora do arco e do colchete).
 *
 * Camadas: chao, objetos (fogão, panela, chama, vapor), suspensos (coifa),
 *   pessoas (cozinheiro com a frigideira).
 * Estado (micro-laços só quando a estação está ativa, 03 §1.6):
 *   frigideira  0 parada → 1 erguida 6 px e inclinada 8°
 *   pulo        0–1 arco da comida (padrão: segue a frigideira)
 *   chama       0 apagada → 1 acesa (escala vertical)
 *   chamaForma  0 | 1 (alterna a cada 4 quadros)
 *   vapor       fase 0–1 (período 0,6 s); vaporLiga 0–1 (opacidade)
 *   idPrefix
 */
import { PALETTE as P, ink, STROKE } from "../style.js";
import { WINDOW_FILL } from "../layout-final.mjs";
import { C, SW, SD, n, st, grupo, caixa, circulo, lerp, clamp01, tubo } from "./util.mjs";
import { pessoa, ELENCO, OBJETOS } from "./pessoa.mjs";

export const id = "C2";
export const w = 192;
export const h = 240;
export const CHAO = 38;
const G = h - CHAO; // 202

export const ESTADO = Object.freeze({ frigideira: 0, pulo: null, chama: 1, chamaForma: 0, vapor: 0.35, vaporLiga: 1 });
export const PARAMS = Object.freeze({
  frigideira: "0 → 1: sobe 6 px e inclina 8° (o animador faz 0 → 1 → 0)",
  pulo: "0–1 arco da comida (null = segue a frigideira); no lance 0→1→0 passe o progresso total",
  chama: "0 apagada → 1 acesa",
  chamaForma: "0 | 1 (alterna a cada 4 q)",
  vapor: "fase 0–1 do laço de vapor (período 0,6 s)",
  vaporLiga: "0–1 opacidade do vapor (liga/apaga)",
});

export const GEO = Object.freeze({
  cozinheiro: { x: 44, base: 224, H: 20 },
  fogao: { x: 80, y: 154, w: 108, base: 212 },
  boca1: 108,
  boca2: 160,
  grade: 146, // topo da grade das bocas
  coifa: { x0: 56, x1: 140, duto: [70, 86] },
  pulso: { x: 77.5, y: 127.5 }, // mão no cabo da frigideira
});

const est = (e) => ({ ...ESTADO, ...(e || {}) });

export function chao(e) {
  e = est(e);
  return grupo(e, "c2.chao", `<rect x="0" y="${G}" width="${w}" height="${CHAO}" fill="${WINDOW_FILL.C2.chao}" stroke="${ink("janela")}" stroke-width="${STROKE.janela}"/>`);
}

function chamaSvg(cx, yb, forma, k) {
  if (k <= 0.01) return "";
  // 3 línguas; a forma 1 inverte a altura das laterais
  const hs = forma ? [9, 12, 7] : [7, 12, 9];
  const xs = [-5, 0, 5];
  let s = "";
  const pts = xs.map((dx, i) => ({ x: cx + dx, h: hs[i] * k }));
  const d = `M${n(cx - 8)} ${n(yb)}` +
    pts.map((p, i) => {
      const left = p.x - 3;
      const right = p.x + 3;
      return `${i === 0 ? `Q${n(left - 1)} ${n(yb - p.h * 0.5)} ` : `Q${n(left)} ${n(yb - p.h * 0.35)} `}${n(p.x)} ${n(yb - p.h)}Q${n(right)} ${n(yb - p.h * 0.45)} ${n(i === 2 ? cx + 8 : right + 0.5)} ${n(i === 2 ? yb : yb - p.h * 0.2)}`;
    }).join("") + "Z";
  s += `<path d="${d}" fill="${P.mostarda}" ${st(SD)}/>`;
  s += `<path d="M${n(cx - 2.6)} ${n(yb)}Q${n(cx - 2.4)} ${n(yb - 4 * k)} ${n(cx)} ${n(yb - 6.5 * k)}Q${n(cx + 2.4)} ${n(yb - 4 * k)} ${n(cx + 2.6)} ${n(yb)}Z" fill="${P.mostarda200}"/>`;
  return s;
}

function vaporSvg(cx, yb, fase, liga) {
  if (liga <= 0.01) return "";
  let s = "";
  [-7, 0, 7].forEach((dx, i) => {
    const f = (fase + i / 3) % 1;
    // desenha na 1ª metade, apaga na 2ª; sobe 6 px no ciclo
    const a = f < 0.5 ? 0 : (f - 0.5) / 0.5;
    const b = f < 0.5 ? f / 0.5 : 1;
    if (b - a < 0.18) return; // resto curto vira cisco: some antes
    const y = yb - f * 6 - (i === 1 ? 3 : 0);
    const x = cx + dx;
    // S suave de 20 px (amplitude ±3,75), desenha de baixo para cima
    s += `<path d="M${n(x)} ${n(y)}c-5 -2.5 -5 -7.5 0 -10s5 -7.5 0 -10" pathLength="1" stroke-dasharray="${n(b - a)} 2" stroke-dashoffset="${n(-a)}" fill="none" ${st(SW)} stroke-opacity="${n(liga * (f < 0.5 ? 1 : 1 - 0.75 * a))}"/>`;
  });
  return s;
}

function grade(cx) {
  const y = GEO.grade;
  return caixa(cx - 17, y, 34, 4, C, { r: 1.5, sw: 0 }) + [-12, 0, 12].map((dx) => caixa(cx + dx - 1.5, y - 3, 3, 4, C, { sw: 0 })).join("");
}

export function objetos(e) {
  e = est(e);
  const f = GEO.fogao;
  let fog = "";
  // corpo do fogão: tampo carvão fino, frente marfim, botões e forno
  fog += caixa(f.x, f.y, f.w, f.base - f.y, P.marfim);
  fog += caixa(f.x - 2, f.y - 4, f.w + 4, 6, C, { r: 1.5, sw: 0 });
  fog += [92, 102, 166, 176].map((x) => circulo(x, f.y + 9, 2.6, P.branco, SD)).join("");
  fog += caixa(f.x + 14, f.y + 18, f.w - 28, f.base - f.y - 24, P.marfim, { r: 2 });
  fog += caixa(f.x + 26, f.y + 22, f.w - 52, 3.5, C, { r: 1.75, sw: 0 });
  fog += caixa(f.x + 22, f.y + 31, f.w - 44, 18, P.pedra, { r: 2, sw: SD });
  fog += grade(GEO.boca1) + grade(GEO.boca2);
  // panela na boca 2: sálvia, tampa salvia800 com pegador
  const px = GEO.boca2;
  let pan = "";
  pan += `<path d="M${px - 17} ${GEO.grade - 13}h4 M${px + 13} ${GEO.grade - 13}h4" stroke="${C}" stroke-width="3.4" stroke-linecap="round"/>`;
  pan += caixa(px - 13, GEO.grade - 17, 26, 16, P.salvia, { r: 2 });
  pan += `<path d="M${px - 13} ${GEO.grade - 9}H${px + 13}" fill="none" ${st(SD)}/>`;
  pan += caixa(px - 15, GEO.grade - 21, 30, 4.5, P.salvia800, { r: 2 });
  pan += circulo(px, GEO.grade - 24, 2.6, C, 0);
  let s = grupo(e, "c2.fogao", fog);
  s += grupo(e, "c2.chama", chamaSvg(GEO.boca1, GEO.grade - 1, e.chamaForma ? 1 : 0, clamp01(e.chama)));
  s += grupo(e, "c2.panela", pan);
  s += grupo(e, "c2.vapor", vaporSvg(px, GEO.grade - 30, e.vapor, clamp01(e.vaporLiga)));
  return grupo(e, "c2.objetos", s);
}

export function suspensos(e) {
  e = est(e);
  const { x0, x1, duto } = GEO.coifa;
  let s = caixa(duto[0], -2, duto[1] - duto[0], 20, P.marfim);
  s += `<path d="M${x0 + 12} 17H${x1 - 12}L${x1} 40H${x0}Z" fill="${P.marfim}" ${st()}/>`;
  s += caixa(x0 - 2, 40, x1 - x0 + 4, 5, P.pedra, { r: 1.5, sw: SD });
  s += `<path d="M${x0 + 24} 28H${x1 - 24}" fill="none" stroke="${C}" stroke-opacity=".3" stroke-width="${SD}" stroke-linecap="round"/>`;
  return grupo(e, "c2.coifa", s);
}

export function pessoas(e) {
  e = est(e);
  const c = GEO.cozinheiro;
  const p = clamp01(e.frigideira);
  const pulo = e.pulo == null ? p : clamp01(e.pulo);
  const alvo = { x: GEO.pulso.x, y: GEO.pulso.y - 6 * p };
  const cozinheiro = pessoa({
    x: c.x,
    base: c.base,
    H: c.H,
    lado: 1,
    cores: ELENCO.cozinheiro,
    pose: { tipo: "emPe", frente: { alvo }, tras: { a1: -6, a2: 24 }, inclinaCabeca: 3 },
    segura: { frente: OBJETOS.frigideira(8 * p, pulo) },
    estado: e,
    id: "c2.cozinheiro",
  });
  return grupo(e, "c2.pessoas", cozinheiro);
}

export const camadas = Object.freeze({ chao, objetos, suspensos, pessoas, porta: () => "" });
export const render = (e) => chao(e) + objetos(e) + suspensos(e) + pessoas(e);
export default { id, w, h, CHAO, ESTADO, PARAMS, GEO, camadas, render };

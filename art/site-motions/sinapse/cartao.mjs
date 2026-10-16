/**
 * O cartão da Sinapse: a EVIDÊNCIA, a HIPÓTESE, UMA ação e o EFEITO antes de acontecer. É a
 * "tela acesa" do filme: abre escuro, acende já com conteúdo e o branco final é o creme do texto da
 * seção (#f5f1eb, --night-ink), nunca mais claro que a página. O desenho dentro dele usa o traço
 * carvão e as cores do dia (como o KDS e a maquininha). Sem texto: selos, linhas, uma seta, um gráfico.
 *
 *   em cima, à esquerda   o mini-mapa 2×2 com os quatro selos dos sinais, cada um no canto do seu
 *                         bloco (Salão TL, Cozinha TR, Entrega BR, Caixa BL); três linhas carvão
 *                         ligam os sintomas à causa (o selo do Caixa ganha o anel): a hipótese
 *   em cima, à direita    → [pote ↑]: a ação (repor o insumo que falta na grelha)
 *   embaixo               o gráfico da espera: o histórico até "agora"; tracejado terracota = sem ação
 *                         (sobe, com o relógio na ponta); sálvia = com ação (cai, com o ✓ na ponta).
 *                         No toque, o "sem ação" esmaece e o "com ação" engrossa; na resolução, o
 *                         ponto do "agora" anda pela linha sálvia até a ponta
 *
 * Coordenadas LOCAIS do cartão (288 × 288). Os colchetes da marca ocupam os cantos (braços de 91 px,
 * 14 px de espessura): o conteúdo fica em x 24–264, y 24–264.
 * conteudo(e, ctx) devolve UMA string; cada peça entra com o seu progresso (e.*, 0–1).
 */
import { D, N, CARVAO, CREME, SW, SD, n, clamp01, lerp, mix, st, caixa, circulo, barras, tintaDia, checkD, relogio, polar } from "./kit.mjs";

export const CARTAO = Object.freeze({ w: 288, h: 288 });
/** o papel do cartão aceso: o creme do texto da seção (não o papel do dia, que é mais claro que a página) */
export const PAPEL_CARTAO = CREME;

const INK = (a) => tintaDia(a, PAPEL_CARTAO);
const stc = (w = SW) => st(w, CARVAO);

/** revela da esquerda para a direita até a fração p de [x0, x1] */
function revela(p, x0, x1, body, ctx) {
  if (p <= 0) return "";
  if (p >= 1) return body;
  const clip = ctx.clipRect({ x: x0 - 6, y: 0, w: (x1 - x0) * p + 6, h: 288 });
  return `<g clip-path="${clip}">${body}</g>`;
}

/** sobe de trás da própria base (presença p), recortado no lugar final */
function sobe(p, r, body, ctx) {
  if (p <= 0) return "";
  if (p >= 1) return body;
  const clip = ctx.clipRect({ x: r.x - 3, y: r.y - 3, w: r.w + 6, h: r.h + 6 });
  return `<g clip-path="${clip}"><g transform="translate(0 ${n((r.h + 6) * (1 - p))})">${body}</g></g>`;
}

/* ------------------------------------------------------------ os selos */

/** o mesmo glifo dos pulsos do filme (escuro sobre o selo colorido) */
export function glifoSelo(tipo, x, y, k, cor = N.papel, w = 2.6) {
  switch (tipo) {
    case "relogio":
      return relogio(x, y, 5.8 * k, "none", { stroke: cor, h: -90, m: 30, sw: w });
    case "ampulheta":
      return `<path d="M${n(x - 4.2 * k)} ${n(y - 5.4 * k)}H${n(x + 4.2 * k)}L${n(x - 4.2 * k)} ${n(y + 5.4 * k)}H${n(x + 4.2 * k)}Z" fill="none" ${st(w, cor)}/>`;
    case "baixo":
      return `<path d="M${n(x)} ${n(y - 5.8 * k)}V${n(y + 4.8 * k)}M${n(x - 4.3 * k)} ${n(y + 1 * k)}L${n(x)} ${n(y + 5.3 * k)}L${n(x + 4.3 * k)} ${n(y + 1 * k)}" fill="none" ${st(w, cor)}/>`;
    case "pausa":
      return `<path d="M${n(x - 2.6 * k)} ${n(y - 4.8 * k)}V${n(y + 4.8 * k)}M${n(x + 2.6 * k)} ${n(y - 4.8 * k)}V${n(y + 4.8 * k)}" fill="none" ${st(w, cor)}/>`;
    case "check":
      return `<path d="${checkD(x, y, 12.5 * k)}" fill="none" ${st(w, cor)}/>`;
    default:
      return "";
  }
}

/** selo: disco colorido com o glifo escuro (o pulso do sinal, em miniatura) */
export function selo(x, y, r, cor, tipo, contorno = CARVAO) {
  return circulo(x, y, r, cor, 2, contorno) + glifoSelo(tipo, x, y, r / 12);
}

/** o mini-mapa: as quatro células (os quatro blocos) e o centro de cada selo */
export const MAPA = Object.freeze({
  celulas: Object.freeze({
    salao: { x: 36, y: 34 },
    cozinha: { x: 88, y: 34 },
    caixa: { x: 36, y: 86 },
    entrega: { x: 88, y: 86 },
  }),
  lado: 46,
  /** de onde cada selo vem: a quina do cartão por onde chega a linha do seu bloco */
  quina: Object.freeze({ salao: { x: 0, y: 0 }, cozinha: { x: 288, y: 0 }, caixa: { x: 0, y: 288 }, entrega: { x: 288, y: 288 } }),
});
const centro = (b) => ({ x: MAPA.celulas[b].x + MAPA.lado / 2, y: MAPA.celulas[b].y + MAPA.lado / 2 });

/** pote com a seta para cima (repor): a ação única */
function iconeRepor(cx, cy) {
  const w = 24;
  const h = 30;
  const x = cx - w / 2 - 6;
  const y = cy - h / 2 + 4;
  let s = caixa(x + 2, y - 6, w - 4, 6, D.terracota200, { r: 2, sw: SD, stroke: CARVAO });
  s += `<rect x="${n(x)}" y="${n(y)}" width="${w}" height="${h}" rx="4" fill="${D.branco}" ${stc()}/>`;
  s += caixa(x + 3, y + h - 3 - 20, w - 6, 20, D.salvia, { r: 2, sw: 0 });
  // seta para cima, sálvia escura
  const ax = cx + 14;
  s += `<path d="M${n(ax)} ${n(cy + 12)}V${n(cy - 11)}M${n(ax - 6)} ${n(cy - 5)}L${n(ax)} ${n(cy - 12)}L${n(ax + 6)} ${n(cy - 5)}" fill="none" ${st(3, D.salvia800)}/>`;
  return s;
}

/** seta cheia → */
function seta(x, cy, w) {
  return `<path d="M${n(x)} ${n(cy - 3)}H${n(x + w - 9)}V${n(cy - 8)}L${n(x + w)} ${n(cy)}L${n(x + w - 9)} ${n(cy + 8)}V${n(cy + 3)}H${n(x)}Z" fill="${CARVAO}" stroke="${CARVAO}" stroke-width="1" stroke-linejoin="round"/>`;
}

/* ------------------------------------------------------------ gráfico */

const G = Object.freeze({ x0: 38, x1: 238, y0: 156, base: 250, agora: 104 });
const HIST = [[G.x0, 226], [58, 222], [80, 212], [G.agora, 202]];
const SEM = [[G.agora, 202], [146, 190], [192, 174], [G.x1 - 6, 162]];
const COM = [[G.agora, 202], [146, 210], [192, 220], [G.x1 - 6, 226]];

/** Catmull-Rom → segmentos de Bézier cúbica [p1, c1, c2, p2] */
function segmentos(pts) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] || p2;
    out.push([p1, [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6], p2]);
  }
  return out;
}
function suave(pts) {
  const sg = segmentos(pts);
  let d = `M${n(pts[0][0])} ${n(pts[0][1])}`;
  for (const [, c1, c2, p2] of sg) d += `C${n(c1[0])} ${n(c1[1])} ${n(c2[0])} ${n(c2[1])} ${n(p2[0])} ${n(p2[1])}`;
  return d;
}
/** pontos amostrados da curva sálvia e o comprimento acumulado (o "agora" anda por ela) */
const COM_AMOSTRA = (() => {
  const pts = [];
  for (const [a, b, c, d] of segmentos(COM)) {
    for (let i = pts.length ? 1 : 0; i <= 24; i++) {
      const t = i / 24;
      const u = 1 - t;
      pts.push([u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]]);
    }
  }
  const acc = [0];
  for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return { pts, acc, L: acc[acc.length - 1] };
})();
function naCurva(p) {
  const { pts, acc, L } = COM_AMOSTRA;
  const s = clamp01(p) * L;
  let i = 1;
  while (i < acc.length - 1 && acc[i] < s) i++;
  const t = (s - acc[i - 1]) / (acc[i] - acc[i - 1] || 1);
  return { x: lerp(pts[i - 1][0], pts[i][0], t), y: lerp(pts[i - 1][1], pts[i][1], t) };
}

/**
 * e = {
 *   selos: { salao, cozinha, entrega, caixa } (0–1 chegada de cada selo pela sua quina),
 *   liga (0–1 as linhas sintoma → causa), causa (0–1 o anel no selo do Caixa), seta, acao,
 *   eixos, hist, sem, com, area, pontas (0–1), escolha (0–1: o toque escolheu "com ação"),
 *   anda (0–1: o "agora" anda pela linha sálvia), feito (0–1: ✓ no ladrilho da ação)
 * }
 * ctx = o contexto de recortes da camada (ids estáveis no ao vivo).
 */
export function conteudo(e, ctx, CORES) {
  let s = "";
  // ---- a evidência: o mini-mapa (células apagadas e os selos que chegam pela sua quina)
  for (const b of ["salao", "cozinha", "caixa", "entrega"]) {
    const c = MAPA.celulas[b];
    s += `<rect x="${c.x}" y="${c.y}" width="${MAPA.lado}" height="${MAPA.lado}" fill="${mix(N.marfim, D.marfim, e.luz)}" stroke="${mix(N.pedra, INK(0.4), e.luz)}" stroke-width="1.5"/>`;
  }
  // ---- a hipótese: três linhas ligam os sintomas à causa (por baixo dos selos)
  if (e.liga > 0) {
    const z = centro("caixa");
    for (const b of ["salao", "cozinha", "entrega"]) {
      const a = centro(b);
      const p = clamp01(e.liga);
      s += `<path d="M${n(a.x)} ${n(a.y)}L${n(lerp(a.x, z.x, p))} ${n(lerp(a.y, z.y, p))}" stroke="${CARVAO}" stroke-width="2.5" stroke-linecap="round"/>`;
    }
  }
  for (const b of ["salao", "cozinha", "entrega", "caixa"]) {
    const p = clamp01(e.selos[b]);
    if (p <= 0) continue;
    const a = MAPA.quina[b];
    const z = centro(b);
    const x = lerp(a.x, z.x, p);
    const y = lerp(a.y, z.y, p);
    s += selo(x, y, 12, CORES[b].cor, CORES[b].glifo, mix(N.papel, CARVAO, e.luz));
  }
  if (e.causa > 0) {
    const z = centro("caixa");
    s += circulo(z.x, z.y, 12 + 6 * clamp01(e.causa), "none", 2.5, CARVAO);
  }
  // ---- uma ação: → [pote ↑]
  s += revela(e.seta, 142, 168, seta(142, 80, 26), ctx);
  const T = 62;
  const tx = 178;
  const ty = 49;
  s += sobe(e.acao, { x: tx, y: ty, w: T, h: T }, `<rect x="${tx}" y="${ty}" width="${T}" height="${T}" fill="${D.salvia100}" stroke="${INK(0.55)}" stroke-width="1.75"/>` + iconeRepor(tx + T / 2, ty + T / 2), ctx);
  if (e.feito > 0) s += selo(tx + T, ty, 11 * clamp01(e.feito), D.salvia800, "check");
  // ---- o efeito: o gráfico da espera
  if (e.eixos > 0) {
    const a = clamp01(e.eixos);
    s += `<path d="M${G.x0} ${G.base}H${n(lerp(G.x0, G.x1, a))}M${G.x0} ${G.base}V${n(lerp(G.base, G.y0, a))}" fill="none" stroke="${INK(0.55)}" stroke-width="1.75" stroke-linecap="round"/>`;
    if (a > 0.4) s += `<path d="M${G.agora} ${n(G.base)}V${n(lerp(G.base, G.y0 + 4, (a - 0.4) / 0.6))}" stroke="${INK(0.4)}" stroke-width="1.5" stroke-dasharray="3 4"/>`;
  }
  const esm = 1 - 0.75 * clamp01(e.escolha); // o toque: "sem ação" esmaece para 25 %
  if (e.area > 0) {
    const d = suave(SEM) + `L${n(COM[COM.length - 1][0])} ${n(COM[COM.length - 1][1])}` + suave([...COM].reverse()).replace(/^M[^C]*/, "") + "Z";
    s += revela(e.area, G.agora, G.x1, `<path d="${d}" fill="${D.salvia200}"${esm < 1 ? ` fill-opacity="${n(0.4 + 0.6 * esm)}"` : ""}/>`, ctx);
  }
  s += revela(e.hist, G.x0, G.agora, `<path d="${suave(HIST)}" fill="none" stroke="${CARVAO}" stroke-width="2.5" stroke-linecap="round"/>`, ctx);
  s += revela(e.sem, G.agora, G.x1, `<path d="${suave(SEM)}" fill="none" stroke="${D.terracota500}" stroke-width="3" stroke-linecap="round" stroke-dasharray="7 6"${esm < 1 ? ` stroke-opacity="${n(esm)}"` : ""}/>`, ctx);
  const wc = 3.5 + 1.25 * clamp01(e.escolha); // e "com ação" engrossa
  s += revela(e.com, G.agora, G.x1, `<path d="${suave(COM)}" fill="none" stroke="${D.salvia800}" stroke-width="${n(wc)}" stroke-linecap="round"/>`, ctx);
  if (e.pontas > 0) {
    const k = clamp01(e.pontas);
    const [sx, sy] = SEM[SEM.length - 1];
    const [cx, cy] = COM[COM.length - 1];
    const fim = selo(sx, sy, 10 * k, D.terracota500, "relogio");
    s += esm < 1 ? `<g opacity="${n(0.35 + 0.65 * esm)}">${fim}</g>` : fim;
    s += selo(cx, cy, 10 * k, D.salvia800, "check");
  }
  // o "agora": parado no presente; na resolução anda pela linha sálvia (o previsto acontece)
  if (e.hist > 0.98) {
    const p = naCurva(e.anda);
    s += circulo(p.x, p.y, 5, CARVAO, 2, PAPEL_CARTAO);
  }
  return s;
}

export { G as GRAFICO };

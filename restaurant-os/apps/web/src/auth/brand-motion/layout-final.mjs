/**
 * Geometria do storyboard final (03-storyboard-final.md): a grade-logo com
 * modulo m = 48 px ancorada no centro da marca, a rosca centrada no anel da
 * marca, os nos de porta, as tampas e o gerador do canto em L <-> colchete.
 * Unidade: px do master 1440x1440. Fonte unica para quem desenha e anima.
 *
 * ESM puro, sem dependencias (Node e navegador).
 */
import { MARK, PALETTE as P, RING, GRID, LAYOUT } from "./style.js";

export const CENTER = LAYOUT.centro; // (760, 650)
export const M = GRID.m; // 48 = 6 unidades da marca (8 px/unidade)

/* Linhas da grade: o canal em cruz mede 2m (96 px) e e o vao entre os cantos. */
export const gx = {
  L: (k, m = M) => CENTER.x - m - m * k, // k = 0..8 para a esquerda
  R: (k, m = M) => CENTER.x + m + m * k, // k = 0..9 para a direita
};
export const gy = {
  T: (k, m = M) => CENTER.y - m - m * k,
  B: (k, m = M) => CENTER.y + m + m * k,
};

const rect = (x0, y0, x1, y1) => Object.freeze({ x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) });

/** Janelas (12) e blocos (4). Ids usados no storyboard. */
export function buildLayout(m = M) {
  const { L, R } = gx;
  const { T, B } = gy;
  const W = {
    S1: rect(L(8, m), T(5, m), L(4, m), T(0, m)),
    S2: rect(L(4, m), T(5, m), L(0, m), T(2, m)),
    S3: rect(L(4, m), T(2, m), L(2, m), T(0, m)),
    C1: rect(R(0, m), T(5, m), R(4, m), T(2, m)),
    C2: rect(R(4, m), T(5, m), R(8, m), T(0, m)),
    C3: rect(R(2, m), T(2, m), R(4, m), T(0, m)),
    E1: rect(R(4, m), B(0, m), R(9, m), B(6, m)),
    E2: rect(R(2, m), B(0, m), R(4, m), B(3, m)),
    E5: rect(R(0, m), B(2, m), R(2, m), B(3, m)),
    E4: rect(R(0, m), B(3, m), R(4, m), B(6, m)),
    K1: rect(L(5, m), B(0, m), L(2, m), B(4, m)),
    K2: rect(L(2, m), B(2, m), L(0, m), B(4, m)),
  };
  const blocks = {
    salao: { box: rect(L(8, m), T(5, m), L(0, m), T(0, m)), dente: rect(L(2, m), T(2, m), L(0, m), T(0, m)), corner: "tl", outer: { x: L(8, m), y: T(5, m) }, node: { x: L(2, m), y: T(2, m) }, windows: ["S1", "S2", "S3"], fundo: P.terracota100 },
    cozinha: { box: rect(R(0, m), T(5, m), R(8, m), T(0, m)), dente: rect(R(0, m), T(2, m), R(2, m), T(0, m)), corner: "tr", outer: { x: R(8, m), y: T(5, m) }, node: { x: R(2, m), y: T(2, m) }, windows: ["C1", "C2", "C3"], fundo: P.mostarda100 },
    entrega: { box: rect(R(0, m), B(0, m), R(9, m), B(6, m)), dente: rect(R(0, m), B(0, m), R(2, m), B(2, m)), corner: "br", outer: { x: R(9, m), y: B(6, m) }, node: { x: R(2, m), y: B(2, m) }, windows: ["E1", "E2", "E5", "E4"], fundo: P.salvia100 },
    caixa: { box: rect(L(5, m), B(0, m), L(0, m), B(4, m)), dente: rect(L(2, m), B(0, m), L(0, m), B(2, m)), corner: "bl", outer: { x: L(5, m), y: B(4, m) }, node: { x: L(2, m), y: B(2, m) }, windows: ["K1", "K2"], fundo: P.branco },
  };
  return { m, W, blocks };
}

export const LAYOUT_FINAL = buildLayout(M);

/** Fundo e chao de cada janela (o ladrilho ja nasce com o fundo da sua janela). */
export const WINDOW_FILL = Object.freeze({
  S1: { fundo: P.terracota100, chao: P.terracota200 },
  S2: { fundo: P.marfim, chao: null },
  S3: { fundo: P.branco, chao: null },
  C1: { fundo: P.mostarda100, chao: null },
  C2: { fundo: P.mostarda100, chao: P.mostarda200 },
  C3: { fundo: P.mostarda200, chao: null },
  E1: { fundo: P.salvia100, chao: null },
  E2: { fundo: P.salvia200, chao: null },
  E5: { fundo: P.branco, chao: null },
  E4: { fundo: P.salvia100, chao: P.salvia200 },
  K1: { fundo: P.branco, chao: P.pedra },
  K2: { fundo: P.pedra, chao: null },
});

/* A rosca: centrada no MESMO raio do anel da marca (r 92), so engorda. */
export const DONUT = Object.freeze({
  rMid: RING.rMid, // = MARK.ring.r * MARK.scale = 92
  rInner: RING.rInner, // 70
  rOuter: RING.rOuter, // 114
  track: RING.rMid, // trilho da ficha
  ficha: RING.pedidoR,
  gapDeg: RING.gapDeg,
  segments: RING.segments, // pronto aceso = terracota900 (o vivo e so do pedido)
  rays: Object.freeze({ salao: -135, cozinha: -45, entrega: 45, caixa: 135 }),
  nodeR: 13, // no de porta (a ficha r 11 encaixa com folga de 1 px de branco)
  ringNodeR: 6, // no da borda da rosca (r 114)
});

export const polar = (r, deg, c = CENTER) => ({ x: c.x + r * Math.cos((deg * Math.PI) / 180), y: c.y + r * Math.sin((deg * Math.PI) / 180) });

/**
 * O canto da marca como forma parametrica. k = espessura do braco em unidades
 * da marca (8 = o L exato do BrandMark; 1.125 = colchete de 9 px). O contorno
 * externo (raio 6 u = 48 px, bracos de 13/12 u) NUNCA muda: o L "esvazia" ate
 * virar o proprio contorno. Saida: d em px, com o canto externo em (ox, oy).
 */
const CORNER_SPEC = Object.freeze({
  tl: { sx: 1, sy: 1, hl: 13, vl: 12, origin: [7, 7] },
  tr: { sx: -1, sy: 1, hl: 13, vl: 13, origin: [41, 7] },
  br: { sx: -1, sy: -1, hl: 13, vl: 12, origin: [41, 41] },
  bl: { sx: 1, sy: -1, hl: 13, vl: 13, origin: [7, 41] },
});

export function cornerOuterInMark(corner, cx = CENTER.x, cy = CENTER.y, s = MARK.scale) {
  const [ux, uy] = CORNER_SPEC[corner].origin;
  return { x: cx + (ux - 24) * s, y: cy + (uy - 24) * s };
}

export function cantoPath(corner, k, ox, oy, s = MARK.scale) {
  const { sx, sy, hl, vl } = CORNER_SPEC[corner];
  const R = 6;
  const flip = sx * sy < 0;
  const X = (x) => +(ox + sx * x * s).toFixed(3);
  const Y = (y) => +(oy + sy * y * s).toFixed(3);
  const sw = (f) => (flip ? 1 - f : f);
  const parts = [`M${X(0)} ${Y(vl)}`, `L${X(0)} ${Y(R)}`, `A${R * s} ${R * s} 0 0 ${sw(1)} ${X(R)} ${Y(0)}`, `L${X(hl)} ${Y(0)}`, `L${X(hl)} ${Y(k)}`];
  if (k <= R - 0.5) {
    const ri = R - k;
    parts.push(`L${X(R)} ${Y(k)}`, `A${ri * s} ${ri * s} 0 0 ${sw(0)} ${X(k)} ${Y(R)}`);
  } else {
    parts.push(`L${X(k + 0.5)} ${Y(k)}`, `A${0.5 * s} ${0.5 * s} 0 0 ${sw(0)} ${X(k)} ${Y(k + 0.5)}`);
  }
  parts.push(`L${X(k)} ${Y(vl)}`, "Z");
  return parts.join(" ");
}

/**
 * O colchete que engorda POR EIXO (a batida e o eco do clique, revisão 09/10 c), em px.
 * Parte do colchete de espessura k com o canto externo em (ox, oy) e engorda cada braço
 * para onde há papel livre:
 *   gx, gy  o contorno de FORA recua gx px (braço de pé) e gy px (braço deitado) para fora
 *           da janela; o raio externo continua 6 u = 48 px, como no L da marca;
 *   ix, iy  o contorno de DENTRO avança ix px (braço de pé) e iy px (braço deitado) para
 *           dentro — só onde a janela tem parede vazia; o canto de dentro vira um arco
 *           elíptico concêntrico ao de fora;
 *   retract as pontas dos braços recolhem: ao engordar, o colchete se fecha no canto.
 * Com tudo 0 é o mesmo desenho de cantoPath(corner, k, ox, oy).
 */
export function cantoForaPath(corner, k, ox, oy, { gx = 0, gy = 0, ix = 0, iy = 0, retract = 0 } = {}, s = MARK.scale) {
  const { sx, sy, hl, vl } = CORNER_SPEC[corner];
  const R = 6 * s;
  const kx = k * s + ix; // espessura do braço de pé medida da borda da janela para dentro
  const ky = k * s + iy; // do braço deitado
  const H = hl * s - retract;
  const V = vl * s - retract;
  const flip = sx * sy < 0;
  const X = (x) => +(ox + sx * x).toFixed(3);
  const Y = (y) => +(oy + sy * y).toFixed(3);
  const sw = (f) => (flip ? 1 - f : f);
  const parts = [`M${X(-gx)} ${Y(V)}`, `L${X(-gx)} ${Y(R - gy)}`, `A${R} ${R} 0 0 ${sw(1)} ${X(R - gx)} ${Y(-gy)}`, `L${X(H)} ${Y(-gy)}`, `L${X(H)} ${Y(ky)}`];
  const rx = R - kx;
  const ry = R - ky;
  if (rx >= 0.5 * s && ry >= 0.5 * s) {
    parts.push(`L${X(R)} ${Y(ky)}`, `A${+rx.toFixed(3)} ${+ry.toFixed(3)} 0 0 ${sw(0)} ${X(kx)} ${Y(R)}`);
  } else {
    const r = 0.5 * s;
    parts.push(`L${X(kx + r)} ${Y(ky)}`, `A${r} ${r} 0 0 ${sw(0)} ${X(kx)} ${Y(ky + r)}`);
  }
  parts.push(`L${X(kx)} ${Y(V)}`, "Z");
  return parts.join(" ");
}

/** Tampas do canal em cruz: existem do pôster ao fim, NUNCA se movem. */
export function tampas(m = M) {
  const { L, R } = gx;
  const { T, B } = gy;
  return {
    topo: { bar: rect(L(0, m), T(5, m) - 36, L(0, m) + 72, T(5, m) - 12), cap: rect(L(0, m) + 72, T(5, m) - 36, R(0, m), T(5, m) - 12), barFill: P.terracota200, capFill: P.carvao, chevrons: true },
    esquerda: { bar: rect(L(8, m), CENTER.y - 18, L(8, m) + 36, CENTER.y + 18), barFill: P.terracota200 },
    direita: { bar: rect(R(9, m) - 36, CENTER.y - 18, R(9, m), CENTER.y + 18), barFill: P.mostarda },
    baixo: { bar: rect(L(0, m), B(4, m) + 10, L(0, m) + 72, B(4, m) + 28), cap: rect(L(0, m) + 72, B(4, m) + 10, R(0, m), B(4, m) + 28), barFill: P.terracota200, capFill: P.terracota },
  };
}

/**
 * A JORNADA DO #128 — o filme da seção #jornada do site (www.mawall.com.br), com a história que o
 * site já conta ao lado dele, nas 5 etapas da seção:
 *   1 SALÃO     a Mesa 12 pede; o #128 nasce na maquininha do garçom Rafa (só com ela)
 *   2 COZINHA   a comanda se divide em três praças (grelha, fritadeira, bar), cada uma no seu tempo
 *   3 PASSE     os três itens voltam juntos; com o último pronto, o sino bate, o Rafa recebe o aviso
 *               e a bandeja vai à Mesa 12
 *   4 CAIXA     Pix na mesa, a mesa é liberada, o caixa do dia sobe
 *   5 DELIVERY  outro pedido, o #232 (sálvia), conferido na embalagem no passe, sai com o Leo de
 *               moto, a rota anda no mapa junto com a comanda e chega à porta da Marina
 *
 * A LINHA DO PEDIDO é a protagonista: uma faixa grossa que atravessa o quadro (o restaurante em
 * cima, a rua embaixo, o relógio do turno na ponta esquerda, o passe na direita) e acende atrás de
 * cada comanda (mostarda para o #128, sálvia para o #232). A linha ABRE O RESTAURANTE: no começo
 * só ela, os nós e o relógio; as janelas desdobram a partir dela como um livro pop-up (as de cima
 * para cima, as de baixo para baixo, o passe para a direita) e, no fim, dobram de volta. A estação
 * ativa ganha o colchete terracota da marca (o canto do login); no "entregue", os colchetes batem
 * em cascata. POSTER = o clímax (modo parado e Save-Data); START_FRAME = q 0 (a linha sozinha).
 *
 * Contrato do ao vivo (art/site-motions/README.md): tudo é função pura do quadro f; LAYER_KEYS
 * estáveis; layers(f, ctxFor) devolve uma string por chave; draw = layers(...).join("");
 * q 480 ≡ q 0; q 468–479 e q 0–13 parados (buildFilm({ raw: true }) prova que o filme chega lá
 * sozinho). Motor e arte do login pelo prefixo ../../../restaurant-os/apps/web/src/auth/brand-motion/;
 * a arte nova mora em ./art. Roteiro e folha de tempo: 01-storyboard.md.
 */
import { PALETTE as P, STROKE } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { FPS, n, el, prog, lin, pulse, wave, keys, mixColor, lerp, clamp01, inkOver, invertEase, windowSvg, strokeAttrs, strokeReveal } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { roundedPolyline, pathLength, pointAt } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/kit-b.mjs";
import { comanda, TICKET_D, W as TAG_W, H as TAG_H } from "./art/comanda.mjs";
import { relogio } from "./art/relogio.mjs";
import * as SALAO from "./art/salao.mjs";
import * as MAQ from "./art/maq.mjs";
import * as KDS from "./art/kds.mjs";
import * as COZINHA from "./art/cozinha.mjs";
import * as PASSE from "./art/passe.mjs";
import * as CAIXA from "./art/caixa.mjs";
import * as MOTO from "./art/moto.mjs";
import * as MAPA from "./art/mapa.mjs";
import * as PORTA from "./art/porta.mjs";

/* ------------------------------------------------------------------------ */
/* Quadro e laço                                                             */
/* ------------------------------------------------------------------------ */

export const TOTAL = 480;
export const DURATION = TOTAL / FPS;
export const MASTER = Object.freeze({ w: 1440, h: 1080 });
/** O fundo REAL da seção (#jornada fica sobre o body, #f3efe7 = PALETTE.marfim). */
export const BACKGROUND = "#f3efe7";
export const SECTION = "#jornada";
/** Pôster vetorial e modo parado: o clímax (como o POSTER_CLIMAX do login). */
export const POSTER = 433;
/** O ao vivo começa na abertura: a linha sozinha, antes de abrir o restaurante. */
export const START_FRAME = 0;
/** 00-secoes.md, #jornada: o celular (1:1) corta as laterais; o desktop, ~9 px em cima e embaixo. */
export const ALWAYS_VISIBLE = Object.freeze({ x: 180, y: 9, w: 1080, h: 1062 });
/** Nenhum texto do site fica por cima do filme na #jornada; calmas são as laterais que o celular corta. */
export const CALM_ZONES = Object.freeze({
  "fora.esq": Object.freeze({ x: 0, y: 0, w: 168, h: 1080 }),
  "fora.dir": Object.freeze({ x: 1272, y: 0, w: 168, h: 1080 }),
});

/* ------------------------------------------------------------------------ */
/* Layout (px do master)                                                     */
/* ------------------------------------------------------------------------ */

const LINE_Y = 540;
const BAND = 20; // a faixa da linha (a trilha acesa por dentro tem 14: 4,5 px CSS no celular)
const WIN = {
  salao: { x: 196, y: 72, w: 344, h: 396 },
  maq: { x: 540, y: 348, w: 120, h: 120 },
  kds: { x: 660, y: 228, w: 252, h: 240 },
  cozinha: { x: 912, y: 60, w: 340, h: 384 },
  passe: { x: 1068, y: 444, w: 184, h: 192 },
  moto: { x: 948, y: 636, w: 288, h: 180 },
  mapa: { x: 672, y: 612, w: 276, h: 312 },
  porta: { x: 408, y: 612, w: 264, h: 396 },
  caixa: { x: 196, y: 612, w: 212, h: 264 },
};
const ART = { salao: SALAO, maq: MAQ, kds: KDS, cozinha: COZINHA, passe: PASSE, moto: MOTO, mapa: MAPA, porta: PORTA, caixa: CAIXA };
/** de onde cada janela desdobra: as de cima presas à borda de baixo, as de baixo à de cima, o passe à esquerda */
const HINGE = { salao: "bottom", maq: "bottom", kds: "bottom", cozinha: "bottom", passe: "left", moto: "top", mapa: "top", porta: "top", caixa: "top" };
/** o canto do colchete (e o canto arredondado da janela, r 14), e a opacidade do canto da marca */
const BRACKET = {
  salao: { c: "tl", o: 1 }, kds: { c: "tl", o: 0.72 }, cozinha: { c: "tr", o: 0.72 }, passe: { c: "br", o: 1 },
  caixa: { c: "bl", o: 0.72 }, moto: { c: "br", o: 1 }, mapa: { c: "br", o: 1 }, porta: { c: "bl", o: 0.72 },
};
const CLOCK = { cx: 232, cy: LINE_Y, r: 42 }; // borda esquerda em x 190: 10 px de folga no recorte do celular (x 180)
const LINE_X0 = CLOCK.cx + CLOCK.r;
const LINE_X1 = WIN.passe.x;

/** os nós de porta (na borda de cada janela, onde ela se prende à linha) */
const PORT = {
  maq: { x: 600, y: 468, side: "top" },
  kds: { x: 786, y: 468, side: "top" },
  passe: { x: LINE_X1, y: LINE_Y, side: "end" },
  caixa: { x: 336, y: 612, side: "bottom" },
  porta: { x: 504, y: 612, side: "bottom" },
  mapa: { x: 860, y: 612, side: "bottom" },
  moto: { x: 1000, y: 636, side: "bottom" },
};
const NODES = ["maq", "kds", "passe", "caixa", "porta", "mapa", "moto"];
const PORT_WIN = { maq: "maq", kds: "kds", passe: "passe", caixa: "caixa", porta: "porta", mapa: "mapa", moto: "moto" };
const PLUG = 8;
const DOCK = Object.fromEntries(
  Object.entries(PORT).map(([s, p]) => {
    if (p.side === "top") return [s, { x: p.x, y: p.y + TAG_H / 2 - PLUG }];
    if (p.side === "bottom") return [s, { x: p.x, y: p.y - TAG_H / 2 + PLUG }];
    return [s, { x: p.x - TAG_W / 2 + PLUG, y: p.y }];
  }),
);

/* ------------------------------------------------------------------------ */
/* A luz que abre o restaurante (2ª crítica, D1)                             */
/* ------------------------------------------------------------------------ */

/**
 * Uma luz mostarda (a ficha do login) sai do relógio e corre a faixa; cada janela desdobra quando
 * ela passa pelo seu ponto da linha (o nó, ou o meio da janela quando ela não tem nó). No fim a luz
 * volta do passe ao relógio e as janelas dobram atrás dela, com a faixa esvaziando no mesmo passo.
 */
const LUZ = { ida: [18, 32], volta: [434, 454], abre: 18, dobra: 14 };
const GATILHO = { caixa: 336, salao: 420, porta: 504, maq: 600, kds: 786, mapa: 860, cozinha: 930, moto: 1000, passe: 1068 };
const LUZ_X0 = 274; // a borda do relógio
const LUZ_X1 = 1068; // a ponta da linha
const quandoIda = (x) => LUZ.ida[0] + (LUZ.ida[1] - LUZ.ida[0]) * invertEase("mover", (x - LUZ_X0) / (LUZ_X1 - LUZ_X0));
const quandoVolta = (x) => LUZ.volta[0] + (LUZ.volta[1] - LUZ.volta[0]) * invertEase("mover", (LUZ_X1 - x) / (LUZ_X1 - LUZ_X0));
const ABRE = Object.freeze(Object.fromEntries(Object.entries(GATILHO).map(([w, x]) => [w, +quandoIda(x).toFixed(3)])));
const DOBRA = Object.freeze(Object.fromEntries(Object.entries(GATILHO).map(([w, x]) => [w, +quandoVolta(x).toFixed(3)])));
/** x da luz na faixa (null quando ela não está correndo) */
function luzX(f) {
  if (f >= LUZ.ida[0] - 4 && f <= LUZ.ida[1] + 4) return lerp(LUZ_X0, LUZ_X1, prog(f, LUZ.ida[0], LUZ.ida[1], "mover"));
  if (f >= LUZ.volta[0] - 4 && f <= LUZ.volta[1] + 4) return lerp(LUZ_X1, LUZ_X0, prog(f, LUZ.volta[0], LUZ.volta[1], "mover"));
  return null;
}

/* ------------------------------------------------------------------------ */
/* T — a folha de tempo (quadros). Toda deixa do filme mora aqui.            */
/* ------------------------------------------------------------------------ */

export const T = Object.freeze({
  poster: [0, 13],
  // o restaurante abre atrás da luz que corre a linha (12 q por janela) e dobra atrás dela na volta (10 q)
  luz: LUZ,
  open: ABRE,
  openDur: LUZ.abre,
  fold: DOBRA,
  foldDur: LUZ.dobra,
  // #128 (Mesa 12): nasce na maquininha e encaixa de nó em nó
  c128: { nasce: [76, 84], legs: { kds: [92, 104], passe: [176, 190], maq: [214, 234], caixa: [268, 282] }, check: [288, 294] },
  // #232 (delivery da Marina): nasce no passe e vai até a porta numa perna só (a rota anda com ela)
  c232: { nasce: [308, 316], legs: { porta: [336, 384] }, check: [410, 416] },
  // estação ativa: moldura acesa + colchete
  active: {
    salao: [[70, 92], [232, 272]], maq: [[70, 92], [232, 272]], kds: [[102, 180]], cozinha: [[102, 180]],
    passe: [[188, 218], [306, 336]], caixa: [[280, 300]], moto: [[336, 364]], mapa: [[348, 386]], porta: [[384, 426]],
  },
  // o relógio do turno: [quadro, minutos] (o setor decorrido cresce e recolhe no fim)
  clock: [[0, 0], [60, 0], [96, 4], [180, 12], [216, 18], [256, 24], [300, 32], [330, 38], [384, 48], [416, 56], [434, 56], [466, 0]],
  // SALÃO
  pede: [54, 64, 84, 94],
  toque: [66, 72, 84, 90],
  luva: [76, 90],
  maqFaces: [[70, "inicio", "pedido"], [82, "pedido", "enviado"], [200, "enviado", "pronto"], [250, "pronto", "pix"], [266, "pix", "pago"]],
  lamp: [50, 120],
  voa: [222, 234],
  recebe: [224, 234], // a mão sobe enquanto a bandeja voa: encontram-se no mesmo quadro (2ª crítica, E1)
  pousa: [236, 248],
  solta: [248, 256],
  pix: [250, 260, 278, 288],
  celular: [256, 266, 278, 288],
  come: [[304, 312, 312, 322]], // a cliente da esquerda come depois do Pix, com a mão até o prato (não "chama")
  mesaLivre: [284, 290],
  // COZINHA (KDS e praças): bar, fritadeira, grelha, cada uma no seu tempo
  kds: { chega: [106, 114], divide: [116, 124], sai: [172, 180], vivo: [104, 180] },
  pracas: { grelha: [124, 168], fritadeira: [124, 156], bar: [124, 142] },
  cozinhaAtiva: [108, 172],
  vira: [[126, 132, 132, 138], [146, 152, 152, 158]],
  viraA: [128, 138],
  viraB: [148, 158],
  cesto: [116, 122, 154, 160],
  copo: [124, 142],
  // PASSE
  itens: [[186, 192], [189, 195], [192, 198]],
  sino: [198, 203, 208, 214],
  bandejaSai: [208, 218],
  sacola: [300, 310],
  confere: [316, 328],
  etiqueta: [328, 334],
  sacolaSai: [334, 342],
  // CAIXA
  sobe: [284, 296],
  libera: [284, 292],
  nota: [286, 298],
  // RUA: a moto parte quando o #232 sai do passe e freia quando ele chega à porta; a rota anda com ele
  motoEtq: [342, 348],
  rua: [336, 344, 372, 384],
  rota: { de: 0.1, ate: 0.88 },
  pino: [376, 384],
  desce: [384, 394], // o Leo desce da moto (some pela esquerda) e aparece na porta
  // PORTA
  leo: [390, 400],
  abre: [394, 402],
  entrega: [402, 416],
  ergue: [416, 426],
  fria: [412, 420],
  // a batida do "entregue": colchetes em cascata e a faixa pulsando
  batida: { start: 418, step: 1, grow: 4, swell: 8 },
  faixaPulsa: [418, 430],
  // recolhimento: a faixa esvazia rumo ao relógio
  drena: LUZ.volta, // a faixa esvazia atrás da luz que volta ao relógio
  still: 468,
});
export const CUES = T;

export const SCENES = Object.freeze([
  [0, "a linha do pedido (abertura)"], [14, "a linha abre o restaurante"], [62, "1 Salão: a Mesa 12 pede, o #128 nasce"],
  [92, "para a cozinha"], [104, "2 Cozinha: três praças, um só ritmo"], [176, "para o passe"], [188, "3 Passe: nada sai pela metade"],
  [214, "a bandeja vai à Mesa 12"], [250, "4 Caixa: Pix, a mesa fecha"], [288, "5 Delivery: o #232 é conferido no passe"],
  [326, "a moto sai e a rota anda com a comanda"], [384, "na porta da Marina"], [418, "a batida"], [434, "o restaurante dobra de volta"], [468, "repouso ≡ q 0"],
]);
export const KEYFRAMES = Object.freeze([
  [0, "abertura: a linha e o relógio"], [36, "a linha abre o restaurante"], [80, "1 Salão: o #128 nasce"], [140, "2 Cozinha: três praças"],
  [200, "3 Passe: o sino"], [242, "a bandeja na Mesa 12"], [294, "4 Caixa: a mesa fecha"], [318, "5 Delivery: conferência"],
  [366, "a rota anda com o #232"], [POSTER, "clímax (pôster do modo parado)"],
]);

/* ------------------------------------------------------------------------ */
/* Tintas e curvas                                                           */
/* ------------------------------------------------------------------------ */

const BG = BACKGROUND;
const CONN = inkOver(0.4, BG);
const FRAME = (a) => ({ color: mixColor(inkOver(0.55, BG), inkOver(0.92, BG), a), width: lerp(STROKE.janela, 2.6, a) });
const upDown = (f, [a, b, c, d], e = "entrar", e2 = "mover") => prog(f, a, b, e) * (1 - prog(f, c, d, e2));
const COR = { c128: P.terracota500, c232: P.salvia800, trilha128: P.mostarda, trilha232: P.salvia };

function activeOf(id, f) {
  let v = 0;
  for (const [a, b] of T.active[id] || []) v = Math.max(v, prog(f, a, a + 6, "mover") * (1 - prog(f, b, b + 10, "mover")));
  return v;
}

/** abertura da janela: 0 dobrada → 1 aberta (desdobra no começo, dobra no fim) */
function openOf(id, f) {
  const a = T.open[id];
  const z = T.fold[id];
  if (f < z) return prog(f, a, a + T.openDur, "mover"); // a página do livro pop-up acelera e pousa (mover), 18 q
  return 1 - prog(f, z, z + T.foldDur, "mover");
}

/** o retângulo visível de uma janela que desdobra pela borda presa à linha */
function shownRect(id, u) {
  const r = WIN[id];
  switch (HINGE[id]) {
    case "bottom":
      return { x: r.x, y: r.y + r.h * (1 - u), w: r.w, h: r.h * u };
    case "top":
      return { x: r.x, y: r.y, w: r.w, h: r.h * u };
    default:
      return { x: r.x, y: r.y, w: r.w * u, h: r.h };
  }
}

/* ------------------------------------------------------------------------ */
/* As comandas e as pernas                                                   */
/* ------------------------------------------------------------------------ */

function legPath(a, b) {
  const A = DOCK[a];
  const B = DOCK[b];
  const pts = [[A.x, A.y]];
  if (PORT[a].side !== "end") pts.push([A.x, LINE_Y]);
  if (PORT[b].side !== "end") pts.push([B.x, LINE_Y]);
  pts.push([B.x, B.y]);
  const segs = roundedPolyline(pts, 16);
  return { segs, L: pathLength(segs), dA: Math.abs(A.y - LINE_Y), dB: Math.abs(B.y - LINE_Y), ax: PORT[a].side === "end" ? LINE_X1 : A.x, bx: PORT[b].side === "end" ? LINE_X1 : B.x };
}

function route(id, start) {
  const legs = T[id].legs;
  const out = [];
  let from = start;
  for (const to of Object.keys(legs)) {
    out.push({ from, to, span: legs[to], path: legPath(from, to) });
    from = to;
  }
  return out;
}
const ORD = { c128: { start: "maq", legs: route("c128", "maq") }, c232: { start: "passe", legs: route("c232", "passe") } };

/** onde está a comanda, se está encaixada (e onde) e o progresso da perna atual */
export function comandaAt(id, f) {
  const o = ORD[id];
  let at = o.start;
  for (const L of o.legs) {
    const [a, b] = L.span;
    if (f < a) break;
    if (f < b) {
      const u = prog(f, a, b, "mover");
      const p = pointAt(L.path.segs, L.path.L * u);
      return { x: p.x, y: p.y, dock: null, leg: L, u };
    }
    at = L.to;
  }
  return { ...DOCK[at], dock: at, leg: null, u: 1 };
}

/** Trecho da faixa que a comanda já percorreu: [lo, hi] em x, ou null. */
function trailOf(id, f) {
  const o = ORD[id];
  const nasce = T[id].nasce;
  if (f < nasce[1]) return null;
  let lo = Infinity;
  let hi = -Infinity;
  const add = (x) => {
    lo = Math.min(lo, x);
    hi = Math.max(hi, x);
  };
  for (const L of o.legs) {
    const [a, b] = L.span;
    if (f <= a) break;
    const p = L.path;
    if (f >= b) {
      add(p.ax);
      add(p.bx);
      continue;
    }
    const s = p.L * prog(f, a, b, "mover");
    const band = p.L - p.dA - p.dB;
    const k = clamp01((s - p.dA) / Math.max(1, band));
    if (s >= p.dA - 1) {
      add(p.ax);
      add(lerp(p.ax, p.bx, k));
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

function comandaSvg(id, f) {
  const c = comandaAt(id, f);
  const N = T[id].nasce;
  let s = prog(f, N[0], N[1], "ponto");
  if (c.dock) {
    const legEnd = ORD[id].legs.find((L) => L.to === c.dock);
    if (legEnd) {
      const a = legEnd.span[1];
      s *= pulse(f, a, a + 6, 1.08, "mover", a + 2);
    }
    // a comanda some com a janela em que está encaixada, quando o restaurante dobra
    s *= f >= T.fold[PORT_WIN[c.dock]] ? openOf(PORT_WIN[c.dock], f) : 1;
  }
  if (s <= 0.001) return "";
  const check = prog(f, T[id].check[0], T[id].check[1], "ponto");
  const txt = id === "c128" ? "#128" : "#232";
  // a batida: as duas comandas estufam juntas (1 → 1,12 → 1)
  s *= pulse(f, T.batida.start, T.batida.start + 10, 1.12, "mover", T.batida.start + 3);
  return clickRing(id, c, f) + comanda({ x: c.x, y: c.y, s, check, fundo: BG, txt, cor: COR[id], okCor: id === "c128" ? P.salvia : P.mostarda });
}


/** o clique do encaixe ecoa num contorno fino da etiqueta que se abre e some */
function clickRing(id, c, f) {
  if (!c.dock) return "";
  const legEnd = ORD[id].legs.find((L) => L.to === c.dock);
  if (!legEnd) return "";
  const a = legEnd.span[1];
  const u = lin(f, a + 1, a + 14);
  if (u <= 0 || u >= 1) return "";
  const k = 1 + 0.38 * prog(u, 0, 1, "entrar");
  const alpha = 0.6 * (1 - prog(u, 0, 1, "desenhar"));
  return `<path d="${TICKET_D}" fill="none" stroke="${P.carvao}" stroke-width="${n(2 / k)}" stroke-opacity="${n(alpha)}" transform="translate(${n(c.x)} ${n(c.y)}) scale(${n(k)}) translate(${-TAG_W / 2} ${-TAG_H / 2})"/>`;
}

/* ------------------------------------------------------------------------ */
/* A linha: faixa, trilhas acesas, ramais e nós                              */
/* ------------------------------------------------------------------------ */

/** visita: quando cada comanda passa por cada nó (para o ramal aceso e o ponto "feito") */
const VISITS = (() => {
  const v = {};
  const mark = (node, f, ordem) => {
    if (!v[node] || f < v[node].f) v[node] = { f, ordem };
  };
  for (const id of ["c128", "c232"]) {
    const o = ORD[id];
    mark(o.start, T[id].nasce[1], id);
    for (const L of o.legs) mark(L.to, L.span[1], id);
  }
  // o #232 passa pela moto e pelo mapa sem encaixar: o ramal acende quando ele cruza o x do nó
  const L = ORD.c232.legs[0];
  const [a, b] = L.span;
  for (const node of ["moto", "mapa"]) {
    const x = PORT[node].x;
    let q = a;
    for (let f = a; f <= b; f += 0.25) {
      const p = comandaAt("c232", f);
      if (p.x <= x) {
        q = f;
        break;
      }
    }
    v[node] = { f: q, ordem: "c232" };
  }
  // o passe: primeiro o #128 (mostarda), depois o nascimento do #232 (sálvia)
  v.passe = { f: T.c128.legs.passe[1], ordem: "c128", depois: { f: T.c232.nasce[1], ordem: "c232" } };
  return v;
})();

function faixaSvg(f) {
  const pul = pulse(f, T.faixaPulsa[0], T.faixaPulsa[1], 1.7, "mover", T.faixaPulsa[0] + 4);
  const bh = BAND * pul;
  const y0 = LINE_Y - bh / 2;
  const x0 = LINE_X0 - 4;
  let s = el("rect", { x: x0, y: y0, width: LINE_X1 - x0, height: bh, rx: bh / 2, fill: P.pedra, stroke: P.carvao, "stroke-width": STROKE.contorno });
  // a faixa esvazia no recolhimento, do passe para o relógio
  const lx = luzX(f);
  const cut = f < LUZ.volta[0] ? LINE_X1 : f > LUZ.volta[1] ? LINE_X0 : lx;
  // a abertura: a faixa acende em mostarda claro atrás da luz e apaga devagar (o restaurante ligando)
  const acesa = 1 - prog(f, LUZ.ida[1] + 2, LUZ.ida[1] + 24, "mover");
  if (f > LUZ.ida[0] && acesa > 0.001) {
    const hx = f <= LUZ.ida[1] ? lx : LINE_X1;
    const ih0 = bh - 6;
    if (hx - LINE_X0 > 1) s += el("rect", { x: LINE_X0, y: LINE_Y - ih0 / 2, width: hx - LINE_X0, height: ih0, rx: ih0 / 2, fill: mixColor(P.pedra, P.mostarda200, acesa) });
  }
  const lane = (lo, hi, cor) => {
    const a = Math.max(lo, LINE_X0);
    const b = Math.min(hi, cut);
    if (b - a < 1) return "";
    const ih = bh - 6; // a trilha: 14 de 20
    return el("rect", { x: a, y: LINE_Y - ih / 2, width: b - a, height: ih, rx: ih / 2, fill: cor });
  };
  const t1 = trailOf("c128", f);
  if (t1) s += lane(t1[0], t1[1], COR.trilha128);
  const t2 = trailOf("c232", f);
  if (t2) s += lane(t2[0], t2[1], COR.trilha232);
  return s;
}

function ramaisSvg(f) {
  let s = "";
  for (const node of NODES) {
    const p = PORT[node];
    if (p.side === "end") continue;
    const d = `M${p.x} ${LINE_Y}V${p.y}`;
    s += el("path", { d, stroke: CONN, "stroke-width": STROKE.conector });
    const v = VISITS[node];
    if (!v) continue;
    const u = openOf(PORT_WIN[node], f);
    const lit = prog(f, v.f - 6, v.f, "desenhar") * (f >= T.fold[PORT_WIN[node]] ? u : 1);
    s += strokeReveal(d, lit, "start", { stroke: v.ordem === "c128" ? COR.trilha128 : COR.trilha232, "stroke-width": 5, "stroke-linecap": "round" });
  }
  return s;
}

function noSvg(node, f) {
  const p = PORT[node];
  const v = VISITS[node];
  let r = 10;
  let feito = 0;
  let cor = COR.trilha128;
  if (v) {
    r *= pulse(f, v.f, v.f + 6, 1.25, "mover", v.f + 2);
    const ordem = v.depois && f >= v.depois.f ? v.depois : v;
    cor = ordem.ordem === "c128" ? COR.trilha128 : COR.trilha232;
    feito = prog(f, v.f, v.f + 6, "ponto") * (1 - prog(f, T.drena[0], T.drena[0] + 10, "sair"));
  }
  // a luz passa pelo nó (abertura e fecho)
  const ti = quandoIda(p.x);
  const tv = quandoVolta(p.x);
  r *= pulse(f, ti - 1, ti + 6, 1.35, "mover", ti + 1.5) * pulse(f, tv - 1, tv + 6, 1.2, "mover", tv + 1.5);
  // a batida: os nós pulsam junto com os colchetes
  const B = T.batida;
  r *= pulse(f, B.start, B.start + 12, 1.2, "mover", B.start + 4);
  let s = el("circle", { cx: p.x, cy: p.y, r, fill: P.branco, ...strokeAttrs() });
  if (feito > 0.001) s += el("circle", { cx: p.x, cy: p.y, r: r * 0.5 * feito, fill: cor });
  return s;
}

/** a luz: disco mostarda com contorno e ponto branco (a ficha do login), com halo de papel */
function luzSvg(f) {
  const x = luzX(f);
  if (x === null) return "";
  let s = 1;
  if (f <= LUZ.ida[1] + 4) s = prog(f, LUZ.ida[0] - 4, LUZ.ida[0] + 2, "ponto") * (1 - prog(f, LUZ.ida[1], LUZ.ida[1] + 4, "sair"));
  else s = prog(f, LUZ.volta[0] - 4, LUZ.volta[0] + 2, "ponto") * (1 - prog(f, LUZ.volta[1], LUZ.volta[1] + 4, "sair"));
  if (s <= 0.001) return "";
  const r = 13 * s;
  return el("circle", { cx: x, cy: LINE_Y, r: r + 7 * s, fill: BG }) + el("circle", { cx: x, cy: LINE_Y, r, fill: P.mostarda, ...strokeAttrs(2.5) }) + el("circle", { cx: x, cy: LINE_Y, r: 0.36 * r, fill: P.branco });
}

/* ------------------------------------------------------------------------ */
/* Colchetes terracota (o canto da marca do login)                           */
/* ------------------------------------------------------------------------ */

/** L com o canto de fora arredondado (r) e espessura k, braços de comprimento A, a partir do canto (x, y) */
function bracketD(corner, x, y, A, k, r) {
  const sx = corner === "tr" || corner === "br" ? -1 : 1;
  const sy = corner === "bl" || corner === "br" ? -1 : 1;
  const X = (u) => n(x + sx * u);
  const Y = (v) => n(y + sy * v);
  const sw = sx * sy > 0 ? 1 : 0;
  const rr = Math.min(r, A);
  const ri = Math.max(0.5, rr - k);
  let d = `M${X(0)} ${Y(A)}L${X(0)} ${Y(rr)}A${n(rr)} ${n(rr)} 0 0 ${sw} ${X(rr)} ${Y(0)}L${X(A)} ${Y(0)}L${X(A)} ${Y(k)}`;
  d += k < rr ? `L${X(rr)} ${Y(k)}A${n(ri)} ${n(ri)} 0 0 ${1 - sw} ${X(k)} ${Y(rr)}` : `L${X(k)} ${Y(k)}`;
  return d + `L${X(k)} ${Y(A)}Z`;
}

const BR_ORDER = ["salao", "kds", "cozinha", "passe", "caixa", "moto", "mapa", "porta"];

function bracketSvg(id, f) {
  const u = openOf(id, f);
  if (u <= 0.02) return "";
  const B = T.batida;
  const i = BR_ORDER.indexOf(id);
  const b0 = B.start + B.step * i;
  // presença: estação ativa (cresce 6 q, recolhe 8 q) ou a batida (cresce e fica até dobrar)
  let ativo = 0;
  for (const [a, z] of T.active[id] || []) ativo = Math.max(ativo, prog(f, a, a + 6, "entrar") * (1 - prog(f, z, z + 8, "sair")));
  const pres = Math.max(ativo, prog(f, b0, b0 + B.grow, "entrar"));
  if (pres <= 0.001) return "";
  const sr = shownRect(id, u);
  const spec = BRACKET[id];
  const cx = spec.c === "tr" || spec.c === "br" ? sr.x + sr.w : sr.x;
  const cy = spec.c === "bl" || spec.c === "br" ? sr.y + sr.h : sr.y;
  // ativo, o colchete é mais longo e mais grosso (14 px: 4,5 px CSS no celular); na batida, 10
  const A = Math.min((58 + 14 * ativo) * pres, sr.w, sr.h);
  let k = 10 + 4 * ativo;
  for (const [a] of T.active[id] || []) k += 4 * (pulse(f, a + 2, a + 12, 2, "mover", a + 5) - 1);
  k += 8 * (pulse(f, b0, b0 + B.swell, 2, "mover", b0 + 3) - 1);
  const d = bracketD(spec.c, cx, cy, A, Math.min(k, A), 14);
  const under = spec.o < 1 ? el("path", { d, fill: P.papel }) : "";
  return under + el("path", { d, fill: P.terracota, opacity: spec.o < 1 ? spec.o : null });
}

/* ------------------------------------------------------------------------ */
/* Janelas                                                                   */
/* ------------------------------------------------------------------------ */

function janela(ctx, id, f, layers) {
  const u = openOf(id, f);
  if (u <= 0.001) return "";
  const r = WIN[id];
  const sr = shownRect(id, u);
  if (sr.w < 0.5 || sr.h < 0.5) return "";
  const corner = BRACKET[id]?.c || null;
  return windowSvg(ctx, {
    rect: sr,
    local: u < 1 ? { w: r.w, h: r.h } : null,
    corner,
    radius: Math.min(14, sr.w, sr.h),
    fill: ART[id].fundo,
    layers: layers.filter((L) => L && L.svg).map((L) => ({ kind: "propria", p: 1, ...L })),
    frame: FRAME(activeOf(id, f)),
  });
}

const L4 = (e, mod, extra = []) => [
  { name: "chao", svg: mod.chao ? mod.chao(e) : "" },
  { name: "objetos", svg: mod.objetos ? mod.objetos(e) : "" },
  { name: "suspensos", svg: mod.suspensos ? mod.suspensos(e) : "" },
  ...extra,
  { name: "pessoas", svg: mod.pessoas ? mod.pessoas(e) : "" },
];

/** cor da telinha da maquininha na mão do Rafa, acompanhando a face da MAQ */
const TELA_COR = { inicio: P.salvia200, pedido: P.terracota500, enviado: P.salvia, pronto: P.mostarda, pix: P.branco, pago: P.salvia };

function maqFace(f) {
  let face = { de: "inicio" };
  for (const [a, de, para] of T.maqFaces) {
    if (f < a) break;
    face = f < a + 6 ? { de, para, t: prog(f, a, a + 6, "girar") } : { de: para };
  }
  return face;
}

function janelaSalao(ctx, f) {
  const face = maqFace(f);
  const e = {
    pede: upDown(f, T.pede),
    toque: upDown(f, T.toque, "mover", "mover"),
    tela: TELA_COR[face.para && face.t > 0.5 ? face.para : face.de],
    luminaria: wave(f, T.lamp[0], T.lamp[1], 2, 1),
    voa: prog(f, T.voa[0], T.voa[1], "mover"),
    recebe: prog(f, T.recebe[0], T.recebe[1], "mover"),
    pousa: prog(f, T.pousa[0], T.pousa[1], "mover"),
    solta: prog(f, T.solta[0], T.solta[1], "mover"),
    pix: upDown(f, T.pix, "mover", "mover"),
    celular: upDown(f, T.celular, "mover", "mover"),
    come: Math.max(...T.come.map((c) => upDown(f, c, "mover", "mover"))),
    status: mixColor(P.terracota, P.salvia, prog(f, T.mesaLivre[0], T.mesaLivre[1], "linear")),
  };
  return janela(ctx, "salao", f, [
    { name: "chao", svg: SALAO.chao(e) },
    { name: "objetos", svg: SALAO.objetos(e) },
    { name: "suspensos", svg: SALAO.suspensos(e) },
    { name: "rafa", svg: SALAO.rafa(e) },
    { name: "mesa", svg: SALAO.mesa(e) },
    { name: "clientes", svg: SALAO.clientes(e) },
    { name: "voando", svg: SALAO.bandejaVoando(e) },
  ]);
}

function janelaMaq(ctx, f) {
  return janela(ctx, "maq", f, L4({ face: maqFace(f), toque: lin(f, T.luva[0], T.luva[1]) }, MAQ));
}

function tempos(f) {
  const P3 = T.pracas;
  return [lin(f, P3.grelha[0], P3.grelha[1]), lin(f, P3.fritadeira[0], P3.fritadeira[1]), lin(f, P3.bar[0], P3.bar[1])];
}

function janelaKds(ctx, f) {
  const K = T.kds;
  const [v0, v1] = K.vivo;
  const vivo = f > v0 && f < v1 ? 0.6 + 0.4 * Math.cos((2 * Math.PI * (f - v0)) / 19) : 1;
  const e = { ctx, chega: prog(f, K.chega[0], K.chega[1], "entrar"), divide: prog(f, K.divide[0], K.divide[1], "mover"), sai: prog(f, K.sai[0], K.sai[1], "sair"), tempo: tempos(f), aoVivo: vivo };
  return janela(ctx, "kds", f, L4(e, KDS));
}

function janelaCozinha(ctx, f) {
  const [a0, a1] = T.cozinhaAtiva;
  const e = {
    tempo: tempos(f),
    ativo: prog(f, a0, a0 + 4, "linear") * (1 - prog(f, a1, a1 + 6, "linear")),
    fase: f >= a0 && f < a1 + 6 ? (((f - a0) / 24) % 1 + 1) % 1 : 0,
    vira: Math.max(...T.vira.map((v) => upDown(f, v, "mover", "mover"))),
    viraA: lin(f, T.viraA[0], T.viraA[1]),
    viraB: lin(f, T.viraB[0], T.viraB[1]),
    cesto: upDown(f, T.cesto, "mover", "mover"),
    copo: prog(f, T.copo[0], T.copo[1], "mover"),
  };
  return janela(ctx, "cozinha", f, L4(e, COZINHA));
}

function janelaPasse(ctx, f) {
  const [s0, s1, s2, s3] = T.sino;
  const e = {
    ctx,
    itens: T.itens.map(([a, b]) => prog(f, a, b, "mover")),
    sino: prog(f, s0, s1, "ponto") * (1 - prog(f, s2, s3, "sair")),
    bate: f < s0 + 3 ? prog(f, s0, s0 + 3, "mover") : 1 - prog(f, s0 + 3, s0 + 6, "mover"),
    bandejaSai: prog(f, T.bandejaSai[0], T.bandejaSai[1], "sair"),
    sacola: prog(f, T.sacola[0], T.sacola[1], "entrar"),
    confere: 3 * lin(f, T.confere[0], T.confere[1]),
    etiqueta: prog(f, T.etiqueta[0], T.etiqueta[1], "ponto"),
    sacolaSai: prog(f, T.sacolaSai[0], T.sacolaSai[1], "sair"),
  };
  return janela(ctx, "passe", f, L4(e, PASSE));
}

function janelaCaixa(ctx, f) {
  const e = { sobe: prog(f, T.sobe[0], T.sobe[1], "entrar"), libera: prog(f, T.libera[0], T.libera[1], "mover"), nota: prog(f, T.nota[0], T.nota[1], "entrar") };
  return janela(ctx, "caixa", f, L4(e, CAIXA));
}

/** a rua acelera, corre e freia (posição = integral da velocidade) */
function roadOffset(f) {
  const v = 2.6;
  const [a, b, c, d] = T.rua;
  if (f <= a) return 0;
  if (f <= b) return (v * (f - a) ** 2) / (2 * (b - a));
  const ramp = (v * (b - a)) / 2;
  if (f <= c) return ramp + v * (f - b);
  const run = ramp + v * (c - b);
  const u = Math.min(f, d) - c;
  return run + v * u - (v * u * u) / (2 * (d - c));
}

function janelaMoto(ctx, f) {
  const off = roadOffset(f);
  const speed = roadOffset(f + 0.5) - roadOffset(f - 0.5);
  const e = { faixas: off, vento: clamp01(speed / 2.6), etiqueta: prog(f, T.motoEtq[0], T.motoEtq[1], "ponto") * (1 - prog(f, T.desce[0], T.desce[0] + 4, "sair")) };
  const p = 1 - prog(f, T.desce[0], T.desce[1], "mover");
  let rider = p > 0.001 ? MOTO.pessoas(e) : "";
  if (rider && p < 1) {
    // desce da moto e sai pela esquerda, o lado da frente primeiro
    const R = MOTO.RIDER_BOX;
    const hide = (1 - p) * (R.w + 24);
    rider = `<g clip-path="${ctx.clipRect({ x: R.x + hide - 24 * (1 - p), y: -2, w: WIN.moto.w + 4, h: WIN.moto.h + 4 })}"><g transform="translate(${n(-24 * (1 - p))} 0)">${rider}</g></g>`;
  }
  return janela(ctx, "moto", f, [{ name: "chao", svg: MOTO.chao(e) }, { name: "objetos", svg: MOTO.objetos(e) }, { name: "pessoas", svg: rider }]);
}

function rotaProgress(f) {
  const L = ORD.c232.legs[0];
  const [a, b] = L.span;
  const u = prog(f, a, b, "mover");
  return clamp01((u - T.rota.de) / (T.rota.ate - T.rota.de));
}

function janelaMapa(ctx, f) {
  const e = { rota: rotaProgress(f), pino: lin(f, T.pino[0], T.pino[1]), fria: lin(f, T.fria[0], T.fria[1]), apaga: 0, pinoSai: 0 };
  return janela(ctx, "mapa", f, L4(e, MAPA));
}

function janelaPorta(ctx, f) {
  const e = { ctx, abre: prog(f, T.abre[0], T.abre[1], "mover"), entrega: lin(f, T.entrega[0], T.entrega[1]), ergue: prog(f, T.ergue[0], T.ergue[1], "entrar") };
  const p = prog(f, T.leo[0], T.leo[1], "entrar");
  return janela(ctx, "porta", f, [
    { name: "chao", svg: PORTA.chao(e) },
    { name: "objetos", svg: PORTA.objetos(e) },
    { name: "porta", svg: PORTA.porta(e) },
    { name: "pessoas", svg: p > 0 ? PORTA.pessoas({ ...e, chega: 1 }) : "", kind: p < 1 ? "deslizar" : "propria", p: Math.max(p, 0.0001), opts: { de: "dir", dist: 30 } },
  ]);
}

const DRAW_WINDOW = { salao: janelaSalao, maq: janelaMaq, kds: janelaKds, cozinha: janelaCozinha, passe: janelaPasse, moto: janelaMoto, mapa: janelaMapa, porta: janelaPorta, caixa: janelaCaixa };

/* ------------------------------------------------------------------------ */
/* Decoração: a constelação em volta da linha que viaja com as janelas       */
/* ------------------------------------------------------------------------ */

const DECOR = [
  { id: "barra.caixa", kind: "bar", win: "caixa", p0: { x: 400, y: 572, w: 84, h: 20 }, p1: { x: 222, y: 908, w: 132, h: 26 }, fill: P.terracota200, cap: P.terracota },
  { id: "hachura", kind: "hatch", win: "maq", p0: { x: 452, y: 476, w: 22, h: 44 }, p1: { x: 588, y: 236, w: 27, h: 90 } },
  { id: "carvao", kind: "sq", win: "kds", p0: { x: 690, y: 488, w: 16, h: 16 }, p1: { x: 630, y: 168, w: 18, h: 18 }, fill: P.carvao },
  { id: "barra.kds", kind: "bar", win: "kds", p0: { x: 702, y: 566, w: 76, h: 18 }, p1: { x: 690, y: 186, w: 124, h: 24 }, fill: P.mostarda200, cap: P.carvao },
  { id: "aba.salvia", kind: "bar", win: "moto", vertical: true, p0: { x: 948, y: 562, w: 18, h: 40 }, p1: { x: 1196, y: 848, w: 27, h: 100 }, fill: P.salvia, cap: P.salvia800 },
  { id: "mostarda", kind: "sq", win: "mapa", p0: { x: 910, y: 482, w: 24, h: 24 }, p1: { x: 892, y: 952, w: 34, h: 34 }, fill: P.mostarda },
  { id: "vazado", kind: "hollow", win: "moto", p0: { x: 1036, y: 498, w: 14, h: 14 }, p1: { x: 1112, y: 872, w: 20, h: 20 } },
];
const NODE_INK = inkOver(0.55, BG);
const mixRect = (a, b, t) => (t <= 0 ? a : t >= 1 ? b : { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });
const rectEl = (r, fill, extra = {}) => el("rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill, stroke: NODE_INK, "stroke-width": STROKE.janela, ...extra });

function decorSvg(c, f) {
  const r = mixRect(c.p0, c.p1, openOf(c.win, f));
  switch (c.kind) {
    case "sq":
      return rectEl(r, c.fill);
    case "hollow":
      return rectEl(r, P.branco, { stroke: P.carvao, "stroke-width": 1.75 });
    case "hatch": {
      let s = rectEl(r, P.papel);
      for (let y = r.y + 6; y < r.y + r.h - 3; y += 6.5) s += `<path d="M${n(r.x + 4)} ${n(y)}H${n(r.x + r.w - 4)}" stroke="${P.carvao}" stroke-width="${STROKE.detalhe}"/>`;
      return s;
    }
    case "bar": {
      const v = !!c.vertical;
      const capL = v ? r.w : r.h;
      const body = v ? { x: r.x, y: r.y, w: r.w, h: Math.max(0, r.h - capL) } : { x: r.x, y: r.y, w: Math.max(0, r.w - capL), h: r.h };
      const cap = v ? { x: r.x, y: r.y + r.h - capL, w: r.w, h: capL } : { x: r.x + r.w - capL, y: r.y, w: capL, h: r.h };
      return (body.w > 0.5 && body.h > 0.5 ? rectEl(body, c.fill) : "") + rectEl(cap, c.cap);
    }
    default:
      return "";
  }
}

/* ------------------------------------------------------------------------ */
/* Camadas e filme                                                           */
/* ------------------------------------------------------------------------ */

const WINDOWS = ["salao", "maq", "kds", "cozinha", "passe", "moto", "mapa", "porta", "caixa"];
export const LAYER_KEYS = Object.freeze([
  "faixa",
  "ramais",
  ...WINDOWS.map((w) => `janela.${w}`),
  ...DECOR.map((d) => `peca.${d.id}`),
  ...NODES.map((s) => `no.${s}`),
  ...BR_ORDER.map((b) => `colchete.${b}`),
  "relogio",
  "luz",
  "comanda.c128",
  "comanda.c232",
]);
const AT = new Map(LAYER_KEYS.map((k, i) => [k, i]));

export function buildFilm({ raw = false } = {}) {
  const errors = new Map();
  function layers(f, ctxFor) {
    if (!raw && f >= T.still) f = 0;
    const out = new Array(LAYER_KEYS.length).fill("");
    const put = (key, fn) => {
      const i = AT.get(key);
      try {
        out[i] = fn(ctxFor(i)) || "";
      } catch (e) {
        errors.set(key, String(e?.stack || e));
      }
    };
    put("faixa", () => faixaSvg(f));
    put("ramais", () => ramaisSvg(f));
    // janela dobrada não desenha nem registra recortes (a emenda compara o quadro inteiro, defs incluídas)
    for (const w of WINDOWS) put(`janela.${w}`, (ctx) => (openOf(w, f) > 0.001 ? DRAW_WINDOW[w](ctx, f) : ""));
    for (const d of DECOR) put(`peca.${d.id}`, () => decorSvg(d, f));
    for (const s of NODES) put(`no.${s}`, () => noSvg(s, f));
    for (const b of BR_ORDER) put(`colchete.${b}`, () => bracketSvg(b, f));
    put("relogio", () => relogio({ cx: CLOCK.cx, cy: CLOCK.cy, r: CLOCK.r, minutos: keys(f, T.clock), pulso: pulse(f, LUZ.ida[0] - 4, LUZ.ida[0] + 6, 1.06, "mover", LUZ.ida[0]) * pulse(f, LUZ.volta[1] - 2, LUZ.volta[1] + 8, 1.06, "mover", LUZ.volta[1] + 2) }));
    put("luz", () => luzSvg(f));
    put("comanda.c128", () => comandaSvg("c128", f));
    put("comanda.c232", () => comandaSvg("c232", f));
    return out;
  }
  const draw = (f, ctx) => layers(f, () => ctx).join("");
  return { duration: DURATION, frames: TOTAL, draw, layers, LAYER_KEYS, errors, CUES: T, SCENES };
}

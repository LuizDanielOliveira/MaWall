/**
 * B8 — o centro, procedural (03-storyboard-final §2.3, §4 e §9 B8).
 * Tudo em coordenadas do MASTER 1440x1440; cada funcao recebe os numeros do
 * quadro (progressos 0..1, angulos) e devolve um <g> com o id do storyboard:
 *   mk.tl|tr|br|bl  cantos da marca (L exato em k = 8 -> colchete em k = 1,125)
 *   mk.dot          o ponto (pessoas no centro)
 *   mk.ring / ro.*  o anel que engorda ate a rosca de 5 segmentos
 *   ro.trail        o rastro aceso (barra de progresso, borda de ataque radial)
 *   fi              a ficha do pedido (r 11, terracota500, ponto branco)
 *   nd.*  nr.*      nos de porta (vazio/encaixado/feito) e nos da borda da rosca
 *   tr.*            raios (conectores radiais), cx.pronto + nq.pronto, pl.*
 *   ld.*            ladrilhos (dobradica a partir do canto do no; quarto de disco no canto)
 *   jn.*            molduras e mascaras das 12 janelas (canto-memoria r 48)
 * O pôster (q 0) e marca({}) + anel({}) + decor.tampas(): o anel do pôster e
 * um <circle> uniforme SEM contorno (o giro de +24/-24 graus fica invisivel).
 */
import { MARK, RING, STROKE } from "../style.js";
import { CENTER, DONUT, LAYOUT_FINAL, WINDOW_FILL, M, cantoPath, cornerOuterInMark, polar } from "../layout-final.mjs";
import { P, C, n, OUT, CON, INK_ALPHA, ink, mix, arcPath, rect, circle, path, roundedPolyline, pathLength, pointAt, subD, clamp01, lerp, scaleAt } from "./kit-b.mjs";

const cx = CENTER.x;
const cy = CENTER.y;
const ESTACOES = ["salao", "cozinha", "entrega", "caixa"];
const CANTO_DE = { salao: "tl", cozinha: "tr", entrega: "br", caixa: "bl" };
export const OPAC = { tl: MARK.corners.tl.opacity, tr: MARK.corners.tr.opacity, br: MARK.corners.br.opacity, bl: MARK.corners.bl.opacity };

/* ------------------------------------------------------------ a marca --- */

/**
 * Um canto: k = 8 e o L do BrandMark; k = 9/8 e o colchete de 9 px.
 * Os cantos a 0,72 (TR, BL) levam por baixo uma "mascara" cor de papel com o
 * mesmo desenho: o que passa por tras (raios no Q02, ladrilhos no Q03, fundo
 * de janela sob o colchete) nao vaza pela transparencia, e o canto tem sempre
 * a cor exata da marca sobre o papel. No pôster a mascara e papel sobre papel:
 * invisivel, o q 0 fica identico pixel a pixel.
 */
export function canto(corner, { k = 8, ox, oy, s = 1, mascara = true } = {}) {
  const o = ox == null ? cornerOuterInMark(corner) : { x: ox, y: oy };
  const d = cantoPath(corner, k, o.x, o.y);
  const t = s !== 1 ? ` ${scaleAt(s, s, o.x, o.y)}` : "";
  const under = mascara && OPAC[corner] < 1 ? `<path d="${d}" fill="${P.papel}"${t}/>` : "";
  return `${under}<path id="mk.${corner}" d="${d}" fill="${MARK.color}" opacity="${OPAC[corner]}"${t}/>`;
}

/** o ponto: escala 1 no pôster (inspira 0,96 / batida 1,04). */
export const ponto = ({ s = 1 } = {}) => `<circle id="mk.dot" cx="${cx}" cy="${cy}" r="${MARK.dot.r * MARK.scale}" fill="${MARK.color}" ${s !== 1 ? scaleAt(s, s, cx, cy) : ""}/>`;

/** a marca inteira como no pôster (cantos em k = 8, ponto, anel). */
export function marca({ k = 8, pos = {}, ring = true, dot = 1 } = {}) {
  const cantos = ["tl", "tr", "br", "bl"].map((c) => canto(c, { k: typeof k === "number" ? k : k[c] ?? 8, ...(pos[c] ? { ox: pos[c].x, oy: pos[c].y } : {}) })).join("");
  return `<g id="mk">${cantos}${ring ? anel({}) : ""}${ponto({ s: dot })}</g>`;
}

/* ------------------------------------------------------------- a rosca --- */

const SEGS = RING.segments;
const R_MID = RING.rMid;
const ANEL_COR = mix(P.papel, MARK.color, MARK.ring.opacity); // terracota 25 % sobre o papel

/** largura do traco do anel -> rosca (12 no pôster, 44 montada). */
const larg = (morph) => lerp(MARK.ring.strokeWidth * MARK.scale, RING.rOuter - RING.rInner, clamp01(morph));

/** extensao (graus) de cada segmento com os vaos abertos por progresso. */
function extents(segs) {
  const p = (i) => clamp01(segs[(i + SEGS.length) % SEGS.length] ?? 0);
  return SEGS.map((g, i) => {
    const gapPrev = RING.gapDeg * Math.max(p(i), p(i - 1)); // vao antes
    const gapNext = RING.gapDeg * Math.max(p(i), p(i + 1)); // vao depois
    return { ...g, a0: g.from - RING.gapDeg / 2 + gapPrev / 2, a1: g.to + RING.gapDeg / 2 - gapNext / 2, p: p(i), closedNext: gapNext === 0 };
  });
}

/**
 * O anel do pôster ou a rosca em formacao (sem rastro nem contorno).
 *   morph 0..1  espessura 12 -> 44 em volta de r 92 (mover)
 *   segs [5]    separacao de cada segmento 0..1 (cor apagada + contorno + vao)
 *   rot graus   giro do conjunto (-24 -> 0 na ida; 0 -> +24 na volta)
 *   respira     escala do anel no Q02 (1 -> 1,04 -> 1)
 */
export function anel({ morph = 0, segs = [0, 0, 0, 0, 0], rot = 0, respira = 1 } = {}) {
  const w = larg(morph);
  if (morph <= 0 && segs.every((v) => !v)) {
    return `<circle id="mk.ring" cx="${cx}" cy="${cy}" r="${R_MID}" fill="none" stroke="${MARK.color}" stroke-width="${n(w)}" opacity="${MARK.ring.opacity}"${respira !== 1 ? ` ${scaleAt(respira, respira, cx, cy)}` : ""}/>`;
  }
  const r0 = R_MID - w / 2;
  const r1 = R_MID + w / 2;
  const ex = extents(segs);
  // segmentos ainda colados e sem cor propria viram um arco so (sem costura de antialias)
  const runs = []; // grupos de segmentos colados ainda na cor do anel
  const solos = [];
  let run = null;
  ex.forEach((g, i) => {
    if (g.p === 0) {
      if (run) run.a1 = g.a1;
      else run = { a0: g.a0, a1: g.a1, first: i };
      if (!g.closedNext) {
        runs.push(run);
        run = null;
      }
    } else {
      if (run) runs.push(run);
      run = null;
      solos.push(`<path id="ro.${g.id}" d="${arcPath(cx, cy, r0, r1, g.a0, g.a1)}" fill="${mix(ANEL_COR, g.base, g.p)}"/>`);
    }
  });
  if (run) {
    // o anel e fechado: o ultimo grupo continua no primeiro
    if (runs.length && runs[0].first === 0 && run.first !== 0) runs[0] = { a0: run.a0, a1: runs[0].a1 + 360 };
    else runs.push(run);
  }
  const out = [...runs.map((r) => `<path d="${arcPath(cx, cy, r0, r1, r.a0, r.a1)}" fill="${ANEL_COR}"/>`), ...solos];
  return `<g id="ro.base"${rot ? ` transform="rotate(${n(rot)} ${cx} ${cy})"` : ""}>${out.join("")}</g>`;
}

/** contornos dos segmentos (alfa = separacao de cada um). */
export function roscaContornos({ morph = 1, segs = [1, 1, 1, 1, 1], rot = 0 } = {}) {
  const w = larg(morph);
  const r0 = R_MID - w / 2;
  const r1 = R_MID + w / 2;
  const ex = extents(segs);
  const s = ex
    .filter((g) => g.p > 0)
    .map((g) => `<path d="${arcPath(cx, cy, r0, r1, g.a0, g.a1)}" fill="none" ${OUT} stroke-opacity="${n(g.p)}"/>`)
    .join("");
  return `<g id="ro.contornos"${rot ? ` transform="rotate(${n(rot)} ${cx} ${cy})"` : ""}>${s}</g>`;
}

/**
 * O rastro aceso de -170 graus ate theta (segue a ficha; so horario na ida,
 * so anti-horario na volta). Desenha so os preenchimentos acesos.
 */
export function rastro({ theta = -170, from = -170, rot = 0 } = {}) {
  if (theta <= from) return `<g id="ro.trail"></g>`;
  const ex = extents([1, 1, 1, 1, 1]);
  const s = ex
    .map((g) => {
      const a0 = Math.max(g.a0, from);
      const a1 = Math.min(g.a1, theta);
      return a1 > a0 ? `<path d="${arcPath(cx, cy, RING.rInner, RING.rOuter, a0, a1)}" fill="${g.aceso}"/>` : "";
    })
    .join("");
  return `<g id="ro.trail"${rot ? ` transform="rotate(${n(rot)} ${cx} ${cy})"` : ""}>${s}</g>`;
}

/** rosca completa na ordem do storyboard: base, rastro, contornos. */
export function rosca({ morph = 1, segs = [1, 1, 1, 1, 1], rot = 0, theta = -170, respira = 1 } = {}) {
  if (morph <= 0 && segs.every((v) => !v)) return anel({ respira });
  return `<g id="ro">${anel({ morph, segs, rot })}${morph >= 1 ? rastro({ theta, rot }) : ""}${roscaContornos({ morph, segs, rot })}</g>`;
}

/* ------------------------------------------------------------ a ficha --- */

export function ficha({ x, y, s = 1, opacity = 1 } = {}) {
  if (opacity <= 0) return `<g id="fi" opacity="0"></g>`;
  const r = RING.pedidoR;
  return `<g id="fi"${opacity < 1 ? ` opacity="${n(opacity)}"` : ""}${s !== 1 ? ` ${scaleAt(s, s, x, y)}` : ""}>${circle(x, y, r, P.terracota500)}<circle cx="${n(x)}" cy="${n(y)}" r="3.5" fill="${P.branco}"/></g>`;
}

/**
 * Máscaras da ficha (§2.4): ao nascer e ao mergulhar ela fica SOB o ponto
 * (some dentro do disco r 44); na travessia da Cozinha fica SOB C3. Use
 * `<g mask="url(#id)">ficha</g>` com o id devolvido em `id`.
 */
export function mascaraForaDoPonto(prefix = "") {
  const id = `${prefix}mask-fora-ponto`;
  return { id, defs: `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="1440"><rect width="1440" height="1440" fill="#fff"/><circle cx="${cx}" cy="${cy}" r="${MARK.dot.r * MARK.scale}" fill="#000"/></mask>` };
}
export function mascaraForaDeC3(prefix = "") {
  const id = `${prefix}mask-fora-c3`;
  const w = LAYOUT_FINAL.W.C3;
  return { id, defs: `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="1440" height="1440"><rect width="1440" height="1440" fill="#fff"/><rect x="${w.x}" y="${w.y}" width="${w.w}" height="${w.h}" fill="#000"/></mask>` };
}

const NODE_R = Math.hypot(LAYOUT_FINAL.blocks.salao.node.x - cx, LAYOUT_FINAL.blocks.salao.node.y - cy); // 203,6
export const fichaNoTrilho = (deg) => polar(R_MID, deg);
/** salto pelo raio da estacao: t = 0 no trilho (r 92), 1 no no de porta. */
export const fichaSalto = (estacao, t) => polar(lerp(R_MID, NODE_R, clamp01(t)), DONUT.rays[estacao]);
/** nascer (t 0 -> 1: r 0 -> 92 no raio de -170) e mergulhar (186 -> r 0). */
export const fichaRaio = (deg, t) => polar(R_MID * clamp01(t), deg);

/** o caminho do passe (Q09): base de C3 -> quebra -> trilho em 0 graus -> 45 graus. */
const PASSE_LINHA = roundedPolyline([[952, 602], [952, 650], [cx + R_MID, 650]], 12);
const PASSE_ARCO = R_MID * (Math.PI / 4);
export const PASSE_LEN = pathLength(PASSE_LINHA) + PASSE_ARCO;
export function fichaPasse(u) {
  const s = clamp01(u) * PASSE_LEN;
  const l = pathLength(PASSE_LINHA);
  if (s <= l) return pointAt(PASSE_LINHA, s);
  return polar(R_MID, ((s - l) / R_MID) * (180 / Math.PI));
}

/* -------------------------------------------------------------- os nos --- */

/** no de porta: vazio (branco) -> encaixado (ficha dentro, 1 px de folga) -> feito (salvia). */
export function noPorta({ estacao, estado = "vazio", s = 1, p = 1 } = {}) {
  const k = clamp01(p) * s;
  if (k <= 0) return `<g id="nd.${estacao}"></g>`;
  const { x, y } = LAYOUT_FINAL.blocks[estacao].node;
  const fill = estado === "feito" ? P.salvia : P.branco;
  let inner = "";
  if (estado === "encaixado") inner = `${circle(x, y, 9.4, P.terracota500)}<circle cx="${x}" cy="${y}" r="3" fill="${P.branco}"/>`;
  return `<g id="nd.${estacao}" ${scaleAt(k, k, x, y)}>${circle(x, y, DONUT.nodeR, fill)}${inner}</g>`;
}

/** no da borda da rosca (r 114). ang em graus: -135, -45, 0, 45, 135. */
export function noRosca({ ang, p = 1 } = {}) {
  const k = clamp01(p);
  if (k <= 0) return `<g id="nr.${ang}"></g>`;
  const { x, y } = polar(RING.rOuter, ang);
  return `<g id="nr.${ang}" ${scaleAt(k, k, x, y)}>${circle(x, y, DONUT.ringNodeR, P.branco, `stroke="${ink("janela")}" stroke-width="${STROKE.conector}"`)}</g>`;
}

/* --------------------------------------------------------- conectores --- */

const seg2 = (A, B, t0, t1) => ({ x0: lerp(A.x, B.x, t0), y0: lerp(A.y, B.y, t0), x1: lerp(A.x, B.x, t1), y1: lerp(A.y, B.y, t1) });

/** raio do no de porta ate o anel: p desenha a partir do no; apaga some a partir do no. */
export function raio({ estacao, p = 1, apaga = 0, rEnd = 98 } = {}) {
  const A = LAYOUT_FINAL.blocks[estacao].node;
  const B = polar(rEnd, DONUT.rays[estacao]);
  const t0 = clamp01(apaga);
  const t1 = clamp01(p);
  if (t1 <= t0) return `<g id="tr.${estacao}"></g>`;
  const s = seg2(A, B, t0, t1);
  return `<path id="tr.${estacao}" d="M${n(s.x0)} ${n(s.y0)} L${n(s.x1)} ${n(s.y1)}" fill="none" ${CON}/>`;
}

const PRONTO = roundedPolyline([[cx + RING.rOuter, 650], [952, 650], [952, 602]], 0);
const PRONTO_LEN = pathLength(PRONTO);
/** conector do pronto: p desenha da rosca ate C3; apaga some da rosca para C3. */
export function conectorPronto({ p = 1, apaga = 0 } = {}) {
  const a = clamp01(apaga) * PRONTO_LEN;
  const b = clamp01(p) * PRONTO_LEN;
  if (b <= a) return `<g id="cx.pronto"></g>`;
  return `<path id="cx.pronto" d="${subD(PRONTO, a, b)}" fill="none" ${CON}/>`;
}
export function noPronto({ p = 1 } = {}) {
  const k = clamp01(p);
  if (k <= 0) return `<g id="nq.pronto"></g>`;
  return `<g id="nq.pronto" ${scaleAt(k, k, 952, 650)}>${circle(952, 650, DONUT.ringNodeR, P.marfim, `stroke="${ink("janela")}" stroke-width="${STROKE.conector}"`)}</g>`;
}

export const PONTAS = {
  s2: [[664, 362], [664, 322]],
  c2: [[1192, 398], [1228, 398]],
  e4: [[856, 986], [856, 1022]],
};
/** ponta livre: linha que sai da janela (p) e o ponto mostarda na ponta (dot). */
export function pontaLivre({ id, p = 1, dot = 1 } = {}) {
  const [[x0, y0], [x1, y1]] = PONTAS[id];
  const t = clamp01(p);
  const k = clamp01(dot);
  let s = "";
  if (t > 0) s += `<path d="M${x0} ${y0} L${n(lerp(x0, x1, t))} ${n(lerp(y0, y1, t))}" fill="none" ${CON}/>`;
  if (k > 0) s += `<g ${scaleAt(k, k, x1, y1)}>${circle(x1, y1, 6.5, P.mostarda, `stroke="${ink("janela")}" stroke-width="${STROKE.conector}"`)}</g>`;
  return `<g id="pl.${id}">${s}</g>`;
}

/* -------------------------------------------------- janelas e ladrilhos --- */

export const CANTO_JANELA = { S1: "tl", C2: "tr", E1: "br", K1: "bl" };
const R_CANTO = 48;

/** contorno de uma janela com o canto-memoria (r 48) quando houver. */
export function janelaD(id) {
  const w = LAYOUT_FINAL.W[id];
  const corner = CANTO_JANELA[id];
  const { x, y } = w;
  const X = x + w.w;
  const Y = y + w.h;
  const r = R_CANTO;
  if (corner === "tl") return `M${x} ${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} H${X} V${Y} H${x} Z`;
  if (corner === "tr") return `M${x} ${y} H${X - r} A${r} ${r} 0 0 1 ${X} ${y + r} V${Y} H${x} Z`;
  if (corner === "br") return `M${x} ${y} H${X} V${Y - r} A${r} ${r} 0 0 1 ${X - r} ${Y} H${x} Z`;
  if (corner === "bl") return `M${x} ${y} H${X} V${Y} H${x + r} A${r} ${r} 0 0 1 ${x} ${Y - r} Z`;
  return `M${x} ${y} H${X} V${Y} H${x} Z`;
}
export const clipJanela = (id) => `<clipPath id="clip.${id}"><path d="${janelaD(id)}"/></clipPath>`;
export const fundoJanela = (id, cor = WINDOW_FILL[id].fundo) => `<path id="jn.${id}.fundo" d="${janelaD(id)}" fill="${cor}"/>`;
/** moldura: carvao 40 % (ladrilho) -> 55 % (janela). */
export const moldura = (id, alpha = 0.55) => `<path id="jn.${id}" d="${janelaD(id)}" fill="none" stroke="${C}" stroke-opacity="${n(alpha)}" stroke-width="${alpha > 0.47 ? STROKE.janela : STROKE.conector}"/>`;

/** colchete de bloco: o L esvaziado no canto externo (k = 9/8 -> 9 px; batida ate 13/8). */
export function colchete(estacao, { k = 9 / 8, mascara = true } = {}) {
  const b = LAYOUT_FINAL.blocks[estacao];
  return canto(b.corner, { k, ox: b.outer.x, oy: b.outer.y, mascara });
}

/** ladrilhos de uma janela com o pivo no canto voltado ao no do bloco. */
function blocoDe(id) {
  return Object.entries(LAYOUT_FINAL.blocks).find(([, b]) => b.windows.includes(id));
}

/**
 * Lista os ladrilhos (m = 48) de uma janela com o pivo da dobradica e a
 * projecao t (0..1) do canto externo do L em viagem: quem anima faz nascer o
 * ladrilho quando a viagem passa de t.
 */
export function ladrilhosDe(id) {
  const w = LAYOUT_FINAL.W[id];
  const [estacao, b] = blocoDe(id);
  const from = cornerOuterInMark(b.corner);
  const to = b.outer;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const L2 = dx * dx + dy * dy;
  const tiles = [];
  for (let i = 0; i < w.w / M; i++) {
    for (let j = 0; j < w.h / M; j++) {
      const x = w.x + i * M;
      const y = w.y + j * M;
      const c = { x: x + M / 2, y: y + M / 2 };
      const t = clamp01(((c.x - from.x) * dx + (c.y - from.y) * dy) / L2);
      const px = Math.abs(b.node.x - x) < Math.abs(b.node.x - (x + M)) ? x : x + M;
      const py = Math.abs(b.node.y - y) < Math.abs(b.node.y - (y + M)) ? y : y + M;
      tiles.push({ id: `ld.${id}.${i},${j}`, janela: id, estacao, i, j, x, y, t, px, py, quarter: null });
    }
  }
  // o ladrilho do canto externo vira quarto de disco
  const cornerTile = tiles.find((tl) => (tl.x === to.x || tl.x + M === to.x) && (tl.y === to.y || tl.y + M === to.y));
  if (cornerTile && CANTO_JANELA[id]) cornerTile.quarter = b.corner;
  return tiles;
}

/** um ladrilho: sx/sy = abertura da dobradica (o horizontal 2 q antes do vertical). */
export function ladrilho(tile, { sx = 1, sy = 1 } = {}) {
  if (sx <= 0 || sy <= 0) return "";
  const fill = WINDOW_FILL[tile.janela].fundo;
  const { x, y } = tile;
  let d;
  if (tile.quarter) {
    const r = M;
    const q = tile.quarter;
    if (q === "tl") d = `M${x} ${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} V${y + r} Z`;
    if (q === "tr") d = `M${x} ${y} A${r} ${r} 0 0 1 ${x + r} ${y + r} H${x} Z`;
    if (q === "br") d = `M${x + r} ${y} A${r} ${r} 0 0 1 ${x} ${y + r} V${y} Z`;
    if (q === "bl") d = `M${x} ${y} H${x + r} V${y + r} A${r} ${r} 0 0 1 ${x} ${y} Z`;
  } else d = `M${x} ${y} H${x + M} V${y + M} H${x} Z`;
  return `<path id="${tile.id}" d="${d}" fill="${fill}" stroke="${C}" stroke-opacity="${INK_ALPHA.conector}" stroke-width="${STROKE.conector}" ${scaleAt(sx, sy, tile.px, tile.py)}/>`;
}

/**
 * Linhas internas de uma janela (Q04): somem do meio para as pontas, numa onda
 * que sai do no (1 q por modulo, ~8 q cada). p = 0 todas inteiras; 1 nenhuma.
 */
export function linhasInternas(id, p = 0) {
  if (p >= 1) return "";
  const w = LAYOUT_FINAL.W[id];
  const [, b] = blocoDe(id);
  const lines = [];
  for (let k = 1; k < w.w / M; k++) lines.push({ x0: w.x + k * M, y0: w.y, x1: w.x + k * M, y1: w.y + w.h });
  for (let k = 1; k < w.h / M; k++) lines.push({ x0: w.x, y0: w.y + k * M, x1: w.x + w.w, y1: w.y + k * M });
  const maxD = Math.hypot(w.w, w.h) + Math.hypot(w.x - b.node.x, w.y - b.node.y);
  const s = lines
    .map((l) => {
      const mx = (l.x0 + l.x1) / 2;
      const my = (l.y0 + l.y1) / 2;
      const delay = (Math.hypot(mx - b.node.x, my - b.node.y) / maxD) * 0.55;
      const q = clamp01((p - delay) / 0.45);
      if (q >= 1) return "";
      // sobra (1 - q) de cada metade, presa as pontas
      const a = { x: lerp(l.x0, mx, 1 - q), y: lerp(l.y0, my, 1 - q) };
      const c = { x: lerp(l.x1, mx, 1 - q), y: lerp(l.y1, my, 1 - q) };
      return `M${n(l.x0)} ${n(l.y0)} L${n(a.x)} ${n(a.y)} M${n(c.x)} ${n(c.y)} L${n(l.x1)} ${n(l.y1)}`;
    })
    .join(" ");
  return `<path id="jn.${id}.linhas" d="${s}" fill="none" ${CON}/>`;
}

export { ESTACOES, CANTO_DE, NODE_R };

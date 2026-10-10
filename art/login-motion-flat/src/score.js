/**
 * SCORE — a coreografia de 03-storyboard-final.md escrita sobre o motor.
 *
 * Tudo aqui é função pura do quadro f (0..510): nenhum estado sobrevive de
 * um quadro para o outro. Os tempos são os do storyboard (em q); as curvas,
 * as de style.js. A geometria vem de layout-final.mjs (fonte única).
 *
 * buildScore({ art }) → { duration, frames, draw(f, ctx), CUES }
 *   art.windows[id] = { id, w, h, camadas: { chao, objetos, suspensos,
 *                       pessoas, porta }, entradas?, piso? }
 *   art.pessoa(opts) (opcional) → construtor de bonequinho (A0)
 *   art.figurantes (opcional) → { render(estado) } em coordenadas do master
 *
 * Ordem de camadas (§2.4): papel → raios, conector do pronto, pontas livres
 * → tampas e abas → ladrilhos/janelas → colchetes/L → rosca → [ficha sob o
 * ponto] → ponto → nós → ficha → figurantes e chãos.
 */
import { PALETTE as P, STROKE, FRAME } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { CENTER, M, LAYOUT_FINAL, WINDOW_FILL, DONUT, polar, cantoPath, cornerOuterInMark, tampas } from "../../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs";
import {
  n, el, tf, prog, lin, pulse, wave, keys, mix, mixColor, lerp, clamp01, invertEase, inkOver,
  rectPath, cornerRectPath, sectorPath, pointAlong, arcPoints, linePoints, joinPoints,
  strokeReveal, hingeRect, windowSvg, cubeRoll, LAYER_ORDER, strokeAttrs,
} from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";

// versão anterior (17 s, tempos literais do storyboard 03); o filme é src/film.js
export const DURATION = 17;
export const TOTAL = 510;

const W = LAYOUT_FINAL.W;
const B = LAYOUT_FINAL.blocks;
const cx = CENTER.x;
const cy = CENTER.y;
const BLOCKS = ["salao", "cozinha", "entrega", "caixa"];
const OPAC = { tl: 1, tr: 0.72, br: 1, bl: 0.72 };
const MEMORY = { S1: "tl", C2: "tr", E1: "br", K1: "bl" };
const BLOCK_OF = { S1: "salao", S2: "salao", S3: "salao", C1: "cozinha", C2: "cozinha", C3: "cozinha", E1: "entrega", E2: "entrega", E4: "entrega", E5: "entrega", K1: "caixa", K2: "caixa" };
/** Canto do ladrilho voltado para o nó (de onde ele abre e para onde ele encolhe). */
const NODE_ANCHOR = { tl: "br", tr: "bl", br: "tl", bl: "tr" };
/** Topo do chão em y local (§2.2: S1/C2 38 px, E4 rua 23 px, K1 balcão 31 px). */
export const PISO = Object.freeze({ S1: 202, C2: 202, E4: 121, K1: 161 });

/* ------------------------------------------------------------------------ */
/* Deixas (q) — tudo o que o storyboard cronometra, num lugar só             */
/* ------------------------------------------------------------------------ */

export const CUES = Object.freeze({
  breath: [21, 36, 28], // Q02 anel respira (pico q28)
  nodeIn: { salao: 22, cozinha: 24, entrega: 26, caixa: 28 },
  rayIn: { salao: 24, cozinha: 26, entrega: 28, caixa: 30 },
  travel: {
    salao: { go: [36, 57], back: [477, 498] },
    cozinha: { go: [41, 62], back: [474, 495] },
    entrega: { go: [46, 70], back: [471, 495] },
    caixa: { go: [51, 66], back: [468, 483] },
  },
  wave: { salao: 78, cozinha: 80, entrega: 82, caixa: 84 }, // Q04 linhas internas se apagam
  frameUp: [84, 95],
  donut: { thick: [96, 108], turn: [96, 120], seg: [98, 100, 103, 105, 108] },
  ringNodes: { "-135": 132, "-45": 134, "0": 136, "45": 136, "135": 138 },
  ringNodesOut: { "135": 442, "45": 443, "0": 444, "-45": 445, "-135": 446 },
  click: { salao: 180, cozinha: 223, entrega: 298, caixa: 357 },
  done: { salao: 196, cozinha: 252, entrega: 330, caixa: 394 },
  rearm: { caixa: 444, entrega: 447, cozinha: 451, salao: 453 },
  beat: [412, 422],
  trailBack: [442, 454],
  toRing: [454, 467],
  linesBack: [458, 466],
  rayOut: { caixa: 494, entrega: 495, cozinha: 496, salao: 497 },
  nodeOut: { caixa: 496, entrega: 497, cozinha: 498, salao: 499 },
  reset: 462, // estados das janelas voltam ao inicial (cenas já escondidas)
});

/* ------------------------------------------------------------------------ */
/* Ladrilhos (Q03 e Q14): pré-cálculo determinístico                         */
/* ------------------------------------------------------------------------ */

export const TILES = (() => {
  const out = {};
  for (const b of BLOCKS) {
    const blk = B[b];
    const c = blk.corner;
    const P0 = cornerOuterInMark(c);
    const P1 = blk.outer;
    const dx = P1.x - P0.x;
    const dy = P1.y - P0.y;
    const L2 = dx * dx + dy * dy;
    const [ga, gb] = CUES.travel[b].go;
    const anchor = NODE_ANCHOR[c];
    const far = { tl: "br", tr: "bl", br: "tl", bl: "tr" }[anchor];
    const proj = (px, py) => ((px - P0.x) * dx + (py - P0.y) * dy) / L2;
    const at = (x, y, k) => (k === "tl" ? [x, y] : k === "tr" ? [x + M, y] : k === "br" ? [x + M, y + M] : [x, y + M]);
    const list = [];
    for (const id of blk.windows) {
      const r = W[id];
      for (let i = 0; i < r.w / M; i++) {
        for (let j = 0; j < r.h / M; j++) {
          const x = r.x + i * M;
          const y = r.y + j * M;
          const isCorner =
            MEMORY[id] === c &&
            ((c === "tl" && x === P1.x && y === P1.y) ||
              (c === "tr" && x + M === P1.x && y === P1.y) ||
              (c === "br" && x + M === P1.x && y + M === P1.y) ||
              (c === "bl" && x === P1.x && y + M === P1.y));
          list.push({ id, x, y, corner: isCorner ? c : null, sC: proj(x + M / 2, y + M / 2), sNear: proj(...at(x, y, anchor)), sFar: proj(...at(x, y, far)) });
        }
      }
    }
    // frente de onda normalizada por bloco: 0 = o ladrilho mais perto do nó, 1 = o canto externo
    const cMin = Math.min(...list.map((t) => t.sC));
    const cMax = Math.max(...list.map((t) => t.sC));
    const sMin = Math.min(...list.map((t) => t.sNear));
    const sMax = Math.max(...list.map((t) => t.sFar));
    for (const t of list) {
      t.s = (t.sC - cMin) / (cMax - cMin);
      // ida: nasce quando a projeção do canto externo do L passa pelo centro dele;
      // o ladrilho do canto (quarto de disco) nasce por último, quando o colchete pousa
      t.birth = t.corner ? gb : ga + invertEase("mover", t.s) * (gb - ga);
      // volta (tapete enrolado): o canto de fora do ladrilho anda junto com a frente de onda
      t.near = (t.sNear - sMin) / (sMax - sMin);
      t.far = (t.sFar - sMin) / (sMax - sMin);
    }
    out[b] = { list, anchor };
  }
  return out;
})();

/** Frente de onda da volta (1 → 0) do bloco b no quadro f: acompanha o L que volta. */
function rollFront(b, f) {
  const [ba, bb] = CUES.travel[b].back;
  return 1 - prog(f, ba, bb, "mover");
}

export const TILE_COUNT = Object.values(TILES).reduce((a, t) => a + t.list.length, 0); // 138

const TILE_INK = inkOver(0.4);
const FRAME_INK = (a) => inkOver(a);

function tilesSvg(b, f) {
  const { list, anchor } = TILES[b];
  const front = f >= CUES.travel[b].back[0] ? rollFront(b, f) : 1;
  let fills = "";
  let lines = "";
  for (const t of list) {
    let sx = prog(f, t.birth, t.birth + 9, "entrar");
    if (sx <= 0) continue;
    let sy = lerp(0.04, 1, prog(f, t.birth + 2, t.birth + 11, "entrar")); // fita fininha antes de abrir
    if (front < 1) {
      const k = clamp01((front - t.near) / (t.far - t.near));
      if (k <= 0.002) continue;
      sx *= k;
      sy *= k;
    }
    const r = hingeRect({ x: t.x, y: t.y, w: M, h: M }, sx, sy, anchor);
    const d = t.corner ? cornerRectPath(r.x, r.y, r.w, r.h, t.corner, M * sx, M * sy) : rectPath(r.x, r.y, r.w, r.h);
    fills += `<path d="${d}" fill="${WINDOW_FILL[t.id].fundo}"/>`;
    lines += `<path d="${d}" fill="none" stroke="${TILE_INK}" stroke-width="1.5"/>`;
  }
  return fills + lines; // dois passes: nenhum preenchimento cobre a linha de um vizinho
}

/* ------------------------------------------------------------------------ */
/* Janelas: linhas internas, moldura, camadas de conteúdo                    */
/* ------------------------------------------------------------------------ */

const INTERNAL = (() => {
  const out = {};
  for (const [id, r] of Object.entries(W)) {
    const node = B[BLOCK_OF[id]].node;
    const lines = [];
    for (let i = 1; i < r.w / M; i++) {
      const x = r.x + i * M;
      lines.push({ d: `M${x} ${r.y}V${r.y + r.h}`, dist: Math.abs(x - node.x) / M });
    }
    for (let j = 1; j < r.h / M; j++) {
      const y = r.y + j * M;
      lines.push({ d: `M${r.x} ${y}H${r.x + r.w}`, dist: Math.abs(y - node.y) / M });
    }
    out[id] = lines;
  }
  return out;
})();

function internalLines(id, f) {
  const b = BLOCK_OF[id];
  const w0 = CUES.wave[b];
  const [la, lb] = CUES.linesBack;
  let s = "";
  for (const L of INTERNAL[id]) {
    let p;
    if (f < la) {
      const start = w0 + L.dist; // a onda sai do nó para fora, 1 q por módulo
      p = 1 - prog(f, start, start + 8, "desenhar");
    } else {
      p = prog(f, la, lb, "desenhar"); // redesenham das pontas para o meio
    }
    // duas vezes: no ladrilho cada borda compartilhada é traçada pelos dois vizinhos, e a
    // franja do antialias fica mais cheia; sem isso a troca ladrilhos ↔ janela (q 78–84 e
    // q 467) muda o peso das linhas num quadro (medido pelo detector de saltos)
    const line = strokeReveal(L.d, p, "middle", { stroke: TILE_INK, "stroke-width": 1.5 });
    s += line + line;
  }
  return s;
}

function frameStyle(f) {
  const up = prog(f, CUES.frameUp[0], CUES.frameUp[1], "entrar");
  const down = prog(f, CUES.linesBack[0], CUES.linesBack[1], "desenhar");
  const a = lerp(lerp(0.4, 0.55, up), 0.4, down);
  const w = lerp(lerp(1.5, STROKE.janela, up), 1.5, down);
  return { color: FRAME_INK(a), width: w };
}

/** Entrada (Q05) de cada camada: [início, duração, tipo, opções]. */
const SCENE_IN = {
  S1: { chao: [100, 9, "subir"], objetos: [102, 12, "subirChao"], suspensos: [104, 12, "descer"], pessoas: [106, 12, "deslizar", { de: "esq" }] },
  S2: { objetos: [103, 14, "propria"] },
  S3: { porta: [109, 9, "subirBorda"] },
  C1: { chao: [104, 9, "subirBorda"], objetos: [104, 12, "subirBorda"] },
  C2: { chao: [105, 9, "subir"], objetos: [107, 12, "subirChao"], suspensos: [108, 12, "descer"], pessoas: [110, 12, "deslizar", { de: "esq" }] },
  // C3 e K2 entram rolando como cubo chapado; a própria arte rola (C3: rolar −1 → 0; K2: entra 0 → 1)
  C3: { porta: [107, 15, "propria"] },
  E1: { objetos: [108, 18, "propria"], suspensos: [124, 4, "propria"] },
  E5: { objetos: [113, 10, "propria"] }, // a etiqueta desliza da esquerda (entra 0 → 1)
  E4: { chao: [109, 9, "subir"], objetos: [111, 12, "subirChao"], pessoas: [113, 12, "subirChao"] },
  E2: { porta: [118, 10, "subirBorda"] },
  K1: { chao: [112, 9, "subir"], objetos: [114, 12, "subirChao"], pessoas: [116, 12, "deslizar", { de: "esq" }] },
  K2: { porta: [115, 15, "propria"] },
};

/** Saída (Q13): as cenas afundam no chão, bloco a bloco no anti-horário. */
const SCENE_OUT = {
  K2: { porta: [444, 8, "afundar"] },
  K1: { pessoas: [445, 8, "afundar"], objetos: [446, 8, "afundar"], chao: [452, 6, "descerChao"] },
  E2: { porta: [446, 8, "afundar"] },
  E1: { objetos: [447, 8, "afundar"] },
  E5: { objetos: [447, 8, "afundar"] },
  E4: { pessoas: [448, 8, "afundar"], objetos: [449, 8, "afundar"], chao: [453, 6, "descerChao"] },
  C3: { porta: [448, 8, "afundar"] },
  C1: { objetos: [449, 8, "afundar"] },
  C2: { pessoas: [449, 8, "afundar"], suspensos: [450, 8, "recolher"], objetos: [450, 8, "afundar"], chao: [454, 6, "descerChao"] },
  S3: { porta: [450, 8, "afundar"] },
  S2: { objetos: [450, 8, "afundar"] },
  S1: { pessoas: [450, 8, "afundar"], suspensos: [451, 8, "recolher"], objetos: [451, 8, "afundar"], chao: [455, 6, "descerChao"] },
};

/** Janela da cena de cada bloco (para camadas que a arte tiver e a tabela não citar). */
const BLOCK_SCENE = { salao: [100, 118], cozinha: [104, 122], entrega: [108, 128], caixa: [112, 130] };
const BLOCK_OUT = { caixa: 444, entrega: 446, cozinha: 448, salao: 450 };
const DEFAULT_IN = { chao: [0, 9, "subir"], objetos: [2, 12, "subirChao"], suspensos: [4, 12, "descer"], pessoas: [6, 12, "deslizar"], porta: [null, 12, "subirBorda"] };
const DEFAULT_OUT = { porta: [0, 8, "afundar"], pessoas: [1, 8, "afundar"], suspensos: [2, 8, "recolher"], objetos: [2, 8, "afundar"], chao: [8, 6, "descerChao"] };

function schedule(id, layer) {
  const b = BLOCK_OF[id];
  let inn = SCENE_IN[id]?.[layer];
  if (!inn) {
    const [s0, s1] = BLOCK_SCENE[b];
    const d = DEFAULT_IN[layer];
    inn = [d[0] === null ? s1 - d[1] : s0 + d[0], d[1], d[2]];
    if (layer === "objetos" && PISO[id] === undefined) inn[2] = "subirBorda";
  }
  let out = SCENE_OUT[id]?.[layer];
  if (!out) {
    const d = DEFAULT_OUT[layer];
    out = [BLOCK_OUT[b] + d[0], d[1], d[2]];
  }
  return { inn, out };
}

/** Presença da camada (com curva) e progresso linear da entrada/saída. */
function layerPresence(id, layer, f) {
  const { inn, out } = schedule(id, layer);
  const [a, d, kind, opts] = inn;
  const [oa, od, okind] = out;
  const uIn = lin(f, a, a + d);
  const uOut = lin(f, oa, oa + od);
  if (f < oa) {
    const e = kind === "rolar" ? "girar" : "entrar";
    return { p: kind === "propria" ? (uIn > 0 ? 1 : 0) : prog(f, a, a + d, e), kind, opts, uIn, uOut };
  }
  return { p: 1 - prog(f, oa, oa + od, "sair"), kind: okind, opts: {}, uIn: 1, uOut };
}

/* ------------------------------------------------------------------------ */
/* Estados das cenas (os parâmetros que a arte recebe)                       */
/* ------------------------------------------------------------------------ */

const ATIVO = { salao: [144, 196], cozinha: [190, 272], entrega: [282, 330], caixa: [324, 390] };

/** E4: a rua anda (velocidade sobe em 4 q, corre, freia até q 328); posição = integral. */
function roadOffset(f) {
  const v = 6; // px por quadro
  const a = 300;
  const b = 304;
  const c = 320;
  const d = 328;
  if (f <= a) return 0;
  if (f <= b) return (v * (f - a) ** 2) / (2 * (b - a));
  const ramp = (v * (b - a)) / 2;
  if (f <= c) return ramp + v * (f - b);
  const run = ramp + v * (c - b);
  const u = Math.min(f, d) - c;
  return run + v * u - (v * u * u) / (2 * (d - c));
}

/** Plaquinha da mesa 2 (S2) e a cópia dela na mesa do S1: pedra → terracota → mostarda → sálvia. */
function mesaStatus(f) {
  if (f >= CUES.reset) return P.pedra;
  return keys(f, [[183, P.pedra], [188, P.terracota, "linear"], [227, P.terracota], [232, P.mostarda, "linear"], [320, P.mostarda], [325, P.salvia, "linear"]]);
}

/**
 * Parâmetros que a arte de cada janela recebe no quadro f. Os nomes são os
 * do PARAMS de cada módulo em src/art (ex.: C2 chama = acesa 0–1, chamaForma
 * = 0|1; K1 tela = "vazia"|"total"|"aprovado"). `entrada` = progresso linear
 * da entrada de cada camada (para quem anima a própria entrada).
 * Nenhuma chave vai com undefined: a arte completa o resto com o seu ESTADO.
 */
export function windowState(id, f, entrada = {}) {
  const R = f >= CUES.reset;
  const b = BLOCK_OF[id];
  const at = ATIVO[b];
  const base = { id, f, t: f / FRAME.fps, ativo: f >= at[0] && f < at[1] };
  const eIn = (layer, e = "entrar") => easeIn(entrada[layer] ?? 1, e);
  switch (id) {
    case "S1":
      return {
        ...base,
        mao: prog(f, 144, 153, "entrar") * (1 - prog(f, 186, 195, "entrar")),
        luminaria: wave(f, 170, 206, 2),
        bandeja: R ? 0 : prog(f, 314, 326, "mover"),
        status: mesaStatus(f),
      };
    case "S2": {
      const u = (entrada.objetos ?? 1) * 14; // mesas crescem do centro: entrar 8 q, defasagem 2 q
      const pop = pulse(f, 183, 188, 1.3) * pulse(f, 227, 232, 1.3) * pulse(f, 320, 325, 1.3);
      return { ...base, status: mesaStatus(f), statusEscala: pop, mesas: [0, 1, 2, 3].map((i) => prog(u, i * 2, i * 2 + 8, "entrar")) };
    }
    case "S3":
      return { ...base, cartao: R ? 0 : prog(f, 181, 188, "entrar"), cartaoFrio: lin(f, 192, 198) };
    case "C1":
      return {
        ...base,
        novo: R ? 0 : prog(f, 224, 233, "entrar"),
        novoFrio: lin(f, 246, 249),
        novoSai: R ? 0 : prog(f, 249, 257, "sair"),
        tempo: R ? 0 : lin(f, 196, 266),
      };
    case "C2": {
      const on = lin(f, 224, 227) * (1 - lin(f, 264, 270)); // o fogo liga quando o pedido chega e apaga no pronto
      return {
        ...base,
        frigideira: f < 236 ? prog(f, 230, 236, "mover") : 1 - prog(f, 236, 242, "mover"),
        chama: on,
        chamaForma: f >= 224 && f < 270 ? Math.floor((f - 224) / 4) % 2 : 0,
        vapor: f >= 224 ? (((f - 224) / 18) % 1 + 1) % 1 : 0,
        vaporLiga: on,
      };
    }
    case "C3": {
      const uIn = entrada.porta ?? 1;
      return {
        ...base,
        // −1 face vazia → 0 timer (entrada rolando) → 1 sino (o passe)
        rolar: uIn < 1 ? easeIn(uIn, "girar") - 1 : R ? 0 : prog(f, 250, 265, "girar"),
        ponteiro: lin(f, 228, 246),
        tiques: R ? 0 : prog(f, 264, 269, "ponto") * (1 - prog(f, 280, 286, "sair")),
        botao: f < 267 ? prog(f, 264, 267, "mover") : 1 - prog(f, 267, 270, "mover"),
      };
    }
    case "E1": {
      const u = (entrada.objetos ?? 1) * 18; // quarteirões em cascata do canto do nó: entrar 9 q, defasagem 1 q
      return {
        ...base,
        quarteirao: u < 18 ? (i, j) => prog(u, i + j, i + j + 9, "entrar") : null,
        casa: prog(u, 14, 18, "entrar"),
        rota: R ? 0 : prog(f, 300, 315, "desenhar"),
        rotaFria: lin(f, 326, 334),
        pino: R ? 0 : lin(f, 314, 320),
        pinoFrio: lin(f, 330, 334),
      };
    }
    case "E2":
      return { ...base, notif: R ? 0 : prog(f, 299, 307, "entrar"), notifFrio: lin(f, 330, 334), mao: true };
    case "E5":
      return { ...base, entra: eIn("objetos"), listras: R || f < 272 ? 0 : Math.min(9, f - 271) };
    case "E4": {
      const off = roadOffset(f);
      const speed = roadOffset(f + 0.5) - roadOffset(f - 0.5);
      return { ...base, faixas: off, rodas: (off / 12) * (180 / Math.PI), vento: clamp01(speed / 6) };
    }
    case "K1":
      return {
        ...base,
        tela: R || f < 358 ? "vazia" : f < 371 ? "total" : "aprovado",
        barra: R ? 0 : prog(f, 358, 363, "ponto"),
        aprovado: lin(f, 371, 374),
        encosta: R ? 0 : prog(f, 358, 367, "mover"),
        arcos: R ? 0 : lin(f, 365, 371),
        papel: R ? 0 : prog(f, 371, 379, "entrar"),
        moedas: true,
      };
    case "K2":
      return { ...base, entra: eIn("porta", "girar"), rolar: R ? 0 : prog(f, 368, 383, "girar"), check: R ? 0 : prog(f, 383, 388, "ponto") };
    default:
      return base;
  }
}

const easeIn = (u, e) => prog(u, 0, 1, e);

function safe(fn, arg, errors, tag) {
  try {
    const s = fn(arg);
    return typeof s === "string" ? s : "";
  } catch (e) {
    if (errors && !errors.has(tag)) errors.set(tag, String(e && e.message ? e.message : e));
    return "";
  }
}

function windowFull(ctx, art, id, f, errors) {
  const r = W[id];
  const mod = art.windows[id];
  const entrada = {};
  const saida = {};
  const layers = [];
  for (const name of LAYER_ORDER) {
    const fn = mod?.camadas?.[name];
    if (typeof fn !== "function") continue;
    const pr = layerPresence(id, name, f);
    entrada[name] = pr.uIn;
    saida[name] = pr.uOut;
    layers.push({ name, fn, ...pr });
  }
  const st = windowState(id, f, entrada);
  const estado = { ...st, entrada, saida, w: r.w, h: r.h, ctx, cubeRoll: (o) => cubeRoll(ctx, o) };
  const specLayers = [];
  for (const L of layers) {
    if (L.p <= 0) continue;
    const svg = safe(L.fn, estado, errors, `${id}.${L.name}`);
    if (svg) specLayers.push({ name: L.name, svg, kind: L.kind, p: L.p, opts: L.opts });
  }
  return windowSvg(ctx, {
    rect: r,
    corner: MEMORY[id] || null,
    fill: WINDOW_FILL[id].fundo,
    piso: mod?.piso ?? PISO[id],
    layers: specLayers,
    lines: internalLines(id, f),
    frame: frameStyle(f),
  });
}

/* ------------------------------------------------------------------------ */
/* Marca: cantos em L ↔ colchetes                                            */
/* ------------------------------------------------------------------------ */

function cornerSvg(b, f) {
  const blk = B[b];
  const c = blk.corner;
  const P0 = cornerOuterInMark(c);
  const P1 = blk.outer;
  const [ga, gb] = CUES.travel[b].go;
  const [ba, bb] = CUES.travel[b].back;
  let pos;
  let k;
  if (f < ba) {
    pos = mix(P0, P1, prog(f, ga, gb, "mover"));
    k = lerp(8, 9 / 8, prog(f, ga + 0.4 * (gb - ga), gb, "entrar"));
    const bump = pulse(f, CUES.beat[0], CUES.beat[1], 2, "mover") - 1; // batida: 9 → 13 → 9 px
    if (bump > 0) k += 0.5 * bump;
  } else {
    pos = mix(P1, P0, prog(f, ba, bb, "mover"));
    k = lerp(9 / 8, 8, prog(f, ba, ba + 0.6 * (bb - ba), "entrar"));
  }
  const d = cantoPath(c, k, pos.x, pos.y);
  // canto a 0,72: por baixo, o mesmo desenho em papel — raio, ladrilho ou fundo de
  // janela não vazam pela transparência, e o canto tem sempre a cor da marca sobre
  // o papel (ideia do centro.mjs do Lote B). No pôster é papel sobre papel.
  const under = OPAC[c] < 1 ? el("path", { d, fill: P.papel }) : "";
  return under + el("path", { d, fill: P.terracota, opacity: OPAC[c] === 1 ? null : OPAC[c] });
}

/* ------------------------------------------------------------------------ */
/* A rosca, o rastro, o ponto                                                */
/* ------------------------------------------------------------------------ */

const SEGS = DONUT.segments;
// fronteiras no meio dos vãos: o anel do pôster = os 5 segmentos com vão 0
const SEG_MIDS = SEGS.map((s, i) => {
  const prev = SEGS[(i + SEGS.length - 1) % SEGS.length];
  const next = SEGS[(i + 1) % SEGS.length];
  let a0 = (prev.to + s.from) / 2;
  if (i === 0) a0 = (prev.to - 360 + s.from) / 2; // pago (186) → chega (−170)
  let a1 = (s.to + next.from) / 2;
  if (i === SEGS.length - 1) a1 = (s.to + next.from + 360) / 2;
  return [a0, a1];
});

function ringPoster(f) {
  const s = pulse(f, CUES.breath[0], CUES.breath[1], 1.04, "mover", CUES.breath[2]);
  return el("circle", { cx, cy, r: 92, fill: "none", stroke: P.terracota, "stroke-width": 12, opacity: 0.25, transform: tf.scaleAbout(cx, cy, s) });
}

/** Cor do anel do pôster (terracota a 25 % sobre o papel), opaca. */
const ANEL = mixColor(P.papel, P.terracota, 0.25);

/**
 * Anel → rosca (Q05) e rosca → anel (Q13). O anel engorda na própria cor do
 * pôster; cada segmento, ao se separar, vai do tom do anel para a sua cor
 * apagada e ganha contorno. Segmentos ainda colados viram UM arco só (sem
 * costura de antialias entre eles).
 */
function donutSvg(f, theta) {
  if (f < CUES.donut.thick[0] || f >= CUES.toRing[1]) return ringPoster(f);
  let width;
  let rot;
  const sep = [];
  if (f < CUES.toRing[0]) {
    width = lerp(12, 44, prog(f, CUES.donut.thick[0], CUES.donut.thick[1], "mover"));
    rot = lerp(-24, 0, prog(f, CUES.donut.turn[0], CUES.donut.turn[1], "mover"));
    CUES.donut.seg.forEach((a) => sep.push(prog(f, a, a + 10, "entrar")));
  } else {
    const p = prog(f, CUES.toRing[0], CUES.toRing[1], "mover");
    width = lerp(44, 12, p);
    rot = lerp(0, 24, p);
    SEGS.forEach(() => sep.push(1 - p));
  }
  const N = SEGS.length;
  const r0 = 92 - width / 2;
  const r1 = 92 + width / 2;
  // vão entre i e i+1 abre quando qualquer um dos dois se separa
  const gapAfter = SEGS.map((_, i) => DONUT.gapDeg * Math.max(sep[i], sep[(i + 1) % N]));
  const ext = SEGS.map((_, i) => ({ a0: SEG_MIDS[i][0] + gapAfter[(i + N - 1) % N] / 2 + rot, a1: SEG_MIDS[i][1] - gapAfter[i] / 2 + rot }));
  const pieces = [];
  if (sep.every((v) => v <= 0)) {
    pieces.push({ d: sectorPath(cx, cy, r0, r1, 0, 360), color: ANEL, line: 0 });
  } else {
    const k = sep.findIndex((v) => v > 0);
    let run = null;
    for (let step = 1; step <= N; step++) {
      const i = (k + step) % N;
      if (sep[i] > 0) {
        if (run) pieces.push(run);
        run = null;
        pieces.push({ a0: ext[i].a0, a1: ext[i].a1, color: mixColor(ANEL, SEGS[i].base, sep[i]), line: sep[i] });
        continue;
      }
      let { a0, a1 } = ext[i];
      if (run) {
        while (a0 < run.a1 - 180) {
          a0 += 360;
          a1 += 360;
        }
        run.a1 = a1;
      } else run = { a0, a1, color: ANEL, line: 0 };
    }
    if (run) pieces.push(run);
  }
  let base = "";
  let lines = "";
  for (const pc of pieces) {
    const d = pc.d || sectorPath(cx, cy, r0, r1, pc.a0, pc.a1);
    base += el("path", { d, fill: pc.color });
    if (pc.line > 0.002) lines += el("path", { d, fill: "none", stroke: P.carvao, "stroke-width": STROKE.contorno, "stroke-linejoin": "round", "stroke-opacity": pc.line < 1 ? +pc.line.toFixed(4) : null });
  }
  // o rastro só existe entre o nascimento da ficha e o rearme (rosca parada, vão 4°)
  let trail = "";
  if (f >= 163 && f < CUES.trailBack[1]) {
    SEGS.forEach((s, i) => {
      const t0 = Math.max(ext[i].a0, SEGS[0].from);
      if (theta > t0 + 0.01) {
        const td = sectorPath(cx, cy, r0, r1, t0, Math.min(ext[i].a1, theta));
        if (td) trail += el("path", { d: td, fill: s.aceso });
      }
    });
  }
  return base + trail + lines;
}

function dotSvg(f) {
  let s = 1;
  if (f > 150 && f < 154) s = lerp(1, 0.96, prog(f, 150, 154, "sair"));
  else if (f >= 154 && f < 160) s = lerp(0.96, 1, prog(f, 154, 160, "entrar"));
  s *= pulse(f, CUES.beat[0], CUES.beat[1], 1.04, "mover");
  return el("circle", { cx, cy, r: 44 * s, fill: P.terracota });
}

/* ------------------------------------------------------------------------ */
/* A ficha do pedido e o rastro                                              */
/* ------------------------------------------------------------------------ */

const TRACK = DONUT.track; // 92
const RAY = DONUT.rays;
const NODE = Object.fromEntries(BLOCKS.map((b) => [b, B[b].node]));
const C3R = W.C3;

/** Saída pelo passe (q 266–291): de dentro de C3 → base → quebra (r 12) → conector → anel 0° → 45°. */
const EXIT_PATH = (() => {
  const xC = C3R.x + C3R.w / 2; // 952
  const pts = joinPoints(
    linePoints({ x: xC, y: C3R.y + C3R.h - 24 }, { x: xC, y: cy - 12 }),
    arcPoints(xC - 12, cy - 12, 12, 0, 90),
    linePoints({ x: xC - 12, y: cy }, { x: cx + TRACK + 12, y: cy }),
    arcPoints(cx + TRACK + 12, cy + 12, 12, -90, -180),
    // junta suave no trilho: do ponto (852, 662) até r 92 em ~10°
    (() => {
      const a0 = (Math.atan2(12, TRACK) * 180) / Math.PI;
      const out = [];
      for (let a = a0; a <= 45 + 1e-9; a += 1) {
        const r = lerp(Math.hypot(12, TRACK), TRACK, clamp01((a - a0) / 10));
        out.push(polar(r, a));
      }
      out.push(polar(TRACK, 45));
      return out;
    })(),
  );
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return { pts, L };
})();

const ringAt = (deg) => polar(TRACK, deg);
const angleOf = (p) => (Math.atan2(p.y - cy, p.x - cx) * 180) / Math.PI;

function leg(f, a, b, from, to, e = "mover") {
  return mix(from, to, prog(f, a, b, e));
}

/** Raio da ficha: 11 no trilho; 9,4 encaixada no nó (1 px de branco até o traço do nó). */
const DOCK_R = 9.4;
const dockR = (f, a, b) => lerp(DONUT.ficha, DOCK_R, prog(f, a, b, "mover"));
const undockR = (f, a, b) => lerp(DOCK_R, DONUT.ficha, prog(f, a, b, "mover"));

/**
 * Estado da ficha em f: { x, y, under: null|"dot"|"c3", inset, dock } ou null.
 * Ela vive no trilho r 92 e só anda no sentido horário; salta pelo raio até
 * o nó de porta de cada estação; atravessa a Cozinha por baixo de C3.
 */
export function fichaAt(f) {
  if (f < 152 || f >= 414) return null;
  if (f < 163) return { ...polar(TRACK * prog(f, 152, 163, "ponto"), -170), under: "dot" };
  if (f < 173) return { ...ringAt(lerp(-170, -135, prog(f, 163, 173, "mover"))) };
  if (f < 190) return { ...leg(f, 173, 180, ringAt(RAY.salao), NODE.salao), r: dockR(f, 173, 180), dock: f >= 180 ? "salao" : null };
  if (f < 196) return { ...leg(f, 190, 196, NODE.salao, ringAt(RAY.salao)), r: undockR(f, 190, 196) };
  if (f < 216) return { ...ringAt(lerp(-135, -45, prog(f, 196, 216, "mover"))) };
  if (f < 246) return { ...leg(f, 216, 223, ringAt(RAY.cozinha), NODE.cozinha), r: dockR(f, 216, 223), dock: f >= 223 ? "cozinha" : null };
  if (f < 252) {
    const u = prog(f, 246, 252, "sair");
    const d = 30 * u;
    return { x: NODE.cozinha.x + d / Math.SQRT2, y: NODE.cozinha.y + d / Math.SQRT2, r: DOCK_R, under: "c3", inset: 13 * (1 - u) };
  }
  if (f < 266) return null; // escondida dentro de C3
  if (f < 291) {
    const p = pointAlong(EXIT_PATH.pts, EXIT_PATH.L * prog(f, 266, 291, "mover"));
    return { x: p.x, y: p.y, under: "c3", inset: 0 };
  }
  if (f < 324) return { ...leg(f, 291, 298, ringAt(RAY.entrega), NODE.entrega), r: dockR(f, 291, 298), dock: f >= 298 ? "entrega" : null };
  if (f < 330) return { ...leg(f, 324, 330, NODE.entrega, ringAt(RAY.entrega)), r: undockR(f, 324, 330) };
  if (f < 350) return { ...ringAt(lerp(45, 135, prog(f, 330, 350, "mover"))) };
  if (f < 388) return { ...leg(f, 350, 357, ringAt(RAY.caixa), NODE.caixa), r: dockR(f, 350, 357), dock: f >= 357 ? "caixa" : null };
  if (f < 394) return { ...leg(f, 388, 394, NODE.caixa, ringAt(RAY.caixa)), r: undockR(f, 388, 394) };
  if (f < 407) return { ...ringAt(lerp(135, 186, prog(f, 394, 407, "mover"))) };
  return { ...polar(TRACK * (1 - prog(f, 407, 414, "mover")), 186), under: "dot" };
}

/** Ângulo do rastro (até onde a rosca está acesa), só horário na ida. */
export function trailAngle(f) {
  if (f < 163) return -170;
  if (f < 173) return lerp(-170, -135, prog(f, 163, 173, "mover"));
  if (f < 196) return -135;
  if (f < 216) return lerp(-135, -45, prog(f, 196, 216, "mover"));
  if (f < 271) return -45;
  if (f < 291) {
    const sweep = lerp(-45, 0, prog(f, 271, 281, "desenhar"));
    const fi = fichaAt(f);
    const onBand = fi && Math.hypot(fi.x - cx, fi.y - cy) <= 104;
    return Math.max(sweep, onBand ? angleOf(fi) : -999);
  }
  if (f < 330) return 45;
  if (f < 350) return lerp(45, 135, prog(f, 330, 350, "mover"));
  if (f < 394) return 135;
  if (f < 407) return lerp(135, 186, prog(f, 394, 407, "mover"));
  if (f < CUES.trailBack[0]) return 186;
  if (f < CUES.trailBack[1]) return lerp(186, -170, prog(f, CUES.trailBack[0], CUES.trailBack[1], "desenhar"));
  return -170;
}

function clickScale(b, f) {
  const a = CUES.click[b];
  return pulse(f, a, a + 4, 1.12, "mover", a + 1.5);
}

function fichaSvg(ctx, fi, f) {
  const s = fi.dock ? clickScale(fi.dock, f) : 1;
  const r = (fi.r ?? DONUT.ficha) * s;
  const body =
    el("circle", { cx: fi.x, cy: fi.y, r, fill: P.terracota500, ...strokeAttrs() }) +
    el("circle", { cx: fi.x, cy: fi.y, r: (3.5 * r) / DONUT.ficha, fill: P.branco });
  if (fi.under === "c3") {
    const i = fi.inset || 0;
    const hole = rectPath(C3R.x + i, C3R.y + i, C3R.w - 2 * i, C3R.h - 2 * i);
    return `<g clip-path="${ctx.clipPathD(`M-10 -10H1450V1450H-10Z${hole}`, true)}">${body}</g>`;
  }
  return body;
}

/* ------------------------------------------------------------------------ */
/* Nós, raios, conectores, pontas livres                                     */
/* ------------------------------------------------------------------------ */

function nodeSvg(b, f) {
  const inA = CUES.nodeIn[b];
  const outA = CUES.nodeOut[b];
  let s = prog(f, inA, inA + 6, "ponto");
  if (f >= outA) s *= 1 - prog(f, outA, outA + 5, "sair");
  if (s <= 0) return "";
  const done = CUES.done[b];
  const rearm = CUES.rearm[b];
  const feito = lin(f, done, done + 5) * (1 - lin(f, rearm, rearm + 4));
  s *= clickScale(b, f) * pulse(f, done, done + 5, 1.08, "mover") * pulse(f, CUES.beat[0], CUES.beat[1], 1.15, "mover");
  const p = NODE[b];
  return el("circle", { cx: p.x, cy: p.y, r: DONUT.nodeR * s, fill: mixColor(P.branco, P.salvia, feito), ...strokeAttrs() });
}

const CONN_INK = inkOver(0.4);
const NODE_INK = inkOver(0.55);

function raySvg(b, f) {
  const a = CUES.rayIn[b];
  const o = CUES.rayOut[b];
  const p0 = NODE[b];
  const p1 = polar(98, RAY[b]);
  const d = `M${n(p0.x)} ${n(p0.y)}L${n(p1.x)} ${n(p1.y)}`;
  const at = { stroke: CONN_INK, "stroke-width": STROKE.conector };
  if (f < o) return strokeReveal(d, prog(f, a, a + 9, "desenhar"), "start", at);
  return strokeReveal(d, 1 - prog(f, o, o + 6, "desenhar"), "end", at); // apaga do nó para o anel
}

function ringNodesSvg(f) {
  let s = "";
  for (const [k, a] of Object.entries(CUES.ringNodes)) {
    let sc = prog(f, a, a + 5, "ponto");
    const o = CUES.ringNodesOut[k];
    if (f >= o) sc *= 1 - prog(f, o, o + 5, "sair");
    if (sc <= 0) continue;
    const p = polar(DONUT.rOuter, +k);
    s += el("circle", { cx: p.x, cy: p.y, r: DONUT.ringNodeR * sc, fill: P.branco, stroke: NODE_INK, "stroke-width": STROKE.conector });
  }
  return s;
}

const PRONTO_D = `M${cx + DONUT.rOuter} ${cy}L${C3R.x + C3R.w / 2} ${cy}L${C3R.x + C3R.w / 2} ${C3R.y + C3R.h}`;
const PRONTO_Q = { x: C3R.x + C3R.w / 2, y: cy };

function prontoSvg(f) {
  const at = { stroke: CONN_INK, "stroke-width": STROKE.conector };
  if (f < 438) return strokeReveal(PRONTO_D, prog(f, 134, 146, "desenhar"), "start", at);
  return strokeReveal(PRONTO_D, 1 - prog(f, 438, 448, "desenhar"), "end", at); // apaga da rosca para C3
}

function prontoNodeSvg(f) {
  let sc = prog(f, 141, 146, "ponto");
  if (f >= 440) sc *= 1 - prog(f, 440, 444, "sair");
  if (sc <= 0) return "";
  return el("circle", { cx: PRONTO_Q.x, cy: PRONTO_Q.y, r: 6 * sc, fill: P.marfim, stroke: NODE_INK, "stroke-width": STROKE.conector });
}

const FREE_ENDS = [
  { id: "s2", a: { x: 664, y: 362 }, b: { x: 664, y: 322 }, draw: 136, dotOut: 442 },
  { id: "c2", a: { x: 1192, y: 398 }, b: { x: 1228, y: 398 }, draw: 139, dotOut: 440 },
  { id: "e4", a: { x: 856, y: 986 }, b: { x: 856, y: 1022 }, draw: 142, dotOut: 438 },
];

function freeEndsSvg(f) {
  let s = "";
  for (const e of FREE_ENDS) {
    const d = `M${e.a.x} ${e.a.y}L${e.b.x} ${e.b.y}`;
    const lineOut = e.dotOut + 5;
    const p = f < lineOut ? prog(f, e.draw, e.draw + 9, "desenhar") : 1 - prog(f, lineOut, lineOut + 6, "sair");
    s += strokeReveal(d, p, "start", { stroke: CONN_INK, "stroke-width": STROKE.conector });
    let sc = prog(f, e.draw + 9, e.draw + 14, "ponto");
    if (f >= e.dotOut) sc *= 1 - prog(f, e.dotOut, e.dotOut + 5, "sair");
    if (sc > 0) s += el("circle", { cx: e.b.x, cy: e.b.y, r: 6.5 * sc, fill: P.mostarda, stroke: NODE_INK, "stroke-width": STROKE.conector });
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* Tampas (fixas) e abas (crescem pelo eixo longo)                           */
/* ------------------------------------------------------------------------ */

const TP = tampas(M);
const rectEl = (r, fill, extra = {}) => el("rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill, stroke: NODE_INK, "stroke-width": STROKE.janela, ...extra });

function tampasSvg(f) {
  let s = "";
  for (const v of Object.values(TP)) {
    s += rectEl(v.bar, v.barFill);
    if (v.cap) s += rectEl(v.cap, v.capFill);
  }
  const b = TP.topo.bar;
  const lit = [lin(f, 205, 210), lin(f, 208, 213)].map((u) => u * (1 - lin(f, 452, 457)));
  [b.x + 26, b.x + 40].forEach((x, i) => {
    s += el("path", {
      d: `M${x} ${b.y + 5}L${x + 11} ${b.y + 12}L${x} ${b.y + 19}L${x + 4} ${b.y + 12}Z`,
      fill: mixColor(P.branco, P.mostarda, lit[i]),
      stroke: P.carvao,
      "stroke-width": STROKE.detalhe,
      "stroke-linejoin": "round",
    });
  });
  return s;
}

/** Aba que cresce a partir de uma ponta, com a tampa andando na frente. */
function tabSvg(ctx, o, p) {
  if (p <= 0) return "";
  const { x, y, w, h, axis, cap, fill, capFill, hatch } = o;
  const long = axis === "y" ? h : w;
  const Lv = long * p;
  const clipR = axis === "y" ? { x: x - 2, y, w: w + 4, h: Lv } : { x, y: y - 2, w: Lv, h: h + 4 };
  let body = "";
  const barLen = Math.min(long - cap, Math.max(0, Lv - cap));
  if (axis === "y") {
    if (barLen > 0.5) body += rectEl({ x, y, w, h: barLen }, fill);
    if (cap) body += rectEl({ x, y: y + Lv - cap, w, h: cap }, capFill);
  } else {
    if (barLen > 0.5) body += rectEl({ x, y, w: barLen, h }, fill);
    if (cap) body += rectEl({ x: x + Lv - cap, y, w: cap, h }, capFill);
  }
  if (hatch) {
    for (let i = 0; i < 12; i++) body += `<path d="M${x + 3} ${n(y + 6 + i * 6.5)}H${x + w - 3}" stroke="${P.carvao}" stroke-width="${STROKE.detalhe}"/>`;
  }
  return `<g clip-path="${ctx.clipRect(clipR)}">${body}</g>`;
}

const TABS = [
  { id: "s1", x: 301, y: 434, w: 27, h: 90, axis: "y", cap: 0, fill: P.papel, hatch: true, inn: 134, out: 442 },
  { id: "c2", x: 1192, y: 452, w: 27, h: 108, axis: "y", cap: 27, fill: P.salvia, capFill: P.salvia800, inn: 137, out: 440 },
  { id: "e1", x: 1033, y: 986, w: 207, h: 27, axis: "x", cap: 27, fill: P.terracota200, capFill: P.terracota, inn: 140, out: 438 },
];

function tabsSvg(ctx, f) {
  let s = "";
  for (const t of TABS) {
    const p = f < t.out ? prog(f, t.inn, t.inn + 11, "entrar") : 1 - prog(f, t.out, t.out + 9, "sair");
    s += tabSvg(ctx, t, p);
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* Figurantes e linhas de chão                                               */
/* ------------------------------------------------------------------------ */

const GROUNDS = [
  { id: "dir", d: "M1060 1150H1300", y: 1150 },
  { id: "esq", d: "M360 890H472", y: 890 },
];
const FIGS = [
  { id: "clienteCaixa", ground: 890, inn: 140, out: 440 },
  { id: "gerente", ground: 1150, inn: 142, out: 442 },
  { id: "cliente", ground: 1150, inn: 145, out: 444 },
];

function figurantesSvg(ctx, art, f, errors) {
  let s = "";
  for (const g of GROUNDS) {
    const p = f < 450 ? prog(f, 138, 148, "desenhar") : 1 - prog(f, 450, 458, "sair");
    s += strokeReveal(g.d, p, "center", { stroke: NODE_INK, "stroke-width": STROKE.janela });
  }
  const ergue = prog(f, 414, 426, "entrar") * (1 - prog(f, 442, 450, "sair"));
  const estado = { f, t: f / FRAME.fps, gerente: { ergue }, cliente: {}, clienteCaixa: {} };
  for (const fg of FIGS) {
    const p = f < fg.out ? prog(f, fg.inn, fg.inn + 12, "entrar") : 1 - prog(f, fg.out, fg.out + 8, "sair");
    if (p <= 0) continue;
    const svg = safe((e) => art.figurantes.render(fg.id, e), estado, errors, `figurantes.${fg.id}`);
    if (!svg) continue;
    const dy = (1 - p) * 112;
    const body = dy ? `<g transform="translate(0 ${n(dy)})">${svg}</g>` : svg;
    s += p < 1 ? `<g clip-path="${ctx.clipRect({ x: 0, y: 0, w: 1440, h: fg.ground + 1.2 })}">${body}</g>` : body;
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* O quadro                                                                  */
/* ------------------------------------------------------------------------ */

export function buildScore({ art }) {
  const errors = new Map();
  function draw(f, ctx) {
    const theta = trailAngle(f);
    const fi = fichaAt(f);
    let s = "";
    // 1. raios, conector do pronto, pontas livres (por baixo de tudo)
    for (const b of BLOCKS) s += raySvg(b, f);
    s += prontoSvg(f) + freeEndsSvg(f);
    // 2. tampas e abas
    s += tampasSvg(f) + tabsSvg(ctx, f);
    // 3. ladrilhos ou janelas, bloco a bloco
    for (const b of BLOCKS) {
      const asWindows = f >= CUES.wave[b] && f < CUES.linesBack[1] + 1;
      if (asWindows) for (const id of B[b].windows) s += windowFull(ctx, art, id, f, errors);
      else s += tilesSvg(b, f);
    }
    // 4. cantos da marca / colchetes
    for (const b of BLOCKS) s += cornerSvg(b, f);
    // 5. rosca (ou anel) com rastro
    s += donutSvg(f, theta);
    // 6. ficha sob o ponto (nascer e mergulhar)
    if (fi && fi.under === "dot") s += fichaSvg(ctx, fi, f);
    // 7. ponto
    s += dotSvg(f);
    // 8. nós
    s += ringNodesSvg(f) + prontoNodeSvg(f);
    for (const b of BLOCKS) s += nodeSvg(b, f);
    // 9. ficha
    if (fi && fi.under !== "dot") s += fichaSvg(ctx, fi, f);
    // 10. figurantes e chãos
    s += figurantesSvg(ctx, art, f, errors);
    return s;
  }
  return { duration: DURATION, frames: TOTAL, draw, errors, CUES };
}

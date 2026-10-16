/**
 * O TURNO NO MESMO PULSO — o filme da seção #visao do site.
 * Master 1440 × 810 (16:9), fundo #f3efe7 (o body do site), 30 fps, 16,0 s (480 quadros),
 * laço sem corte. Roteiro e porquê: ./01-storyboard.md. Gramática: art/login-motion-flat/01-estilo.md.
 * Rodada da crítica (CRITICA.md, E1–E8 e D1–D6): ver NOTAS.md.
 *
 * O painel do gerente num cata-vento de oito janelas em volta do CORAÇÃO (o ponto e o anel da
 * marca; os quatro L moram nos cantos de fora do painel, como colchetes: a marca aberta sobre o
 * turno inteiro). Cada estação tem um ladrilho de sistema encostado no centro (mapa do salão,
 * KDS, mapa das entregas, caixa) e uma cena na ponta (o salão TL, a cozinha TR, o motoboy BR e o
 * gráfico do turno BL — o mapa da marca).
 *
 *   - Abre por batidas, quatro de cada vez: a 1ª sístole dispara os 4 fios e os 4 nós; a 2ª abre
 *     os 4 ladrilhos de sistema presos ao nó; a 3ª desdobra as 4 cenas a partir dos ladrilhos e os
 *     L chegam aos cantos.
 *   - Rotina (4 batidas): o evento acontece NA estação (uma mesa ocupa, a comanda pronta sobe, a
 *     moto chega à casa, o cliente paga); ali nasce o ponto terracota, que corre para dentro pelo
 *     fio; as quatro faíscas chegam ao anel no mesmo quadro e o coração bate em resposta; o
 *     gráfico ganha um ponto e as molduras dos ladrilhos acendem juntas: todo mundo vê o mesmo.
 *   - A Sinapse antecipa: a projeção do pico aparece no gráfico; o coração dá a batida mais forte e
 *     manda o ✦ ao norte; os colchetes enquadram uma mesa LIVRE no mapa; o garçom (só com a
 *     maquininha) abre a mesa (✓ na plaquinha e na tela da maquininha); os clientes chegam e a
 *     mesa aberta volta ao painel como faísca: a projeção vira linha cheia.
 *   - Fecha por diástole: dois ecos convergem para o coração e recolhem as cenas e depois os
 *     ladrilhos; os fios voltam ao anel; o coração bate a última vez e repousa (o q 0).
 *
 * O CONTRATO DO AO VIVO (o mesmo do login; ver ../_modelo/film.js): função pura de f; q 480 ≡ q 0;
 * q 0–13 e q 468–479 parados; LAYER_KEYS estáveis; draw = layers().join(""); SVG sem texto.
 */
import { PALETTE as P, STROKE } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import {
  FPS, n, el, prog, lin, pulse, wave, lerp, clamp01, mixColor, inkOver, strokeReveal, windowSvg, growRect, sectorPath, polylineLength, pointAlong,
} from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { cantoPath } from "../../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs";
import {
  GRAFICO, CAIXA, SALAO_MAPA, SALAO, KDS, COZINHA, ENTREGAS, MOTO, MESAS, GARCOM_X, CASAS, LOJA, KDS_EVENTO, CAIXA_EVENTO, PONTOS, PICO,
  graficoFace, caixaCena, salaoMapa, salaoCena, kdsTela, cozinhaCena, entregasMapa, motoCena, gerente, estrela,
} from "./cenas.mjs";

/* ------------------------------------------------------------------------ */
/* Quadro, seção, laço                                                       */
/* ------------------------------------------------------------------------ */

export const TOTAL = 480;
export const DURATION = TOTAL / FPS; // 16,0 s
/** #visao: 1440 × 810 (16:9), cover no desktop, contain no tablet, 4:3 no celular (00-secoes.md) */
export const MASTER = Object.freeze({ w: 1440, h: 810 });
/** o fundo real da seção (o body do site, = PALETTE.marfim): janela neutra aqui é papel ou branco */
export const BACKGROUND = "#f3efe7";
export const SECTION = "#visao";
/** pôster vetorial e modo parado: o painel cheio no fim do turno (como o POSTER_CLIMAX do login) */
export const POSTER = 428;
/** o ao vivo começa na abertura: só o coração, antes de o painel montar */
export const START_FRAME = 0;
/** faixa sempre visível (o celular 4:3 corta x < 180 e x > 1260; o desktop, ~28 px em cima e embaixo) */
export const ALWAYS_VISIBLE = Object.freeze({ x: 180, y: 28, w: 1080, h: 754 });
/** nenhum texto do site fica por cima do filme; as bordas de fora (o celular corta) ficam só com fundo */
export const CALM_ZONES = Object.freeze({
  "fora.esq": Object.freeze({ x: 0, y: 0, w: 168, h: 810 }),
  "fora.dir": Object.freeze({ x: 1272, y: 0, w: 168, h: 810 }),
});

/* ------------------------------------------------------------------------ */
/* Geometria (px do master; grade de 48 a partir do centro 720, 405)         */
/* ------------------------------------------------------------------------ */

const C = Object.freeze({ x: 720, y: 405 });
/** o coração: o anel e o ponto da marca (escala 5,4 no anel; o ponto maior, a maior massa saturada) */
const RING = Object.freeze({ r: 62, w: 8, dot: 34 });
/**
 * O cata-vento no mapa da marca (D1): TL salão, TR cozinha, BR entregas, BL caixa. Cada braço é um
 * ladrilho de sistema (encostado no centro, com o nó) e uma cena (na ponta, canto de fora r 48 com
 * o colchete). Canais de 24 px; as cenas TL e BR deslocadas 24 px para fora (D2: silhueta em degraus).
 * `dob` = a borda presa da dobradiça (sistema: a do nó; cena: a que divide com o seu ladrilho).
 */
const WIN = Object.freeze({
  salao: { x: 288, y: 45, ...SALAO, canto: "tl", dob: "right" },
  mapa: { x: 600, y: 69, ...SALAO_MAPA, dob: "bottom" },
  cozinha: { x: 864, y: 69, ...COZINHA, canto: "tr", dob: "bottom" },
  kds: { x: 864, y: 285, ...KDS, dob: "left" },
  entregas: { x: 600, y: 549, ...ENTREGAS, dob: "top" },
  moto: { x: 840, y: 573, ...MOTO, canto: "br", dob: "left" },
  caixa: { x: 288, y: 285, ...CAIXA, dob: "right" },
  grafico: { x: 288, y: 525, ...GRAFICO, canto: "bl", dob: "top" },
});
const JANELAS = ["salao", "mapa", "cozinha", "kds", "moto", "entregas", "grafico", "caixa"];
const SISTEMAS = ["mapa", "kds", "entregas", "caixa"];
const CENAS = ["salao", "cozinha", "moto", "grafico"];
/** os quatro fios: norte → mapa do salão, leste → KDS, sul → mapa das entregas, oeste → caixa */
const DIRS = ["n", "l", "s", "o"];
const ANG = Object.freeze({ n: -90, l: 0, s: 90, o: 180 });
const SISTEMA_DE = Object.freeze({ n: "mapa", l: "kds", s: "entregas", o: "caixa" });
const R0 = RING.r + RING.w / 2 + 3; // onde o fio encosta no anel
const R1 = 144; // o nó, na borda do ladrilho
const at = (r, deg) => ({ x: C.x + r * Math.cos((deg * Math.PI) / 180), y: C.y + r * Math.sin((deg * Math.PI) / 180) });
const NO = Object.fromEntries(DIRS.map((d) => [d, at(R1, ANG[d])]));
const NODE_R = 12;
/** os colchetes da marca nos cantos de fora das cenas (TL e BR a 1, TR e BL a 0,72), escala 8 = raio 48 */
const COLCHETE = Object.freeze({ k: 2, s: 8 });
const CANTOS = Object.freeze({ tl: "salao", tr: "cozinha", br: "moto", bl: "grafico" });
const OPAC = Object.freeze({ tl: 1, tr: 0.72, br: 1, bl: 0.72 });
/** pontas livres nos canais de cima e de baixo, com o ponto mostarda fora do painel */
const PONTAS = Object.freeze([
  { a: { x: 852, y: 69 }, b: { x: 852, y: 44 } },
  { a: { x: 588, y: 741 }, b: { x: 588, y: 766 } },
]);
/** a gerente: fora do painel, à esquerda do gráfico, num chão fino; olha o coração */
const GERENTE = Object.freeze({ x: 222, base: 741, chao: "M180 741H266" });
const ANEL = mixColor(BACKGROUND, P.terracota, 0.25);
const ANEL_VIVO = mixColor(BACKGROUND, P.terracota, 0.5);
const MOLDURA = inkOver(0.55, BACKGROUND);
const MOLDURA_VIVA = inkOver(0.8, BACKGROUND);
const FIO = inkOver(0.55, BACKGROUND);
const FIO_VIVO = inkOver(0.9, BACKGROUND);
const abs = (id, p) => ({ x: WIN[id].x + p.x, y: WIN[id].y + p.y });

/* ------------------------------------------------------------------------ */
/* T — a folha de tempo (quadros). Toda deixa do filme mora aqui.            */
/* ------------------------------------------------------------------------ */

/** as batidas de rotina (o painel recebe as quatro estações) */
const ROTINA = Object.freeze([124, 176, 370, 412]);

export const T = Object.freeze({
  poster: [0, 13], // parado (e de novo em q 468–479): só o coração, as peças e a gerente
  // a montagem: três sístoles, quatro de cada vez
  monta: Object.freeze({ batidas: [20, 44, 68], fios: [21, 28], nos: [26, 32], sistema: [45, 56], cenas: [69, 80], pontas: [72, 80] }),
  rotina: ROTINA,
  // a Sinapse antecipa: abrir a mesa antes do pico
  proj: [196, 208], // a projeção tracejada do pico sobe no gráfico
  sinapse: 214, // a batida mais forte; o ✦ sai ao norte
  estrela: [215, 224, 234], // anel → nó → mesa A (o ✦ abre nos colchetes)
  arco: [215, 222, 318, 330], // o arco de cima do anel acende e apaga
  fioVivo: [215, 224, 318, 330],
  colchetes: [232, 244, 312, 318, 320, 332], // entram (por dentro da janela), viram sálvia, saem
  garcom: [254, 272], // o garçom anda até a mesa vazia (na cena e no mapa)
  apresenta: [272, 278], // ergue a maquininha e toca: abre a mesa
  ok: [276, 280], // ✓ na tela da maquininha
  aberta: [278, 284], // a plaquinha e o ponto do mapa: livre → aberta ✓
  chegam: [288, 298], // os clientes chegam e sentam
  ocupa: [292, 298], // a mesa aberta vira ocupada (no mapa: as cadeiras enchem)
  consequencia: 312, // a mesa ocupada chega ao painel: a faísca do norte, o coração, a linha cheia
  ergue: [256, 268, 334, 348], // a gerente ergue o tablet (o ✦ na tela) enquanto o garçom vai (longe dos ecos), e baixa
  frigideira: [[268, 278], [392, 402]], // o cozinheiro no tempo dele (fora das batidas)
  // a diástole: dois ecos convergem e recolhem
  recolhe: Object.freeze({ batidas: [440, 456], cenas: [437, 448], pontas: [440, 446], sistema: [451, 462], fios: [458, 464], nos: [458, 464] }),
  still: 468, // daqui ao fim: o q 0
});
export const CUES = T;

export const SCENES = Object.freeze([
  [0, "abertura: só o coração"], [20, "1ª sístole: os fios"], [44, "2ª: os ladrilhos"], [68, "3ª: as cenas e os L"],
  [104, "rotina: cada estação no seu tempo"], [124, "o coração bate em resposta"], [176, "2ª rotina"], [196, "a projeção do pico"],
  [214, "a Sinapse: o ✦ ao norte"], [232, "os colchetes na mesa livre"], [250, "o garçom abre a mesa"], [288, "os clientes chegam"],
  [312, "a mesa chega ao painel"], [370, "3ª rotina"], [412, "4ª rotina"], [POSTER, "o turno cheio (pôster)"], [440, "diástole"], [468, "repouso ≡ q 0"],
]);
export const KEYFRAMES = Object.freeze([
  [0, "abertura: só o coração"], [76, "3ª sístole: as cenas abrem e os L chegam aos cantos"], [116, "cada estação manda o seu ponto"],
  [124, "as quatro faíscas chegam juntas; o coração responde"], [222, "a Sinapse: o ✦ sai ao norte"], [240, "os colchetes na mesa livre"],
  [280, "o garçom abre a mesa (✓ na plaquinha)"], [316, "a mesa ocupada chega ao painel: o pico"], [POSTER, "o turno cheio (pôster do modo parado)"], [446, "diástole: o eco recolhe as cenas"],
]);

/* ------------------------------------------------------------------------ */
/* Curvas da batida                                                          */
/* ------------------------------------------------------------------------ */

function bate(f, b, dur = 16) {
  if (f <= b || f >= b + dur) return 0;
  if (f < b + 3) return prog(f, b, b + 3, "entrar");
  return 1 - prog(f, b + 3, b + dur, "mover");
}
const inspira = (f, b) => (f > b - 6 && f < b ? prog(f, b - 6, b, "sair") : 0);

/** força das batidas no quadro f: amplitude do ponto (já com a inspiração) e da batida (0..1) para o resto */
function batida(f) {
  let k = 0; // 0..1 para o anel e o ponto "agora"
  let kL = 0; // o passo dos L dos cantos (1 = 7 px; a Sinapse empurra 1,6 = 11 px)
  let amp = 0; // fração extra do raio do ponto
  let ins = 0;
  const um = (b, a, dur = 16, insK = 1, durL = 9, ampL = 1) => {
    const v = bate(f, b, dur);
    if (v * a > amp) amp = v * a;
    k = Math.max(k, v * Math.min(1, a / 0.14));
    kL = Math.max(kL, ampL * bate(f, b, durL));
    ins = Math.max(ins, insK * inspira(f, b));
  };
  for (const b of T.monta.batidas) um(b, 0.14, 12);
  for (const b of ROTINA) um(b, 0.12, 12);
  um(T.sinapse, 0.34, 20, 1.5, 20, 1.6); // a batida mais forte: o ponto +34 %, os L 11 px
  um(T.consequencia, 0.15, 12);
  um(T.recolhe.batidas[0], 0.14, 12);
  um(T.recolhe.batidas[1], 0.18, 12, 1, 9); // a última, mais forte e curta (termina em q 468)
  return { k: Math.min(1, k), kL, amp, inspira: ins };
}

/* ------------------------------------------------------------------------ */
/* Montagem e recolhimento: presença de cada peça                            */
/* ------------------------------------------------------------------------ */

/** dobradiça de cada janela (0 fechada → 1 aberta) */
function abertura(id, f) {
  const cena = CENAS.includes(id);
  const [a, b] = cena ? T.monta.cenas : T.monta.sistema;
  const [c, d] = cena ? T.recolhe.cenas : T.recolhe.sistema;
  if (f < c) return prog(f, a, b, "entrar");
  return 1 - prog(f, c, d, "mover"); // a diástole dobra em onda (não apaga num estalo)
}

function fiosP(f) {
  const [a, b] = T.monta.fios;
  const [c, d] = T.recolhe.fios;
  return f < c ? prog(f, a, b, "desenhar") : 1 - prog(f, c, d, "sair");
}

function nosP(f) {
  const [a, b] = T.monta.nos;
  const [c, d] = T.recolhe.nos;
  return f < c ? prog(f, a, b, "ponto") : 1 - prog(f, c, d, "sair");
}

/* ------------------------------------------------------------------------ */
/* A rotina: o evento na estação, o ponto que vira faísca e corre para dentro */
/* ------------------------------------------------------------------------ */

const POP = 4; // o ponto nasce em 4 q no lugar do evento
/** a viagem de cada fio (q): as estações mandam com 2 q de diferença, no sentido horário (salão, cozinha, rua, caixa), e chegam juntas */
const DUR = Object.freeze({ n: 15, l: 13, s: 11, o: 9 });
const MESA = Object.fromEntries(MESAS.map((m) => [m.id, m]));
/** o que muda em cada batida de rotina, em cada estação */
const ROTEIRO = Object.freeze([
  { mesa: ["C", 0, 1], caixa: "cartao", casa: 0 },
  { mesa: ["D", 2, 3], caixa: "pix", casa: 1 },
  { mesa: ["B", 1, 2], caixa: "cartao", casa: 2 },
  { mesa: ["D", 3, 0], caixa: "pix", casa: 3 },
]);
/** onde a moto encosta para entregar em cada casa (na rua ao lado dela) */
const PARADA = Object.freeze([{ x: 40, y: 61 }, { x: 88, y: 119 }, { x: 175, y: 148 }, { x: 59, y: 148 }]);
const ROTA = Object.freeze([
  [{ x: LOJA.x, y: 61 }, PARADA[0]],
  [PARADA[0], { x: 59, y: 61 }, { x: 59, y: 119 }, PARADA[1]],
  [PARADA[1], { x: 175, y: 119 }, PARADA[2]],
  [PARADA[2], { x: 175, y: 119 }, { x: 59, y: 119 }, PARADA[3]],
]);

/** o lugar (master) onde o evento de cada estação acontece na batida i */
function lugarEvento(d, i) {
  const r = ROTEIRO[i];
  if (d === "n") return abs("mapa", MESA[r.mesa[0]]);
  if (d === "l") return abs("kds", KDS_EVENTO);
  if (d === "s") return abs("entregas", CASAS[r.casa]);
  return abs("caixa", CAIXA_EVENTO[r.caixa]);
}

/**
 * Para cada batida e cada fio: o caminho da faísca (evento → nó → anel), a partida e o evento.
 * As partidas saem da geometria: todas chegam ao anel no quadro da batida.
 */
function viagem(pts, b, dur, noIdx = 1) {
  const L = polylineLength(pts);
  const parte = b - dur;
  const L1 = polylineLength(pts.slice(0, noIdx + 1)); // até o nó
  return { pts, L, b, parte, evento: parte - POP, noEm: parte + (L1 / L) * dur };
}
const VIAGENS = ROTINA.map((b, i) => Object.fromEntries(DIRS.map((d) => [d, viagem([lugarEvento(d, i), NO[d], at(R0, ANG[d])], b, DUR[d])])));
/** a mesa aberta chega ao painel: a faísca do norte, saindo da mesa A */
/** o corredor do meio do mapa (x local 120, livre entre as cadeiras de A e de B): o ✦ e o ponto da volta passam por ele */
const CORREDOR = abs("mapa", { x: 120, y: MESA.A.y });
const VIAGEM_CONSEQ = viagem([abs("mapa", MESA.A), CORREDOR, NO.n, at(R0, -90)], T.consequencia, 12, 2);
/** o quadro do evento de cada estação na batida i */
const evento = (d, i) => VIAGENS[i][d].evento;

/* ------------------------------------------------------------------------ */
/* Estados das janelas                                                       */
/* ------------------------------------------------------------------------ */

/** a moldura dos quatro ladrilhos de sistema acende junta quando o coração responde */
function molduraDe(id, f) {
  let a = 0;
  if (SISTEMAS.includes(id)) for (const b of [...ROTINA, T.consequencia]) a = Math.max(a, 0.8 * prog(f, b + 1, b + 3, "entrar") * (1 - prog(f, b + 7, b + 10, "mover")));
  // na Sinapse o painel INTEIRO presta atenção: as oito molduras acendem (as cenas meio quadro depois)
  const atraso = SISTEMAS.includes(id) ? 0 : 2;
  a = Math.max(a, prog(f, T.sinapse + 1 + atraso, T.sinapse + 3 + atraso, "entrar") * (1 - prog(f, T.sinapse + 15, T.sinapse + 19, "mover")));
  return { color: mixColor(MOLDURA, MOLDURA_VIVA, a), width: lerp(STROKE.janela, 3.5, a) };
}

/** os pontos do gráfico: um por batida de rotina e o pico na consequência da Sinapse */
const PONTO_EM = Object.freeze([ROTINA[0], ROTINA[1], T.consequencia, ROTINA[2], ROTINA[3]]);
function graficoEstado(f) {
  let k = 0;
  let u = 0;
  for (const b of PONTO_EM) {
    const p = prog(f, b, b + 10, "desenhar");
    if (p >= 1) k++;
    else if (p > 0) u = p;
  }
  const B = batida(f);
  const pulso = 1 + 1.6 * B.amp - 0.05 * B.inspira;
  const proj = k <= PICO - 1 ? prog(f, T.proj[0], T.proj[1], "desenhar") : 0;
  return { k, u, pulso, proj };
}

const MESA_INICIO = Object.freeze({ A: 0, B: 1, C: 0, D: 2 });
function mesasEm(f) {
  const mesas = {};
  for (const m of MESAS) mesas[m.id] = { de: MESA_INICIO[m.id], para: MESA_INICIO[m.id], u: 0 };
  ROTINA.forEach((b, i) => {
    const [id, de, para] = ROTEIRO[i].mesa;
    const e = evento("n", i);
    if (f >= e) mesas[id] = { de, para, u: prog(f, e, e + 8, "ponto") };
  });
  if (f >= T.aberta[0]) mesas.A = { de: 0, para: 4, u: prog(f, T.aberta[0], T.aberta[1], "ponto") };
  if (f >= T.ocupa[0]) mesas.A = { de: 4, para: 1, u: prog(f, T.ocupa[0], T.ocupa[1], "entrar") };
  return mesas;
}

const garcomU = (f) => prog(f, T.garcom[0], T.garcom[1], "mover");

function mapaEstado(f) {
  const u = garcomU(f);
  return { mesas: mesasEm(f), garcom: { x: lerp(14, 62, u), y: 93 } };
}

/** o garçom anda com peso (D3): a perna troca a cada 5 q e ele inclina 3° para a frente */
function salaoEstado(f) {
  const u = garcomU(f);
  const anda = f > T.garcom[0] && f < T.garcom[1];
  const passo = anda ? 0.5 + 0.22 * Math.sin((Math.PI * (f - T.garcom[0])) / 5) : 0.5;
  const inclina = 3 * prog(f, T.garcom[0], T.garcom[0] + 4, "entrar") * (1 - prog(f, T.garcom[1] - 4, T.garcom[1], "mover"));
  const [a0, a1] = T.apresenta;
  const [o0, o1] = T.ok;
  return {
    garcomX: lerp(GARCOM_X.casa, GARCOM_X.mesa, u),
    lado: 1,
    passo,
    inclina,
    apresenta: prog(f, a0, a1, "entrar") * (1 - prog(f, a1 + 6, a1 + 14, "mover")),
    tela: prog(f, a0 + 2, o0, "entrar") * (1 - prog(f, a1 + 6, a1 + 12, "mover")),
    ok: prog(f, o0, o1, "linear") * (1 - prog(f, a1 + 6, a1 + 12, "mover")),
    mesa: mesasEm(f).A,
    chegam: prog(f, T.chegam[0], T.chegam[1], "entrar"),
  };
}

/** o caixa: cartão (arcos) ou Pix (o QR fica sálvia ✓); a tela da maquininha aprova sempre */
function caixaEstado(f) {
  const e = { toque: 0, pix: 0, arcos: 0, tela: 0, telaFecha: 0 };
  ROTINA.forEach((b, i) => {
    const A = evento("o", i);
    if (f < A - 4 || f > A + 34) return;
    if (ROTEIRO[i].caixa === "pix") e.pix = prog(f, A, A + 4, "ponto") * (1 - prog(f, A + 20, A + 24, "sair"));
    else {
      e.toque = prog(f, A - 4, A, "mover") * (1 - prog(f, A + 5, A + 11, "mover"));
      e.arcos = prog(f, A - 1, A + 4, "entrar") * (1 - prog(f, A + 5, A + 8, "sair"));
    }
    e.tela = f < A + 24 ? prog(f, A - 1, A + 2, "ponto") + prog(f, A + 3, A + 6, "mover") : 0;
    e.telaFecha = prog(f, A + 21, A + 24, "sair");
  });
  return e;
}

/** a esteira: a pronta sobe e as outras andam (um movimento); a nova acende parada depois */
function kdsEstado(f) {
  let giro = 0;
  let u = 0;
  let novo = 1;
  ROTINA.forEach((b, i) => {
    const A = evento("l", i);
    const p = prog(f, A - 1, A + 5, "mover");
    if (p >= 1) {
      giro++;
      novo = prog(f, A + 7, A + 11, "linear");
    } else if (p > 0) u = p;
  });
  return { giro, u, novo };
}

function cozinhaEstado(f) {
  let frigideira = 0;
  let pulo = 0;
  for (const [a, b] of T.frigideira) {
    if (f > a && f < b) {
      frigideira = f < a + 4 ? prog(f, a, a + 4, "mover") : 1 - prog(f, a + 4, b, "mover");
      pulo = lin(f, a + 1, b);
    }
  }
  return { frigideira, pulo, vapor: (((f / 40) % 1) + 1) % 1, chama: 1, chamaForma: 0 };
}

/** a moto do mapa: anda pela rua até a casa de cada batida e chega no quadro do evento */
const angulo = (p, q) => (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI;
function motoMapa(f) {
  let pos = { x: LOJA.x, y: 61, dir: 180 };
  ROTINA.forEach((b, i) => {
    const chega = evento("s", i);
    const sai = chega - 20;
    if (f < sai) return;
    const pts = ROTA[i];
    const L = polylineLength(pts);
    const u = prog(f, sai, chega, "mover");
    const p = pointAlong(pts, L * u);
    const seg = Math.max(1, Math.min(pts.length - 1, p.i || 1));
    pos = { x: p.x, y: p.y, dir: angulo(pts[seg - 1], pts[seg]) };
  });
  return pos;
}

function entregasEstado(f) {
  const selos = [0, 0, 0, 0];
  ROTINA.forEach((b, i) => {
    const A = evento("s", i);
    selos[ROTEIRO[i].casa] = prog(f, A + 1, A + 7, "ponto") * (1 - prog(f, A + 30, A + 36, "sair"));
  });
  return { motos: [motoMapa(f)], selos };
}

/** a rua anda em velocidade constante (a moto nunca para); as rodas acompanham */
function motoEstado(f) {
  const rua = 0.6 * f; // devagar e sempre: cruzeiro, sem tranco
  return { rua, rodas: (rua / 15.3) * (180 / Math.PI), vento: 0.7 };
}

/* ------------------------------------------------------------------------ */
/* O coração, o eco, os fios, os nós, as faíscas                             */
/* ------------------------------------------------------------------------ */

function anelSvg(f) {
  const B = batida(f);
  const r = RING.r * (1 + 0.05 * B.k - 0.02 * B.inspira);
  let s = el("circle", { cx: C.x, cy: C.y, r, fill: "none", stroke: mixColor(ANEL, ANEL_VIVO, B.k), "stroke-width": RING.w });
  const [l0, l1, l2, l3] = T.arco;
  const k = prog(f, l0, l1, "entrar") * (1 - prog(f, l2, l3, "sair"));
  if (k > 0.002) {
    const half = 50 * k;
    s += el("path", { d: sectorPath(C.x, C.y, r - RING.w / 2, r + RING.w / 2, -90 - half, -90 + half), fill: P.terracota });
  }
  return s;
}

function pontoSvg(f) {
  const B = batida(f);
  return el("circle", { cx: C.x, cy: C.y, r: RING.dot * (1 + B.amp - 0.05 * B.inspira), fill: P.terracota });
}

/** o eco: para fora em cada batida (passa por baixo das janelas); para dentro na diástole */
function ecoSvg(f) {
  let s = "";
  const ring = (r, alpha, w = 3) => (s += el("circle", { cx: C.x, cy: C.y, r, fill: "none", stroke: P.carvao, "stroke-width": w, "stroke-opacity": +alpha.toFixed(3) }));
  const fora = (b, a0, dur = 16, r1 = 182, w = 3) => {
    const u = lin(f, b, b + dur);
    if (u <= 0 || u >= 1) return;
    ring(lerp(RING.r + 8, r1, prog(u, 0, 1, "entrar")), a0 * (1 - prog(u, 0.2, 1, "desenhar")), w);
  };
  const dentro = (b, dur = 10) => {
    const u = lin(f, b - dur, b);
    if (u <= 0 || u >= 1) return;
    ring(lerp(470, RING.r + 8, prog(u, 0, 1, "mover")), 0.5 * prog(u, 0, 0.25, "entrar") * (1 - prog(u, 0.85, 1, "sair")));
  };
  for (const b of T.monta.batidas.slice(1)) fora(b, 0.45, 14); // a 1ª sístole é só os fios disparando
  for (const b of ROTINA) fora(b, 0.32, 10, 160);
  // a Sinapse: dois anéis mais grossos, que terminam antes da leitura parada (q 235)
  fora(T.sinapse, 0.7, 21, 250, 4.5);
  fora(T.sinapse + 5, 0.5, 16, 228, 3.5);
  fora(T.consequencia, 0.32, 10, 160);
  for (const b of T.recolhe.batidas) dentro(b);
  return s;
}

function fiosSvg(f) {
  const p = fiosP(f);
  let s = "";
  for (const d of DIRS) {
    const a = at(R0, ANG[d]);
    const b = NO[d];
    s += strokeReveal(`M${n(a.x)} ${n(a.y)}L${n(b.x)} ${n(b.y)}`, p, "start", { stroke: FIO, "stroke-width": 2.5 });
  }
  const [a0, a1] = T.monta.pontas;
  const [c0, c1] = T.recolhe.pontas;
  const q = f < c0 ? prog(f, a0, a1, "desenhar") : 1 - prog(f, c0, c1, "sair");
  for (const pt of PONTAS) {
    s += strokeReveal(`M${pt.a.x} ${pt.a.y}L${pt.b.x} ${pt.b.y}`, q, "start", { stroke: inkOver(0.4, BACKGROUND), "stroke-width": STROKE.conector });
    const k = q >= 0.999 ? 1 : clamp01((q - 0.7) / 0.3);
    if (k > 0.001) s += el("circle", { cx: pt.b.x, cy: pt.b.y, r: 6.5 * k, fill: P.mostarda, stroke: MOLDURA, "stroke-width": STROKE.conector });
  }
  return s;
}

/** o fio do norte fica firme enquanto a Sinapse aponta */
function fioVivoSvg(f) {
  const [l0, l1, l2, l3] = T.fioVivo;
  const a = at(R0, -90);
  const d = `M${n(a.x)} ${n(a.y)}L${n(NO.n.x)} ${n(NO.n.y)}`;
  const att = { stroke: FIO_VIVO, "stroke-width": 3, "stroke-linecap": "round" };
  if (f < l2) return strokeReveal(d, prog(f, l0, l1, "desenhar"), "start", att);
  return strokeReveal(d, 1 - prog(f, l2, l3, "desenhar"), "end", att);
}

/** o nó bate quando a faísca passa por ele (a estação "manda") */
function noSvg(d, f) {
  const p = nosP(f);
  if (p <= 0) return "";
  let s = p;
  for (const V of VIAGENS) s *= pulse(f, V[d].noEm - 1, V[d].noEm + 5, 1.3, "mover", V[d].noEm + 1);
  if (d === "n") {
    s *= pulse(f, VIAGEM_CONSEQ.noEm - 1, VIAGEM_CONSEQ.noEm + 5, 1.3, "mover", VIAGEM_CONSEQ.noEm + 1);
    s *= pulse(f, T.estrela[1] - 1, T.estrela[1] + 5, 1.35, "mover", T.estrela[1] + 1);
  }
  return el("circle", { cx: NO[d].x, cy: NO[d].y, r: NODE_R * s, fill: P.branco, stroke: P.carvao, "stroke-width": 2.25 });
}

/** a faísca: o ponto da marca nasce no lugar do evento, corre ao nó e ao anel, e some no anel */
function faiscaUma(V, f) {
  const { pts, L, b, parte, evento: e } = V;
  if (f <= e || f >= b + 1) return "";
  const R = 10;
  let r;
  let p;
  if (f < parte) {
    r = R * prog(f, e, parte, "ponto");
    p = pts[0];
  } else {
    p = pointAlong(pts, L * lin(f, parte, b));
    r = R * (f > b - 1.5 ? 1 - prog(f, b - 1.5, b + 1, "sair") : 1);
  }
  if (r <= 0.2) return "";
  return el("circle", { cx: p.x, cy: p.y, r: r + 3.5, fill: BACKGROUND }) + el("circle", { cx: p.x, cy: p.y, r, fill: P.terracota, stroke: P.carvao, "stroke-width": 2 });
}

function faiscaSvg(d, f) {
  let s = "";
  for (const V of VIAGENS) s += faiscaUma(V[d], f);
  if (d === "n") s += faiscaUma(VIAGEM_CONSEQ, f);
  return s;
}

/** o ✦ da Sinapse: sai do anel ao norte, passa pelo nó e chega à mesa livre, onde abre nos colchetes */
const ESTRELA_PTS = [at(R0, -90), NO.n, CORREDOR, abs("mapa", MESA.A)];
const ESTRELA_L = polylineLength(ESTRELA_PTS);
function estrelaSvg(f) {
  const [a, m, z] = T.estrela;
  if (f <= a || f >= z + 6) return "";
  const L1 = R1 - R0;
  let d;
  if (f < m) d = L1 * prog(f, a, m, "mover");
  else d = L1 + (ESTRELA_L - L1) * prog(f, m, z, "mover");
  const p = pointAlong(ESTRELA_PTS, d);
  const nasce = prog(f, a, a + 4, "ponto");
  const abre = prog(f, z - 2, z + 6, "sair"); // na mesa, cresce e some: vira os colchetes
  const r = 20 * nasce * (1 + 0.5 * abre);
  if (r <= 0.3 || abre >= 0.999) return "";
  const body = estrela(p.x, p.y, r, { halo: P.papel });
  return abre > 0.001 ? `<g opacity="${n(1 - abre)}">${body}</g>` : body;
}

/* ------------------------------------------------------------------------ */
/* Os colchetes: nos cantos de fora (a marca aberta) e os da Sinapse na mesa  */
/* ------------------------------------------------------------------------ */

/** o retângulo visível de cada janela (a dobradiça) */
function rectDe(id, f) {
  const r = WIN[id];
  return growRect({ x: r.x, y: r.y, w: r.w, h: r.h }, abertura(id, f), r.dob);
}

function colcheteCanto(c, f) {
  const id = CANTOS[c];
  const p = abertura(id, f);
  // o L chega ao canto nos últimos 40 % da dobradiça (e sai nos primeiros 40 % do recolhimento)
  const vis = clamp01((p - 0.6) / 0.4);
  if (vis <= 0.001) return "";
  const r = rectDe(id, f);
  const ox = c === "tl" || c === "bl" ? r.x : r.x + r.w;
  const oy = c === "tl" || c === "tr" ? r.y : r.y + r.h;
  const B = batida(f);
  const dd = (7 * B.kL - 1.5 * B.inspira) / Math.SQRT2; // batem junto com o ponto: +7 px para fora na diagonal (11 na Sinapse)
  const sx = c === "tl" || c === "bl" ? -1 : 1;
  const sy = c === "tl" || c === "tr" ? -1 : 1;
  const d = cantoPath(c, COLCHETE.k, ox, oy, COLCHETE.s);
  const op = OPAC[c];
  const body = (op < 1 ? el("path", { d, fill: BACKGROUND }) : "") + el("path", { d, fill: P.terracota, opacity: op < 1 ? op : null });
  const alpha = vis < 0.999 ? ` opacity="${n(vis)}"` : "";
  return `<g transform="translate(${n(sx * dd)} ${n(sy * dd)})"${alpha}>${body}</g>`;
}

/** os colchetes da Sinapse em volta da mesa livre (A), recortados pela janela do mapa */
function colchetesSinapse(ctx, f) {
  const [c0, c1, c2, c3, c4, c5] = T.colchetes;
  const entra = prog(f, c0, c1, "entrar");
  if (entra <= 0 || f >= c5) return "";
  const sai = prog(f, c4, c5, "sair");
  const cor = mixColor(P.terracota, P.salvia800, prog(f, c2, c3, "mover"));
  const alvo = abs("mapa", MESA.A);
  const hx = lerp(58, 46, entra) - 8 * sai;
  const hy = lerp(46, 31, entra) - 6 * sai;
  let out = "";
  for (const c of ["tl", "tr", "br", "bl"]) {
    const sx = c === "tl" || c === "bl" ? -1 : 1;
    const sy = c === "tl" || c === "tr" ? -1 : 1;
    const d = cantoPath(c, 3, alvo.x + sx * hx, alvo.y + sy * hy, 1.4);
    out += el("path", { d, fill: cor, opacity: OPAC[c] < 1 ? OPAC[c] : null });
  }
  const alpha = entra * (1 - sai);
  const W = WIN.mapa;
  const k = ctx.clipRect({ x: W.x + 1, y: W.y + 1, w: W.w - 2, h: W.h - 2 });
  return `<g clip-path="${k}"${alpha < 0.999 ? ` opacity="${n(alpha)}"` : ""}>${out}</g>`;
}

/* ------------------------------------------------------------------------ */
/* As janelas                                                                */
/* ------------------------------------------------------------------------ */

function janela(ctx, id, f, conteudo) {
  const p = abertura(id, f);
  if (p <= 0.002) return "";
  const r = WIN[id];
  const shown = rectDe(id, f);
  if (shown.w < 0.5 || shown.h < 0.5) return "";
  const cheia = p >= 0.999;
  return windowSvg(ctx, {
    rect: shown,
    local: cheia ? null : { w: r.w, h: r.h },
    corner: r.canto || null,
    radius: Math.min(48, shown.w, shown.h),
    fill: r.fundo,
    layers: [{ name: "conteudo", svg: conteudo(ctx), kind: "propria", p: 1 }],
    frame: molduraDe(id, f),
  });
}

const CONTEUDO = {
  grafico: (ctx, f) => graficoFace(graficoEstado(f)),
  caixa: (ctx, f) => caixaCena(caixaEstado(f)),
  mapa: (ctx, f) => salaoMapa(mapaEstado(f)),
  salao: (ctx, f) => salaoCena(salaoEstado(f), ctx),
  kds: (ctx, f) => kdsTela(kdsEstado(f), ctx),
  cozinha: (ctx, f) => cozinhaCena(cozinhaEstado(f)),
  entregas: (ctx, f) => entregasMapa(entregasEstado(f)),
  moto: (ctx, f) => motoCena(motoEstado(f)),
};

/* ------------------------------------------------------------------------ */
/* Decoração e gente                                                         */
/* ------------------------------------------------------------------------ */

/** as peças da periferia chegam com a janela a que pertencem (crescem pelo eixo longo, presas à borda) e saem com ela */
const PECAS = Object.freeze([
  { id: "hachura", kind: "hatch", r: { x: 261, y: 152, w: 27, h: 84 }, de: "salao", cresce: "right" },
  { id: "carvao", kind: "sq", r: { x: 230, y: 340, w: 18, h: 18 }, fill: P.carvao, de: "caixa", cresce: "right" },
  { id: "terracota", kind: "bar", r: { x: 1152, y: 604, w: 92, h: 22 }, fill: P.terracota200, cap: P.terracota, capAt: "end", de: "moto", cresce: "left" },
  { id: "salvia", kind: "bar", r: { x: 1152, y: 330, w: 27, h: 104 }, fill: P.salvia, cap: P.salvia800, vertical: true, de: "kds", cresce: "top" },
  { id: "mostarda", kind: "sq", r: { x: 1188, y: 168, w: 32, h: 32 }, fill: P.mostarda, de: "cozinha", cresce: "left" },
  { id: "vazado", kind: "hollow", r: { x: 1218, y: 240, w: 20, h: 20 }, de: "cozinha", cresce: "left" },
]);

function pecaSvg(ctx, p, f) {
  const k = clamp01((abertura(p.de, f) - 0.5) / 0.5);
  if (k <= 0.001) return "";
  const body = pecaCorpo(p);
  if (k >= 0.999) return body;
  const g = growRect({ x: p.r.x - 3, y: p.r.y - 3, w: p.r.w + 6, h: p.r.h + 6 }, k, p.cresce);
  return `<g clip-path="${ctx.clipRect(g)}">${body}</g>`;
}

function pecaCorpo(p) {
  const r = p.r;
  const rect = (q, fill, extra = {}) => el("rect", { x: q.x, y: q.y, width: q.w, height: q.h, fill, stroke: MOLDURA, "stroke-width": STROKE.janela, ...extra });
  switch (p.kind) {
    case "sq":
      return rect(r, p.fill);
    case "hollow":
      return rect(r, P.branco, { stroke: P.carvao, "stroke-width": 1.75 });
    case "hatch": {
      let s = rect(r, P.papel);
      for (let y = r.y + 7; y < r.y + r.h - 3; y += 6.5) s += `<path d="M${n(r.x + 4)} ${n(y)}H${n(r.x + r.w - 4)}" stroke="${P.carvao}" stroke-width="${STROKE.detalhe}"/>`;
      return s;
    }
    case "bar": {
      const v = !!p.vertical;
      const capL = v ? r.w : r.h;
      const atStart = p.capAt === "start";
      const body = v ? { x: r.x, y: r.y, w: r.w, h: r.h - capL } : { x: atStart ? r.x + capL : r.x, y: r.y, w: r.w - capL, h: r.h };
      const cap = v ? { x: r.x, y: r.y + r.h - capL, w: r.w, h: capL } : { x: atStart ? r.x : r.x + r.w - capL, y: r.y, w: capL, h: r.h };
      return rect(body, p.fill) + rect(cap, p.cap);
    }
    default:
      return "";
  }
}

function genteSvg(f) {
  const [e0, e1, e2, e3] = T.ergue;
  const ergue = prog(f, e0, e1, "entrar") * (1 - prog(f, e2, e3, "mover"));
  const sinal = prog(f, e0 + 4, e1, "ponto") * (1 - prog(f, e2 - 6, e2, "sair"));
  return el("path", { d: GERENTE.chao, fill: "none", stroke: MOLDURA, "stroke-width": STROKE.janela }) + gerente(GERENTE.x, GERENTE.base, { ergue, sinal });
}

/* ------------------------------------------------------------------------ */
/* As camadas e o filme                                                      */
/* ------------------------------------------------------------------------ */

export const LAYER_KEYS = Object.freeze([
  "eco",
  "fios",
  "fio.sinapse",
  ...JANELAS.map((id) => `janela.${id}`),
  ...PECAS.map((p) => `peca.${p.id}`),
  "destaque",
  ...["tl", "tr", "br", "bl"].map((c) => `colchete.${c}`),
  ...DIRS.map((d) => `no.${d}`),
  ...DIRS.map((d) => `faisca.${d}`),
  "estrela",
  "marca.anel",
  "marca.ponto",
  "gente",
]);
const AT = new Map(LAYER_KEYS.map((k, i) => [k, i]));

/** buildFilm({ raw }) → o filme. raw desliga o atalho "fim = q 0" (a validação prova que ele chega lá). */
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
        errors.set(key, String(e?.stack || e?.message || e));
      }
    };
    put("eco", () => ecoSvg(f));
    put("fios", () => fiosSvg(f));
    put("fio.sinapse", () => fioVivoSvg(f));
    for (const id of JANELAS) put(`janela.${id}`, (ctx) => janela(ctx, id, f, (c) => CONTEUDO[id](c, f)));
    for (const p of PECAS) put(`peca.${p.id}`, (ctx) => pecaSvg(ctx, p, f));
    put("destaque", (ctx) => colchetesSinapse(ctx, f));
    for (const c of ["tl", "tr", "br", "bl"]) put(`colchete.${c}`, () => colcheteCanto(c, f));
    for (const d of DIRS) put(`no.${d}`, () => noSvg(d, f));
    for (const d of DIRS) put(`faisca.${d}`, () => faiscaSvg(d, f));
    put("estrela", () => estrelaSvg(f));
    put("marca.anel", () => anelSvg(f));
    put("marca.ponto", () => pontoSvg(f));
    put("gente", () => genteSvg(f));
    return out;
  }
  const draw = (f, ctx) => layers(f, () => ctx).join("");
  return { duration: DURATION, frames: TOTAL, draw, layers, LAYER_KEYS, errors, CUES: T, SCENES };
}

/** para medir (NOTAS.md): os quadros dos eventos e das partidas de cada batida */
export const _VIAGENS = VIAGENS;

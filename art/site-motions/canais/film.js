/**
 * TODOS OS CANAIS, UM PADRÃO — o filme da seção #canais do site (siteMaWall).
 *
 * "Cada canal entra do seu jeito. A cozinha recebe num só padrão." A marca MaWall abre o cacho:
 * pelas frestas da esquerda saem os fios e as janelas dos canais (Salão, Site próprio, Delivery,
 * Balcão), pela da direita o KDS, o passe e a chapa; as comandas caem na tela. Cada canal
 * manda o pedido numa ficha de forma e cor próprias, que acende o fio na sua cor; enquanto ela corre
 * o funil, a cozinha libera uma vaga (o "pronto": o cozinheiro bate no sino, a comanda pronta sobe);
 * na marca, os cantos viram prensa sobre um palco branco e a ficha vira o cartão-padrão; o cartão
 * corre por um fio de uma cor só (a da marca) e entra na vaga livre como comanda igual às outras.
 * Quatro pedidos que aceleram (24 / 16 / 12 / 10 q de tradução); delivery e balcão chegam
 * juntos e a marca morde duas vezes; o clímax ergue as 4 comandas iguais; tudo volta para a marca.
 * Storyboard: ./01-storyboard.md. Crítica: ./CRITICA.md. Notas e medidas: ./NOTAS.md.
 *
 * Contrato do ao vivo (o mesmo do login e de ../_modelo/film.js):
 *   - tudo é função PURA do quadro f; TOTAL = 480 (16,0 s a 30 fps); q 480 ≡ q 0;
 *   - q 468–479 e q 0–13 são o quadro de abertura parado (a marca, a constelação e as 4 fichas);
 *     buildFilm({ raw: true }) desliga o atalho para a validação provar que o filme chega lá sozinho;
 *   - POSTER (pôster vetorial e modo parado) e START_FRAME (abertura do ao vivo) = o clímax parado;
 *   - LAYER_KEYS estáveis, na ordem de desenho; layers(f, ctxFor) devolve uma string por chave;
 *     draw(f, ctx) = layers(f, () => ctx).join("");
 *   - SVG só com tags e atributos entre aspas duplas, sem texto.
 * `node validate.mjs --film canais` (em art/login-motion-flat) confere tudo.
 *
 * Imports: o motor e o kit do login pelo prefixo ../../../restaurant-os/apps/web/src/auth/brand-motion/
 * e a arte nova desta pasta (./art). Na fase 2, a cópia para o site troca o prefixo.
 */
import { PALETTE as P, STROKE, MARK } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import {
  FPS, n, el, prog, lin, pulse, wave, keys, mixColor, lerp, clamp01, inkOver, strokeReveal, windowSvg, strokeAttrs, cornerRectPath,
} from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { cantoPath, cornerOuterInMark } from "../../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs";
import { roundedPolyline, pathLength, pointAt, subD } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/kit-b.mjs";
import { pessoa, ELENCO, OBJETOS } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { fichaSvg, traducaoSvg, tokenSvg, TOKEN_NASCE } from "./art/fichas.mjs";
import { comandaSvg, H as CMD_H, CAMPOS } from "./art/comanda.mjs";
import { salao, site, delivery, balcaoCena, kds, cozinha, chapa, SALAO, SITE, DELIVERY, BALCAO, KDS, COZINHA, CHAPA } from "./art/cenas.mjs";

/* ------------------------------------------------------------------------ */
/* Quadro e seção                                                            */
/* ------------------------------------------------------------------------ */

export const TOTAL = 480;
export const DURATION = TOTAL / FPS; // 16,0 s
export const MASTER = Object.freeze({ w: 1440, h: 810 });
/** O fundo real de #canais: o body do site (00-secoes.md). Janela neutra = papel ou branco. */
export const BACKGROUND = "#f3efe7";
export const SECTION = "#canais";
/** Faixa sempre visível de #canais (00-secoes.md, pior caso da variação de altura do funil). */
export const ALWAYS_VISIBLE = Object.freeze({ x: 180, y: 77, w: 1080, h: 657 });
/**
 * Nenhum texto da seção cobre o filme (a cabeça termina 84 px acima do funil e a letra miúda fica
 * 28 px abaixo). As zonas calmas são as faixas que o desktop corta (caixa de 2,1:1 → y 62–748).
 */
export const CALM_ZONES = Object.freeze({
  "corte.topo": Object.freeze({ x: 0, y: 0, w: 1440, h: 60 }),
  "corte.base": Object.freeze({ x: 0, y: 750, w: 1440, h: 60 }),
});

const BG = BACKGROUND;
const INK = Object.freeze({ conn: inkOver(0.4, BG), node: inkOver(0.55, BG), frame: inkOver(0.55, BG), frameOn: inkOver(0.92, BG) });

/* ------------------------------------------------------------------------ */
/* Layout (px do master)                                                     */
/* ------------------------------------------------------------------------ */

const CANAIS = ["salao", "site", "delivery", "balcao"];
const JANELAS = ["salao", "site", "delivery", "balcao", "kds", "cozinha", "chapa"];
const JANELA = Object.freeze({
  salao: { x: 192, y: 96, w: SALAO.w, h: SALAO.h },
  site: { x: 254, y: 288, w: SITE.w, h: SITE.h },
  delivery: { x: 192, y: 432, w: DELIVERY.w, h: DELIVERY.h },
  balcao: { x: 254, y: 600, w: BALCAO.w, h: BALCAO.h },
  kds: { x: 790, y: 168, w: KDS.w, h: KDS.h },
  cozinha: { x: 948, y: 480, w: COZINHA.w, h: COZINHA.h },
  chapa: { x: 680, y: 540, w: CHAPA.w, h: CHAPA.h },
});
const FUNDO = Object.freeze({ salao: P.terracota100, site: P.salvia100, delivery: P.mostarda100, balcao: P.branco, kds: P.papel, cozinha: P.branco, chapa: P.mostarda100 });
/** Borda presa de cada janela na dobradiça (a do nó, ou a que divide com a vizinha). */
const DOBRA = Object.freeze({ salao: "dir", site: "dir", delivery: "dir", balcao: "dir", kds: "esq", cozinha: "topo", chapa: "dir" });
/** Canto-memória (rodada da crítica, D3): os dois cantos de fora do cacho levam o colchete da marca. */
const CANTO_MEMORIA = Object.freeze({ salao: "tl", kds: "tr" });
const CANTO_R = 36; // 6 unidades da marca a 6 px
const NO = Object.freeze({
  salao: { x: 470, y: 192 },
  site: { x: 470, y: 360 },
  delivery: { x: 446, y: 516 },
  balcao: { x: 470, y: 660 },
  kds: { x: 790, y: 405 },
});
const TRONCO_X = 512;
const CX = 650;
const CY = 405;
const JUNCAO = { x: TRONCO_X, y: CY };
const S = 6; // escala da marca: desenho de 204 px; frestas de 54 px
const ANEL_R = MARK.ring.r * S; // 69
const ANEL_W = MARK.ring.strokeWidth * S; // 9
const PONTO_R = MARK.dot.r * S; // 33
const PALCO_R = 46;
const NODE_R = 11;
const ANEL_ESQ = CX - ANEL_R - ANEL_W / 2 - 2;
const ANEL_DIR = CX + ANEL_R + ANEL_W / 2 + 2;
/** Onde as 4 fichas esperam no quadro de abertura: na linha do tronco, à esquerda da marca. */
const ESPERA = Object.freeze({ salao: { x: TRONCO_X, y: 300 }, site: { x: TRONCO_X, y: 352 }, delivery: { x: TRONCO_X, y: 458 }, balcao: { x: TRONCO_X, y: 510 } });

/** Rotas (quebras em 90°, sem raio — rodada da crítica, D2). */
const rota = (pts) => {
  const segs = roundedPolyline(pts, 0);
  return { segs, L: pathLength(segs), d: pts.map((p, i) => `${i ? "L" : "M"}${n(p[0])} ${n(p[1])}`).join("") };
};
/** A porta do palco: a rota da ficha termina na borda do palco branco, dentro da fresta; o último passo até o centro leva ENTRA_Q quadros. */
const PORTA = { x: CX - 52, y: CY };
const ENTRA_Q = 6;
const ROTA = Object.fromEntries(CANAIS.map((c) => [c, rota([[NO[c].x, NO[c].y], [TRONCO_X, NO[c].y], [TRONCO_X, CY], [PORTA.x, PORTA.y]])]));
/** Da espera ao nó (montagem) e de volta (desmontagem). */
const IDA = Object.fromEntries(CANAIS.map((c) => [c, rota([[ESPERA[c].x, ESPERA[c].y], [TRONCO_X, NO[c].y], [NO[c].x, NO[c].y]])]));
/** Os pedaços de fio, cada um desenhado a partir da marca para fora (e recolhido de volta). */
const FIO = Object.freeze({
  meio: `M${n(ANEL_ESQ)} ${CY}H${TRONCO_X}`,
  cima: `M${TRONCO_X} ${CY}V${NO.salao.y}`,
  baixo: `M${TRONCO_X} ${CY}V${NO.balcao.y}`,
  kds: `M${n(ANEL_DIR)} ${CY}H${NO.kds.x}`,
  ...Object.fromEntries(CANAIS.map((c) => [`ramo.${c}`, `M${TRONCO_X} ${NO[c].y}H${NO[c].x}`])),
});

/** As 4 vagas do KDS. */
const TELA = { x: JANELA.kds.x + KDS.tela.x, y: JANELA.kds.y + KDS.tela.y, w: KDS.tela.w, h: KDS.tela.h };
const VAGA_X = (v) => TELA.x + KDS.vaga0 + (v - 1) * KDS.passo; // v = 1..4 (float)
const VAGA_Y = TELA.y + 28;
const QUEDA = CMD_H + 40;

/* ------------------------------------------------------------------------ */
/* T — a folha de tempo                                                      */
/* ------------------------------------------------------------------------ */

/**
 * Os pedidos. parte = a ficha sai do nó (e a cozinha libera a vaga: o "pronto" sai DURANTE a corrida
 * no funil — rodada da crítica, E1); chega = começo da tradução; M = quadros da tradução (acelera:
 * a primeira se aprende, as outras se reconhecem — E2). Delivery e balcão chegam com 22 q de
 * diferença e a marca morde duas vezes seguidas, sem fila na junção (E4).
 */
const PEDIDOS = Object.freeze([
  { canal: "salao", acao: 76, parte: 92, chega: 128, M: 24 },
  { canal: "site", acao: 166, parte: 182, chega: 218, M: 16 },
  { canal: "delivery", acao: 250, parte: 266, chega: 304, M: 12 },
  // a 2ª da prensa dupla ACELERA no funil (curva "sair") e só desacelera no passo para dentro do palco:
  // chega à porta com o palco já livre e entra sem parar (2ª crítica, D7: sem a micro-espera)
  { canal: "balcao", acao: 242, parte: 290, chega: 326, M: 10, curva: "sair" },
]);
const pedidoDe = (c) => PEDIDOS.find((p) => p.canal === c);
const TOKEN_VIAGEM = 18;
const encaixeDe = (p) => p.chega + p.M + TOKEN_VIAGEM;

/**
 * As liberações de vaga na cozinha: L = quadro do selo "pronto"; saem = canais das comandas que saem.
 * Rodada da crítica (E1): o "pronto" sai DURANTE a corrida da ficha no funil, a vaga fica vazia e
 * tracejada esperando, e o KDS fica parado durante a tradução. Sem esteira: cada comanda mora na sua
 * vaga (a mais antiga à esquerda, como nos KDS do mercado) e a nova cai na vaga que ficou livre.
 */
const LIBERA = Object.freeze([
  { t: 92, saem: ["salao"] },
  { t: 182, saem: ["site"] },
  { t: 266, saem: ["delivery", "balcao"] }, // a prensa dupla pede duas vagas: um "pronto" duplo
]);
const SAI_Q = 10; // a comanda pronta enrola para cima, para dentro do cabeçalho da tela (persiana)
const IMPRIME_Q = 14; // a comanda nova desce do cabeçalho como um tíquete sendo impresso
const ESFRIA_Q = 42; // a comanda nova esfria devagar (o vivo dura mais e não pisca)
const PRONTO_DEFASAGEM = 6; // no "pronto" duplo, as duas saem com 6 q de diferença

export const T = Object.freeze({
  poster: [0, 13],
  // montagem
  inspira: [14, 24],
  // rodada da 2ª crítica: a montagem concentrada num gesto só, curto e forte. A marca respira
  // sozinha (q 14–24) e depois TUDO desdobra em q 28–59: fios, fichas, janelas, conteúdo, monitor,
  // comandas, colchetes e gente (era q 16–79)
  fio: { meio: [28, 31], cima: [29, 35], baixo: [29, 35], kds: [29, 35], ramo: { salao: [33, 36], site: [31, 34], delivery: [32, 35], balcao: [33, 36] } },
  vai: { salao: [28, 37], site: [28, 35], delivery: [28, 36], balcao: [28, 37] }, // a ficha vai da espera ao nó
  abre: { kds: [33, 41], salao: [34, 42], site: [35, 43], delivery: [36, 44], balcao: [37, 45], cozinha: [38, 46], chapa: [40, 48] },
  cai: { salao: [46, 56], site: [47, 57], delivery: [48, 58], balcao: [49, 59] }, // as comandas caem na tela, da esquerda para a direita
  colchete: { salao: [48, 58], kds: [49, 59] },
  pontas: [40, 50],
  gente: [48, 59],
  // pedidos
  pedidos: PEDIDOS,
  libera: LIBERA,
  renasce: { salao: 360, site: 366, delivery: 372, balcao: 378 },
  // clímax "um só padrão"
  clima: [388, 412],
  // desmontagem (o inverso, um empurrão por vez)
  genteSai: [414, 422],
  colcheteSai: [414, 422],
  sobe: { balcao: [416, 428], delivery: [419, 431], site: [422, 434], salao: [425, 437] }, // as comandas saem
  sai: { chapa: 418, cozinha: 420, balcao: 420, delivery: 424, site: 428, salao: 432, kds: 434 }, // o conteúdo afunda
  fecha: { chapa: [430, 440], cozinha: [432, 442], balcao: [432, 442], delivery: [436, 446], site: [440, 450], salao: [444, 454], kds: [446, 456] },
  volta: { balcao: [442, 454], delivery: [446, 456], site: [450, 458], salao: [454, 462] }, // a ficha volta à espera
  fioSai: { kds: [450, 458], ramo: { balcao: [444, 452], delivery: [448, 454], site: [452, 458], salao: [456, 462] }, baixo: [452, 460], cima: [456, 463], meio: [460, 466] },
  pontasSai: [440, 448],
  // micro-laços
  luz: [120, 400],
  aoVivo: [62, 422],
  deriva: [110, 410],
  still: 468,
});
export const CUES = T;
/** O clímax parado: pôster vetorial e modo parado (movimento reduzido, Save-Data). */
export const POSTER = 402;
/**
 * O ao vivo começa na ABERTURA (rodada da 2ª crítica, política da página inteira): a seção recebe o
 * visitante com a marca e as fichas, a rede brotando e a primeira ficha correndo em ~3 s. Começar no
 * clímax fazia o filme desmontar 0,4 s depois de entrar na tela.
 */
export const START_FRAME = 0;

export const SCENES = Object.freeze([
  [0, "abertura: a marca e as 4 fichas"], [16, "a marca abre os fios"], [34, "as janelas abrem das frestas"], [58, "as comandas caem"],
  [76, "Salão: o garçom anota"], [92, "a ficha corre; a cozinha libera a vaga"], [128, "a prensa: tradução (24 q)"], [152, "o cartão vai à cozinha"],
  [166, "Site próprio (16 q)"], [242, "balcão e delivery juntos"], [304, "duas mordidas (12 + 10 q)"], [360, "as fichas renascem"],
  [388, "um só padrão"], [414, "desmontagem"], [468, "abertura ≡ q 0"],
]);
export const KEYFRAMES = Object.freeze([
  [0, "abertura"], [40, "as janelas abrem"], [72, "cacho montado"], [104, "a ficha corre, a vaga se abre"], [136, "a prensa (palco branco)"],
  [146, "o cartão abre"], [164, "o cartão vai à cozinha"], [180, "comanda nova"], [270, "balcão: registra, o tíquete sai"], [310, "primeira mordida"],
  [402, "um só padrão (pôster)"], [440, "desmontagem"],
]);

/* ------------------------------------------------------------------------ */
/* Curvas auxiliares                                                         */
/* ------------------------------------------------------------------------ */

/** 0 → 1 → 0 entre [a, b, c, d]. */
const sobeDesce = (f, [a, b, c, d], e = "entrar", e2 = "mover") => prog(f, a, b, e) * (1 - prog(f, c, d, e2));
/** Progresso linear que só existe DENTRO do trecho (0 antes e depois). */
const janelaLin = (f, a, b) => (f > a && f < b ? (f - a) / (b - a) : 0);
/** Revela na montagem e recolhe na desmontagem. */
const revela = (f, [a, b], [c, d], e = "desenhar") => (f < c ? prog(f, a, b, e) : 1 - prog(f, c, d, "sair"));

/* ------------------------------------------------------------------------ */
/* Janelas: dobradiça, camadas que entram e saem, cenas                      */
/* ------------------------------------------------------------------------ */

function abertura(id, f) {
  const [a, b] = T.abre[id];
  const [c, d] = T.fecha[id];
  return f < c ? prog(f, a, b, "entrar") : 1 - prog(f, c, d, "sair");
}

function moldura(ativa) {
  return { color: mixColor(INK.frame, INK.frameOn, ativa), width: lerp(STROKE.janela, 2.6, ativa) };
}

function ativaCanal(c, f) {
  const p = pedidoDe(c);
  return prog(f, p.acao, p.acao + 4, "entrar") * (1 - prog(f, p.parte + 4, p.parte + 12, "mover"));
}

/** Entrada (relativa ao fim da abertura) e saída (relativa a T.sai) de cada camada. */
const ENTRA = { chao: [0, 6, "subir"], objetos: [1, 8, "subirChao"], suspensos: [2, 8, "descer"], pessoas: [3, 9, "deslizar"] };
const SAI = { pessoas: [0, 8, "afundar"], suspensos: [1, 8, "recolher"], objetos: [2, 8, "afundar"], chao: [6, 6, "descerChao"] };
const ESPECIAL = { kds: { objetos: { entra: [0, 10, "descer", { dist: 270 }], sai: [0, 10, "recolher", { dist: 270 }] } } };

function presenca(id, nome, f) {
  const esp = ESPECIAL[id]?.[nome];
  const [ia, idur, ikind, iopts] = esp?.entra || ENTRA[nome];
  const [oa, odur, okind, oopts] = esp?.sai || SAI[nome];
  const a = T.abre[id][1] + ia;
  const o = T.sai[id] + oa;
  if (f < o) return { p: prog(f, a, a + idur, "entrar"), kind: ikind, opts: iopts || {} };
  return { p: 1 - prog(f, o, o + odur, "sair"), kind: okind, opts: oopts || {} };
}

function janela(ctx, id, f, cenaDe, ativa = 0) {
  const u = abertura(id, f);
  if (u <= 0.001) return "";
  const r = JANELA[id];
  const corner = CANTO_MEMORIA[id] || null;
  const fr = moldura(ativa);
  if (u < 1) {
    const w = r.w * (DOBRA[id] === "dir" || DOBRA[id] === "esq" ? u : 1);
    const h = r.h * (DOBRA[id] === "topo" ? u : 1);
    const x = DOBRA[id] === "dir" ? r.x + r.w - w : r.x;
    const d = cornerRectPath(x, r.y, w, h, corner, Math.min(CANTO_R, w, h));
    return el("path", { d, fill: FUNDO[id] }) + el("path", { d, fill: "none", stroke: fr.color, "stroke-width": n(fr.width) });
  }
  const cena = cenaDe();
  const layers = [];
  for (const nome of ["chao", "objetos", "suspensos", "pessoas"]) {
    if (!cena[nome]) continue;
    const pr = presenca(id, nome, f);
    if (pr.p <= 0) continue;
    layers.push({ name: nome, svg: cena[nome], kind: pr.kind, p: pr.p, opts: pr.opts });
  }
  return windowSvg(ctx, { rect: r, corner, radius: CANTO_R, fill: FUNDO[id], piso: cena.piso, layers, frame: fr });
}

/* estados das cenas */

function estadoSalao(f) {
  const a = pedidoDe("salao").acao;
  return { pede: sobeDesce(f, [a, a + 8, a + 26, a + 36]), ergue: sobeDesce(f, [a + 4, a + 12, a + 30, a + 42]), tela: prog(f, a + 8, a + 14, "entrar"), ok: prog(f, a + 15, a + 19, "ponto"), luz: wave(f, T.luz[0], T.luz[1], 2, 2) };
}
function estadoSite(f) {
  const a = pedidoDe("site").acao;
  return { toque: janelaLin(f, a + 6, a + 18), ok: prog(f, a + 14, a + 18, "ponto") };
}
function estadoDelivery(f) {
  const a = pedidoDe("delivery").acao;
  return { toque: janelaLin(f, a + 4, a + 16), ok: prog(f, a + 12, a + 16, "ponto"), enviado: janelaLin(f, a + 12, a + 30), moto: prog(f, a + 16, a + 44, "mover") };
}
function estadoBalcao(f) {
  const a = pedidoDe("balcao").acao; // 242: no balcão a cliente pede, a operadora registra no terminal, o tíquete sai, ela pega
  return {
    pede: sobeDesce(f, [a, a + 8, a + 22, a + 30]),
    olha: sobeDesce(f, [a + 2, a + 8, a + 34, a + 42]),
    toca: sobeDesce(f, [a + 12, a + 20, a + 24, a + 32], "mover", "mover"),
    toque: janelaLin(f, a + 19, a + 31),
    tela: prog(f, a + 20, a + 24, "entrar"),
    ok: prog(f, a + 28, a + 32, "ponto"),
    imprime: prog(f, a + 30, a + 42, "linear"),
    pega: prog(f, a + 40, a + 48, "mover"),
  };
}
/** O cozinheiro bate no sino a cada liberação de vaga. */
function estadoCozinha(f) {
  let bate = 0;
  let toca = 0;
  for (const L of LIBERA) {
    if (f > L.t - 2 && f < L.t + 14) bate = lin(f, L.t - 2, L.t + 14);
    if (f > L.t + 5 && f < L.t + 20) toca = lin(f, L.t + 5, L.t + 20);
  }
  return { bate, toca };
}
/** A chapa: chama e vapor em laço; um lance da frigideira a cada comanda nova que chega. */
function estadoChapa(f) {
  let lance = 0;
  for (const p of PEDIDOS) {
    const e = encaixeDe(p) + 4;
    if (f > e && f < e + 12) lance = lin(f, e, e + 12);
  }
  return { chama: Math.floor(f / 4) % 2, vapor: ((f / 18) % 1 + 1) % 1, lance };
}

/* ------------------------------------------------------------------------ */
/* KDS: as comandas                                                          */
/* ------------------------------------------------------------------------ */

const ITENS = Object.freeze({ salao: [44, 30, 38], site: [36, 46, 26], delivery: [40, 26, 34], balcao: [30, 42, 24] });
/** Cada canal tem a sua vaga; as comandas antigas do começo têm o prazo pela idade (a mais velha à esquerda). */
const VAGA = Object.freeze({ salao: 1, site: 2, delivery: 3, balcao: 4 });
const PRAZO_VELHA = Object.freeze({ salao: 0.94, site: 0.66, delivery: 0.42, balcao: 0.2 });
const ESTADO_VELHA = Object.freeze({ salao: P.salvia, site: P.mostarda, delivery: P.mostarda, balcao: P.mostarda });

/** Estado da comanda do canal c: dy (px; negativo = para cima), nova?, novo (vivo), pronto, prazo, estado. */
function comandaEstado(c, f) {
  const [c0, c1] = T.cai[c];
  if (f < c0) return null;
  const st = { dy: -(1 - prog(f, c0, c1, "entrar")) * QUEDA, vis: 1, novo: 0, pronto: 0, prazo: PRAZO_VELHA[c], estado: ESTADO_VELHA[c] };
  const L = LIBERA.find((l) => l.saem.includes(c));
  const enc = encaixeDe(pedidoDe(c));
  if (f >= L.t && f < enc) {
    const a = L.t + PRONTO_DEFASAGEM * L.saem.indexOf(c);
    st.pronto = prog(f, a, a + 6, "ponto");
    st.vis = 1 - prog(f, a + 8, a + 8 + SAI_Q, "mover");
    if (st.vis <= 0) return null;
  } else if (f >= enc) {
    // a comanda nova é impressa na vaga livre, viva, e esfria; o prazo começa a correr
    st.vis = prog(f, enc, enc + IMPRIME_Q, "mover");
    if (st.vis <= 0) return null;
    st.novo = 1 - prog(f, enc + IMPRIME_Q, enc + IMPRIME_Q + ESFRIA_Q, "mover");
    st.prazo = Math.min(0.5, 0.05 + (f - enc) / 560);
    st.estado = mixColor(P.terracota500, P.mostarda, prog(f, enc + 40, enc + 52, "mover"));
  }
  const [s0, s1] = T.sobe[c];
  if (f >= s0) {
    const r = prog(f, s0, s1, "sair");
    if (r >= 1) return null;
    st.dy = -r * QUEDA;
  }
  st.dy -= 6 * sobeDesce(f, [T.clima[0], T.clima[0] + 6, T.clima[1] - 8, T.clima[1]], "entrar", "mover");
  return st;
}

/** O clímax: um destaque forte e único em todas as comandas, o trilho e os chips pulsando. */
const climaK = (f) => sobeDesce(f, [T.clima[0], T.clima[0] + 4, T.clima[1] - 8, T.clima[1]], "entrar", "mover");
const chipPulso = (f) => pulse(f, T.clima[0] + 1, T.clima[0] + 13, 1.45, "mover", T.clima[0] + 6);

function comandaLayer(ctx, c, f) {
  const st = comandaEstado(c, f);
  if (!st) return "";
  const k = climaK(f);
  const svg = comandaSvg({ canal: c, novo: st.novo, prazo: st.prazo, estado: st.estado, pronto: st.pronto, itens: ITENS[c], linha: [k, k, k, k, k], chip: chipPulso(f) });
  const x = VAGA_X(VAGA[c]);
  const y = VAGA_Y + st.dy;
  // persiana / impressão: a borda de baixo do papel anda e o conteúdo fica parado
  const hv = (CMD_H + 3) * st.vis;
  const clip = st.vis < 1 ? ctx.clipRect({ x: x - 3, y: Math.max(TELA.y + 22, y - 2), w: 90, h: Math.max(0, y - 2 + hv + 1 - Math.max(TELA.y + 22, y - 2)) }) : ctx.clipRect({ x: TELA.x, y: TELA.y + 22, w: TELA.w, h: TELA.h - 22 });
  const borda = st.vis < 1 && st.vis > 0 ? el("path", { d: `M${n(x)} ${n(y + hv - 1)}H${n(x + 84)}`, stroke: P.carvao, "stroke-width": STROKE.contorno, "stroke-linecap": "round" }) : "";
  return `<g clip-path="${clip}"><g transform="translate(${n(x)} ${n(y)})">${svg}</g></g>${borda}`;
}

/* ------------------------------------------------------------------------ */
/* As fichas, a tradução e o cartão                                          */
/* ------------------------------------------------------------------------ */

function distancia(c, f) {
  const p = pedidoDe(c);
  const L = ROTA[c].L;
  if (f <= p.parte) return 0;
  if (f >= p.chega - ENTRA_Q) return L;
  return L * prog(f, p.parte, p.chega - ENTRA_Q, p.curva || "mover");
}

/** Onde está o pedido do canal c (ou nada). */
function fichaEstado(c, f) {
  const p = pedidoDe(c);
  const K = encaixeDe(p);
  const R = T.renasce[c];
  const [v0, v1] = T.vai[c];
  const [w0, w1] = T.volta[c];
  const pulsoClima = 1 + 0.25 * (chipPulso(f) - 1) / 0.45;
  if (f < v0) return { fase: "ficha", ...ESPERA[c], s: 1 };
  if (f < v1) {
    const q = pointAt(IDA[c].segs, IDA[c].L * prog(f, v0, v1, "mover"));
    return { fase: "ficha", x: q.x, y: q.y, s: 1 };
  }
  if (f < p.parte) return { fase: "ficha", ...NO[c], s: 1 + 0.12 * (pulse(f, p.parte - 8, p.parte, 2, "mover", p.parte - 4) - 1) };
  if (f < p.chega - ENTRA_Q) {
    const q = pointAt(ROTA[c].segs, distancia(c, f));
    return { fase: "ficha", x: q.x, y: q.y, s: 1 };
  }
  if (f < p.chega) return { fase: "ficha", x: lerp(PORTA.x, CX, prog(f, p.chega - ENTRA_Q, p.chega, "mover")), y: CY, s: 1 };
  if (f < p.chega + p.M) return { fase: "traduz", x: CX, y: CY, u: lin(f, p.chega, p.chega + p.M) };
  if (f < K + 6) {
    const u = prog(f, p.chega + p.M, K, "mover");
    const s = lerp(TOKEN_NASCE, 1, prog(u, 0, 0.35, "entrar")) * (1 - prog(f, K, K + 6, "sair"));
    return { fase: "cartao", x: lerp(CX, NO.kds.x, u), y: CY, s, halo: 4 * prog(u, 0.22, 0.42, "mover") };
  }
  if (f < R) return null;
  if (f < w0) return { fase: "ficha", ...NO[c], s: prog(f, R, R + 7, "ponto") * pulsoClima };
  if (f < w1) {
    const q = pointAt(IDA[c].segs, IDA[c].L * (1 - prog(f, w0, w1, "mover")));
    return { fase: "ficha", x: q.x, y: q.y, s: 1 };
  }
  return { fase: "ficha", ...ESPERA[c], s: 1 };
}

function fichaLayer(c, f) {
  const e = fichaEstado(c, f);
  if (!e) return "";
  if (e.fase === "traduz") return traducaoSvg(c, e.x, e.y, e.u, { bg: P.branco });
  if (e.fase === "cartao") return tokenSvg(c, e.x, e.y, { s: e.s, bg: BG, halo: e.halo });
  return fichaSvg(c, e.x, e.y, { s: e.s, bg: BG });
}

/* ------------------------------------------------------------------------ */
/* Rastros: cada ficha acende o fio na sua cor; da marca sai uma cor só      */
/* ------------------------------------------------------------------------ */

const RASTRO_W = 3.5;
const COR_CANAL = Object.freeze({ salao: P.terracota500, site: P.salvia, delivery: P.mostarda, balcao: P.salvia800 });
const RASTRO_FIM = (c) => ROTA[c].L - (PORTA.x - ANEL_ESQ) + 2;

function rastroCanal(c, f) {
  const p = pedidoDe(c);
  if (f <= p.parte + 1 || f >= p.chega + 14) return "";
  const fim = RASTRO_FIM(c);
  const head = Math.min(distancia(c, f) - 8, fim);
  const tail = fim * prog(f, p.chega - 2, p.chega + 14, "desenhar");
  if (head - tail < 1) return "";
  return el("path", { d: subD(ROTA[c].segs, tail, head), fill: "none", stroke: COR_CANAL[c], "stroke-width": RASTRO_W, "stroke-linecap": "round", "stroke-linejoin": "round" });
}

function rastroKds(f) {
  let out = "";
  for (const p of PEDIDOS) {
    const t0 = p.chega + p.M;
    const K = encaixeDe(p);
    if (f <= t0 || f >= K + 12) continue;
    const u = prog(f, t0, K, "mover");
    const head = Math.min(lerp(CX, NO.kds.x, u) - 20, NO.kds.x);
    const tail = lerp(ANEL_DIR - 1, NO.kds.x, prog(f, K - 4, K + 12, "desenhar"));
    if (head - tail < 1) continue;
    out += el("path", { d: `M${n(tail)} ${CY}H${n(head)}`, stroke: P.terracota, "stroke-width": RASTRO_W, "stroke-linecap": "round" });
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* Fios e nós                                                                */
/* ------------------------------------------------------------------------ */

const FIO_ATTR = { stroke: INK.conn, "stroke-width": STROKE.conector };
function fiosLayer(f) {
  let s = strokeReveal(FIO.meio, revela(f, T.fio.meio, T.fioSai.meio), "start", FIO_ATTR);
  s += strokeReveal(FIO.cima, revela(f, T.fio.cima, T.fioSai.cima), "start", FIO_ATTR);
  s += strokeReveal(FIO.baixo, revela(f, T.fio.baixo, T.fioSai.baixo), "start", FIO_ATTR);
  for (const c of CANAIS) s += strokeReveal(FIO[`ramo.${c}`], revela(f, T.fio.ramo[c], T.fioSai.ramo[c]), "start", FIO_ATTR);
  return s;
}
const fioKdsLayer = (f) => strokeReveal(FIO.kds, revela(f, T.fio.kds, T.fioSai.kds), "start", FIO_ATTR);

/** Presença de um nó que nasce quando o fio chega e some quando ele recolhe. */
const noPresenca = (f, nasce, morre) => prog(f, nasce, nasce + 6, "ponto") * (1 - prog(f, morre, morre + 5, "sair"));

function noCanal(c, f) {
  const k = noPresenca(f, T.fio.ramo[c][1] - 2, T.fioSai.ramo[c][0] - 4);
  if (k <= 0.001) return "";
  const p = NO[c];
  const ped = pedidoDe(c);
  let out = el("circle", { cx: p.x, cy: p.y, r: NODE_R * k, fill: P.branco, ...strokeAttrs() });
  const e = prog(f, ped.parte + 4, ped.parte + 10, "ponto") * (1 - prog(f, T.renasce[c] + 2, T.renasce[c] + 6, "sair"));
  if (e > 0.001) out += el("circle", { cx: p.x, cy: p.y, r: 5 * e * k, fill: P.salvia, stroke: P.carvao, "stroke-width": STROKE.detalhe });
  return out;
}

/** Quadro em que cada ficha passa pela junção (o nó clica). */
const PASSA_JUNCAO = Object.fromEntries(
  CANAIS.map((c) => {
    const p = pedidoDe(c);
    const dj = ROTA[c].L - (PORTA.x - TRONCO_X);
    let q = p.chega;
    for (let f = p.parte; f <= p.chega; f += 0.25) {
      if (distancia(c, f) >= dj - 1) {
        q = f;
        break;
      }
    }
    return [c, Math.round(q * 4) / 4];
  }),
);

/** Os nós creme nas quebras do funil (90°) e na junção (que clica quando uma ficha passa). */
function nosQuebraLayer(f) {
  let out = "";
  for (const c of CANAIS) {
    const k = noPresenca(f, T.fio.ramo[c][0], T.fioSai.ramo[c][1] - 2);
    if (k > 0.001) out += el("circle", { cx: TRONCO_X, cy: NO[c].y, r: 5 * k, fill: P.papel, stroke: INK.node, "stroke-width": STROKE.conector });
  }
  let s = noPresenca(f, T.fio.meio[1] - 1, T.fioSai.meio[0] - 2);
  for (const c of CANAIS) s *= pulse(f, PASSA_JUNCAO[c] - 2, PASSA_JUNCAO[c] + 6, 1.6, "mover", PASSA_JUNCAO[c] + 1);
  if (s > 0.001) out += el("circle", { cx: JUNCAO.x, cy: JUNCAO.y, r: 6 * s, fill: P.papel, stroke: INK.node, "stroke-width": STROKE.conector });
  return out;
}

function noKds(f) {
  let s = noPresenca(f, T.fio.kds[1] - 2, T.fioSai.kds[0] - 3);
  if (s <= 0.001) return "";
  for (const p of PEDIDOS) {
    const a = encaixeDe(p);
    s *= pulse(f, a, a + 5, 1.14, "mover", a + 1.5);
  }
  return el("circle", { cx: NO.kds.x, cy: NO.kds.y, r: NODE_R * s, fill: P.branco, ...strokeAttrs() });
}

function cliqueKds(f) {
  let out = "";
  for (const p of PEDIDOS) {
    const a = encaixeDe(p);
    const u = lin(f, a + 1, a + 14);
    if (u <= 0 || u >= 1) continue;
    const r = NODE_R + 20 * prog(u, 0, 1, "entrar");
    out += el("circle", { cx: NO.kds.x, cy: NO.kds.y, r, fill: "none", stroke: P.carvao, "stroke-width": 1.75, "stroke-opacity": +(0.55 * (1 - prog(u, 0, 1, "desenhar"))).toFixed(3) });
  }
  return out;
}

/** Pontas livres com o ponto mostarda (a da marca sobe, a do KDS também). */
function pontasLayer(f) {
  const p = revela(f, T.pontas, T.pontasSai);
  if (p <= 0.001) return "";
  let s = "";
  for (const [a, b] of [[{ x: CX, y: CY - 80 }, { x: CX, y: CY - 132 }], [{ x: 1080, y: JANELA.kds.y }, { x: 1080, y: JANELA.kds.y - 40 }]]) {
    s += strokeReveal(`M${n(a.x)} ${n(a.y)}L${n(b.x)} ${n(b.y)}`, p, "start", FIO_ATTR);
    const k = prog(p, 0.7, 1, "ponto");
    if (k > 0.001) s += el("circle", { cx: b.x, cy: b.y, r: 6.5 * k, fill: P.mostarda, stroke: INK.node, "stroke-width": STROKE.conector });
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* A marca: prensa, palco, anel na cor do canal e depois na da marca         */
/* ------------------------------------------------------------------------ */

const OPAC = { tl: 1, tr: 0.72, br: 1, bl: 0.72 };
const DIAG = { tl: [-1, -1], tr: [1, -1], br: [1, 1], bl: [-1, 1] };
const PRENSA = 19; // px de fechamento dos cantos na tradução (rodada da crítica: era 7)

/** A prensa (0 → 1 → 0) de cada tradução: fecha com "sair" nos primeiros 30 %, solta com "entrar". */
function prensa(f) {
  let m = 0;
  for (const p of PEDIDOS) {
    if (f <= p.chega || f >= p.chega + p.M) continue;
    const u = lin(f, p.chega, p.chega + p.M);
    m = Math.max(m, prog(u, 0, 0.3, "sair") * (1 - prog(u, 0.72, 1, "entrar")));
  }
  return m;
}
const respiraClima = (f) => sobeDesce(f, [T.clima[0], T.clima[0] + 8, T.clima[1] - 10, T.clima[1]], "entrar", "mover");
/** A marca respira (q 14–24) e LANÇA a rede: os cantos mordem e soltam quando os fios saem (q 24–36). */
const acorda = (f) => 0.4 * sobeDesce(f, [T.inspira[0], T.inspira[0] + 5, T.inspira[0] + 5, T.inspira[1]], "mover", "entrar") + sobeDesce(f, [24, 29, 29, 36], "sair", "entrar");

function cantoLayer(c, f) {
  const d = PRENSA * prensa(f) - 10 * respiraClima(f) + 9 * acorda(f);
  const o = cornerOuterInMark(c, CX, CY, S);
  const [sx, sy] = DIAG[c];
  const dd = cantoPath(c, 8, o.x - sx * d * 0.7071, o.y - sy * d * 0.7071, S);
  const under = OPAC[c] < 1 ? el("path", { d: dd, fill: BG }) : "";
  return under + el("path", { d: dd, fill: P.terracota, opacity: OPAC[c] === 1 ? null : OPAC[c] });
}

const ANEL_COR = mixColor(BG, P.terracota, MARK.ring.opacity);
function anelLayer(f) {
  const s = 1 + 0.08 * respiraClima(f);
  return el("circle", { cx: CX, cy: CY, r: ANEL_R * s, fill: "none", stroke: ANEL_COR, "stroke-width": ANEL_W });
}

/** A varredura do anel na tradução: primeiro na cor do canal (lendo), depois em terracota (escrevendo). */
function varreduraLayer(f) {
  const d = `M${n(CX - ANEL_R)} ${CY}A${ANEL_R} ${ANEL_R} 0 1 1 ${n(CX + ANEL_R)} ${CY}A${ANEL_R} ${ANEL_R} 0 1 1 ${n(CX - ANEL_R)} ${CY}`;
  let out = "";
  for (const p of PEDIDOS) {
    if (f <= p.chega || f >= p.chega + p.M + 10) continue;
    const u = lin(f, p.chega, p.chega + p.M);
    const fade = 1 - prog(f, p.chega + p.M, p.chega + p.M + 10, "sair");
    const op = fade < 1 ? n(fade) : null;
    out += strokeReveal(d, prog(u, 0, 0.5, "desenhar"), "start", { stroke: COR_CANAL[p.canal], "stroke-width": ANEL_W, "stroke-linecap": "round", "stroke-opacity": op });
    out += strokeReveal(d, prog(u, 0.45, 0.95, "desenhar"), "start", { stroke: P.terracota, "stroke-width": ANEL_W, "stroke-linecap": "round", "stroke-opacity": op });
  }
  return out;
}

/** O ponto; na tradução ele abre num palco branco (r 46) com contorno, e fecha de volta no ponto. */
function pontoLayer(f) {
  let palco = 0;
  for (const p of PEDIDOS) {
    const t0 = p.chega - 4;
    const t1 = p.chega + p.M;
    // se outra prensa começa logo depois (≤ 14 q), o palco fica aberto até ela (não pisca entre as duas)
    const seguinte = PEDIDOS.find((q) => q.chega > p.chega && q.chega - t1 <= 14);
    const fecha = seguinte ? seguinte.chega : t1 + 1;
    if (f > t0 && f < fecha + 10) palco = Math.max(palco, prog(f, t0, t0 + Math.max(6, 0.3 * p.M + 4), "entrar") * (1 - prog(f, fecha, fecha + 9, "mover")));
  }
  const s = (1 - 0.04 * acorda(f)) * (1 + 0.08 * respiraClima(f));
  if (palco <= 0.001) return el("circle", { cx: CX, cy: CY, r: PONTO_R * s, fill: P.terracota });
  const r = lerp(PONTO_R, PALCO_R, palco) * s;
  return el("circle", { cx: CX, cy: CY, r, fill: mixColor(P.terracota, P.branco, prog(palco, 0, 0.6, "mover")), stroke: P.carvao, "stroke-width": n(STROKE.contorno * prog(palco, 0.3, 1, "mover")), "stroke-opacity": palco < 0.31 ? 0 : null });
}

/* ------------------------------------------------------------------------ */
/* Colchetes (canto-memória) nos dois cantos de fora do cacho                */
/* ------------------------------------------------------------------------ */

function colcheteLayer(ctx, id, f) {
  const p = f < T.colcheteSai[0] ? prog(f, T.colchete[id][0], T.colchete[id][1], "entrar") : 1 - prog(f, T.colcheteSai[0], T.colcheteSai[1], "sair");
  if (p <= 0.001) return "";
  const r = JANELA[id];
  const c = CANTO_MEMORIA[id];
  const ox = c === "tl" ? r.x : r.x + r.w;
  const oy = r.y;
  const d = cantoPath(c, 2, ox, oy, S);
  const L = 80 * p;
  const clip = ctx.clipRect(c === "tl" ? { x: ox - 1, y: oy - 1, w: L + 1, h: L + 1 } : { x: ox - L, y: oy - 1, w: L + 1, h: L + 1 });
  const op = c === "tl" ? null : OPAC.tr;
  const under = op ? el("path", { d, fill: FUNDO[id] }) : "";
  return `<g clip-path="${clip}">${under}${el("path", { d, fill: P.terracota, opacity: op })}</g>`;
}

/* ------------------------------------------------------------------------ */
/* Decoração: a constelação (abertura ↔ periferia do cacho)                  */
/* ------------------------------------------------------------------------ */

const PECAS = [
  { id: "hachura", kind: "hatch", com: "salao", p0: { x: 766, y: 214, w: 27, h: 90 }, p1: { x: 150, y: 132, w: 27, h: 90 } },
  { id: "carvao", kind: "sq", com: "salao", p0: { x: 566, y: 566, w: 18, h: 18 }, p1: { x: 156, y: 252, w: 18, h: 18 }, fill: P.carvao, drift: [-3, 4, 2] },
  { id: "barra", kind: "bar", com: "balcao", p0: { x: 606, y: 556, w: 96, h: 22 }, p1: { x: 52, y: 552, w: 96, h: 22 }, fill: P.terracota200, cap: P.terracota },
  { id: "salvia", kind: "bar", com: "kds", p0: { x: 792, y: 300, w: 27, h: 104 }, p1: { x: 1272, y: 192, w: 27, h: 104 }, fill: P.salvia, cap: P.salvia800, vertical: true },
  { id: "mostarda", kind: "sq", com: "kds", p0: { x: 770, y: 468, w: 34, h: 34 }, p1: { x: 1294, y: 330, w: 34, h: 34 }, fill: P.mostarda, drift: [0, -5, 1] },
  { id: "vazado", kind: "hollow", com: "kds", p0: { x: 822, y: 520, w: 20, h: 20 }, p1: { x: 1344, y: 386, w: 20, h: 20 }, drift: [4, 3, 3] },
];
const mixRect = (a, b, t) => (t <= 0 ? a : t >= 1 ? b : { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });
const rectEl = (r, fill, extra = {}) => el("rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill, stroke: INK.node, "stroke-width": STROKE.janela, ...extra });

function pecaLayer(pc, f) {
  const t = prog(abertura(pc.com, f), 0, 1, "mover");
  let r = mixRect(pc.p0, pc.p1, t);
  if (pc.drift) {
    const [dx, dy, k] = pc.drift;
    r = { ...r, x: r.x + wave(f, T.deriva[0], T.deriva[1], dx, k), y: r.y + wave(f, T.deriva[0], T.deriva[1], dy, k) };
  }
  switch (pc.kind) {
    case "sq":
      return rectEl(r, pc.fill);
    case "hollow":
      return rectEl(r, P.branco, { stroke: P.carvao, "stroke-width": 1.75 });
    case "hatch": {
      let s = rectEl(r, P.papel);
      for (let y = r.y + 6; y < r.y + r.h - 3; y += 6.5) s += el("path", { d: `M${n(r.x + 4)} ${n(y)}H${n(r.x + r.w - 4)}`, stroke: P.carvao, "stroke-width": STROKE.detalhe });
      return s;
    }
    case "bar": {
      const v = !!pc.vertical;
      const capL = v ? r.w : r.h;
      const body = v ? { x: r.x, y: r.y, w: r.w, h: r.h - capL } : { x: r.x, y: r.y, w: r.w - capL, h: r.h };
      const cap = v ? { x: r.x, y: r.y + r.h - capL, w: r.w, h: capL } : { x: r.x + r.w - capL, y: r.y, w: capL, h: r.h };
      return rectEl(body, pc.fill) + rectEl(cap, pc.cap);
    }
    default:
      return "";
  }
}

/* ------------------------------------------------------------------------ */
/* Gente fora do cacho (só o desktop vê)                                     */
/* ------------------------------------------------------------------------ */

const CHAOS = Object.freeze({ esq: { x0: 58, x1: 150, y: 720 }, dir: { x0: 1300, x1: 1410, y: 696 } });
const ALTURA_FIG = 8.3 * 13;
const genteP = (f) => (f < T.genteSai[0] ? prog(f, T.gente[0], T.gente[1], "entrar") : 1 - prog(f, T.genteSai[0], T.genteSai[1], "sair"));

function chaosLayer(f) {
  const p = genteP(f);
  return Object.values(CHAOS).map((c) => strokeReveal(`M${c.x0} ${c.y}H${c.x1}`, p, "center", { stroke: INK.node, "stroke-width": STROKE.janela })).join("");
}
function sobeDoChao(ctx, body, chao, f) {
  const p = genteP(f);
  if (p <= 0.001) return "";
  if (p >= 1) return body;
  const clip = ctx.clipRect({ x: chao.x0 - 60, y: chao.y - ALTURA_FIG - 40, w: chao.x1 - chao.x0 + 120, h: ALTURA_FIG + 41 });
  return `<g clip-path="${clip}"><g transform="translate(0 ${n((1 - p) * (ALTURA_FIG + 6))})">${body}</g></g>`;
}
function figCliente(ctx, f) {
  const olha = sobeDesce(f, [T.clima[0] + 2, T.clima[0] + 10, T.clima[1] - 4, T.clima[1] + 6]);
  const body = pessoa({ x: 104, base: CHAOS.esq.y, H: 13, lado: 1, cores: ELENCO.cliente, pose: { tipo: "emPe", seguraJuntoAoPeito: 1, inclinaCabeca: lerp(10, -6, olha), passo: 0.5 }, segura: { frente: OBJETOS.celular } });
  return sobeDoChao(ctx, body, CHAOS.esq, f);
}
function figGerente(ctx, f) {
  const aponta = sobeDesce(f, [T.clima[0], T.clima[0] + 8, T.clima[1] - 2, T.clima[1] + 8]);
  const body = pessoa({ x: 1352, base: CHAOS.dir.y, H: 13, lado: -1, cores: ELENCO.gerente, pose: { tipo: "emPe", frente: { a1: 14, a2: 30 }, frenteMix: { para: { a1: 118, a2: 22 }, t: aponta }, tras: { a1: -6, a2: 34 }, inclina: -2, inclinaCabeca: lerp(-4, -10, aponta), passo: 0.55, maoAberta: aponta > 0.5 }, segura: { tras: OBJETOS.tablet } });
  return sobeDoChao(ctx, body, CHAOS.dir, f);
}

/* ------------------------------------------------------------------------ */
/* A régua do clímax                                                         */
/* ------------------------------------------------------------------------ */

/** O trilho acende de uma vez na linha da origem (os chips), ligando as 4 comandas. */
const regua = (f) => ({ y: (CAMPOS[0][0] + CAMPOS[0][1]) / 2 - 6 * sobeDesce(f, [T.clima[0], T.clima[0] + 6, T.clima[1] - 8, T.clima[1]], "entrar", "mover"), k: climaK(f) });

/* ------------------------------------------------------------------------ */
/* Camadas e filme                                                           */
/* ------------------------------------------------------------------------ */

export const LAYER_KEYS = Object.freeze([
  // 1. fios e pontas (por baixo: as janelas cobrem)
  "fios",
  "fio.kds",
  "pontas",
  // 2. constelação e gente fora do cacho
  ...PECAS.map((p) => `peca.${p.id}`),
  "fig.chaos",
  "fig.cliente",
  "fig.gerente",
  // 3. janelas
  ...JANELAS.map((id) => `janela.${id}`),
  "colchete.salao",
  "colchete.kds",
  // 4. comandas na tela do KDS
  ...CANAIS.map((c) => `comanda.${c}`),
  // 5. rastros (acima dos fios e das janelas, abaixo dos nós e da marca)
  ...CANAIS.map((c) => `rastro.${c}`),
  "rastro.kds",
  // 6. nós
  "nos.quebra",
  ...CANAIS.map((c) => `no.${c}`),
  "clique.kds",
  "no.kds",
  // 7. a marca por dentro: anel, varredura, ponto/palco
  "anel",
  "varredura",
  "ponto",
  // 8. as fichas (e o cartão) — por baixo dos cantos: passam pela fresta
  ...CANAIS.map((c) => `ficha.${c}`),
  // 9. os cantos da marca (a prensa)
  "canto.tl", "canto.tr", "canto.br", "canto.bl",
]);
const AT = new Map(LAYER_KEYS.map((k, i) => [k, i]));

export function buildFilm({ raw = false } = {}) {
  const errors = new Map();
  function layers(f, ctxFor) {
    if (!raw && f >= T.still) f = 0;
    const out = new Array(LAYER_KEYS.length).fill("");
    const put = (key, fn) => {
      try {
        out[AT.get(key)] = fn(ctxFor(AT.get(key))) || "";
      } catch (e) {
        errors.set(key, String(e?.stack || e?.message || e));
      }
    };
    put("fios", () => fiosLayer(f));
    put("fio.kds", () => fioKdsLayer(f));
    put("pontas", () => pontasLayer(f));
    for (const pc of PECAS) put(`peca.${pc.id}`, () => pecaLayer(pc, f));
    put("fig.chaos", () => chaosLayer(f));
    put("fig.cliente", (ctx) => figCliente(ctx, f));
    put("fig.gerente", (ctx) => figGerente(ctx, f));
    put("janela.salao", (ctx) => janela(ctx, "salao", f, () => ({ ...salao(estadoSalao(f)), piso: SALAO.piso }), ativaCanal("salao", f)));
    put("janela.site", (ctx) => janela(ctx, "site", f, () => ({ ...site(estadoSite(f)), piso: SITE.piso }), ativaCanal("site", f)));
    put("janela.delivery", (ctx) => janela(ctx, "delivery", f, () => ({ ...delivery({ ...estadoDelivery(f), ctx }), piso: DELIVERY.piso }), ativaCanal("delivery", f)));
    put("janela.balcao", (ctx) => janela(ctx, "balcao", f, () => ({ ...balcaoCena({ ...estadoBalcao(f), ctx }), piso: BALCAO.piso }), ativaCanal("balcao", f)));
    put("janela.kds", (ctx) => {
      const live = f > T.aoVivo[0] && f < T.aoVivo[1] ? 0.55 + 0.45 * Math.cos((2 * Math.PI * (f - T.aoVivo[0])) / 36) : 1;
      return janela(ctx, "kds", f, () => ({ ...kds({ aoVivo: live, regua: regua(f) }), piso: 282 }));
    });
    put("janela.cozinha", (ctx) => janela(ctx, "cozinha", f, () => ({ ...cozinha(estadoCozinha(f)), piso: COZINHA.piso })));
    put("janela.chapa", (ctx) => janela(ctx, "chapa", f, () => ({ ...chapa(estadoChapa(f)), piso: CHAPA.piso })));
    put("colchete.salao", (ctx) => colcheteLayer(ctx, "salao", f));
    put("colchete.kds", (ctx) => colcheteLayer(ctx, "kds", f));
    for (const c of CANAIS) put(`comanda.${c}`, (ctx) => comandaLayer(ctx, c, f));
    for (const c of CANAIS) put(`rastro.${c}`, () => rastroCanal(c, f));
    put("rastro.kds", () => rastroKds(f));
    put("nos.quebra", () => nosQuebraLayer(f));
    for (const c of CANAIS) put(`no.${c}`, () => noCanal(c, f));
    put("clique.kds", () => cliqueKds(f));
    put("no.kds", () => noKds(f));
    put("anel", () => anelLayer(f));
    put("varredura", () => varreduraLayer(f));
    put("ponto", () => pontoLayer(f));
    for (const c of CANAIS) put(`ficha.${c}`, () => fichaLayer(c, f));
    for (const c of ["tl", "tr", "br", "bl"]) put(`canto.${c}`, () => cantoLayer(c, f));
    return out;
  }
  const draw = (f, ctx) => layers(f, () => ctx).join("");
  return { duration: DURATION, frames: TOTAL, draw, layers, LAYER_KEYS, errors, CUES: T, SCENES };
}

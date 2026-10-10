/**
 * FILM — o filme completo do fundo do login do Restaurant OS.
 *
 * O 03-storyboard-final.md montado quadro a quadro sobre o motor (engine.js)
 * com as artes de src/art. Revisão 09/10/2026 (painel crítico, 3 lentes):
 *
 *   - 15,3 s → 16,0 s (480 quadros). Os quadros novos foram para o clímax
 *     parado (a rosca toda acesa respira ~0,7 s) e para o rebobinar, que
 *     ficou sequencial: o rastro drena SOZINHO, depois as cenas afundam
 *     um bloco por vez, a rosca murcha e só então os L voltam.
 *   - Sem ladrilhos. Cada bloco é UM painel com dobradiça: o canto em L da
 *     marca puxa o painel aberto (a máscara vai do canto de dentro do bloco
 *     até o L, com o mesmo arco r 48 do L) e o empurra de volta no fim. Nada
 *     de 138 quadradinhos, lascas, linhas de grade ou mira.
 *   - Os nós de porta são desenhados POR BAIXO dos L (a marca em viagem não
 *     ganha adesivo branco).
 *   - O pedido: ficha r 14 (era 11) com halo de papel e contorno mais grosso,
 *     nós r 17, e a estação ativa acende a moldura (carvão 55 % → 92 %) do
 *     clique até a resposta assentar.
 *   - Colchetes em repouso de 16 px (eram 9): no meio do filme os quatro
 *     cantos ainda leem como os L da logo. Na batida final incham para 32 px,
 *     o ponto pulsa 9 % e um anel fino nasce no ponto e se abre até a rosca.
 *   - O anel vira rosca sem a faixa rosa: o anel fino (25 %) continua fino e
 *     cada segmento infla dele, um por um; na volta o contorno some ANTES de a
 *     cor convergir, e cada segmento murcha de volta no anel.
 *   - Decoração em constelação assimétrica (hachura, quadrado carvão, barra
 *     com tampa, aba sálvia, quadrado mostarda, quadrado vazado): no pôster
 *     ela orbita a marca; na abertura cada peça viaja com o seu bloco até a
 *     periferia do cacho; três delas derivam 3–5 px no repouso; volta no fim.
 *     Os chevrons ▷▷ só existem com o cacho montado (no pôster liam como
 *     "avançar" de player).
 *   - Gente: no pôster, a gerente aponta a marca e uma cliente em cadeira de
 *     rodas olha para ela (as "pessoas olhando" da capa da referência); com o
 *     cacho montado sobem a cliente do Caixa e a cliente com a criança.
 *
 * Revisão 09/10 b (segundo painel de 3 lentes):
 *   - O painel em voo não é mais uma máscara: as janelas do bloco ESCALAM
 *     juntas da dobradiça até o L (cada uma inteira, sem lascas) e, perto da
 *     marca (u < 0,3), viram UMA silhueta lisa — um L claro que entra debaixo
 *     do L da marca. Na volta o colchete viaja fino e só engrossa no pouso.
 *   - As cenas entram a ~2/3 da viagem e, na volta, afundam DENTRO do painel
 *     que encolhe; um empurrão por vez (pico do rebobinar = pico da montagem).
 *   - A rosca murcha sem pedaços soltos: vira uma faixa lisa e afina numa
 *     varredura contínua. "Pronto" aceso = terracota900 (aceso > apagado).
 *   - Batida mais forte: colchetes 16 → 36 px, anéis de papel e carvão abrindo
 *     do ponto, nós e nós da borda pulsando juntos. (Revisão c: cada braço
 *     engorda para onde há papel livre — para fora da janela, ou para dentro
 *     só sobre parede vazia — e nada fica debaixo do L; ver GROW.)
 *   - Gente: a dupla do pôster fica à ESQUERDA da marca no chão da base dos L
 *     (inteira em todo celular) e anda com o canto do Caixa; a cliente com a
 *     criança no prolongamento da base do cacho; a cliente do Caixa saiu.
 *   - Nós "feitos" = ponto sálvia no miolo; ficha com halo de 6 px; KDS no
 *     suporte de teto e busto do E2 longe dos nós; o celular só fala no
 *     ENTREGUE, que agora é escalonado (rota → pino → aviso → sacola → bandeja).
 *
 * Calma atrás do formulário: zonas da marca, do pausar e do texto só com
 * papel. Emenda: q 468–479 e q 0–13 são o pôster (26 quadros parados) e
 * render(0) === render(DURATION) byte a byte.
 *
 * Tudo é função pura do quadro f. Os quadros de cada deixa moram em T.
 *
 * buildFilm({ art }) → { duration, frames, draw(f, ctx), layers(f, ctxFor), LAYER_KEYS, errors, CUES, SCENES }
 *
 * Fonte única: este arquivo, o motor e a arte moram em restaurant-os/apps/web/src/auth/brand-motion
 * (o login os roda num worker); as ferramentas de art/login-motion-flat importam daqui.
 */
import { PALETTE as P, STROKE, MARK } from "./style.js";
import { CENTER, M, LAYOUT_FINAL, WINDOW_FILL, DONUT, polar, cantoPath, cantoForaPath, cornerOuterInMark } from "./layout-final.mjs";
import {
  FPS, n, el, tf, prog, lin, pulse, wave, keys, mix, mixColor, lerp, clamp01, inkOver,
  rectPath, cornerRectPath, sectorPath, pointAlong, arcPoints, linePoints, joinPoints,
  strokeReveal, windowSvg, cubeRoll, LAYER_ORDER, strokeAttrs,
} from "./engine.js";

export const TOTAL = 480; // quadros (q 0–479); q 480 ≡ q 0
export const DURATION = TOTAL / FPS; // 16,0 s

const W = LAYOUT_FINAL.W;
const B = LAYOUT_FINAL.blocks;
const cx = CENTER.x;
const cy = CENTER.y;
const BLOCKS = ["salao", "cozinha", "entrega", "caixa"];
const OPAC = { tl: 1, tr: 0.72, br: 1, bl: 0.72 };
const MEMORY = { S1: "tl", C2: "tr", E1: "br", K1: "bl" };
const BLOCK_OF = { S1: "salao", S2: "salao", S3: "salao", C1: "cozinha", C2: "cozinha", C3: "cozinha", E1: "entrega", E2: "entrega", E4: "entrega", E5: "entrega", K1: "caixa", K2: "caixa" };
/** Canto de dentro de cada bloco (perto do centro): a dobradiça do painel. */
const INNER = { salao: { x: 712, y: 602 }, cozinha: { x: 808, y: 602 }, entrega: { x: 808, y: 698 }, caixa: { x: 712, y: 698 } };
/** Topo do chão em y local (S1/C2 38 px, E4 rua 23 px, K1 balcão 31 px). */
export const PISO = Object.freeze({ S1: 202, C2: 202, E4: 121, K1: 161 });

/** Espessura do colchete em unidades da marca (8 = o L cheio; 2 = 16 px). */
const K_REST = 2;
// batida: crescimento nominal de 26 px no pico (K_BEAT − K_REST = 3,25 u); o eco do clique cresce 7 px.
// Era 4,5 (16 → 36 px recuando 9 px para o centro); revisão c: crescendo só onde há papel livre e sem
// recuar, a energia medida da batida (review/energy.mjs, q 344–372) caía de 15,2 para 13,6 — com os
// braços abaixo, o ponto +16 % e o anel de papel de 6 px ela volta a 15,2 (pico 1,57 %; era 1,60 %).
const K_BEAT = 5.25;
/**
 * Revisão 09/10 c: a batida e o eco engordam cada braço do colchete para onde há PAPEL LIVRE
 * (antes ele engordava para dentro e recuava 9 px para o centro, e o L do Salão cobria a cabeça
 * do garçom). Fração do crescimento nominal (26 px na batida) por braço — x = braço de pé,
 * y = braço deitado; `out` = para fora da janela, `in` = para dentro. No pico:
 *   Salão, Caixa  os dois braços 34 px para fora (16 → 50 px): fora deles só papel; a hachura
 *                 fica abaixo da ponta do Salão e a dupla do pôster acima da ponta do Caixa.
 *   Entrega       o deitado 34 px para fora (a barra fica 10 px abaixo); o de pé só 6 px: a
 *                 cliente com a sacola está 16 px à direita (a sacola fica a ≥ 10 px, o chão
 *                 dela a ≥ 4 px) e por dentro é o mapa.
 *   Cozinha       logo acima e à direita fica o pausar do celular de 390–430 px e por baixo do
 *                 braço deitado pende a coifa. O deitado sobe só 7,5 px (com o canto r 48, é o
 *                 máximo que não entra na caixa do pausar de 412 px); o de pé engorda 28 px para
 *                 DENTRO (16 → 44 px), na parede vazia entre a coifa e a panela (x 1148–1176, até
 *                 y 481): o arco de dentro continua começando à direita da coifa (x 1144).
 * As pontas recolhem ao engordar (o colchete se fecha no canto): 1,4 px por px de crescimento
 * nominal; na Cozinha a ponta recolhe mais cedo (curva que satura em 34 px) para o braço de pé
 * passar acima do vapor da panela (topo em y 449) já no eco do clique, quando o fogo está ligado.
 * Medido em review/colchetes.mjs: com o cacho montado (q 56–415), nenhum quadro em que a
 * batida ou o eco cubra algo além do que o colchete em repouso já cobre.
 */
const GROW = {
  salao: { out: { x: 1.3, y: 1.3 }, in: { x: 0, y: 0 } },
  cozinha: { out: { x: 0, y: 0.29 }, in: { x: 1.07, y: 0 }, retract: (g) => 34 * (1 - Math.exp(-g / 5)) },
  entrega: { out: { x: 0.23, y: 1.3 }, in: { x: 0, y: 0 } },
  caixa: { out: { x: 1.3, y: 1.3 }, in: { x: 0, y: 0 } },
};
const RETRACT = (g) => 1.4 * g;
/** A ficha e os nós (revisão 09/10: maiores e com halo). */
const FICHA_R = 14;
const HALO = 6; // halo de papel: a ficha terracota-viva se solta do segmento aceso (era 4)
const NODE_R = 17;
const DONE_R = 8; // "feito": um ponto sálvia no miolo branco do nó (era o disco todo sálvia)
const DOCK_R = 12.2;
const DONUT_LINE = 1.75;

/* ------------------------------------------------------------------------ */
/* T — a folha de tempo (quadros a 30 fps). Toda deixa do filme está aqui.   */
/* ------------------------------------------------------------------------ */

const ARRIVE = { salao: 138, cozinha: 179, entrega: 248, caixa: 303 }; // a ficha encaixa no nó (clique)

export const T = Object.freeze({
  poster: [0, 13], // pôster parado (e de novo em q 468–479)
  // Q02 despertar
  breath: [14, 28, 20], // o anel respira 1 → 1,04 → 1
  nodeIn: { salao: 15, cozinha: 17, entrega: 19, caixa: 21 },
  rayIn: { salao: 17, cozinha: 19, entrega: 21, caixa: 23 },
  // Q03 a marca puxa os painéis (ida) e Q14 os empurra de volta (volta)
  // volta: um empurrão por vez (no máximo dois blocos andando juntos), o rebobinar não acumula
  travel: {
    salao: { go: [24, 46], back: [437, 457] },
    cozinha: { go: [28, 50], back: [431, 450] },
    entrega: { go: [32, 55], back: [424, 444] },
    caixa: { go: [36, 52], back: [416, 434] },
  },
  // Q05 as cenas entram a ~2/3 da viagem do L (o painel nunca fica vazio); a rosca infla do anel
  scene: { salao: 39, cozinha: 43, caixa: 46, entrega: 48 },
  donut: { turn: [60, 88], seg: [60, 63, 66, 69, 72], dur: 13 },
  // Q06 ligações, abas e gente
  ringNodes: { "-135": 90, "-45": 92, "0": 94, "45": 94, "135": 96 },
  ringNodesOut: { "135": 394, "45": 395, "0": 396, "-45": 397, "-135": 398 },
  pronto: { draw: [92, 104], node: 99, erase: [392, 402], nodeOut: 394 },
  freeEnds: { s2: [94, 394], e4: [100, 392] }, // [desenha, o ponto sai]
  chips: { in: [90, 101], out: [394, 404] }, // peças que NÃO estão no pôster crescem/encolhem
  drift: [112, 384], // três peças derivam no repouso
  grounds: { dir: [99, 109, 400, 408] },
  figs: { cliente: [101, 396], crianca: [104, 398] },
  // Q07 CHEGA (Recebe)
  hand: [104, 113, 146, 155], // o cliente chama e baixa a mão
  inhale: [108, 112, 118], // o ponto inspira
  born: [110, 121], // a ficha nasce de trás do ponto (−170°)
  arrive: ARRIVE,
  lamp: [126, 162],
  // ida e volta pelo raio (salto 7 q; volta 6 q)
  jump: { salao: [131, 138], cozinha: [172, 179], entrega: [241, 248], caixa: [296, 303] },
  back: { salao: [148, 154], entrega: [272, 278], caixa: [334, 340] },
  ring: { a: [121, 131], b: [154, 172], c: [278, 296], d: [340, 352] }, // −170→−135, −135→−45, 45→135, 135→186
  done: { salao: 154, cozinha: 205, entrega: 278, caixa: 340 },
  active: { salao: [137, 156], cozinha: [178, 224], entrega: [247, 280], caixa: [302, 342] }, // moldura acesa
  // Q08 COZINHA (Conecta)
  chev: [164, 167], // a ficha cruza o topo do anel (−90°) em q 163
  kitchenOn: [180, 183, 216, 222], // fogo e vapor ligam com o pedido e apagam no pronto
  tosses: [[184, 194], [196, 206]], // dois lances da frigideira
  timer: [183, 201],
  // Q09 PRONTO (passe)
  slide: [199, 205], // a ficha entra em C3
  roll: [203, 218], // C3 rola: timer → sino
  bell: [217, 222, 232, 238],
  exit: [218, 241], // sai pela base de C3 → conector → anel 0° → 45°
  sweep: [223, 233], // o rastro alcança a ficha (−45° → 0°)
  stripes: 224, // a etiqueta imprime 1 listra por quadro
  // Q10 ENTREGUE (Cuida): UMA ação principal (rota → pino, com a moto andando); o resto
  // vem escalonado DEPOIS de o pino pousar (q 270): aviso no celular, sacola, bandeja
  road: [250, 254, 266, 274], // a rua acelera, corre e freia (é a rota andando)
  notif: [271, 279], // "chegou" no celular da cliente (E2)
  bag: [274, 284, 300, 310], // a cliente ergue a sacola e baixa
  tray: [282, 294], // o garçom pousa a bandeja (o mesmo pedido, no salão)
  // Q12 volta às pessoas
  dive: [352, 359],
  beat: [357, 373], // "Pessoas no centro. Operação no mesmo ritmo." — o lance mais forte do filme
  beatRing: [358, 380],
  raise: [359, 371, 385, 396], // gerente e cadeirante reagem à batida e voltam ao repouso
  hold: [371, 392], // clímax parado (candidato a pôster do modo leve: q 380)
  // Q13 rebobinar (sequencial)
  rearm: { caixa: 400, entrega: 403, cozinha: 406, salao: 409 },
  chevOff: 394,
  trailBack: [395, 408],
  // as cenas afundam um bloco por vez JUNTO com o empurrão do seu L (a cena afunda enquanto o
  // painel começa a encolher): o painel quase não fica vazio
  // (cada cena termina de afundar quando o seu painel chega a ~30 % do tamanho, onde vira silhueta)
  out: { caixa: 413, entrega: 426, cozinha: 430, salao: 438 },
  reset: 450, // estados das janelas voltam ao inicial (cenas já escondidas)
  // a rosca, ANTES dos empurrões: contorno some, vãos fecham e a cor converge (408–416);
  // depois a faixa afina numa varredura anti-horária contínua, sempre colada ao anel (416–434)
  toRing: { start: 408, settle: 8, sweep: [416, 434] },
  // Q14 fim
  rayOut: { caixa: 435, entrega: 445, cozinha: 451, salao: 458 },
  nodeOut: { caixa: 437, entrega: 447, cozinha: 453, salao: 460 },
  still: 468, // daqui ao fim: pôster
});

export const CUES = T;
/** Quadro sugerido para um pôster alternativo do modo leve (o cacho montado, tudo aceso, parado). */
export const POSTER_CLIMAX = 382;

/** Rótulos da prévia (stage.html). */
export const SCENES = Object.freeze([
  [0, "Q01 pôster"], [14, "Q02 despertar"], [24, "Q03 a marca puxa os painéis"], [50, "Q05 cenas entram; a rosca infla"],
  [90, "Q06 ligações e gente"], [104, "Q07 CHEGA (Recebe)"], [148, "Q08 COZINHA (Conecta)"], [199, "Q09 PRONTO (passe)"],
  [241, "Q10 ENTREGUE (Cuida)"], [272, "Q11 PAGO"], [334, "Q12 volta às pessoas"], [371, "clímax parado"],
  [392, "Q13 rebobinar"], [413, "Q14 as cenas afundam e os L empurram os painéis de volta"], [468, "repouso ≡ q 0"],
]);

/* ------------------------------------------------------------------------ */
/* Marca: cantos em L ↔ colchetes; o painel que o L puxa                     */
/* ------------------------------------------------------------------------ */

/** Progresso da abertura do bloco (0 = L na marca, 1 = L no canto de fora). */
function openOf(b, f) {
  const [ga, gb] = T.travel[b].go;
  const [ba, bb] = T.travel[b].back;
  if (f < ba) return prog(f, ga, gb, "mover");
  return 1 - prog(f, ba, bb, "mover");
}

function cornerPos(b, f) {
  return mix(cornerOuterInMark(B[b].corner), B[b].outer, openOf(b, f));
}

/** O colchete da estação bate quando a ficha encaixa no nó dela (eco da batida final). */
function echo(b, f) {
  const a = ARRIVE[b];
  return pulse(f, a, a + 10, 2, "mover", a + 3) - 1;
}

/** Batida final (0 → 1 → 0): a curva comum a colchetes, ponto, nós e anel da batida. */
function beatOf(f) {
  return pulse(f, T.beat[0], T.beat[1], 2, "mover", T.beat[0] + 5) - 1;
}

function cornerSvg(b, f) {
  const c = B[b].corner;
  const [ga, gb] = T.travel[b].go;
  const [ba, bb] = T.travel[b].back;
  const pos = cornerPos(b, f);
  let d;
  if (f < ba) {
    // esvazia só depois de 40 % da viagem: até lá ainda é a logo
    const k = lerp(8, K_REST, prog(f, ga + 0.4 * (gb - ga), gb, "entrar"));
    // clique da estação (+7 px) e batida final (+26 px nominais, os quatro juntos; GROW reparte):
    // cada braço engorda para onde há papel livre (GROW), então nada dentro da janela
    // (garçom, coifa, maquininha, mapa) nem fora dela (gente, peças, pausar do celular) fica
    // debaixo do L
    const g = MARK.scale * (0.9 * echo(b, f) + (K_BEAT - K_REST) * beatOf(f));
    const G = GROW[b];
    d = g > 1e-3
      ? cantoForaPath(c, k, pos.x, pos.y, { gx: G.out.x * g, gy: G.out.y * g, ix: G.in.x * g, iy: G.in.y * g, retract: (G.retract || RETRACT)(g) })
      : cantoPath(c, k, pos.x, pos.y);
  } else {
    // volta: o colchete viaja FINO e só engrossa no pouso (espelho da abertura); o L
    // nunca fica carimbado parado no canto de um painel cheio
    d = cantoPath(c, lerp(K_REST, 8, prog(f, ba + 0.4 * (bb - ba), ba + 0.94 * (bb - ba), "mover")), pos.x, pos.y);
  }
  // canto a 0,72: por baixo o mesmo desenho em papel — raio, painel ou fundo de
  // janela não vazam pela transparência (no pôster é papel sobre papel)
  const under = OPAC[c] < 1 ? el("path", { d, fill: P.papel }) : "";
  return under + el("path", { d, fill: P.terracota, opacity: OPAC[c] === 1 ? null : OPAC[c] });
}

/* ------------------------------------------------------------------------ */
/* Janelas: moldura, camadas de conteúdo, painel com dobradiça              */
/* ------------------------------------------------------------------------ */

/** A estação ativa acende a moldura do clique até a resposta assentar. */
function activeOf(b, f) {
  const [a, z] = T.active[b];
  return prog(f, a, a + 4, "entrar") * (1 - prog(f, z, z + 8, "mover"));
}

function frameStyle(b, f) {
  const act = activeOf(b, f);
  return { color: mixColor(inkOver(0.55), inkOver(0.92), act), width: lerp(STROKE.janela, 2.6, act) };
}

/**
 * Entrada (Q05) de cada camada, relativa ao começo da cena do bloco
 * (T.scene): [atraso, duração, tipo, opções]. Vocabulário variado (o painel
 * pediu): chão sobe, objetos sobem de trás do chão, o que pende desce,
 * pessoas deslizam, a prateleira cresce como barra e o monitor desce nela,
 * a moto ENTRA andando, três portas rolam como cubo chapado.
 */
const SCENE_IN = {
  S1: { chao: [0, 9, "subir"], objetos: [2, 12, "subirChao"], suspensos: [4, 12, "descer"], pessoas: [6, 12, "deslizar", { de: "esq" }] },
  S2: { objetos: [3, 14, "propria"] },
  S3: { porta: [7, 15, "propria"] },
  C1: { chao: [0, 11, "propria"], objetos: [4, 14, "descer", { dist: 124 }] },
  C2: { chao: [1, 9, "subir"], objetos: [3, 12, "subirChao"], suspensos: [4, 12, "descer"], pessoas: [6, 12, "deslizar", { de: "esq" }] },
  C3: { porta: [3, 15, "propria"] },
  E1: { objetos: [0, 18, "propria"], suspensos: [16, 4, "propria"] },
  E5: { objetos: [5, 10, "propria"] },
  E4: { chao: [0, 9, "subir"], objetos: [2, 22, "deslizarLonge", { dist: 236 }], pessoas: [2, 22, "deslizarLonge", { dist: 236 }] },
  E2: { porta: [9, 12, "subirBorda"] },
  K1: { chao: [0, 9, "subir"], objetos: [2, 12, "subirChao"], pessoas: [4, 12, "deslizar", { de: "esq" }] },
  K2: { porta: [3, 15, "propria"] },
};

/** Saída (Q13), relativa a T.out do bloco: as cenas afundam no chão; a moto vai embora. */
const SCENE_OUT = {
  K2: { porta: [0, 8, "afundar"] },
  K1: { pessoas: [1, 8, "afundar"], objetos: [2, 8, "afundar"], chao: [8, 6, "descerChao"] },
  E2: { porta: [0, 8, "afundar"] },
  // o pino afunda COM o mapa (não fica boiando sobre o mapa vazio)
  E1: { suspensos: [0, 8, "afundar"], objetos: [1, 8, "afundar"] },
  E5: { objetos: [1, 8, "afundar"] },
  // a rua (com as árvores) desce logo atrás da moto: nenhuma árvore sozinha na rua vazia
  E4: { pessoas: [0, 12, "partir", { dist: 236 }], objetos: [0, 12, "partir", { dist: 236 }], chao: [4, 6, "descerChao"] },
  C3: { porta: [0, 8, "afundar"] },
  C1: { objetos: [1, 8, "afundar"], chao: [4, 6, "descerChao"] },
  C2: { pessoas: [1, 8, "afundar"], suspensos: [2, 8, "recolher"], objetos: [2, 8, "afundar"], chao: [6, 6, "descerChao"] },
  S3: { porta: [0, 8, "afundar"] },
  S2: { objetos: [0, 8, "afundar"] },
  S1: { pessoas: [0, 8, "afundar"], suspensos: [1, 8, "recolher"], objetos: [1, 8, "afundar"], chao: [5, 6, "descerChao"] },
};

const DEFAULT_IN = { chao: [0, 9, "subir"], objetos: [2, 12, "subirChao"], suspensos: [4, 12, "descer"], pessoas: [6, 12, "deslizar"], porta: [8, 12, "subirBorda"] };
const DEFAULT_OUT = { porta: [0, 8, "afundar"], pessoas: [1, 8, "afundar"], suspensos: [2, 8, "recolher"], objetos: [2, 8, "afundar"], chao: [8, 6, "descerChao"] };

function schedule(id, layer) {
  const b = BLOCK_OF[id];
  const i0 = SCENE_IN[id]?.[layer] || [...DEFAULT_IN[layer]];
  if (!SCENE_IN[id]?.[layer] && layer === "objetos" && PISO[id] === undefined) i0[2] = "subirBorda";
  const o0 = SCENE_OUT[id]?.[layer] || DEFAULT_OUT[layer];
  return { inn: [T.scene[b] + i0[0], i0[1], i0[2], i0[3]], out: [T.out[b] + o0[0], o0[1], o0[2], o0[3]] };
}

/** Presença da camada (com curva) e progresso linear da entrada/saída. */
function layerPresence(id, layer, f) {
  const { inn, out } = schedule(id, layer);
  const [a, d, kind, opts] = inn;
  const [oa, od, okind, oopts] = out;
  const uIn = lin(f, a, a + d);
  const uOut = lin(f, oa, oa + od);
  if (f < oa) return { p: kind === "propria" ? (uIn > 0 ? 1 : 0) : prog(f, a, a + d, "entrar"), kind, opts, uIn, uOut };
  return { p: 1 - prog(f, oa, oa + od, okind === "partir" ? "mover" : "sair"), kind: okind, opts: oopts || {}, uIn: 1, uOut };
}

/* ------------------------------------------------------------------------ */
/* Estados das cenas (os parâmetros que a arte recebe)                       */
/* ------------------------------------------------------------------------ */

/** E4: a rua acelera em 4 q, corre e freia até parar; posição = integral da velocidade. */
function roadOffset(f) {
  const v = 6; // px por quadro
  const [a, b, c, d] = T.road;
  if (f <= a) return 0;
  if (f <= b) return (v * (f - a) ** 2) / (2 * (b - a));
  const ramp = (v * (b - a)) / 2;
  if (f <= c) return ramp + v * (f - b);
  const run = ramp + v * (c - b);
  const u = Math.min(f, d) - c;
  return run + v * u - (v * u * u) / (2 * (d - c));
}

const SALAO_STATUS = ARRIVE.salao + 3; // 141
const COZINHA_STATUS = ARRIVE.cozinha + 3; // 182
const ENTREGA_STATUS = T.tray[1] - 4; // 290: a bandeja pousa

/** Plaquinha da mesa 2 (S2) e a cópia dela no S1: pedra → terracota → mostarda → sálvia. */
function mesaStatus(f) {
  if (f >= T.reset) return P.pedra;
  return keys(f, [
    [SALAO_STATUS, P.pedra], [SALAO_STATUS + 5, P.terracota, "linear"],
    [COZINHA_STATUS, P.terracota], [COZINHA_STATUS + 5, P.mostarda, "linear"],
    [ENTREGA_STATUS, P.mostarda], [ENTREGA_STATUS + 5, P.salvia, "linear"],
  ]);
}

/** Lance da frigideira: sobe e inclina (0 → 1 → 0) e a comida faz um arco só. */
function toss(f) {
  for (const [a, b] of T.tosses) {
    if (f > a && f < b) {
      const m = a + (b - a) * 0.4;
      return { frigideira: f < m ? prog(f, a, m, "mover") : 1 - prog(f, m, b, "mover"), pulo: prog(f, a + 1, b, "linear") };
    }
  }
  return { frigideira: 0, pulo: 0 };
}

const easeU = (u, e) => prog(u, 0, 1, e);

/**
 * Parâmetros que a arte de cada janela recebe no quadro f, com os nomes do
 * PARAMS de cada módulo. Nenhuma chave vai com undefined.
 */
export function windowState(id, f, entrada = {}) {
  const R = f >= T.reset;
  const b = BLOCK_OF[id];
  const at = T.active[b];
  const base = { id, f, t: f / FPS, ativo: f >= at[0] && f < at[1] };
  const A = ARRIVE;
  switch (id) {
    case "S1": {
      const [h0, h1, h2, h3] = T.hand;
      return {
        ...base,
        mao: prog(f, h0, h1, "entrar") * (1 - prog(f, h2, h3, "entrar")),
        luminaria: wave(f, T.lamp[0], T.lamp[1], 2),
        bandeja: R ? 0 : prog(f, T.tray[0], T.tray[1], "mover"),
        status: mesaStatus(f),
      };
    }
    case "S2": {
      const u = (entrada.objetos ?? 1) * 14; // mesas crescem do centro: entrar 8 q, defasagem 2 q
      const pop = pulse(f, SALAO_STATUS, SALAO_STATUS + 5, 1.3) * pulse(f, COZINHA_STATUS, COZINHA_STATUS + 5, 1.3) * pulse(f, ENTREGA_STATUS, ENTREGA_STATUS + 5, 1.3);
      return { ...base, status: mesaStatus(f), statusEscala: pop, mesas: [0, 1, 2, 3].map((i) => prog(u, i * 2, i * 2 + 8, "entrar")) };
    }
    case "S3":
      return {
        ...base,
        entra: easeU(entrada.porta ?? 1, "girar"),
        cartao: R ? 0 : prog(f, A.salao + 1, A.salao + 8, "entrar"),
        cartaoFrio: lin(f, T.back.salao[0] + 2, T.back.salao[0] + 8),
      };
    case "C1": {
      // indicador "ao vivo" do KDS: pisca devagar (1,2 s) no repouso — micro-laço fora da estação ativa
      const live0 = T.scene.cozinha + 20;
      const live = f > live0 && f < T.out.cozinha ? 0.6 + 0.4 * Math.cos((2 * Math.PI * (f - live0)) / 36) : 1;
      return {
        ...base,
        prateleira: easeU(entrada.chao ?? 1, "entrar"),
        aoVivo: live,
        novo: R ? 0 : prog(f, A.cozinha + 1, A.cozinha + 10, "entrar"),
        novoFrio: lin(f, T.slide[0], T.slide[0] + 3),
        novoSai: R ? 0 : prog(f, T.slide[0] + 3, T.slide[0] + 11, "sair"),
        tempo: R ? 0 : lin(f, T.ring.b[0], T.kitchenOn[3]),
      };
    }
    case "C2": {
      const [k0, k1, k2, k3] = T.kitchenOn;
      const on = lin(f, k0, k1) * (1 - lin(f, k2, k3));
      return {
        ...base,
        ...toss(f),
        chama: on,
        chamaForma: f >= k0 && f < k3 ? Math.floor((f - k0) / 4) % 2 : 0,
        vapor: f >= k0 ? (((f - k0) / 18) % 1 + 1) % 1 : 0,
        vaporLiga: on,
      };
    }
    case "C3": {
      const uIn = entrada.porta ?? 1;
      const [b0, b1, b2, b3] = T.bell;
      return {
        ...base,
        // −1 face vazia → 0 timer (entrada rolando) → 1 sino (o passe)
        rolar: uIn < 1 ? easeU(uIn, "girar") - 1 : R ? 0 : prog(f, T.roll[0], T.roll[1], "girar"),
        ponteiro: lin(f, T.timer[0], T.timer[1]),
        tiques: R ? 0 : prog(f, b0, b1, "ponto") * (1 - prog(f, b2, b3, "sair")),
        botao: f < b0 + 3 ? prog(f, b0, b0 + 3, "mover") : 1 - prog(f, b0 + 3, b0 + 6, "mover"),
      };
    }
    case "E1": {
      const u = (entrada.objetos ?? 1) * 18; // quarteirões em cascata do canto do nó
      return {
        ...base,
        quarteirao: u < 18 ? (i, j) => prog(u, i + j, i + j + 9, "entrar") : null,
        casa: prog(u, 14, 18, "entrar"),
        rota: R ? 0 : prog(f, A.entrega + 2, A.entrega + 17, "desenhar"),
        // esfria do vivo para o terracota da marca (não some no terracota200: o mapa continua mapa)
        rotaFria: lin(f, T.back.entrega[0] + 2, T.back.entrega[0] + 10),
        pino: R ? 0 : lin(f, A.entrega + 16, A.entrega + 22),
        pinoFrio: lin(f, T.done.entrega, T.done.entrega + 4),
      };
    }
    case "E2":
      return {
        ...base,
        // revisão 09/10 b: o celular NÃO acende no CHEGA (dividia o olho com o salão);
        // ele fala só no ENTREGUE, depois de o pino pousar
        envio: 0,
        envioFrio: 0,
        notif: R ? 0 : prog(f, T.notif[0], T.notif[1], "entrar"),
        notifFrio: lin(f, T.notif[1] + 6, T.notif[1] + 12),
      };
    case "E5":
      return { ...base, entra: easeU(entrada.objetos ?? 1, "entrar"), listras: R || f < T.stripes ? 0 : Math.min(9, f - T.stripes + 1) };
    case "E4": {
      const off = roadOffset(f);
      const speed = roadOffset(f + 0.5) - roadOffset(f - 0.5);
      // chegando ou partindo, a moto também deixa os risquinhos de vento
      const uIn = entrada.objetos ?? 1;
      const arrive = uIn > 0 && uIn < 1 ? 1 - uIn : 0;
      return { ...base, faixas: off, rodas: (off / 12) * (180 / Math.PI), vento: Math.max(clamp01(speed / 6), arrive) };
    }
    case "K1": {
      const a = A.caixa;
      return {
        ...base,
        tela: R || f < a + 1 ? "vazia" : f < a + 14 ? "total" : "aprovado",
        barra: R ? 0 : prog(f, a + 1, a + 6, "ponto"),
        aprovado: lin(f, a + 14, a + 17),
        encosta: R ? 0 : prog(f, a + 1, a + 10, "mover"),
        arcos: R ? 0 : lin(f, a + 8, a + 14),
        papel: R ? 0 : prog(f, a + 14, a + 22, "entrar"),
        moedas: true,
      };
    }
    case "K2": {
      const a = A.caixa;
      return { ...base, entra: easeU(entrada.porta ?? 1, "girar"), rolar: R ? 0 : prog(f, a + 11, a + 26, "girar"), check: R ? 0 : prog(f, a + 26, a + 31, "ponto") };
    }
    default:
      return base;
  }
}

function safe(fn, arg, errors, tag) {
  try {
    const s = fn(arg);
    return typeof s === "string" ? s : "";
  } catch (e) {
    if (errors && !errors.has(tag)) errors.set(tag, String(e && e.message ? e.message : e));
    return "";
  }
}

function windowFull(ctx, art, id, f, errors, shown = null, look = null) {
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
  const R = shown || r;
  return windowSvg(ctx, {
    rect: R,
    local: shown ? { w: r.w, h: r.h } : null,
    radius: shown ? Math.min(48, R.w, R.h) : 48,
    corner: MEMORY[id] || null,
    fill: look?.fill ?? WINDOW_FILL[id].fundo,
    piso: mod?.piso ?? PISO[id],
    layers: specLayers,
    frame: look?.frame ?? frameStyle(BLOCK_OF[id], f),
  });
}

/**
 * Contorno da SILHUETA do bloco (a caixa menos o dente do nó), com o arco r 48
 * no canto de fora: o painel encolhido vira um L claro, irmão do L da marca.
 */
function silhouettePath(pos, I, dw, dh) {
  const sx = Math.sign(I.x - pos.x) || 1;
  const sy = Math.sign(I.y - pos.y) || 1;
  const Wb = Math.abs(I.x - pos.x);
  const Hb = Math.abs(I.y - pos.y);
  const r = Math.min(48, Wb, Hb);
  const P = (x, y) => `${n(pos.x + sx * x)} ${n(pos.y + sy * y)}`;
  const sweep = sx * sy > 0 ? 1 : 0;
  return `M${P(0, r)}A${n(r)} ${n(r)} 0 0 ${sweep} ${P(r, 0)}L${P(Wb, 0)}L${P(Wb, Hb - dh)}L${P(Wb - dw, Hb - dh)}L${P(Wb - dw, Hb)}L${P(0, Hb)}Z`;
}

/** Faixa de u (abertura do bloco) em que a grade de janelas vira a silhueta lisa. */
const SIL = [0.12, 0.3];

/**
 * Um bloco: o PAINEL que o L puxa (revisão 09/10 b). Em voo, as janelas do
 * bloco escalam JUNTAS a partir da dobradiça (o canto de dentro, perto do
 * centro) até o canto do L: cada janela aparece inteira, com moldura e cor,
 * só menor — sem lascas de janela cortada pela borda de uma máscara. O
 * dente vazio do nó escala junto (é papel). O conteúdo que já entrou escala
 * com a sua janela.
 */
/**
 * O bloco em pedaços estáveis: uma string por janela (na ordem de B[b].windows) e,
 * por último, a silhueta. ctxFor(i) devolve o contexto do pedaço i (no quadro
 * inteiro é sempre o mesmo; no login cada pedaço tem o seu).
 */
function blockParts(ctxFor, art, b, f, errors) {
  const ids = B[b].windows;
  const out = new Array(ids.length + 1).fill("");
  const [ga] = T.travel[b].go;
  const [, bb] = T.travel[b].back;
  if (f < ga || f >= bb) return out;
  const u = openOf(b, f);
  if (u <= 0) return out;
  if (u >= 1) {
    ids.forEach((id, i) => (out[i] = windowFull(ctxFor(i), art, id, f, errors)));
    return out;
  }
  const pos = cornerPos(b, f);
  const I = INNER[b];
  const O = B[b].outer;
  const kx = (pos.x - I.x) / (O.x - I.x);
  const ky = (pos.y - I.y) / (O.y - I.y);
  if (kx <= 0.002 || ky <= 0.002) return out;
  // perto da marca (u < 0,3) a grade vira UMA silhueta: as cores das janelas convergem para a do
  // bloco e as linhas internas somem; fica um L claro que entra debaixo do L da marca (na ida, o
  // inverso). Nenhum pedaço de janela sobra ao lado do L.
  const m = prog(u, SIL[0], SIL[1], "mover");
  const fs = frameStyle(b, f);
  ids.forEach((id, i) => {
    const r = W[id];
    const xa = I.x + (r.x - I.x) * kx;
    const xb = I.x + (r.x + r.w - I.x) * kx;
    const ya = I.y + (r.y - I.y) * ky;
    const yb = I.y + (r.y + r.h - I.y) * ky;
    const shown = { x: Math.min(xa, xb), y: Math.min(ya, yb), w: Math.abs(xb - xa), h: Math.abs(yb - ya) };
    if (shown.w < 0.5 || shown.h < 0.5) return;
    let look = null;
    if (m < 1) {
      const fill = mixColor(B[b].fundo, WINDOW_FILL[id].fundo, m);
      look = { fill, frame: { color: mixColor(fill, fs.color, m), width: fs.width } };
    }
    out[i] = windowFull(ctxFor(i), art, id, f, errors, shown, look);
  });
  if (m < 1) out[ids.length] = `<path d="${silhouettePath(pos, I, B[b].dente.w * kx, B[b].dente.h * ky)}" fill="none" stroke="${fs.color}" stroke-width="${n(fs.width)}" stroke-linejoin="miter"/>`;
  return out;
}

/* ------------------------------------------------------------------------ */
/* A rosca, o rastro, o ponto                                                */
/* ------------------------------------------------------------------------ */

const SEGS = DONUT.segments;
const NSEG = SEGS.length;
// fronteiras no meio dos vãos: o anel do pôster = os 5 segmentos com vão 0
const SEG_MIDS = SEGS.map((s, i) => {
  const prev = SEGS[(i + NSEG - 1) % NSEG];
  const next = SEGS[(i + 1) % NSEG];
  let a0 = (prev.to + s.from) / 2;
  if (i === 0) a0 = (prev.to - 360 + s.from) / 2; // pago (186) → chega (−170)
  let a1 = (s.to + next.from) / 2;
  if (i === NSEG - 1) a1 = (s.to + next.from + 360) / 2;
  return [a0, a1];
});

function ringPoster(f) {
  const s = pulse(f, T.breath[0], T.breath[1], 1.04, "mover", T.breath[2]);
  return el("circle", { cx, cy, r: 92, fill: "none", stroke: P.terracota, "stroke-width": 12, opacity: 0.25, transform: tf.scaleAbout(cx, cy, s) });
}

/** Cor do anel do pôster (terracota a 25 % sobre o papel), opaca. */
const ANEL = mixColor(P.papel, P.terracota, 0.25);

/**
 * Estado de cada segmento: { u (inflado 0..1), line (alfa do contorno), gap }
 * e a rotação do conjunto. Ida: infla um por um no horário a partir do anel
 * fino. Volta: no anti-horário, o contorno some primeiro, depois a cor e a
 * espessura convergem para o anel.
 */
function donutState(f) {
  const D = T.donut;
  const R = T.toRing;
  if (f < D.seg[0] || f >= R.sweep[1]) return null;
  if (f < R.start) {
    const segs = SEGS.map((_, i) => {
      const a = D.seg[i];
      const u = prog(f, a, a + D.dur, "entrar");
      return { u, line: prog(f, a + 4, a + D.dur, "entrar"), gap: u, tint: u };
    });
    return { segs, rot: lerp(-24, 0, prog(f, D.turn[0], D.turn[1], "mover")) };
  }
  if (f < R.sweep[0]) {
    // volta, 1º tempo: o contorno some, os vãos fecham e as cores convergem para a cor do
    // anel — a rosca vira UMA faixa lisa (nada solto, nenhum pedaço boiando)
    const k = prog(f, R.start, R.start + R.settle, "mover");
    const line = 1 - prog(f, R.start, R.start + 5, "sair");
    return { segs: SEGS.map(() => ({ u: 1, line, gap: 1 - k, tint: 1 - k })), rot: 0 };
  }
  // 2º tempo: a faixa afina numa varredura anti-horária contínua, colada ao anel
  return { sweep: lin(f, R.sweep[0], R.sweep[1]) };
}

/** A faixa lisa (cor do anel) afinando de 44 para 12 px numa varredura anti-horária. */
function donutSweepSvg(t) {
  const L = 0.5; // fração da varredura que cada ponto leva para afinar
  const A0 = SEG_MIDS[0][0] + 360; // fronteira pago | chega (≈ −172° ≡ 188°)
  const N = 180;
  const outer = [];
  const inner = [];
  for (let i = 0; i <= N; i++) {
    const s = i / N; // 0 = fronteira pago|chega (afina primeiro) → 1 = a mesma fronteira, pelo outro lado
    const a = A0 - 360 * s;
    const u = 1 - prog(t, s * (1 - L), s * (1 - L) + L, "mover");
    const w = lerp(12, 44, u);
    outer.push(polar(92 + w / 2, a));
    inner.push(polar(92 - w / 2, a));
  }
  const pts = (list) => list.map((p) => `${n(p.x)} ${n(p.y)}`).join("L");
  const d = `M${pts(outer)}L${pts(inner.reverse())}Z`;
  return el("path", { d, fill: ANEL });
}

function donutSvg(f, theta) {
  const S = donutState(f);
  if (!S) return ringPoster(f);
  if (S.sweep !== undefined) return donutSweepSvg(S.sweep);
  const { segs, rot } = S;
  const gapAfter = SEGS.map((_, i) => DONUT.gapDeg * Math.max(segs[i].gap, segs[(i + 1) % NSEG].gap));
  const ext = SEGS.map((_, i) => ({ a0: SEG_MIDS[i][0] + gapAfter[(i + NSEG - 1) % NSEG] / 2 + rot, a1: SEG_MIDS[i][1] - gapAfter[i] / 2 + rot }));
  const geo = segs.map((sg) => {
    const width = lerp(12, 44, sg.u);
    return { r0: 92 - width / 2, r1: 92 + width / 2 };
  });
  // pedaços do anel fino (25 %, como no pôster): segmentos ainda não inflados viram UM arco
  let thin = "";
  let base = "";
  let lines = "";
  const flat = segs.every((sg) => sg.u <= 0);
  if (flat) thin = el("path", { d: sectorPath(cx, cy, 86, 98, 0, 360), fill: P.terracota, "fill-opacity": 0.25 });
  else {
    const k = segs.findIndex((sg) => sg.u > 0);
    let run = null;
    const flush = () => {
      if (run) thin += el("path", { d: sectorPath(cx, cy, 86, 98, run.a0, run.a1), fill: P.terracota, "fill-opacity": 0.25 });
      run = null;
    };
    for (let step = 1; step <= NSEG; step++) {
      const i = (k + step) % NSEG;
      if (segs[i].u > 0) {
        flush();
        const d = sectorPath(cx, cy, geo[i].r0, geo[i].r1, ext[i].a0, ext[i].a1);
        base += el("path", { d, fill: mixColor(ANEL, SEGS[i].base, segs[i].tint) });
        if (segs[i].line > 0.002) lines += el("path", { d, fill: "none", stroke: P.carvao, "stroke-width": DONUT_LINE, "stroke-linejoin": "round", "stroke-opacity": segs[i].line < 1 ? +segs[i].line.toFixed(4) : null });
        continue;
      }
      let { a0, a1 } = ext[i];
      if (run) {
        while (a0 < run.a1 - 180) {
          a0 += 360;
          a1 += 360;
        }
        run.a1 = a1;
      } else run = { a0, a1 };
    }
    flush();
  }
  // o rastro existe entre o nascimento da ficha no trilho e o fim da drenagem
  let trail = "";
  if (f >= T.born[1] && f < T.trailBack[1]) {
    SEGS.forEach((s, i) => {
      const t0 = Math.max(ext[i].a0, SEGS[0].from);
      if (theta > t0 + 0.01) {
        const td = sectorPath(cx, cy, geo[i].r0, geo[i].r1, t0, Math.min(ext[i].a1, theta));
        if (td) trail += el("path", { d: td, fill: s.aceso });
      }
    });
  }
  return thin + base + trail + lines;
}

function dotSvg(f) {
  const [i0, i1, i2] = T.inhale;
  let s = 1;
  if (f > i0 && f < i1) s = lerp(1, 0.96, prog(f, i0, i1, "sair"));
  else if (f >= i1 && f < i2) s = lerp(0.96, 1, prog(f, i1, i2, "entrar"));
  s *= 1 + 0.16 * beatOf(f); // batida: +16 % (era +12; revisão c, devolve a energia que os colchetes perderam ao não recuar)
  return el("circle", { cx, cy, r: 44 * s, fill: P.terracota });
}

/**
 * Batida final ("Pessoas no centro"): dois anéis nascem do ponto e se abrem até
 * passar da rosca — um de papel (abre caminho por cima da rosca acesa) e um de
 * carvão a 55 % logo atrás (revisão c: o de papel tem 6 px, era 5). Junto: colchetes incham
 * onde há papel livre, nós e ponto pulsam.
 */
function beatRingSvg(f) {
  const [a, b] = T.beatRing;
  let s = "";
  for (const [lag, color, w, a0] of [[0, P.papel, 6, 1], [3, P.carvao, 2.5, 0.55]]) {
    const u = lin(f, a + lag, b);
    if (u <= 0 || u >= 1) continue;
    const r = lerp(46, 132, prog(u, 0, 1, "entrar"));
    const alpha = a0 * (1 - prog(u, 0.35, 1, "desenhar"));
    s += el("circle", { cx, cy, r, fill: "none", stroke: color, "stroke-width": w, "stroke-opacity": +alpha.toFixed(3) });
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* A ficha do pedido e o rastro                                              */
/* ------------------------------------------------------------------------ */

const TRACK = DONUT.track; // 92
const RAY = DONUT.rays;
const NODE = Object.fromEntries(BLOCKS.map((b) => [b, B[b].node]));
const C3R = W.C3;

/** Saída pelo passe: de dentro de C3 → base → quebra (r 12) → conector → anel 0° → 45°. */
const EXIT_PATH = (() => {
  const xC = C3R.x + C3R.w / 2; // 952
  const pts = joinPoints(
    linePoints({ x: xC, y: C3R.y + C3R.h - 24 }, { x: xC, y: cy - 12 }),
    arcPoints(xC - 12, cy - 12, 12, 0, 90),
    linePoints({ x: xC - 12, y: cy }, { x: cx + TRACK + 12, y: cy }),
    arcPoints(cx + TRACK + 12, cy + 12, 12, -90, -180),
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
const leg = (f, [a, b], from, to, e = "mover") => mix(from, to, prog(f, a, b, e));

const dockR = (f, [a, b]) => lerp(FICHA_R, DOCK_R, prog(f, a, b, "mover"));
const undockR = (f, [a, b]) => lerp(DOCK_R, FICHA_R, prog(f, a, b, "mover"));

/**
 * Estado da ficha em f: { x, y, r?, under: null|"dot"|"c3", inset, dock } ou
 * null. Vive no trilho r 92 e só anda no sentido horário; salta pelo raio até
 * o nó de cada estação; atravessa a Cozinha por baixo de C3.
 */
export function fichaAt(f) {
  const J = T.jump;
  const K = T.back;
  const G = T.ring;
  if (f < T.born[0] || f >= T.dive[1]) return null;
  if (f < T.born[1]) return { ...polar(TRACK * prog(f, T.born[0], T.born[1], "ponto"), -170), under: "dot" };
  if (f < G.a[1]) return { ...ringAt(lerp(-170, -135, prog(f, G.a[0], G.a[1], "mover"))) };
  if (f < K.salao[0]) return { ...leg(f, J.salao, ringAt(RAY.salao), NODE.salao), r: dockR(f, J.salao), dock: f >= ARRIVE.salao ? "salao" : null };
  if (f < G.b[0]) return { ...leg(f, K.salao, NODE.salao, ringAt(RAY.salao)), r: undockR(f, K.salao) };
  if (f < G.b[1]) return { ...ringAt(lerp(-135, -45, prog(f, G.b[0], G.b[1], "mover"))) };
  if (f < T.slide[0]) return { ...leg(f, J.cozinha, ringAt(RAY.cozinha), NODE.cozinha), r: dockR(f, J.cozinha), dock: f >= ARRIVE.cozinha ? "cozinha" : null };
  if (f < T.slide[1]) {
    const u = prog(f, T.slide[0], T.slide[1], "sair");
    const d = 34 * u;
    return { x: NODE.cozinha.x + d / Math.SQRT2, y: NODE.cozinha.y + d / Math.SQRT2, r: DOCK_R, under: "c3", inset: 13 * (1 - u) };
  }
  if (f < T.exit[0]) return null; // escondida dentro de C3
  if (f < T.exit[1]) {
    const p = pointAlong(EXIT_PATH.pts, EXIT_PATH.L * prog(f, T.exit[0], T.exit[1], "mover"));
    return { x: p.x, y: p.y, under: "c3", inset: 0 };
  }
  if (f < K.entrega[0]) return { ...leg(f, J.entrega, ringAt(RAY.entrega), NODE.entrega), r: dockR(f, J.entrega), dock: f >= ARRIVE.entrega ? "entrega" : null };
  if (f < G.c[0]) return { ...leg(f, K.entrega, NODE.entrega, ringAt(RAY.entrega)), r: undockR(f, K.entrega) };
  if (f < G.c[1]) return { ...ringAt(lerp(45, 135, prog(f, G.c[0], G.c[1], "mover"))) };
  if (f < K.caixa[0]) return { ...leg(f, J.caixa, ringAt(RAY.caixa), NODE.caixa), r: dockR(f, J.caixa), dock: f >= ARRIVE.caixa ? "caixa" : null };
  if (f < G.d[0]) return { ...leg(f, K.caixa, NODE.caixa, ringAt(RAY.caixa)), r: undockR(f, K.caixa) };
  if (f < G.d[1]) return { ...ringAt(lerp(135, 186, prog(f, G.d[0], G.d[1], "mover"))) };
  return { ...polar(TRACK * (1 - prog(f, T.dive[0], T.dive[1], "mover")), 186), under: "dot" };
}

/** Ângulo do rastro (até onde a rosca está acesa): só horário na ida. */
export function trailAngle(f) {
  const G = T.ring;
  if (f < G.a[0]) return -170;
  if (f < G.a[1]) return lerp(-170, -135, prog(f, G.a[0], G.a[1], "mover"));
  if (f < G.b[0]) return -135;
  if (f < G.b[1]) return lerp(-135, -45, prog(f, G.b[0], G.b[1], "mover"));
  if (f < T.sweep[0]) return -45;
  if (f < T.exit[1]) {
    const sweep = lerp(-45, 0, prog(f, T.sweep[0], T.sweep[1], "desenhar"));
    const fi = fichaAt(f);
    const onBand = fi && Math.hypot(fi.x - cx, fi.y - cy) <= 104;
    return Math.max(sweep, onBand ? angleOf(fi) : -999);
  }
  if (f < G.c[0]) return 45;
  if (f < G.c[1]) return lerp(45, 135, prog(f, G.c[0], G.c[1], "mover"));
  if (f < G.d[0]) return 135;
  if (f < G.d[1]) return lerp(135, 186, prog(f, G.d[0], G.d[1], "mover"));
  if (f < T.trailBack[0]) return 186;
  if (f < T.trailBack[1]) return lerp(186, -170, prog(f, T.trailBack[0], T.trailBack[1], "desenhar"));
  return -170;
}

function clickScale(b, f) {
  const a = ARRIVE[b];
  return pulse(f, a, a + 4, 1.12, "mover", a + 1.5);
}

/** A ficha: halo de papel, disco terracota-vivo com contorno carvão 2,5 e miolo branco. */
function fichaSvg(ctx, fi, f) {
  const s = fi.dock ? clickScale(fi.dock, f) : 1;
  const r = (fi.r ?? FICHA_R) * s;
  const body =
    el("circle", { cx: fi.x, cy: fi.y, r: r + HALO, fill: P.papel }) +
    el("circle", { cx: fi.x, cy: fi.y, r, fill: P.terracota500, ...strokeAttrs(2.5) }) +
    el("circle", { cx: fi.x, cy: fi.y, r: 0.34 * r, fill: P.branco });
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

const CONN_INK = inkOver(0.4);
const NODE_INK = inkOver(0.55);

function nodeSvg(b, f) {
  const inA = T.nodeIn[b];
  const outA = T.nodeOut[b];
  let s = prog(f, inA, inA + 6, "ponto");
  if (f >= outA) s *= 1 - prog(f, outA, outA + 5, "sair");
  if (s <= 0) return "";
  const done = T.done[b];
  const rearm = T.rearm[b];
  // "feito": um ponto sálvia nasce no miolo branco (o pedido passou por aqui) — quatro discos
  // sálvia cheios liam como checklist no clímax
  const feito = prog(f, done, done + 6, "ponto") * (1 - prog(f, rearm, rearm + 5, "sair"));
  s *= clickScale(b, f) * pulse(f, done, done + 5, 1.08, "mover") * (1 + 0.2 * beatOf(f));
  const p = NODE[b];
  let out = el("circle", { cx: p.x, cy: p.y, r: NODE_R * s, fill: P.branco, ...strokeAttrs() });
  if (feito > 0.001) out += el("circle", { cx: p.x, cy: p.y, r: DONE_R * s * feito, fill: P.salvia, stroke: P.carvao, "stroke-width": STROKE.detalhe });
  return out;
}

/** Anel fino que se abre do nó no clique: a chegada fica legível no painel e no celular. */
function rippleSvg(b, f) {
  const a = ARRIVE[b];
  const u = lin(f, a + 1, a + 14);
  if (u <= 0 || u >= 1) return "";
  const r = NODE_R + 20 * prog(u, 0, 1, "entrar");
  const alpha = 0.55 * (1 - prog(u, 0, 1, "desenhar"));
  return el("circle", { cx: NODE[b].x, cy: NODE[b].y, r, fill: "none", stroke: P.carvao, "stroke-width": 1.75, "stroke-opacity": +alpha.toFixed(3) });
}

function raySvg(b, f) {
  const a = T.rayIn[b];
  const o = T.rayOut[b];
  const p0 = NODE[b];
  const p1 = polar(98, RAY[b]);
  const d = `M${n(p0.x)} ${n(p0.y)}L${n(p1.x)} ${n(p1.y)}`;
  const at = { stroke: CONN_INK, "stroke-width": STROKE.conector };
  if (f < o) return strokeReveal(d, prog(f, a, a + 9, "desenhar"), "start", at);
  return strokeReveal(d, 1 - prog(f, o, o + 6, "desenhar"), "end", at); // apaga do nó para o anel
}

function ringNodesSvg(f) {
  let s = "";
  for (const [k, a] of Object.entries(T.ringNodes)) {
    let sc = prog(f, a, a + 5, "ponto");
    const o = T.ringNodesOut[k];
    if (f >= o) sc *= 1 - prog(f, o, o + 5, "sair");
    if (sc <= 0) continue;
    sc *= 1 + 0.5 * beatOf(f); // batida: +50 % (era +35; revisão c)
    const p = polar(DONUT.rOuter, +k);
    s += el("circle", { cx: p.x, cy: p.y, r: DONUT.ringNodeR * sc, fill: P.branco, stroke: NODE_INK, "stroke-width": STROKE.conector });
  }
  return s;
}

const PRONTO_D = `M${cx + DONUT.rOuter} ${cy}L${C3R.x + C3R.w / 2} ${cy}L${C3R.x + C3R.w / 2} ${C3R.y + C3R.h}`;
const PRONTO_Q = { x: C3R.x + C3R.w / 2, y: cy };

function prontoSvg(f) {
  const at = { stroke: CONN_INK, "stroke-width": STROKE.conector };
  const { draw, erase } = T.pronto;
  if (f < erase[0]) return strokeReveal(PRONTO_D, prog(f, draw[0], draw[1], "desenhar"), "start", at);
  return strokeReveal(PRONTO_D, 1 - prog(f, erase[0], erase[1], "desenhar"), "end", at); // apaga da rosca para C3
}

function prontoNodeSvg(f) {
  let sc = prog(f, T.pronto.node, T.pronto.node + 5, "ponto");
  const o = T.pronto.nodeOut;
  if (f >= o) sc *= 1 - prog(f, o, o + 4, "sair");
  if (sc <= 0) return "";
  return el("circle", { cx: PRONTO_Q.x, cy: PRONTO_Q.y, r: 6 * sc, fill: P.marfim, stroke: NODE_INK, "stroke-width": STROKE.conector });
}

// (a ponta livre da Cozinha saiu na revisão 09/10 b: o cacho respira e o pausar do celular baixo
// não esconde nada que mexe)
const FREE_ENDS = [
  { id: "s2", a: { x: 664, y: 362 }, b: { x: 664, y: 322 } },
  { id: "e4", a: { x: 856, y: 986 }, b: { x: 856, y: 1022 } },
];

function freeEndsSvg(f) {
  let s = "";
  for (const e of FREE_ENDS) {
    const [draw, dotOut] = T.freeEnds[e.id];
    const d = `M${e.a.x} ${e.a.y}L${e.b.x} ${e.b.y}`;
    const lineOut = dotOut + 5;
    const p = f < lineOut ? prog(f, draw, draw + 9, "desenhar") : 1 - prog(f, lineOut, lineOut + 6, "sair");
    s += strokeReveal(d, p, "start", { stroke: CONN_INK, "stroke-width": STROKE.conector });
    let sc = prog(f, draw + 9, draw + 14, "ponto");
    if (f >= dotOut) sc *= 1 - prog(f, dotOut, dotOut + 5, "sair");
    if (sc > 0) s += el("circle", { cx: e.b.x, cy: e.b.y, r: 6.5 * sc, fill: P.mostarda, stroke: NODE_INK, "stroke-width": STROKE.conector });
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* Decoração: a constelação (pôster ↔ periferia do cacho)                    */
/* ------------------------------------------------------------------------ */

/**
 * Cada peça: p0 = onde orbita a marca no pôster (null = não está no pôster:
 * cresce pelo eixo longo com o cacho montado), p1 = onde mora no cacho, b =
 * o bloco com quem viaja (mesma curva do L), drift = [dx, dy, voltas] no
 * repouso. Tipos: sq (quadrado chapado), hollow (quadrado vazado branco),
 * bar (barra + tampa), hatch (código de barras), chev (▷▷, Recebe → Conecta).
 */
const CHIPS = [
  // a hachura fica colada à janela LOGO ABAIXO da ponta do colchete do Salão (y 458): o colchete
  // engorda para fora na batida e no eco e não pode passar por cima dela (era y 434)
  { id: "hatch", kind: "hatch", b: "salao", p0: { x: 540, y: 470, w: 27, h: 90 }, p1: { x: 301, y: 464, w: 27, h: 90 } },
  { id: "carvao", kind: "sq", b: "salao", p0: { x: 500, y: 584, w: 18, h: 18 }, p1: { x: 271, y: 548, w: 18, h: 18 }, fill: P.carvao, drift: [-3, 4, 2] },
  // a barra fica à direita da marca no pôster, com o topo na linha da base dos L (y 786, a mesma
  // do chão da dupla da esquerda), e desce com a Entrega passando por BAIXO do braço do L
  { id: "barra", kind: "bar", b: "entrega", p0: { x: 924, y: 786, w: 96, h: 22 }, p1: { x: 1096, y: 1030, w: 96, h: 22 }, fill: P.terracota200, cap: P.terracota, capAt: "end" },
  { id: "chev", kind: "chev", p1: { x: 724, y: 386, w: 72, h: 26 }, fill: P.terracota200 },
  // a aba sálvia assenta na base da Cozinha (y 602) e o resto da coluna direita desce com ela
  { id: "salvia", kind: "bar", b: "cozinha", p0: { x: 954, y: 420, w: 27, h: 104 }, p1: { x: 1192, y: 498, w: 27, h: 104 }, fill: P.salvia, cap: P.salvia800, capAt: "end", vertical: true },
  { id: "mostarda", kind: "sq", b: "entrega", p0: { x: 966, y: 606, w: 34, h: 34 }, p1: { x: 1226, y: 636, w: 34, h: 34 }, fill: P.mostarda, drift: [0, -5, 1] },
  { id: "vazado", kind: "hollow", b: "entrega", p0: { x: 1018, y: 650, w: 20, h: 20 }, p1: { x: 1278, y: 690, w: 20, h: 20 }, drift: [4, 3, 3] },
];

const mixRect = (a, b, t) => (t <= 0 ? a : t >= 1 ? b : { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t), w: lerp(a.w, b.w, t), h: lerp(a.h, b.h, t) });
const rectEl = (r, fill, extra = {}) => el("rect", { x: r.x, y: r.y, width: r.w, height: r.h, fill, stroke: NODE_INK, "stroke-width": STROKE.janela, ...extra });

function chipBody(c, r, f) {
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
      const capL = v ? r.w : r.h; // tampa quadrada
      const body = v ? { x: r.x, y: r.y, w: r.w, h: Math.max(0, r.h - capL) } : { x: r.x, y: r.y, w: Math.max(0, r.w - capL), h: r.h };
      const cap = v ? { x: r.x, y: r.y + r.h - capL, w: r.w, h: capL } : { x: r.x + r.w - capL, y: r.y, w: capL, h: r.h };
      return (body.w > 0.5 && body.h > 0.5 ? rectEl(body, c.fill) : "") + rectEl(cap, c.cap);
    }
    case "chev": {
      let s = rectEl(r, c.fill);
      const off = lin(f, T.chevOff, T.chevOff + 5);
      const lit = T.chev.map((a) => lin(f, a, a + 5) * (1 - off));
      [r.x + 20, r.x + 36].forEach((x, i) => {
        const y = r.y + r.h / 2;
        s += el("path", { d: `M${n(x)} ${n(y - 7)}L${n(x + 11)} ${n(y)}L${n(x)} ${n(y + 7)}L${n(x + 4)} ${n(y)}Z`, fill: mixColor(P.branco, P.mostarda, lit[i]), stroke: P.carvao, "stroke-width": STROKE.detalhe, "stroke-linejoin": "round" });
      });
      return s;
    }
    default:
      return "";
  }
}

/** Uma peça da constelação (cada uma é uma camada estável no login). */
function chipSvg(ctx, c, f) {
  if (c.p0) {
    let r = mixRect(c.p0, c.p1, openOf(c.b, f));
    if (c.drift && f > T.drift[0] && f < T.drift[1]) {
      const [dx, dy, k] = c.drift;
      r = { ...r, x: r.x + wave(f, T.drift[0], T.drift[1], dx, k), y: r.y + wave(f, T.drift[0], T.drift[1], dy, k) };
    }
    return chipBody(c, r, f);
  }
  // peça que só existe com o cacho montado: cresce e encolhe pelo eixo longo, presa à borda
  const [a, z] = [T.chips.in, T.chips.out];
  const p = f < z[0] ? prog(f, a[0], a[1], "entrar") : 1 - prog(f, z[0], z[1], "sair");
  if (p <= 0) return "";
  const r = c.p1;
  const clip = c.vertical ? { x: r.x - 2, y: r.y - 2, w: r.w + 4, h: r.h * p + 2 } : { x: r.x - 2, y: r.y - 2, w: r.w * p + 2, h: r.h + 4 };
  return `<g clip-path="${ctx.clipRect(clip)}">${chipBody(c, r, f)}</g>`;
}

/* ------------------------------------------------------------------------ */
/* Figurantes e linhas de chão                                               */
/* ------------------------------------------------------------------------ */

/**
 * Duas linhas de chão (revisão 09/10 b), cada uma presa ao desenho:
 *   centro  a dupla do pôster, à esquerda da marca, no chão da base dos L (y 786). Com o cacho
 *           montado ela desliza 152 px para a esquerda JUNTO com o canto do Caixa (a mesma curva
 *           do L) e fica ao lado do balcão K1 — inteira em todo recorte do celular.
 *   dir     a cliente com a criança, no prolongamento da base do cacho (y 986 = base do mapa).
 */
const GROUNDS = {
  centro: { d: "M466 786H612", y: 786 },
  dir: { d: "M1250 986H1336", y: 986 },
};
const DUO_DX = LAYOUT_FINAL.blocks.caixa.outer.x - cornerOuterInMark("bl").x; // −152
const FIG_GROUND = { cadeirante: 786, gerente: 786, cliente: 986, crianca: 986 };
const FIG_ORDER = ["gerente", "cadeirante", "cliente", "crianca"];
const DUO = new Set(["gerente", "cadeirante"]);

/**
 * Os figurantes em quatro pedaços estáveis, na ordem de desenho: a dupla do pôster
 * (com o chão dela, andando com o canto do Caixa), o chão da direita, a cliente e a
 * criança. ctxFor(0) é o contexto da dupla, ctxFor(2) e ctxFor(3) os das outras duas.
 */
function figurantesParts(ctxFor, art, f, errors) {
  let duo = el("path", { d: GROUNDS.centro.d, fill: "none", stroke: NODE_INK, "stroke-width": STROKE.janela });
  const out = ["", "", "", ""];
  {
    const [g0, g1, g2, g3] = T.grounds.dir;
    const p = f < g2 ? prog(f, g0, g1, "desenhar") : 1 - prog(f, g2, g3, "sair");
    out[1] = strokeReveal(GROUNDS.dir.d, p, "center", { stroke: NODE_INK, "stroke-width": STROKE.janela });
  }
  const [r0, r1, r2, r3] = T.raise;
  const beat = prog(f, r0, r1, "entrar") * (1 - prog(f, r2, r3, "mover"));
  const wave2 = prog(f, r0 + 2, r1 + 2, "entrar") * (1 - prog(f, r2 + 1, r3 + 1, "mover"));
  // no ENTREGUE, depois do pino e do aviso no celular, a cliente levanta a sacola e a criança pula
  const [b0, b1, b2, b3] = T.bag;
  const bag = prog(f, b0, b1, "entrar") * (1 - prog(f, b2, b3, "mover"));
  const hop = lin(f, b0 + 4, b0 + 13);
  const estado = { f, t: f / FPS, gerente: { ergue: beat }, cadeirante: { acena: wave2 }, cliente: { ergue: bag }, crianca: { pulo: hop > 0 && hop < 1 ? hop : 0 }, clienteCaixa: { ergue: 0 } };
  for (const id of FIG_ORDER) {
    let p = 1;
    if (T.figs[id]) {
      const [inn, end] = T.figs[id];
      p = f < end ? prog(f, inn, inn + 12, "entrar") : 1 - prog(f, end, end + 8, "sair");
    }
    if (p <= 0) continue;
    const svg = safe((e) => art.figurantes.render(id, e), estado, errors, `figurantes.${id}`);
    if (!svg) continue;
    const slot = DUO.has(id) ? 0 : id === "cliente" ? 2 : 3;
    const dy = (1 - p) * 116;
    const body = dy ? `<g transform="translate(0 ${n(dy)})">${svg}</g>` : svg;
    const one = p < 1 ? `<g clip-path="${ctxFor(slot).clipRect({ x: 0, y: 0, w: 1440, h: FIG_GROUND[id] + 1.2 })}">${body}</g>` : body;
    if (slot === 0) duo += one;
    else out[slot] += one;
  }
  // a dupla anda com o canto do Caixa (a mesma curva do L): abre caminho para o painel
  const dx = DUO_DX * openOf("caixa", f);
  out[0] = Math.abs(dx) > 0.01 ? `<g transform="translate(${n(dx)} 0)">${duo}</g>` : duo;
  return out;
}

/* ------------------------------------------------------------------------ */
/* O quadro                                                                  */
/* ------------------------------------------------------------------------ */

/**
 * As camadas do quadro, na ordem de desenho. Cada chave é um pedaço que existe em
 * todo quadro (vazio quando não há nada): o login ao vivo monta um `<g>` por chave
 * uma vez só e, a cada quadro, troca só os pedaços que mudaram.
 */
const FIG_KEYS = ["fig.dupla", "fig.chao", "fig.cliente", "fig.crianca"];
export const LAYER_KEYS = Object.freeze([
  // 1. raios, conector do pronto, pontas livres (por baixo de tudo: as janelas cobrem)
  ...BLOCKS.map((b) => `raio.${b}`),
  "pronto",
  "pontas",
  // 2. os painéis (janelas e cenas), bloco a bloco: cada janela e a silhueta do bloco
  ...BLOCKS.flatMap((b) => [...B[b].windows.map((id) => `janela.${id}`), `silhueta.${b}`]),
  // 3. decoração
  ...CHIPS.map((c) => `peca.${c.id}`),
  // 4. anéis do clique e nós de porta — POR BAIXO dos L
  ...BLOCKS.map((b) => `clique.${b}`),
  ...BLOCKS.map((b) => `no.${b}`),
  // 5. cantos da marca / colchetes
  ...BLOCKS.map((b) => `canto.${b}`),
  // 6. rosca (ou anel) com rastro; 7. ficha sob o ponto, ponto, anel da batida
  "rosca",
  "ficha.sob",
  "ponto",
  "batida",
  // 8. nós da borda da rosca e do pronto; 9. ficha; 10. figurantes e chãos
  "nos.borda",
  "no.pronto",
  "ficha",
  ...FIG_KEYS,
]);
const KEY_INDEX = new Map(LAYER_KEYS.map((k, i) => [k, i]));

/**
 * isolate (só para medir; o filme não usa): "cantos" desenha só os L/colchetes,
 * "sem-cantos" desenha tudo menos eles (review/colchetes.mjs mede a tinta debaixo dos L).
 */
export function buildFilm({ art, raw = false, isolate = null }) {
  const errors = new Map();
  const REST = isolate !== "cantos";
  const CORNERS = isolate !== "sem-cantos";
  /**
   * layers(f, ctxFor) → uma string por chave de LAYER_KEYS. ctxFor(i) devolve o
   * contexto de recortes da camada i: draw() passa sempre o mesmo (o quadro inteiro
   * sai byte a byte igual ao de antes), o login passa um por camada.
   */
  function layers(f, ctxFor) {
    // o fim do laço é o pôster (q 468–479 ≡ q 0–13); raw desliga o atalho para provar
    // que o filme chega ao pôster sozinho (validate.mjs compara os dois)
    if (!raw && f >= T.still) f = 0;
    const out = new Array(LAYER_KEYS.length).fill("");
    const at = (k) => KEY_INDEX.get(k);
    const ctxAt = (k) => ctxFor(at(k));
    const theta = trailAngle(f);
    const fi = fichaAt(f);
    if (REST) {
      for (const b of BLOCKS) out[at(`raio.${b}`)] = raySvg(b, f);
      out[at("pronto")] = prontoSvg(f);
      out[at("pontas")] = freeEndsSvg(f);
      for (const b of BLOCKS) {
        const keys = [...B[b].windows.map((id) => `janela.${id}`), `silhueta.${b}`];
        blockParts((i) => ctxAt(keys[i]), art, b, f, errors).forEach((s, i) => (out[at(keys[i])] = s));
      }
      for (const c of CHIPS) out[at(`peca.${c.id}`)] = chipSvg(ctxAt(`peca.${c.id}`), c, f);
      for (const b of BLOCKS) out[at(`clique.${b}`)] = rippleSvg(b, f);
      for (const b of BLOCKS) out[at(`no.${b}`)] = nodeSvg(b, f);
    }
    if (CORNERS) for (const b of BLOCKS) out[at(`canto.${b}`)] = cornerSvg(b, f);
    if (!REST) return out;
    out[at("rosca")] = donutSvg(f, theta);
    if (fi && fi.under === "dot") out[at("ficha.sob")] = fichaSvg(ctxAt("ficha.sob"), fi, f);
    out[at("ponto")] = dotSvg(f);
    out[at("batida")] = beatRingSvg(f);
    out[at("nos.borda")] = ringNodesSvg(f);
    out[at("no.pronto")] = prontoNodeSvg(f);
    if (fi && fi.under !== "dot") out[at("ficha")] = fichaSvg(ctxAt("ficha"), fi, f);
    figurantesParts((i) => ctxAt(FIG_KEYS[i]), art, f, errors).forEach((s, i) => (out[at(FIG_KEYS[i])] = s));
    return out;
  }
  function draw(f, ctx) {
    return layers(f, () => ctx).join("");
  }
  return { duration: DURATION, frames: TOTAL, draw, layers, LAYER_KEYS, errors, CUES: T, SCENES };
}

/** Compatibilidade com quem importava o score: mesmo contrato. */
export const buildScore = buildFilm;

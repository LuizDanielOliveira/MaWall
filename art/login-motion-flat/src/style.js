/**
 * Tokens do motion chapado do login (Restaurant OS) — fonte única para quem
 * desenha, anima e renderiza. A gramática e o porquê de cada valor estão em
 * ../01-estilo.md (seções 1, 2 e 3). Unidade: px do MASTER quadrado 1440×1440.
 *
 * ESM puro, sem dependências: roda no Node (renderizador, provas) e no
 * navegador (cena SVG/Canvas capturada quadro a quadro por CDP).
 */

/* ------------------------------------------------------------------------ */
/* Quadro                                                                    */
/* ------------------------------------------------------------------------ */

export const FRAME = Object.freeze({
  size: 1440, // master quadrado; o login usa object-fit: cover
  fps: 30, // orçamento do encoder: <=30 fps cabe em 2 MB no desktop
  seconds: 16, // src/film.js (revisão 09/10): 16 s = 480 quadros; loop sem corte (q480 ≡ q0). O storyboard 03 previa 17 s
  get frames() {
    return Math.round(this.fps * this.seconds);
  },
  // celular: largura inteira 1440 × 960 a partir de y 8 (o formato do encode-login-motion.mjs,
  // com --crop-y 8). Revisão 09/10 b: o recorte é o mesmo, mas o ENQUADRAMENTO passa a ser uma
  // regra (src/mobile-boxes.mjs): a borda de baixo da faixa mostra a linha y 830 do master em
  // qualquer largura, então a marca, a rosca e os nós de baixo nunca são cortados (no center 58 %
  // a faixa de 240 px cortava a marca e escondia ENTREGUE e PAGO). CSS: object-position:
  // 50% calc(<altura da faixa> - 57.08vw).
  mobileCrop: Object.freeze({ x: 0, y: 8, w: 1440, h: 960 }),
  mobile: Object.freeze({
    crop: Object.freeze({ x: 0, y: 8, w: 1440, h: 960 }),
    bottom: 830, // linha do master na borda de baixo da faixa (a marca termina em 786, os nós em 811)
  }),
});

/* ------------------------------------------------------------------------ */
/* Cor                                                                       */
/* ------------------------------------------------------------------------ */

/** Paleta completa. Nada fora daqui entra no quadro. */
export const PALETTE = Object.freeze({
  // fundo e neutros
  papel: "#fbf9f5", // fundo do quadro inteiro (= --auth-paper do login)
  marfim: "#f3efe7", // janelas grandes neutras, chão das cenas
  pedra: "#e8e2d6", // base apagada de segmento, tampos, detalhes neutros
  branco: "#ffffff", // preenchimento de objeto (prato, papel, dólmã, tela)

  // traço e escuros (o "marinho" da referência vira carvão)
  carvao: "#211b1c", // TODO traço; cabelo, pneus, tela apagada, sombra chapada

  // terracota — a marca; família principal
  terracota900: "#933116", // escuro: avental, bag térmica, cabelo, ponta de barra
  terracota: "#c33c18", // PRINCIPAL: marca, segmento aceso do salão, foco
  terracota500: "#e4502a", // vivo: o PEDIDO (ficha que viaja) e o "pronto"
  terracota200: "#f3d2c4", // claro: fundo de janela, pele, segmento apagado
  terracota100: "#f9e6dd", // névoa: fundo de janela grande do salão

  // sálvia — o frio que dá respiro ao quente
  salvia800: "#46604a", // escura: segmento "pago", base/chão, folhagem
  salvia: "#8aa57f", // média: roupa, plantas, mapa (quarteirão), segmento "entregue"
  salvia200: "#d6e3cc", // clara: fundo de janela, mapa (rua), apoio
  salvia100: "#e9f0e1", // névoa: fundo de janela grande da entrega

  // mostarda — o acento claro (o amarelo da referência, aquecido)
  mostarda: "#e9b23a", // média: cozinha, chama, capacete, segmento "cozinha"
  mostarda200: "#f6e3b0", // clara: fundo de janela, papel de nota, luz
  mostarda100: "#fbf0d4", // névoa: fundo de janela grande da cozinha
});

/** Traço com transparência: sempre carvão, nunca outra cor. */
export const INK_ALPHA = Object.freeze({
  contorno: 1, // ícones, pessoas, objetos
  janela: 0.55, // moldura de janela (sobre papel ≈ #8b8685)
  conector: 0.4, // linhas finas entre janelas e rosca (sobre papel ≈ #a6a2a0)
  texto: 0.3, // barras que representam texto (nunca texto legível)
});

/** Cor de cada estação (fundo de janela + cor forte) e do centro. */
export const STATIONS = Object.freeze({
  salao: Object.freeze({
    canto: "tl", // canto superior-esquerdo da marca (opacidade 1)
    fundo: PALETTE.terracota100,
    forte: PALETTE.terracota,
    apoio: PALETTE.terracota200,
  }),
  cozinha: Object.freeze({
    canto: "tr", // superior-direito (opacidade .72)
    fundo: PALETTE.mostarda100,
    forte: PALETTE.mostarda,
    apoio: PALETTE.mostarda200,
  }),
  entrega: Object.freeze({
    canto: "br", // inferior-direito (opacidade 1)
    fundo: PALETTE.salvia100,
    forte: PALETTE.salvia,
    apoio: PALETTE.salvia200,
  }),
  caixa: Object.freeze({
    canto: "bl", // inferior-esquerdo (opacidade .72)
    fundo: PALETTE.branco,
    forte: PALETTE.salvia800,
    apoio: PALETTE.pedra,
  }),
});

/** Peles e cabelos dos bonequinhos (estilizados, como na referência). */
export const PEOPLE_COLORS = Object.freeze({
  pele: [PALETTE.terracota200, PALETTE.mostarda, PALETTE.terracota900, PALETTE.salvia],
  cabelo: [PALETTE.carvao, PALETTE.terracota900, PALETTE.salvia800, PALETTE.mostarda],
});

/* ------------------------------------------------------------------------ */
/* Traço, cantos, grade                                                      */
/* ------------------------------------------------------------------------ */

/**
 * Espessura em px do master 1440. A referência mede ~1,5 px (ícone) e ~1 px
 * (janela/conector) num quadro de 1440 de largura; aqui vai um pouco mais
 * grosso porque o vídeo é reduzido (1440 → ~950 px num notebook) e comprimido.
 */
export const STROKE = Object.freeze({
  contorno: 2.25, // ícone, pessoa, objeto — carvão 100 %, cap/join redondos
  detalhe: 1.5, // linhas internas (contorno paralelo), hachura, vapor
  janela: 1.75, // moldura de janela — carvão 55 %, cap butt / join miter
  conector: 1.5, // conector — carvão 40 %
  colchete: 9, // o "L" terracota que a janela-estação herda da marca (0,25u)
});

export const RADIUS = Object.freeze({
  janela: 0, // janelas e ladrilhos são retos (a referência é toda reta)
  cantoMemoria: 48, // SÓ o canto externo do bloco-estação = raio externo do L da marca (6 u × 8 px)
  tela: 8, // telas de KDS, celular, maquininha
  barra: 0, // barras decorativas
  objeto: 4, // cantos pequenos de objetos (bandeja, sacola, nota)
});

/** Grade modular: u = 36 px (40 colunas). Janelas de 3u a 10u; snap em u/2. */
export const GRID = Object.freeze({
  m: 48, // módulo da grade-logo do storyboard final (layout-final.mjs); u fica para barras/ícones
  u: 36,
  half: 18,
  columns: 40,
  window: Object.freeze({ min: 3, max: 10 }), // em u
  tile: 2, // ladrilho de ícone = 2u (72 px); ícone ocupa 64 % do ladrilho
  iconFill: 0.64,
  groundBand: 0.16, // faixa de chão = 16 % da altura da janela
});

/* ------------------------------------------------------------------------ */
/* Composição: zonas calmas, faixa sempre visível, layout-base               */
/* ------------------------------------------------------------------------ */

/**
 * Retângulos do master que o HTML do login cobre (medidos para 1440×900 e
 * 1920×1080 com o CSS atual). Ali: só papel, no máximo barra decorativa parada.
 */
export const CALM_ZONES = Object.freeze({
  marca: Object.freeze({ x: 0, y: 0, w: 420, h: 250 }), // marca + "Restaurant OS"
  pausa: Object.freeze({ x: 1280, y: 0, w: 160, h: 250 }), // botão 44 px
  texto: Object.freeze({ x: 0, y: 980, w: 800, h: 460 }), // título + texto (max 440 px)
});

/** Faixa que aparece em qualquer tela até 21:9 (o cover corta topo/base). */
export const ALWAYS_VISIBLE = Object.freeze({ x: 190, y: 290, w: 1120, h: 910 });

/**
 * Layout do ESBOÇO 00 (prancha-tokens.mjs). O centro continua valendo; as
 * janelas estão SUPERADAS pela grade-logo de src/layout-final.mjs (m = 48).
 */
export const LAYOUT = Object.freeze({
  centro: Object.freeze({ x: 760, y: 650 }), // marca, anel e rosca moram aqui
  janelas: Object.freeze({
    salao: Object.freeze({ x: 330, y: 290, w: 300, h: 260 }),
    cozinha: Object.freeze({ x: 900, y: 270, w: 324, h: 288 }),
    entrega: Object.freeze({ x: 906, y: 756, w: 360, h: 306 }),
    caixa: Object.freeze({ x: 402, y: 768, w: 252, h: 198 }),
  }),
});

/* ------------------------------------------------------------------------ */
/* A marca (RestaurantOsMark, viewBox 48) — paths exatos                     */
/* ------------------------------------------------------------------------ */

export const MARK = Object.freeze({
  viewBox: 48,
  scale: 8, // 1 unidade = 8 px → desenho de 272 px (unid. 7–41) e anel r 92 no master
  color: PALETTE.terracota,
  corners: Object.freeze({
    tl: Object.freeze({ d: "M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z", opacity: 1 }),
    tr: Object.freeze({ d: "M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z", opacity: 0.72 }),
    br: Object.freeze({ d: "M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z", opacity: 1 }),
    bl: Object.freeze({ d: "M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z", opacity: 0.72 }),
  }),
  dot: Object.freeze({ cx: 24, cy: 24, r: 5.5, opacity: 1 }),
  ring: Object.freeze({ cx: 24, cy: 24, r: 11.5, strokeWidth: 1.5, opacity: 0.25 }),
});

/* ------------------------------------------------------------------------ */
/* A rosca do centro (o anel crescido)                                       */
/* ------------------------------------------------------------------------ */

/**
 * Ângulos em graus, 0° = leste, sentido horário (y para baixo, como no SVG).
 * Cada segmento aponta para a sua estação; o pedido percorre na ordem abaixo.
 */
export const RING = Object.freeze({
  // 03-storyboard-final: a rosca é o anel da marca (r 92) que SÓ engorda, sem mudar de raio
  rMid: 92, // = MARK.ring.r × MARK.scale; também é o trilho da ficha
  rOuter: 114,
  rInner: 70, // razão 0,61; 26 px de papel entre o ponto (r 44) e a rosca
  gapDeg: 4,
  pedidoR: 11, // a ficha do pedido (círculo terracota-vivo com contorno)
  segments: Object.freeze([
    { id: "chega", estacao: "salao", from: -170, to: -100, base: PALETTE.terracota100, aceso: PALETTE.terracota },
    { id: "cozinha", estacao: "cozinha", from: -96, to: -16, base: PALETTE.mostarda100, aceso: PALETTE.mostarda },
    // aceso = terracota900 (revisão 09/10 b). O branco da rodada anterior era MAIS CLARO que o
    // apagado (terracota200): a barra de progresso invertia justo no passe e o segmento lia como
    // um buraco na rosca. Aceso sempre mais forte que apagado; é o segmento curto (40°), um acento
    // escuro entre a mostarda e a sálvia. Nunca terracota500: o vivo é exclusivo do pedido.
    { id: "pronto", estacao: "cozinha", from: -12, to: 28, base: PALETTE.terracota200, aceso: PALETTE.terracota900 },
    { id: "entregue", estacao: "entrega", from: 32, to: 112, base: PALETTE.salvia100, aceso: PALETTE.salvia },
    { id: "pago", estacao: "caixa", from: 116, to: 186, base: PALETTE.pedra, aceso: PALETTE.salvia800 },
  ]),
});

/* ------------------------------------------------------------------------ */
/* Bonequinhos                                                               */
/* ------------------------------------------------------------------------ */

/** Proporções em "cabeças" (H = diâmetro da cabeça). */
export const FIGURE = Object.freeze({
  heads: 8, // altura total em pé
  neck: 0.25,
  torso: 2.6,
  legs: 3.9,
  shoulder: 1.5,
  hip: 1.3,
  ankle: 1.1,
  // revisão 09/10 b: membros e tronco mais cheios (a silhueta de Mioe é robusta; 0,42 lia magro e duro)
  arm: Object.freeze({ width: 0.52, length: 3.2 }),
  torsoWidth: 1.15, // tronco em trapézio 15 % mais largo
  mitten: Object.freeze({ w: 0.55, h: 0.45 }),
  foot: Object.freeze({ w: 0.9, h: 0.25 }),
  // px no master: figurante ≈ 105 px de altura (a referência mede ~107 a 1440)
  H: Object.freeze({ figurante: 13, cena: 22, busto: 44 }),
});

/* ------------------------------------------------------------------------ */
/* Decoração                                                                 */
/* ------------------------------------------------------------------------ */

export const DECOR = Object.freeze({
  // barras soltas: retângulos chapados com moldura de janela, em módulos de u/2
  sizes: Object.freeze([
    [1, 1], [1.5, 1], [2, 0.5], [3, 0.75], [4, 0.75], [5, 0.75], [0.75, 2.5],
  ]), // em u
  hatch: Object.freeze({ line: 1.5, gap: 3.5 }), // bloco "código de barras"
  perComposition: Object.freeze({ min: 8, max: 14 }),
  drift: 6, // px de deriva lenta durante o repouso
});

/* ------------------------------------------------------------------------ */
/* Movimento                                                                 */
/* ------------------------------------------------------------------------ */

/** Curvas (cubic-bezier) — nomes pelo papel, não pela matemática. */
export const EASE_CURVES = Object.freeze({
  entrar: [0.16, 1, 0.3, 1], // entradas, janelas abrindo, barras crescendo (expo-out)
  sair: [0.7, 0, 0.84, 0], // saídas e recolhimentos (expo-in, curto)
  mover: [0.65, 0, 0.35, 1], // reenquadrar o grupo, viagens longas (in-out cúbica)
  desenhar: [0.33, 0, 0.2, 1], // linha se desenhando, arco acendendo
  girar: [0.76, 0, 0.24, 1], // ladrilho que rola (cubo chapado), troca de face
  ponto: [0.34, 1.4, 0.64, 1], // SÓ pontos/nós r<12 px: overshoot ~4 %
  linear: [0, 0, 1, 1], // esteira, rodas, vapor em laço
});

/** Durações-padrão em segundos (converta com toFrames). */
export const DUR = Object.freeze({
  ladrilho: 0.35,
  janela: 0.5,
  conteudo: 0.4, // um objeto entrando dentro da janela
  linha: 0.45,
  ponto: 0.18,
  arco: 0.35, // um segmento da rosca acendendo
  rolar: 0.5, // cubo/troca de face
  reenquadrar: 1.2,
  morph: 0.4,
  saida: 0.3,
  respiroMin: 1.2, // repouso mínimo de uma composição montada
});

export const STAGGER = Object.freeze({
  ladrilho: 0.04,
  janela: 0.22,
  conteudo: 0.08,
  segmento: 0.08,
  barra: 0.05,
});

/** Regras de simultaneidade (ver 01-estilo.md §2.6). */
export const MOTION_RULES = Object.freeze({
  heroAtOnce: 1, // uma ação principal por vez
  secondaryMax: 4, // em montagem
  microInRest: 3, // em repouso: até 3 micro-laços pequenos
  windowsNeverRotate: true, // janelas só transladam/escalam pela borda
  noBounceOnWindows: true,
});

export const toFrames = (seconds, fps = FRAME.fps) => Math.round(seconds * fps);

/* ------------------------------------------------------------------------ */
/* Utilitários de animação                                                   */
/* ------------------------------------------------------------------------ */

/** cubic-bezier(x1,y1,x2,y2) → função t∈[0,1] → progresso (solver do WebKit). */
export function cubicBezier(x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  const solve = (x) => {
    let t = x;
    for (let i = 0; i < 8; i++) {
      const err = sx(t) - x;
      if (Math.abs(err) < 1e-6) return t;
      const d = dx(t);
      if (Math.abs(d) < 1e-6) break;
      t -= err / d;
    }
    let lo = 0;
    let hi = 1;
    t = x;
    while (lo < hi) {
      const v = sx(t);
      if (Math.abs(v - x) < 1e-6) return t;
      if (x > v) lo = t;
      else hi = t;
      t = (lo + hi) / 2;
      if (hi - lo < 1e-7) break;
    }
    return t;
  };
  return (t) => (t <= 0 ? 0 : t >= 1 ? 1 : sy(solve(t)));
}

/** EASE.entrar(t) etc., prontos para uso. */
export const EASE = Object.freeze(
  Object.fromEntries(Object.entries(EASE_CURVES).map(([k, c]) => [k, cubicBezier(...c)])),
);

export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;

/** Progresso de um trecho [start, start+dur] (em s) no instante t (em s). */
export const span = (t, start, dur, ease = EASE.entrar) => ease(clamp01((t - start) / dur));

/** rgba() do carvão com o alfa de um papel (janela, conector, texto). */
export const ink = (role) => `rgba(33, 27, 28, ${INK_ALPHA[role] ?? 1})`;

/**
 * A SINAPSE LIGA OS PONTOS — o filme da seção #sinapse do site (fundo escuro, data-dark).
 * Master 1440 × 900 (16:10), fundo #171719, 30 fps, 16,0 s (480 quadros), laço sem corte.
 * Roteiro e porquê: ./01-storyboard.md (inclui a "Rodada da crítica"). Gramática:
 * art/login-motion-flat/01-estilo.md.
 *
 * O restaurante à noite, em pleno turno, em quatro blocos em L (Salão TL, Cozinha TR, Entrega BR,
 * Caixa BL). No pôster, no meio dele, só o ponto terracota: uma semente. Três SINTOMAS acendem no
 * horário (a mesa espera, o prato atrasa, a moto para), e a linha de cada um TRAZ o seu L até o
 * centro. O anel se desenha na volta; ao chegar ao canto vazio (BL) ele manda uma linha PARA FORA, até
 * o Caixa, onde o pote vinha esvaziando calado: a CAUSA. O 4º L entra e a marca se completa: ela é o
 * resultado de ligar os pontos. A marca se abre no cartão (escuro, depois aceso com a evidência): o
 * mini-mapa dos quatro selos ligados à causa, UMA ação [pote ↑] e o gráfico. O gerente toca o ✓
 * (o ponto da marca, que desceu até a mão dele) e o toque escolhe o futuro no gráfico. A decisão
 * volta em ordem causal (pote → cozinha → mesa → moto), o cartão apaga e fecha na marca, e num gesto
 * só os quatro L voltam pelas linhas e afundam nas portas. Fica o ponto.
 *
 * O CONTRATO DO AO VIVO (o mesmo do login; ver ../_modelo/film.js):
 *   - tudo é função pura do quadro f; q 480 ≡ q 0; q 0–13 e q 468–479 = pôster parado;
 *   - LAYER_KEYS estáveis, na ordem de desenho; layers(f, ctxFor) devolve uma string por chave;
 *     draw(f, ctx) = layers(f, () => ctx).join("");
 *   - SVG só com tags e atributos entre aspas duplas, sem texto.
 * Imports: o motor do login (prefixo ../../../restaurant-os/apps/web/src/auth/brand-motion/) e a
 * arte desta pasta (kit.mjs, pessoa.mjs, cenas.mjs, cartao.mjs).
 */
import { FPS, n, el, prog, lin, pulse, wave, keys, lerp, clamp01, strokeReveal, windowSvg, sectorPath, invertEase } from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { cantoPath, cantoForaPath, cornerOuterInMark } from "../../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs";
import { N, D, CREME, mix, tinta, tintaDia, MOLDURA, st, checkD, circulo, escalaEm } from "./kit.mjs";
import { pessoa, OBJETOS } from "./pessoa.mjs";
import {
  SALAO, SALAO_MAPA, KDS, COZINHA, CAIXA, CAIXA_LISTA, ENTREGA, ENTREGA_MAPA, COR_GENTE,
  salaoCena, salaoMapa, kds, cozinhaCena, caixaCena, caixaLista, entregaCena, entregaMapa,
} from "./cenas.mjs";
import { conteudo, glifoSelo, PAPEL_CARTAO } from "./cartao.mjs";

/* ------------------------------------------------------------------------ */
/* Quadro, seção, laço                                                       */
/* ------------------------------------------------------------------------ */

export const TOTAL = 480;
export const DURATION = TOTAL / FPS; // 16,0 s
/** #sinapse: 1440 × 900 (16:10), cover no desktop (00-secoes.md) */
export const MASTER = Object.freeze({ w: 1440, h: 900 });
/** o fundo real da seção (--night): a borda do filme some na página */
export const BACKGROUND = N.papel;
/** o texto da seção (--night-ink) */
export const TEXT_COLOR = N.carvao;
export const SECTION = "#sinapse";
/**
 * O ✦ da Sinapse (a ponte com o site, onde a Sinapse é o ✦ azul de "Sinapse propõe"): com a opção
 * ligada, um ✦ em #7cb4ff (o --ai-night da seção) aparece num lugar só, preso na borda de cima do cartão,
 * entre os dois colchetes de cima, enquanto o cartão está aceso. Entra e sai com a luz do cartão, sem
 * clarão; fica dentro da camada "cartao" (o contrato não muda). Menos de 0,02 % do quadro. Desligada,
 * o filme é exatamente o de sempre, sem nenhum azul.
 */
export const ESTRELA_AZUL = true;
const AZUL_SINAPSE = "#7cb4ff";

/** pôster vetorial / modo parado e abertura do ao vivo: o restaurante à noite com a semente no meio */
export const POSTER = 0;
export const START_FRAME = 0;
/** faixa sempre visível (o celular 4:3 corta x < 120 e x > 1320) */
export const ALWAYS_VISIBLE = Object.freeze({ x: 120, y: 0, w: 1200, h: 900 });
/** nenhum texto do site fica por cima do filme; as laterais que o celular corta ficam só com fundo */
export const CALM_ZONES = Object.freeze({
  "fora.esq": Object.freeze({ x: 0, y: 0, w: 120, h: 900 }),
  "fora.dir": Object.freeze({ x: 1320, y: 0, w: 120, h: 900 }),
});

/* ------------------------------------------------------------------------ */
/* Geometria (px do master; grade de 48 a partir do centro)                 */
/* ------------------------------------------------------------------------ */

const C = Object.freeze({ x: 720, y: 450 });
const WIN = Object.freeze({
  salao: { x: 192, y: 114, w: SALAO.w, h: SALAO.h, canto: "tl", fundo: SALAO.fundo },
  salaoMapa: { x: 528, y: 114, w: SALAO_MAPA.w, h: SALAO_MAPA.h, fundo: SALAO_MAPA.fundo },
  kds: { x: 768, y: 114, w: KDS.w, h: KDS.h, fundo: KDS.fundo },
  cozinha: { x: 912, y: 162, w: COZINHA.w, h: COZINHA.h, canto: "tr", fundo: COZINHA.fundo },
  caixa: { x: 240, y: 498, w: CAIXA.w, h: CAIXA.h, canto: "bl", fundo: CAIXA.fundo },
  caixaLista: { x: 528, y: 642, w: CAIXA_LISTA.w, h: CAIXA_LISTA.h, fundo: CAIXA_LISTA.fundo },
  entregaMapa: { x: 768, y: 642, w: ENTREGA_MAPA.w, h: ENTREGA_MAPA.h, fundo: ENTREGA_MAPA.fundo },
  entrega: { x: 912, y: 498, w: ENTREGA.w, h: ENTREGA.h, canto: "br", fundo: ENTREGA.fundo },
});
/** os três sintomas, no sentido horário da marca, e a causa escondida no canto que sobra */
const SINTOMAS = ["salao", "cozinha", "entrega"];
const CAUSA = "caixa";
const BLOCOS = [...SINTOMAS, CAUSA];
const CANTO = Object.freeze({ salao: "tl", cozinha: "tr", entrega: "br", caixa: "bl" });
const OPAC = Object.freeze({ tl: 1, tr: 0.72, br: 1, bl: 0.72 });
/** portas: o canto de dentro de cada bloco, a 45° do centro */
const PORTA = Object.freeze({ salao: { x: 528, y: 258 }, cozinha: { x: 912, y: 258 }, caixa: { x: 528, y: 642 }, entrega: { x: 912, y: 642 } });
const ANG = Object.freeze({ salao: -135, cozinha: -45, entrega: 45, caixa: 135 });
const polar = (r, deg) => ({ x: C.x + r * Math.cos((deg * Math.PI) / 180), y: C.y + r * Math.sin((deg * Math.PI) / 180) });
/** a marca em escala 7 (238 px; a do login é 8) */
const MS = 7;
const RING = Object.freeze({ r: 11.5 * MS, w: 1.5 * MS, dot: 5.5 * MS });
/** onde cada linha termina (debaixo do L, no anel) */
const FIM = Object.fromEntries(BLOCOS.map((b) => [b, polar(12.25 * MS, ANG[b])]));
/** o canto de fora de cada L na marca e no cartão aberto (todos na diagonal da porta) */
const NA_MARCA = Object.fromEntries(BLOCOS.map((b) => [b, cornerOuterInMark(CANTO[b], C.x, C.y, MS)]));
const HALF = 144; // meio lado do cartão (288)
const QUINA = Object.fromEntries(BLOCOS.map((b) => [b, { x: C.x + Math.sign(PORTA[b].x - C.x) * HALF, y: C.y + Math.sign(PORTA[b].y - C.y) * HALF }]));
const LEN_LINHA = Object.fromEntries(BLOCOS.map((b) => [b, Math.hypot(FIM[b].x - PORTA[b].x, FIM[b].y - PORTA[b].y)]));
/** onde o sinal acende (global) */
const SINAL = Object.freeze({
  salao: { x: WIN.salao.x + SALAO.sinal.x, y: WIN.salao.y + SALAO.sinal.y },
  cozinha: { x: WIN.kds.x + KDS.sinal.x, y: WIN.kds.y + KDS.sinal.y },
  caixa: { x: WIN.caixa.x + CAIXA.sinal.x, y: WIN.caixa.y + CAIXA.sinal.y },
  entrega: { x: WIN.entrega.x + ENTREGA.sinal.x, y: WIN.entrega.y + ENTREGA.sinal.y },
});
/** cor e glifo de cada sinal (os mesmos no pulso e no selo do cartão) */
const SELO = Object.freeze({
  salao: { cor: N.terracota500, glifo: "relogio" },
  cozinha: { cor: N.terracota500, glifo: "ampulheta" },
  entrega: { cor: N.mostarda, glifo: "pausa" },
  caixa: { cor: N.mostarda, glifo: "baixo" },
});
/** o botão ✓: o ponto da marca desce até o alcance do gerente */
const BOTAO = Object.freeze({ x: 720, y: 618, r: 20, anel: 26 });
const GERENTE = Object.freeze({ x: 700, base: 786, H: 17, alvo: { x: 718, y: 641 }, repouso: { x: 690, y: 724 } });
const CHAO_GERENTE = "M664 786H776";
/** o anel fraco com paridade de contraste (alfa 0,38 à noite ≈ 25 % de dia: 1,44 : 1) */
const ANEL_FRACO = mix(N.papel, N.terracota, 0.38);
const LINHA = Object.freeze({ cor: tinta(0.65), w: 2.5 });

/* ------------------------------------------------------------------------ */
/* T — a folha de tempo (quadros). Toda deixa do filme mora aqui.            */
/* ------------------------------------------------------------------------ */

const SIG = Object.freeze({ salao: 30, cozinha: 60, entrega: 90 });
/** a decisão chega a cada sinal em ordem causal, 14 q entre um e outro */
const RES = Object.freeze({ caixa: 338, cozinha: 352, salao: 366, entrega: 380 });

export const T = Object.freeze({
  poster: [0, 13], // pôster parado (e de novo em q 468–479)
  // pleno turno: micro-laços (luminária, fogo/vapor) e o ponto respira; a moto espera o pedido na loja
  breath: [14, 30, 22],
  lamp: [14, 446],
  fogo: [14, 468],
  moto: Object.freeze({ sai: [382, 390], volta: [418, 432], fora: 330, entra: 300 }), // sai com o pedido no ✓ (curto: um objeto cheio de detalhe custa a própria área a cada quadro); volta para a próxima coleta durante a mira, que é quieta
  mapa: Object.freeze({ anda: [382, 410], some: [412, 418], volta: [424, 432] }), // o marcador anda pela rota e volta à loja com um pulo
  toss: Object.freeze([[22, 34], [354, 366]]),
  dreno: [30, 126], // o pote do Caixa esvazia calado enquanto os sintomas acendem (a causa escondida)
  sig: SIG,
  // a volta: o anel se desenha do zero (270°), PARA um instante no canto vazio, e a linha sai até o
  // Caixa: a descoberta; o anel fecha com o 4º L
  sweep1: [120, 138],
  pausa: [138, 144],
  sai: [144, 156],
  achou: [162, 166, 172, 180], // a moldura do Caixa acende: achou
  sweep2: [164, 178],
  // a marca completa (q 178) fica inteira sozinha 4 q, e os quatro pulsos respondem
  chord: [182, 202],
  inhale: [182, 187, 194],
  // a hipótese
  drop: [190, 202], // o ponto desce e vira o botão
  frame: [192, 204], // os L afinam e abrem a moldura (a mira) sobre o escuro
  open: [196, 208], // o cartão abre escuro (tela desligada)
  selos: Object.freeze({ salao: [206, 214], cozinha: [209, 217], entrega: [212, 220], caixa: [215, 223] }), // chegam pela quina
  luz: [218, 230], // a luz entra numa VARREDURA de baixo para cima, dentro da silhueta (12 q)
  ringReset: 232, // o anel aceso vira o fraco, escondido sob o cartão
  liga: [230, 240], // as linhas sintoma → causa (a hipótese)
  causa: [238, 244],
  seta: [242, 250],
  acao: [246, 258],
  eixos: [254, 264],
  hist: [260, 268],
  sem: [268, 280],
  com: [280, 292],
  area: [288, 298],
  pontas: [292, 300],
  btn: [198, 206],
  // a decisão é humana (leitura de q 300 ao braço; o toque em q 320)
  reach: [304, 320],
  tap: 320,
  check: [321, 329],
  ripple: [322, 340],
  escolha: [322, 336], // o toque escolhe o futuro no gráfico
  feito: [324, 330],
  down: [330, 346],
  // a decisão volta, em ordem causal; o "agora" anda pela linha sálvia até o último sinal
  res: RES,
  volta: 14, // cada faísca leva 14 q do canto do cartão ao sinal
  anda: [338, 380],
  serve: Object.freeze({ vai: [356, 366], volta: [366, 378] }), // o garçom pousa o prato (a mesa recebe)
  pousa: [372, 384], // o ✓ do salão desce e pousa na plaquinha da mesa
  // acalma: um suspiro só; a luz sai numa varredura de cima para baixo, levando o conteúdo; o cartão,
  // escuro, fecha por trás do ponto
  suspiro: [388, 400],
  checkOff: [386, 392],
  btnOut: [390, 396],
  apaga: [386, 400],
  close: [402, 414],
  rise: [396, 410], // o ponto sobe POR TRÁS do cartão e só aparece quando o cartão é menor que ele
  // fica a mira; e o gesto final: os colchetes voltam pelas linhas (engrossando, k 2 → 5) e afundam nas
  // portas, o anel se apaga para trás, a moto volta à loja, o mundo volta ao pôster
  desmonta: [432, 458],
  afunda: [456, 465],
  apagaAnel: [432, 460],
  breath2: [457, 466, 462],
  still: 468, // daqui ao fim: o pôster
});
export const CUES = T;

/** deixas de um bloco */
function sinalT(b) {
  if (b === CAUSA) {
    return {
      causa: true,
      sai: T.sai,
      porta: [152, 158],
      salto: [156, 162], // a faísca segue da porta até o pote
      pulso: [160, 166],
      aneis: [[160, 180], [166, 186]],
      desvio: [160, 164], // a etiqueta fica terracota: achou
      lpop: [162, 166],
      linha: [164, 178], // o 4º L entra pela linha que já existe
      eco: [178, 188],
      res: RES[b],
      ok: RES[b],
    };
  }
  const a = SIG[b];
  return {
    a,
    desvio: [a, a + 10],
    pulso: [a + 6, a + 12],
    aneis: [[a + 6, a + 26], [a + 12, a + 32]],
    salto: [a + 9, a + 16], // a faísca sai do pulso e corre até a porta
    porta: [a + 10, a + 16],
    lpop: [a + 14, a + 18], // o L nasce na porta
    linha: [a + 16, a + 30], // e traz a linha até a marca
    eco: [a + 30, a + 40],
    res: RES[b],
    // o ✓ vem na hora do efeito; no Salão, quando o prato pousa na mesa
    ok: RES[b] + (b === "salao" ? 4 : 0),
  };
}

export const SCENES = Object.freeze([
  [0, "pôster: a semente no restaurante"], [14, "pleno turno"], [30, "sintoma 1 · mesa esperando"], [60, "sintoma 2 · prato atrasado"],
  [90, "sintoma 3 · moto esperando na loja"], [120, "a volta para e acha a causa (estoque)"], [164, "a marca se completa"], [190, "a hipótese"],
  [304, "a decisão é humana"], [324, "a decisão volta (ordem causal)"], [386, "acalma: a luz desce, fica a mira"], [432, "os colchetes voltam às portas"], [468, "repouso ≡ q 0"],
]);
export const KEYFRAMES = Object.freeze([
  [0, "pôster: a semente"], [52, "a mesa traz o seu L"], [140, "três sintomas, a volta para"], [164, "a causa: o estoque"],
  [182, "a marca completa"], [226, "a luz sobe no cartão"], [300, "o efeito, antes"], [332, "o toque escolhe"],
  [376, "resolve na ordem da causa"], [444, "os colchetes voltam às portas"],
]);

/* ------------------------------------------------------------------------ */
/* Estados das cenas                                                         */
/* ------------------------------------------------------------------------ */

const sobeDesce = (f, a, b, c, d, e1 = "entrar", e2 = "mover") => prog(f, a, b, e1) * (1 - prog(f, c, d, e2));

/**
 * A moto (2ª crítica, D6): espera o pedido na porta da loja desde o pôster; quando a decisão chega, sai
 * pela direita (q 384–404); no gesto final volta pela esquerda e para na porta (a próxima coleta). A rua
 * não anda. As rodas giram pelo caminho andado (330 + 300 px), num passo que fecha em quartos de volta.
 */
const MOTO = (() => {
  const { sai, volta, fora, entra } = T.moto;
  const r3 = (v) => Math.round(v * 1000) / 1000;
  const x = (f) => {
    if (f < sai[0]) return 0;
    if (f < sai[1]) return r3(fora * prog(f, sai[0], sai[1], "sair"));
    if (f < volta[0]) return fora;
    if (f < volta[1]) return r3(-entra * (1 - prog(f, volta[0], volta[1], "entrar")));
    return 0;
  };
  const dist = (f) => {
    if (f < sai[0]) return 0;
    if (f < sai[1]) return fora * prog(f, sai[0], sai[1], "sair");
    if (f < volta[0]) return fora;
    if (f < volta[1]) return fora + entra * prog(f, volta[0], volta[1], "entrar");
    return fora + entra;
  };
  const total = fora + entra;
  // raio 18 px (12 × 1,5): ~3,18°/px; arredondado para o laço fechar num número inteiro de quartos de volta
  const passo = (90 * Math.round((total * (180 / Math.PI)) / 18 / 90)) / total;
  const vmax = Math.max(...Array.from({ length: 81 }, (_, i) => Math.abs(dist(sai[0] + i * 0.25 + 0.5) - dist(sai[0] + i * 0.25 - 0.5))));
  return {
    x,
    rodas: (f) => r3(dist(f) * passo),
    vento: (f) => {
      const emSai = f > sai[0] && f < sai[1];
      const emVolta = f > volta[0] && f < volta[1];
      if (!emSai && !emVolta) return 0;
      return clamp01(Math.abs(dist(f + 0.5) - dist(f - 0.5)) / vmax);
    },
  };
})();

const [D0, D1] = T.desmonta;

function salaoState(f) {
  const s = sinalT("salao");
  const R = s.res;
  const status = keys(f, [
    [s.a + 4, N.pedra], [s.a + 8, N.terracota500, "linear"],
    [R + 4, N.terracota500], [R + 8, N.salvia, "linear"],
    [D0, N.salvia], [D0 + 12, N.pedra, "linear"],
  ]);
  const [v0, v1] = T.serve.vai;
  const [w0, w1] = T.serve.volta;
  return {
    luminaria: wave(f, T.lamp[0], T.lamp[1], 2, 4),
    mao: sobeDesce(f, s.a, s.a + 10, R + 2, R + 12),
    serve: f < v1 ? prog(f, v0, v1, "mover") : 1 - prog(f, w0, w1, "mover"),
    pousado: f >= v1 && f < D1,
    recolhe: prog(f, D0, D0 + 14, "sair"),
    status,
    pop: pulse(f, s.a + 4, s.a + 10, 1.35) * pulse(f, R + 4, R + 10, 1.35),
  };
}

function cozinhaState(f) {
  const s = sinalT("cozinha");
  const R = s.res;
  const atraso = prog(f, s.a, s.a + 6, "mover") * (1 - prog(f, R, R + 6, "mover"));
  const tempo = 0.55 + 0.45 * prog(f, s.a, s.a + 10, "entrar") - 0.45 * prog(f, R, R + 14, "mover");
  const [t0, t1] = T.fogo;
  const fase = f > t0 && f < t1 ? (f - t0) / ((t1 - t0) / 25) : 0;
  let frig = 0;
  let pulo = 0;
  for (const [a, b] of T.toss) {
    if (f > a && f < b) {
      const m = a + (b - a) * 0.4;
      frig = f < m ? prog(f, a, m, "mover") : 1 - prog(f, m, b, "mover");
      pulo = prog(f, a + 1, b, "linear");
    }
  }
  return {
    kds: { atraso, tempo, base: 0 },
    cena: {
      frigideira: frig,
      pulo,
      chama: 1,
      chamaForma: f > t0 && f < t1 ? Math.floor((f - t0) / ((t1 - t0) / 100)) % 2 : 0,
      vapor: ((0.35 + fase) % 1 + 1) % 1,
      vaporLiga: 1,
    },
  };
}

function caixaState(f) {
  const s = sinalT("caixa");
  const R = s.res;
  // esvazia calado de q 30 a 126; achado em q 154 (etiqueta terracota); enche na resolução
  const nivel = 0.72 - 0.56 * prog(f, T.dreno[0], T.dreno[1], "mover") + 0.56 * prog(f, R, R + 14, "entrar");
  const alerta = prog(f, s.desvio[0], s.desvio[1], "linear") * (1 - prog(f, R, R + 6, "linear"));
  return { nivel, etiqueta: mix(D.marfim, D.terracota500, alerta), cor: mix(N.salvia, N.terracota500, alerta) };
}

function entregaState(f) {
  const s = sinalT("entrega");
  const R = s.res;
  const alerta = prog(f, s.a + 6, s.a + 10, "linear") * (1 - prog(f, R, R + 6, "linear"));
  const M = T.mapa;
  let anda = prog(f, M.anda[0], M.anda[1], "mover");
  let pop = pulse(f, s.a + 6, s.a + 12, 1.3) * pulse(f, R, R + 6, 1.3);
  if (f >= M.some[0] && f < M.volta[0]) pop = 1 - prog(f, M.some[0], M.some[1], "sair"); // some na casa…
  if (f >= M.volta[0]) {
    anda = 0; // …e reaparece na loja com um pulo (não desliza para trás)
    pop = prog(f, M.volta[0], M.volta[1], "ponto");
  }
  return {
    cena: { motoX: MOTO.x(f), rodas: MOTO.rodas(f), vento: MOTO.vento(f) },
    mapa: { marcador: mix(N.salvia800, N.mostarda, alerta), pop, anda },
  };
}

/* ------------------------------------------------------------------------ */
/* Janelas                                                                   */
/* ------------------------------------------------------------------------ */

const FRAME = { color: MOLDURA, width: 1.75 };

function janela(ctx, id, camadas, piso, frame = FRAME) {
  const W = WIN[id];
  const layers = [];
  for (const name of ["chao", "objetos", "suspensos", "pessoas"]) if (camadas[name]) layers.push({ name, svg: camadas[name], kind: "propria", p: 1 });
  return windowSvg(ctx, { rect: W, corner: W.canto || null, radius: 48, fill: W.fundo, piso, layers, frame });
}

/** "achou": a moldura da janela do Caixa acende quando a faísca da causa chega ao pote (2ª crítica, D2) */
function molduraCaixa(f) {
  const [a, b, c, d] = T.achou;
  const k = prog(f, a, b, "entrar") * (1 - prog(f, c, d, "mover"));
  return k > 0.001 ? { color: mix(MOLDURA, CREME, k), width: lerp(1.75, 3, k) } : FRAME;
}

/* ------------------------------------------------------------------------ */
/* Os L: da porta à marca, da marca ao cartão, de volta à porta              */
/* ------------------------------------------------------------------------ */

/**
 * Onde está o canto de fora do L (t = posição na diagonal porta → marca → quina) e a espessura k.
 * null = o L não existe neste quadro.
 */
function lState(b, f) {
  const s = sinalT(b);
  const P = PORTA[b];
  const M = NA_MARCA[b];
  const Q = QUINA[b];
  if (f < s.lpop[0]) return null;
  if (f >= T.afunda[1]) return null;
  // nasce na porta (escala) e viaja até a marca, engrossando
  if (f < s.linha[1]) {
    const u = prog(f, s.linha[0], s.linha[1], "mover");
    return { x: lerp(P.x, M.x, u), y: lerp(P.y, M.y, u), k: lerp(3, 8, u), sc: prog(f, s.lpop[0], s.lpop[1], "ponto"), u };
  }
  // a moldura do cartão (a mira): fica até o gesto final
  if (f < D0) {
    const w = prog(f, T.frame[0], T.frame[1], "mover");
    return { x: lerp(M.x, Q.x, w), y: lerp(M.y, Q.y, w), k: lerp(8, 2, w), sc: 1, u: 1, moldura: w };
  }
  // o gesto final: o colchete volta pela linha até a porta e afunda nela
  const v = prog(f, D0, D1, "mover");
  // 2ª crítica, D4: o colchete engorda de 2 a 5 no caminho de volta, rimando com a chegada dos L (3 → 8)
  return { x: lerp(Q.x, P.x, v), y: lerp(Q.y, P.y, v), k: lerp(2, 5, v), sc: 1 - prog(f, T.afunda[0], T.afunda[1], "sair"), u: 1 - v, moldura: 1 - v };
}

/** abertura do cartão (0 = a marca, 1 = o cartão aberto) e a luz dele (0 escuro, 1 aceso) */
function aberturaOf(f) {
  if (f < T.close[0]) return prog(f, T.open[0], T.open[1], "entrar");
  return 1 - prog(f, T.close[0], T.close[1], "mover");
}
/** quanto do cartão está aceso (0 escuro, 1 aceso), para quem só precisa saber se há luz */
function luzOf(f) {
  if (f < T.apaga[0]) return prog(f, T.luz[0], T.luz[1], "entrar");
  return 1 - prog(f, T.apaga[0], T.apaga[1], "mover");
}

/**
 * A borda da luz (2ª crítica, D1): a luz não dissolve (o cinza chapado no meio); ela entra como uma
 * VARREDURA de baixo para cima, dentro da silhueta do cartão (12 q, entrar: sobe do botão), e sai de cima
 * para baixo (14 q, sair), levando o conteúdo junto. Devolve o y de cima da faixa acesa (o cartão aceso
 * vai dela até a base) ou null quando nada está aceso.
 */
function bordaLuz(f) {
  if (aberturaOf(f) < 0.999 || f >= T.close[0]) return null;
  const top = C.y - HALF;
  const bot = C.y + HALF;
  if (f < T.apaga[0]) {
    const p = prog(f, T.luz[0], T.luz[1], "entrar");
    return p > 0 ? lerp(bot, top, p) : null;
  }
  const p = prog(f, T.apaga[0], T.apaga[1], "mover");
  return p < 1 ? lerp(top, bot, p) : null;
}
const recorteLuz = (ctx, y0) => ctx.clipRect({ x: C.x - HALF - 4, y: y0, w: 2 * HALF + 8, h: C.y + HALF - y0 + 4 });

function cantoSvg(b, f, ctx) {
  const L = lState(b, f);
  if (!L || L.sc <= 0.01) return "";
  const c = CANTO[b];
  const s = sinalT(b);
  const eco = pulse(f, s.eco[0], s.eco[1], 2, "mover", s.eco[0] + 3) - 1; // o encaixe
  const g = 6 * eco;
  const d = g > 0.01 ? cantoForaPath(c, L.k, L.x, L.y, { gx: g, gy: g, retract: 0 }, MS) : cantoPath(c, L.k, L.x, L.y, MS);
  let body = "";
  if (OPAC[c] < 1) {
    // o que está debaixo dos L a 0,72: o escuro; o cartão escuro quando ele chega aos cantos; e o creme
    // só onde a luz já passou (a mesma borda da varredura)
    const naCarta = prog(aberturaOf(f), 0.6, 1, "linear") * (L.moldura ?? 0);
    body += el("path", { d, fill: mix(N.papel, N.marfim, naCarta) });
    const y0 = naCarta > 0.999 ? bordaLuz(f) : null;
    if (y0 !== null) body += y0 <= C.y - HALF + 0.01 ? el("path", { d, fill: PAPEL_CARTAO }) : `<g clip-path="${recorteLuz(ctx, y0)}">${el("path", { d, fill: PAPEL_CARTAO })}</g>`;
  }
  body += el("path", { d, fill: N.terracota, opacity: OPAC[c] === 1 ? null : OPAC[c] });
  if (L.sc < 1) body = `<g ${escalaEm(L.sc, L.x, L.y)}>${body}</g>`;
  return body;
}

/* ------------------------------------------------------------------------ */
/* Sinais, portas, linhas                                                    */
/* ------------------------------------------------------------------------ */

function anelPulso(p, x, y, cor, r0 = 19, r1 = 56, a0 = 0.85) {
  if (p <= 0 || p >= 1) return "";
  const r = lerp(r0, r1, prog(p, 0, 1, "entrar"));
  const a = a0 * (1 - prog(p, 0.25, 1, "desenhar"));
  return el("circle", { cx: x, cy: y, r, fill: "none", stroke: cor, "stroke-width": 2.5, "stroke-opacity": +a.toFixed(3) });
}

const faisca = (x, y, cor, r = 7) => el("circle", { cx: x, cy: y, r, fill: cor, stroke: N.papel, "stroke-width": 2.25 });
/** a plaquinha da mesa que espera (onde o ✓ do salão pousa) */
const PLAQUINHA = Object.freeze({ x: WIN.salao.x + SALAO.plaquinha, y: WIN.salao.y + SALAO.mesa.topo - 7.5 });

/** a volta da decisão: do canto do cartão à porta e da porta ao sinal (um caminho só) */
const VOLTA = Object.fromEntries(
  BLOCOS.map((b) => {
    const l1 = Math.hypot(PORTA[b].x - QUINA[b].x, PORTA[b].y - QUINA[b].y);
    const l2 = Math.hypot(SINAL[b].x - PORTA[b].x, SINAL[b].y - PORTA[b].y);
    return [b, { frac: l1 / (l1 + l2) }];
  }),
);
function voltaT(b) {
  const t1 = RES[b];
  const t0 = t1 - T.volta;
  return { t0, t1, porta: t0 + invertEase("mover", VOLTA[b].frac) * (t1 - t0) };
}
function faiscaVolta(b, f) {
  const vt = voltaT(b);
  const u = prog(f, vt.t0, vt.t1, "mover");
  if (u <= 0 || u >= 1) return "";
  const V = VOLTA[b];
  const q = QUINA[b];
  const p = PORTA[b];
  const z = SINAL[b];
  const [a, c, k] = u < V.frac ? [q, p, u / V.frac] : [p, z, (u - V.frac) / (1 - V.frac)];
  return faisca(lerp(a.x, c.x, k), lerp(a.y, c.y, k), N.salvia);
}

/** o pulso de luz sobre o lugar: ponto colorido + anéis; resolvido vira ✓ sálvia */
function sinalSvg(b, f) {
  const s = sinalT(b);
  const { x, y } = SINAL[b];
  let out = "";
  // a faísca da ida: do pulso até a porta (sintoma) ou da porta até o pote (causa)
  const pi = prog(f, s.salto[0], s.salto[1], s.causa ? "entrar" : "sair");
  if (pi > 0 && pi < 1) {
    const p = PORTA[b];
    out += s.causa ? faisca(lerp(p.x, x, pi), lerp(p.y, y, pi), SELO[b].cor, 10) : faisca(lerp(x, p.x, pi), lerp(y, p.y, pi), SELO[b].cor);
  }
  const aparece = prog(f, s.pulso[0], s.pulso[1], "ponto");
  if (aparece <= 0) return out;
  // todos saem juntos, um suspiro; o da moto sai com ela (não fica no ar sobre a calçada vazia)
  const some = b === "entrega" ? 1 - prog(f, T.moto.sai[0], T.moto.sai[0] + 6, "sair") : 1 - prog(f, T.suspiro[0], T.suspiro[1], "sair");
  if (some <= 0) return out;
  const resolvido = prog(f, s.ok, s.ok + 6, "mover");
  const bate = pulse(f, T.chord[0], T.chord[0] + 8, 1.16) * pulse(f, s.ok, s.ok + 8, 1.22);
  let k = aparece * some * bate;
  const cor = mix(SELO[b].cor, N.salvia, resolvido);
  for (const [a0, a1] of s.aneis) out += anelPulso(lin(f, a0, a1), x, y, SELO[b].cor);
  out += anelPulso(lin(f, T.chord[0], T.chord[1]), x, y, SELO[b].cor, 19, 48, 0.7);
  out += anelPulso(lin(f, s.ok, s.ok + 18), x, y, N.salvia, 19, 48, 0.8);
  // 2ª crítica, D5: o ✓ do salão não fica no ar; desce e pousa na plaquinha da mesa, encolhendo para
  // dentro do ponto de estado (que já ficou sálvia)
  let px = x;
  let py = y;
  let contorno = 2.75;
  if (b === "salao" && f >= T.pousa[0]) {
    const u = prog(f, T.pousa[0], T.pousa[1], "mover");
    if (u >= 1) return out + faiscaVolta(b, f);
    px = lerp(x, PLAQUINHA.x, u);
    py = lerp(y, PLAQUINHA.y, u);
    k *= lerp(1, 2.8 / 18, u);
    contorno = lerp(2.75, 1.5, u); // chega igual ao ponto de estado da plaquinha (sálvia, traço fino)
  }
  // a causa ganha o anel duplo (o que separa "a causa" de "mais um alerta", até no celular)
  if (s.causa && resolvido < 1) out += el("circle", { cx: x, cy: y, r: 25 * k, fill: "none", stroke: SELO[b].cor, "stroke-width": 2.5, "stroke-opacity": resolvido > 0 ? +(1 - resolvido).toFixed(3) : null });
  out += circulo(px, py, 18 * k, cor, contorno, N.papel);
  out += resolvido < 0.5 ? glifoSelo(SELO[b].glifo, px, py, 1.5 * k * (1 - 2 * resolvido), N.papel, 3) : glifoSelo("check", px, py, 1.45 * k, N.papel, 3);
  out += faiscaVolta(b, f);
  return out;
}

/** porta (nó) do bloco: nasce com o sinal, guarda o L no fim; miolo da cor do sinal, sálvia na volta */
function portaSvg(b, f) {
  const s = sinalT(b);
  const p = PORTA[b];
  let sc = prog(f, s.porta[0], s.porta[1], "ponto");
  if (f >= T.afunda[0]) sc *= 1 - prog(f, T.afunda[0] + 2, T.afunda[1], "sair");
  if (sc <= 0) return "";
  const vt = voltaT(b);
  sc *= pulse(f, vt.porta - 1, vt.porta + 5, 1.2);
  const miolo = prog(f, s.porta[1] - 2, s.porta[1] + 2, "ponto");
  const cor = mix(SELO[b].cor, N.salvia, prog(f, vt.porta - 1, vt.porta + 2, "linear"));
  let out = el("circle", { cx: p.x, cy: p.y, r: 12 * sc, fill: N.branco, stroke: CREME, "stroke-width": 2.25 });
  if (miolo > 0.01) out += el("circle", { cx: p.x, cy: p.y, r: 5.5 * sc * miolo, fill: cor });
  return out;
}

/** quando a volta do anel passa pelo ângulo de um bloco */
const passaAnel = (b) => (b === CAUSA ? T.sweep1[1] : T.sweep1[0] + ((((ANG[b] + 135) % 360) + 360) % 360) / 270 * (T.sweep1[1] - T.sweep1[0]));

/**
 * A linha da porta até o anel (debaixo do L). Sintoma: o L a traz da porta (visível até a ponta do L).
 * Causa: ela SAI do anel até a porta (com a faísca na ponta). No gesto final o L a recolhe de volta.
 */
function linhaSvg(b, f) {
  const s = sinalT(b);
  const P = PORTA[b];
  const Z = FIM[b];
  const d = `M${n(P.x)} ${n(P.y)}L${n(Z.x)} ${n(Z.y)}`;
  const liga = prog(f, passaAnel(b), passaAnel(b) + 5, "entrar");
  const at = { stroke: liga > 0 ? mix(LINHA.cor, CREME, 0.45 * liga) : LINHA.cor, "stroke-width": LINHA.w, "stroke-linecap": "round" };
  const L = lState(b, f);
  const ate = (Lx, Ly) => clamp01((Math.hypot(Lx - P.x, Ly - P.y) + 30) / LEN_LINHA[b]); // até debaixo do L
  let out = "";
  if (s.causa && f < s.linha[0]) {
    const p = prog(f, s.sai[0], s.sai[1], "desenhar");
    out += strokeReveal(d, p, "end", at); // sai do anel para fora
    if (p > 0 && p < 1) {
      // a faísca da descoberta é maior (r 10) e deixa um rastro creme atrás de si
      const hx = lerp(Z.x, P.x, p);
      const hy = lerp(Z.y, P.y, p);
      const back = Math.min(46, p * LEN_LINHA[b]) / LEN_LINHA[b];
      out += el("path", { d: `M${n(hx)} ${n(hy)}L${n(lerp(hx, Z.x, back / p))} ${n(lerp(hy, Z.y, back / p))}`, stroke: CREME, "stroke-width": 3.5, "stroke-linecap": "round" });
      out += faisca(hx, hy, SELO[b].cor, 10);
    }
    return out;
  }
  if (!L) return "";
  if (f >= D0 || (!s.causa && f < s.linha[1])) return strokeReveal(d, ate(L.x, L.y), "start", at);
  return strokeReveal(d, 1, "start", at);
}

/* ------------------------------------------------------------------------ */
/* A marca: anel, cartão, ponto                                              */
/* ------------------------------------------------------------------------ */

function anelSvg(f) {
  if (f < T.sweep1[0] || f >= T.apagaAnel[1]) return "";
  const r0 = RING.r - RING.w / 2;
  const r1 = RING.r + RING.w / 2;
  let out = "";
  if (f < T.ringReset) {
    // aceso: desenha-se na volta (270°), espera a causa, e fecha com o 4º L
    const a = 270 * prog(f, T.sweep1[0], T.sweep1[1], "desenhar") + 90 * prog(f, T.sweep2[0], T.sweep2[1], "mover");
    if (a > 0.05) out += el("path", { d: sectorPath(C.x, C.y, r0, r1, -135, -135 + a), fill: N.terracota });
    // nós onde as linhas chegam, quando a volta passa
    for (const b of BLOCOS) {
      const k = prog(f, passaAnel(b), passaAnel(b) + 6, "ponto");
      if (k > 0) {
        const q = polar(RING.r, ANG[b]);
        out += el("circle", { cx: q.x, cy: q.y, r: 5.5 * k, fill: N.branco, stroke: CREME, "stroke-width": 1.75 });
      }
    }
    return out;
  }
  // fraco (paridade de contraste) até o gesto final, que o apaga para trás (anti-horário)
  const a = 360 * (1 - prog(f, T.apagaAnel[0], T.apagaAnel[1], "mover"));
  if (a > 0.05) out += el("path", { d: sectorPath(C.x, C.y, r0, r1, -135, -135 + a), fill: ANEL_FRACO });
  return out;
}

const cartaoPath = (h) => {
  const r = Math.min(6 * MS, h); // o raio de fora do L da marca (6 unidades)
  const x0 = C.x - h;
  const y0 = C.y - h;
  const w = 2 * h;
  return `M${n(x0)} ${n(y0 + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0 + r)} ${n(y0)}H${n(x0 + w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0 + w)} ${n(y0 + r)}V${n(y0 + w - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0 + w - r)} ${n(y0 + w)}H${n(x0 + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x0)} ${n(y0 + w - r)}Z`;
};

function cartaoState(f) {
  const selos = {};
  for (const b of BLOCOS) selos[b] = prog(f, T.selos[b][0], T.selos[b][1], "entrar");
  return {
    luz: luzOf(f),
    selos,
    liga: prog(f, T.liga[0], T.liga[1], "desenhar"),
    causa: prog(f, T.causa[0], T.causa[1], "ponto"),
    seta: prog(f, T.seta[0], T.seta[1], "entrar"),
    acao: prog(f, T.acao[0], T.acao[1], "entrar"),
    eixos: prog(f, T.eixos[0], T.eixos[1], "entrar"),
    hist: prog(f, T.hist[0], T.hist[1], "desenhar"),
    sem: prog(f, T.sem[0], T.sem[1], "desenhar"),
    com: prog(f, T.com[0], T.com[1], "desenhar"),
    area: prog(f, T.area[0], T.area[1], "entrar"),
    pontas: prog(f, T.pontas[0], T.pontas[1], "ponto"),
    escolha: prog(f, T.escolha[0], T.escolha[1], "mover"),
    anda: prog(f, T.anda[0], T.anda[1], "mover"),
    feito: prog(f, T.feito[0], T.feito[1], "ponto"),
  };
}

/** o ✦ da Sinapse (só com ESTRELA_AZUL): preso na borda de cima do cartão, entre os colchetes */
function estrelaSvg(f) {
  if (!ESTRELA_AZUL) return "";
  const k = prog(f, T.luz[1] - 2, T.luz[1] + 4, "ponto") * (1 - prog(f, T.apaga[0], T.apaga[0] + 5, "sair"));
  if (k <= 0.01) return "";
  const x = C.x;
  const y = C.y - HALF;
  const R = 15 * k;
  const d = `M${n(x)} ${n(y - R)}Q${n(x)} ${n(y)} ${n(x + R)} ${n(y)}Q${n(x)} ${n(y)} ${n(x)} ${n(y + R)}Q${n(x)} ${n(y)} ${n(x - R)} ${n(y)}Q${n(x)} ${n(y)} ${n(x)} ${n(y - R)}Z`;
  return el("path", { d, fill: AZUL_SINAPSE, stroke: N.papel, "stroke-width": 2, "stroke-linejoin": "round" });
}

function cartaoSvg(ctx, f) {
  const a = aberturaOf(f);
  // menor que o ponto (que sobe por trás), o cartão some: o ponto aparece inteiro
  if (a <= 0.03 || (f >= T.close[0] && HALF * a < RING.dot + 1)) return "";
  const h = HALF * a;
  const d = cartaoPath(h);
  // o cartão é escuro (tela desligada); a luz é uma faixa que varre dentro da silhueta
  let out = el("path", { d, fill: N.marfim });
  const aberto = a >= 0.999 && f < T.close[0];
  if (aberto) {
    const st = cartaoState(f);
    const em = (body) => `<g transform="translate(${n(C.x - HALF)} ${n(C.y - HALF)})">${body}</g>`;
    // os selos chegam com o cartão ainda escuro e ficam (a luz passa por baixo deles)
    if (f < T.luz[1]) out += em(conteudo({ ...st, luz: 0 }, ctx, SELO));
    const y0 = bordaLuz(f);
    if (y0 !== null) {
      const aceso = el("path", { d, fill: PAPEL_CARTAO }) + em(conteudo({ ...st, luz: 1 }, ctx, SELO));
      if (y0 <= C.y - HALF + 0.01) out += aceso;
      else {
        out += `<g clip-path="${recorteLuz(ctx, y0)}">${aceso}</g>`;
        // a borda reta da varredura (só no trecho reto do cartão, longe dos cantos arredondados)
        const r = 6 * MS;
        const dy = Math.abs(y0 - C.y);
        const meia = dy <= HALF - r ? HALF : HALF - r + Math.sqrt(Math.max(0, r * r - (dy - (HALF - r)) ** 2));
        if (meia > 8) out += el("path", { d: `M${n(C.x - meia + 3)} ${n(y0)}H${n(C.x + meia - 3)}`, stroke: tintaDia(0.55, PAPEL_CARTAO), "stroke-width": 1.75 });
      }
    }
  }
  out += el("path", { d, fill: "none", stroke: MOLDURA, "stroke-width": 1.75 });
  out += estrelaSvg(f);
  return out;
}

/** o ponto: a semente do pôster, o centro da marca e o botão ✓ do gerente */
function pontoSvg(f) {
  let s = pulse(f, T.breath[0], T.breath[1], 1.06, "mover", T.breath[2]) * pulse(f, T.breath2[0], T.breath2[1], 1.04, "mover", T.breath2[2]);
  const [i0, i1, i2] = T.inhale;
  if (f > i0 && f < i1) s *= lerp(1, 0.94, prog(f, i0, i1, "sair"));
  else if (f >= i1 && f < i2) s *= lerp(0.94, 1, prog(f, i1, i2, "entrar"));
  const desce = f < T.rise[0] ? prog(f, T.drop[0], T.drop[1], "mover") : 1 - prog(f, T.rise[0], T.rise[1], "mover");
  const x = C.x;
  const y = lerp(C.y, BOTAO.y, desce);
  let r = lerp(RING.dot, BOTAO.r, desce) * s;
  r *= f < T.tap + 3 ? lerp(1, 0.86, prog(f, T.tap, T.tap + 3, "mover")) : lerp(0.86, 1, prog(f, T.tap + 3, T.tap + 10, "entrar")) * pulse(f, T.tap + 3, T.tap + 12, 1.08);
  let out = "";
  const anel = f < T.btnOut[0] ? prog(f, T.btn[0], T.btn[1], "ponto") : 1 - prog(f, T.btnOut[0], T.btnOut[1], "sair");
  if (anel > 0.01) out += el("circle", { cx: x, cy: y, r: BOTAO.anel * anel, fill: N.papel, stroke: CREME, "stroke-width": 2.25 });
  out += el("circle", { cx: x, cy: y, r, fill: N.terracota });
  const ck = f < T.checkOff[0] ? prog(f, T.check[0], T.check[1], "desenhar") : 1 - prog(f, T.checkOff[0], T.checkOff[1], "desenhar");
  if (ck > 0) out += strokeReveal(checkD(x, y, 22), ck, f < T.checkOff[0] ? "start" : "end", { stroke: CREME, "stroke-width": 3.25, "stroke-linecap": "round", "stroke-linejoin": "round" });
  const u = lin(f, T.ripple[0], T.ripple[1]);
  if (u > 0 && u < 1) out += el("circle", { cx: x, cy: y, r: lerp(BOTAO.anel, 58, prog(u, 0, 1, "entrar")), fill: "none", stroke: CREME, "stroke-width": 2, "stroke-opacity": +(0.8 * (1 - prog(u, 0.2, 1, "desenhar"))).toFixed(3) });
  return out;
}

/* ------------------------------------------------------------------------ */
/* O gerente, decoração                                                      */
/* ------------------------------------------------------------------------ */

/** o tablet do gerente, aceso (cores do dia), junto ao peito com a luva por cima */
function tabletGerente(m) {
  const H = m.H;
  const w = 1.15 * H;
  const h = 1.5 * H;
  const cx = m.x - 0.3 * H;
  const cy = m.y - 0.3 * H;
  let s = `<rect x="${n(cx - w / 2)}" y="${n(cy - h / 2)}" width="${n(w)}" height="${n(h)}" rx="${n(0.14 * H)}" fill="${N.papel}" ${st(2.25, CREME)}/>`;
  s += `<rect x="${n(cx - w / 2 + 0.13 * H)}" y="${n(cy - h / 2 + 0.15 * H)}" width="${n(w - 0.26 * H)}" height="${n(h - 0.3 * H)}" rx="${n(0.05 * H)}" fill="${D.salvia200}"/>`;
  s += `<circle cx="${n(cx)}" cy="${n(cy - 0.12 * H)}" r="${n(0.2 * H)}" fill="${N.terracota}"/>`;
  return `<g transform="rotate(-8 ${n(cx)} ${n(cy)})">${s}</g>`;
}

function gerenteSvg(f) {
  // o toque com a mão de trás (a da frente segura o tablet): a mão sobe em linha reta até o botão
  const t = prog(f, T.reach[0], T.reach[1], "entrar") * (1 - prog(f, T.down[0], T.down[1], "mover"));
  const G = GERENTE;
  const alvo = { x: lerp(G.repouso.x, G.alvo.x, t), y: lerp(G.repouso.y, G.alvo.y, t) };
  const corpo = pessoa({
    x: G.x,
    base: G.base,
    H: G.H,
    lado: 1,
    cores: COR_GENTE.gerente,
    pose: { tipo: "emPe", seguraJuntoAoPeito: 1, tras: { alvo }, inclinaCabeca: -10 - 4 * t, passo: 0.5 },
    segura: { frente: tabletGerente },
    maoSobreObjeto: true,
  });
  return el("path", { d: CHAO_GERENTE, fill: "none", stroke: MOLDURA, "stroke-width": 1.75 }) + corpo;
}

const DECOR = [
  { id: "hachura", kind: "hatch", r: { x: 165, y: 296, w: 27, h: 90 } },
  { id: "creme", kind: "sq", r: { x: 150, y: 438, w: 18, h: 18 }, fill: N.carvao },
  { id: "barra", kind: "bar", r: { x: 276, y: 806, w: 96, h: 22 }, fill: N.terracota200, cap: N.terracota },
  { id: "salvia", kind: "bar", r: { x: 1248, y: 296, w: 27, h: 104 }, fill: N.salvia, cap: N.salvia800, vertical: true },
  { id: "mostarda", kind: "sq", r: { x: 1244, y: 428, w: 34, h: 34 }, fill: N.mostarda },
  { id: "vazado", kind: "hollow", r: { x: 1292, y: 474, w: 18, h: 18 } },
];

function decorSvg(c) {
  const r = c.r;
  const rect = (q, fill, extra = {}) => el("rect", { x: q.x, y: q.y, width: q.w, height: q.h, fill, stroke: MOLDURA, "stroke-width": 1.75, ...extra });
  switch (c.kind) {
    case "sq":
      return rect(r, c.fill);
    case "hollow":
      return rect(r, N.branco, { stroke: CREME, "stroke-width": 1.75 });
    case "hatch": {
      let s = rect(r, N.papel);
      for (let y = r.y + 6; y < r.y + r.h - 3; y += 6.5) s += `<path d="M${n(r.x + 4)} ${n(y)}H${n(r.x + r.w - 4)}" stroke="${CREME}" stroke-width="1.5"/>`;
      return s;
    }
    case "bar": {
      const v = !!c.vertical;
      const capL = v ? r.w : r.h;
      const body = v ? { x: r.x, y: r.y, w: r.w, h: r.h - capL } : { x: r.x, y: r.y, w: r.w - capL, h: r.h };
      const cap = v ? { x: r.x, y: r.y + r.h - capL, w: r.w, h: capL } : { x: r.x + r.w - capL, y: r.y, w: capL, h: r.h };
      return rect(body, c.fill) + rect(cap, c.cap);
    }
    default:
      return "";
  }
}

/** pontas livres (conector com ponto mostarda), presas aos ladrilhos */
const PONTAS = [
  { a: { x: 600, y: 114 }, b: { x: 600, y: 72 } },
  { a: { x: 1104, y: 786 }, b: { x: 1104, y: 826 } },
];
function pontasSvg() {
  let s = "";
  for (const p of PONTAS) {
    s += el("path", { d: `M${p.a.x} ${p.a.y}L${p.b.x} ${p.b.y}`, stroke: tinta(0.4), "stroke-width": 1.5 });
    s += el("circle", { cx: p.b.x, cy: p.b.y, r: 6.5, fill: N.mostarda, stroke: MOLDURA, "stroke-width": 1.5 });
  }
  return s;
}

/* ------------------------------------------------------------------------ */
/* As camadas e o filme                                                      */
/* ------------------------------------------------------------------------ */

export const LAYER_KEYS = Object.freeze([
  // 1. o que fica por baixo de tudo: pontas livres e as quatro linhas
  "pontas",
  ...BLOCOS.map((b) => `linha.${b}`),
  // 2. as janelas (cena e ladrilho de cada bloco)
  "janela.salao", "janela.salaoMapa", "janela.kds", "janela.cozinha",
  "janela.caixa", "janela.caixaLista", "janela.entregaMapa", "janela.entrega",
  // 3. decoração
  ...DECOR.map((c) => `deco.${c.id}`),
  // 4. portas e sinais (por cima das janelas)
  ...BLOCOS.map((b) => `porta.${b}`),
  ...BLOCOS.map((b) => `sinal.${b}`),
  // 5. a marca: anel, o ponto (POR BAIXO do cartão: sobe por trás dele), o cartão, os quatro L;
  // 6. o gerente (a mão por cima do botão)
  "anel",
  "ponto",
  "cartao",
  ...BLOCOS.map((b) => `canto.${b}`),
  "gerente",
]);
const AT = new Map(LAYER_KEYS.map((k, i) => [k, i]));

/** buildFilm({ raw }) → o filme. raw desliga o atalho "fim = pôster" (a validação prova que ele chega lá). */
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
        if (!errors.has(key)) errors.set(key, String(e?.stack || e?.message || e));
      }
    };
    const sal = salaoState(f);
    const coz = cozinhaState(f);
    const cai = caixaState(f);
    const ent = entregaState(f);
    put("pontas", () => pontasSvg());
    for (const b of BLOCOS) put(`linha.${b}`, () => linhaSvg(b, f));
    put("janela.salao", (ctx) => janela(ctx, "salao", salaoCena(sal), SALAO.piso));
    put("janela.salaoMapa", (ctx) => janela(ctx, "salaoMapa", salaoMapa(sal)));
    put("janela.kds", (ctx) => janela(ctx, "kds", kds(coz.kds), KDS.prateleira));
    put("janela.cozinha", (ctx) => janela(ctx, "cozinha", cozinhaCena(coz.cena), COZINHA.piso));
    put("janela.caixa", (ctx) => janela(ctx, "caixa", caixaCena(cai), CAIXA.balcao, molduraCaixa(f)));
    put("janela.caixaLista", (ctx) => janela(ctx, "caixaLista", caixaLista(cai)));
    put("janela.entregaMapa", (ctx) => janela(ctx, "entregaMapa", entregaMapa(ent.mapa)));
    put("janela.entrega", (ctx) => janela(ctx, "entrega", entregaCena(ent.cena), ENTREGA.calcada));
    for (const c of DECOR) put(`deco.${c.id}`, () => decorSvg(c));
    for (const b of BLOCOS) put(`porta.${b}`, () => portaSvg(b, f));
    for (const b of BLOCOS) put(`sinal.${b}`, () => sinalSvg(b, f));
    put("anel", () => anelSvg(f));
    put("ponto", () => pontoSvg(f));
    put("cartao", (ctx) => cartaoSvg(ctx, f));
    for (const b of BLOCOS) put(`canto.${b}`, (ctx) => cantoSvg(b, f, ctx));
    put("gerente", () => gerenteSvg(f));
    return out;
  }
  const draw = (f, ctx) => layers(f, () => ctx).join("");
  return { duration: DURATION, frames: TOTAL, draw, layers, LAYER_KEYS, errors, CUES: T, SCENES };
}

/**
 * MODELO DE FILME DE SEÇÃO — o mínimo que já cumpre o contrato do ao vivo do login
 * (worker → motion-frames.js → player.ts), com o motor e o kit de arte do login.
 * Copie esta pasta para art/site-motions/<filme>/ e troque a cena; o README desta
 * pasta-mãe diz como rodar palco, captura, validação, folhas e prévia.
 *
 * A cena (só para provar o contrato, não é roteiro): duas janelas ligadas por um
 * conector; no Salão o garçom chama, a ficha do pedido anda pelo conector até a
 * Cozinha, a moldura dela acende, a comanda desce, o cozinheiro ergue o braço, a
 * cliente acena lá fora; tudo volta e a ficha renasce no nó do Salão. Q 0 é o pôster.
 *
 * O CONTRATO (o que as ferramentas e o player esperam deste módulo):
 *   1. Tudo é função PURA do quadro f (nada de relógio, acaso, estado entre quadros).
 *   2. TOTAL = 480 quadros a 30 fps (16,0 s); q 480 ≡ q 0. Aqui q 468–479 e q 0–13 são o
 *      pôster parado (CUES.still / CUES.poster); layers() devolve o q 0 a partir de
 *      CUES.still, e buildFilm({ raw: true }) desliga esse atalho para a validação provar
 *      que o filme CHEGA ao pôster sozinho.
 *   3. LAYER_KEYS: as camadas, estáveis e na ordem de desenho. layers(f, ctxFor) devolve
 *      UMA string por chave em todo quadro ("" quando a camada está vazia); cada camada
 *      pede os recortes ao próprio contexto ctxFor(i) (o ao vivo dá um por camada, com
 *      ids `lm<i>-k<n>`). draw(f, ctx) = layers(f, () => ctx).join("").
 *      Quebre o quadro em pedaços que mudam em momentos diferentes (cada janela, cada nó,
 *      a ficha, a gente): o worker só reenvia o que mudou dentro da camada que mudou.
 *   4. SVG gerado só com tags e atributos entre aspas duplas, sem texto solto (o worker
 *      analisa a árvore; texto ou tag torta = a camada inteira de novo a cada mudança).
 *   5. POSTER (pôster vetorial e modo parado) e START_FRAME (abertura do ao vivo) dentro do
 *      laço; MASTER e BACKGROUND (o fundo REAL da seção, 00-secoes.md) declarados.
 *   6. CALM_ZONES: onde o HTML da seção fica por cima do filme (só fundo, sem movimento).
 * `node validate.mjs --film _modelo` (em art/login-motion-flat) confere tudo isso, inclusive
 * o player em Node reproduzindo cada quadro a partir dos remendos.
 *
 * Imports: só o motor e a arte do login, pelo prefixo
 * ../../../restaurant-os/apps/web/src/auth/brand-motion/ (na fase 2, a cópia para o site
 * troca esse prefixo pelo da cópia do motor em siteMaWall/src/film/).
 */
import { PALETTE as P, STROKE, FIGURE } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import {
  FPS, n, el, prog, lin, pulse, wave, inkOver, polylineD, polylineLength, pointAlong, windowSvg, strokeAttrs,
} from "../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { pessoa, ELENCO, OBJETOS } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { caixa, barras } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";
import { paraNoite } from "../style-noturno.js"; // só na versão noturna (buildFilm({ noite: true }))

/* ------------------------------------------------------------------------ */
/* Quadro e laço                                                             */
/* ------------------------------------------------------------------------ */

export const TOTAL = 480; // q 0–479; q 480 ≡ q 0
export const DURATION = TOTAL / FPS; // 16,0 s
/**
 * Master do filme (px), pela seção em 00-secoes.md (o login é 1440 × 1440): #jornada 1440 × 1080
 * (4:3), #visao e #canais 1440 × 810 (16:9), #sinapse 1440 × 900 (16:10). O modelo usa o de #visao.
 */
export const MASTER = Object.freeze({ w: 1440, h: 810 });
/**
 * O fundo REAL da seção (00-secoes.md): a borda do filme some na página. As seções claras
 * ficam sobre o body, #f3efe7 (= PALETTE.marfim, NÃO o papel #fbf9f5 do login): janela neutra
 * aqui é papel ou branco, nunca marfim. #sinapse é #171719 (style-noturno.js).
 */
export const BACKGROUND = "#f3efe7";
/** Seção do site onde o filme mora (as vistas medidas do palco e os compostos de review/secao.mjs). */
export const SECTION = "#visao";
/** Pôster vetorial e modo parado; e o quadro em que o ao vivo começa. */
export const POSTER = 0;
export const START_FRAME = 0;
/**
 * Faixa sempre visível (00-secoes.md, #visao): o que aparece em todo tamanho da seção (o celular
 * corta as laterais em 4:3, o desktop corta ~28 px em cima e embaixo). A ação principal mora nela.
 */
export const ALWAYS_VISIBLE = Object.freeze({ x: 180, y: 28, w: 1080, h: 754 });
/**
 * Onde nada pode mexer (px do master): só fundo. Em #visao nenhum texto da seção fica por cima
 * do filme (a cabeça termina 64 px acima), então o modelo usa as duas laterais que o celular
 * corta: o que mora ali some no celular. Num filme com texto por cima, a zona é o retângulo do
 * texto (com `texto: "#hex"` para conferir o contraste).
 */
export const CALM_ZONES = Object.freeze({
  "fora.esq": Object.freeze({ x: 0, y: 0, w: 180, h: 810 }),
  "fora.dir": Object.freeze({ x: 1260, y: 0, w: 180, h: 810 }),
});

/* ------------------------------------------------------------------------ */
/* T — a folha de tempo (quadros). Toda deixa do filme mora aqui.            */
/* ------------------------------------------------------------------------ */

export const T = Object.freeze({
  poster: [0, 13], // pôster parado (e de novo em q 468–479)
  chama: [16, 28, 60, 72], // o garçom ergue a mão (chama) e baixa
  viagem: [84, 138], // a ficha anda pelo conector do Salão até a Cozinha
  chega: 138, // encaixa no nó da Cozinha
  ativa: [138, 142, 282, 290], // a moldura da Cozinha acende e apaga
  comanda: { entra: [142, 156], sai: [282, 292] }, // a comanda desce no trilho e recolhe
  braco: [150, 162, 262, 276], // o cozinheiro ergue o braço
  acena: [172, 184, 226, 240], // a cliente lá fora acena (uma ação por vez: depois do cozinheiro)
  feito: [146, 152, 380, 388], // o ponto "feito" no nó da Cozinha nasce e some
  deriva: [300, 440], // repouso: a barra decorativa deriva 4 px e volta
  renasce: [404, 416], // a ficha renasce no nó do Salão (volta ao pôster)
  still: 468, // daqui ao fim: o pôster
});
export const CUES = T;

/** Rótulos da prévia e da folha de quadros-chave. */
export const SCENES = Object.freeze([
  [0, "pôster"], [16, "o garçom chama"], [84, "a ficha anda"], [138, "chega à Cozinha"],
  [150, "a Cozinha responde"], [172, "a cliente acena"], [300, "repouso"], [404, "a ficha renasce"], [468, "repouso ≡ q 0"],
]);
export const KEYFRAMES = Object.freeze([
  [0, "pôster"], [22, "chama"], [111, "no caminho"], [140, "chega"], [160, "comanda e braço"], [180, "acena"], [340, "repouso"], [410, "renasce"],
]);

/* ------------------------------------------------------------------------ */
/* Layout (px do master; grade de 48)                                        */
/* ------------------------------------------------------------------------ */

const A = { x: 240, y: 216, w: 384, h: 336 }; // Salão
const B = { x: 864, y: 264, w: 336, h: 288 }; // Cozinha
const PISO_A = 288; // topo do chão (y local)
const PISO_B = 240;
const NO_A = { x: A.x + A.w, y: 408 }; // nó vazado na borda do Salão
const NO_B = { x: B.x, y: 360 }; // nó vazado na borda da Cozinha
const CAMINHO = [NO_A, { x: 744, y: 408 }, { x: 744, y: 360 }, NO_B]; // conector ortogonal
const CAMINHO_LEN = polylineLength(CAMINHO);
const PONTA = { a: { x: B.x + B.w / 2, y: B.y + B.h }, b: { x: B.x + B.w / 2, y: B.y + B.h + 48 } }; // ponta livre
const CHAO = { x0: 696, x1: 840, y: 672 }; // linha de chão da cliente, fora das janelas
const BARRA = { x: 264, y: 600, w: 144, h: 27 }; // barra decorativa com tampa
const NODE_R = 12;
const FICHA_R = 14;
const HALO = 6;

/**
 * As tintas do traço com alfa, já compostas sobre o fundo em que o filme desenha (o inkOver
 * do motor compõe sobre o papel do login): conector 40 %, nó e chão 55 %, moldura 55 → 92 %.
 */
const tintas = (fundo) => ({
  fundo,
  conn: inkOver(0.4, fundo),
  node: inkOver(0.55, fundo),
  moldura: (ativa) => ({ color: inkOver(0.55 + 0.37 * ativa, fundo), width: STROKE.janela + (2.6 - STROKE.janela) * ativa }),
});

/* ------------------------------------------------------------------------ */
/* Peças                                                                     */
/* ------------------------------------------------------------------------ */

/** 0 → 1 → 0 entre [a, b, c, d] (sobe em a–b, fica, desce em c–d). Fecha em 0 exato. */
const sobeDesce = (f, [a, b, c, d], e = "entrar") => prog(f, a, b, e) * (1 - prog(f, c, d, "mover"));

function conector(k) {
  return el("path", { d: polylineD(CAMINHO), fill: "none", stroke: k.conn, "stroke-width": STROKE.conector, "stroke-linejoin": "round" });
}

function ponta(k) {
  const d = `M${n(PONTA.a.x)} ${n(PONTA.a.y)}V${n(PONTA.b.y)}`;
  return el("path", { d, stroke: k.conn, "stroke-width": STROKE.conector }) + el("circle", { cx: PONTA.b.x, cy: PONTA.b.y, r: 6.5, fill: P.mostarda, stroke: k.node, "stroke-width": STROKE.conector });
}

/** Janela do Salão: chão, mesa, garçom (camadas do motor: chao/objetos/pessoas). */
function janelaA(ctx, f, k) {
  const chama = sobeDesce(f, T.chama);
  const chao = caixa(-2, PISO_A, A.w + 4, A.h - PISO_A + 2, P.terracota200, { sw: 0 }) + el("path", { d: `M0 ${PISO_A}H${A.w}`, stroke: P.carvao, "stroke-width": STROKE.contorno });
  const mesa = caixa(196, 214, 132, 12, P.terracota900, { r: 3 }) + caixa(256, 226, 12, PISO_A - 226, P.terracota900) + caixa(206, 196, 40, 18, P.branco, { r: 4 }) + caixa(276, 192, 18, 22, P.mostarda200, { r: 3 });
  const garcom = pessoa({ x: 118, base: PISO_A, H: FIGURE.H.cena, cores: ELENCO.garcom, lado: 1, pose: { tipo: "emPe", bracoErguido: 0.85 * chama, tras: { a1: -8, a2: 70 } }, segura: { tras: OBJETOS.tablet } });
  return windowSvg(ctx, {
    rect: A,
    fill: P.terracota100,
    piso: PISO_A,
    layers: [
      { name: "chao", svg: chao, kind: "subir", p: 1 },
      { name: "objetos", svg: mesa, kind: "subirChao", p: 1 },
      { name: "pessoas", svg: garcom, kind: "deslizar", p: 1 },
    ],
    frame: k.moldura(0),
  });
}

/** Janela da Cozinha: chão, bancada, cozinheiro e a comanda que desce do trilho (layerMotion). */
function janelaB(ctx, f, k) {
  const ativa = sobeDesce(f, T.ativa);
  const braco = sobeDesce(f, T.braco);
  const [e0, e1] = T.comanda.entra;
  const [s0, s1] = T.comanda.sai;
  // presença da comanda: entra descendo do trilho (motor: "descer"), sai recolhendo ("recolher")
  const pCom = f < s0 ? prog(f, e0, e1, "entrar") : 1 - prog(f, s0, s1, "sair");
  const chao = caixa(-2, PISO_B, B.w + 4, B.h - PISO_B + 2, P.mostarda200, { sw: 0 }) + el("path", { d: `M0 ${PISO_B}H${B.w}`, stroke: P.carvao, "stroke-width": STROKE.contorno });
  const bancada = caixa(150, 176, 168, PISO_B - 176, P.branco) + caixa(176, 160, 46, 16, P.carvao, { r: 3 }) + caixa(246, 160, 46, 16, P.carvao, { r: 3 });
  const trilho = el("path", { d: `M168 36H312`, stroke: P.carvao, "stroke-width": STROKE.contorno, "stroke-linecap": "round" });
  const comanda = caixa(212, 36, 56, 76, P.branco, { r: 3 }) + caixa(212, 36, 56, 14, P.terracota500, { r: 3 }) + barras(222, 66, 4, 36);
  const cozinheiro = pessoa({ x: 86, base: PISO_B, H: FIGURE.H.cena, cores: ELENCO.cozinheiro, lado: 1, pose: { tipo: "emPe", bracoErguido: braco } });
  return windowSvg(ctx, {
    rect: B,
    fill: P.mostarda100,
    piso: PISO_B,
    layers: [
      { name: "chao", svg: chao, kind: "subir", p: 1 },
      { name: "objetos", svg: bancada + trilho, kind: "subirChao", p: 1 },
      { name: "suspensos", svg: comanda, kind: f < s0 ? "descer" : "recolher", p: pCom, opts: { dist: 90 } },
      { name: "pessoas", svg: cozinheiro, kind: "deslizar", p: 1 },
    ],
    frame: k.moldura(ativa),
  });
}

/** Nó vazado; o da Cozinha pulsa na chegada e ganha o ponto sálvia "feito". */
function no(p, f, cozinha) {
  const s = cozinha ? pulse(f, T.chega, T.chega + 10, 1.3, "mover", T.chega + 3) : 1;
  let out = el("circle", { cx: p.x, cy: p.y, r: NODE_R * s, fill: P.branco, ...strokeAttrs() });
  const feito = cozinha ? sobeDesce(f, T.feito, "ponto") : 0;
  if (feito > 0.001) out += el("circle", { cx: p.x, cy: p.y, r: 5.5 * feito * s, fill: P.salvia, stroke: P.carvao, "stroke-width": STROKE.detalhe });
  return out;
}

/** A ficha do pedido: parada no nó do Salão (pôster), anda, afunda no nó da Cozinha, renasce. */
function ficha(f, k) {
  const [v0, v1] = T.viagem;
  let pos = NO_A;
  let s = 1;
  if (f >= v0 && f < T.renasce[0]) {
    pos = pointAlong(CAMINHO, CAMINHO_LEN * prog(f, v0, v1, "mover"));
    s = 1 - prog(f, T.chega, T.chega + 8, "sair"); // afunda no nó
  } else if (f >= T.renasce[0]) s = prog(f, T.renasce[0], T.renasce[1], "ponto");
  if (s <= 0) return "";
  const r = FICHA_R * s;
  return (
    el("circle", { cx: pos.x, cy: pos.y, r: r + HALO * s, fill: k.fundo }) + // halo de fundo: a ficha se solta do conector
    el("circle", { cx: pos.x, cy: pos.y, r, fill: P.terracota500, ...strokeAttrs(2.5) }) +
    el("circle", { cx: pos.x, cy: pos.y, r: 0.34 * r, fill: P.branco })
  );
}

/** Lá fora: linha de chão e a cliente (figurante, H 13), que acena depois da Cozinha. */
function gente(f, k) {
  const acena = sobeDesce(f, T.acena);
  const chao = el("path", { d: `M${CHAO.x0} ${CHAO.y}H${CHAO.x1}`, stroke: k.node, "stroke-width": STROKE.janela });
  const cliente = pessoa({ x: 768, base: CHAO.y, H: FIGURE.H.figurante, cores: ELENCO.cliente, lado: 1, pose: { tipo: "emPe", frenteMix: { para: { a1: 128, a2: 48 }, t: acena }, maoAberta: acena > 0.5 } });
  return chao + cliente;
}

/** Barra decorativa com tampa (periferia), derivando no repouso. */
function barra(f, k) {
  const dx = wave(f, T.deriva[0], T.deriva[1], 4, 1);
  const x = BARRA.x + dx;
  return (
    el("rect", { x, y: BARRA.y, width: BARRA.w - 27, height: BARRA.h, fill: P.salvia200, stroke: k.node, "stroke-width": STROKE.janela }) +
    el("rect", { x: x + BARRA.w - 27, y: BARRA.y, width: 27, height: BARRA.h, fill: P.terracota900, stroke: k.node, "stroke-width": STROKE.janela })
  );
}

/* ------------------------------------------------------------------------ */
/* As camadas e o filme                                                      */
/* ------------------------------------------------------------------------ */

/** Camadas estáveis, na ordem de desenho (o conector por baixo: as janelas o cobrem). */
export const LAYER_KEYS = Object.freeze(["conector", "ponta", "barra", "janela.salao", "janela.cozinha", "no.salao", "no.cozinha", "ficha", "gente"]);
const AT = new Map(LAYER_KEYS.map((k, i) => [k, i]));

/**
 * buildFilm({ raw, noite }) → o filme. `art` (arte do login por loadArt) não é usada: o kit vem por import.
 * noite: a versão para o fundo escuro (#sinapse; ver ../_modelo-noite/film.js). O filme desenha com a
 * paleta do DIA sobre o PAPEL do dia e cada camada passa por paraNoite (../style-noturno.js): o papel
 * vira o fundo da seção (#171719), o carvão vira o creme e as misturas de traço ganham a paridade de
 * contraste. Um filme noturno escrito do zero pode importar a paleta de style-noturno.js direto.
 */
export function buildFilm({ raw = false, noite = false } = {}) {
  const errors = new Map();
  const tinta = tintas(noite ? P.papel : BACKGROUND);
  function layers(f, ctxFor) {
    if (!raw && f >= T.still) f = 0; // o fim do laço é o pôster (raw prova que ele chega lá sozinho)
    const out = new Array(LAYER_KEYS.length).fill("");
    const put = (key, fn) => {
      try {
        out[AT.get(key)] = fn(ctxFor(AT.get(key)));
      } catch (e) {
        errors.set(key, String(e?.message || e));
      }
    };
    put("conector", () => conector(tinta));
    put("ponta", () => ponta(tinta));
    put("barra", () => barra(f, tinta));
    put("janela.salao", (ctx) => janelaA(ctx, f, tinta));
    put("janela.cozinha", (ctx) => janelaB(ctx, f, tinta));
    put("no.salao", () => no(NO_A, f, false));
    put("no.cozinha", () => no(NO_B, f, true));
    put("ficha", () => ficha(f, tinta));
    put("gente", () => gente(f, tinta));
    return noite ? out.map(paraNoite) : out;
  }
  const draw = (f, ctx) => layers(f, () => ctx).join("");
  return { duration: DURATION, frames: TOTAL, draw, layers, LAYER_KEYS, errors, CUES: T, SCENES };
}

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O ANEL DA FICHA DO ENTREGADOR E PINTADO FORA DA CAIXA DELA.
 *
 * Foto do dono, 18/09/2026: os icones dos entregadores cortados no topo da
 * faixa. A causa nao esta na ficha — esta na FAIXA que rola. O avatar pinta o
 * estado como `box-shadow` de ate 7px POR FORA dos 44px dele (2px de anel de
 * estado, 5px de respiro "ao vivo", 7px no pico da pulsacao), e o foco do
 * teclado desenha mais 4px (2px de traco com 2px de folga). A faixa
 * reservava 2px em cima e 4px nos lados, e `overflow-y: auto` recorta tudo o
 * que passa disso.
 *
 * POR QUE ISSO SOBREVIVEU A UM PORTAO FEITO PARA ISSO. Existe desde 18/09 uma
 * conferencia no portao do navegador (`delivery-dock-fiches`), nascida de
 * outra foto do dono, e ela passou verde o tempo todo: ela compara o
 * RETANGULO da ficha com o retangulo do dock. O que aparece cortado nao e o
 * retangulo — e a tinta que a ficha poe fora dele. Medir a caixa nunca ia
 * ver, por mais vermelho que o portao soubesse ficar.
 *
 * ENTAO A CONTA E FEITA AQUI, NA FONTE, e nao no navegador: a faixa tem de
 * RESERVAR, nos quatro lados, pelo menos o maior anel que a ficha sabe
 * pintar. E uma propriedade do arquivo — nao depende de quantos entregadores
 * a base tem, de qual deles esta ao vivo, nem do instante da animacao —, e
 * roda no portao obrigatorio, onde a matriz de navegador nao roda.
 */

const css = await readFile(
  new URL("../components/delivery/delivery-v2.css", import.meta.url),
  "utf8",
);

/** Lengths em px de um valor CSS, com as funcoes (color-mix, var) removidas. */
function extensao(valor) {
  const semFuncoes = valor.replace(
    /[a-z-]+\([^()]*(?:\([^()]*\)[^()]*)*\)/gi,
    " ",
  );
  let maior = 0;
  for (const sombra of semFuncoes.split(",")) {
    const nums = [...sombra.matchAll(/(-?[\d.]+)(px|rem)?(?=[\s;]|$)/g)].map(
      (m) => (m[2] === "rem" ? Number(m[1]) * 16 : Number(m[1])),
    );
    // `dx dy blur spread`: menos de quatro medidas nao e um anel.
    if (nums.length < 4) continue;
    const [dx, dy, blur, spread] = nums;
    /*
     * SO ANEL, NAO SOMBRA AMBIENTE. Um anel tem borda dura (`blur` zero) e
     * some inteiro quando o `overflow` o corta — e isso que o dono ve como
     * icone cortado. Uma sombra difusa (`--ros-shadow-md` e 0 18px 48px
     * -20px, 46px de alcance) desbotando na beira de uma faixa que rola e o
     * comportamento normal dela; exigir 46px de respiro por causa disso
     * seria um portao pedindo o absurdo para nao ver o defeito real.
     */
    if (blur > 0) continue;
    maior = Math.max(maior, Math.abs(dx) + spread, Math.abs(dy) + spread);
  }
  return maior;
}

/** Corpos de toda regra cujo seletor menciona `alvo` — media queries inclusas. */
function corpos(alvo) {
  const saida = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) if (m[1].includes(alvo)) saida.push(m[2]);
  return saida;
}

/** O bloco de um `@keyframes`, com as chaves internas equilibradas. */
function keyframes(nome) {
  const inicio = css.indexOf(`@keyframes ${nome}`);
  if (inicio === -1) return "";
  const abre = css.indexOf("{", inicio);
  let nivel = 0;
  for (let i = abre; i < css.length; i += 1) {
    if (css[i] === "{") nivel += 1;
    else if (css[i] === "}" && (nivel -= 1) === 0)
      return css.slice(abre + 1, i);
  }
  return "";
}

function aneisDoAvatar() {
  const aneis = [];
  for (const corpo of corpos(".rd-courier-av"))
    for (const m of corpo.matchAll(/box-shadow:([^;]+);/g))
      aneis.push(extensao(m[1]));
  // O PICO DA PULSACAO CONTA. O estado de repouso pede 5px e o keyframe leva
  // a 7px: reservar so os 5 devolve o corte por meio segundo a cada volta.
  for (const m of keyframes("rd-courier-live-ring").matchAll(
    /box-shadow:([^;]+);/g,
  ))
    aneis.push(extensao(m[1]));
  return aneis;
}

function reservaDaFaixa() {
  const reservas = [];
  for (const corpo of corpos(".rd-fiches")) {
    const m = /(?:^|[;{\s])padding:([^;]+);/.exec(corpo);
    if (!m) continue;
    const lados = m[1]
      .trim()
      .split(/\s+/)
      .map((v) =>
        v.endsWith("rem") ? Number.parseFloat(v) * 16 : Number.parseFloat(v),
      );
    const [cima, direita = cima, baixo = cima, esquerda = direita] = lados;
    reservas.push({ cima, direita, baixo, esquerda });
  }
  return reservas;
}

test("a leitura acha o que tem de achar — senao o resto nao vale nada", () => {
  const aneis = aneisDoAvatar();
  assert.ok(
    aneis.length >= 4,
    `li ${aneis.length} aneis no avatar; o arquivo declara mais que isso e ` +
      "uma leitura que devolve pouco passaria verde por nao achar nada",
  );
  assert.ok(
    Math.max(...aneis) >= 5,
    "o maior anel lido ficou abaixo de 5px, e o respiro `ao vivo` sozinho " +
      "ja e 5px: a leitura esta quebrada",
  );
  assert.ok(reservaDaFaixa().length > 0, "nao achei o padding de .rd-fiches");
});

test("a faixa que rola reserva os quatro lados do maior anel da ficha", () => {
  const anel = Math.max(...aneisDoAvatar());
  for (const reserva of reservaDaFaixa()) {
    for (const [lado, valor] of Object.entries(reserva)) {
      assert.ok(
        valor >= anel,
        `a faixa dos entregadores reserva ${valor}px em "${lado}" e a ficha ` +
          `pinta ate ${anel}px fora da caixa: com \`overflow-y: auto\` isso ` +
          "aparece como icone cortado na tela do dono (foto de 18/09/2026). " +
          "Aumente o padding de .rd-fiches e compense na margem, para a faixa " +
          "ocupar o mesmo espaco de antes.",
      );
    }
  }
});

test("o foco do teclado tambem cabe na faixa", () => {
  /*
   * O anel de foco e desenhado na FICHA (o botao), nao no avatar, e o topo do
   * botao e o topo do avatar — a ficha nao tem padding. Entao ele precisa do
   * mesmo espaco: traco + folga.
   */
  const corpo = corpos(".rd-courier:focus-visible")[0] ?? "";
  const traco = /outline:\s*([\d.]+)px/.exec(corpo);
  const folga = /outline-offset:\s*([\d.]+)px/.exec(corpo);
  assert.ok(traco && folga, "nao achei o anel de foco da ficha");
  const preciso = Number(traco[1]) + Number(folga[1]);
  assert.ok(preciso >= 4, "leitura do foco quebrada");
  for (const reserva of reservaDaFaixa())
    for (const [lado, valor] of Object.entries(reserva))
      assert.ok(
        valor >= preciso,
        `a faixa reserva ${valor}px em "${lado}" e o foco do teclado pede ` +
          `${preciso}px: quem navega por Tab veria o proprio foco cortado.`,
      );
});

/* ==========================================================================
   O SEGUNDO RECORTE — o que este contrato deixou passar em 17/09/2026.
   ========================================================================== */

/**
 * ESTE ARQUIVO MEDIU O RECORTE DE FORA E ESQUECEU O DE DENTRO.
 *
 * Os casos acima provam que a FAIXA (`.rd-fiches`, que rola com
 * `overflow-y: auto`) reserva espaco para o maior anel. Eles passaram verdes
 * desde 17/09 — e o dono continuou vendo o icone cortado, e disse isso com
 * todas as letras: "e o icone ainda nao deu certo".
 *
 * O motivo esta escrito no comentario do caso do foco, logo acima, como uma
 * observacao de passagem: "a ficha nao tem padding". Era o defeito inteiro.
 * A ficha (`.rd-courier`) recebe `overflow: hidden` da regra da Brasa — ela
 * precisa disso para conter o circulo do toque — e o avatar encostava no topo
 * dela. O anel morria ali, UM NIVEL ANTES de chegar na faixa. Dar respiro a
 * faixa nunca ia resolver: o corte acontecia dentro.
 *
 * A licao que este caso prende: quando um elemento RECORTA e o filho dele
 * PINTA FORA DA PROPRIA CAIXA, quem tem de reservar e o recortador mais
 * proximo — e todos os recortadores acima dele.
 */

/**
 * Corpos das regras cujo seletor TERMINA em `.rd-courier` — a ficha em si,
 * nunca `.rd-courier-av`, `.rd-courier-nm` nem a lista da Brasa.
 */
function corposDaFicha() {
  const saida = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    if (m[1].trim().replace(/\s+/g, " ").endsWith(".rd-courier")) {
      saida.push(m[2]);
    }
  }
  return saida;
}

/** Padding declarado na ficha, em px por lado. */
function reservaDaFicha() {
  const saida = [];
  for (const corpo of corposDaFicha()) {
    const m = /padding:\s*([^;]+);/.exec(corpo);
    if (!m) continue;
    const partes = m[1]
      .trim()
      .split(/\s+/)
      .map((v) =>
        v.endsWith("rem") ? Number.parseFloat(v) * 16 : Number.parseFloat(v),
      );
    const [a, b = a, c = a, d = b] = partes;
    saida.push({ topo: a, direita: b, baixo: c, esquerda: d });
  }
  return saida;
}

test("a ficha RECORTA, entao a ficha tambem reserva o anel", () => {
  // Se a ficha deixasse de recortar, este caso nao teria objeto — e a brasa
  // escaparia dela. Os dois fatos andam juntos.
  const recorta = corpos(".rd-courier,").some((corpo) =>
    /overflow:\s*hidden/.test(corpo),
  );
  assert.ok(
    recorta,
    "a ficha deixou de recortar: ou a Brasa vaza, ou este contrato perdeu o alvo",
  );

  const anel = Math.max(...aneisDoAvatar());
  const reservas = reservaDaFicha();
  assert.ok(
    reservas.length > 0,
    "a ficha voltou a nao ter padding: e exatamente o defeito de 17/09, " +
      "em que a faixa reservava espaco e a ficha cortava o anel por dentro",
  );
  for (const reserva of reservas) {
    for (const [lado, valor] of Object.entries(reserva)) {
      assert.ok(
        valor >= anel,
        `a ficha reserva ${valor}px em "${lado}" e o avatar pinta ate ` +
          `${anel}px fora da caixa dele. Com \`overflow: hidden\` na propria ` +
          "ficha, isso e o icone do entregador cortado — a foto do dono, de " +
          "novo. Aumente o padding de .rd-courier e compense na largura, " +
          "para o conteudo continuar com a mesma medida.",
      );
    }
  }
});

test("o conteudo da ficha nao encolheu para pagar o respiro", () => {
  /*
   * O respiro tem de vir de FORA. Se ele viesse de dentro (padding sem
   * crescer a largura, com `box-sizing: border-box`), o nome do entregador
   * perderia 14px e o corte sairia do anel e entraria no texto — trocar um
   * defeito por outro nao e conserto.
   */
  const corpo = corposDaFicha()[0] ?? "";
  const largura = /inline-size:\s*([\d.]+)rem;/.exec(corpo);
  const padding = /padding:\s*([\d.]+)rem;/.exec(corpo);
  assert.ok(largura && padding, "nao achei largura e padding da ficha");
  const conteudo =
    Number(largura[1]) * 16 - Number(padding[1]) * 16 * 2;
  assert.ok(
    conteudo >= 56,
    `a ficha deixa ${conteudo}px para o conteudo; antes do respiro eram 56px. ` +
      "O nome do entregador perderia espaco para o anel caber.",
  );
});

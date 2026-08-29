import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  KEYBOARD_INSET_NOISE_PX,
  KEYBOARD_INSET_PROPERTY,
  keyboardInsetFrom,
} from "./keyboard-inset.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (caminho) => readFileSync(join(raiz, caminho), "utf8");

/**
 * O QUE O DEDO DO GARÇOM ALCANÇA — e o que estava tapado.
 *
 * Quatro defeitos da mesma família, todos "o controle está na tela mas o dedo
 * não chega nele", todos encontrados na mesma passada:
 *
 *  1. A faixa de conexão era `position: fixed; top: 4.1rem; z-index: 45`, e
 *     pousava EXATAMENTE sobre o `.wt-backbar` — o botão Voltar e o H1 com o
 *     código da mesa. Offline ela não some sozinha: o garçom ficava preso na
 *     tela de pedido ou de pagamento, tocando numa faixa que parecia um botão
 *     morto. Duas faixas simultâneas ainda se sobrepunham entre si.
 *  2. No checkout a barra fixa de ação cobria os últimos ~55px do fluxo, e o
 *     último elemento do fluxo é o `wt-toast-error` do pagamento recusado. O
 *     operador rolava até o fim, não lia o motivo, e a CTA continuava viva
 *     logo ali — receita de cobrança duplicada com cliente na frente.
 *  3. O teclado virtual escondia TODAS as barras fixas: sem
 *     `interactive-widget` no viewport e sem tratamento de `visualViewport`.
 *  4. O rascunho da comanda era uma janela de rolagem de 105px com
 *     `overscroll-behavior: contain`: a partir de dois itens o gesto morria
 *     ali e a página não andava.
 *
 * Este contrato lê `waiter-v3.css`, que é a folha que o app IMPORTA — a lição
 * do antizoom do iOS, que passou meses verde lendo folha morta.
 */

const CSS = ler("waiter/waiter-v3.css");
const SHELL = ler("waiter/WaiterShell.tsx");
const HTML = readFileSync(join(raiz, "..", "index.html"), "utf8");

/** Corpo da primeira regra cujo seletor casa, sem comentários. */
function regra(padrao) {
  const css = CSS.replace(/\/\*[\s\S]*?\*\//g, (t) => " ".repeat(t.length));
  const encontrado = padrao.exec(css);
  assert.ok(
    encontrado,
    `seletor nao encontrado em waiter-v3.css: ${padrao}. Se o componente mudou de nome, reescreva este contrato em vez de apaga-lo.`,
  );
  const abre = css.indexOf("{", encontrado.index);
  let saldo = 0;
  for (let i = abre; i < css.length; i += 1) {
    if (css[i] === "{") saldo += 1;
    else if (css[i] === "}") {
      saldo -= 1;
      if (saldo === 0) return css.slice(abre + 1, i);
    }
  }
  throw new Error(`bloco nao fechado para ${padrao}`);
}

test("a faixa de conexao nao pode ser fixa sobre o botao Voltar", () => {
  const bloco = regra(/\.wt-connection-notice,\s*\n\.wt-sync-confirmation\s*\{/);

  assert.doesNotMatch(
    bloco,
    /position:\s*fixed/,
    "a faixa de conexao voltou a ser `position: fixed`. Fixa em `top: 4.1rem` ela pousa sobre o `.wt-backbar` e o garcom offline fica preso na tela: o toque cai na faixa, nao no botao Voltar.",
  );
  assert.doesNotMatch(
    bloco,
    /z-index/,
    "a faixa de conexao voltou a empilhar sobre o conteudo; em fluxo ela nao precisa de z-index nenhum",
  );
  assert.match(
    bloco,
    /margin:\s*0\.5rem auto 0/,
    "a faixa perdeu a centralizacao por margem — sem ela, tirar o `left: 50%` desalinha a faixa",
  );

  // Em fluxo, e o `<main>` que comeca depois dela: as duas faixas EMPILHAM em
  // vez de se sobrepor. O DOM ja esta na ordem certa no shell.
  const ordem =
    SHELL.indexOf("ConnectionNotice") <
    SHELL.indexOf('<main className="wt-main"');
  assert.ok(
    ordem,
    "a faixa de conexao saiu de cima do <main> no WaiterShell; em fluxo a posicao no DOM E a posicao na tela",
  );

  // O aviso persistente que a rolagem poderia levar embora continua no header
  // sticky, com o mesmo estado e o mesmo retry.
  assert.match(
    SHELL,
    /wt-connection-control wt-offline-badge is-\$\{connectivityState\}/,
    "o selo de conexao do header sumiu: sem ele, tirar a faixa do `fixed` deixaria o garcom sem indicador ao rolar",
  );

  // A animacao de entrada nao pode carregar o translateX(-50%) do layout fixo.
  assert.doesNotMatch(
    regra(/@keyframes wt-rise\s*\{[\s\S]*?from\s*\{/),
    /translate\(-50%/,
    "`wt-rise` ainda desloca -50% no eixo X: com a faixa em fluxo isso a joga meia largura para fora da tela durante a entrada",
  );
});

test("o conteudo reserva a folga das barras fixas de acao", () => {
  const runtime = regra(/\.wt-runtime\s*\{/);
  for (const token of [
    "--wt-main-reserve",
    "--wt-fixed-bar-offset",
    "--wt-fixed-bar-height",
    "--wt-fixed-bar-slack",
    "--wt-fixed-bar-clearance",
  ]) {
    assert.match(
      runtime,
      new RegExp(`${token}:`),
      `${token} sumiu: a geometria das barras fixas voltou a ser numero solto em quatro lugares`,
    );
  }

  // A folga e o que FALTA depois do que a `.wt-main` ja reserva; somar as duas
  // sem subtrair reservaria o dobro e abriria um buraco branco no rodape.
  assert.match(
    runtime,
    /--wt-fixed-bar-clearance:\s*calc\([\s\S]*?-\s*var\(--wt-main-reserve\)/,
    "a folga deixou de descontar o que a `.wt-main` ja reserva",
  );

  // A regra do checkout TEM de vir depois de `.wt-page`: as duas tem
  // especificidade (0,1,0) e quem decide e a ordem de origem. Invertida, o
  // `padding: 0.75rem` do `.wt-page` vence e o bug volta com o CSS parecendo
  // consertado.
  const posicaoPage = CSS.indexOf(".wt-page {");
  const posicaoCheckout = CSS.indexOf(".wt-checkout-page {");
  assert.ok(posicaoPage >= 0 && posicaoCheckout >= 0);
  assert.ok(
    posicaoCheckout > posicaoPage,
    "`.wt-checkout-page` subiu para antes de `.wt-page`: com a mesma especificidade, quem vier depois vence, e a folga do checkout vira no-op silencioso",
  );
  assert.match(
    regra(/\.wt-checkout-page\s*\{/),
    /padding-bottom:\s*var\(--wt-fixed-bar-clearance\)/,
    "o checkout perdeu a folga: o `wt-toast-error` do pagamento recusado volta a nascer debaixo da barra Registrar",
  );

  // O piso e 3,45rem (topo da barra menos a reserva da main). Abaixo disso o
  // buraco reabre. Aqui a conta e conferida em numeros, nao em fe.
  const numero = (nome) =>
    Number.parseFloat(new RegExp(`${nome}:\\s*([0-9.]+)rem`).exec(runtime)[1]);
  const folga =
    numero("--wt-fixed-bar-offset") +
    numero("--wt-fixed-bar-height") +
    numero("--wt-fixed-bar-slack") -
    numero("--wt-main-reserve");
  assert.ok(
    folga >= 3.45,
    `a folga do checkout caiu para ${folga}rem, abaixo do piso de 3.45rem (topo da barra a 8.7rem menos os 5.25rem que a main reserva). Abaixo disso o ultimo elemento do fluxo volta a ficar coberto.`,
  );
});

test("as barras fixas e as folhas sobem com o teclado virtual", () => {
  assert.match(
    HTML,
    /interactive-widget=resizes-content/,
    "o viewport perdeu `interactive-widget=resizes-content`: no Android o teclado volta a subir sem encolher o layout viewport, e todo `position: fixed` fica atras dele",
  );

  // Consumo em QUATRO lugares. Faltando o da `.wt-main`, a barra sobe mas o
  // conteudo embaixo dela fica inalcancavel — troca um controle escondido por
  // outro.
  for (const [rotulo, padrao] of [
    ["barras de acao", /\.wt-cartbar,\s*\n\.wt-actions-fixed\s*\{/],
    ["navegacao inferior", /\.wt-bottomnav\s*\{/],
    ["conteudo da main", /\.wt-main\s*\{/],
    [
      "folhas de baixo para cima",
      /\.wt-sheet-backdrop,\s*\n\.wt-transfer-backdrop\s*\{/,
    ],
  ]) {
    assert.match(
      regra(padrao),
      new RegExp(`var\\(${KEYBOARD_INSET_PROPERTY}, 0px\\)`),
      `${rotulo}: parou de consumir ${KEYBOARD_INSET_PROPERTY}`,
    );
  }

  assert.match(
    SHELL,
    /useEffect\(\(\) => watchKeyboardInset\(\), \[\]\)/,
    "o shell do garcom parou de montar a medicao da visualViewport — a metade que cobre o iOS, que nao implementa `interactive-widget`",
  );
});

test("o recuo do teclado e medido, nao chutado", () => {
  // iPhone 13, teclado aberto: 844 de layout, 508 de visual, sem rolagem.
  assert.equal(
    keyboardInsetFrom({ innerHeight: 844, visualHeight: 508, offsetTop: 0 }),
    336,
  );

  // MESMO teclado, mas o iOS rolou o viewport visual ao focar o campo.
  // Ignorar `offsetTop` super-relata o recuo e a barra pula alto demais.
  assert.equal(
    keyboardInsetFrom({ innerHeight: 844, visualHeight: 508, offsetTop: 90 }),
    246,
  );

  // Barra de URL do iOS colapsando durante a rolagem: NAO e teclado. Sem o
  // corte, as barras fixas subiriam e desceriam com a rolagem normal.
  for (const ruido of [0, 12, 38, KEYBOARD_INSET_NOISE_PX]) {
    assert.equal(
      keyboardInsetFrom({
        innerHeight: 844,
        visualHeight: 844 - ruido,
        offsetTop: 0,
      }),
      0,
      `um recuo de ${ruido}px foi tratado como teclado; o piso de ruido e ${KEYBOARD_INSET_NOISE_PX}px`,
    );
  }

  // Um pixel acima do piso ja conta.
  assert.equal(
    keyboardInsetFrom({
      innerHeight: 844,
      visualHeight: 844 - (KEYBOARD_INSET_NOISE_PX + 1),
      offsetTop: 0,
    }),
    KEYBOARD_INSET_NOISE_PX + 1,
  );

  // Nunca negativo, e nunca NaN: o valor vai direto para uma var CSS.
  assert.equal(
    keyboardInsetFrom({ innerHeight: 508, visualHeight: 844, offsetTop: 0 }),
    0,
  );
  for (const invalida of [
    { innerHeight: Number.NaN, visualHeight: 508, offsetTop: 0 },
    { innerHeight: 844, visualHeight: undefined, offsetTop: 0 },
    { innerHeight: 844, visualHeight: 508, offsetTop: Number.POSITIVE_INFINITY },
    undefined,
  ]) {
    assert.equal(keyboardInsetFrom(invalida), 0);
  }
});

test("o rascunho da comanda nao prende o gesto no meio da tela", () => {
  const bloco = regra(
    /\.wt-cart-panel \.wt-cart-list,\s*\n\.wt-cart-panel \.wt-hint\s*\{/,
  );
  assert.doesNotMatch(
    bloco,
    /overscroll-behavior/,
    "o rascunho voltou a conter a rolagem: com dois itens (2 x 59,4px > 105,6px) a lista rola por dentro, e com `contain` o gesto morre ao chegar no fim dela — a pagina nao anda e o garcom acha que a tela travou",
  );
  // A altura continua sendo reserva de CLS defendida pelo comentario da regra:
  // o defeito era a contencao, nunca o teto.
  assert.match(
    bloco,
    /height:\s*6\.6rem/,
    "a altura fixa do rascunho sumiu: ela e reserva de CLS medida (0,0833 de um teto de 0,1), nao decoracao",
  );
});

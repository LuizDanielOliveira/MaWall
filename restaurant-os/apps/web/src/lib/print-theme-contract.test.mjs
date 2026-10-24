import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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

const TOKENS = "design-system/v2/tokens.css";
const PINS = "design-system/v2/design-100.css";
const RUNTIME = "design-system/v2/accent-runtime.ts";

/**
 * O TEMA ESCURO NÃO PODE VAZAR PARA O PAPEL.
 *
 * O defeito: no papel a folha é branca sempre, mas as variáveis de cor
 * continuavam escuras. Tinta clara sobre fundo branco dá 1,13:1 — relatório,
 * comanda, conta e recibo saíam praticamente em branco para quem usa o tema
 * escuro. Como quase ninguém imprime para conferir, sobreviveu muito tempo.
 *
 * A correção é escopar o tema escuro a `@media screen`, e aí os valores claros
 * do bloco base voltam a valer sozinhos pela cascata na impressão.
 *
 * O QUE ESTE CONTRATO REALMENTE PROTEGE é o fato de o tema escuro ser
 * declarado em TRÊS lugares com precedências diferentes — tokens em camada,
 * pins sem camada que vencem as camadas, e injeção em runtime no fim do
 * <head> que vence tudo. Corrigir um e esquecer outro não corrige nada: basta
 * o de maior precedência escapar para o papel voltar a sair escuro. Um teste
 * que olhasse só um arquivo daria falsa segurança.
 */

/** Posição do primeiro `@media screen` que ENVOLVE o índice dado, ou -1. */
function envolvidoPorMediaScreen(css, indiceDaRegra) {
  const antes = css.slice(0, indiceDaRegra);
  const aberturaDeScreen = antes.lastIndexOf("@media screen");
  if (aberturaDeScreen === -1) return false;

  // Confere que o bloco do @media screen ainda não fechou antes da regra:
  // conta chaves entre a abertura do media e a regra. Se o saldo for positivo,
  // a regra está dentro dele.
  const trecho = antes.slice(aberturaDeScreen);
  let saldo = 0;
  for (const caractere of trecho) {
    if (caractere === "{") saldo += 1;
    else if (caractere === "}") saldo -= 1;
  }
  return saldo > 0;
}

for (const [rotulo, caminho] of [
  ["tokens em camada", TOKENS],
  ["pins sem camada", PINS],
]) {
  test(`o tema escuro dos ${rotulo} só vale na tela`, () => {
    const css = ler(caminho);
    const ocorrencias = [...css.matchAll(/\[data-theme="dark"\]/g)];

    // Guarda contra teste vazio: se alguém renomear o atributo, o laço abaixo
    // não rodaria nenhuma vez e o teste passaria sem verificar nada.
    assert.ok(
      ocorrencias.length > 0,
      `${caminho} não declara mais [data-theme="dark"] — se o tema escuro mudou de mecanismo, este contrato precisa ser reescrito, não apagado.`,
    );

    for (const ocorrencia of ocorrencias) {
      assert.ok(
        envolvidoPorMediaScreen(css, ocorrencia.index),
        `${caminho}: a regra de tema escuro na posição ${ocorrencia.index} não está dentro de @media screen — ela vazaria para a impressão e a tinta sairia clara sobre papel branco.`,
      );
    }
  });
}

/**
 * A REGRA GERAL, e por que ela não é "nenhuma regra escura fora de @media".
 *
 * Regra escura que só aponta para token é INÓCUA no papel: o token já virou
 * claro, porque as declarações de tema escuro dos tokens estão escopadas à
 * tela. O que envenena a impressão é a regra escura com COR LITERAL — um
 * `#ffffff` de cabeçalho, um `rgb(20 29 24)` de fundo — porque literal não
 * flipa e sai no papel exatamente como está.
 *
 * Um contrato que exigisse @media screen em TODA regra escura reprovaria 91
 * regras hoje, quase todas inofensivas, e seria desligado na primeira semana.
 * Este mede o que machuca.
 */

/** Corpo do bloco que começa no índice dado, com chaves balanceadas. */
function corpoDoBloco(css, indice) {
  const abre = css.indexOf("{", indice);
  if (abre < 0) return "";
  let saldo = 0;
  for (let i = abre; i < css.length; i += 1) {
    if (css[i] === "{") saldo += 1;
    else if (css[i] === "}") {
      saldo -= 1;
      if (saldo === 0) return css.slice(abre, i + 1);
    }
  }
  return css.slice(abre);
}

const COR_LITERAL = /#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(/i;

/**
 * Remove comentários preservando o comprimento do arquivo.
 *
 * Sem isto o contrato acusa a si mesmo: vários blocos trazem uma nota
 * explicando POR QUE não há mais `[data-theme="dark"]` ali, e a menção dentro
 * do comentário casava com a busca. O primeiro achado deste teste foi um falso
 * positivo desses. Substituir por espaços em vez de recortar mantém todos os
 * índices válidos, então a contagem de linha do erro continua apontando para o
 * lugar certo.
 */
function semComentarios(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (trecho) =>
    " ".repeat(trecho.length),
  );
}

function vazamentosLiterais(cssBruto) {
  const css = semComentarios(cssBruto);
  let total = 0;
  for (const ocorrencia of css.matchAll(/\[data-theme="dark"\]/g)) {
    if (envolvidoPorMediaScreen(css, ocorrencia.index)) continue;
    if (COR_LITERAL.test(corpoDoBloco(css, ocorrencia.index))) total += 1;
  }
  return total;
}

/**
 * Superfícies que vão ao PAPEL hoje. Estas têm de estar em zero — não é
 * catraca, é requisito: alguém imprime relatório, comanda e conta todo dia.
 */
const IMPRIMEM = [
  "reports.css",
  "documents.print.css",
  "components/table-action/table-operation-v2.css",
  "components/table-action/payment-panel.css",
  "features/operations/operations-v2.css",
];

for (const caminho of IMPRIMEM) {
  test(`${caminho} não leva cor escura literal para o papel`, () => {
    assert.equal(
      vazamentosLiterais(ler(caminho)),
      0,
      `${caminho} tem regra [data-theme="dark"] com cor literal fora de @media screen. Esta tela é impressa: a cor sairia no papel como está, e foi assim que a comanda saiu com fundo #141d18.`,
    );
  });
}

/**
 * O resto do sistema: telas que hoje ninguém imprime (mapa do salão, login,
 * abertura, KDS). O número não pode CRESCER — quem adicionar regra escura com
 * literal numa tela nova precisa saber que está criando dívida de impressão,
 * mesmo que a tela ainda não seja impressa.
 */
// The Platform redesign removes six legacy literal dark-theme rules.
const TETO_DE_VAZAMENTO = 34;

test("a dívida de impressão do resto do sistema não cresce", () => {
  const arquivos = [
    "components/boot/restaurant-boot-screen.css",
    // O painel "IA operacional" virou Comando do turno em 16/08/2026 e a folha
    // nova nao declara `[data-theme="dark"]` nenhuma vez: ela se apoia nos
    // tokens, que ja escapam da impressao sozinhos. A divida caiu de 41 para
    // 40 nesse commit, e o teto desceu junto — senao a catraca vira enfeite.
    "components/brain/shift-command.css",
    "components/layout/small-screen-gate.css",
    "design-system/v2/theme-transition.css",
    "features/floor/editor-shell.css",
    "features/floor/floor-v2.css",
    "features/overview/overview-v2.css",
    "features/platform/platform-v2.css",
    "kds/kds.css",
    "login.css",
    // REAPONTADO em 2026-08: `waiter/waiter.css` era folha morta e a divida que
    // ela contribuia (1) era divida de um arquivo que nunca chega ao papel. A
    // folha viva do garcom e `waiter-v3.css`, e ela esta em zero — por isso o
    // teto desceu de 42 para 41 no mesmo commit.
    "waiter/waiter-v3.css",
  ];
  const total = arquivos.reduce(
    (soma, f) => soma + vazamentosLiterais(ler(f)),
    0,
  );

  assert.ok(
    total <= TETO_DE_VAZAMENTO,
    `dívida de impressão subiu para ${total} (teto ${TETO_DE_VAZAMENTO}). Escope a regra nova em @media screen ou aponte para token em vez de literal.`,
  );
  // Melhorou? Aperte o teto, senão a catraca vira enfeite.
  assert.ok(
    total >= TETO_DE_VAZAMENTO - 5,
    `dívida caiu para ${total}: baixe TETO_DE_VAZAMENTO para ${total} neste commit.`,
  );
});

test("o tema escuro injetado em runtime só vale na tela", () => {
  const fonte = ler(RUNTIME);

  // Aqui o alvo é o template literal que vira CSS, não CSS de verdade — então
  // a checagem é sobre o texto que será injetado.
  const linhaInjetada = fonte
    .split("\n")
    .find(
      (linha) =>
        linha.includes('[data-theme="dark"]') && linha.includes("const dark"),
    );

  assert.ok(
    linhaInjetada,
    "accent-runtime.ts não injeta mais uma regra de tema escuro — se isso mudou de forma, reescreva este contrato em vez de apagá-lo.",
  );
  assert.match(
    linhaInjetada,
    /@media screen/,
    "a regra de accent escuro injetada em runtime precisa estar dentro de @media screen: ela é a última do <head> e venceria as outras duas guardas, devolvendo o papel ao tema escuro.",
  );
});

test("a impressão esconde a navegação que a navegação v3 renderiza hoje", () => {
  // O CSS de impressão escondia `.app-sidebar` e `.role-mobile-dock`, nomes que
  // a navegação v3 aposentou. O trilho passou a sair impresso na primeira
  // página de todo relatório, ocupando uma coluna inteira de papel, porque
  // ninguém religou os nomes novos ao esconderijo.
  const documentos = ler("documents.print.css");
  const relatorios = ler("reports.css");
  const shell = ler("components/layout/AppShell.tsx");

  // As classes de cromo que o shell realmente renderiza hoje.
  const CROMO = [
    "ros-rail",
    "ros-bottom-bar",
    "ros-flyout",
    "ros-flyout-backdrop",
    "ros-modules-backdrop",
  ];

  for (const classe of CROMO) {
    assert.ok(
      shell.includes(classe),
      `AppShell.tsx não renderiza mais .${classe} — atualize esta lista junto com o CSS de impressão, senão o contrato passa a proteger um nome morto.`,
    );
    for (const [nome, css] of [
      ["documents.print.css", documentos],
      ["reports.css", relatorios],
    ]) {
      assert.ok(
        new RegExp(`\\.${classe}\\b`).test(css),
        `${nome} não esconde .${classe} na impressão — esse elemento sairia no papel.`,
      );
    }
  }
});

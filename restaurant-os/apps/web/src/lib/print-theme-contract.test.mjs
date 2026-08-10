import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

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

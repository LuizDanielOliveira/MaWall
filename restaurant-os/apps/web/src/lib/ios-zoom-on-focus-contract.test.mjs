import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const raiz = join(dirname(fileURLToPath(import.meta.url)), "..");
const ler = (caminho) => readFileSync(join(raiz, caminho), "utf8");

/**
 * O IPAD NÃO PODE DAR ZOOM QUANDO O CAIXA TOCA NUM CAMPO.
 *
 * Safari do iOS amplia a página inteira quando um campo com fonte MENOR que
 * 16px recebe foco. Não há como desligar isso pelo CSS — a única defesa é o
 * campo ter pelo menos 16px.
 *
 * O campo de valor a receber estava em 15px. Um pixel abaixo do limiar, e o
 * efeito era a tela pulando de escala no momento de cobrar, com o teclado já
 * aberto. Numa tela que o dono descreveu como "MUITO RUIM", esse é o tipo de
 * defeito que ninguém sabe nomear e todo mundo sente.
 *
 * ESTE CONTRATO EXISTE POR CAUSA DO QUE VEM DEPOIS. A operação de mesa tem 25
 * tamanhos de fonte distintos e uma consolidação de escala planejada. O reset
 * global aplica `font: inherit` em `input`, então apagar uma declaração de
 * tamanho por parecer redundante faz o campo herdar o corpo do painel (12-13px)
 * — e o zoom volta sem que ninguém tenha escrito "15px" em lugar nenhum.
 * Regressão por REMOÇÃO é a mais difícil de ver num diff.
 *
 * ================================================================
 * POR QUE ELE ESTEVE VERDE ENQUANTO O DEFEITO ESTAVA EM PRODUÇÃO
 * ================================================================
 *
 * Durante meses a lista abaixo apontava para `waiter/waiter.css` — um arquivo
 * que NINGUÉM importa e que não entra no build. O app do garçom carrega
 * `waiter/waiter-v3.css` (`WaiterApp.tsx`), e lá os campos de busca do
 * cardápio, de observação do pagamento e de nota do modificador estavam todos
 * abaixo de 16px. O contrato passava lendo um arquivo que não vai para o
 * telefone enquanto o telefone dava zoom.
 *
 * Duas lições viraram regra aqui:
 *  1. o alvo é o arquivo que o app IMPORTA — ver `dead-stylesheet-contract`,
 *     que agora reprova qualquer contrato apontado para folha morta;
 *  2. medir só o que declara tamanho não basta. O extrator antigo pulava
 *     silenciosamente toda regra SEM `font-size` (`if (!tamanho) continue`),
 *     que é exatamente a regressão-por-remoção descrita acima: apague a linha
 *     e o contrato volta a passar para sempre. Por isso existem as asserções
 *     de PRESENÇA campo a campo mais abaixo.
 */

/** Superfícies onde alguém digita com o dedo, em tablet ou celular, no serviço. */
const SUPERFICIES_DE_TOQUE = [
  "components/table-action/payment-panel.css",
  "components/table-action/table-operation-v2.css",
  "waiter/waiter-v3.css",
];

/**
 * Campos que o operador toca e que PRECISAM declarar o próprio tamanho.
 *
 * Herança é invisível para um verificador que lê um bloco por vez: o textarea
 * da observação só media 11,2px por causa de uma regra oito linhas acima. Em
 * vez de fingir que medimos valor computado, exigimos a forma tratável — cada
 * campo declara o seu tamanho, e o tamanho declarado passa dos 16px.
 */
const CAMPOS_OBRIGATORIOS = [
  ["components/table-action/payment-panel.css", ".paypanel-field input"],
  ["waiter/waiter-v3.css", ".wt-search input"],
  ["waiter/waiter-v3.css", ".wt-customer-picker > input"],
  ["waiter/waiter-v3.css", ".wt-money-input input"],
  ["waiter/waiter-v3.css", ".wt-note-field textarea"],
  ["waiter/waiter-v3.css", ".wt-modifier-notes textarea"],
  ["waiter/waiter-v3.css", ".wt-wallet-prompt textarea"],
];

/** Remove comentários para não acusar exemplos citados em prosa. */
function semComentarios(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (trecho) => " ".repeat(trecho.length));
}

/**
 * O seletor mira um campo de digitação?
 *
 * Casar a substring "input|textarea|select" no seletor cru é armadilha:
 * `.wt-customer-selected small` contém "select" e virava falso positivo de
 * 11px num rótulo que ninguém digita. Aqui as classes, ids, atributos e
 * pseudos saem primeiro, e só então procuramos o SELETOR DE TIPO. `:where()`,
 * `:is()`, `:not()` e `:has()` viram parênteses simples para que o miolo
 * continue visível.
 */
function miraCampoDeDigitacao(seletor) {
  const tipos = seletor
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/::?(?:where|is|not|has)\(/g, " (")
    .replace(/::?[A-Za-z-]+(?:\([^)]*\))?/g, " ")
    .replace(/[.#][A-Za-z0-9_-]+/g, " ");
  return /\b(?:input|textarea|select)\b/.test(tipos);
}

/**
 * `font-size` em px.
 *
 * O CSS do garçom não tem UMA declaração em px — são 117 em rem. Um contrato
 * que só procurasse `px` passaria VERDE num arquivo 100% infrator, que é
 * exatamente o que aconteceu. `clamp()` é desdobrado pelo valor MÍNIMO, senão
 * o piso escapa calado.
 *
 * A conversão assume 1rem === 16px; o teste "nenhuma folha redefine o tamanho
 * da raiz" abaixo é o que sustenta essa aritmética.
 */
function tamanhoEmPx(corpoDaRegra) {
  const declaracao = /font-size:\s*([^;}]+)/.exec(corpoDaRegra);
  if (!declaracao) return null;
  const valor = declaracao[1].trim();
  const clamp = /clamp\(\s*([0-9.]+)(px|rem)/.exec(valor);
  if (clamp) {
    return clamp[2] === "px"
      ? Number.parseFloat(clamp[1])
      : Number.parseFloat(clamp[1]) * 16;
  }
  const simples = /^([0-9.]+)(px|rem)\b/.exec(valor);
  if (!simples) return null;
  return simples[2] === "px"
    ? Number.parseFloat(simples[1])
    : Number.parseFloat(simples[1]) * 16;
}

/** Regras que estilizam campo de digitação, com o font-size que declaram. */
function camposComTamanho(css) {
  const encontrados = [];
  const regra = /([^{}]+)\{([^{}]*)\}/g;
  let achado;
  while ((achado = regra.exec(css)) !== null) {
    const seletor = achado[1].trim().replace(/\s+/g, " ");
    if (seletor.startsWith("@")) continue;
    if (!miraCampoDeDigitacao(seletor)) continue;
    const px = tamanhoEmPx(achado[2]);
    if (px === null) continue;
    encontrados.push({ seletor, px });
  }
  return encontrados;
}

for (const caminho of SUPERFICIES_DE_TOQUE) {
  test(`${caminho}: nenhum campo abaixo de 16px`, () => {
    const campos = camposComTamanho(semComentarios(ler(caminho)));

    for (const campo of campos) {
      assert.ok(
        campo.px >= 16,
        `${caminho}: "${campo.seletor}" declara ${campo.px}px. Abaixo de 16px o Safari do iOS amplia a página no foco — no meio de uma cobrança, com o teclado aberto. Use 16px (1rem) ou maior.`,
      );
    }
  });
}

test("a varredura de campos ainda encontra campos", () => {
  /*
   * Guarda contra teste vazio, e ela é COLETIVA de propósito.
   *
   * Por arquivo ela seria mentira: `table-operation-v2.css` não declara
   * tamanho de campo nenhum — a tela de operação de mesa usa o `.ds-input` do
   * design system e herda de lá. Exigir declarações dele reprovaria uma folha
   * correta. O que não pode acontecer é o extrator inteiro parar de achar
   * campos (regex quebrado, folha renomeada) e o laço acima virar enfeite.
   *
   * O peso do anti-remoção fica com as asserções de PRESENÇA campo a campo
   * logo abaixo, que são nominais e não dependem de o extrator achar nada.
   */
  const total = SUPERFICIES_DE_TOQUE.reduce(
    (soma, caminho) => soma + camposComTamanho(semComentarios(ler(caminho))).length,
    0,
  );
  assert.ok(
    total >= CAMPOS_OBRIGATORIOS.length,
    `a varredura achou ${total} campos com tamanho declarado, menos que os ${CAMPOS_OBRIGATORIOS.length} obrigatórios. Ou uma folha mudou de nome, ou o extrator parou de casar — atualize este contrato em vez de deixá-lo verde.`,
  );
});

for (const [caminho, seletor] of CAMPOS_OBRIGATORIOS) {
  test(`${caminho}: "${seletor}" declara o próprio tamanho`, () => {
    const css = semComentarios(ler(caminho));
    const inicio = css.indexOf(seletor);
    assert.ok(
      inicio >= 0,
      `${caminho}: o campo "${seletor}" mudou de nome; atualize este contrato em vez de apagá-lo.`,
    );

    const abre = css.indexOf("{", inicio);
    const fecha = css.indexOf("}", abre);
    const px = tamanhoEmPx(css.slice(abre, fecha));
    assert.ok(
      px !== null,
      `${caminho}: a declaração de tamanho sumiu de "${seletor}". Com \`font: inherit\` no reset global ele herda o corpo do painel e o iPhone volta a dar zoom no foco — sem que ninguém tenha escrito um número pequeno em lugar nenhum.`,
    );
    assert.ok(
      px >= 16,
      `${caminho}: "${seletor}" declara ${px}px, abaixo do piso antizoom de 16px.`,
    );
  });
}

test("nenhuma folha redefine o tamanho da raiz", () => {
  // A conversão rem->px acima vale 16 porque NADA sobrescreve o tamanho de
  // html/body/:root. No dia em que alguém escrever `html { font-size: 14px }`
  // a aritmética deste contrato passa a mentir em silêncio: 1rem viraria
  // 14px, os campos cairiam abaixo do limiar e o teste continuaria verde.
  const folhas = [];
  (function varrer(diretorio) {
    for (const entrada of readdirSync(diretorio)) {
      const caminho = join(diretorio, entrada);
      if (statSync(caminho).isDirectory()) varrer(caminho);
      else if (caminho.endsWith(".css")) folhas.push(caminho);
    }
  })(raiz);

  assert.ok(folhas.length > 0, "nenhuma folha .css encontrada em src/");

  const culpadas = folhas.filter((caminho) =>
    /(?:^|[},])\s*(?:html|body|:root)[^{}]*\{[^}]*font-size\s*:/.test(
      semComentarios(readFileSync(caminho, "utf8")),
    ),
  );

  assert.deepEqual(
    culpadas.map((caminho) => relative(raiz, caminho)),
    [],
    "alguma folha redefiniu o tamanho da raiz. Ou reverta, ou reescreva a conversão rem->px deste contrato com o novo valor — hoje ela assume 1rem === 16px.",
  );
});

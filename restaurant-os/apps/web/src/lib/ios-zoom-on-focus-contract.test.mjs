import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
 */

/** Superfícies onde alguém digita com o dedo, em tablet, durante o serviço. */
const SUPERFICIES_DE_TOQUE = [
  "components/table-action/payment-panel.css",
  "components/table-action/table-operation-v2.css",
  "waiter/waiter.css",
];

/** Remove comentários para não acusar exemplos citados em prosa. */
function semComentarios(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (trecho) => " ".repeat(trecho.length));
}

/** Regras que estilizam campo de digitação, com o font-size que declaram. */
function camposComTamanho(css) {
  const encontrados = [];
  const regra = /([^{}]*(?:input|textarea|select)[^{}]*)\{([^}]*)\}/g;
  let achado;
  while ((achado = regra.exec(css)) !== null) {
    const tamanho = /font-size:\s*([0-9.]+)px/.exec(achado[2]);
    if (!tamanho) continue;
    encontrados.push({
      seletor: achado[1].trim().replace(/\s+/g, " "),
      px: Number.parseFloat(tamanho[1]),
      posicao: achado.index,
    });
  }
  return encontrados;
}

for (const caminho of SUPERFICIES_DE_TOQUE) {
  test(`${caminho}: nenhum campo abaixo de 16px`, () => {
    const campos = camposComTamanho(semComentarios(ler(caminho)));

    for (const campo of campos) {
      assert.ok(
        campo.px >= 16,
        `${caminho}: "${campo.seletor}" declara ${campo.px}px. Abaixo de 16px o Safari do iOS amplia a página no foco — no meio de uma cobrança, com o teclado aberto. Use 16px ou maior.`,
      );
    }
  });
}

test("o campo de valor a receber declara o tamanho explicitamente", () => {
  const css = ler("components/table-action/payment-panel.css");

  // Guarda contra teste vazio: se o seletor for renomeado, o laço acima não
  // teria o que checar e passaria em silêncio — o defeito voltaria calado.
  assert.match(
    css,
    /\.paypanel-field input\s*\{/,
    "o campo de dinheiro mudou de nome; atualize este contrato em vez de apagá-lo",
  );

  const bloco = css.slice(css.indexOf(".paypanel-field input"));
  const tamanho = /font-size:\s*([0-9.]+)px/.exec(bloco.slice(0, 1200));
  assert.ok(
    tamanho,
    "a declaração de tamanho sumiu do campo de dinheiro: com `font: inherit` no reset global ele herda o corpo do painel e o iPad volta a dar zoom no foco.",
  );
  assert.ok(Number.parseFloat(tamanho[1]) >= 16);
});

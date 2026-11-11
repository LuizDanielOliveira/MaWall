import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * DUAS PROVAS QUE SAIRAM COM `o-grupo-tem-fio-e-o-vazio-tem-forma` (apagado
 * na Onda 1, quando o grupo deixou de ter fio e o vazio de ter caixa) e que
 * continuam valendo para o que ficou:
 *
 * 1. No celular a goteira da lista e zerada; a margem do vazio, que o alinha
 *    com as linhas, tem de seguir junto, senao ele nasce 14px mais estreito
 *    exatamente na tela mais estreita.
 * 2. O substrato legado (`styles.css`) nao dita mais a caixa do vazio: a
 *    bancada a declara. `min-height: 260px` e `gap: 6px` la seriam codigo
 *    morto que faz o proximo leitor acreditar em 260px.
 */

const web = new URL("../", import.meta.url);
const bancada = await readFile(new URL("components/orders/orders-workbench.css", web), "utf8");
const substrato = await readFile(new URL("styles.css", web), "utf8");

/** O corpo da primeira regra cujo seletor contem `agulha`, sem comentarios. */
function corpo(folha, agulha) {
  const de = folha.indexOf(agulha);
  assert.ok(de >= 0, `nao achei ${agulha}`);
  const abre = folha.indexOf("{", de);
  const fecha = folha.indexOf("}", abre);
  assert.ok(abre > 0 && fecha > abre, `regra malformada em ${agulha}`);
  return folha.slice(abre + 1, fecha).replace(/\/\*[\s\S]*?\*\//g, "");
}

test("no celular o vazio segue a goteira da lista", () => {
  const de = bancada.indexOf("@media (max-width: 760px)");
  assert.ok(de > 0, "o ponto de quebra de 760px sumiu da bancada");
  const bloco = bancada.slice(de).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(
    bloco,
    /\.orders-workbench \.orders-list-state \{\s*margin-inline-end:\s*0;/,
    "o vazio deixou de seguir a goteira no celular",
  );
});

test("o substrato legado nao dita a caixa do vazio", () => {
  const vazioLegado = corpo(substrato, "\n.orders-list-state {");
  assert.doesNotMatch(vazioLegado, /min-height/);
  assert.doesNotMatch(vazioLegado, /gap:/);
  // A bancada e quem declara a caixa (e o piso dela).
  assert.match(corpo(bancada, ".orders-workbench .orders-list-state {"), /min-block-size:\s*0;/);
});

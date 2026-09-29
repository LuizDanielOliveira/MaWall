import assert from "node:assert/strict";
import { readFile } from "../../../../scripts/lib/read-contract-source.mjs";
import test from "node:test";

/*
 * O CARTAO DE CORRIDA EMPILHA NUMA COLUNA SO (27/09/2026).
 *
 * O cartao tambem carrega a classe `.rd-row` (foco, selecao, teclado), e a
 * regra da linha de entrega na doca — `.rd-panel .rd-row`, duas colunas com o
 * dinheiro a direita — vencia a do cartao por especificidade. A linha das
 * paradas caia na segunda coluna, ao lado de um cabecalho espremido: nome
 * quebrado letra a letra e "N/N paradas" por baixo dos nos. Nenhum teste via
 * isso; as capturas de `capture-delivery-evidence.mjs` viram (e agora medem a
 * sobreposicao em cada captura com cartoes). Este contrato prende a regra que
 * desfaz a grade, na folha que carrega DEPOIS e com a mesma especificidade.
 */
const workspace = await readFile(
  new URL("../components/delivery/delivery-workspace.css", import.meta.url),
  "utf8",
);
const routes = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

test("a grade de duas colunas da linha de entrega nao vale para o cartao de corrida", () => {
  const rowRule = workspace.indexOf('[data-ui-version="2"] .rd-panel .rd-row {');
  const cardRule = workspace.indexOf(
    '[data-ui-version="2"] .rd-panel .rd-run-card {',
  );
  assert.ok(rowRule > -1, "a regra da linha de entrega mudou de lugar");
  assert.ok(cardRule > rowRule, "o cartao precisa vir DEPOIS da linha, com a mesma especificidade");
  const block = workspace.slice(cardRule, workspace.indexOf("}", cardRule));
  assert.match(block, /grid-template-columns: minmax\(0, 1fr\);/);
  assert.match(block, /align-items: start;/);
  // A folha do espaco de trabalho carrega depois da folha base da Central.
  assert.ok(
    routes.indexOf('import "./delivery-v2.css";') <
      routes.indexOf('import "./delivery-workspace.css";'),
  );
});

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

/*
 * CAIXA: O CAIXA PRIMEIRO. SACOLA: UMA COLUNA E UMA COLUNA (08/09/2026).
 *
 * Duas telas reportadas na mesma frase: "em venda rapida ... fica sem padrao
 * ali os nomes, os valores, os botoes" e "deixar a tela de caixa mais simples
 * no sentido de entender o que ta acontecendo".
 *
 * Este contrato fixa o que, quebrado, desfaz as duas em silencio — nenhuma das
 * quatro afirmacoes abaixo aparece como erro em tempo de compilacao.
 *
 * O QUE SAIU DAQUI (auditoria de testes, item 12, fase 2, continuacao,
 * 11/10/2026): a ordem caixa-antes-dos-avisos, os avisos so na aba do caixa
 * atual, a ficha "Tudo" sem numero, o total por extenso so da resposta do
 * conjunto e a frase propria da classe vazia sao afirmados montando a
 * `CashCenter` e a `StuckChargesSection` reais em
 * `caixa-avisos.behavior.test.mjs`. Ficam as duas regras de FOLHA: o jsdom
 * nao avalia `:has()` nem calcula as colunas de um grid.
 */

const lib = dirname(fileURLToPath(import.meta.url));
const src = join(lib, "..");
const ler = (caminho) =>
  readFileSync(join(src, caminho), "utf8").replace(/\r\n/g, "\n");

const commerce = ler("features/commerce/commerce-v2.css");
const sell = ler("components/sell/sell.css");

test("o cabecalho dos avisos so aparece com conteudo, e a regra falha ABERTA", () => {
  /*
   * Cada painel some sozinho quando nao tem o que dizer, mas a boundary de
   * cada um deixa um `<div>` vazio no DOM — "sobrou um irmao" seria sempre
   * verdadeiro. A pergunta e por CONTEUDO.
   *
   * E o padrao (`.cash-exceptions` sem `:has`) e VISIVEL: um navegador sem
   * `:has()` descarta o seletor e o grupo continua na tela. Se um dia isto for
   * invertido — esconder por padrao e mostrar com `:has` — esse navegador para
   * de ver aviso de dinheiro preso, e ninguem fica sabendo.
   */
  assert.match(
    commerce,
    /\.commerce-v2 \.cash-exceptions \{\s*\n\s*display: grid;/,
    "o grupo e visivel por padrao",
  );
  assert.match(
    commerce,
    /\.cash-exceptions:not\(\s*:has\(\.remote-data-content > \*\),\s*:has\(\.remote-data-state\),\s*:has\(> \.rep-stuck\)\s*\)\s*\{\s*\n\s*display: none;/,
    "o grupo so some quando NENHUM irmao tem conteudo",
  );
  assert.doesNotMatch(
    commerce,
    /\.cash-exceptions-head \{[^}]*display:\s*none/,
    "esconder o cabecalho por padrao esconderia junto os avisos em navegador sem :has()",
  );
});

test("as colunas da sacola sao da lista, nao da linha", () => {
  /*
   * DEFEITO MEDIDO: cada `li` era o proprio grid `1fr auto auto`, e coluna
   * `auto` se mede pelo conteudo DA LINHA. "R$ 8,00" e "R$ 128,00" comecavam em
   * x diferentes e uma quantidade de dois digitos empurrava so o preco daquela
   * linha.
   */
  assert.match(
    sell,
    /\.sell-cart ul \{[^}]*display: grid;[^}]*grid-template-columns: 1fr auto auto;/,
    "quem tem as colunas e a LISTA",
  );
  const linha = sell.slice(
    sell.indexOf(".sell-cart li {"),
    sell.indexOf(".sell-cart li:last-child"),
  );
  assert.match(
    linha,
    /grid-template-columns: 1fr auto auto;\s*\n\s*grid-template-columns: subgrid;/,
    "subgrid herda as colunas da lista, com a reserva declarada ANTES para o navegador que nao o tem",
  );
  assert.match(
    sell,
    /\.sell-cart-total \{[^}]*text-align: end;/,
    "coluna de dinheiro alinha pela direita",
  );
});

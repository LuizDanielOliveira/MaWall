import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * A FILA PAGINA E NAO ROLA (Onda 1 de Pedidos, 11/11/2026).
 *
 * A coluna da fila tem a altura da janela e mostra so as linhas que cabem
 * INTEIRAS; o resto esta na pagina seguinte, a uma seta. Este contrato prende
 * as pontas que um ajuste de folha poderia soltar sem nenhum teste de
 * comportamento perceber:
 *
 *  - a lista da bancada nao ganha altura fixa (o instrumento do clipe), e o
 *    `overflow-y: auto` dela fica so como rede para uma linha sozinha mais
 *    alta que a coluna;
 *  - o corpo da fila e flexivel e mede zero de piso: e a altura DELE que o
 *    paginador le;
 *  - o gancho que mede nao usa relogio (`setTimeout`) e ignora a medida zero
 *    da aba escondida;
 *  - o paginador tem setas de 44 px com rotulo, e o rotulo diz a pagina.
 */

const web = new URL("../", import.meta.url);
const ler = (rel) => readFile(new URL(rel, web), "utf8");
const bancada = await ler("components/orders/orders-workbench.css");
const central = await ler("components/orders/OrdersCenter.tsx");
const gancho = await ler("components/orders/use-orders-queue-pages.ts");

function corpo(folha, agulha) {
  const de = folha.indexOf(agulha);
  assert.ok(de >= 0, `nao achei ${agulha}`);
  const abre = folha.indexOf("{", de);
  const fecha = folha.indexOf("}", abre);
  return folha.slice(abre + 1, fecha).replace(/\/\*[\s\S]*?\*\//g, "");
}

test("a lista da bancada nao tem altura fixa; a rolagem e so a rede", () => {
  const lista = corpo(bancada, ".orders-workbench .orders-list {\n");
  // `max-block-size: none` so desliga o teto do substrato; valor de verdade
  // seria o instrumento do clipe.
  assert.doesNotMatch(lista, /(^|\s)(max-)?(block-size|height)\s*:(?!\s*none\s*;)/);
  assert.match(lista, /max-block-size:\s*none;/);
  assert.match(lista, /overflow-y:\s*auto;/);
  assert.match(lista, /min-block-size:\s*0;/);
});

test("o corpo da fila e o que o paginador mede", () => {
  const fila = corpo(bancada, ".orders-workbench .orders-queue {\n");
  assert.match(fila, /flex:\s*1 1 0;/);
  assert.match(fila, /min-block-size:\s*0;/);
  assert.match(central, /<div className="orders-queue" ref=\{queue\.bodyRef\}>/);
});

test("o gancho nao usa relogio e nao confia na medida zero", () => {
  assert.doesNotMatch(gancho, /setTimeout\(/);
  assert.match(gancho, /if \(next <= 0\) return;/);
  assert.match(gancho, /new ResizeObserver\(/);
  assert.match(gancho, /useLayoutEffect\(/);
});

test("o paginador: rotulo com a pagina e setas com nome, de 44 px", () => {
  assert.match(central, /t\("orders\.center\.pageOf", \{\s*page: queue\.page \+ 1,/);
  assert.match(central, /aria-label=\{t\("orders\.center\.previous"\)\}/);
  assert.match(central, /aria-label=\{t\("orders\.center\.next"\)\}/);
  const seta = corpo(bancada, ".orders-workbench .orders-pagination button {\n");
  assert.match(seta, /inline-size:\s*2\.75rem;/);
  assert.match(seta, /min-block-size:\s*2\.75rem;/);
});

test("a linha de impressao fica fora das duas fronteiras de dados", () => {
  const linha = central.indexOf('<div className="orders-print-line">');
  assert.ok(linha > 0, "a linha de impressao sumiu");
  const fila = central.indexOf("<RemoteDataBoundary\n            state={ordersState}");
  const detalhe = central.indexOf("<RemoteDataBoundary\n            state={detailState}");
  assert.ok(fila > 0 && detalhe > 0);
  const fimDaFila = central.indexOf("</RemoteDataBoundary>", fila);
  assert.ok(linha > fimDaFila && linha < detalhe, "o vigia da impressao entrou numa fronteira");
});

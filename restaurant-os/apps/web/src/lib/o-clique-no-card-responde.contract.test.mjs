import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/**
 * O CLIQUE NO CARTAO DA FILA RESPONDE — E O "..." NAO ESPERA SELECAO.
 *
 * RELATO DO DONO, 18/09/2026: "eu fico clicando no card e nada muda, ele tem
 * q esperar ou clicar varias vezes pra me dar opcao ali nos '...' tres
 * pontinhos, ele nao me da a opcao".
 *
 * Duas causas, nenhuma delas lentidao — nao ha `await` nem view transition
 * nesse caminho; a selecao e um `setSelectedId` cru:
 *
 * 1. `.rd-row-actions` parava o evento no CONTEINER. O conteiner tem
 *    `display: contents`: nao desenha caixa, mas continua no caminho do
 *    evento. Dentro dele mora TEXTO PURO — "saiu ha 17 min · R$ 48,00", o
 *    avatar do entregador, o cronometro —, ou seja, o canto direito do
 *    cartao. Clicar ali nao selecionava nada.
 * 2. O "..." so nascia com o cartao JA selecionado. Entao, para quem mirava
 *    o lado direito (engolido pela causa 1), o caminho ate qualquer acao era
 *    clique, clique, clique e nada.
 *
 * ESTE CONTRATO PRENDE AS DUAS NA FONTE, e nao no navegador: a matriz de
 * navegador nao roda no portao obrigatorio, e nenhum teste de tela existente
 * clica em texto puro dentro de `.rd-row-actions`. E uma propriedade do
 * ARQUIVO — vale para as duas familias de linha (fila de saida e em rota) e
 * para qualquer terceira que alguem escreva amanha.
 */

const fonte = await readFile(
  new URL("../components/delivery/RoutesDeliveries.tsx", import.meta.url),
  "utf8",
);

/** O bloco de atributos de cada `<div className="rd-row-actions" ...>`. */
function conteineresDeAcao(texto) {
  const blocos = [];
  const marca = '        className="rd-row-actions"';
  let de = texto.indexOf(marca);
  while (de !== -1) {
    // Do inicio da tag ate o `>` que a fecha.
    const abre = texto.lastIndexOf("<div", de);
    const fecha = texto.indexOf("\n      >", de);
    assert.notEqual(abre, -1, "tag de abertura nao encontrada");
    assert.notEqual(fecha, -1, "fim da tag nao encontrado");
    blocos.push(texto.slice(abre, fecha));
    de = texto.indexOf(marca, fecha);
  }
  return blocos;
}

test("as duas familias de linha existem e nenhuma engole o clique", () => {
  const blocos = conteineresDeAcao(fonte);
  // Fila de saida e em rota. Menos que isso significa que uma sumiu (e o
  // contrato deixaria de cobri-la em silencio).
  assert.ok(
    blocos.length >= 2,
    `esperava ao menos 2 conteineres .rd-row-actions, achei ${blocos.length}`,
  );
  for (const bloco of blocos) {
    assert.match(
      bloco,
      /onClick=\{paraSoNoBotao\}/,
      "o conteiner de acoes tem de filtrar o clique por paraSoNoBotao",
    );
    assert.match(
      bloco,
      /onPointerDown=\{paraSoNoBotao\}/,
      "o conteiner de acoes tem de filtrar o pointerdown por paraSoNoBotao",
    );
    // A forma antiga, que era a causa: parada incondicional no conteiner.
    assert.doesNotMatch(
      bloco,
      /=>\s*(?:event|e)\.stopPropagation\(\)/,
      "parada incondicional no conteiner engole o clique no texto puro",
    );
  }
});

test("paraSoNoBotao so para no que e interativo", () => {
  const de = fonte.indexOf("function paraSoNoBotao(");
  assert.notEqual(de, -1, "o guarda do clique sumiu do arquivo");
  // Ate a chave que fecha a FUNCAO (coluna zero); o `\n}` de dentro da
  // anotacao de tipo vem antes e nao serve de fim.
  const corpo = fonte.slice(de, fonte.indexOf("\n}\n", de));
  // Sobe a arvore: o icone DENTRO do botao tambem conta como botao.
  assert.match(corpo, /\.closest\(/, "o guarda tem de subir a arvore");
  for (const interativo of ["button", "a", "input", "select", "textarea"]) {
    assert.ok(
      corpo.includes(interativo),
      `o guarda ignora <${interativo}> e deixaria a brasa dupla voltar`,
    );
  }
  assert.match(
    corpo,
    /role="button"/,
    "elemento com role=button tambem e botao para quem clica",
  );
  // A parada continua existindo — o conserto foi torna-la condicional, nunca
  // remove-la: apertar "Atribuir" nao pode acender a brasa do botao E a da
  // linha.
  assert.match(corpo, /stopPropagation\(\)/);
  assert.match(corpo, /if \(/, "sem condicao, e a parada incondicional de novo");
});

test('o "..." nao depende de selecao, e abri-lo seleciona', () => {
  const pedacos = fonte.split('className="rd-btn rd-btn-more"');
  assert.ok(
    pedacos.length >= 3,
    `esperava ao menos 2 botoes "...", achei ${pedacos.length - 1}`,
  );
  for (let i = 1; i < pedacos.length; i += 1) {
    const antes = pedacos[i - 1];
    // A guarda imediatamente acima do botao.
    const guarda = antes.slice(antes.lastIndexOf("{", antes.length - 1));
    assert.doesNotMatch(
      guarda,
      /selected\s*&&/,
      'o "..." atras de `selected` obriga a clicar duas vezes',
    );
    // E o proprio menu seleciona o cartao: abrir o menu de um pedido e
    // trabalhar naquele pedido.
    const corpo = pedacos[i].slice(0, pedacos[i].indexOf("</button>"));
    assert.match(
      corpo,
      /onSelect\(d\.id\)/,
      'abrir o "..." tem de selecionar o cartao',
    );
  }
});

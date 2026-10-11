import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * O alarme de pedido novo tem UM modo de falha que importa: ficar mudo sem
 * ninguem saber. Navegadores rejeitam `play()` sem interacao previa do usuario,
 * e o tablet do balcao passa o dia numa aba que ninguem tocou — exatamente o
 * cenario em que o alerta mais importa.
 *
 * O QUE SAIU DAQUI (auditoria de testes, item 12, fase 2, continuacao,
 * 11/10/2026): o comportamento da chamada (som bloqueado dito e visivel,
 * destravar em todo gesto dentro do gesto, camada de topo, Esc que nao
 * dispensa, nada de contato na tela, fila unica das duas origens com o aceite
 * pela rota de cada uma, iFood marcado) e montado em
 * `chamada-de-pedido.behavior.test.mjs`; o do modulo do alarme (uma aba toca,
 * parar para todas, escalada com teto, tela acesa) roda em
 * `order-alarm-tabs.behavior.test.mjs`. Fica a FOLHA, que o jsdom nao
 * calcula: o tom do mudo, o movimento que substitui o som, a cor do parceiro
 * e a ordem das duas regras quando elas empatam.
 */

const styles = readFileSync(
  new URL("../features/commerce/storefront-alert.css", import.meta.url),
  "utf8",
);

test("a interface compensa visualmente quando o som cai", () => {
  assert.match(styles, /\.sfr--muted/, "precisa de estado visual proprio");
  assert.match(
    styles,
    /sfr-ping/,
    "sem som, o aviso precisa se mover para ser notado",
  );
});

test("a chamada nao disputa empilhamento com z-index", () => {
  // Sem `z-index` no CSS de proposito: dentro da top layer ele nao tem efeito, e
  // escrever um sugeriria que o empilhamento aqui e uma corrida que se perde.
  assert.doesNotMatch(
    styles,
    /^\s*z-index/m,
    "top layer nao se disputa com z-index",
  );
});

test("a marca do parceiro chega ao avatar", () => {
  assert.match(
    styles,
    /\.sfr--ifood \.sfr__avatar\s*\{[^}]*#ea1d2c/,
    "a marca do parceiro precisa chegar ao avatar",
  );
});

test("som bloqueado ganha da marca do parceiro", () => {
  // A regra combinada precisa existir E vir depois: um alarme mudo que ninguem
  // sabe que esta mudo e pior que nenhum alarme, inclusive num pedido do iFood.
  const marca = styles.indexOf(".sfr--ifood .sfr__avatar");
  const mudo = styles.indexOf(".sfr--ifood.sfr--muted .sfr__avatar");
  assert.ok(mudo > -1, "precisa reafirmar o aviso de mudo sobre a marca");
  assert.ok(
    mudo > marca,
    "a regra de mudo precisa vir DEPOIS da marca para vencer no empate",
  );
});

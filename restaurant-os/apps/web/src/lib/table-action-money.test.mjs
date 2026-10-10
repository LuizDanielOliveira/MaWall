import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O DINHEIRO DA MESA NA OPERACAO DE MESA (auditoria de testes, item 12, fase
 * 5). `getRemainingCents` decide o "falta receber" do drawer e do modal da
 * mesa; `getOrderTotalCents` soma cada pedido da comanda. Nenhum teste os
 * executava: os mutantes W2 (o restante ignora o que ja foi pago) e W3 (a
 * linha sem total gravado vale um item so) sobreviviam a suite inteira do web.
 */
registerTsxHooks();

const { getRemainingCents, getOrderTotalCents } = await import(
  "../components/table-action/table-action.utils.ts"
);

test("o restante da mesa desconta o que ja entrou e nunca fica negativo", () => {
  assert.equal(getRemainingCents({ totalCents: 9000, paidCents: 2500 }), 6500);
  assert.equal(getRemainingCents({ totalCents: 9000, paidCents: 9000 }), 0);
  // Pago acima do total (estorno pendente): a mesa nao "deve" valor negativo.
  assert.equal(getRemainingCents({ totalCents: 9000, paidCents: 9500 }), 0);
  assert.equal(getRemainingCents(null), 0);
});

test("o total do pedido usa o total gravado da linha e, sem ele, preco vezes quantidade", () => {
  const order = {
    items: [
      // Linha com complemento: o total gravado ja inclui o adicional e manda.
      { totalCents: 4200, unitPriceCents: 3500, quantity: 1 },
      // Linha sem total gravado (API antiga): tres unidades, nao uma.
      { totalCents: null, unitPriceCents: 1500, quantity: 3 },
    ],
  };
  assert.equal(getOrderTotalCents(order), 4200 + 4500);
  assert.equal(getOrderTotalCents({ items: [] }), 0);
  assert.equal(getOrderTotalCents({}), 0);
});

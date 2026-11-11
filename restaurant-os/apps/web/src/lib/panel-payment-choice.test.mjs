import assert from "node:assert/strict";
import test from "node:test";
import { changeSuggestions, panelChangeLimit } from "../components/orders/payment-choice.ts";

/*
 * O teto do troco e as notas sugeridas do pedido feito no painel (07/11/2026).
 * As regras que barram o envio (nota abaixo do total, troco acima do teto)
 * sao do Novo pedido e tem prova em novo-pedido-rules e novo-pedido-papel.
 * Quem decide e o servidor (`resolvePanelPaymentIntent`), com as mesmas regras.
 */

test("teto de troco: entrega leva o teto da filial; balcao e retirada seguem o caixa", () => {
  const settings = { publicOrderMaxChangeCents: 10_000, allowOverpayment: false };
  assert.equal(panelChangeLimit(settings, "delivery"), 10_000);
  assert.equal(panelChangeLimit(settings, "counter"), 0);
  assert.equal(
    panelChangeLimit({ ...settings, allowOverpayment: true }, "counter"),
    10_000,
  );
  // Sem configuracao lida ainda: o padrao do servidor (R$ 100).
  assert.equal(panelChangeLimit(null, "delivery"), 10_000);
});

test("notas sugeridas: as proximas de 20, 50, 100 e 200 que cabem no teto", () => {
  assert.deepEqual(changeSuggestions(3_750, 10_000), [4_000, 5_000, 10_000]);
  // R$ 80: so a de 100 (200 daria R$ 120 de troco, acima do teto de R$ 100).
  assert.deepEqual(changeSuggestions(8_000, 10_000), [10_000]);
  assert.deepEqual(changeSuggestions(3_000, 0), []);
  assert.deepEqual(changeSuggestions(0, 10_000), []);
});

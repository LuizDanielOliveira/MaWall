import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, OWNER, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * NUNCA UM PEDIDO EM DOBRO (revisao W0-W3, achados 2, 4, 7 e 26).
 *
 * O envio sem resposta congela o rascunho. Tentar de novo tem de mandar a
 * MESMA chave e o MESMO corpo do primeiro envio, mesmo quando o contexto da
 * hora mudou: a pagina recarregou e os recursos do servidor (observacao do
 * item, observacao da entrega) nao responderam, ou a regra da filial
 * (sobrepagamento, teto do troco) chegou diferente. O corpo do primeiro envio
 * vai gravado com o rascunho; nada dele e refeito enquanto esta congelado.
 *
 * "Recarregar" aqui e o que o navegador faz: `pagehide`, a arvore desmonta
 * sem fechar, e outra copia dos modulos (outra aba de memoria) retoma pela
 * lista "Em espera".
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const networkDown = () => Object.assign(new Error("Sem conexao"), { status: 0 });
const intakeDown = () => {
  throw Object.assign(new Error("Servico indisponivel"), { status: 503 });
};
const NOTES = { features: ["item-notes", "delivery-note"], store: null, prepMinutes: null, brands: [] };
const BILL = { id: "bill-1", totalCents: 2890, paidCents: 0, status: "OPEN" };

async function reload(view) {
  await settle(300);
  window.dispatchEvent(new window.Event("pagehide"));
  await view.unmount();
  document.body.innerHTML = "";
}

/** A outra aba (depois de recarregar) retoma o rascunho pela espera. */
async function resume(options) {
  const again = setupNovoPedido(options);
  const held = again.store.readHeld(OWNER);
  assert.equal(held.length, 1, "o rascunho nao voltou para a espera");
  const view = await again.open({ resumeKey: held[0].key }, false);
  return { again, held: held[0], view };
}

test("nota do item: sem resposta, recarregar com o intake fora (503) e Tentar de novo manda a MESMA chave e o MESMO corpo, com a nota", async () => {
  const first = setupNovoPedido({ intake: NOTES, directResults: [{ error: networkDown() }] });
  const view = await first.open();
  await waitFor(() => first.calls.intake >= 1);
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"), "a montagem nao abriu");
  await click(button("Ao ponto"));
  await waitFor(() => $("#np-inote"), "a observacao do item nao apareceu");
  await input($("#np-inote"), "sem cebola");
  await click($("#np-build-add"));
  await click($(".np-primary"));
  await waitFor(() => first.calls.direct.length === 1 && /novoPedido\.submit\.unknown/.test($(".np-falta")?.textContent ?? ""), "o envio nao ficou incerto");
  assert.equal(first.calls.direct[0].body.items[0].notes, "sem cebola");
  await reload(view);

  const { again, held, view: resumed } = await resume({ intake: intakeDown, directResults: [{ ok: true }] });
  assert.equal(held.submit.state, "unknown");
  await waitFor(() => /novoPedido\.primary\.retry/.test($(".np-primary")?.textContent ?? ""), "o retomado nao pediu Tentar de novo");
  await click($(".np-primary"));
  await waitFor(() => again.calls.direct.length === 1, "o reenvio nao saiu");
  assert.equal(again.calls.direct[0].key, first.calls.direct[0].key, "a retentativa mudou de chave");
  assert.deepEqual(again.calls.direct[0].body, first.calls.direct[0].body, "a retentativa mudou o corpo");
  assert.equal(again.calls.direct[0].body.items[0].notes, "sem cebola", "a nota do item sumiu no reenvio");
  await waitOutcome(again, 1, "o reenvio nao terminou");
  assert.equal(again.outcomes[0].kind, "created");
  await resumed.unmount();
});

test("dinheiro com troco: a regra da filial muda depois de recarregar e Tentar de novo manda o MESMO corpo (troco para R$ 50) e a MESMA chave; o recebimento sai uma vez", async () => {
  const first = setupNovoPedido({ allowOverpayment: true, directResults: [{ error: networkDown() }] });
  const view = await first.open();
  await click(tile("Batata Trufada"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"), "o dinheiro nao abriu as notas");
  await click(button("R$ 50", $(".np-cash")));
  await click($(".np-primary"));
  await waitFor(() => first.calls.direct.length === 1 && /novoPedido\.submit\.unknown/.test($(".np-falta")?.textContent ?? ""), "o envio nao ficou incerto");
  assert.deepEqual(first.calls.direct[0].body.payment, { paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5000 });
  await reload(view);

  // Depois de recarregar a filial nao deixa mais registrar acima do total:
  // refazer o corpo tiraria o "troco para" e mudaria a chave.
  const { again, view: resumed } = await resume({ allowOverpayment: false, directResults: [{ bill: BILL }] });
  await waitFor(() => /novoPedido\.primary\.retry/.test($(".np-primary")?.textContent ?? ""), "o retomado nao pediu Tentar de novo");
  await click($(".np-primary"));
  await waitOutcome(again, 1, "nao terminou de receber");
  assert.equal(again.calls.direct.length, 1);
  assert.equal(again.calls.direct[0].key, first.calls.direct[0].key, "a retentativa mudou de chave");
  assert.deepEqual(again.calls.direct[0].body, first.calls.direct[0].body, "a retentativa mudou o corpo");
  assert.equal(again.calls.payments.length, 1, "o recebimento saiu mais de uma vez");
  await resumed.unmount();
});

test("observacao da entrega: sem resposta, recarregar com o intake fora e Tentar de novo manda a MESMA chave e o MESMO corpo, com a nota", async () => {
  const AGUIRRE = {
    id: "aguirre",
    label: "Rua Dom Aguirre, 1500",
    fullLabel: "Rua Dom Aguirre, 1500, Centro, Sorocaba, SP",
    lat: -23.51,
    lng: -47.46,
    precisionMeters: 8,
    street: "Rua Dom Aguirre",
    houseNumber: "1500",
    accuracy: "rooftop",
    numberMatched: true,
    kind: "address",
    postalCode: null,
    city: "Sorocaba",
    state: "SP",
    district: "Centro",
    distanceKm: 2.1,
    feeCents: 500,
    outOfRange: false,
  };
  const first = setupNovoPedido({
    delivery: true,
    intake: NOTES,
    search: () => [AGUIRRE],
    deliveryResults: [{ error: networkDown() }],
  });
  const view = await first.open();
  await waitFor(() => first.calls.intake >= 1);
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"), "o passo 1 da entrega nao abriu");
  await input($("#np-phone"), "15996302214");
  await input($("#np-name"), "Juliana Prado");
  await input($("#np-addr"), "rua aguirre");
  await settle(380);
  await waitFor(() => $("#np-addrlist .np-pop-item"), "a busca nao listou");
  await click($("#np-addrlist .np-pop-item"));
  await click($("#np-confirm"));
  await waitFor(() => /novoPedido\.totals\.fee R\$ 5,00/.test($(".np-totals")?.textContent ?? ""), "a taxa nao chegou");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"), "nao seguiu para os itens");
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"), "a observacao nao abriu");
  await input($("#np-note"), "deixar na portaria");
  await click($(".np-primary"));
  await waitFor(() => first.calls.delivery.length === 1, "a entrega nao saiu");
  assert.equal(first.calls.delivery[0].body.note, "deixar na portaria");
  await waitFor(() => /novoPedido\.submit\.unknown/.test($(".np-falta")?.textContent ?? ""), "o envio nao ficou incerto");
  await reload(view);

  const { again, view: resumed } = await resume({ delivery: true, intake: intakeDown, deliveryResults: [{ ok: true }] });
  await waitFor(() => /novoPedido\.primary\.retry/.test($(".np-primary")?.textContent ?? ""), "o retomado nao pediu Tentar de novo");
  await click($(".np-primary"));
  await waitFor(() => again.calls.delivery.length === 1, "o reenvio nao saiu");
  assert.equal(again.calls.delivery[0].key, first.calls.delivery[0].key, "a retentativa mudou de chave");
  assert.deepEqual(again.calls.delivery[0].body, first.calls.delivery[0].body, "a retentativa mudou o corpo");
  assert.equal(again.calls.delivery[0].body.note, "deixar na portaria", "a nota da entrega sumiu no reenvio");
  await waitOutcome(again, 1, "a entrega nao terminou");
  await resumed.unmount();
});

test("pedido criado e recebimento que falhou: recarregar e retomar so recebe (uma vez), nunca cria de novo", async () => {
  const first = setupNovoPedido({ directResults: [{ bill: BILL }], paymentResults: [{ error: networkDown() }] });
  const view = await first.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.card"));
  await click(button("novoPedido.pay.debit"));
  await click($(".np-primary"));
  await waitFor(() => $("#np-retry-pay"), "a falha do recebimento nao apareceu");
  assert.equal(first.calls.direct.length, 1);
  await reload(view);

  const { again, held, view: resumed } = await resume({ directResults: [{ bill: BILL }] });
  assert.equal(held.created?.code, "#B-4F21A", "o pedido criado se perdeu na espera");
  await waitFor(() => $("#np-retry-pay") ?? /novoPedido\.(primary\.receive|receive\.retry)/.test($(".np-primary")?.textContent ?? ""), "o retomado nao pediu para receber");
  assert.match($(".np-paystat")?.textContent ?? "", /#B-4F21A/);
  await click($("#np-retry-pay") ?? $(".np-primary"));
  await waitOutcome(again, 1, "nao terminou de receber");
  assert.equal(again.calls.direct.length, 0, "retomar criou o pedido de novo");
  assert.equal(again.calls.payments.length, 1);
  assert.deepEqual(again.calls.payments[0].body, first.calls.payments[0].body, "o recebimento mudou");
  await resumed.unmount();
});

test("recarregar NO MEIO do recebimento: o retomado so recebe, com o mesmo corpo, e nunca cria de novo", async () => {
  const first = setupNovoPedido({ allowOverpayment: true, directResults: [{ bill: BILL }], paymentResults: [{ hang: true }] });
  const view = await first.open();
  await click(tile("Batata Trufada"));
  await click($("#np-pay-first"));
  await waitFor(() => $("#np-cash-first"));
  await click(button("R$ 50", $(".np-cash")));
  await click($(".np-primary"));
  await waitFor(() => first.calls.payments.length === 1, "o recebimento nao saiu");
  assert.deepEqual(first.calls.payments[0].body, { method: "CASH", amountCents: 5000 });
  await reload(view);

  // A outra aba le "recebendo" como pagamento a conferir (A2); a regra da
  // filial chegou outra.
  const { again, held, view: resumed } = await resume({ allowOverpayment: false });
  assert.equal(held.submit.state, "payunknown");
  assert.ok(held.created, "o pedido criado se perdeu na espera");
  await click($("#np-retry-pay"));
  await waitOutcome(again, 1, "nao terminou de receber");
  assert.equal(again.calls.direct.length, 0, "retomar criou o pedido de novo");
  assert.deepEqual(again.calls.payments.map((call) => call.body), [{ method: "CASH", amountCents: 5000 }], "o recebimento mudou de valor");
  await resumed.unmount();
});

import assert from "node:assert/strict";
import test from "node:test";

import {
  EMPTY_CHECKOUT_ANCHOR,
  nextCheckoutAnchor,
} from "./waiter-checkout-anchor.js";

/**
 * COMPORTAMENTO, e nao texto-fonte.
 *
 * O defeito que motivou este arquivo passou por um contrato de texto-fonte
 * intacto: as duas regras que ele congelava — "semeia uma vez por conta" e
 * "trocar de mesa limpa o campo" — estavam escritas, corretas e presentes. O
 * que ninguem escreveu foi que as duas rodavam NO MESMO commit, em efeitos
 * diferentes, e que a segunda desfazia a primeira. `grep` nao ve isso; simular
 * a sequencia ve.
 *
 * A sequencia real esta em `chegar na tela de receber` abaixo, e ela e o
 * caminho que TODO garcom percorre: `GET /api/tables` traz a conta embutida na
 * sessao, entao sessao e conta chegam juntas.
 */

const target = (sessionId, billId, remainingCents) => ({
  sessionId,
  billId,
  remainingCents,
});

test("chegar na tela de receber semeia o campo com o valor a cobrar", () => {
  // Sessao e conta nascem no MESMO commit — este e o caso que ficava vazio.
  const decision = nextCheckoutAnchor(
    EMPTY_CHECKOUT_ANCHOR,
    target("session-6", "bill-6", 13200),
  );
  assert.equal(decision.changed, true);
  assert.equal(
    decision.seedCents,
    13200,
    "a tela chegou sem o valor a cobrar: a CTA nasce cinza e o dinheiro so entra para quem adivinhar tocar num atalho",
  );
  assert.equal(decision.clearAmount, false, "semear e limpar sao exclusivos");
  assert.deepEqual(decision.anchor, { sessionId: "session-6", billId: "bill-6" });
});

test("a conta que chega DEPOIS da sessao tambem semeia", () => {
  // Sem `bill.view` embutido, ou com a leitura de /bills/session mais lenta, a
  // conta aparece num segundo commit. O campo tem de nascer igual.
  const first = nextCheckoutAnchor(
    EMPTY_CHECKOUT_ANCHOR,
    target("session-6", null, 0),
  );
  assert.equal(first.seedCents, null);
  const second = nextCheckoutAnchor(
    first.anchor,
    target("session-6", "bill-6", 13200),
  );
  assert.equal(second.seedCents, 13200, "a conta atrasada nunca semeia o campo");
});

test("leitura de fundo que so move o restante NAO reescreve o campo", () => {
  /*
   * O cliente entrega R$ 200 numa conta de R$ 137,40, o garcom digita 200,00 e
   * nesse instante outro operador lanca um item. Reescrever aqui faria o troco
   * devolvido sair errado. Quem avisa e a faixa `remainingChanged`, que
   * bloqueia a CTA e oferece o novo valor.
   */
  const anchor = { sessionId: "session-6", billId: "bill-6" };
  const decision = nextCheckoutAnchor(anchor, target("session-6", "bill-6", 9100));
  assert.equal(decision.changed, false, "o restante novo reescreveu o campo");
  assert.equal(decision.seedCents, null);
  assert.equal(decision.resetSession, false);
});

test("trocar de mesa reancora na conta da mesa nova", () => {
  const anchor = { sessionId: "session-6", billId: "bill-6" };
  const decision = nextCheckoutAnchor(anchor, target("session-7", "bill-7", 8000));
  assert.equal(decision.resetSession, true, "recibo e divisao da mesa anterior ficam na tela");
  assert.equal(decision.seedCents, 8000);
  assert.equal(decision.clearAmount, false);
});

test("trocar para uma mesa SEM conta esvazia o campo da mesa anterior", () => {
  const anchor = { sessionId: "session-6", billId: "bill-6" };
  const decision = nextCheckoutAnchor(anchor, target("session-9", null, 0));
  assert.equal(decision.resetSession, true);
  assert.equal(decision.seedCents, null);
  assert.equal(
    decision.clearAmount,
    true,
    "o valor digitado na mesa anterior ficou no campo de uma mesa que nao deve nada",
  );
});

test("liberar a mesa NAO desfaz o recibo de mesa liberada", () => {
  /*
   * Ao liberar, o servidor fecha a sessao e `GET /api/tables` volta sem sessao
   * aberta. Se essa queda para `null` contasse como troca de mesa, a tela
   * limparia `releaseComplete` e o sucesso viraria "Mesa sem atendimento
   * aberto" — beco imediatamente apos o fim da jornada.
   */
  const anchor = { sessionId: "session-6", billId: "bill-6" };
  const decision = nextCheckoutAnchor(anchor, target(null, null, 0));
  assert.equal(decision.changed, false, "a mesa liberada foi tratada como troca de mesa");
  assert.equal(decision.resetSession, false);
  assert.deepEqual(decision.anchor, anchor, "a ancora foi perdida ao liberar a mesa");
});

test("aplicar a decisao duas vezes seguidas e inerte", () => {
  // O efeito roda em toda renderizacao; so a PRIMEIRA pode agir.
  const first = nextCheckoutAnchor(
    EMPTY_CHECKOUT_ANCHOR,
    target("session-6", "bill-6", 13200),
  );
  const second = nextCheckoutAnchor(
    first.anchor,
    target("session-6", "bill-6", 13200),
  );
  assert.equal(second.changed, false);
});

import assert from "node:assert/strict";
import test from "node:test";
import type { JourneyStep } from "../api.ts";
import {
  advanceJourney,
  canCancel,
  isBadEnding,
  isTerminal,
  modalityOf,
  stepFromOrderStatus,
  stepFromTracked,
  trailFor,
} from "./journey.ts";

test("resposta atrasada nao regride a jornada", () => {
  assert.equal(advanceJourney("SAIU_PARA_ENTREGA", "EM_PREPARO"), "SAIU_PARA_ENTREGA");
  assert.equal(advanceJourney("EM_PREPARO", "PRONTO"), "PRONTO");
  assert.equal(advanceJourney(null, "PENDING_REVIEW"), "PENDING_REVIEW");
  assert.equal(advanceJourney("EM_PREPARO", "RECUSADO"), "RECUSADO");
});

/**
 * O que estes testes protegem: a escada da tela nunca promete um degrau que
 * aquele pedido nao tem, e o acompanhamento para de perguntar na hora certa.
 *
 * Os dois modos de quebrar sao silenciosos. O primeiro e a escada de quem
 * REABRIU o link: sem saber a modalidade, mostrar "saiu para entrega" para quem
 * vai buscar no balcao inventa uma etapa que nunca vai acontecer. O segundo e o
 * fim do polling: parar cedo demais congela a tela (foi o defeito original,
 * que parava no aceite), e nao parar nunca deixa o celular perguntando de 15 em
 * 15 segundos por um pedido ja entregue.
 */

function keys(step: JourneyStep, known: "PICKUP" | "DELIVERY" | null) {
  return (trailFor(step, known) ?? []).map((rung) => rung.key);
}

function stateOf(
  step: JourneyStep,
  known: "PICKUP" | "DELIVERY" | null,
  key: string,
) {
  return (trailFor(step, known) ?? []).find((rung) => rung.key === key)?.state;
}

test("a entrega tem seis degraus e a retirada termina no balcao", () => {
  assert.deepEqual(keys("EM_PREPARO", "DELIVERY"), [
    "sent",
    "accepted",
    "preparing",
    "ready",
    "dispatched",
    "delivered",
  ]);
  assert.deepEqual(keys("EM_PREPARO", "PICKUP"), [
    "sent",
    "accepted",
    "preparing",
    "readyPickup",
    "pickedUp",
  ]);
});

test("sem saber a modalidade, a escada nao inventa a rua", () => {
  // Quem reabriu o link so tem o token: a rota nao diz se e entrega ou
  // retirada, e nao vai dizer. Ate o proprio degrau denunciar, a escada para no
  // que vale para os dois.
  const degraus = keys("EM_PREPARO", null);
  assert.ok(!degraus.includes("dispatched"), degraus.join(","));
  assert.ok(!degraus.includes("readyPickup"), degraus.join(","));
  assert.deepEqual(degraus, [
    "sent",
    "accepted",
    "preparing",
    "ready",
    "concluded",
  ]);
});

test("o degrau denuncia a modalidade quando ela e desconhecida", () => {
  assert.equal(modalityOf("PRONTO_PARA_RETIRAR", null), "PICKUP");
  assert.equal(modalityOf("SAIU_PARA_ENTREGA", null), "DELIVERY");
  // ENTREGUE nao denuncia: retirada concluida termina nele do mesmo jeito, e
  // chutar "entrega" mostraria "saiu para entrega" a quem foi ao balcao.
  assert.equal(modalityOf("ENTREGUE", null), null);
  // O que a memoria sabe vence qualquer palpite.
  assert.equal(modalityOf("ENTREGUE", "PICKUP"), "PICKUP");
});

test('o degrau atual e o unico "agora", e o que ja passou fica marcado', () => {
  assert.equal(stateOf("PENDING_REVIEW", "DELIVERY", "sent"), "done");
  assert.equal(stateOf("PENDING_REVIEW", "DELIVERY", "accepted"), "now");
  assert.equal(stateOf("PENDING_REVIEW", "DELIVERY", "ready"), "next");

  assert.equal(stateOf("SAIU_PARA_ENTREGA", "DELIVERY", "ready"), "done");
  assert.equal(stateOf("SAIU_PARA_ENTREGA", "DELIVERY", "dispatched"), "now");
  assert.equal(stateOf("SAIU_PARA_ENTREGA", "DELIVERY", "delivered"), "next");

  // Entregue e o fim: nenhum degrau fica piscando "agora" depois dele.
  const entregue = trailFor("ENTREGUE", "DELIVERY") ?? [];
  assert.ok(
    entregue.every((rung) => rung.state === "done"),
    JSON.stringify(entregue),
  );
});

test("desfecho nao vira escada apagada", () => {
  // Mostrar "recusado" como etapa cinza de uma trilha sugeriria que o pedido
  // ainda pode andar. Sao outro fim, e a tela troca de assunto.
  for (const desfecho of ["RECUSADO", "EXPIRADO", "CANCELADO"] as const) {
    assert.equal(trailFor(desfecho, "DELIVERY"), null, desfecho);
    assert.equal(isBadEnding(desfecho), true, desfecho);
  }
  assert.equal(isBadEnding("ENTREGUE"), false);
});

test("o acompanhamento continua ate um estado terminal, e nao ate o aceite", () => {
  // O defeito original: o polling parava ao sair de PENDING_REVIEW, e a tela
  // congelava em "aceito" enquanto a comida ia para a rua.
  for (const andando of [
    "PENDING_REVIEW",
    "ACEITO",
    "EM_PREPARO",
    "PRONTO",
    "SAIU_PARA_ENTREGA",
  ] as const) {
    assert.equal(isTerminal(andando), false, andando);
  }
  for (const fim of [
    "ENTREGUE",
    "PRONTO_PARA_RETIRAR",
    "RECUSADO",
    "EXPIRADO",
    "CANCELADO",
  ] as const) {
    assert.equal(isTerminal(fim), true, fim);
  }
});

test('"Cancelar pedido" so existe enquanto a loja nao decidiu', () => {
  // A janela e a MESMA do CAS do servidor: `PENDING_REVIEW`, e nada mais. Um
  // botao de cancelar num pedido aceito sempre falharia com 409 — e um botao
  // que sempre falha ensina o cliente a ignorar botoes.
  assert.equal(canCancel("PENDING_REVIEW"), true);
  for (const depois of [
    "ACEITO",
    "EM_PREPARO",
    "PRONTO",
    "PRONTO_PARA_RETIRAR",
    "SAIU_PARA_ENTREGA",
    "ENTREGUE",
    "RECUSADO",
    "EXPIRADO",
    "CANCELADO",
  ] as const) {
    assert.equal(canCancel(depois), false, depois);
  }
  // Quem reabriu o link e ainda nao tem resposta do servidor tambem nao ve o
  // gesto: cancelar exige saber o estado, nao supor.
  assert.equal(canCancel(null), false);
});

test("o 202 do envio entra na mesma lingua da jornada", () => {
  assert.equal(stepFromOrderStatus("PENDING_REVIEW"), "PENDING_REVIEW");
  // Auto-aceite responde ACCEPTED ja no envio: a tela nao pode mostrar
  // "aguardando a confirmacao" para um pedido que a loja ja aceitou.
  assert.equal(stepFromOrderStatus("ACCEPTED"), "ACEITO");
  assert.equal(stepFromOrderStatus("REJECTED"), "RECUSADO");
  assert.equal(stepFromOrderStatus("EXPIRED"), "EXPIRADO");
  assert.equal(stepFromOrderStatus("CANCELLED_BY_CUSTOMER"), "CANCELADO");
});

test("API antiga sem journeyStep degrada em vez de quebrar a tela", () => {
  // Rollback ou deploy pela metade: o servidor responde o corpo velho. Sem esta
  // traducao o comprovante viraria tela branca — a pior hora possivel para uma
  // pagina sumir.
  assert.equal(stepFromTracked({ status: "ACCEPTED" }), "ACEITO");
  assert.equal(stepFromTracked({ journeyStep: "PRONTO" }), "PRONTO");
  assert.equal(stepFromTracked({}), null);
});

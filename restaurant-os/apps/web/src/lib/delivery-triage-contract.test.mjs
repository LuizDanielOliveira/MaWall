import assert from "node:assert/strict";
import test from "node:test";

import {
  delayScoreMinutes,
  foldText,
  matchesDeliverySearch,
  summarizeBatchAssign,
  triageDeliveries,
} from "../components/delivery/delivery-triage.js";

/**
 * F6. Cada caso aqui e um minuto que o operador gastava rolando a lista com o
 * cliente ao telefone — ou um lote que ficou meio atribuido sem avisar.
 */

const NOW = Date.parse("2026-08-10T20:00:00.000Z");
const minutesAgo = (n) => new Date(NOW - n * 60_000).toISOString();
const minutesAhead = (n) => new Date(NOW + n * 60_000).toISOString();

function delivery(overrides = {}) {
  return {
    id: "d1",
    code: "D-101",
    customerName: "Jose da Silva",
    phone: "(11) 98765-4321",
    neighborhood: "Centro",
    addressLine: "Rua das Flores, 10",
    courierId: null,
    courierName: null,
    placedAt: minutesAgo(20),
    minutesOut: null,
    deadlineAt: null,
    ...overrides,
  };
}

test("busca ignora acento nos dois lados", () => {
  assert.equal(foldText("JOSE"), "jose");
  const d = delivery({ customerName: "Jose" });
  assert.equal(matchesDeliverySearch(d, "jose"), true);
  assert.equal(
    matchesDeliverySearch(delivery({ customerName: "Jo" }), "z"),
    false,
  );
});

test("busca por telefone ignora a mascara", () => {
  const d = delivery();
  assert.equal(matchesDeliverySearch(d, "98765"), true);
  assert.equal(matchesDeliverySearch(d, "(11) 98765"), true);
  assert.equal(matchesDeliverySearch(d, "11111"), false);
});

test("fragmento curto de digito nao vira busca de telefone", () => {
  // "10" aparece no endereco e no codigo; deixar 2 digitos casarem telefone
  // faria a busca devolver a fila inteira.
  const d = delivery({
    phone: "11987654321",
    code: "D-777",
    addressLine: "Rua X",
  });
  assert.equal(matchesDeliverySearch(d, "11"), false);
});

test("busca vazia nao esconde ninguem", () => {
  assert.equal(matchesDeliverySearch(delivery(), ""), true);
  assert.equal(matchesDeliverySearch(delivery(), null), true);
});

test("prazo estourado vence idade do pedido na urgencia", () => {
  const estourou = delivery({ id: "late", deadlineAt: minutesAgo(12) });
  const velho = delivery({ id: "old", placedAt: minutesAgo(90) });
  assert.ok(delayScoreMinutes(estourou, NOW) > 0);
  assert.equal(Math.round(delayScoreMinutes(estourou, NOW)), 12);
  // O antigo pontua 90 pela idade, mas quem tem prazo no futuro pontua negativo.
  const noPrazo = delivery({ id: "ok", deadlineAt: minutesAhead(15) });
  assert.ok(delayScoreMinutes(noPrazo, NOW) < 0);
  assert.equal(Math.round(delayScoreMinutes(velho, NOW)), 90);
});

test("ordem por urgencia poe o estourado na frente e mantem empate estavel", () => {
  const a = delivery({ id: "a", deadlineAt: minutesAhead(10) });
  const b = delivery({ id: "b", deadlineAt: minutesAgo(5) });
  const c = delivery({ id: "c", deadlineAt: minutesAhead(10) });
  const out = triageDeliveries({
    deliveries: [a, b, c],
    sort: "urgency",
    nowMs: NOW,
  });
  assert.deepEqual(
    out.map((d) => d.id),
    ["b", "a", "c"],
  );
});

test("sem ordenacao a sequencia de paradas do backend e preservada", () => {
  const a = delivery({ id: "a", deadlineAt: minutesAhead(30) });
  const b = delivery({ id: "b", deadlineAt: minutesAgo(30) });
  const out = triageDeliveries({ deliveries: [a, b], nowMs: NOW });
  assert.deepEqual(
    out.map((d) => d.id),
    ["a", "b"],
  );
});

test("filtro por entregador e o isolamento de quem esta sem ninguem", () => {
  const semNinguem = delivery({ id: "s", courierId: null });
  const doJoao = delivery({
    id: "j",
    courierId: "c-joao",
    courierName: "Joao",
  });
  const all = [semNinguem, doJoao];
  assert.deepEqual(
    triageDeliveries({ deliveries: all, courierId: "c-joao" }).map((d) => d.id),
    ["j"],
  );
  assert.deepEqual(
    triageDeliveries({ deliveries: all, courierId: "__none" }).map((d) => d.id),
    ["s"],
  );
  assert.equal(triageDeliveries({ deliveries: all }).length, 2);
});

test("resumo do lote conta o que entrou e diz por que o resto falhou", () => {
  const summary = summarizeBatchAssign([
    { status: "fulfilled", value: 1 },
    { status: "rejected", reason: new Error("conflito de status") },
    { status: "fulfilled", value: 1 },
    { status: "rejected", reason: new Error("conflito de status") },
    { status: "rejected", reason: new Error("entregador fora de turno") },
  ]);
  assert.equal(summary.total, 5);
  assert.equal(summary.assigned, 2);
  assert.equal(summary.failed, 3);
  // Motivo repetido aparece uma vez: cinco linhas iguais nao ajudam ninguem.
  assert.deepEqual(summary.reasons, [
    "conflito de status",
    "entregador fora de turno",
  ]);
});

test("lote inteiro bem-sucedido nao inventa motivo", () => {
  const summary = summarizeBatchAssign([
    { status: "fulfilled", value: 1 },
    { status: "fulfilled", value: 1 },
  ]);
  assert.deepEqual(summary, {
    total: 2,
    assigned: 2,
    failed: 0,
    reasons: [],
  });
});

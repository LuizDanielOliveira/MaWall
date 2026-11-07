import assert from "node:assert/strict";
import test from "node:test";
import { CENTRAL_GRACE_MS, withoutCentralTaken } from "./central-print-grace.ts";

/**
 * A fila do NAVEGADOR em Pedidos defere a Central do MaWall Desktop
 * (06/11/2026): o dono via a previa 14 s depois de a comanda ja ter saido na
 * termica e caia no dialogo do Windows.
 */
const NASCIDA = Date.parse("2026-11-06T22:47:24.000Z");

const candidate = (ticket) => ({
  ticketId: "t1",
  candidateAt: new Date(NASCIDA).toISOString(),
  order: {
    id: "o1",
    origin: "INTERNAL",
    status: "IN_PREPARATION",
    sentAt: new Date(NASCIDA).toISOString(),
    kitchenTickets: [{ id: "t1", kitchenStation: { type: "KITCHEN" }, ...ticket }],
  },
});

test("a comanda que a Central ja reservou ou imprimiu nao abre previa", () => {
  const pega = candidate({ printedByCentral: true, centralActive: true });
  assert.deepEqual(withoutCentralTaken([pega], NASCIDA + 60_000), []);
});

test("filial com Central: espera o respiro, contado pelo instante dos dados", () => {
  const nova = candidate({ printedByCentral: false, centralActive: true });
  // Resposta buscada 5 s depois de a comanda nascer: espera a Central.
  assert.deepEqual(withoutCentralTaken([nova], NASCIDA + 5_000), []);
  // Resposta buscada depois do respiro e a Central nao pegou: o navegador imprime.
  assert.deepEqual(withoutCentralTaken([nova], NASCIDA + CENTRAL_GRACE_MS), [nova]);
});

test("filial sem Central: nada muda, imprime na hora", () => {
  const sem = candidate({ centralActive: false });
  assert.deepEqual(withoutCentralTaken([sem], NASCIDA + 1_000), [sem]);
  // Resposta de servidor antigo (sem os sinais): tambem nada muda.
  const antiga = candidate({});
  assert.deepEqual(withoutCentralTaken([antiga], NASCIDA + 1_000), [antiga]);
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  PENDING_RESTORE_GRACE_MS,
  UNDO_WINDOW_MS,
  loadPendingActions,
  parsePendingActions,
  pendingStorageKey,
  planPendingRestore,
  resolveArrivals,
  savePendingActions,
  serializePendingActions,
  undoProgress,
} from "../kds/kds-pending.ts";

/**
 * Logica pura da janela de desfazer do KDS (02/09/2026): persistencia com
 * expiracao para sobreviver a F5, restauracao contra a fila autoritativa e
 * a regra de "ticket novo" que impede a reimpressao em massa no carregamento.
 */

const SCOPE = "t1:b1";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, String(value)),
    removeItem: (key) => void map.delete(key),
    map,
  };
}

test("pendente sobrevive ao ciclo guardar/ler e some quando a janela esvazia", () => {
  const storage = memoryStorage();
  const pending = new Map([
    ["t-1", { action: "ready", commitAt: 10_000 }],
    ["t-2", { action: "deliver", commitAt: 12_000 }],
  ]);
  savePendingActions("kitchen", SCOPE, pending, storage);
  assert.equal(storage.map.size, 1);
  assert.deepEqual(loadPendingActions("kitchen", SCOPE, storage), [
    { ticketId: "t-1", action: "ready", commitAt: 10_000 },
    { ticketId: "t-2", action: "deliver", commitAt: 12_000 },
  ]);
  // O bar nao le o pendente da cozinha, e outra filial tambem nao.
  assert.deepEqual(loadPendingActions("bar", SCOPE, storage), []);
  assert.deepEqual(loadPendingActions("kitchen", "t1:b2", storage), []);
  assert.notEqual(
    pendingStorageKey("kitchen", SCOPE),
    pendingStorageKey("bar", SCOPE),
  );

  savePendingActions("kitchen", SCOPE, new Map(), storage);
  assert.equal(
    storage.map.size,
    0,
    "mapa vazio apaga a chave em vez de gravar []",
  );
});

test("leitura desconfia do storage: forma errada, versao e escopo alheios sao descartados", () => {
  assert.deepEqual(parsePendingActions(null, SCOPE), []);
  assert.deepEqual(parsePendingActions("{nao e json", SCOPE), []);
  assert.deepEqual(
    parsePendingActions(
      JSON.stringify({ version: 2, scope: SCOPE, entries: [] }),
      SCOPE,
    ),
    [],
  );
  const raw = JSON.stringify({
    version: 1,
    scope: SCOPE,
    entries: [
      { ticketId: "ok", action: "ready", commitAt: 5 },
      { ticketId: "ok", action: "deliver", commitAt: 6 }, // duplicado
      { ticketId: "", action: "ready", commitAt: 5 },
      { ticketId: "x", action: "start", commitAt: 5 }, // start nunca e pendente
      { ticketId: "y", action: "ready", commitAt: "5" },
      { ticketId: "z", action: "ready", commitAt: Number.NaN },
      null,
      "texto",
    ],
  });
  assert.deepEqual(parsePendingActions(raw, SCOPE), [
    { ticketId: "ok", action: "ready", commitAt: 5 },
  ]);
  assert.deepEqual(parsePendingActions(raw, "outro"), []);
  assert.equal(
    JSON.parse(
      serializePendingActions(
        SCOPE,
        new Map([["a", { action: "ready", commitAt: 1 }]]),
      ),
    ).scope,
    SCOPE,
  );
});

test("restauracao: rearma o que ainda conta, envia o que venceu no F5, descarta o velho e o que mudou", () => {
  const now = 100_000;
  const entries = [
    { ticketId: "rearm", action: "ready", commitAt: now + 3_000 },
    { ticketId: "commit", action: "deliver", commitAt: now - 1_000 },
    {
      ticketId: "expired",
      action: "ready",
      commitAt: now - PENDING_RESTORE_GRACE_MS - 1,
    },
    { ticketId: "gone", action: "ready", commitAt: now + 1_000 },
    { ticketId: "moved", action: "ready", commitAt: now + 1_000 },
  ];
  const tickets = [
    { id: "rearm", status: "IN_PREPARATION" },
    { id: "commit", status: "READY" },
    { id: "expired", status: "IN_PREPARATION" },
    // "gone" nao esta mais na fila; "moved" ja avancou por outro monitor.
    { id: "moved", status: "READY" },
  ];
  const plan = planPendingRestore(entries, tickets, now);
  assert.deepEqual(
    plan.rearm.map((e) => e.ticketId),
    ["rearm"],
  );
  assert.deepEqual(
    plan.commitNow.map((e) => e.ticketId),
    ["commit"],
  );
  assert.deepEqual(
    plan.expired.map((e) => e.ticketId),
    ["expired"],
  );
  assert.deepEqual(
    plan.dropped.map((e) => e.ticketId),
    ["gone", "moved"],
  );
  // Na borda da carencia ainda envia; um ms depois, nao.
  assert.equal(
    planPendingRestore(
      [
        {
          ticketId: "b",
          action: "ready",
          commitAt: now - PENDING_RESTORE_GRACE_MS,
        },
      ],
      [{ id: "b", status: "IN_PREPARATION" }],
      now,
    ).commitNow.length,
    1,
  );
});

test("barra e contador: fracao em [0,1] e segundos arredondados para cima", () => {
  const pending = { action: "ready", commitAt: 10_000 };
  assert.deepEqual(undoProgress(pending, 10_000 - UNDO_WINDOW_MS), {
    secondsLeft: 5,
    fraction: 1,
  });
  assert.deepEqual(undoProgress(pending, 9_100), {
    secondsLeft: 1,
    fraction: 0.18,
  });
  assert.deepEqual(undoProgress(pending, 10_000), {
    secondsLeft: 0,
    fraction: 0,
  });
  assert.deepEqual(undoProgress(pending, 99_000), {
    secondsLeft: 0,
    fraction: 0,
  });
  // Pendente restaurado com janela maior que a padrao nunca passa de 1.
  assert.equal(
    undoProgress({ action: "ready", commitAt: 60_000 }, 0).fraction,
    1,
  );
});

test("tickets novos: a fila em carregamento nunca vira baseline, e a primeira fila real nao 'chega'", () => {
  // Primeira renderizacao: consulta em voo, fila [] — sem baseline.
  let step = resolveArrivals(null, [], false);
  assert.equal(step.baseline, null);
  assert.deepEqual(step.fresh, []);
  // Resposta real com 12 tickets ja em preparo: baseline nasce, NADA e novo
  // (era isto que reimprimia a fila inteira a cada carregamento).
  const ids = Array.from({ length: 12 }, (_, i) => `t-${i}`);
  step = resolveArrivals(step.baseline, ids, true);
  assert.equal(step.baseline.size, 12);
  assert.deepEqual(step.fresh, []);
  // Poll seguinte com um ticket a mais: so ele e novo.
  step = resolveArrivals(step.baseline, [...ids, "t-novo"], true);
  assert.deepEqual(step.fresh, ["t-novo"]);
  // Refetch nao autoritativo (stale) DEPOIS do baseline continua enxergando
  // chegadas: o baseline so exige autoridade para nascer.
  step = resolveArrivals(step.baseline, [...ids, "t-novo", "t-outro"], false);
  assert.deepEqual(step.fresh, ["t-outro"]);
  // ...e o que ele viu fica GRAVADO: sem isto o poll autoritativo seguinte
  // trataria "t-outro" como novo de novo — segundo som e SEGUNDA impressao do
  // mesmo pedido.
  step = resolveArrivals(step.baseline, [...ids, "t-novo", "t-outro"], true);
  assert.deepEqual(step.fresh, []);
});

test("baseline nao encolhe sem autoridade: fila vazia por troca de consulta nao faz a fila inteira 'chegar'", () => {
  // Turno em andamento: baseline ancorado numa fila autoritativa de 12.
  const ids = Array.from({ length: 12 }, (_, i) => `t-${i}`);
  let step = resolveArrivals(null, ids, true);
  assert.equal(step.baseline.size, 12);

  // A consulta troca de chave (filial/estacao) ou `canQueryKitchen` cai: o
  // board renderiza com `tickets: []` e SEM autoridade. Nada chegou...
  step = resolveArrivals(step.baseline, [], false);
  assert.deepEqual(step.fresh, []);
  // ...e o baseline NAO pode ter sido zerado.
  assert.equal(step.baseline.size, 12);

  // Quando a fila autoritativa volta, ela e a mesma de sempre: nenhum ticket
  // "chega" (era aqui que o monitor reimprimia a fila inteira no meio do
  // turno, com todas as previas abertas ao mesmo tempo).
  step = resolveArrivals(step.baseline, ids, true);
  assert.deepEqual(step.fresh, []);

  // Contraprova: a fila autoritativa continua ESQUECENDO quem saiu, senao o
  // baseline cresceria para sempre e um ticket reaberto nunca mais soaria.
  step = resolveArrivals(step.baseline, ids.slice(0, 3), true);
  assert.equal(step.baseline.size, 3);
  step = resolveArrivals(step.baseline, ids, true);
  assert.deepEqual(step.fresh, ids.slice(3));
});

import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const { replanApplyKey, replanFailureOf, replanOffered, replanReasonOf } =
  await import("../components/delivery/run-replan-model.ts");
const { ApiError } = await import("./api-error.ts");
const { projectDockRuns } = await import(
  "../components/delivery/delivery-dock-views.ts"
);

/*
 * O QUE O PAINEL DO REPLANEJAMENTO DECIDE SEM REDE (Entregas V3 5.6): o
 * motivo da revisao pelo que o servidor acusou, quando o botao nasce, como
 * cada recusa do servidor e lida, e a chave da publicacao. O fluxo montado
 * (Central real, `fetch` dublado) esta em
 * `replanejar-a-corrida.behavior.test.mjs`.
 */

const cancelled = { deliveryId: "b", reason: "CANCELLED", visited: false, goodsOnBoard: true };

test("o motivo vem do que o servidor acusou: cancelada vence, depois endereco e ordem; sem nada, e a loja", () => {
  assert.equal(
    replanReasonOf({ divergence: ["ORDER_DIFFERS", "STOP_REMOVED"], removed: [cancelled] }),
    "STOP_CANCELLED",
  );
  // Tirada por desatribuicao nao e cancelamento.
  assert.equal(
    replanReasonOf({
      divergence: ["STOP_REMOVED"],
      removed: [{ ...cancelled, reason: "UNASSIGNED" }],
    }),
    "OPERATOR",
  );
  assert.equal(
    replanReasonOf({ divergence: ["ADDRESS_CHANGED", "ORDER_DIFFERS"], removed: [] }),
    "ADDRESS_CORRECTED",
  );
  assert.equal(replanReasonOf({ divergence: ["ORDER_DIFFERS"], removed: [] }), "ORDER_DIFFERS");
  assert.equal(replanReasonOf({ divergence: [], removed: [] }), "OPERATOR");
  assert.equal(replanReasonOf(null), "OPERATOR");
});

/*
 * DECISAO DO 4.8: a tentativa encerrada no meio da corrida nao acusa "Rota a
 * revisar" (o portal ja mostra a mercadoria voltando). Quem revisa a corrida
 * pelo inspetor mesmo assim revisa pelo motivo que existe — a mercadoria
 * voltando —, e nao por "revisao pedida pela loja". O que o servidor acusou
 * continua vencendo.
 */
test("4.8: com mercadoria voltando e nada acusado, o motivo e GOODS_RETURN; o que o servidor acusou vence", () => {
  const goods = { goodsReturning: true };
  assert.equal(replanReasonOf({ divergence: [], removed: [] }, goods), "GOODS_RETURN");
  assert.equal(
    replanReasonOf({ divergence: ["RETURN_ORIGIN_CHANGED"], removed: [] }, goods),
    "GOODS_RETURN",
  );
  assert.equal(
    replanReasonOf({ divergence: ["ORDER_DIFFERS"], removed: [] }, goods),
    "ORDER_DIFFERS",
  );
  assert.equal(
    replanReasonOf({ divergence: ["STOP_REMOVED"], removed: [cancelled] }, goods),
    "STOP_CANCELLED",
  );
  assert.equal(replanReasonOf({ divergence: [], removed: [] }, { goodsReturning: false }), "OPERATOR");
});

test("o botao so nasce na corrida persistida, com plano, na rua e com o que fazer", () => {
  const base = {
    legacy: false,
    plan: { revision: 1 },
    progress: { next: { kind: "STOP", deliveryId: "c" } },
    phase: "ON_ROUTE",
  };
  assert.equal(replanOffered(base), true);
  assert.equal(
    replanOffered({ ...base, phase: "RETURNING", progress: { next: { kind: "RETURN" } } }),
    true,
    "a ultima cancelada: so a volta, e ainda revisavel (V3-RUN07a)",
  );
  assert.equal(replanOffered({ ...base, legacy: true }), false);
  assert.equal(replanOffered({ ...base, plan: undefined }), false);
  assert.equal(replanOffered({ ...base, phase: "AT_STORE" }), false);
  assert.equal(replanOffered({ ...base, phase: "CLOSED" }), false);
  assert.equal(replanOffered({ ...base, progress: { next: null } }), false);
  assert.equal(replanOffered({ ...base, progress: null }), false);
});

function refusal(status, payload, kind) {
  return new ApiError(payload?.message ?? "recusa", status, payload, kind);
}

test("cada recusa do servidor vira o que o painel sabe fazer", () => {
  assert.deepEqual(
    replanFailureOf(
      refusal(409, {
        code: "DELIVERY_RUN_REPLAN_STALE",
        changes: [
          { label: "1007 foi entregue." },
          { label: "1007 foi entregue." },
          { label: "O endereço de 1009 mudou." },
          { nope: true },
        ],
        current: { planRevision: 3 },
        retry: "PREVIEW_AGAIN",
      }),
    ),
    {
      kind: "stale",
      changes: ["1007 foi entregue.", "O endereço de 1009 mudou."],
      revision: 3,
    },
  );
  assert.deepEqual(
    replanFailureOf(
      refusal(409, {
        code: "DELIVERY_RUN_PLAN_REVISION_CONFLICT",
        current: { planRevision: 4 },
      }),
    ),
    { kind: "conflict", revision: 4 },
  );
  assert.deepEqual(
    replanFailureOf(refusal(409, { code: "IDEMPOTENCY_FINGERPRINT_MISMATCH" })),
    { kind: "conflict", revision: null },
  );
  assert.deepEqual(
    replanFailureOf(refusal(409, { code: "DELIVERY_RUN_REPLAN_EXPIRED" })),
    { kind: "expired" },
  );
  assert.deepEqual(
    replanFailureOf(refusal(409, { code: "DELIVERY_RUN_NOT_ACTIVE" })),
    { kind: "notActive" },
  );
  assert.deepEqual(
    replanFailureOf(refusal(409, { code: "DELIVERY_RUN_LEGACY" })),
    { kind: "legacy" },
  );
  assert.deepEqual(
    replanFailureOf(refusal(400, { code: "DELIVERY_RUN_REPLAN_BASIS_MISMATCH" })),
    { kind: "refused" },
  );
  assert.deepEqual(replanFailureOf(new Error("sem ApiError")), { kind: "refused" });
});

test("rede, timeout, gateway sem codigo e comando pendente sao INCERTEZA: repete com a mesma chave", () => {
  assert.deepEqual(replanFailureOf(new ApiError("rede", 0, null)), { kind: "uncertain" });
  assert.deepEqual(
    replanFailureOf(new ApiError("tempo", 0, null, "timeout")),
    { kind: "uncertain" },
  );
  assert.deepEqual(replanFailureOf(refusal(503, null)), { kind: "uncertain" });
  assert.deepEqual(
    replanFailureOf(refusal(409, { code: "IDEMPOTENCY_COMMAND_PENDING" })),
    { kind: "uncertain" },
  );
  assert.deepEqual(
    replanFailureOf(refusal(409, { code: "IDEMPOTENCY_OUTCOME_UNKNOWN" })),
    { kind: "uncertain" },
  );
});

test("a chave da publicacao e da previa: o mesmo gesto, a mesma chave", () => {
  assert.equal(replanApplyKey("prev-1"), "replan.apply.prev-1");
  assert.equal(replanApplyKey("prev-1"), replanApplyKey("prev-1"));
  assert.notEqual(replanApplyKey("prev-1"), replanApplyKey("prev-2"));
});

test("a doca carrega o plano e a referencia da corrida do servidor; a sintetizada fica sem os dois", () => {
  const stop = (id, over = {}) => ({
    id,
    status: "DISPATCHED",
    courierId: "c1",
    courierName: "Ana",
    dispatchedAt: "2026-09-28T20:00:00.000Z",
    returnedAt: null,
    returnDueAt: null,
    courierReportedReturnAt: null,
    ...over,
  });
  const plan = { revision: 2, appliedAt: "2026-09-28T20:10:00.000Z" };
  const progress = { planRevision: 2, needsReview: false, divergence: [] };
  const [persisted, solo] = projectDockRuns(
    [stop("a", { runId: "run-1" }), stop("x", { courierId: "c2" })],
    [
      {
        id: "run-1",
        legacy: false,
        version: 3,
        courierId: "c1",
        dispatchedAt: "2026-09-28T20:00:00.000Z",
        stopIds: ["a"],
        phase: "ON_ROUTE",
        plan,
        progress,
      },
    ],
  );
  assert.equal(persisted.plan, plan);
  assert.equal(persisted.progress, progress);
  assert.equal(solo.id, "solo:x");
  assert.equal(solo.plan, null);
  assert.equal(solo.progress, null);
});

import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const { collectBaseChanged, collectFailure, createRunCollectAttempts } =
  await import("../components/delivery/run-collect.ts");
// As decisoes do cartao sairam do modulo da rota (Entregas V3 4.8a).
const {
  buildCollectBody,
  collectCta,
  projectedExpectedCashCents,
  resolutionsReady,
  runCodeOf,
  runPhaseLabel,
} = await import("../components/delivery/run-collect-view.ts");
const { ApiError } = await import("./api-error.ts");

/*
 * RECOLHER EM UMA ACAO — as decisoes puras do cartao (26/09/2026).
 *
 * O que estes testes prendem: o botao diz o valor FINAL e conhecido; zero e
 * zero e nulo e nulo; a chave de idempotencia e do GESTO; e cada recusa do
 * servidor vira exatamente um caminho no cartao, nunca um modal generico.
 */

const summary = (overrides = {}) => ({
  eligible: true,
  blockers: [],
  expectedCashCents: 10_000,
  cashSalesCents: 7_000,
  changeFundCents: 3_000,
  electronic: [],
  prepaidCents: 0,
  alreadySettledCents: 0,
  unknown: [],
  summaryVersion: "v1",
  ...overrides,
});

test("o botao diz o compromisso: valor conhecido, zero, ou resolver primeiro", () => {
  assert.deepEqual(collectCta(summary()), { kind: "amount", cents: 10_000 });
  assert.deepEqual(collectCta(summary({ expectedCashCents: 0 })), {
    kind: "noCash",
  });
  // `null` NAO e zero: e "nao sei como o cliente pagou".
  assert.deepEqual(
    collectCta(
      summary({
        eligible: false,
        expectedCashCents: null,
        unknown: [{ deliveryId: "d2", remainingCents: 2_500 }],
        blockers: [
          { code: "PAYMENT_UNKNOWN", deliveryId: "d2", message: "sem forma" },
        ],
      }),
    ),
    { kind: "resolve", deliveryIds: ["d2"] },
  );
  // Sem resumo (servidor anterior, corrida sintetizada): nenhum numero.
  assert.deepEqual(collectCta(null), { kind: "unavailable" });
  assert.deepEqual(collectCta(undefined), { kind: "unavailable" });
});

test("parada na rua, codigo pendente e corrida ja recolhida bloqueiam; so o fato destrava", () => {
  const blocked = collectCta(
    summary({
      eligible: false,
      blockers: [
        { code: "STOP_PENDING", deliveryId: "d3", message: "na rua" },
        { code: "PAYMENT_UNKNOWN", deliveryId: "d2", message: "sem forma" },
      ],
      expectedCashCents: null,
      unknown: [{ deliveryId: "d2", remainingCents: 100 }],
    }),
  );
  assert.equal(blocked.kind, "blocked");
  assert.deepEqual(
    blocked.blockers.map((blocker) => blocker.code),
    ["STOP_PENDING"],
    "a resolucao inline nao pode aparecer por cima de uma parada que ainda esta na rua",
  );
  assert.equal(
    collectCta(
      summary({
        eligible: false,
        blockers: [{ code: "ALREADY_COLLECTED", message: "ja recolhida" }],
      }),
    ).kind,
    "blocked",
  );
});

test("a resolucao inline so fecha com forma escolhida — e em dinheiro, com o valor que cobre o restante", () => {
  const withUnknown = summary({
    expectedCashCents: null,
    unknown: [
      { deliveryId: "d2", remainingCents: 2_500 },
      { deliveryId: "d4", remainingCents: 1_000 },
    ],
  });
  assert.equal(resolutionsReady(withUnknown, {}), false);
  assert.equal(
    resolutionsReady(withUnknown, {
      d2: { paymentMethod: "PIX_EXTERNAL" },
      d4: { paymentMethod: "CASH", tenderedCents: 900 },
    }),
    false,
    "dinheiro abaixo do restante e a mesma trava do acerto por parada",
  );
  const done = {
    d2: { paymentMethod: "PIX_EXTERNAL" },
    d4: { paymentMethod: "CASH", tenderedCents: 2_000 },
  };
  assert.equal(resolutionsReady(withUnknown, done), true);
  // A projecao e a soma do servidor mais o RESTANTE do que virou dinheiro —
  // nunca o valor entregue (o troco nao e receita).
  assert.equal(projectedExpectedCashCents(withUnknown, done), 7_000 + 3_000 + 1_000);
  assert.equal(projectedExpectedCashCents(withUnknown, {}), null);
  // Sem desconhecidos a projecao e o proprio numero do servidor.
  assert.equal(projectedExpectedCashCents(summary(), {}), 10_000);
});

test("o corpo do POST carrega o resumo MOSTRADO, as resolucoes e a diferenca com motivo", () => {
  const withUnknown = summary({
    expectedCashCents: null,
    unknown: [{ deliveryId: "d2", remainingCents: 2_500 }],
  });
  assert.deepEqual(buildCollectBody({ summary: summary(), resolutions: {}, difference: null }), {
    summaryVersion: "v1",
    expectedCashCents: 10_000,
  });
  assert.deepEqual(
    buildCollectBody({
      summary: withUnknown,
      resolutions: { d2: { paymentMethod: "CASH", tenderedCents: 3_000 } },
      difference: { receivedCashCents: 12_000, note: "faltou uma nota" },
    }),
    {
      summaryVersion: "v1",
      expectedCashCents: 12_500,
      resolutions: [{ deliveryId: "d2", paymentMethod: "CASH", tenderedCents: 3_000 }],
      receivedCashCents: 12_000,
      note: "faltou uma nota",
    },
  );
  // Forma eletronica nao leva valor entregue: nao ha troco em maquininha.
  assert.deepEqual(
    buildCollectBody({
      summary: withUnknown,
      resolutions: { d2: { paymentMethod: "DEBIT_MACHINE", tenderedCents: 9 } },
      difference: null,
    }).resolutions,
    [{ deliveryId: "d2", paymentMethod: "DEBIT_MACHINE" }],
  );
});

test("o codigo da corrida sao os seis ultimos do id; a legada nao ganha numero inventado", () => {
  assert.equal(runCodeOf({ id: "run_01J8ZK3QW9ABCDEF", legacy: false }), "ABCDEF");
  assert.equal(runCodeOf({ id: "7f9a-2c", legacy: false }), "7F9A2C");
  assert.equal(
    runCodeOf({ id: "legacy:c1@2026-09-26T10:00:00.000Z", legacy: true }),
    null,
  );
});

test("a fase do cartao e a do servidor, com o acerto pendente por cima", () => {
  assert.equal(runPhaseLabel({ phase: "ON_ROUTE", settlementPendingReason: null }), "onRoute");
  assert.equal(runPhaseLabel({ phase: "RETURNING", settlementPendingReason: null }), "returning");
  assert.equal(runPhaseLabel({ phase: "AT_STORE", settlementPendingReason: null }), "atStore");
  assert.equal(runPhaseLabel({ phase: "CLOSED", settlementPendingReason: null }), "closed");
  assert.equal(
    runPhaseLabel({ phase: "AT_STORE", settlementPendingReason: "CASH_REGISTER_CLOSED" }),
    "pendingSettlement",
  );
});

test("a chave de idempotencia e do GESTO: o mesmo gesto reaproveita, e so fechar troca", () => {
  let n = 0;
  const attempts = createRunCollectAttempts(() => `n${++n}`);
  const legacy = "legacy:c1@2026-09-26T10:00:00.000Z";
  const first = attempts.key(legacy);
  assert.equal(attempts.key(legacy), first, "duplo clique e retentativa sao um gesto so");
  assert.equal(n, 1);
  assert.match(first, /^[A-Za-z0-9._:-]{8,200}$/, "cabe no alfabeto do kernel");
  assert.equal(first, "delivery.run.collect.legacy:c1-2026-09-26T10:00:00.000Z.n1");
  attempts.settle(legacy);
  assert.notEqual(attempts.key(legacy), first, "depois de fechar, o toque seguinte e outro gesto");
  // Corridas diferentes nunca dividem gesto.
  assert.notEqual(attempts.key("run_2"), attempts.key(legacy));
  assert.equal(attempts.openCount, 2);
  assert.throws(() => attempts.key(""), /without_run/);
});

test("cada recusa do servidor vira um caminho nomeado no cartao; rede e timeout sao incerteza", () => {
  const api = (status, payload, kind) =>
    new ApiError("x", status, payload, kind ?? undefined, `http_${status}`);
  const current = { id: "run_1", version: 4, stopIds: ["a"] };
  assert.deepEqual(
    collectFailure(api(409, { code: "DELIVERY_RUN_VERSION_CONFLICT", current })),
    { kind: "versionConflict", current },
  );
  assert.deepEqual(
    collectFailure(api(409, { code: "DELIVERY_RUN_SUMMARY_CHANGED", current })),
    { kind: "summaryChanged", current },
  );
  // Um `current` sem cara de corrida nao entra no cartao.
  assert.deepEqual(
    collectFailure(api(409, { code: "DELIVERY_RUN_SUMMARY_CHANGED", current: { id: 1 } })),
    { kind: "summaryChanged", current: null },
  );
  assert.deepEqual(
    collectFailure(api(409, { code: "DELIVERY_RUN_STOPS_PENDING", deliveryIds: ["a", 7, "b"] })),
    { kind: "stopsPending", deliveryIds: ["a", "b"] },
  );
  assert.deepEqual(
    collectFailure(api(409, { code: "DELIVERY_RUN_ALREADY_COLLECTED", receiptId: "r1" })),
    { kind: "alreadyCollected", receiptId: "r1" },
  );
  assert.deepEqual(
    collectFailure(api(400, { code: "DELIVERY_RUN_PAYMENT_UNKNOWN", deliveryIds: ["d2"] })),
    { kind: "paymentUnknown", deliveryIds: ["d2"] },
  );
  assert.deepEqual(
    collectFailure(api(409, { code: "DELIVERY_RUN_DIFFERENCE_UNRESOLVED" })),
    { kind: "differenceUnresolved" },
  );
  assert.deepEqual(collectFailure(api(0, null, "network")), { kind: "uncertain" });
  assert.deepEqual(collectFailure(api(0, null, "timeout")), { kind: "uncertain" });
  assert.deepEqual(collectFailure(api(403, { code: "FORBIDDEN" })), { kind: "refused" });
  assert.deepEqual(collectFailure(new Error("boom")), { kind: "refused" });
});

test("502/503/504 (e 408/425) SEM `code` sao incerteza, nao recusa: o gateway respondeu, o servidor talvez gravou", () => {
  const api = (status, payload) => new ApiError("x", status, payload);
  // O molde do erro real: `kindForHttpStatus` da "unavailable" a 5xx/408/425.
  for (const status of [502, 503, 504, 408, 425]) {
    assert.equal(api(status, null).kind, "unavailable");
    assert.deepEqual(collectFailure(api(status, null)), { kind: "uncertain" }, `status ${status}`);
  }
  // Corpo sem `code` estruturado (pagina HTML do proxy, texto, lista): idem.
  assert.deepEqual(collectFailure(api(502, "<html>Bad Gateway</html>")), { kind: "uncertain" });
  assert.deepEqual(collectFailure(api(503, { error: "unavailable" })), { kind: "uncertain" });
  assert.deepEqual(collectFailure(api(504, ["timeout"])), { kind: "uncertain" });
  // Um 5xx COM `code` do servidor e o servidor recusando: fecha o gesto.
  assert.deepEqual(collectFailure(api(500, { code: "INTERNAL_ERROR" })), { kind: "refused" });
  // 4xx sem code continua recusa: o servidor respondeu e nao gravou.
  assert.deepEqual(collectFailure(api(400, null)), { kind: "refused" });
  assert.deepEqual(collectFailure(api(409, null)), { kind: "refused" });
});

test("os codigos NAO finais do kernel de idempotencia sao incerteza; o fingerprint e conflito de base", () => {
  const api = (status, payload) => new ApiError("x", status, payload);
  // "Repita com a MESMA chave": o comando ainda roda, ou o efeito pode ter
  // confirmado sem resposta finalizada. Rodar a chave aqui duplicaria o gesto.
  assert.deepEqual(
    collectFailure(api(409, { code: "IDEMPOTENCY_COMMAND_PENDING", leaseExpiresAt: "x" })),
    { kind: "uncertain" },
  );
  assert.deepEqual(
    collectFailure(api(409, { code: "IDEMPOTENCY_OUTCOME_UNKNOWN" })),
    { kind: "uncertain" },
  );
  assert.deepEqual(
    collectFailure(api(503, { code: "IDEMPOTENCY_OUTCOME_UNKNOWN" })),
    { kind: "uncertain" },
  );
  // A mesma chave com outra base: o cartao pede outro toque (chave nova),
  // sem `current` — a corrida entra pelo refetch.
  assert.deepEqual(
    collectFailure(api(409, { code: "IDEMPOTENCY_FINGERPRINT_MISMATCH" })),
    { kind: "versionConflict", current: null },
  );
  // Os finais do kernel continuam recusa nomeada pelo tradutor de sempre.
  assert.deepEqual(
    collectFailure(api(409, { code: "IDEMPOTENCY_RECONCILED_NO_RETRY" })),
    { kind: "refused" },
  );
  assert.deepEqual(
    collectFailure(api(429, { code: "IDEMPOTENCY_AMBIGUOUS_LIMIT_REACHED" })),
    { kind: "refused" },
  );
});

test("a releitura pos-incerteza compara a BASE do gesto: versao ou resumo diferentes fecham a chave", () => {
  const shown = { version: 3, summaryVersion: "sv-a" };
  const run = (over = {}) => ({
    version: 3,
    collect: { summaryVersion: "sv-a" },
    ...over,
  });
  assert.equal(collectBaseChanged(shown, run()), null, "mesma base: a mesma chave continua");
  assert.equal(collectBaseChanged(shown, run({ version: 4 })), "versionConflict");
  assert.equal(
    collectBaseChanged(shown, run({ collect: { summaryVersion: "sv-b" } })),
    "summaryChanged",
  );
  // A versao manda: mudou tudo, e conflito de versao (a corrida mudou).
  assert.equal(
    collectBaseChanged(shown, run({ version: 5, collect: { summaryVersion: "sv-b" } })),
    "versionConflict",
  );
  // A releitura sem resumo (servidor anterior) nao e o resumo mostrado.
  assert.equal(collectBaseChanged(shown, run({ collect: null })), "summaryChanged");
  // Sem base guardada (gesto que este aparelho nao iniciou) nada e afirmado.
  assert.equal(collectBaseChanged(null, run({ version: 9 })), null);
  assert.equal(collectBaseChanged(undefined, run()), null);
});

/*
 * "MERCADORIA VOLTOU" NO RECOLHER (Entregas V3 4.8). A parada ainda na rua
 * soma o dinheiro dela no resumo; com ocorrencia aberta de mercadoria o
 * servidor so recolhe com a resolucao `GOODS_RETURNED`, e confere o numero do
 * botao contra o plano com a MESMA resolucao. O servidor manda quanto cada
 * parada soma (`incidentOpen[].cashCents`): a tela so tira esse numero.
 */
const presa = (overrides = {}) =>
  summary({
    eligible: false,
    blockers: [
      { code: "INCIDENT_OPEN", deliveryId: "d5", message: "ocorrencia aberta" },
    ],
    // A 70 entregue, a d5 (50 em dinheiro) na rua com o cliente ausente.
    expectedCashCents: 7_000 + 5_000 + 3_000,
    cashSalesCents: 7_000 + 5_000,
    incidentOpen: [{ deliveryId: "d5", incidentIds: ["inc-5"], cashCents: 5_000 }],
    ...overrides,
  });

test("4.8: a parada presa por ocorrencia se resolve no cartao — nao e bloqueio mudo", () => {
  assert.deepEqual(collectCta(presa()), { kind: "resolve", deliveryIds: ["d5"] });
  // Sem "Mercadoria voltou" nada fecha; com ela, sim — e nenhuma forma de
  // pagamento e pedida para a comida que voltou.
  assert.equal(resolutionsReady(presa(), {}), false);
  assert.equal(resolutionsReady(presa(), { d5: { outcome: "GOODS_RETURNED" } }), true);
});

test("4.8: com \"Mercadoria voltou\" o esperado PROJETADO tira o dinheiro da parada que voltou, e o corpo leva o desfecho", () => {
  const voltou = { d5: { outcome: "GOODS_RETURNED" } };
  assert.equal(projectedExpectedCashCents(presa(), {}), null);
  assert.equal(projectedExpectedCashCents(presa(), voltou), 7_000 + 3_000);
  assert.deepEqual(buildCollectBody({ summary: presa(), resolutions: voltou, difference: null }), {
    summaryVersion: "v1",
    expectedCashCents: 10_000,
    resolutions: [{ deliveryId: "d5", outcome: "GOODS_RETURNED" }],
  });
});

test("4.8: a custodia entra na projecao (vendas + fundo + custodia), e a parada que voltou sai de `unknown` sem pedir forma", () => {
  const mista = presa({
    blockers: [
      { code: "INCIDENT_OPEN", deliveryId: "d5", message: "ocorrencia aberta" },
      { code: "INCIDENT_OPEN", deliveryId: "d6", message: "ocorrencia aberta" },
      { code: "PAYMENT_UNKNOWN", deliveryId: "d6", message: "sem forma" },
      { code: "PAYMENT_UNKNOWN", deliveryId: "d7", message: "sem forma" },
    ],
    expectedCashCents: null,
    custodyCents: 2_000,
    unknown: [
      { deliveryId: "d6", remainingCents: 4_000 },
      { deliveryId: "d7", remainingCents: 1_500 },
    ],
    incidentOpen: [
      { deliveryId: "d5", incidentIds: ["inc-5"], cashCents: 5_000 },
      { deliveryId: "d6", incidentIds: ["inc-6"], cashCents: 0 },
    ],
  });
  assert.deepEqual(collectCta(mista), {
    kind: "resolve",
    deliveryIds: ["d6", "d7", "d5"],
  });
  const escolhas = {
    d5: { outcome: "GOODS_RETURNED" },
    d6: { outcome: "GOODS_RETURNED" },
    d7: { paymentMethod: "CASH", tenderedCents: 2_000 },
  };
  assert.equal(resolutionsReady(mista, escolhas), true);
  // vendas 12.000 + fundo 3.000 + custodia 2.000 - d5 5.000 + d7 1.500.
  assert.equal(projectedExpectedCashCents(mista, escolhas), 13_500);
  assert.deepEqual(
    buildCollectBody({ summary: mista, resolutions: escolhas, difference: null }).resolutions,
    [
      { deliveryId: "d7", paymentMethod: "CASH", tenderedCents: 2_000 },
      { deliveryId: "d5", outcome: "GOODS_RETURNED" },
      { deliveryId: "d6", outcome: "GOODS_RETURNED" },
    ],
  );
  // Sem a volta de d6, ela continua pedindo forma de pagamento E a volta.
  assert.equal(
    resolutionsReady(mista, { d5: { outcome: "GOODS_RETURNED" }, d7: escolhas.d7 }),
    false,
  );
});

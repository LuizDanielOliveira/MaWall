import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import { custody, staffReceipt } from "./testing/run-receipt-fixtures.mjs";

/*
 * "CORRIGIR CONTAGEM" (Entregas V3 6.5, FIN03) — o que nao precisa de DOM:
 * quem ve o formulario (as MESMAS duas permissoes do servidor, e so com uma
 * contagem gravada), a chave de idempotencia de cada GESTO e o que cada
 * resposta do servidor quer dizer para o formulario. O comportamento montado
 * (um POST, duplo toque, incerteza e "Conferir envio") esta em
 * `delivery-run-dock.behavior.test.mjs`.
 */

registerTsxHooks();
const {
  COUNT_CORRECTION_PERMISSIONS,
  canCorrectCount,
  correctionFailure,
  createCorrectionAttempts,
} = await import(
  "../components/delivery/run-receipt/run-receipt-correction.ts"
);
const { ApiError } = await import("./api-error.ts");
const { default: ptBR } = await import(
  "../i18n/locales/parts/pt-BR.runReceipt.ts"
);
const { default: enUS } = await import(
  "../i18n/locales/parts/en-US.runReceipt.ts"
);

const BOTH = ["delivery.view", "delivery.deliver", "cash_register.adjust"];
const receipt = (over = {}) =>
  staffReceipt({ runId: "run_01HCORRECAO01", receiptId: "rcpt_00000000R001", ...over });

test("a permissao da tela e a do servidor: delivery.deliver E cash_register.adjust", () => {
  assert.deepEqual([...COUNT_CORRECTION_PERMISSIONS].sort(), [
    "cash_register.adjust",
    "delivery.deliver",
  ]);
  const projection = receipt();
  assert.equal(canCorrectCount(BOTH, projection), true);
  assert.equal(canCorrectCount(["delivery.view", "delivery.deliver"], projection), false);
  assert.equal(canCorrectCount(["cash_register.adjust", "cash_register.view"], projection), false);
  assert.equal(canCorrectCount(null, projection), false);
  assert.equal(canCorrectCount(undefined, projection), false);
});

test("sem contagem gravada nao ha formulario: nada em especie, fechada pelas baixas, resumo ao vivo", () => {
  const semEspecie = receipt();
  semEspecie.current = {
    ...semEspecie.current,
    custody: custody({
      count: {
        kind: "NOT_APPLICABLE",
        countedCashCents: null,
        differenceCents: null,
        reason: null,
        hasReason: false,
        fromSeq: null,
        fromReceiptId: null,
      },
    }),
  };
  assert.equal(canCorrectCount(BOTH, semEspecie), false);
  const fechada = receipt();
  fechada.current = {
    ...fechada.current,
    custody: custody({
      count: { ...custody().count, kind: "NONE", countedCashCents: null, differenceCents: null },
    }),
  };
  assert.equal(canCorrectCount(BOTH, fechada), false);
  const aoVivo = receipt();
  aoVivo.current = { ...aoVivo.current, source: "LIVE", receiptId: null, custody: custody({ count: null }) };
  assert.equal(canCorrectCount(BOTH, aoVivo), false);
});

test("a chave e do GESTO: a mesma enquanto ele esta aberto, outra depois que ele fecha", () => {
  let n = 0;
  const attempts = createCorrectionAttempts(() => `n${(n += 1)}`);
  const first = attempts.key("run_01HCORRECAO01");
  assert.equal(first, "delivery.run.receipt.correct.run_01HCORRECAO01.n1");
  assert.match(first, /^[A-Za-z0-9._:-]{8,200}$/, "alfabeto do kernel");
  // Resposta incerta: o "Conferir envio" repete a MESMA chave.
  assert.equal(attempts.key("run_01HCORRECAO01"), first);
  // Outra corrida, outro gesto.
  assert.equal(attempts.key("run_01HOUTRA0002"), "delivery.run.receipt.correct.run_01HOUTRA0002.n2");
  attempts.settle("run_01HCORRECAO01");
  assert.equal(attempts.key("run_01HCORRECAO01"), "delivery.run.receipt.correct.run_01HCORRECAO01.n3");
  assert.throws(() => attempts.key(""), /run_correction_attempt_without_run/);
});

test("o que cada resposta quer dizer para o formulario", () => {
  const http = (status, payload) => new ApiError("x", status, payload);
  const cases = [
    [new ApiError("rede", 0, null), "uncertain"],
    [new ApiError("tempo", 0, null, "timeout"), "uncertain"],
    [http(504, null), "uncertain"],
    [http(409, { code: "IDEMPOTENCY_COMMAND_PENDING" }), "uncertain"],
    [http(409, { code: "IDEMPOTENCY_OUTCOME_UNKNOWN" }), "uncertain"],
    [http(409, { code: "DELIVERY_RUN_VERSION_CONFLICT", current: {} }), "stale"],
    [http(409, { code: "DELIVERY_RUN_RECEIPT_REVISION_CONFLICT" }), "stale"],
    [http(409, { code: "IDEMPOTENCY_FINGERPRINT_MISMATCH" }), "stale"],
    [http(409, { code: "DELIVERY_RUN_COUNT_NO_CHANGE" }), "noChange"],
    [http(409, { code: "DELIVERY_RUN_NOT_COLLECTED", current: null }), "notCollected"],
    [http(400, { code: "DELIVERY_RUN_CORRECTION_REASON_REQUIRED" }), "invalid"],
    [http(400, { message: ["reason must be longer"] }), "invalid"],
    [http(403, { message: "Forbidden" }), "forbidden"],
  ];
  for (const [error, kind] of cases) {
    assert.equal(correctionFailure(error).kind, kind, JSON.stringify(error.payload));
  }
  assert.deepEqual(correctionFailure(http(409, { code: "OUTRA", message: "Frase do servidor" })), {
    kind: "refused",
    message: "Frase do servidor",
  });
  assert.deepEqual(correctionFailure(new Error("x")), { kind: "refused", message: null });
});

test("o texto da correcao existe nos dois idiomas, para cada recusa, e nao promete dinheiro movido", () => {
  const kinds = ["stale", "noChange", "notCollected", "forbidden", "invalid", "refused"];
  for (const [name, part] of [
    ["pt-BR", ptBR.runReceipt.correction],
    ["en-US", enUS.runReceipt.correction],
  ]) {
    for (const key of [
      "title",
      "open",
      "intro",
      "current",
      "counted",
      "reason",
      "reasonHint",
      "serverDifference",
      "submit",
      "sending",
      "cancel",
      "check",
      "done",
      "uncertain",
    ]) {
      assert.equal(typeof part[key], "string", `${name}: correction.${key}`);
    }
    for (const kind of kinds) {
      assert.equal(typeof part.failure[kind], "string", `${name}: failure.${kind}`);
    }
    assert.match(part.done, /\{\{seq\}\}/, `${name}: a revisao nova e nomeada`);
  }
  // Honestidade: a correcao nao move dinheiro e nao "acerta" nada.
  const pt = ptBR.runReceipt.correction;
  assert.match(pt.intro, /Nenhum dinheiro é movido/);
  assert.match(pt.intro, /como foi gravada/);
  assert.doesNotMatch(JSON.stringify(pt), /acertad|\bpag[ao]\b|estorn/i);
});

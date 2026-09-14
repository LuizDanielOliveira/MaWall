import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  REQUIRED_CASES,
  looksLikeCardNumber,
  looksLikeCpf,
  paymentLiveEvidenceProblems as validateEvidence,
  paymentEvidenceProfileFromManifest,
  sensitiveContentProblem,
} from "../lib/payment-live-evidence.mjs";

const execFile = promisify(execFileCallback);
const paymentLiveEvidenceProblems = (pack, options = {}) =>
  validateEvidence(pack, { expectedProfile: "online-with-point", ...options });
const CLI = fileURLToPath(
  new URL("../check-payment-live-evidence.mjs", import.meta.url),
);

const SHA = "3add8851c0ffee0000000000000000000000beef";
const BRANCH = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const uuid = (seed) =>
  `${seed.toString(16).padStart(8, "0")}-0000-4000-8000-${seed
    .toString(16)
    .padStart(12, "0")}`;
const digest = (seed) => seed.toString(16).padStart(64, "0");

/**
 * Um pack COMPLETO e aceito: a cadeia do Pix numa cobranca so, duas cobrancas
 * de cartao pagas e uma recusada, a Point paga e cancelada em intencoes
 * distintas, o caso preso e a DLQ controlada — cada um com comprovante.
 */
function validPack() {
  const at = (minute, second = 0) =>
    `2026-09-05T18:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.000Z`;
  const pixCharge = uuid(0x101);
  const cardPaid = uuid(0x201);
  const cardChallenge = uuid(0x202);
  const receipt = (seed, kind = "panel-screenshot") => ({
    kind,
    sha256: digest(seed),
    label: `captura ${seed}`,
  });
  const pack = {
    schemaVersion: 2,
    releaseProfile: "online-with-point",
    candidateSha: SHA,
    branchId: BRANCH,
    environment: "production",
    executedAt: at(59),
    cases: [
      {
        id: "pix-minimo",
        rail: "pix",
        outcome: "settled",
        amountCents: 100,
        internalChargeId: pixCharge,
        providerPaymentId: "123456789012",
        webhookRequestId: uuid(0x901),
        startedAt: at(1),
        finishedAt: at(3),
        receipts: [
          receipt(1, "webhook-delivery"),
          receipt(2, "storefront-screenshot"),
        ],
      },
      {
        id: "pix-replay",
        rail: "pix",
        outcome: "replayed-idempotent",
        amountCents: 100,
        internalChargeId: pixCharge,
        providerPaymentId: "123456789012",
        startedAt: at(4),
        finishedAt: at(5),
        receipts: [receipt(3, "api-response")],
      },
      {
        id: "pix-reconcile",
        rail: "pix",
        outcome: "reconciled",
        amountCents: 100,
        internalChargeId: pixCharge,
        providerPaymentId: "123456789012",
        startedAt: at(6),
        finishedAt: at(7),
        receipts: [receipt(4, "api-response")],
      },
      {
        id: "pix-refund",
        rail: "pix",
        outcome: "refunded",
        amountCents: 100,
        internalChargeId: pixCharge,
        providerPaymentId: "123456789012",
        refundIntentId: uuid(0x301),
        providerRefundId: "987654321",
        refundedCents: 100,
        startedAt: at(8),
        finishedAt: at(12),
        receipts: [receipt(5, "provider-screenshot")],
      },
      {
        id: "card-frictionless",
        rail: "card",
        outcome: "paid",
        amountCents: 500,
        internalChargeId: cardPaid,
        providerPaymentId: "223456789012",
        threeDSStatus: "not_required",
        startedAt: at(13),
        finishedAt: at(14),
        receipts: [receipt(6)],
      },
      {
        id: "card-challenge-3ds",
        rail: "card",
        outcome: "paid-after-challenge",
        amountCents: 700,
        internalChargeId: cardChallenge,
        providerPaymentId: "323456789012",
        threeDSStatus: "authenticated",
        startedAt: at(15),
        finishedAt: at(17),
        receipts: [receipt(7, "storefront-screenshot")],
      },
      {
        id: "card-recusa",
        rail: "card",
        outcome: "declined",
        amountCents: 900,
        internalChargeId: uuid(0x203),
        providerPaymentId: "423456789012",
        declineCategory: "INSUFFICIENT_FUNDS",
        startedAt: at(18),
        finishedAt: at(19),
        receipts: [receipt(8, "storefront-screenshot")],
      },
      {
        id: "card-refund",
        rail: "card",
        outcome: "refunded",
        amountCents: 500,
        internalChargeId: cardPaid,
        providerPaymentId: "223456789012",
        refundIntentId: uuid(0x302),
        providerRefundId: "887654321",
        refundedCents: 500,
        startedAt: at(20),
        finishedAt: at(24),
        receipts: [receipt(9, "provider-screenshot")],
      },
      {
        id: "point-pagamento",
        rail: "point",
        outcome: "paid",
        amountCents: 300,
        internalChargeId: uuid(0x401),
        providerPaymentId: "523456789012",
        providerIntentId: uuid(0x501),
        terminalPublicId: uuid(0x601),
        startedAt: at(25),
        finishedAt: at(27),
        receipts: [receipt(10, "terminal-photo")],
      },
      {
        id: "point-cancelamento",
        rail: "point",
        outcome: "cancelled",
        amountCents: 300,
        internalChargeId: uuid(0x402),
        providerIntentId: uuid(0x502),
        terminalPublicId: uuid(0x601),
        startedAt: at(28),
        finishedAt: at(29),
        receipts: [receipt(11, "terminal-photo")],
      },
      {
        id: "reconcile-preso",
        rail: "pix",
        outcome: "stuck-resolved",
        amountCents: 100,
        internalChargeId: uuid(0x102),
        providerPaymentId: "623456789012",
        attentionKind: "SETTLE_BLOCKED",
        alertType: "PAYMENT_CHARGE_STUCK",
        startedAt: at(30),
        finishedAt: at(40),
        receipts: [receipt(12), receipt(13, "log-excerpt")],
      },
      {
        id: "dlq-controlada",
        rail: "pix",
        outcome: "dead-letter-redriven",
        amountCents: 100,
        internalChargeId: uuid(0x103),
        providerPaymentId: "723456789012",
        refundIntentId: uuid(0x303),
        alertType: "PAYMENT_REFUND_DEAD_LETTER",
        notes:
          "Vinculo revogado antes do estorno; refeito o vinculo e reprocessado.",
        startedAt: at(41),
        finishedAt: at(58),
        receipts: [receipt(14)],
      },
      {
        id: "disputa-controlada",
        rail: "card",
        outcome: "dispute-won",
        amountCents: 700,
        internalChargeId: cardChallenge,
        providerPaymentId: "323456789012",
        attentionKind: "DISPUTE",
        alertType: "PAYMENT_CHARGE_DISPUTED",
        notes:
          "Mediacao aberta pelo portador; respondida no provedor; approved de novo.",
        startedAt: at(57),
        finishedAt: at(58),
        receipts: [receipt(15), receipt(16, "log-excerpt")],
      },
    ],
  };
  const controlled = new Set([
    "card-challenge-3ds",
    "card-recusa",
    "reconcile-preso",
    "dlq-controlada",
    "disputa-controlada",
  ]);
  for (const entry of pack.cases) {
    entry.environment = controlled.has(entry.id) ? "sandbox" : "production";
    entry.branchId = controlled.has(entry.id) ? uuid(0xbeef) : BRANCH;
    if (
      entry.id === "card-challenge-3ds" ||
      entry.id === "disputa-controlada"
    ) {
      const proofDigest = digest(entry.id === "card-challenge-3ds" ? 100 : 101);
      entry.providerProof = {
        source: "AUTHORITATIVE_REQUERY",
        sha256: proofDigest,
        observedStatus:
          entry.id === "card-challenge-3ds"
            ? "THREE_DS_AUTHENTICATED"
            : "DISPUTE_WON",
      };
      entry.receipts.push({ kind: "api-response", sha256: proofDigest });
    }
  }
  return pack;
}

function caseOf(pack, id) {
  return pack.cases.find((entry) => entry.id === id);
}

function expectProblem(pack, needle, options) {
  const problems = paymentLiveEvidenceProblems(pack, options);
  assert.ok(
    problems.some((problem) => problem.includes(needle)),
    `esperava problema contendo "${needle}", recebi:\n${problems.join("\n")}`,
  );
  return problems;
}

test("um pack completo e sanitizado e aceito, com e sem amarra ao SHA e a filial", () => {
  assert.deepEqual(paymentLiveEvidenceProblems(validPack()), []);
  assert.deepEqual(
    paymentLiveEvidenceProblems(validPack(), {
      expectedSha: SHA.toUpperCase(),
      expectedBranchId: BRANCH,
    }),
    [],
  );
  assert.equal(REQUIRED_CASES.length, 13);
});

test("o pack e preso ao SHA e a filial esperados", () => {
  expectProblem(validPack(), "nao e o SHA esperado", {
    expectedSha: "f".repeat(40),
  });
  expectProblem(validPack(), "nao e a filial esperada", {
    expectedBranchId: uuid(0xdead),
  });
  const shortSha = validPack();
  shortSha.candidateSha = SHA.slice(0, 7);
  expectProblem(shortSha, "candidateSha");
});

test("cada caso obrigatorio precisa existir exatamente uma vez, e id fora da matriz reprova", () => {
  const missing = validPack();
  missing.cases = missing.cases.filter(
    (entry) => entry.id !== "card-challenge-3ds",
  );
  expectProblem(missing, 'falta o caso obrigatorio "card-challenge-3ds"');

  const duplicated = validPack();
  duplicated.cases.push({ ...caseOf(duplicated, "pix-replay") });
  expectProblem(duplicated, "cases[pix-replay]: caso repetido");

  const unknown = validPack();
  unknown.cases.push({ ...caseOf(unknown, "pix-replay"), id: "pix-bonus" });
  expectProblem(unknown, '"pix-bonus" nao esta na matriz obrigatoria');
});

test("trilho e desfecho sao os do caso, nao os que o operador preferir", () => {
  const wrongRail = validPack();
  caseOf(wrongRail, "pix-minimo").rail = "card";
  expectProblem(wrongRail, "cases[pix-minimo].rail");

  const wrongOutcome = validPack();
  caseOf(wrongOutcome, "card-recusa").outcome = "paid";
  expectProblem(wrongOutcome, "cases[card-recusa].outcome");

  const wrongAlert = validPack();
  caseOf(wrongAlert, "dlq-controlada").alertType = "PAYMENT_CHARGE_STUCK";
  expectProblem(wrongAlert, "prova o alerta PAYMENT_REFUND_DEAD_LETTER");
});

test("ids seguem o formato do sistema real e do provedor", () => {
  const badUuid = validPack();
  caseOf(badUuid, "pix-minimo").internalChargeId = "charge-1";
  expectProblem(
    badUuid,
    "cases[pix-minimo].internalChargeId: precisa ser UUID",
  );

  const badProvider = validPack();
  caseOf(badProvider, "card-frictionless").providerPaymentId = "pay_ABC123";
  expectProblem(badProvider, "cases[card-frictionless].providerPaymentId");

  // 16 digitos no lugar do id do provedor e o formato de um PAN, nao de um id.
  const panAsId = validPack();
  caseOf(panAsId, "card-frictionless").providerPaymentId = "4111111111111111";
  expectProblem(panAsId, "cases[card-frictionless].providerPaymentId");

  const badBranch = validPack();
  badBranch.branchId = "filial-centro";
  expectProblem(badBranch, "pack.branchId");
});

test("campos exigidos e proibidos por caso", () => {
  const noRefundId = validPack();
  delete caseOf(noRefundId, "pix-refund").providerRefundId;
  expectProblem(
    noRefundId,
    'o caso "pix-refund" exige o campo "providerRefundId"',
  );

  const paidCancel = validPack();
  caseOf(paidCancel, "point-cancelamento").providerPaymentId = "823456789012";
  expectProblem(
    paidCancel,
    'o caso "point-cancelamento" nao pode ter "providerPaymentId"',
  );

  const overRefund = validPack();
  caseOf(overRefund, "card-refund").refundedCents = 501;
  expectProblem(
    overRefund,
    "cases[card-refund].refundedCents: maior que amountCents",
  );

  const noWebhookReceipt = validPack();
  caseOf(noWebhookReceipt, "pix-minimo").receipts = [
    { kind: "storefront-screenshot", sha256: digest(77) },
  ];
  expectProblem(
    noWebhookReceipt,
    'exige um comprovante do tipo "webhook-delivery"',
  );
});

test("a cadeia do Pix e uma cobranca so, em ordem; desfechos distintos exigem cobrancas distintas", () => {
  const otherCharge = validPack();
  caseOf(otherCharge, "pix-refund").internalChargeId = uuid(0x999);
  expectProblem(
    otherCharge,
    "cases[pix-refund]: precisa apontar para a MESMA cobranca",
  );

  const outOfOrder = validPack();
  caseOf(outOfOrder, "pix-reconcile").startedAt = "2026-09-05T18:00:30.000Z";
  expectProblem(
    outOfOrder,
    "cases[pix-reconcile]: comecou antes de pix-replay terminar",
  );

  const reused = validPack();
  caseOf(reused, "card-recusa").internalChargeId = caseOf(
    reused,
    "card-frictionless",
  ).internalChargeId;
  expectProblem(
    reused,
    "cases[card-recusa]: reaproveita a cobranca de card-frictionless",
  );

  const sameIntent = validPack();
  caseOf(sameIntent, "point-cancelamento").providerIntentId = caseOf(
    sameIntent,
    "point-pagamento",
  ).providerIntentId;
  expectProblem(sameIntent, "a intencao cancelada e a mesma da paga");

  const afterPack = validPack();
  caseOf(afterPack, "dlq-controlada").finishedAt = "2026-09-05T19:30:00.000Z";
  expectProblem(afterPack, "finishedAt posterior ao executedAt do pack");
});

test("schema fechado: chave desconhecida, sandbox e comprovante sem digest reprovam", () => {
  const extraKey = validPack();
  extraKey.operator = "fulano";
  expectProblem(extraKey, 'pack: campo desconhecido "operator"');

  const sandbox = validPack();
  sandbox.environment = "sandbox";
  expectProblem(sandbox, "pack.environment");

  const badReceipt = validPack();
  caseOf(badReceipt, "point-pagamento").receipts = [
    { kind: "terminal-photo", sha256: "abc" },
  ];
  expectProblem(badReceipt, "receipts[0].sha256: precisa ser SHA-256");

  const noReceipts = validPack();
  caseOf(noReceipts, "card-recusa").receipts = [];
  expectProblem(noReceipts, "precisa de ao menos um comprovante");
});

test("nenhum segredo, PAN ou CPF passa, em chave ou em valor", () => {
  const tokenInNotes = validPack();
  tokenInNotes.notes =
    "token usado: APP_USR-1234567890123456-090512-abcdef-123456";
  expectProblem(tokenInNotes, "credencial de producao do Mercado Pago");

  const secretKey = validPack();
  caseOf(secretKey, "pix-minimo").accessToken = "x";
  expectProblem(secretKey, "chave proibida");

  const pan = validPack();
  caseOf(pan, "card-frictionless").notes =
    "cartao 4111 1111 1111 1111 final 1111";
  expectProblem(pan, "numero de cartao (Luhn valido)");

  const cpf = validPack();
  caseOf(cpf, "card-recusa").notes = "portador CPF 529.982.247-25";
  expectProblem(cpf, "CPF");

  const bareCpf = validPack();
  caseOf(bareCpf, "card-recusa").notes = "portador 52998224725";
  expectProblem(bareCpf, "CPF (digitos verificadores validos)");

  const email = validPack();
  caseOf(email, "pix-minimo").receipts[0].label =
    "enviado por dono@restaurante.com";
  expectProblem(email, "endereco de e-mail");

  const signature = validPack();
  caseOf(signature, "pix-minimo").notes =
    "x-signature: ts=1725555555,v1=" + "a".repeat(64);
  expectProblem(signature, "assinatura de webhook");

  const hexSecret = validPack();
  caseOf(hexSecret, "pix-replay").notes =
    `segredo ${"0123456789abcdef".repeat(3)}`;
  expectProblem(hexSecret, "sequencia hexadecimal longa");
});

test("um digest sha256 com digitos seguidos nao e confundido com cartao", () => {
  const pack = validPack();
  caseOf(pack, "pix-replay").receipts[0].sha256 =
    "0000000000000000" + "abcdef0123456789abcdef0123456789abcdef0123456789";
  assert.deepEqual(paymentLiveEvidenceProblems(pack), []);
});

test("heuristicas de CPF e cartao", () => {
  assert.equal(looksLikeCpf("52998224725"), true);
  assert.equal(looksLikeCpf("11111111111"), false);
  assert.equal(looksLikeCpf("12345678901"), false);
  assert.equal(looksLikeCardNumber("4111111111111111"), true);
  assert.equal(looksLikeCardNumber("4111111111111112"), false);
  assert.equal(looksLikeCardNumber("123456789012"), false);
  // Fora de texto livre (id, digest, timestamp) a heuristica de digitos e
  // desligada: o formato fechado do campo ja o prendeu.
  assert.equal(
    sensitiveContentProblem("52998224725"),
    "CPF (digitos verificadores validos)",
  );
  assert.equal(
    sensitiveContentProblem("52998224725", { digitHeuristics: false }),
    null,
  );
  assert.equal(
    sensitiveContentProblem("0".repeat(63) + "a", { digitHeuristics: false }),
    null,
  );
  assert.equal(
    sensitiveContentProblem("Pix pago as 18:03, estorno as 18:13"),
    null,
  );
});

test("a CLI falha fechada: arquivo ausente, JSON duplicado, pack invalido; e aceita o pack valido", async () => {
  const directory = await mkdtemp(join(tmpdir(), "payment-live-evidence-"));
  const manifestPath = join(directory, "manifest.json");
  const manifestBytes = JSON.stringify({
    betaProfile: {
      PUBLIC_PIX_ONLINE: "true",
      PUBLIC_CARD_ONLINE: "true",
      TERMINAL_PAYMENTS: "true",
    },
  });
  await writeFile(manifestPath, manifestBytes);
  const bindingArgs = [
    `--release-manifest=${manifestPath}`,
    `--expect-manifest-sha256=${createHash("sha256").update(manifestBytes).digest("hex")}`,
    "--expect-profile=online-with-point",
    `--expect-sha=${SHA}`,
    `--expect-branch=${BRANCH}`,
  ];
  const run = async (...args) => {
    try {
      const { stdout, stderr } = await execFile(process.execPath, [
        CLI,
        ...bindingArgs.filter(
          (binding) =>
            !args.some((arg) => arg.split("=")[0] === binding.split("=")[0]),
        ),
        ...args,
      ]);
      return { code: 0, stdout, stderr };
    } catch (error) {
      return { code: error.code, stdout: error.stdout, stderr: error.stderr };
    }
  };

  const missing = await run(`--file=${join(directory, "nao-existe.json")}`);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /PAYMENT_LIVE_EVIDENCE_REJECTED/u);
  assert.match(missing.stderr, /arquivo ausente/u);

  const duplicated = join(directory, "duplicado.json");
  await writeFile(
    duplicated,
    `{"schemaVersion":1,"schemaVersion":1,"candidateSha":"${SHA}"}`,
  );
  const duplicate = await run(`--file=${duplicated}`);
  assert.equal(duplicate.code, 1);
  assert.match(duplicate.stderr, /STRICT_JSON_DUPLICATE_KEY/u);

  const invalidPath = join(directory, "invalido.json");
  const invalidPack = validPack();
  invalidPack.cases.pop();
  await writeFile(invalidPath, JSON.stringify(invalidPack));
  const invalid = await run(`--file=${invalidPath}`);
  assert.equal(invalid.code, 1);
  // `pop()` tira o ULTIMO caso da matriz; desde 03/09/2026 ele e `disputa-real`.
  assert.match(
    invalid.stderr,
    /falta o caso obrigatorio "disputa-controlada"/u,
  );

  const validPath = join(directory, "valido.json");
  await writeFile(validPath, JSON.stringify(validPack()));
  const wrongSha = await run(
    `--file=${validPath}`,
    `--expect-sha=${"e".repeat(40)}`,
  );
  assert.equal(wrongSha.code, 1);
  assert.match(wrongSha.stderr, /nao e o SHA esperado/u);

  const accepted = await run(
    `--file=${validPath}`,
    `--expect-sha=${SHA}`,
    `--expect-branch=${BRANCH}`,
  );
  assert.equal(accepted.code, 0, accepted.stderr);
  const summary = JSON.parse(accepted.stdout);
  assert.equal(summary.status, "accepted");
  assert.equal(summary.candidateSha, SHA);
  assert.equal(summary.cases.length, 13);
  assert.equal(summary.promotionEligible, false);
  assert.equal(summary.controlledCases.length, 5);
  assert.equal(summary.validation, "structure-and-bindings-only");

  await assert.rejects(
    execFile(process.execPath, [CLI, `--file=${validPath}`]),
    (error) => {
      assert.match(error.stderr, /--expect-sha: SHA completo obrigatorio/u);
      assert.match(
        error.stderr,
        /--expect-profile: perfil aprovado obrigatorio/u,
      );
      assert.match(
        error.stderr,
        /--release-manifest: manifesto do candidato obrigatorio/u,
      );
      return true;
    },
  );

  const wrongManifest = await run(
    `--file=${validPath}`,
    `--expect-manifest-sha256=${"f".repeat(64)}`,
  );
  assert.equal(wrongManifest.code, 1);
  assert.match(wrongManifest.stderr, /MANIFEST_DIGEST_MISMATCH/u);
  const forgedScope = await run(
    `--file=${validPath}`,
    "--expect-profile=beta-online",
  );
  assert.equal(forgedScope.code, 1);
  assert.match(forgedScope.stderr, /MANIFEST_PROFILE_MISMATCH/u);
  const duplicateScope = await run(
    `--file=${validPath}`,
    "--expect-profile=online-with-point",
    "--expect-profile=beta-online",
  );
  assert.equal(duplicateScope.code, 1);
  assert.match(duplicateScope.stderr, /duplicado/u);
});

test("v1 nao pode ser reetiquetado como evidencia v2", () => {
  const pack = validPack();
  pack.schemaVersion = 1;
  expectProblem(pack, "pack.schemaVersion: esperado 2");
});

test("o perfil e externo: o proprio pack nao pode dispensar Point", () => {
  assert.ok(
    validateEvidence(validPack()).some((p) =>
      p.includes("options.expectedProfile"),
    ),
  );
  const pack = validPack();
  pack.releaseProfile = "beta-online";
  pack.cases = pack.cases.filter((entry) => !entry.id.startsWith("point-"));
  expectProblem(pack, "pack.releaseProfile");
  expectProblem(pack, 'falta o caso obrigatorio "point-pagamento"');
  assert.deepEqual(
    validateEvidence(pack, { expectedProfile: "beta-online" }),
    [],
  );
  caseOf(pack, "reconcile-preso").rail = "point";
  expectProblem(pack, "Point nao pertence", { expectedProfile: "beta-online" });
  caseOf(pack, "reconcile-preso").rail = "pix";
  pack.cases = validPack().cases;
  expectProblem(pack, "Point nao pertence", { expectedProfile: "beta-online" });
});

test("cada caso continua obrigatorio no perfil aprovado, inclusive Pix, cartao e negativos", () => {
  for (const expectedProfile of ["beta-online", "online-with-point"]) {
    const baseline = validPack();
    baseline.releaseProfile = expectedProfile;
    if (expectedProfile === "beta-online")
      baseline.cases = baseline.cases.filter(
        (entry) => !entry.id.startsWith("point-"),
      );
    for (const entry of baseline.cases) {
      const pack = {
        ...baseline,
        cases: baseline.cases.filter((candidate) => candidate.id !== entry.id),
      };
      expectProblem(pack, `falta o caso obrigatorio "${entry.id}"`, {
        expectedProfile,
      });
    }
  }
});

test("manifesto nunca pode dispensar Pix ou cartao reais", () => {
  for (const flag of ["PUBLIC_PIX_ONLINE", "PUBLIC_CARD_ONLINE"]) {
    const betaProfile = {
      PUBLIC_PIX_ONLINE: "true",
      PUBLIC_CARD_ONLINE: "true",
      TERMINAL_PAYMENTS: "false",
      [flag]: "false",
    };
    assert.throws(
      () => paymentEvidenceProfileFromManifest({ betaProfile }),
      /RELEASE_PROFILE_INVALID/u,
    );
  }
  assert.equal(
    paymentEvidenceProfileFromManifest({
      betaProfile: {
        PUBLIC_PIX_ONLINE: "true",
        PUBLIC_CARD_ONLINE: "true",
        TERMINAL_PAYMENTS: "false",
      },
    }),
    "beta-online",
  );
  assert.throws(
    () =>
      paymentEvidenceProfileFromManifest({
        betaProfile: {
          PUBLIC_PIX_ONLINE: "true",
          PUBLIC_CARD_ONLINE: "true",
          TERMINAL_PAYMENTS: "auto",
        },
      }),
    /RELEASE_PROFILE_INVALID/u,
  );
});

test("nenhuma captura ou devolucao financeira pode ser substituida por sandbox", () => {
  for (const id of [
    "pix-minimo",
    "pix-refund",
    "card-frictionless",
    "card-refund",
    "point-pagamento",
  ]) {
    const pack = validPack();
    caseOf(pack, id).environment = "sandbox";
    expectProblem(pack, "dinheiro real exige production");
  }
});

test("cenarios controlados ficam na filial isolada e conservam o ambiente honesto", () => {
  const pack = validPack();
  caseOf(pack, "dlq-controlada").branchId = BRANCH;
  expectProblem(pack, "nao pode interromper a filial comercial");
  caseOf(pack, "dlq-controlada").branchId = uuid(123);
  caseOf(pack, "dlq-controlada").environment = "production";
  expectProblem(pack, "cenario controlado exige");
  caseOf(pack, "dlq-controlada").environment = "isolated-production";
  assert.deepEqual(paymentLiveEvidenceProblems(pack), []);
});

test("desafio exige autenticacao confirmada e comprovante vinculavel ao provedor", () => {
  for (const field of ["threeDSStatus", "providerProof"]) {
    const pack = validPack();
    delete caseOf(pack, "card-challenge-3ds")[field];
    expectProblem(pack, `exige o campo "${field}"`);
  }
  const pack = validPack();
  const challenge = caseOf(pack, "card-challenge-3ds");
  challenge.threeDSStatus = "CHALLENGE_REQUIRED";
  expectProblem(pack, "exige authenticated");
  challenge.threeDSStatus = "authenticated";
  challenge.providerProof.source = "SCREENSHOT";
  expectProblem(pack, "SIGNED_WEBHOOK ou AUTHORITATIVE_REQUERY");
  challenge.providerProof.source = "AUTHORITATIVE_REQUERY";
  challenge.providerProof.observedStatus = "CHALLENGE_REQUIRED";
  expectProblem(pack, "estado do provedor incompativel");
  challenge.providerProof.observedStatus = "THREE_DS_AUTHENTICATED";
  challenge.providerProof.sha256 = digest(999);
  expectProblem(pack, "falta comprovante API/webhook");
});

test("refund e disputa da mesma cobranca reprovam mesmo usando so um identificador coincidente", () => {
  for (const key of ["internalChargeId", "providerPaymentId"]) {
    const pack = validPack();
    const disputed = caseOf(pack, "disputa-controlada");
    const refunded = caseOf(pack, "card-refund");
    disputed[key] = refunded[key];
    if (key === "providerPaymentId")
      disputed.environment = refunded.environment;
    expectProblem(pack, "a cobranca disputada nao pode ser a estornada");
  }
});

test("valor, cronologia e ambiente da referencia financeira devem coincidir", () => {
  const wrongAmount = validPack();
  caseOf(wrongAmount, "disputa-controlada").amountCents = 100;
  expectProblem(wrongAmount, "valor difere da cobranca de origem");
  const wrongTime = validPack();
  caseOf(wrongTime, "card-refund").startedAt = "2026-09-05T18:13:30.000Z";
  expectProblem(wrongTime, "comecou antes da cobranca de origem terminar");
  const wrongEnvironment = validPack();
  caseOf(wrongEnvironment, "disputa-controlada").environment =
    "isolated-production";
  expectProblem(wrongEnvironment, "precisa apontar para a MESMA cobranca");
});

test("comprovantes malformados reprovam sem crash e nao aceitam segredos", () => {
  const pack = validPack();
  caseOf(pack, "card-challenge-3ds").receipts = {};
  expectProblem(pack, "falta comprovante API/webhook");
  const secret = validPack();
  caseOf(secret, "card-challenge-3ds").providerProof.accessToken =
    "APP_USR-test";
  expectProblem(secret, "chave proibida");
});

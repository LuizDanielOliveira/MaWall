import assert from "node:assert/strict";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import test from "node:test";

import {
  GO_PROMOTION_EVIDENCE_CLAIM_KEYS,
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
  GO_PROMOTION_RECEIPT_KIND,
  GO_PROMOTION_RECEIPT_SCHEMA_VERSION,
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES,
  GO_PROMOTION_ROLLBACK_SERVICES,
  GoPromotionReceiptError,
  canonicalSha256,
  goPromotionApprovalEvidenceDigest,
  signGoPromotionReceiptForTest,
  signGoPromotionReceiptWithSigner,
  verifyGoPromotionReceipt,
} from "../lib/go-promotion-receipt.mjs";

// Every value below is synthetic, stays in memory and is never operational
// evidence. The positive fixture proves only that the trust core can sign and
// immediately verify a structurally complete envelope.
const NOW = "2026-09-01T12:00:00.000Z";
const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const REPOSITORY = "LuizDanielOliveira/MaWall";
const RELEASE_ID = "rel-00-go-20260901";
const REQUEST_SHA256 = `sha256:${"c".repeat(64)}`;
const REQUEST_REF = `r2:go-promotion/${SHA}/${REQUEST_SHA256.slice("sha256:".length)}.manifest.json`;
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const { privateKey: otherPrivateKey, publicKey: otherPublicKey } =
  generateKeyPairSync("ed25519");

const TRUSTED_KEYRING = {
  schemaVersion: 1,
  keys: [
    {
      algorithm: "Ed25519",
      keyId: "mawall-go-root",
      keyVersion: 1,
      notAfter: "2026-09-02T00:00:00.000Z",
      notBefore: "2026-08-31T00:00:00.000Z",
      publicKeyPem: publicKey
        .export({ format: "pem", type: "spki" })
        .toString(),
      status: "ACTIVE",
    },
  ],
};

const SIGNER_BASE_OPTIONS = Object.freeze({
  expectedCandidateSha: SHA,
  expectedReleaseId: RELEASE_ID,
  expectedRepository: REPOSITORY,
  expectedRequestRef: REQUEST_REF,
  expectedRequestSha256: REQUEST_SHA256,
  keyId: "mawall-go-root",
  keyVersion: 1,
  now: NOW,
  trustedKeyring: TRUSTED_KEYRING,
});
const OPTIONS = Object.freeze({
  ...SIGNER_BASE_OPTIONS,
  allowTestOnlyPrivateKey: true,
  privateKey,
});

test("synthetic complete draft signs with Ed25519 and verifies offline", () => {
  const receipt = signedSyntheticReceipt();
  const result = verifyGoPromotionReceipt(receipt, OPTIONS);

  assert.equal(receipt.kind, GO_PROMOTION_RECEIPT_KIND);
  assert.equal(receipt.decision, "GO");
  assert.equal(receipt.promotionEligible, true);
  assert.equal(receipt.signature.algorithm, "Ed25519");
  assert.equal(
    receipt.evidence.length,
    GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES.length,
  );
  assert.equal(
    receipt.approvals.length,
    GO_PROMOTION_REQUIRED_APPROVAL_ROLES.length,
  );
  assert.deepEqual(
    Object.keys(GO_PROMOTION_EVIDENCE_CLAIM_KEYS),
    GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES,
  );
  assert.equal(result.valid, true);
  assert.equal(result.candidateSha, SHA);
  assert.equal(result.evidenceDigest, canonicalSha256(receipt.evidence));
  assert.equal(Object.isFrozen(receipt), true);
  assert.equal(Object.isFrozen(receipt.evidence[0]), true);
});

test("async sign-only receipt signer is bound and immediately verified", async () => {
  let signingRequest;
  const receipt = await signGoPromotionReceiptWithSigner(syntheticDraft(), {
    ...SIGNER_BASE_OPTIONS,
    receiptSigner: testReceiptSigner({
      captureRequest: (value) => {
        signingRequest = value;
      },
    }),
  });

  assert.deepEqual(Object.keys(signingRequest), [
    "algorithm",
    "keyId",
    "keyVersion",
    "payloadBase64",
    "signedDigest",
  ]);
  assert.equal(Object.isFrozen(signingRequest), true);
  assert.equal(signingRequest.algorithm, "Ed25519");
  assert.equal(signingRequest.keyId, "mawall-go-root");
  assert.equal(signingRequest.keyVersion, 1);
  assert.equal(
    signingRequest.signedDigest,
    canonicalSha256(
      JSON.parse(
        Buffer.from(signingRequest.payloadBase64, "base64").toString("utf8"),
      ),
    ),
  );
  assert.equal(receipt.signature.signedDigest, signingRequest.signedDigest);
  assert.equal(
    verifyGoPromotionReceipt(receipt, SIGNER_BASE_OPTIONS).valid,
    true,
  );
});

test("receipt signer must be async and expose only sign", async () => {
  await assertSignerRejected(
    { sign: () => ({}) },
    "GO_PROMOTION_RECEIPT_SIGNER_NOT_ASYNC",
    /PROMISE_REQUIRED/u,
  );
  await assertSignerRejected(
    {
      sign: () => ({
        then: (resolve) => resolve({}),
      }),
    },
    "GO_PROMOTION_RECEIPT_SIGNER_NOT_ASYNC",
    /PROMISE_REQUIRED/u,
  );
  await assertSignerRejected(
    {
      sign: async () => ({}),
      privateKey: "forbidden-exported-material",
    },
    "GO_PROMOTION_RECEIPT_SIGNER_INVALID",
    /NON_EXPORTABLE_SIGN_ONLY_INTERFACE_REQUIRED/u,
  );
  await assert.rejects(
    signGoPromotionReceiptWithSigner(syntheticDraft(), {
      ...SIGNER_BASE_OPTIONS,
      privateKey,
      receiptSigner: testReceiptSigner(),
    }),
    (error) =>
      signerErrorContains(
        error,
        "GO_PROMOTION_RECEIPT_SIGNER_PRIVATE_MATERIAL_FORBIDDEN",
        /NON_EXPORTABLE_SIGNER_REQUIRED/u,
      ),
  );
  assert.throws(
    () =>
      signGoPromotionReceiptForTest(syntheticDraft(), {
        ...OPTIONS,
        allowTestOnlyPrivateKey: false,
      }),
    (error) =>
      signerErrorContains(
        error,
        "GO_PROMOTION_TEST_ONLY_PRIVATE_KEY_NOT_AUTHORIZED",
        /EXPECTED_TRUE/u,
      ),
  );
});

test("malformed receipt signer responses fail closed", async () => {
  const getterResponse = {
    keyId: "mawall-go-root",
    keyVersion: 1,
    signedDigest: digest("wrong"),
    value: Buffer.alloc(64).toString("base64"),
  };
  Object.defineProperty(getterResponse, "algorithm", {
    enumerable: true,
    get: () => {
      throw new Error("signer response getter must not execute");
    },
  });
  const hiddenMaterialResponse = {
    algorithm: "Ed25519",
    keyId: "mawall-go-root",
    keyVersion: 1,
    signedDigest: digest("wrong"),
    value: Buffer.alloc(64).toString("base64"),
  };
  Object.defineProperty(hiddenMaterialResponse, "privateKey", {
    value: "hidden-material",
  });
  for (const response of [
    null,
    {},
    getterResponse,
    hiddenMaterialResponse,
    {
      algorithm: "Ed25519",
      keyId: "mawall-go-root",
      keyVersion: 1,
      signedDigest: digest("wrong"),
      value: "not-base64",
    },
    {
      algorithm: "Ed25519",
      extra: true,
      keyId: "mawall-go-root",
      keyVersion: 1,
      signedDigest: digest("wrong"),
      value: Buffer.alloc(64).toString("base64"),
    },
  ]) {
    await assertSignerRejected(
      { sign: async () => response },
      "GO_PROMOTION_RECEIPT_SIGNER_RESPONSE_INVALID",
      /OBJECT_REQUIRED|EXACT_KEYS_MISMATCH|EXACT_OWN_KEYS_MISMATCH|DATA_PROPERTY_REQUIRED|CROSS_DIGEST|INVALID_ED25519_SIGNATURE/u,
    );
  }
});

test("cross-key and cross-digest signer results fail immediate verification", async () => {
  await assertSignerRejected(
    testReceiptSigner({
      transformResponse: (response) => ({
        ...response,
        keyId: "other-go-root",
      }),
    }),
    "GO_PROMOTION_RECEIPT_SIGNER_RESPONSE_INVALID",
    /CROSS_KEY_IDENTITY_FORBIDDEN/u,
  );
  await assertSignerRejected(
    testReceiptSigner({ signingKey: otherPrivateKey }),
    "GO_PROMOTION_IMMEDIATE_VERIFY_FAILED",
    /VERIFICATION_FAILED/u,
  );
  await assertSignerRejected(
    testReceiptSigner({
      transformResponse: (response) => ({
        ...response,
        signedDigest: digest("other-payload"),
      }),
    }),
    "GO_PROMOTION_RECEIPT_SIGNER_RESPONSE_INVALID",
    /CROSS_DIGEST_FORBIDDEN/u,
  );
  await assertSignerRejected(
    testReceiptSigner({
      signingBytes: () => Buffer.from("different-canonical-payload", "utf8"),
    }),
    "GO_PROMOTION_IMMEDIATE_VERIFY_FAILED",
    /VERIFICATION_FAILED/u,
  );
});

test("legacy receipt schema v3 fails closed after request-byte binding", () => {
  assert.equal(GO_PROMOTION_RECEIPT_SCHEMA_VERSION, 4);
  const legacy = syntheticDraft();
  legacy.schemaVersion = 3;
  assertSignRejected(legacy, /schemaVersion:EXPECTED_4/u);
});

test("canonical digest is deterministic across object key order", () => {
  assert.equal(
    canonicalSha256({ z: 1, a: { d: 2, b: 3 } }),
    canonicalSha256({ a: { b: 3, d: 2 }, z: 1 }),
  );
});

test("tampering every top-level signed section fails closed", () => {
  const attacks = [
    [
      "schemaVersion",
      (value) =>
        (value.schemaVersion = GO_PROMOTION_RECEIPT_SCHEMA_VERSION + 1),
    ],
    ["kind", (value) => (value.kind = "mawall-go-promotion-receipt-tampered")],
    ["repository", (value) => (value.repository = "Other/Repository")],
    ["release", (value) => (value.releaseId = "rel-00-other")],
    ["candidate", (value) => (value.candidateSha = OTHER_SHA)],
    ["issuedAt", (value) => (value.issuedAt = "2026-09-01T11:54:00.000Z")],
    ["expiresAt", (value) => (value.expiresAt = "2026-09-01T12:29:00.000Z")],
    ["nonce", (value) => (value.nonce = "receipt-nonce-tampered")],
    ["requestRef", (value) => (value.requestRef += "-tampered")],
    [
      "requestSha256",
      (value) => (value.requestSha256 = `sha256:${"f".repeat(64)}`),
    ],
    ["testOnly", (value) => (value.testOnly = true)],
    ["blockers", (value) => value.blockers.push("P0-TAMPER")],
    ["evidence", (value) => (value.evidence[0].source.ref += "-tampered")],
    ["approvals", (value) => (value.approvals[0].approverRef += "-tampered")],
    ["decision", (value) => (value.decision = "NO_GO")],
    ["eligible", (value) => (value.promotionEligible = false)],
    ["evidenceDigest", (value) => (value.evidenceDigest = digest("tampered"))],
  ];

  for (const [name, attack] of attacks) {
    const tampered = clone(signedSyntheticReceipt());
    attack(tampered);
    assertReceiptRejected(tampered, OPTIONS, name);
  }
});

test("tampering any evidence category or approval is detected by the signature", () => {
  const original = signedSyntheticReceipt();
  original.evidence.forEach((_, index) => {
    const tampered = clone(original);
    tampered.evidence[index].source.ref += "-tampered";
    assertReceiptRejected(tampered, OPTIONS, `evidence-${index}`);
  });
  original.approvals.forEach((_, index) => {
    const tampered = clone(original);
    tampered.approvals[index].source.ref += "-tampered";
    assertReceiptRejected(tampered, OPTIONS, `approval-${index}`);
  });
});

test("stale, expired and future receipts cannot be signed", () => {
  const stale = syntheticDraft();
  retime(stale, {
    evidenceIssuedAt: "2026-09-01T09:00:00.000Z",
    evidenceExpiresAt: "2026-09-01T13:00:00.000Z",
    approvedAt: "2026-09-01T09:30:00.000Z",
    approvalExpiresAt: "2026-09-01T13:00:00.000Z",
    issuedAt: "2026-09-01T09:35:00.000Z",
    expiresAt: "2026-09-01T09:55:00.000Z",
  });
  assertSignRejected(stale, /STALE|EXPIRED/u);

  const future = syntheticDraft();
  retime(future, {
    evidenceIssuedAt: "2026-09-01T12:20:00.000Z",
    evidenceExpiresAt: "2026-09-01T13:00:00.000Z",
    approvedAt: "2026-09-01T12:21:00.000Z",
    approvalExpiresAt: "2026-09-01T13:00:00.000Z",
    issuedAt: "2026-09-01T12:22:00.000Z",
    expiresAt: "2026-09-01T12:50:00.000Z",
  });
  assertSignRejected(future, /TOO_FAR_IN_FUTURE/u);

  assertReceiptRejected(
    signedSyntheticReceipt(),
    { ...OPTIONS, now: "2026-09-01T13:30:00.000Z" },
    "stale-receipt-verification",
  );

  const invalidCalendarInstant = syntheticDraft();
  invalidCalendarInstant.issuedAt = "2026-02-31T11:55:00.000Z";
  assertSignRejected(invalidCalendarInstant, /INVALID_UTC_INSTANT/u);
});

test("expected repository, release and full same SHA are mandatory", () => {
  const receipt = signedSyntheticReceipt();
  assertReceiptRejected(
    receipt,
    { ...OPTIONS, expectedCandidateSha: OTHER_SHA },
    "cross-sha",
  );
  assertReceiptRejected(
    receipt,
    { ...OPTIONS, expectedReleaseId: "rel-00-other" },
    "cross-release",
  );
  assertReceiptRejected(
    receipt,
    { ...OPTIONS, expectedRepository: "Other/Repository" },
    "cross-repo",
  );
  assertReceiptRejected(
    receipt,
    {
      ...OPTIONS,
      expectedRequestRef: REQUEST_REF.replace(SHA, OTHER_SHA),
    },
    "cross-request-ref",
  );
  assertReceiptRejected(
    receipt,
    {
      ...OPTIONS,
      expectedRequestSha256: `sha256:${"f".repeat(64)}`,
    },
    "cross-request-digest",
  );
});

test("request ref must content-address the exact candidate and raw digest", () => {
  const wrongCandidate = syntheticDraft();
  wrongCandidate.requestRef = wrongCandidate.requestRef.replace(SHA, OTHER_SHA);
  assertSignRejected(wrongCandidate, /requestRef:CONTENT_ADDRESS_MISMATCH/u);

  const wrongDigest = syntheticDraft();
  wrongDigest.requestSha256 = `sha256:${"f".repeat(64)}`;
  assertSignRejected(wrongDigest, /requestRef:CONTENT_ADDRESS_MISMATCH/u);
});

test("duplicate artifact refs, digests and nonces fail before signing", () => {
  for (const field of ["ref", "sha256"]) {
    const draft = syntheticDraft();
    draft.evidence[1].source[field] = draft.evidence[0].source[field];
    assertSignRejected(
      draft,
      new RegExp(`DUPLICATE_${field === "ref" ? "REF" : "DIGEST"}`, "u"),
    );
  }
  const duplicateNonce = syntheticDraft();
  duplicateNonce.approvals[0].nonce = duplicateNonce.evidence[0].nonce;
  assertSignRejected(duplicateNonce, /DUPLICATE_NONCE/u);
});

test("omitted category, blocker and missing approval remain NO-GO", () => {
  const omitted = syntheticDraft();
  omitted.evidence.splice(4, 1);
  refreshApprovalDigest(omitted);
  assertSignRejected(omitted, /REQUIRED_CATEGORIES/u);

  const blocked = syntheticDraft();
  blocked.blockers.push("P0-RESTORE");
  assertSignRejected(blocked, /MUST_BE_EMPTY/u);

  const noFinance = syntheticDraft();
  noFinance.approvals.splice(3, 1);
  assertSignRejected(noFinance, /REQUIRED_ROLES/u);
});

test("invalid, unknown and mismatched signing keys fail closed", () => {
  const receipt = signedSyntheticReceipt();
  const unknownKeyring = {
    schemaVersion: 1,
    keys: [
      {
        ...TRUSTED_KEYRING.keys[0],
        keyId: "unknown-root",
        publicKeyPem: otherPublicKey
          .export({ format: "pem", type: "spki" })
          .toString(),
      },
    ],
  };
  assertReceiptRejected(
    receipt,
    { ...OPTIONS, trustedKeyring: unknownKeyring },
    "unknown-key",
  );

  const invalidSignature = clone(receipt);
  invalidSignature.signature.value = `${invalidSignature.signature.value.slice(0, -4)}AAAA`;
  assertReceiptRejected(invalidSignature, OPTIONS, "invalid-signature");

  const privateMaterialKeyring = clone(TRUSTED_KEYRING);
  privateMaterialKeyring.keys[0].publicKeyPem = privateKey
    .export({ format: "pem", type: "pkcs8" })
    .toString();
  assertReceiptRejected(
    receipt,
    { ...OPTIONS, trustedKeyring: privateMaterialKeyring },
    "private-material-in-keyring",
  );

  assert.throws(
    () =>
      signGoPromotionReceiptForTest(syntheticDraft(), {
        ...OPTIONS,
        privateKey: otherPrivateKey,
      }),
    (error) => receiptErrorContains(error, /VERIFICATION_FAILED/u),
  );
});

test("test-only and non-PASS claims cannot produce promotionEligible true", () => {
  const topLevel = syntheticDraft();
  topLevel.testOnly = true;
  assertSignRejected(topLevel, /testOnly/u);

  const evidence = syntheticDraft();
  evidence.evidence[0].testOnly = true;
  assertSignRejected(evidence, /testOnly/u);

  const skipped = syntheticDraft();
  skipped.evidence[0].status = "SKIPPED";
  assertSignRejected(skipped, /EXPECTED_PASS|FORBIDDEN_NON_PASS_STATE/u);

  const attemptedPrepopulation = syntheticDraft();
  attemptedPrepopulation.promotionEligible = true;
  assertSignRejected(attemptedPrepopulation, /EXACT_KEYS_MISMATCH/u);
});

test("mixed release/SHA and approvals not tied to evidence are rejected", () => {
  const mixedRelease = syntheticDraft();
  mixedRelease.evidence[5].releaseId = "rel-00-other";
  assertSignRejected(mixedRelease, /MIXED_RELEASE/u);

  const mixedSha = syntheticDraft();
  mixedSha.evidence[6].candidateSha = OTHER_SHA;
  assertSignRejected(mixedSha, /MIXED_SHA/u);

  const approvalDigest = syntheticDraft();
  approvalDigest.approvals[2].evidenceDigest = digest("other-evidence");
  assertSignRejected(approvalDigest, /evidenceDigest:MISMATCH/u);
});

test("unsafe secret, PAN and PII fields are refused even when nested", () => {
  const token = syntheticDraft();
  paymentClaims(token).accessToken = "APP_USR-this-must-never-enter-evidence";
  assertSignRejected(token, /UNSAFE_FIELD_FORBIDDEN|SECRET_OR_PII/u);

  const pan = syntheticDraft();
  paymentClaims(pan).pan = "4111111111111111";
  assertSignRejected(pan, /UNSAFE_FIELD_FORBIDDEN|SECRET_OR_PII/u);

  const email = syntheticDraft();
  email.evidence[0].source.ref = "evidence:operator@example.com";
  assertSignRejected(email, /SECRET_OR_PII/u);

  for (const field of ["authenticated", "sanitized", "immutable", "verified"]) {
    const untrustedSource = syntheticDraft();
    untrustedSource.evidence[0].source[field] = false;
    assertSignRejected(untrustedSource, new RegExp(field, "u"));
  }
});

test("three backups must be automatic, distinct, COMMITTED and VERIFIED", () => {
  const cases = [
    (backups) => (backups[0].automatic = false),
    (backups) => (backups[1].backupId = backups[0].backupId),
    (backups) => (backups[1].deploymentId = backups[0].deploymentId),
    (backups) => (backups[0].state = "PENDING"),
    (backups) => (backups[0].verification = "PARTIAL"),
  ];
  for (const attack of cases) {
    const draft = syntheticDraft();
    attack(evidenceClaims(draft, "backups").backups);
    assertSignRejected(
      draft,
      /backups|automatic|state|verification|FORBIDDEN/u,
    );
  }
  const rpo = syntheticDraft();
  evidenceClaims(rpo, "backups").rpoHours = 24.01;
  assertSignRejected(rpo, /rpoHours/u);

  const staleRecoveryPoint = syntheticDraft();
  evidenceClaims(staleRecoveryPoint, "backups").rpoHours = 1;
  assertSignRejected(staleRecoveryPoint, /ACTUAL_RPO_EXCEEDED/u);

  const consecutiveGap = syntheticDraft();
  evidenceClaims(consecutiveGap, "backups").backups[1].finishedAt =
    "2026-08-31T05:19:59.999Z";
  assertSignRejected(consecutiveGap, /CONSECUTIVE_RPO_GAP_EXCEEDED/u);
});

test("restore requires PG18, current migration/fingerprints, RPO and RTO", () => {
  const attacks = [
    ["postgresMajor", 17],
    ["rpoHours", 25],
    ["rtoMinutes", 61],
    ["migrationCount", 0],
    ["schemaFingerprint", "sha256:short"],
    ["financialFingerprint", "sha256:short"],
    ["constraintsVerified", false],
    ["plaintextResidual", true],
  ];
  for (const [field, value] of attacks) {
    const draft = syntheticDraft();
    evidenceClaims(draft, "restore")[field] = value;
    assertSignRejected(draft, new RegExp(field, "u"));
  }

  const crossManifestRestore = syntheticDraft();
  evidenceClaims(crossManifestRestore, "restore").schemaFingerprint = digest(
    "different-but-well-formed-schema",
  );
  assertSignRejected(crossManifestRestore, /SCHEMA_EVIDENCE_MISMATCH/u);

  for (const field of ["backupId", "manifestSha256", "ciphertextSha256"]) {
    const wrongBackup = syntheticDraft();
    evidenceClaims(wrongBackup, "restore")[field] =
      field === "backupId" ? "backup-999" : digest(`wrong-${field}`);
    assertSignRejected(wrongBackup, /SOURCE_BACKUP_BINDING_MISMATCH/u);
  }

  const restoreBeforeBackup = syntheticDraft();
  evidenceClaims(restoreBeforeBackup, "restore").restoreStartedAt =
    "2026-09-01T06:19:59.999Z";
  assertSignRejected(restoreBeforeBackup, /INVALID_RECOVERY_TIME_WINDOW/u);

  const understatedRto = syntheticDraft();
  evidenceClaims(understatedRto, "restore").rtoMinutes = 59;
  assertSignRejected(understatedRto, /ACTUAL_RTO_EXCEEDED/u);
});

test("restore rejects an older backup even when its ID and both digests match", () => {
  for (const restoredIndex of [0, 1]) {
    const draft = syntheticDraft();
    const backups = evidenceClaims(draft, "backups").backups;
    backups.forEach((backup, index) => {
      backup.startedAt = "2026-09-01T06:15:00.000Z";
      backup.finishedAt = `2026-09-01T06:${18 + index}:00.000Z`;
    });
    bindRestoreSource(draft, backups[restoredIndex]);
    refreshApprovalDigest(draft);

    assertSignRejected(draft, /SOURCE_BACKUP_NOT_LATEST/u);
  }
});

test("restore selects the freshest timestamp regardless of backup array order", () => {
  for (const order of [
    [2, 0, 1],
    [1, 2, 0],
    [2, 1, 0],
  ]) {
    const draft = syntheticDraft();
    const claims = evidenceClaims(draft, "backups");
    claims.backups = order.map((index) => claims.backups[index]);
    refreshApprovalDigest(draft);

    const receipt = signGoPromotionReceiptForTest(draft, OPTIONS);
    assert.equal(
      verifyGoPromotionReceipt(receipt, OPTIONS).promotionEligible,
      true,
    );
  }
});

test("equally fresh backups still require the selected ID and exact digests", () => {
  for (const restoredIndex of [1, 2]) {
    const draft = syntheticDraft();
    const backups = evidenceClaims(draft, "backups").backups;
    backups[0].startedAt = "2026-08-31T06:15:00.000Z";
    backups[0].finishedAt = "2026-08-31T06:20:00.000Z";
    backups[1].startedAt = backups[2].startedAt;
    backups[1].finishedAt = backups[2].finishedAt;
    bindRestoreSource(draft, backups[restoredIndex]);
    refreshApprovalDigest(draft);

    const receipt = signGoPromotionReceiptForTest(draft, OPTIONS);
    assert.equal(
      verifyGoPromotionReceipt(receipt, OPTIONS).promotionEligible,
      true,
    );

    evidenceClaims(draft, "restore").manifestSha256 =
      backups[restoredIndex === 1 ? 2 : 1].manifestSha256;
    refreshApprovalDigest(draft);
    assertSignRejected(draft, /SOURCE_BACKUP_BINDING_MISMATCH/u);
  }
});

test("restore freshness is exact to the millisecond and cannot accept future backups", () => {
  const older = syntheticDraft();
  evidenceClaims(older, "backups").backups[0].startedAt =
    "2026-09-01T06:15:00.000Z";
  evidenceClaims(older, "backups").backups[0].finishedAt =
    "2026-09-01T06:19:00.000Z";
  evidenceClaims(older, "backups").backups[1].finishedAt =
    "2026-09-01T06:20:00.001Z";
  refreshApprovalDigest(older);
  assertSignRejected(older, /SOURCE_BACKUP_NOT_LATEST/u);

  const future = syntheticDraft();
  evidenceClaims(future, "backups").backups[2].finishedAt =
    "2026-09-01T12:00:00.001Z";
  refreshApprovalDigest(future);
  assertSignRejected(future, /RECOVERY_POINT_FROM_FUTURE/u);
});

test("Railway claims require the exact ordered service roster and lowercase deployment UUIDs", () => {
  assert.deepEqual(GO_PROMOTION_RAILWAY_RELEASE_SERVICES, [
    "api",
    "db-backup",
    "db-backup-watchdog",
    "kafka-consumer",
    "menu",
    "redpanda",
    "synthetic-monitor",
    "web",
    "worker",
    "worker-analytics",
    "worker-outbound",
  ]);

  const attacks = [
    [
      "uppercase UUID",
      (deployments) =>
        (deployments[0].deploymentId =
          deployments[0].deploymentId.toUpperCase()),
      /LOWERCASE_UUID/u,
    ],
    [
      "duplicate service",
      (deployments) => (deployments[1].service = deployments[0].service),
      /DUPLICATE_SERVICE|ORDER_OR_VALUE/u,
    ],
    [
      "duplicate deployment",
      (deployments) =>
        (deployments[1].deploymentId = deployments[0].deploymentId),
      /DUPLICATE_DEPLOYMENT_ID/u,
    ],
    ["wrong order", (deployments) => deployments.reverse(), /ORDER_OR_VALUE/u],
    [
      "missing service",
      (deployments) => deployments.pop(),
      /EXACT_SERVICE_COUNT/u,
    ],
    [
      "extra field",
      (deployments) => (deployments[0].untrusted = true),
      /EXACT_KEYS_MISMATCH/u,
    ],
  ];

  for (const [label, attack, pattern] of attacks) {
    const draft = syntheticDraft();
    attack(evidenceClaims(draft, "railway-production").deployments);
    assert.throws(
      () => signGoPromotionReceiptForTest(draft, OPTIONS),
      (error) => receiptErrorContains(error, pattern),
      label,
    );
  }

  const crossEnvironment = syntheticDraft();
  evidenceClaims(
    crossEnvironment,
    "railway-staging",
  ).deployments[0].deploymentId = evidenceClaims(
    crossEnvironment,
    "railway-production",
  ).deployments[0].deploymentId;
  assertSignRejected(
    crossEnvironment,
    /CROSS_ENVIRONMENT_DEPLOYMENT_ID_REUSED/u,
  );
});

test("Railway receipt binds the authenticated capture digest and its real timestamp", () => {
  const valid = syntheticDraft();
  for (const category of ["railway-production", "railway-staging"]) {
    const entry = valid.evidence.find((item) => item.category === category);
    assert.equal(entry.claims.capturedAt, entry.issuedAt);
    assert.equal(entry.claims.captureSha256, entry.source.sha256);
  }

  const digestMismatch = syntheticDraft();
  evidenceClaims(digestMismatch, "railway-production").captureSha256 = digest(
    "another-authenticated-capture",
  );
  assertSignRejected(digestMismatch, /SOURCE_DIGEST_MISMATCH/u);

  const timeMismatch = syntheticDraft();
  evidenceClaims(timeMismatch, "railway-staging").capturedAt =
    "2026-09-01T11:00:01.000Z";
  assertSignRejected(timeMismatch, /EVIDENCE_ISSUED_AT_MISMATCH/u);
});

test("rollback carries an explicit Operations owner and exact distinct N-1 target IDs", () => {
  assert.equal(GO_PROMOTION_ROLLBACK_SERVICES.includes("redpanda"), false);
  assert.equal(
    GO_PROMOTION_ROLLBACK_SERVICES.length,
    GO_PROMOTION_RAILWAY_RELEASE_SERVICES.length - 1,
  );

  const attacks = [
    [
      "wrong owner role",
      (claims) => (claims.owner.role = "OWNER"),
      /EXPECTED_OPERATIONS/u,
    ],
    [
      "opaque owner",
      (claims) => (claims.owner.ref = "operator-name"),
      /GITHUB_USER_REF_REQUIRED/u,
    ],
    [
      "owner extra field",
      (claims) => (claims.owner.displayName = "Operator"),
      /EXACT_KEYS_MISMATCH/u,
    ],
    [
      "uppercase target UUID",
      (claims) =>
        (claims.nMinusOneTargets[0].deploymentId =
          claims.nMinusOneTargets[0].deploymentId.toUpperCase()),
      /LOWERCASE_UUID/u,
    ],
    [
      "duplicate target service",
      (claims) =>
        (claims.nMinusOneTargets[1].service =
          claims.nMinusOneTargets[0].service),
      /DUPLICATE_SERVICE|ORDER_OR_VALUE/u,
    ],
    [
      "duplicate target ID",
      (claims) =>
        (claims.nMinusOneTargets[1].deploymentId =
          claims.nMinusOneTargets[0].deploymentId),
      /DUPLICATE_DEPLOYMENT_ID/u,
    ],
    [
      "target extra field",
      (claims) => (claims.nMinusOneTargets[0].release = "opaque"),
      /EXACT_KEYS_MISMATCH/u,
    ],
  ];

  for (const [label, attack, pattern] of attacks) {
    const draft = syntheticDraft();
    attack(evidenceClaims(draft, "rollback"));
    assert.throws(
      () => signGoPromotionReceiptForTest(draft, OPTIONS),
      (error) => receiptErrorContains(error, pattern),
      label,
    );
  }

  const currentIsNotNMinusOne = syntheticDraft();
  evidenceClaims(
    currentIsNotNMinusOne,
    "rollback",
  ).nMinusOneTargets[0].deploymentId = evidenceClaims(
    currentIsNotNMinusOne,
    "railway-production",
  ).deployments[0].deploymentId;
  assertSignRejected(
    currentIsNotNMinusOne,
    /CURRENT_DEPLOYMENT_IS_NOT_N_MINUS_ONE/u,
  );

  const inventedNMinusOne = syntheticDraft();
  evidenceClaims(
    inventedNMinusOne,
    "rollback",
  ).nMinusOneTargets[0].deploymentId = syntheticUuid(9999);
  assertSignRejected(
    inventedNMinusOne,
    /NOT_AUTHENTICATED_PREVIOUS_SUCCESSFUL_DEPLOYMENT/u,
  );
});

test("payment configuration requires the real Pix, card and reconcile flags", () => {
  const distinctCaptureAndEnvelope = syntheticDraft();
  const configEvidence = distinctCaptureAndEnvelope.evidence.find(
    (entry) => entry.category === "config",
  );
  assert.notEqual(
    configEvidence.claims.captureSha256,
    configEvidence.source.sha256,
  );
  assert.equal(
    verifyGoPromotionReceipt(
      signGoPromotionReceiptForTest(distinctCaptureAndEnvelope, OPTIONS),
      OPTIONS,
    ).valid,
    true,
  );

  for (const flag of [
    "PAYMENT_RECONCILE_ENABLED",
    "PUBLIC_CARD_ONLINE",
    "PUBLIC_PIX_ONLINE",
  ]) {
    const draft = syntheticDraft();
    evidenceClaims(draft, "config").paymentFlags[flag] = false;
    assertSignRejected(draft, new RegExp(flag, "u"));
  }

  const legacyReconcilerSubstitution = syntheticDraft();
  const flags = evidenceClaims(
    legacyReconcilerSubstitution,
    "config",
  ).paymentFlags;
  delete flags.PAYMENT_RECONCILE_ENABLED;
  flags.PIX_CHARGE_RECONCILER_ENABLED = true;
  assertSignRejected(legacyReconcilerSubstitution, /EXACT_KEYS_MISMATCH/u);

  for (const [field, value, pattern] of [
    ["oauthScope", "GLOBAL", /EXPECTED_BRANCH_SCOPED/u],
    ["globalReceivingToken", "PRESENT", /EXPECTED_ABSENT/u],
    ["oauthClientSecretState", "PLAINTEXT", /EXPECTED_SEALED/u],
    ["webhookSecretState", "PLAINTEXT", /EXPECTED_SEALED/u],
  ]) {
    const draft = syntheticDraft();
    evidenceClaims(draft, "config").mercadoPago[field] = value;
    assertSignRejected(draft, pattern);
  }

  const insecureRedirect = syntheticDraft();
  evidenceClaims(insecureRedirect, "config").mercadoPago.redirectUri =
    "http://api.mawall.app/api/payments/accounts/mercadopago/callback";
  assertSignRejected(insecureRedirect, /CANONICAL_HTTPS_URL_REQUIRED/u);

  const wrongWebhookPath = syntheticDraft();
  evidenceClaims(wrongWebhookPath, "config").mercadoPago.webhookUri =
    "https://api.mawall.app/api/billing/webhooks/mercadopago";
  assertSignRejected(wrongWebhookPath, /CANONICAL_HTTPS_URL_REQUIRED/u);

  const staleCapture = syntheticDraft();
  evidenceClaims(staleCapture, "config").capturedAt =
    "2026-09-01T10:59:59.999Z";
  assertSignRejected(staleCapture, /EVIDENCE_ISSUED_AT_MISMATCH/u);

  const opaqueCapture = syntheticDraft();
  evidenceClaims(opaqueCapture, "config").captureRef = "not-immutable";
  assertSignRejected(opaqueCapture, /captureRef:IMMUTABLE_REF_REQUIRED/u);
});

test("live payments bind production account, sanitized refs and operations", () => {
  for (const rail of ["pix", "card"]) {
    const draft = syntheticDraft();
    delete paymentClaims(draft)[rail];
    assertSignRejected(draft, /EXACT_KEYS_MISMATCH|OBJECT_REQUIRED/u);
  }

  for (const field of ["cardReady", "linked"]) {
    const draft = syntheticDraft();
    paymentClaims(draft).account[field] = false;
    assertSignRejected(draft, new RegExp(field, "u"));
  }

  for (const field of [
    "dlq",
    "outbox",
    "reconcileJob",
    "refundIntent",
    "refundJob",
  ]) {
    const draft = syntheticDraft();
    paymentClaims(draft).operations[field].observedOutcome = "UNKNOWN";
    assertSignRejected(draft, new RegExp(field, "u"));
  }

  const invalidAccountRef = syntheticDraft();
  paymentClaims(invalidAccountRef).account.accountRef = "opaque-value";
  assertSignRejected(invalidAccountRef, /accountRef:IMMUTABLE_REF_REQUIRED/u);

  const invalidEvidenceDigest = syntheticDraft();
  paymentClaims(invalidEvidenceDigest).evidenceSha256 = "sha256:not-a-digest";
  assertSignRejected(invalidEvidenceDigest, /evidenceSha256:SHA256_REQUIRED/u);

  for (const field of ["accountRef", "branchRef", "collectorRef"]) {
    const accountMismatch = syntheticDraft();
    paymentClaims(accountMismatch).account[field] =
      `mawall-mismatch:${field}/999`;
    assertSignRejected(accountMismatch, /CONFIG_ACCOUNT_MISMATCH/u);
  }

  const configFingerprintMismatch = syntheticDraft();
  paymentClaims(configFingerprintMismatch).configFingerprint =
    digest("different-config");
  assertSignRejected(configFingerprintMismatch, /CONFIG_EVIDENCE_MISMATCH/u);

  const nonProduction = syntheticDraft();
  paymentClaims(nonProduction).environment = "staging";
  assertSignRejected(nonProduction, /EXPECTED_PRODUCTION/u);

  const otherDeployment = syntheticDraft();
  paymentClaims(otherDeployment).productionApiDeploymentId =
    syntheticUuid(9999);
  assertSignRejected(otherDeployment, /RAILWAY_PRODUCTION_API_MISMATCH/u);

  const configOtherDeployment = syntheticDraft();
  evidenceClaims(configOtherDeployment, "config").productionApiDeploymentId =
    syntheticUuid(9999);
  assertSignRejected(configOtherDeployment, /RAILWAY_PRODUCTION_API_MISMATCH/u);

  const incompleteChargeback = syntheticDraft();
  paymentClaims(incompleteChargeback).chargeback.alertAcknowledged = false;
  assertSignRejected(incompleteChargeback, /alertAcknowledged/u);

  const untrustedChargebackState = syntheticDraft();
  paymentClaims(untrustedChargebackState).chargeback.providerStateSource =
    "DASHBOARD_SCREENSHOT";
  assertSignRejected(untrustedChargebackState, /EXPECTED_WEBHOOK_OR_REQUERY/u);
});

test("live payment money, outcomes and replays are exact and fail closed", () => {
  for (const rail of ["pix", "card"]) {
    const wrongCurrency = syntheticDraft();
    paymentClaims(wrongCurrency)[rail].money.currency = "USD";
    assertSignRejected(wrongCurrency, /EXPECTED_BRL/u);

    const amountMismatch = syntheticDraft();
    paymentClaims(amountMismatch)[rail].money.observedAmountMinor += 1;
    assertSignRejected(amountMismatch, /EXPECTED_OBSERVED_MISMATCH/u);

    const feeMismatch = syntheticDraft();
    paymentClaims(feeMismatch)[rail].money.observedFeeMinor += 1;
    assertSignRejected(feeMismatch, /EXPECTED_OBSERVED_MISMATCH/u);

    const negativeZeroFee = syntheticDraft();
    paymentClaims(negativeZeroFee)[rail].money.expectedFeeMinor = -0;
    paymentClaims(negativeZeroFee)[rail].money.observedFeeMinor = -0;
    assertSignRejected(negativeZeroFee, /NON_NEGATIVE_MINOR_UNIT_REQUIRED/u);

    const invalidSettlement = syntheticDraft();
    paymentClaims(invalidSettlement)[rail].money.expectedSettlementMinor += 1;
    assertSignRejected(invalidSettlement, /AMOUNT_MINUS_FEE_MISMATCH/u);

    const partialRefund = syntheticDraft();
    paymentClaims(partialRefund)[rail].money.observedRefundMinor -= 1;
    assertSignRejected(partialRefund, /TOTAL_REFUND_REQUIRED/u);

    const wrongCollector = syntheticDraft();
    paymentClaims(wrongCollector)[rail].money.collectorRef =
      "mercado-pago-collector:other/999";
    assertSignRejected(wrongCollector, /ACCOUNT_COLLECTOR_MISMATCH/u);

    const missingOutcome = syntheticDraft();
    paymentClaims(missingOutcome)[rail].outcomes.pop();
    assertSignRejected(missingOutcome, /EXACT_OUTCOME_COUNT_REQUIRED/u);

    const wrongObservedOutcome = syntheticDraft();
    paymentClaims(wrongObservedOutcome)[rail].outcomes[0].observedOutcome =
      "UNEXPECTED";
    assertSignRejected(wrongObservedOutcome, /EXPECTED_OBSERVED_MISMATCH/u);

    const negativeZeroReplay = syntheticDraft();
    paymentClaims(negativeZeroReplay)[rail].outcomes[0].replayCount = -0;
    assertSignRejected(negativeZeroReplay, /replayCount:MINIMUM_0_REQUIRED/u);

    const duplicateRef = syntheticDraft();
    paymentClaims(duplicateRef)[rail].outcomes[1].evidenceRef =
      paymentClaims(duplicateRef)[rail].outcomes[0].evidenceRef;
    assertSignRejected(duplicateRef, /DUPLICATE_EVIDENCE_REF/u);
  }

  for (const [rail, scenario] of [
    ["pix", "POST_REPLAY"],
    ["pix", "WEBHOOK_REPLAY"],
    ["pix", "REFUND_REPLAY"],
    ["card", "DOUBLE_CLICK_RETRY"],
    ["card", "RETRY_AFTER_5XX_EXTERNAL_REFERENCE"],
  ]) {
    const missingReplay = syntheticDraft();
    paymentClaims(missingReplay)[rail].outcomes.find(
      (outcome) => outcome.scenario === scenario,
    ).replayCount = 0;
    assertSignRejected(missingReplay, /replayCount:MINIMUM_1_REQUIRED/u);
  }
});

test("tenant, ZAP and FIELD category minima are blocking", () => {
  const tenant = syntheticDraft();
  evidenceClaims(tenant, "tenant-enforce").mode = "canary";
  assertSignRejected(tenant, /EXPECTED_ENFORCE/u);

  const tenantLeak = syntheticDraft();
  evidenceClaims(tenantLeak, "tenant-enforce").controlLeak = true;
  assertSignRejected(tenantLeak, /controlLeak/u);

  const zapHigh = syntheticDraft();
  evidenceClaims(zapHigh, "zap").runs[0].high = 1;
  assertSignRejected(zapHigh, /high:EXPECTED_ZERO/u);

  const exactTimeBoundaries = syntheticDraft();
  for (const category of ["zap", "pentest"]) {
    const negativeZeroCount = syntheticDraft();
    evidenceClaims(negativeZeroCount, category).medium = -0;
    assertSignRejected(negativeZeroCount, /NON_NEGATIVE_INTEGER_REQUIRED/u);

    const finding = evidenceClaims(exactTimeBoundaries, category)
      .mediumFindings[0];
    finding.acceptedAt = "2026-09-01T11:00:00.000Z";
    finding.expiresAt = "2026-09-01T12:30:00.000Z";
  }
  refreshApprovalDigest(exactTimeBoundaries);
  assert.equal(
    verifyGoPromotionReceipt(
      signGoPromotionReceiptForTest(exactTimeBoundaries, OPTIONS),
      OPTIONS,
    ).valid,
    true,
  );

  for (const category of ["zap", "pentest"]) {
    const countMismatch = syntheticDraft();
    evidenceClaims(countMismatch, category).medium = 2;
    assertSignRejected(countMismatch, /EXACT_MEDIUM_COUNT_REQUIRED/u);

    const missingOwner = syntheticDraft();
    evidenceClaims(missingOwner, category).mediumFindings[0].ownerRef =
      "ticket-only";
    assertSignRejected(missingOwner, /GITHUB_USER_REF_REQUIRED/u);

    const unaccepted = syntheticDraft();
    evidenceClaims(unaccepted, category).mediumFindings[0].acceptance =
      "PENDING";
    assertSignRejected(unaccepted, /EXPECTED_ACCEPTED/u);

    const acceptedAfterEvidence = syntheticDraft();
    evidenceClaims(
      acceptedAfterEvidence,
      category,
    ).mediumFindings[0].acceptedAt = "2026-09-01T11:00:00.001Z";
    assertSignRejected(acceptedAfterEvidence, /MUST_NOT_POSTDATE_EVIDENCE/u);

    const expiresBeforeReceipt = syntheticDraft();
    evidenceClaims(expiresBeforeReceipt, category).mediumFindings[0].expiresAt =
      "2026-09-01T12:29:59.999Z";
    assertSignRejected(expiresBeforeReceipt, /MUST_COVER_RECEIPT/u);

    const openShape = syntheticDraft();
    evidenceClaims(openShape, category).mediumFindings[0].ticket = "SEC-1";
    assertSignRejected(openShape, /EXACT_KEYS_MISMATCH/u);

    const duplicateRef = syntheticDraft();
    const claims = evidenceClaims(duplicateRef, category);
    claims.medium = 2;
    claims.mediumFindings.push(clone(claims.mediumFindings[0]));
    assertSignRejected(duplicateRef, /DUPLICATE_FINDING_REF/u);
  }

  for (const [field, value] of [
    ["participants", 7],
    ["completionPercent", 89.9],
    ["errorEmptyComprehensionPercent", 99],
    ["financialErrors", 1],
    ["privacyErrors", 1],
    ["impossibleTasks", 1],
  ]) {
    const draft = syntheticDraft();
    evidenceClaims(draft, "field")[field] = value;
    assertSignRejected(draft, new RegExp(field, "u"));
  }
});

test("ZAP runs and independent pentest proofs are structurally complete", () => {
  for (const [index, authenticated] of [
    [0, true],
    [1, false],
  ]) {
    const wrongAuthentication = syntheticDraft();
    evidenceClaims(wrongAuthentication, "zap").runs[index].authenticated =
      authenticated;
    assertSignRejected(wrongAuthentication, /RUN_POLICY_MISMATCH/u);
  }

  const nonBlockingZap = syntheticDraft();
  evidenceClaims(nonBlockingZap, "zap").runs[0].blocking = false;
  assertSignRejected(nonBlockingZap, /blocking:EXPECTED_TRUE/u);

  const incompleteTargets = syntheticDraft();
  evidenceClaims(incompleteTargets, "zap").runs[1].targets.pop();
  assertSignRejected(incompleteTargets, /REQUIRED_TARGETS_MISMATCH/u);

  const staleZapInventory = syntheticDraft();
  evidenceClaims(staleZapInventory, "zap").runs[0].inventoryDigest = digest(
    "other-production-inventory",
  );
  assertSignRejected(
    staleZapInventory,
    /RAILWAY_PRODUCTION_INVENTORY_MISMATCH/u,
  );

  const reusedZapReport = syntheticDraft();
  const zapRuns = evidenceClaims(reusedZapReport, "zap").runs;
  zapRuns[1].reportRef = zapRuns[0].reportRef;
  assertSignRejected(reusedZapReport, /DUPLICATE_CHILD_REF/u);

  const lateZapRun = syntheticDraft();
  evidenceClaims(lateZapRun, "zap").runs[1].completedAt =
    "2026-09-01T11:00:00.001Z";
  assertSignRejected(lateZapRun, /MUST_NOT_POSTDATE_VALIDATION/u);

  const unknownZapRun = syntheticDraft();
  evidenceClaims(unknownZapRun, "zap").mediumFindings[0].runId = "unknown-run";
  assertSignRejected(unknownZapRun, /UNKNOWN_ZAP_RUN/u);

  const dependentPentest = syntheticDraft();
  evidenceClaims(dependentPentest, "pentest").independent = false;
  assertSignRejected(dependentPentest, /independent:EXPECTED_TRUE/u);

  const invalidAssessor = syntheticDraft();
  evidenceClaims(invalidAssessor, "pentest").assessorRef = "vendor";
  assertSignRejected(invalidAssessor, /assessorRef:IMMUTABLE_REF_REQUIRED/u);

  const openPentestHigh = syntheticDraft();
  evidenceClaims(openPentestHigh, "pentest").openHigh = 1;
  assertSignRejected(openPentestHigh, /openHigh:EXPECTED_ZERO/u);

  const incompletePentestScope = syntheticDraft();
  evidenceClaims(incompletePentestScope, "pentest").scope.pop();
  assertSignRejected(incompletePentestScope, /REQUIRED_SCOPE_MISMATCH/u);

  const stalePentestInventory = syntheticDraft();
  evidenceClaims(stalePentestInventory, "pentest").productionInventoryDigest =
    digest("other-production-inventory");
  assertSignRejected(
    stalePentestInventory,
    /RAILWAY_PRODUCTION_INVENTORY_MISMATCH/u,
  );

  const reversedReports = syntheticDraft();
  evidenceClaims(reversedReports, "pentest").reports[1].completedAt =
    "2026-08-31T17:59:59.999Z";
  assertSignRejected(reversedReports, /RETEST_MUST_FOLLOW_INITIAL/u);

  const expiredPentest = syntheticDraft();
  evidenceClaims(expiredPentest, "pentest").validUntil =
    "2026-09-01T12:29:59.999Z";
  assertSignRejected(expiredPentest, /validUntil:MUST_COVER_RECEIPT/u);

  const lateAttestation = syntheticDraft();
  evidenceClaims(
    lateAttestation,
    "pentest",
  ).independenceAttestation.completedAt = "2026-09-01T11:00:00.001Z";
  assertSignRejected(lateAttestation, /MUST_NOT_POSTDATE_VALIDATION/u);

  const reusedPentestDigest = syntheticDraft();
  const reports = evidenceClaims(reusedPentestDigest, "pentest").reports;
  reports[1].sha256 = reports[0].sha256;
  assertSignRejected(reusedPentestDigest, /DUPLICATE_CHILD_DIGEST/u);
});

function signedSyntheticReceipt() {
  return signGoPromotionReceiptForTest(syntheticDraft(), OPTIONS);
}

function testReceiptSigner({
  captureRequest = () => {},
  signingBytes = (request) => Buffer.from(request.payloadBase64, "base64"),
  signingKey = privateKey,
  transformResponse = (response) => response,
} = {}) {
  return {
    sign: async (request) => {
      captureRequest(request);
      return transformResponse({
        algorithm: "Ed25519",
        keyId: request.keyId,
        keyVersion: request.keyVersion,
        signedDigest: request.signedDigest,
        value: cryptoSign(null, signingBytes(request), signingKey).toString(
          "base64",
        ),
      });
    },
  };
}

async function assertSignerRejected(receiptSigner, code, pattern) {
  await assert.rejects(
    signGoPromotionReceiptWithSigner(syntheticDraft(), {
      ...SIGNER_BASE_OPTIONS,
      receiptSigner,
    }),
    (error) => signerErrorContains(error, code, pattern),
  );
}

function signerErrorContains(error, code, pattern) {
  assert.equal(error instanceof GoPromotionReceiptError, true);
  assert.equal(error.code, code);
  assert.match(error.problems.join("\n"), pattern);
  return true;
}

function syntheticDraft() {
  const evidence = GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES.map(
    (category, index) => {
      const claims = claimsFor(category);
      const source = sourceFor("evidence", category, index);
      if (category === "railway-production" || category === "railway-staging") {
        claims.capturedAt = "2026-09-01T11:00:00.000Z";
        claims.captureSha256 = digest(`${category}-capture`);
        source.sha256 = claims.captureSha256;
      }
      return {
        candidateSha: SHA,
        category,
        claims,
        expiresAt: "2026-09-01T13:00:00.000Z",
        issuedAt: "2026-09-01T11:00:00.000Z",
        nonce: `evidence-nonce-${String(index).padStart(3, "0")}`,
        releaseId: RELEASE_ID,
        repository: REPOSITORY,
        source,
        status: "PASS",
        testOnly: false,
      };
    },
  );
  const approvalEvidenceDigest = goPromotionApprovalEvidenceDigest(evidence);
  const approvals = GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role, index) => ({
    approvedAt: "2026-09-01T11:50:00.000Z",
    approverRef: `identity:${role.toLowerCase()}/${index}`,
    candidateSha: SHA,
    decision: "APPROVE",
    evidenceDigest: approvalEvidenceDigest,
    expiresAt: "2026-09-01T13:00:00.000Z",
    nonce: `approval-nonce-${String(index).padStart(3, "0")}`,
    releaseId: RELEASE_ID,
    role,
    source: sourceFor("approval", role.toLowerCase(), index + 100),
    testOnly: false,
  }));
  return {
    approvalEvidenceDigest,
    approvals,
    blockers: [],
    candidateSha: SHA,
    evidence,
    expiresAt: "2026-09-01T12:30:00.000Z",
    issuedAt: "2026-09-01T11:55:00.000Z",
    kind: GO_PROMOTION_RECEIPT_KIND,
    nonce: "receipt-nonce-00000001",
    requestRef: REQUEST_REF,
    requestSha256: REQUEST_SHA256,
    releaseId: RELEASE_ID,
    repository: REPOSITORY,
    schemaVersion: GO_PROMOTION_RECEIPT_SCHEMA_VERSION,
    testOnly: false,
  };
}

function claimsFor(category) {
  const fingerprint = (label) => digest(label);
  switch (category) {
    case "github-ci":
      return {
        conclusion: "success",
        fullSuite: true,
        headSha: SHA,
        sameSha: true,
      };
    case "github-security":
      return {
        conclusion: "success",
        fullSuite: true,
        headSha: SHA,
        sameSha: true,
        skippedJobs: 0,
      };
    case "program-truth":
      return {
        deterministic: true,
        digest: fingerprint(category),
        validated: true,
      };
    case "candidate-manifest":
      return {
        blockerCount: 0,
        digest: fingerprint(category),
        validated: true,
      };
    case "railway-production":
    case "railway-staging": {
      const production = category === "railway-production";
      return {
        deploymentIdsBound: true,
        deployments: serviceDeployments(
          GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
          production ? 1 : 101,
        ),
        environmentId: syntheticUuid(production ? 901 : 902),
        expectedSha: SHA,
        findings: 0,
        identityPolicySha256: fingerprint("railway-identity-policy"),
        inventoryDigest: fingerprint(category),
        previousSuccessfulDeployments: serviceDeployments(
          GO_PROMOTION_ROLLBACK_SERVICES,
          production ? 201 : 301,
        ),
        projectId: syntheticUuid(900),
        serviceIds: serviceIds(GO_PROMOTION_RAILWAY_RELEASE_SERVICES, 1000),
        state: "AUTHENTICATED_COMPLETE",
      };
    }
    case "fleet":
      return { complete: true, requiredProcessesHealthy: true, sameSha: true };
    case "schema":
      return {
        compatible: true,
        financialFingerprint: fingerprint("financial"),
        migrationCount: 238,
        migrationHead:
          "20260830120000_a_purga_sem_tenant_e_os_indices_que_a_sustentam",
        schemaFingerprint: fingerprint("schema"),
      };
    case "config":
      return {
        captureRef: "go-capture:config/production-001",
        captureSha256: fingerprint("config-capture"),
        capturedAt: "2026-09-01T11:00:00.000Z",
        configFingerprint: fingerprint("config"),
        environment: "production",
        mercadoPago: {
          accountRef: "mercado-pago-account:branch/001",
          branchRef: "mawall-branch:tenant/001",
          collectorRef: "mercado-pago-collector:branch/001",
          globalReceivingToken: "ABSENT",
          oauthClientSecretState: "SEALED",
          oauthScope: "BRANCH_SCOPED",
          redirectUri:
            "https://api.mawall.app/api/payments/accounts/mercadopago/callback",
          webhookSecretState: "SEALED",
          webhookUri:
            "https://api.mawall.app/api/payments/webhooks/mercadopago",
        },
        paymentFlags: {
          PAYMENT_RECONCILE_ENABLED: true,
          PUBLIC_CARD_ONLINE: true,
          PUBLIC_PIX_ONLINE: true,
        },
        productionApiDeploymentId: syntheticUuid(1),
        secretsAbsent: true,
      };
    case "backups":
      return {
        backups: [0, 1, 2].map((index) => {
          const backupDate = ["2026-08-30", "2026-08-31", "2026-09-01"][index];

          return {
            automatic: true,
            backupId: `backup-00${index + 1}`,
            ciphertextSha256: fingerprint(`ciphertext-${index}`),
            deploymentId: `backup-deployment-00${index + 1}`,
            finishedAt: `${backupDate}T06:20:00.000Z`,
            manifestSha256: fingerprint(`manifest-${index}`),
            startedAt: `${backupDate}T06:15:00.000Z`,
            state: "COMMITTED",
            verification: "VERIFIED",
          };
        }),
        rpoHours: 24,
      };
    case "restore":
      return {
        backupId: "backup-003",
        bindingVerified: true,
        ciphertextSha256: fingerprint("ciphertext-2"),
        constraintsVerified: true,
        countsVerified: true,
        financialFingerprint: fingerprint("financial"),
        manifestSha256: fingerprint("manifest-2"),
        migrationCount: 238,
        migrationHead:
          "20260830120000_a_purga_sem_tenant_e_os_indices_que_a_sustentam",
        plaintextResidual: false,
        postgresMajor: 18,
        rpoHours: 24,
        rtoMinutes: 60,
        restoreStartedAt: "2026-09-01T10:00:00.000Z",
        schemaFingerprint: fingerprint("schema"),
        sentinelsVerified: true,
        status: "VERIFIED",
      };
    case "smoke":
      return {
        allPassed: true,
        sameSha: true,
        surfaces: ["admin", "api", "browser", "fleet", "menu", "synthetic"],
      };
    case "rollback":
      return {
        candidateRestored: true,
        fullFleet: true,
        nMinusOneCompatible: true,
        nMinusOneTargets: serviceDeployments(
          GO_PROMOTION_ROLLBACK_SERVICES,
          201,
        ),
        owner: {
          ref: "github-user:go-rollback-owner",
          role: "OPERATIONS",
        },
        rtoMinutes: 60,
        schemaCompatible: true,
      };
    case "tenant-enforce":
      return {
        controlLeak: false,
        databaseIntact: true,
        fleetComplete: true,
        mode: "enforce",
        observedHours: 24,
        sameSha: true,
        scopeHash: fingerprint("tenant-scope"),
        selectedBlocked: true,
      };
    case "payments-live":
      return {
        account: {
          accountRef: "mercado-pago-account:branch/001",
          branchRef: "mawall-branch:tenant/001",
          cardReady: true,
          collectorRef: "mercado-pago-collector:branch/001",
          environment: "production",
          linked: true,
        },
        card: paymentRail("card"),
        chargeback: {
          alertAcknowledged: true,
          closed: true,
          evidenceRef: "payment-evidence:card/chargeback-operations",
          evidenceSha256: fingerprint("card-chargeback-operations"),
          providerStateSource: "AUTHORITATIVE_REQUERY",
          reconciled: true,
          runbookExecuted: true,
          uiStateObserved: true,
        },
        configFingerprint: fingerprint("config"),
        environment: "production",
        evidenceRef: "payment-evidence:final/production-payments",
        evidenceSha256: fingerprint("production-payments-final"),
        operations: {
          dlq: paymentOperationProof("dlq", "NO_AGED_MONEY_CRITICAL"),
          outbox: paymentOperationProof("outbox", "DELIVERED"),
          reconcileJob: paymentOperationProof("reconcile-job", "RESOLVED"),
          refundIntent: paymentOperationProof("refund-intent", "COMPLETED"),
          refundJob: paymentOperationProof("refund-job", "COMPLETED"),
        },
        pix: paymentRail("pix"),
        productionApiDeploymentId: syntheticUuid(1),
      };
    case "jobs":
      return {
        outbox: true,
        reconcile: true,
        refund: true,
        sameSha: true,
        schedulers: true,
        workers: true,
      };
    case "dlq":
      return {
        agedCritical: 0,
        controlledCaseResolved: true,
        moneyAutoDiscard: false,
        redriveAuthorized: true,
      };
    case "zap":
      return {
        medium: 1,
        mediumFindings: [mediumFinding("zap", 1)],
        runs: [
          zapRun(
            "production-passive",
            false,
            "railway-production",
            "2026-09-01T10:40:00.000Z",
          ),
          zapRun(
            "staging-authenticated",
            true,
            "railway-staging",
            "2026-09-01T10:50:00.000Z",
          ),
        ],
        validatedAt: "2026-09-01T11:00:00.000Z",
      };
    case "pentest":
      return {
        assessorRef: "security-assessor:independent/vendor-001",
        independenceAttestation: {
          completedAt: "2026-09-01T09:00:00.000Z",
          ref: "security-attestation:pentest/independence-001",
          sha256: fingerprint("pentest-independence"),
        },
        independent: true,
        medium: 1,
        mediumFindings: [mediumFinding("pentest", 1)],
        openCritical: 0,
        openHigh: 0,
        productionInventoryDigest: fingerprint("railway-production"),
        reports: [
          {
            completedAt: "2026-08-31T18:00:00.000Z",
            kind: "initial",
            ref: "security-report:pentest/initial-001",
            sha256: fingerprint("pentest-initial"),
          },
          {
            completedAt: "2026-09-01T10:45:00.000Z",
            kind: "retest",
            ref: "security-report:pentest/retest-001",
            sha256: fingerprint("pentest-retest"),
          },
        ],
        scope: [
          "tenant-idor",
          "auth-rbac",
          "payments",
          "webhooks",
          "ssrf",
          "websocket",
          "secrets-ci",
          "ai-boundary",
        ],
        validatedAt: "2026-09-01T11:00:00.000Z",
        validUntil: "2026-09-01T13:00:00.000Z",
      };
    case "lgpd":
      return {
        dataInventory: true,
        dpaApproved: true,
        dsrDrill: true,
        lawfulBases: true,
        legalApproved: true,
        legalHoldDrill: true,
        purgeDrill: true,
        retentionApproved: true,
      };
    case "browser":
      return {
        android: true,
        keyboardOnly: true,
        matrixPassed: true,
        menuOnlinePayments: true,
        nvda: true,
        safariIos: true,
        voiceOver: true,
      };
    case "devices":
      return {
        androidBasic: true,
        network4g: true,
        realDevices: true,
        safariIos: true,
        supportedMatrixPassed: true,
      };
    case "field":
      return {
        completionPercent: 90,
        errorEmptyComprehensionPercent: 100,
        financialErrors: 0,
        flows: 12,
        impossibleTasks: 0,
        participants: 8,
        privacyErrors: 0,
      };
    case "alerts":
      return {
        acknowledged: true,
        delivered: true,
        drills: 5,
        escalated: true,
        primaryAndBackup: true,
        recovery: true,
        slaMet: true,
      };
    case "training":
      return {
        emergencyChannelUnderstood: true,
        killSwitchesUnderstood: true,
        operatorTrained: true,
      };
    case "support":
      return {
        backupAssigned: true,
        channelReady: true,
        onCallReady: true,
        ownerAssigned: true,
        slaDefined: true,
      };
    default:
      throw new Error(`unknown synthetic category: ${category}`);
  }
}

function paymentRail(rail) {
  const specs =
    rail === "pix"
      ? [
          ["MINIMUM_ORDER", "CREATED", 0],
          ["MERCADO_PAGO_QR_ISSUED", "ISSUED", 0],
          ["EXTERNAL_ACCOUNT_PAYMENT", "PAID", 0],
          ["SIGNED_WEBHOOK_REQUERY", "CONFIRMED", 0],
          ["AMOUNT_FEE_SETTLEMENT_DESTINATION", "MATCHED", 0],
          ["POST_REPLAY", "NO_DUPLICATE", 1],
          ["WEBHOOK_REPLAY", "NO_DUPLICATE", 1],
          ["CONTROLLED_LOST_CALLBACK_RECONCILE", "RECONCILED", 0],
          ["TOTAL_REFUND_INTENT_OUTBOX_JOB", "REFUNDED", 0],
          ["REFUND_REPLAY", "NO_DUPLICATE", 1],
        ]
      : [
          ["APPROVED_FRICTIONLESS", "APPROVED", 0],
          ["DECLINED", "DECLINED", 0],
          ["IN_PROCESS_TIMEOUT_RECONCILE", "RECONCILED", 0],
          ["DOUBLE_CLICK_RETRY", "NO_DUPLICATE", 1],
          ["THREE_DS_CHALLENGE", "APPROVED", 0],
          ["TOTAL_REFUND", "REFUNDED", 0],
          ["SETTLEMENT_FEE_COLLECTOR", "MATCHED", 0],
          ["CHARGEBACK_DISPUTE", "CLOSED_RECONCILED", 0],
          [
            "RETRY_AFTER_5XX_EXTERNAL_REFERENCE",
            "RECOVERED_NO_ORPHAN_OR_DUPLICATE",
            1,
          ],
        ];
  const expectedAmountMinor = rail === "pix" ? 1_000 : 2_500;
  const expectedFeeMinor = rail === "pix" ? 25 : 175;
  const expectedSettlementMinor = expectedAmountMinor - expectedFeeMinor;
  return {
    money: {
      collectorRef: "mercado-pago-collector:branch/001",
      currency: "BRL",
      expectedAmountMinor,
      expectedFeeMinor,
      expectedRefundMinor: expectedAmountMinor,
      expectedSettlementMinor,
      observedAmountMinor: expectedAmountMinor,
      observedFeeMinor: expectedFeeMinor,
      observedRefundMinor: expectedAmountMinor,
      observedSettlementMinor: expectedSettlementMinor,
    },
    outcomes: specs.map(([scenario, outcome, replayCount]) => ({
      evidenceRef: `payment-evidence:${rail}/${scenario.toLowerCase().replaceAll("_", "-")}`,
      evidenceSha256: digest(`${rail}-${scenario}`),
      expectedOutcome: outcome,
      observedOutcome: outcome,
      replayCount,
      scenario,
    })),
  };
}

function paymentOperationProof(label, observedOutcome) {
  return {
    evidenceRef: `payment-evidence:operations/${label}`,
    evidenceSha256: digest(`payment-operation-${label}`),
    observedOutcome,
  };
}

function zapRun(id, authenticated, inventoryLabel, completedAt) {
  return {
    authenticated,
    blocking: true,
    completedAt,
    critical: 0,
    high: 0,
    id,
    inventoryDigest: digest(inventoryLabel),
    reportRef: `security-report:zap/${id}`,
    reportSha256: digest(`zap-${id}`),
    targets: ["admin", "api", "menu"],
  };
}

function mediumFinding(category, index) {
  const finding = {
    acceptance: "ACCEPTED",
    acceptedAt: "2026-09-01T10:30:00.000Z",
    expiresAt: "2026-09-01T13:00:00.000Z",
    findingRef: `security-finding:${category}/medium-${String(index).padStart(3, "0")}`,
    findingSha256: digest(`${category}-medium-${index}`),
    ownerRef: `github-user:${category}-medium-owner`,
  };
  return category === "zap"
    ? { ...finding, runId: "production-passive" }
    : finding;
}

function sourceFor(kind, label, index) {
  return {
    authenticated: true,
    immutable: true,
    ref: `${kind}:${label}/${String(index).padStart(3, "0")}`,
    sanitized: true,
    sha256: digest(`${kind}-${label}-${index}`),
    verified: true,
  };
}

function serviceDeployments(services, offset) {
  return services.map((service, index) => ({
    deploymentId: syntheticUuid(offset + index),
    service,
  }));
}

function serviceIds(services, offset) {
  return services.map((service, index) => ({
    service,
    serviceId: syntheticUuid(offset + index),
  }));
}

function syntheticUuid(value) {
  return `a0000000-a000-4000-8000-${value.toString(16).padStart(12, "0")}`;
}

function digest(label) {
  return canonicalSha256({ syntheticLabel: label });
}

function evidenceClaims(draft, category) {
  return draft.evidence.find((entry) => entry.category === category).claims;
}

function paymentClaims(draft) {
  return evidenceClaims(draft, "payments-live");
}

function bindRestoreSource(draft, backup) {
  const restore = evidenceClaims(draft, "restore");
  for (const field of ["backupId", "manifestSha256", "ciphertextSha256"]) {
    restore[field] = backup[field];
  }
}

function refreshApprovalDigest(draft) {
  const evidenceDigest = goPromotionApprovalEvidenceDigest(draft.evidence);
  draft.approvalEvidenceDigest = evidenceDigest;
  for (const approval of draft.approvals)
    approval.evidenceDigest = evidenceDigest;
}

function retime(
  draft,
  {
    evidenceIssuedAt,
    evidenceExpiresAt,
    approvedAt,
    approvalExpiresAt,
    issuedAt,
    expiresAt,
  },
) {
  draft.issuedAt = issuedAt;
  draft.expiresAt = expiresAt;
  for (const evidence of draft.evidence) {
    evidence.issuedAt = evidenceIssuedAt;
    evidence.expiresAt = evidenceExpiresAt;
  }
  refreshApprovalDigest(draft);
  for (const approval of draft.approvals) {
    approval.approvedAt = approvedAt;
    approval.expiresAt = approvalExpiresAt;
  }
}

function assertSignRejected(draft, pattern) {
  assert.throws(
    () => signGoPromotionReceiptForTest(draft, OPTIONS),
    (error) => receiptErrorContains(error, pattern),
  );
}

function assertReceiptRejected(receipt, options, label) {
  assert.throws(
    () => verifyGoPromotionReceipt(receipt, options),
    (error) => {
      assert.equal(error instanceof GoPromotionReceiptError, true, label);
      return true;
    },
  );
}

function receiptErrorContains(error, pattern) {
  assert.equal(error instanceof GoPromotionReceiptError, true);
  assert.match(error.problems.join("\n"), pattern);
  return true;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

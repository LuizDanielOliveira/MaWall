import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign as cryptoSign,
  verify as cryptoVerify,
} from "node:crypto";

export const GO_PROMOTION_RECEIPT_SCHEMA_VERSION = 4;
export const GO_PROMOTION_KEYRING_SCHEMA_VERSION = 1;
export const GO_PROMOTION_MAX_RECEIPT_AGE_MS = 60 * 60_000;
export const GO_PROMOTION_MAX_EVIDENCE_AGE_MS = 7 * 24 * 60 * 60_000;
export const GO_PROMOTION_MAX_FUTURE_SKEW_MS = 5 * 60_000;

export const GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES = Object.freeze([
  "github-ci",
  "github-security",
  "program-truth",
  "candidate-manifest",
  "railway-production",
  "railway-staging",
  "fleet",
  "schema",
  "config",
  "backups",
  "restore",
  "smoke",
  "rollback",
  "tenant-enforce",
  "payments-live",
  "jobs",
  "dlq",
  "zap",
  "pentest",
  "lgpd",
  "browser",
  "devices",
  "field",
  "alerts",
  "training",
  "support",
]);

export const GO_PROMOTION_REQUIRED_APPROVAL_ROLES = Object.freeze([
  "OWNER",
  "OPERATIONS",
  "SECURITY",
  "FINANCE",
  "SUPPORT",
]);

export const GO_PROMOTION_RAILWAY_RELEASE_SERVICES = Object.freeze([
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

export const GO_PROMOTION_ROLLBACK_SERVICES = Object.freeze(
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES.filter(
    (service) => service !== "redpanda",
  ),
);

export const GO_PROMOTION_RECEIPT_KIND = "mawall-go-promotion-receipt";
const FULL_SHA = /^[0-9a-f]{40}$/u;
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
const FINGERPRINT = /^sha256:[0-9a-f]{64}$/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const SAFE_NONCE = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const SAFE_RELEASE = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const SAFE_REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const REQUEST_REF =
  /^r2:go-promotion\/([0-9a-f]{40})\/([0-9a-f]{64})\.manifest\.json$/u;
const LOWERCASE_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const GITHUB_USER_REF =
  /^github-user:[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/u;
const IMMUTABLE_REF =
  /^[a-z][a-z0-9+.-]*:[A-Za-z0-9][A-Za-z0-9._~:/@+-]{2,511}$/u;
const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;
const FORBIDDEN_STATE =
  /\b(?:UNVERIFIED|PARTIAL|SKIPPED|TESTONLY|TEST_ONLY|TEST-ONLY|FIXTURE|MOCK|FAKE|SIMULATED|SIMULADO|DRY_RUN|DRY-RUN|PLACEHOLDER|STUB|SAMPLE|DUBLED|DUBLADO|SANDBOX)\b/iu;
const EMAIL = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/iu;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/u;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]{8,}/iu;
const PRIVATE_KEY = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u;
const PROVIDER_SECRET = /\b(?:APP_USR|TEST)-[A-Za-z0-9_-]{12,}\b/u;
const PUBLIC_KEY_PEM =
  /^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----\r?\n?$/u;
const UNSAFE_FIELD_NAMES = new Set([
  "accesstoken",
  "authorization",
  "cardnumber",
  "cardtoken",
  "cookie",
  "cpf",
  "cvc",
  "cvv",
  "email",
  "pan",
  "password",
  "payload",
  "phone",
  "pii",
  "rawpayload",
  "refreshtoken",
  "secret",
  "signatureheader",
  "token",
  "webhooksignature",
]);

const TOP_DRAFT_KEYS = Object.freeze([
  "approvalEvidenceDigest",
  "approvals",
  "blockers",
  "candidateSha",
  "evidence",
  "expiresAt",
  "issuedAt",
  "kind",
  "nonce",
  "requestRef",
  "requestSha256",
  "releaseId",
  "repository",
  "schemaVersion",
  "testOnly",
]);
const TOP_RECEIPT_KEYS = Object.freeze([
  ...TOP_DRAFT_KEYS,
  "decision",
  "evidenceDigest",
  "promotionEligible",
  "signature",
]);
const EVIDENCE_KEYS = Object.freeze([
  "candidateSha",
  "category",
  "claims",
  "expiresAt",
  "issuedAt",
  "nonce",
  "releaseId",
  "repository",
  "source",
  "status",
  "testOnly",
]);
const SOURCE_KEYS = Object.freeze([
  "authenticated",
  "immutable",
  "ref",
  "sanitized",
  "sha256",
  "verified",
]);
const APPROVAL_KEYS = Object.freeze([
  "approvedAt",
  "approverRef",
  "candidateSha",
  "decision",
  "evidenceDigest",
  "expiresAt",
  "nonce",
  "releaseId",
  "role",
  "source",
  "testOnly",
]);
const SIGNATURE_KEYS = Object.freeze([
  "algorithm",
  "keyId",
  "keyVersion",
  "signedDigest",
  "value",
]);
const KEYRING_KEYS = Object.freeze(["keys", "schemaVersion"]);
const KEY_KEYS = Object.freeze([
  "algorithm",
  "keyId",
  "keyVersion",
  "notAfter",
  "notBefore",
  "publicKeyPem",
  "status",
]);
const SERVICE_DEPLOYMENT_KEYS = Object.freeze(["deploymentId", "service"]);
const SERVICE_ID_KEYS = Object.freeze(["service", "serviceId"]);
const ROLLBACK_OWNER_KEYS = Object.freeze(["ref", "role"]);
const PAYMENT_FLAG_KEYS = Object.freeze([
  "PAYMENT_RECONCILE_ENABLED",
  "PUBLIC_CARD_ONLINE",
  "PUBLIC_PIX_ONLINE",
]);
const PAYMENT_ACCOUNT_KEYS = Object.freeze([
  "accountRef",
  "branchRef",
  "cardReady",
  "collectorRef",
  "environment",
  "linked",
]);
const MERCADO_PAGO_CONFIG_KEYS = Object.freeze([
  "accountRef",
  "branchRef",
  "collectorRef",
  "globalReceivingToken",
  "oauthClientSecretState",
  "oauthScope",
  "redirectUri",
  "webhookSecretState",
  "webhookUri",
]);
const PAYMENT_RAIL_KEYS = Object.freeze(["money", "outcomes"]);
const PAYMENT_MONEY_KEYS = Object.freeze([
  "collectorRef",
  "currency",
  "expectedAmountMinor",
  "expectedFeeMinor",
  "expectedRefundMinor",
  "expectedSettlementMinor",
  "observedAmountMinor",
  "observedFeeMinor",
  "observedRefundMinor",
  "observedSettlementMinor",
]);
const PAYMENT_OUTCOME_KEYS = Object.freeze([
  "evidenceRef",
  "evidenceSha256",
  "expectedOutcome",
  "observedOutcome",
  "replayCount",
  "scenario",
]);
const PAYMENT_OPERATIONS_KEYS = Object.freeze([
  "dlq",
  "outbox",
  "reconcileJob",
  "refundIntent",
  "refundJob",
]);
const PAYMENT_OPERATION_PROOF_KEYS = Object.freeze([
  "evidenceRef",
  "evidenceSha256",
  "observedOutcome",
]);
const PAYMENT_OPERATION_OUTCOMES = deepFreeze({
  dlq: "NO_AGED_MONEY_CRITICAL",
  outbox: "DELIVERED",
  reconcileJob: "RESOLVED",
  refundIntent: "COMPLETED",
  refundJob: "COMPLETED",
});
const PAYMENT_CHARGEBACK_KEYS = Object.freeze([
  "alertAcknowledged",
  "closed",
  "evidenceRef",
  "evidenceSha256",
  "providerStateSource",
  "reconciled",
  "runbookExecuted",
  "uiStateObserved",
]);
const MEDIUM_FINDING_KEYS = Object.freeze([
  "acceptance",
  "acceptedAt",
  "expiresAt",
  "findingRef",
  "findingSha256",
  "ownerRef",
]);
const ZAP_MEDIUM_FINDING_KEYS = Object.freeze([
  ...MEDIUM_FINDING_KEYS,
  "runId",
]);
const ZAP_RUN_KEYS = Object.freeze([
  "authenticated",
  "blocking",
  "completedAt",
  "critical",
  "high",
  "id",
  "inventoryDigest",
  "reportRef",
  "reportSha256",
  "targets",
]);
const PENTEST_ATTESTATION_KEYS = Object.freeze([
  "completedAt",
  "ref",
  "sha256",
]);
const PENTEST_REPORT_KEYS = Object.freeze([
  "completedAt",
  "kind",
  "ref",
  "sha256",
]);
const ZAP_RUN_SPECS = deepFreeze([
  { authenticated: false, id: "production-passive" },
  { authenticated: true, id: "staging-authenticated" },
]);
const PENTEST_SCOPE = Object.freeze([
  "tenant-idor",
  "auth-rbac",
  "payments",
  "webhooks",
  "ssrf",
  "websocket",
  "secrets-ci",
  "ai-boundary",
]);
const PIX_PAYMENT_OUTCOMES = deepFreeze([
  {
    expectedOutcome: "CREATED",
    minimumReplayCount: 0,
    scenario: "MINIMUM_ORDER",
  },
  {
    expectedOutcome: "ISSUED",
    minimumReplayCount: 0,
    scenario: "MERCADO_PAGO_QR_ISSUED",
  },
  {
    expectedOutcome: "PAID",
    minimumReplayCount: 0,
    scenario: "EXTERNAL_ACCOUNT_PAYMENT",
  },
  {
    expectedOutcome: "CONFIRMED",
    minimumReplayCount: 0,
    scenario: "SIGNED_WEBHOOK_REQUERY",
  },
  {
    expectedOutcome: "MATCHED",
    minimumReplayCount: 0,
    scenario: "AMOUNT_FEE_SETTLEMENT_DESTINATION",
  },
  {
    expectedOutcome: "NO_DUPLICATE",
    minimumReplayCount: 1,
    scenario: "POST_REPLAY",
  },
  {
    expectedOutcome: "NO_DUPLICATE",
    minimumReplayCount: 1,
    scenario: "WEBHOOK_REPLAY",
  },
  {
    expectedOutcome: "RECONCILED",
    minimumReplayCount: 0,
    scenario: "CONTROLLED_LOST_CALLBACK_RECONCILE",
  },
  {
    expectedOutcome: "REFUNDED",
    minimumReplayCount: 0,
    scenario: "TOTAL_REFUND_INTENT_OUTBOX_JOB",
  },
  {
    expectedOutcome: "NO_DUPLICATE",
    minimumReplayCount: 1,
    scenario: "REFUND_REPLAY",
  },
]);
const CARD_PAYMENT_OUTCOMES = deepFreeze([
  {
    expectedOutcome: "APPROVED",
    minimumReplayCount: 0,
    scenario: "APPROVED_FRICTIONLESS",
  },
  {
    expectedOutcome: "DECLINED",
    minimumReplayCount: 0,
    scenario: "DECLINED",
  },
  {
    expectedOutcome: "RECONCILED",
    minimumReplayCount: 0,
    scenario: "IN_PROCESS_TIMEOUT_RECONCILE",
  },
  {
    expectedOutcome: "NO_DUPLICATE",
    minimumReplayCount: 1,
    scenario: "DOUBLE_CLICK_RETRY",
  },
  {
    expectedOutcome: "APPROVED",
    minimumReplayCount: 0,
    scenario: "THREE_DS_CHALLENGE",
  },
  {
    expectedOutcome: "REFUNDED",
    minimumReplayCount: 0,
    scenario: "TOTAL_REFUND",
  },
  {
    expectedOutcome: "MATCHED",
    minimumReplayCount: 0,
    scenario: "SETTLEMENT_FEE_COLLECTOR",
  },
  {
    expectedOutcome: "CLOSED_RECONCILED",
    minimumReplayCount: 0,
    scenario: "CHARGEBACK_DISPUTE",
  },
  {
    expectedOutcome: "RECOVERED_NO_ORPHAN_OR_DUPLICATE",
    minimumReplayCount: 1,
    scenario: "RETRY_AFTER_5XX_EXTERNAL_REFERENCE",
  },
]);

export const GO_PROMOTION_EVIDENCE_CLAIM_KEYS = deepFreeze({
  "github-ci": ["conclusion", "fullSuite", "headSha", "sameSha"],
  "github-security": [
    "conclusion",
    "fullSuite",
    "headSha",
    "sameSha",
    "skippedJobs",
  ],
  "program-truth": ["deterministic", "digest", "validated"],
  "candidate-manifest": ["blockerCount", "digest", "validated"],
  "railway-production": [
    "capturedAt",
    "captureSha256",
    "deploymentIdsBound",
    "deployments",
    "environmentId",
    "expectedSha",
    "findings",
    "identityPolicySha256",
    "inventoryDigest",
    "previousSuccessfulDeployments",
    "projectId",
    "serviceIds",
    "state",
  ],
  "railway-staging": [
    "capturedAt",
    "captureSha256",
    "deploymentIdsBound",
    "deployments",
    "environmentId",
    "expectedSha",
    "findings",
    "identityPolicySha256",
    "inventoryDigest",
    "previousSuccessfulDeployments",
    "projectId",
    "serviceIds",
    "state",
  ],
  fleet: ["complete", "requiredProcessesHealthy", "sameSha"],
  schema: [
    "compatible",
    "financialFingerprint",
    "migrationCount",
    "migrationHead",
    "schemaFingerprint",
  ],
  config: [
    "captureRef",
    "captureSha256",
    "capturedAt",
    "configFingerprint",
    "environment",
    "mercadoPago",
    "paymentFlags",
    "productionApiDeploymentId",
    "secretsAbsent",
  ],
  backups: ["backups", "rpoHours"],
  restore: [
    "backupId",
    "bindingVerified",
    "ciphertextSha256",
    "constraintsVerified",
    "countsVerified",
    "financialFingerprint",
    "manifestSha256",
    "migrationCount",
    "migrationHead",
    "plaintextResidual",
    "postgresMajor",
    "rpoHours",
    "rtoMinutes",
    "restoreStartedAt",
    "schemaFingerprint",
    "sentinelsVerified",
    "status",
  ],
  smoke: ["allPassed", "sameSha", "surfaces"],
  rollback: [
    "candidateRestored",
    "fullFleet",
    "nMinusOneCompatible",
    "nMinusOneTargets",
    "owner",
    "rtoMinutes",
    "schemaCompatible",
  ],
  "tenant-enforce": [
    "controlLeak",
    "databaseIntact",
    "fleetComplete",
    "mode",
    "observedHours",
    "sameSha",
    "scopeHash",
    "selectedBlocked",
  ],
  "payments-live": [
    "account",
    "card",
    "chargeback",
    "configFingerprint",
    "environment",
    "evidenceRef",
    "evidenceSha256",
    "operations",
    "pix",
    "productionApiDeploymentId",
  ],
  jobs: ["outbox", "reconcile", "refund", "sameSha", "schedulers", "workers"],
  dlq: [
    "agedCritical",
    "controlledCaseResolved",
    "moneyAutoDiscard",
    "redriveAuthorized",
  ],
  zap: ["medium", "mediumFindings", "runs", "validatedAt"],
  pentest: [
    "assessorRef",
    "independenceAttestation",
    "independent",
    "medium",
    "mediumFindings",
    "openCritical",
    "openHigh",
    "productionInventoryDigest",
    "reports",
    "scope",
    "validatedAt",
    "validUntil",
  ],
  lgpd: [
    "dataInventory",
    "dpaApproved",
    "dsrDrill",
    "lawfulBases",
    "legalApproved",
    "legalHoldDrill",
    "purgeDrill",
    "retentionApproved",
  ],
  browser: [
    "android",
    "keyboardOnly",
    "matrixPassed",
    "menuOnlinePayments",
    "nvda",
    "safariIos",
    "voiceOver",
  ],
  devices: [
    "androidBasic",
    "network4g",
    "realDevices",
    "safariIos",
    "supportedMatrixPassed",
  ],
  field: [
    "completionPercent",
    "errorEmptyComprehensionPercent",
    "financialErrors",
    "flows",
    "impossibleTasks",
    "participants",
    "privacyErrors",
  ],
  alerts: [
    "acknowledged",
    "delivered",
    "drills",
    "escalated",
    "primaryAndBackup",
    "recovery",
    "slaMet",
  ],
  training: [
    "emergencyChannelUnderstood",
    "killSwitchesUnderstood",
    "operatorTrained",
  ],
  support: [
    "backupAssigned",
    "channelReady",
    "onCallReady",
    "ownerAssigned",
    "slaDefined",
  ],
});

export class GoPromotionReceiptError extends Error {
  constructor(code, problems) {
    super(`${code}: ${problems.join("; ")}`);
    this.name = "GoPromotionReceiptError";
    this.code = code;
    this.problems = Object.freeze([...problems]);
  }
}

export function canonicalJson(value) {
  return canonicalValue(value, new Set(), "$root");
}

export function canonicalSha256(value) {
  return `sha256:${createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}

export function goPromotionDraftProblems(draft, options = {}) {
  return payloadProblems(draft, options, { signed: false });
}

export function goPromotionReceiptProblems(receipt, options = {}) {
  const problems = payloadProblems(receipt, options, { signed: true });
  validateSignature(receipt, options, problems);
  return uniqueProblems(problems);
}

export function assertValidGoPromotionDraft(draft, options = {}) {
  const problems = goPromotionDraftProblems(draft, options);
  if (problems.length > 0) {
    throw new GoPromotionReceiptError("GO_PROMOTION_DRAFT_INVALID", problems);
  }
  return draft;
}

export function assertValidGoPromotionReceipt(receipt, options = {}) {
  const problems = goPromotionReceiptProblems(receipt, options);
  if (problems.length > 0) {
    throw new GoPromotionReceiptError("GO_PROMOTION_RECEIPT_INVALID", problems);
  }
  return receipt;
}

export async function signGoPromotionReceiptWithSigner(draft, options = {}) {
  if (Object.prototype.hasOwnProperty.call(options, "privateKey")) {
    throw new GoPromotionReceiptError(
      "GO_PROMOTION_RECEIPT_SIGNER_PRIVATE_MATERIAL_FORBIDDEN",
      ["sign.privateKey:NON_EXPORTABLE_SIGNER_REQUIRED"],
    );
  }
  const receiptSigner = assertNonExportableReceiptSigner(options.receiptSigner);
  assertValidGoPromotionDraft(draft, options);
  const key = selectedSigningKey(options, draft.issuedAt, draft.expiresAt);
  const evidenceDigest = canonicalSha256(draft.evidence);
  const payload = {
    ...cloneJson(draft),
    decision: "GO",
    evidenceDigest,
    promotionEligible: true,
  };
  const signedDigest = canonicalSha256(payload);
  const signingRequest = deepFreeze({
    algorithm: "Ed25519",
    keyId: key.keyId,
    keyVersion: key.keyVersion,
    payloadBase64: Buffer.from(canonicalJson(payload), "utf8").toString(
      "base64",
    ),
    signedDigest,
  });
  let pendingSignature;
  try {
    pendingSignature = receiptSigner.sign(signingRequest);
  } catch {
    throw new GoPromotionReceiptError(
      "GO_PROMOTION_RECEIPT_SIGNER_SYNC_FAILURE",
      ["receiptSigner.sign:SYNCHRONOUS_THROW_FORBIDDEN"],
    );
  }
  if (!(pendingSignature instanceof Promise)) {
    throw new GoPromotionReceiptError("GO_PROMOTION_RECEIPT_SIGNER_NOT_ASYNC", [
      "receiptSigner.sign:PROMISE_REQUIRED",
    ]);
  }

  let signature;
  try {
    signature = await pendingSignature;
  } catch {
    throw new GoPromotionReceiptError("GO_PROMOTION_RECEIPT_SIGNER_FAILED", [
      "receiptSigner.sign:PROMISE_REJECTED",
    ]);
  }
  const signerProblems = receiptSignerResponseProblems(signature, {
    key,
    signedDigest,
  });
  if (signerProblems.length > 0) {
    throw new GoPromotionReceiptError(
      "GO_PROMOTION_RECEIPT_SIGNER_RESPONSE_INVALID",
      signerProblems,
    );
  }
  const receipt = {
    ...payload,
    signature: cloneJson(signature),
  };

  try {
    const verification = verifyGoPromotionReceipt(receipt, options);
    if (!verification.valid) {
      throw new GoPromotionReceiptError(
        "GO_PROMOTION_IMMEDIATE_VERIFY_FAILED",
        ["IMMEDIATE_VERIFY_DID_NOT_RETURN_VALID"],
      );
    }
  } catch (error) {
    if (
      error instanceof GoPromotionReceiptError &&
      error.code === "GO_PROMOTION_IMMEDIATE_VERIFY_FAILED"
    ) {
      throw error;
    }
    throw new GoPromotionReceiptError("GO_PROMOTION_IMMEDIATE_VERIFY_FAILED", [
      errorCode(error),
      ...(Array.isArray(error?.problems) ? error.problems : []),
    ]);
  }
  return deepFreeze(cloneJson(receipt));
}

// Synthetic test utility only. Operational code must use the asynchronous,
// sign-only receiptSigner interface above and must never receive private key
// material in this process.
export function signGoPromotionReceiptForTest(draft, options = {}) {
  if (options.allowTestOnlyPrivateKey !== true) {
    throw new GoPromotionReceiptError(
      "GO_PROMOTION_TEST_ONLY_PRIVATE_KEY_NOT_AUTHORIZED",
      ["sign.allowTestOnlyPrivateKey:EXPECTED_TRUE"],
    );
  }
  assertValidGoPromotionDraft(draft, options);
  const key = selectedSigningKey(options, draft.issuedAt, draft.expiresAt);
  const privateKey = parseEd25519PrivateKey(options.privateKey);
  const evidenceDigest = canonicalSha256(draft.evidence);
  const payload = {
    ...cloneJson(draft),
    decision: "GO",
    evidenceDigest,
    promotionEligible: true,
  };
  const signedDigest = canonicalSha256(payload);
  const value = cryptoSign(
    null,
    Buffer.from(canonicalJson(payload)),
    privateKey,
  ).toString("base64");
  const receipt = {
    ...payload,
    signature: {
      algorithm: "Ed25519",
      keyId: key.keyId,
      keyVersion: key.keyVersion,
      signedDigest,
      value,
    },
  };

  verifyGoPromotionReceipt(receipt, options);
  return deepFreeze(cloneJson(receipt));
}

export function goPromotionApprovalEvidenceDigest(evidence) {
  if (!Array.isArray(evidence)) {
    throw new GoPromotionReceiptError("GO_PROMOTION_EVIDENCE_INVALID", [
      "APPROVAL_EVIDENCE_ARRAY_REQUIRED",
    ]);
  }
  const projection = cloneJson(evidence);
  for (const entry of projection) {
    if (
      entry?.category !== "railway-production" &&
      entry?.category !== "railway-staging"
    ) {
      continue;
    }
    delete entry.claims?.capturedAt;
    delete entry.claims?.captureSha256;
    entry.issuedAt = entry.expiresAt;
    entry.source.sha256 = entry.claims.inventoryDigest;
    entry.source.ref = `railway-state:${entry.category}/${entry.candidateSha}/${entry.claims.inventoryDigest.slice("sha256:".length)}`;
  }
  return canonicalSha256(projection);
}

export function verifyGoPromotionReceipt(receipt, options = {}) {
  assertValidGoPromotionReceipt(receipt, options);
  return deepFreeze({
    valid: true,
    candidateSha: receipt.candidateSha,
    decision: receipt.decision,
    evidenceDigest: receipt.evidenceDigest,
    expiresAt: receipt.expiresAt,
    keyId: receipt.signature.keyId,
    keyVersion: receipt.signature.keyVersion,
    promotionEligible: receipt.promotionEligible,
    requestRef: receipt.requestRef,
    requestSha256: receipt.requestSha256,
    releaseId: receipt.releaseId,
    repository: receipt.repository,
    signedDigest: receipt.signature.signedDigest,
  });
}

function payloadProblems(value, options, { signed }) {
  const problems = [];
  exactKeys(
    value,
    signed ? TOP_RECEIPT_KEYS : TOP_DRAFT_KEYS,
    "receipt",
    problems,
  );
  if (!plainObject(value)) return uniqueProblems(problems);

  expectedIdentityProblems(options, problems);
  if (value.schemaVersion !== GO_PROMOTION_RECEIPT_SCHEMA_VERSION) {
    problems.push(
      `receipt.schemaVersion:EXPECTED_${GO_PROMOTION_RECEIPT_SCHEMA_VERSION}`,
    );
  }
  if (value.kind !== GO_PROMOTION_RECEIPT_KIND)
    problems.push("receipt.kind:INVALID");
  if (!SAFE_REPOSITORY.test(value.repository ?? "")) {
    problems.push("receipt.repository:INVALID");
  }
  if (!SAFE_RELEASE.test(value.releaseId ?? "")) {
    problems.push("receipt.releaseId:INVALID");
  }
  if (!FULL_SHA.test(value.candidateSha ?? "")) {
    problems.push("receipt.candidateSha:INVALID");
  }
  if (value.repository !== options.expectedRepository) {
    problems.push("receipt.repository:EXPECTED_MISMATCH");
  }
  if (value.releaseId !== options.expectedReleaseId) {
    problems.push("receipt.releaseId:EXPECTED_MISMATCH");
  }
  if (value.candidateSha !== options.expectedCandidateSha) {
    problems.push("receipt.candidateSha:EXPECTED_MISMATCH");
  }
  const requestRefMatch = REQUEST_REF.exec(value.requestRef ?? "");
  if (requestRefMatch === null) {
    problems.push("receipt.requestRef:INVALID");
  }
  if (!SHA256.test(value.requestSha256 ?? "")) {
    problems.push("receipt.requestSha256:INVALID");
  }
  if (
    requestRefMatch !== null &&
    (requestRefMatch[1] !== value.candidateSha ||
      `sha256:${requestRefMatch[2]}` !== value.requestSha256)
  ) {
    problems.push("receipt.requestRef:CONTENT_ADDRESS_MISMATCH");
  }
  if (value.requestRef !== options.expectedRequestRef) {
    problems.push("receipt.requestRef:EXPECTED_MISMATCH");
  }
  if (value.requestSha256 !== options.expectedRequestSha256) {
    problems.push("receipt.requestSha256:EXPECTED_MISMATCH");
  }
  if (!SAFE_NONCE.test(value.nonce ?? ""))
    problems.push("receipt.nonce:INVALID");
  if (value.testOnly !== false) problems.push("receipt.testOnly:MUST_BE_FALSE");
  if (!Array.isArray(value.blockers) || value.blockers.length !== 0) {
    problems.push("receipt.blockers:MUST_BE_EMPTY");
  }

  const now = optionNow(options, problems);
  const receiptWindow = validateWindow(
    value.issuedAt,
    value.expiresAt,
    {
      maxAgeMs: optionDuration(
        options.maxReceiptAgeMs,
        GO_PROMOTION_MAX_RECEIPT_AGE_MS,
        "maxReceiptAgeMs",
        problems,
      ),
      maxFutureSkewMs: optionDuration(
        options.maxFutureSkewMs,
        GO_PROMOTION_MAX_FUTURE_SKEW_MS,
        "maxFutureSkewMs",
        problems,
      ),
      now,
    },
    "receipt",
    problems,
  );

  const evidenceDigest = validateEvidence(
    value,
    options,
    receiptWindow,
    problems,
  );
  let approvalEvidenceDigest = null;
  try {
    approvalEvidenceDigest = goPromotionApprovalEvidenceDigest(value.evidence);
  } catch {
    problems.push("receipt.approvalEvidenceDigest:PROJECTION_INVALID");
  }
  if (value.approvalEvidenceDigest !== approvalEvidenceDigest) {
    problems.push("receipt.approvalEvidenceDigest:MISMATCH");
  }
  validateApprovals(
    value,
    options,
    receiptWindow,
    approvalEvidenceDigest,
    problems,
  );
  validateNoDuplicateSourcesOrNonces(value, problems);
  scanForUnsafeEvidence(value, "receipt", problems);

  if (signed) {
    if (value.decision !== "GO") problems.push("receipt.decision:EXPECTED_GO");
    if (value.promotionEligible !== true) {
      problems.push("receipt.promotionEligible:EXPECTED_TRUE");
    }
    if (value.evidenceDigest !== evidenceDigest) {
      problems.push("receipt.evidenceDigest:MISMATCH");
    }
  }

  try {
    canonicalJson(value);
  } catch (error) {
    problems.push(`receipt:NON_CANONICAL:${errorCode(error)}`);
  }
  return uniqueProblems(problems);
}

function validateEvidence(receipt, options, receiptWindow, problems) {
  if (!Array.isArray(receipt.evidence)) {
    problems.push("receipt.evidence:ARRAY_REQUIRED");
    return null;
  }
  const actualCategories = receipt.evidence.map((entry) => entry?.category);
  if (
    canonicalComparable(actualCategories) !==
    canonicalComparable(GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES)
  ) {
    problems.push("receipt.evidence:REQUIRED_CATEGORIES_OR_ORDER_MISMATCH");
  }

  const maxEvidenceAgeMs = optionDuration(
    options.maxEvidenceAgeMs,
    GO_PROMOTION_MAX_EVIDENCE_AGE_MS,
    "maxEvidenceAgeMs",
    problems,
  );
  const maxFutureSkewMs = optionDuration(
    options.maxFutureSkewMs,
    GO_PROMOTION_MAX_FUTURE_SKEW_MS,
    "maxFutureSkewMs",
    problems,
  );
  const now = optionNow(options, problems);

  for (let index = 0; index < receipt.evidence.length; index += 1) {
    const evidence = receipt.evidence[index];
    const path = `receipt.evidence[${index}]`;
    exactKeys(evidence, EVIDENCE_KEYS, path, problems);
    if (!plainObject(evidence)) continue;
    if (
      evidence.category !== GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES[index]
    ) {
      problems.push(`${path}.category:UNEXPECTED`);
    }
    if (evidence.status !== "PASS")
      problems.push(`${path}.status:EXPECTED_PASS`);
    if (evidence.testOnly !== false)
      problems.push(`${path}.testOnly:MUST_BE_FALSE`);
    if (evidence.repository !== receipt.repository) {
      problems.push(`${path}.repository:MIXED_REPOSITORY`);
    }
    if (evidence.releaseId !== receipt.releaseId) {
      problems.push(`${path}.releaseId:MIXED_RELEASE`);
    }
    if (evidence.candidateSha !== receipt.candidateSha) {
      problems.push(`${path}.candidateSha:MIXED_SHA`);
    }
    if (!SAFE_NONCE.test(evidence.nonce ?? "")) {
      problems.push(`${path}.nonce:INVALID`);
    }
    const window = validateWindow(
      evidence.issuedAt,
      evidence.expiresAt,
      { maxAgeMs: maxEvidenceAgeMs, maxFutureSkewMs, now },
      path,
      problems,
    );
    if (
      window &&
      receiptWindow &&
      (window.issuedAt > receiptWindow.issuedAt + maxFutureSkewMs ||
        window.expiresAt < receiptWindow.expiresAt)
    ) {
      problems.push(`${path}:NOT_VALID_FOR_RECEIPT_WINDOW`);
    }
    validateSource(evidence.source, `${path}.source`, problems);
    validateClaims(
      evidence.category,
      evidence.claims,
      receipt,
      path,
      problems,
      evidence,
    );
  }

  validateCrossCategoryClaims(receipt.evidence, receipt.issuedAt, problems);

  try {
    return canonicalSha256(receipt.evidence);
  } catch {
    return null;
  }
}

function validateCrossCategoryClaims(evidence, receiptIssuedAt, problems) {
  const evidenceByCategory = new Map(
    evidence
      .filter((entry) => plainObject(entry) && plainObject(entry.claims))
      .map((entry) => [entry.category, entry]),
  );
  const byCategory = new Map(
    [...evidenceByCategory].map(([category, entry]) => [
      category,
      entry.claims,
    ]),
  );
  const schema = byCategory.get("schema");
  const restore = byCategory.get("restore");
  if (schema && restore) {
    for (const field of [
      "migrationCount",
      "migrationHead",
      "schemaFingerprint",
      "financialFingerprint",
    ]) {
      if (restore[field] !== schema[field]) {
        problems.push(
          `receipt.evidence.restore.claims.${field}:SCHEMA_EVIDENCE_MISMATCH`,
        );
      }
    }
  }

  validateBackupRecoveryBindings(
    evidenceByCategory.get("backups"),
    evidenceByCategory.get("restore"),
    receiptIssuedAt,
    problems,
  );

  const production = deploymentIdsByService(
    byCategory.get("railway-production")?.deployments,
  );
  const staging = deploymentIdsByService(
    byCategory.get("railway-staging")?.deployments,
  );
  for (const service of GO_PROMOTION_RAILWAY_RELEASE_SERVICES) {
    if (
      production.has(service) &&
      staging.has(service) &&
      production.get(service) === staging.get(service)
    ) {
      problems.push(
        `receipt.evidence.railway-staging.claims.deployments.${service}:CROSS_ENVIRONMENT_DEPLOYMENT_ID_REUSED`,
      );
    }
  }

  const rollbackTargets = deploymentIdsByService(
    byCategory.get("rollback")?.nMinusOneTargets,
  );
  const previousSuccessful = deploymentIdsByService(
    byCategory.get("railway-production")?.previousSuccessfulDeployments,
  );
  for (const service of GO_PROMOTION_ROLLBACK_SERVICES) {
    if (
      production.has(service) &&
      rollbackTargets.has(service) &&
      production.get(service) === rollbackTargets.get(service)
    ) {
      problems.push(
        `receipt.evidence.rollback.claims.nMinusOneTargets.${service}:CURRENT_DEPLOYMENT_IS_NOT_N_MINUS_ONE`,
      );
    }
    if (
      rollbackTargets.has(service) &&
      previousSuccessful.has(service) &&
      rollbackTargets.get(service) !== previousSuccessful.get(service)
    ) {
      problems.push(
        `receipt.evidence.rollback.claims.nMinusOneTargets.${service}:NOT_AUTHENTICATED_PREVIOUS_SUCCESSFUL_DEPLOYMENT`,
      );
    }
  }

  const productionRailway = byCategory.get("railway-production");
  const stagingRailway = byCategory.get("railway-staging");
  if (
    productionRailway?.projectId &&
    stagingRailway?.projectId &&
    productionRailway.projectId !== stagingRailway.projectId
  ) {
    problems.push(
      "receipt.evidence.railway-staging.claims.projectId:PROJECT_ID_MISMATCH",
    );
  }
  if (
    productionRailway?.identityPolicySha256 &&
    stagingRailway?.identityPolicySha256 &&
    productionRailway.identityPolicySha256 !==
      stagingRailway.identityPolicySha256
  ) {
    problems.push(
      "receipt.evidence.railway-staging.claims.identityPolicySha256:IDENTITY_POLICY_MISMATCH",
    );
  }
  if (
    productionRailway?.environmentId &&
    stagingRailway?.environmentId &&
    productionRailway.environmentId === stagingRailway.environmentId
  ) {
    problems.push(
      "receipt.evidence.railway-staging.claims.environmentId:ENVIRONMENT_ID_REUSED",
    );
  }
  const productionServiceIds = serviceIdsByService(
    productionRailway?.serviceIds,
  );
  const stagingServiceIds = serviceIdsByService(stagingRailway?.serviceIds);
  for (const service of GO_PROMOTION_RAILWAY_RELEASE_SERVICES) {
    if (
      productionServiceIds.has(service) &&
      stagingServiceIds.has(service) &&
      productionServiceIds.get(service) !== stagingServiceIds.get(service)
    ) {
      problems.push(
        `receipt.evidence.railway-staging.claims.serviceIds.${service}:SERVICE_ID_MISMATCH`,
      );
    }
  }
  const productionApiDeploymentId = production.get("api");
  const config = byCategory.get("config");
  const payments = byCategory.get("payments-live");
  const configApiDeploymentId = config?.productionApiDeploymentId;
  const paymentsApiDeploymentId = payments?.productionApiDeploymentId;
  if (
    productionApiDeploymentId &&
    configApiDeploymentId &&
    productionApiDeploymentId !== configApiDeploymentId
  ) {
    problems.push(
      "receipt.evidence.config.claims.productionApiDeploymentId:RAILWAY_PRODUCTION_API_MISMATCH",
    );
  }
  if (
    productionApiDeploymentId &&
    paymentsApiDeploymentId &&
    productionApiDeploymentId !== paymentsApiDeploymentId
  ) {
    problems.push(
      "receipt.evidence.payments-live.claims.productionApiDeploymentId:RAILWAY_PRODUCTION_API_MISMATCH",
    );
  }
  if (
    config?.configFingerprint &&
    payments?.configFingerprint &&
    config.configFingerprint !== payments.configFingerprint
  ) {
    problems.push(
      "receipt.evidence.payments-live.claims.configFingerprint:CONFIG_EVIDENCE_MISMATCH",
    );
  }
  const configuredAccount = config?.mercadoPago;
  const observedAccount = payments?.account;
  if (plainObject(configuredAccount) && plainObject(observedAccount)) {
    for (const field of ["accountRef", "branchRef", "collectorRef"]) {
      if (configuredAccount[field] !== observedAccount[field]) {
        problems.push(
          `receipt.evidence.payments-live.claims.account.${field}:CONFIG_ACCOUNT_MISMATCH`,
        );
      }
    }
  }

  const zap = byCategory.get("zap");
  if (Array.isArray(zap?.runs)) {
    const productionZap = zap.runs.find(
      (run) => run?.id === "production-passive",
    );
    const stagingZap = zap.runs.find(
      (run) => run?.id === "staging-authenticated",
    );
    if (
      productionZap?.inventoryDigest &&
      productionRailway?.inventoryDigest &&
      productionZap.inventoryDigest !== productionRailway.inventoryDigest
    ) {
      problems.push(
        "receipt.evidence.zap.claims.runs.production-passive.inventoryDigest:RAILWAY_PRODUCTION_INVENTORY_MISMATCH",
      );
    }
    if (
      stagingZap?.inventoryDigest &&
      stagingRailway?.inventoryDigest &&
      stagingZap.inventoryDigest !== stagingRailway.inventoryDigest
    ) {
      problems.push(
        "receipt.evidence.zap.claims.runs.staging-authenticated.inventoryDigest:RAILWAY_STAGING_INVENTORY_MISMATCH",
      );
    }
  }
  const pentestInventory = byCategory.get("pentest")?.productionInventoryDigest;
  if (
    pentestInventory &&
    productionRailway?.inventoryDigest &&
    pentestInventory !== productionRailway.inventoryDigest
  ) {
    problems.push(
      "receipt.evidence.pentest.claims.productionInventoryDigest:RAILWAY_PRODUCTION_INVENTORY_MISMATCH",
    );
  }
}

function validateApprovals(
  receipt,
  options,
  receiptWindow,
  evidenceDigest,
  problems,
) {
  if (!Array.isArray(receipt.approvals)) {
    problems.push("receipt.approvals:ARRAY_REQUIRED");
    return;
  }
  const roles = receipt.approvals.map((approval) => approval?.role);
  if (
    canonicalComparable(roles) !==
    canonicalComparable(GO_PROMOTION_REQUIRED_APPROVAL_ROLES)
  ) {
    problems.push("receipt.approvals:REQUIRED_ROLES_OR_ORDER_MISMATCH");
  }
  const now = optionNow(options, problems);
  const maxEvidenceAgeMs = optionDuration(
    options.maxEvidenceAgeMs,
    GO_PROMOTION_MAX_EVIDENCE_AGE_MS,
    "maxEvidenceAgeMs",
    problems,
  );
  const maxFutureSkewMs = optionDuration(
    options.maxFutureSkewMs,
    GO_PROMOTION_MAX_FUTURE_SKEW_MS,
    "maxFutureSkewMs",
    problems,
  );
  const latestEvidenceIssuedAt = Math.max(
    ...(Array.isArray(receipt.evidence) ? receipt.evidence : [])
      .map((entry) => instant(entry?.issuedAt))
      .filter((entry) => entry !== null),
    Number.NEGATIVE_INFINITY,
  );

  for (let index = 0; index < receipt.approvals.length; index += 1) {
    const approval = receipt.approvals[index];
    const path = `receipt.approvals[${index}]`;
    exactKeys(approval, APPROVAL_KEYS, path, problems);
    if (!plainObject(approval)) continue;
    if (approval.role !== GO_PROMOTION_REQUIRED_APPROVAL_ROLES[index]) {
      problems.push(`${path}.role:UNEXPECTED`);
    }
    if (!IMMUTABLE_REF.test(approval.approverRef ?? "")) {
      problems.push(`${path}.approverRef:INVALID`);
    }
    if (approval.decision !== "APPROVE") {
      problems.push(`${path}.decision:EXPECTED_APPROVE`);
    }
    if (approval.testOnly !== false)
      problems.push(`${path}.testOnly:MUST_BE_FALSE`);
    if (approval.releaseId !== receipt.releaseId) {
      problems.push(`${path}.releaseId:MIXED_RELEASE`);
    }
    if (approval.candidateSha !== receipt.candidateSha) {
      problems.push(`${path}.candidateSha:MIXED_SHA`);
    }
    if (approval.evidenceDigest !== evidenceDigest) {
      problems.push(`${path}.evidenceDigest:MISMATCH`);
    }
    if (!SAFE_NONCE.test(approval.nonce ?? "")) {
      problems.push(`${path}.nonce:INVALID`);
    }
    const window = validateWindow(
      approval.approvedAt,
      approval.expiresAt,
      { maxAgeMs: maxEvidenceAgeMs, maxFutureSkewMs, now },
      path,
      problems,
    );
    if (
      window &&
      receiptWindow &&
      (window.issuedAt > receiptWindow.issuedAt + maxFutureSkewMs ||
        window.expiresAt < receiptWindow.expiresAt)
    ) {
      problems.push(`${path}:NOT_VALID_FOR_RECEIPT_WINDOW`);
    }
    if (window && window.issuedAt < latestEvidenceIssuedAt) {
      problems.push(`${path}.approvedAt:PREDATES_EVIDENCE`);
    }
    validateSource(approval.source, `${path}.source`, problems);
  }
}

function validateSource(source, path, problems) {
  exactKeys(source, SOURCE_KEYS, path, problems);
  if (!plainObject(source)) return;
  if (source.authenticated !== true)
    problems.push(`${path}.authenticated:EXPECTED_TRUE`);
  if (source.immutable !== true)
    problems.push(`${path}.immutable:EXPECTED_TRUE`);
  if (source.sanitized !== true)
    problems.push(`${path}.sanitized:EXPECTED_TRUE`);
  if (source.verified !== true) problems.push(`${path}.verified:EXPECTED_TRUE`);
  if (!IMMUTABLE_REF.test(source.ref ?? ""))
    problems.push(`${path}.ref:INVALID`);
  if (!SHA256.test(source.sha256 ?? ""))
    problems.push(`${path}.sha256:INVALID`);
}

function validateClaims(
  category,
  claims,
  receipt,
  evidencePath,
  problems,
  evidence,
) {
  const path = `${evidencePath}.claims`;
  const expectedKeys = GO_PROMOTION_EVIDENCE_CLAIM_KEYS[category];
  if (!expectedKeys) {
    problems.push(`${path}:UNKNOWN_CATEGORY`);
    return;
  }
  exactKeys(claims, expectedKeys, path, problems);
  if (!plainObject(claims)) return;
  const fail = (field, code = "INVALID") =>
    problems.push(`${path}.${field}:${code}`);
  const trueFields = (fields) => {
    for (const field of fields)
      if (claims[field] !== true) fail(field, "EXPECTED_TRUE");
  };
  const zeroFields = (fields) => {
    for (const field of fields)
      if (claims[field] !== 0) fail(field, "EXPECTED_ZERO");
  };

  switch (category) {
    case "github-ci":
      if (claims.conclusion !== "success")
        fail("conclusion", "EXPECTED_SUCCESS");
      trueFields(["fullSuite", "sameSha"]);
      if (claims.headSha !== receipt.candidateSha) fail("headSha", "CROSS_SHA");
      break;
    case "github-security":
      if (claims.conclusion !== "success")
        fail("conclusion", "EXPECTED_SUCCESS");
      trueFields(["fullSuite", "sameSha"]);
      zeroFields(["skippedJobs"]);
      if (claims.headSha !== receipt.candidateSha) fail("headSha", "CROSS_SHA");
      break;
    case "program-truth":
      trueFields(["deterministic", "validated"]);
      requireSha256(claims.digest, path, "digest", problems);
      break;
    case "candidate-manifest":
      trueFields(["validated"]);
      zeroFields(["blockerCount"]);
      requireSha256(claims.digest, path, "digest", problems);
      break;
    case "railway-production":
    case "railway-staging":
      if (claims.state !== "AUTHENTICATED_COMPLETE") {
        fail("state", "EXPECTED_AUTHENTICATED_COMPLETE");
      }
      zeroFields(["findings"]);
      trueFields(["deploymentIdsBound"]);
      if (claims.expectedSha !== receipt.candidateSha)
        fail("expectedSha", "CROSS_SHA");
      if (instant(claims.capturedAt) === null) {
        fail("capturedAt", "ISO_UTC_REQUIRED");
      }
      if (claims.capturedAt !== evidence?.issuedAt) {
        fail("capturedAt", "EVIDENCE_ISSUED_AT_MISMATCH");
      }
      requireSha256(claims.captureSha256, path, "captureSha256", problems);
      if (claims.captureSha256 !== evidence?.source?.sha256) {
        fail("captureSha256", "SOURCE_DIGEST_MISMATCH");
      }
      requireSha256(claims.inventoryDigest, path, "inventoryDigest", problems);
      requireSha256(
        claims.identityPolicySha256,
        path,
        "identityPolicySha256",
        problems,
      );
      requireLowercaseUuid(claims.projectId, path, "projectId", problems);
      requireLowercaseUuid(
        claims.environmentId,
        path,
        "environmentId",
        problems,
      );
      validateServiceDeployments(
        claims.deployments,
        GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
        `${path}.deployments`,
        problems,
      );
      validateServiceIds(
        claims.serviceIds,
        GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
        `${path}.serviceIds`,
        problems,
      );
      validateServiceDeployments(
        claims.previousSuccessfulDeployments,
        GO_PROMOTION_ROLLBACK_SERVICES,
        `${path}.previousSuccessfulDeployments`,
        problems,
      );
      break;
    case "fleet":
      trueFields(["complete", "requiredProcessesHealthy", "sameSha"]);
      break;
    case "schema":
      trueFields(["compatible"]);
      requirePositiveInteger(
        claims.migrationCount,
        path,
        "migrationCount",
        problems,
      );
      requireSafeId(claims.migrationHead, path, "migrationHead", problems);
      requireFingerprint(
        claims.schemaFingerprint,
        path,
        "schemaFingerprint",
        problems,
      );
      requireFingerprint(
        claims.financialFingerprint,
        path,
        "financialFingerprint",
        problems,
      );
      break;
    case "config":
      trueFields(["secretsAbsent"]);
      if (claims.environment !== "production") {
        fail("environment", "EXPECTED_PRODUCTION");
      }
      requireFingerprint(
        claims.configFingerprint,
        path,
        "configFingerprint",
        problems,
      );
      requireSha256(claims.captureSha256, path, "captureSha256", problems);
      requireImmutableRef(claims.captureRef, path, "captureRef", problems);
      if (instant(claims.capturedAt) === null) {
        fail("capturedAt", "ISO_UTC_REQUIRED");
      }
      if (claims.capturedAt !== evidence?.issuedAt) {
        fail("capturedAt", "EVIDENCE_ISSUED_AT_MISMATCH");
      }
      requireLowercaseUuid(
        claims.productionApiDeploymentId,
        path,
        "productionApiDeploymentId",
        problems,
      );
      validatePaymentFlags(
        claims.paymentFlags,
        `${path}.paymentFlags`,
        problems,
      );
      validateMercadoPagoConfig(
        claims.mercadoPago,
        `${path}.mercadoPago`,
        problems,
      );
      break;
    case "backups":
      validateBackups(claims, path, problems);
      break;
    case "restore":
      if (claims.status !== "VERIFIED") fail("status", "EXPECTED_VERIFIED");
      if (claims.postgresMajor !== 18) fail("postgresMajor", "EXPECTED_18");
      requireAtMost(claims.rpoHours, 24, path, "rpoHours", problems);
      requireAtMost(claims.rtoMinutes, 60, path, "rtoMinutes", problems);
      requireSafeId(claims.backupId, path, "backupId", problems);
      requireSha256(claims.manifestSha256, path, "manifestSha256", problems);
      requireSha256(
        claims.ciphertextSha256,
        path,
        "ciphertextSha256",
        problems,
      );
      if (instant(claims.restoreStartedAt) === null) {
        fail("restoreStartedAt", "ISO_UTC_REQUIRED");
      }
      requirePositiveInteger(
        claims.migrationCount,
        path,
        "migrationCount",
        problems,
      );
      requireSafeId(claims.migrationHead, path, "migrationHead", problems);
      requireFingerprint(
        claims.schemaFingerprint,
        path,
        "schemaFingerprint",
        problems,
      );
      requireFingerprint(
        claims.financialFingerprint,
        path,
        "financialFingerprint",
        problems,
      );
      trueFields([
        "bindingVerified",
        "constraintsVerified",
        "countsVerified",
        "sentinelsVerified",
      ]);
      if (claims.plaintextResidual !== false)
        fail("plaintextResidual", "EXPECTED_FALSE");
      break;
    case "smoke":
      trueFields(["allPassed", "sameSha"]);
      if (
        canonicalComparable(claims.surfaces) !==
        canonicalComparable([
          "admin",
          "api",
          "browser",
          "fleet",
          "menu",
          "synthetic",
        ])
      ) {
        fail("surfaces", "REQUIRED_SURFACES_MISMATCH");
      }
      break;
    case "rollback":
      requireAtMost(claims.rtoMinutes, 60, path, "rtoMinutes", problems);
      trueFields([
        "candidateRestored",
        "fullFleet",
        "nMinusOneCompatible",
        "schemaCompatible",
      ]);
      validateRollbackOwner(claims.owner, `${path}.owner`, problems);
      validateServiceDeployments(
        claims.nMinusOneTargets,
        GO_PROMOTION_ROLLBACK_SERVICES,
        `${path}.nMinusOneTargets`,
        problems,
      );
      break;
    case "tenant-enforce":
      if (claims.mode !== "enforce") fail("mode", "EXPECTED_ENFORCE");
      if (claims.controlLeak !== false) fail("controlLeak", "EXPECTED_FALSE");
      if (!finiteNumber(claims.observedHours) || claims.observedHours < 24) {
        fail("observedHours", "MINIMUM_24");
      }
      trueFields([
        "databaseIntact",
        "fleetComplete",
        "sameSha",
        "selectedBlocked",
      ]);
      requireFingerprint(claims.scopeHash, path, "scopeHash", problems);
      break;
    case "payments-live":
      validatePaymentsLive(claims, path, problems);
      break;
    case "jobs":
      trueFields([
        "outbox",
        "reconcile",
        "refund",
        "sameSha",
        "schedulers",
        "workers",
      ]);
      break;
    case "dlq":
      trueFields(["controlledCaseResolved", "redriveAuthorized"]);
      zeroFields(["agedCritical"]);
      if (claims.moneyAutoDiscard !== false)
        fail("moneyAutoDiscard", "EXPECTED_FALSE");
      break;
    case "zap":
      validateZapClaims(claims, path, receipt, evidence, problems);
      break;
    case "pentest":
      validatePentestClaims(claims, path, receipt, evidence, problems);
      break;
    case "lgpd":
      trueFields([
        "dataInventory",
        "dpaApproved",
        "dsrDrill",
        "lawfulBases",
        "legalApproved",
        "legalHoldDrill",
        "purgeDrill",
        "retentionApproved",
      ]);
      break;
    case "browser":
      trueFields([
        "android",
        "keyboardOnly",
        "matrixPassed",
        "menuOnlinePayments",
        "nvda",
        "safariIos",
        "voiceOver",
      ]);
      break;
    case "devices":
      trueFields([
        "androidBasic",
        "network4g",
        "realDevices",
        "safariIos",
        "supportedMatrixPassed",
      ]);
      break;
    case "field":
      if (
        !Number.isSafeInteger(claims.participants) ||
        claims.participants < 8 ||
        claims.participants > 12
      ) {
        fail("participants", "EXPECTED_8_TO_12");
      }
      if (
        !finiteNumber(claims.completionPercent) ||
        claims.completionPercent < 90
      ) {
        fail("completionPercent", "MINIMUM_90");
      }
      if (claims.errorEmptyComprehensionPercent !== 100) {
        fail("errorEmptyComprehensionPercent", "EXPECTED_100");
      }
      if (claims.flows !== 12) fail("flows", "EXPECTED_12");
      zeroFields(["financialErrors", "impossibleTasks", "privacyErrors"]);
      break;
    case "alerts":
      if (claims.drills !== 5) fail("drills", "EXPECTED_5");
      trueFields([
        "acknowledged",
        "delivered",
        "escalated",
        "primaryAndBackup",
        "recovery",
        "slaMet",
      ]);
      break;
    case "training":
      trueFields([
        "emergencyChannelUnderstood",
        "killSwitchesUnderstood",
        "operatorTrained",
      ]);
      break;
    case "support":
      trueFields([
        "backupAssigned",
        "channelReady",
        "onCallReady",
        "ownerAssigned",
        "slaDefined",
      ]);
      break;
    default:
      fail("category", "UNKNOWN");
  }
}

function validatePaymentFlags(value, path, problems) {
  exactKeys(value, PAYMENT_FLAG_KEYS, path, problems);
  if (!plainObject(value)) return;
  for (const flag of PAYMENT_FLAG_KEYS) {
    if (value[flag] !== true) {
      problems.push(`${path}.${flag}:EXPECTED_TRUE`);
    }
  }
}

function validateMercadoPagoConfig(value, path, problems) {
  exactKeys(value, MERCADO_PAGO_CONFIG_KEYS, path, problems);
  if (!plainObject(value)) return;
  for (const field of ["accountRef", "branchRef", "collectorRef"]) {
    requireImmutableRef(value[field], path, field, problems);
  }
  if (value.oauthScope !== "BRANCH_SCOPED") {
    problems.push(`${path}.oauthScope:EXPECTED_BRANCH_SCOPED`);
  }
  if (value.globalReceivingToken !== "ABSENT") {
    problems.push(`${path}.globalReceivingToken:EXPECTED_ABSENT`);
  }
  if (value.oauthClientSecretState !== "SEALED") {
    problems.push(`${path}.oauthClientSecretState:EXPECTED_SEALED`);
  }
  if (value.webhookSecretState !== "SEALED") {
    problems.push(`${path}.webhookSecretState:EXPECTED_SEALED`);
  }
  validateCanonicalHttpsEndpoint(
    value.redirectUri,
    `${path}.redirectUri`,
    "/api/payments/accounts/mercadopago/callback",
    problems,
  );
  validateCanonicalHttpsEndpoint(
    value.webhookUri,
    `${path}.webhookUri`,
    "/api/payments/webhooks/mercadopago",
    problems,
  );
}

function validateCanonicalHttpsEndpoint(value, path, requiredPath, problems) {
  if (typeof value !== "string") {
    problems.push(`${path}:CANONICAL_HTTPS_URL_REQUIRED`);
    return null;
  }
  try {
    const parsed = new URL(value);
    const forbiddenHost =
      parsed.hostname === "localhost" ||
      [".example", ".invalid", ".local", ".test"].some((suffix) =>
        parsed.hostname.endsWith(suffix),
      );
    if (
      parsed.protocol !== "https:" ||
      parsed.username !== "" ||
      parsed.password !== "" ||
      parsed.port !== "" ||
      parsed.search !== "" ||
      parsed.hash !== "" ||
      parsed.pathname !== requiredPath ||
      !parsed.hostname.includes(".") ||
      forbiddenHost ||
      parsed.toString() !== value
    ) {
      problems.push(`${path}:CANONICAL_HTTPS_URL_REQUIRED`);
      return null;
    }
    return parsed;
  } catch {
    problems.push(`${path}:CANONICAL_HTTPS_URL_REQUIRED`);
    return null;
  }
}

function validatePaymentsLive(claims, path, problems) {
  if (claims.environment !== "production") {
    problems.push(`${path}.environment:EXPECTED_PRODUCTION`);
  }
  requireFingerprint(
    claims.configFingerprint,
    path,
    "configFingerprint",
    problems,
  );
  requireLowercaseUuid(
    claims.productionApiDeploymentId,
    path,
    "productionApiDeploymentId",
    problems,
  );
  requireImmutableRef(claims.evidenceRef, path, "evidenceRef", problems);
  requireSha256(claims.evidenceSha256, path, "evidenceSha256", problems);

  validatePaymentAccount(claims.account, `${path}.account`, problems);
  validatePaymentOperations(claims.operations, `${path}.operations`, problems);
  validatePaymentChargeback(claims.chargeback, `${path}.chargeback`, problems);

  const pixRefs = validatePaymentRail(
    claims.pix,
    PIX_PAYMENT_OUTCOMES,
    `${path}.pix`,
    claims.account?.collectorRef,
    problems,
  );
  const cardRefs = validatePaymentRail(
    claims.card,
    CARD_PAYMENT_OUTCOMES,
    `${path}.card`,
    claims.account?.collectorRef,
    problems,
  );
  duplicateProblem(
    [...pixRefs, ...cardRefs],
    `${path}:DUPLICATE_OUTCOME_EVIDENCE_REF`,
    problems,
  );
}

function validatePaymentAccount(value, path, problems) {
  exactKeys(value, PAYMENT_ACCOUNT_KEYS, path, problems);
  if (!plainObject(value)) return;
  for (const field of ["cardReady", "linked"]) {
    if (value[field] !== true) {
      problems.push(`${path}.${field}:EXPECTED_TRUE`);
    }
  }
  if (value.environment !== "production") {
    problems.push(`${path}.environment:EXPECTED_PRODUCTION`);
  }
  requireImmutableRef(value.accountRef, path, "accountRef", problems);
  requireImmutableRef(value.branchRef, path, "branchRef", problems);
  requireImmutableRef(value.collectorRef, path, "collectorRef", problems);
}

function validatePaymentOperations(value, path, problems) {
  exactKeys(value, PAYMENT_OPERATIONS_KEYS, path, problems);
  if (!plainObject(value)) return;
  for (const field of PAYMENT_OPERATIONS_KEYS) {
    const proofPath = `${path}.${field}`;
    const proof = value[field];
    exactKeys(proof, PAYMENT_OPERATION_PROOF_KEYS, proofPath, problems);
    if (!plainObject(proof)) continue;
    requireImmutableRef(proof.evidenceRef, proofPath, "evidenceRef", problems);
    requireSha256(proof.evidenceSha256, proofPath, "evidenceSha256", problems);
    if (proof.observedOutcome !== PAYMENT_OPERATION_OUTCOMES[field]) {
      problems.push(`${proofPath}.observedOutcome:REQUIRED_OUTCOME_MISMATCH`);
    }
  }
}

function validatePaymentChargeback(value, path, problems) {
  exactKeys(value, PAYMENT_CHARGEBACK_KEYS, path, problems);
  if (!plainObject(value)) return;
  for (const field of [
    "alertAcknowledged",
    "closed",
    "reconciled",
    "runbookExecuted",
    "uiStateObserved",
  ]) {
    if (value[field] !== true) {
      problems.push(`${path}.${field}:EXPECTED_TRUE`);
    }
  }
  if (
    value.providerStateSource !== "SIGNED_WEBHOOK" &&
    value.providerStateSource !== "AUTHORITATIVE_REQUERY"
  ) {
    problems.push(`${path}.providerStateSource:EXPECTED_WEBHOOK_OR_REQUERY`);
  }
  requireImmutableRef(value.evidenceRef, path, "evidenceRef", problems);
  requireSha256(value.evidenceSha256, path, "evidenceSha256", problems);
}

function validatePaymentRail(
  value,
  expectedOutcomes,
  path,
  collectorRef,
  problems,
) {
  exactKeys(value, PAYMENT_RAIL_KEYS, path, problems);
  if (!plainObject(value)) return [];
  validatePaymentMoney(value.money, `${path}.money`, collectorRef, problems);
  return validatePaymentOutcomes(
    value.outcomes,
    expectedOutcomes,
    `${path}.outcomes`,
    problems,
  );
}

function validatePaymentMoney(value, path, collectorRef, problems) {
  exactKeys(value, PAYMENT_MONEY_KEYS, path, problems);
  if (!plainObject(value)) return;
  requireImmutableRef(value.collectorRef, path, "collectorRef", problems);
  if (typeof collectorRef === "string" && value.collectorRef !== collectorRef) {
    problems.push(`${path}.collectorRef:ACCOUNT_COLLECTOR_MISMATCH`);
  }

  if (value.currency !== "BRL") {
    problems.push(`${path}.currency:EXPECTED_BRL`);
  }

  for (const field of [
    "expectedAmountMinor",
    "expectedRefundMinor",
    "observedAmountMinor",
    "observedRefundMinor",
  ]) {
    if (!Number.isSafeInteger(value[field]) || value[field] <= 0) {
      problems.push(`${path}.${field}:POSITIVE_MINOR_UNIT_REQUIRED`);
    }
  }
  for (const field of [
    "expectedFeeMinor",
    "expectedSettlementMinor",
    "observedFeeMinor",
    "observedSettlementMinor",
  ]) {
    if (
      !Number.isSafeInteger(value[field]) ||
      value[field] < 0 ||
      Object.is(value[field], -0)
    ) {
      problems.push(`${path}.${field}:NON_NEGATIVE_MINOR_UNIT_REQUIRED`);
    }
  }

  for (const field of [
    "AmountMinor",
    "FeeMinor",
    "RefundMinor",
    "SettlementMinor",
  ]) {
    if (value[`observed${field}`] !== value[`expected${field}`]) {
      problems.push(`${path}.observed${field}:EXPECTED_OBSERVED_MISMATCH`);
    }
  }
  if (value.expectedRefundMinor !== value.expectedAmountMinor) {
    problems.push(`${path}.expectedRefundMinor:TOTAL_REFUND_REQUIRED`);
  }
  if (value.observedRefundMinor !== value.observedAmountMinor) {
    problems.push(`${path}.observedRefundMinor:TOTAL_REFUND_REQUIRED`);
  }
  if (
    Number.isSafeInteger(value.expectedAmountMinor) &&
    Number.isSafeInteger(value.expectedFeeMinor) &&
    Number.isSafeInteger(value.expectedSettlementMinor) &&
    value.expectedSettlementMinor !==
      value.expectedAmountMinor - value.expectedFeeMinor
  ) {
    problems.push(`${path}.expectedSettlementMinor:AMOUNT_MINUS_FEE_MISMATCH`);
  }
  if (
    Number.isSafeInteger(value.observedAmountMinor) &&
    Number.isSafeInteger(value.observedFeeMinor) &&
    Number.isSafeInteger(value.observedSettlementMinor) &&
    value.observedSettlementMinor !==
      value.observedAmountMinor - value.observedFeeMinor
  ) {
    problems.push(`${path}.observedSettlementMinor:AMOUNT_MINUS_FEE_MISMATCH`);
  }
}

function validatePaymentOutcomes(value, expectedOutcomes, path, problems) {
  if (!Array.isArray(value)) {
    problems.push(`${path}:ARRAY_REQUIRED`);
    return [];
  }
  if (value.length !== expectedOutcomes.length) {
    problems.push(`${path}:EXACT_OUTCOME_COUNT_REQUIRED`);
  }

  const refs = [];
  value.forEach((outcome, index) => {
    const outcomePath = `${path}[${index}]`;
    const expected = expectedOutcomes[index];
    exactKeys(outcome, PAYMENT_OUTCOME_KEYS, outcomePath, problems);
    if (!plainObject(outcome)) return;
    requireImmutableRef(
      outcome.evidenceRef,
      outcomePath,
      "evidenceRef",
      problems,
    );
    requireSha256(
      outcome.evidenceSha256,
      outcomePath,
      "evidenceSha256",
      problems,
    );
    refs.push(outcome.evidenceRef);
    if (!expected) {
      problems.push(`${outcomePath}.scenario:UNEXPECTED_OUTCOME`);
      return;
    }
    if (outcome.scenario !== expected.scenario) {
      problems.push(`${outcomePath}.scenario:ORDER_OR_VALUE_INVALID`);
    }
    if (outcome.expectedOutcome !== expected.expectedOutcome) {
      problems.push(`${outcomePath}.expectedOutcome:REQUIRED_OUTCOME_MISMATCH`);
    }
    if (outcome.observedOutcome !== expected.expectedOutcome) {
      problems.push(
        `${outcomePath}.observedOutcome:EXPECTED_OBSERVED_MISMATCH`,
      );
    }
    if (
      !Number.isSafeInteger(outcome.replayCount) ||
      Object.is(outcome.replayCount, -0) ||
      outcome.replayCount < expected.minimumReplayCount
    ) {
      problems.push(
        `${outcomePath}.replayCount:MINIMUM_${expected.minimumReplayCount}_REQUIRED`,
      );
    }
    if (expected.minimumReplayCount === 0 && outcome.replayCount !== 0) {
      problems.push(`${outcomePath}.replayCount:EXPECTED_ZERO`);
    }
  });
  duplicateProblem(refs, `${path}:DUPLICATE_EVIDENCE_REF`, problems);
  return refs;
}

function validateZapClaims(claims, path, receipt, evidence, problems) {
  const validatedAt = validateEvidenceTimestamp(
    claims.validatedAt,
    evidence?.issuedAt,
    `${path}.validatedAt`,
    problems,
  );
  if (!Array.isArray(claims.runs)) {
    problems.push(`${path}.runs:ARRAY_REQUIRED`);
    return;
  }
  if (claims.runs.length !== ZAP_RUN_SPECS.length) {
    problems.push(`${path}.runs:EXACT_RUN_COUNT_REQUIRED`);
  }

  const refs = [];
  const digests = [];
  claims.runs.forEach((run, index) => {
    const runPath = `${path}.runs[${index}]`;
    const expected = ZAP_RUN_SPECS[index];
    exactKeys(run, ZAP_RUN_KEYS, runPath, problems);
    if (!plainObject(run)) return;
    if (!expected) {
      problems.push(`${runPath}.id:UNEXPECTED_RUN`);
      return;
    }
    if (run.id !== expected.id) {
      problems.push(`${runPath}.id:ORDER_OR_VALUE_INVALID`);
    }
    if (run.authenticated !== expected.authenticated) {
      problems.push(`${runPath}.authenticated:RUN_POLICY_MISMATCH`);
    }
    if (run.blocking !== true) {
      problems.push(`${runPath}.blocking:EXPECTED_TRUE`);
    }
    for (const field of ["critical", "high"]) {
      if (run[field] !== 0 || Object.is(run[field], -0)) {
        problems.push(`${runPath}.${field}:EXPECTED_ZERO`);
      }
    }
    if (
      canonicalComparable(run.targets) !==
      canonicalComparable(["admin", "api", "menu"])
    ) {
      problems.push(`${runPath}.targets:REQUIRED_TARGETS_MISMATCH`);
    }
    requireSha256(run.inventoryDigest, runPath, "inventoryDigest", problems);
    requireImmutableRef(run.reportRef, runPath, "reportRef", problems);
    requireSha256(run.reportSha256, runPath, "reportSha256", problems);
    refs.push(run.reportRef);
    digests.push(run.reportSha256);
    const completedAt = instant(run.completedAt);
    if (completedAt === null) {
      problems.push(`${runPath}.completedAt:ISO_UTC_REQUIRED`);
    } else if (validatedAt !== null && completedAt > validatedAt) {
      problems.push(`${runPath}.completedAt:MUST_NOT_POSTDATE_VALIDATION`);
    }
  });

  const findings = validateAcceptedMediumFindings(
    claims,
    path,
    receipt,
    evidence,
    problems,
    new Set(ZAP_RUN_SPECS.map((run) => run.id)),
  );
  refs.push(...findings.refs);
  digests.push(...findings.digests);
  duplicateProblem(refs, `${path}:DUPLICATE_CHILD_REF`, problems);
  duplicateProblem(digests, `${path}:DUPLICATE_CHILD_DIGEST`, problems);
}

function validatePentestClaims(claims, path, receipt, evidence, problems) {
  const validatedAt = validateEvidenceTimestamp(
    claims.validatedAt,
    evidence?.issuedAt,
    `${path}.validatedAt`,
    problems,
  );
  if (claims.independent !== true) {
    problems.push(`${path}.independent:EXPECTED_TRUE`);
  }
  for (const field of ["openCritical", "openHigh"]) {
    if (claims[field] !== 0 || Object.is(claims[field], -0)) {
      problems.push(`${path}.${field}:EXPECTED_ZERO`);
    }
  }
  requireImmutableRef(claims.assessorRef, path, "assessorRef", problems);
  requireSha256(
    claims.productionInventoryDigest,
    path,
    "productionInventoryDigest",
    problems,
  );
  if (
    canonicalComparable(claims.scope) !== canonicalComparable(PENTEST_SCOPE)
  ) {
    problems.push(`${path}.scope:REQUIRED_SCOPE_MISMATCH`);
  }

  const refs = [];
  const digests = [];
  const attestationPath = `${path}.independenceAttestation`;
  exactKeys(
    claims.independenceAttestation,
    PENTEST_ATTESTATION_KEYS,
    attestationPath,
    problems,
  );
  if (plainObject(claims.independenceAttestation)) {
    const attestation = claims.independenceAttestation;
    requireImmutableRef(attestation.ref, attestationPath, "ref", problems);
    requireSha256(attestation.sha256, attestationPath, "sha256", problems);
    refs.push(attestation.ref);
    digests.push(attestation.sha256);
    const completedAt = instant(attestation.completedAt);
    if (completedAt === null) {
      problems.push(`${attestationPath}.completedAt:ISO_UTC_REQUIRED`);
    } else if (validatedAt !== null && completedAt > validatedAt) {
      problems.push(
        `${attestationPath}.completedAt:MUST_NOT_POSTDATE_VALIDATION`,
      );
    }
  }

  const reportTimes = [];
  if (!Array.isArray(claims.reports)) {
    problems.push(`${path}.reports:ARRAY_REQUIRED`);
  } else {
    if (claims.reports.length !== 2) {
      problems.push(`${path}.reports:EXACTLY_INITIAL_AND_RETEST_REQUIRED`);
    }
    claims.reports.forEach((report, index) => {
      const reportPath = `${path}.reports[${index}]`;
      exactKeys(report, PENTEST_REPORT_KEYS, reportPath, problems);
      if (!plainObject(report)) return;
      const expectedKind = index === 0 ? "initial" : "retest";
      if (report.kind !== expectedKind) {
        problems.push(`${reportPath}.kind:ORDER_OR_VALUE_INVALID`);
      }
      requireImmutableRef(report.ref, reportPath, "ref", problems);
      requireSha256(report.sha256, reportPath, "sha256", problems);
      refs.push(report.ref);
      digests.push(report.sha256);
      const completedAt = instant(report.completedAt);
      reportTimes.push(completedAt);
      if (completedAt === null) {
        problems.push(`${reportPath}.completedAt:ISO_UTC_REQUIRED`);
      } else if (validatedAt !== null && completedAt > validatedAt) {
        problems.push(`${reportPath}.completedAt:MUST_NOT_POSTDATE_VALIDATION`);
      }
    });
  }
  if (
    reportTimes.length === 2 &&
    reportTimes[0] !== null &&
    reportTimes[1] !== null &&
    reportTimes[1] <= reportTimes[0]
  ) {
    problems.push(`${path}.reports:RETEST_MUST_FOLLOW_INITIAL`);
  }

  const validUntil = instant(claims.validUntil);
  const receiptExpiresAt = instant(receipt?.expiresAt);
  if (validUntil === null) {
    problems.push(`${path}.validUntil:ISO_UTC_REQUIRED`);
  } else if (receiptExpiresAt !== null && validUntil < receiptExpiresAt) {
    problems.push(`${path}.validUntil:MUST_COVER_RECEIPT`);
  }

  const findings = validateAcceptedMediumFindings(
    claims,
    path,
    receipt,
    evidence,
    problems,
  );
  refs.push(...findings.refs);
  digests.push(...findings.digests);
  duplicateProblem(refs, `${path}:DUPLICATE_CHILD_REF`, problems);
  duplicateProblem(digests, `${path}:DUPLICATE_CHILD_DIGEST`, problems);
}

function validateEvidenceTimestamp(value, expected, path, problems) {
  const parsed = instant(value);
  if (parsed === null) {
    problems.push(`${path}:ISO_UTC_REQUIRED`);
  }
  if (value !== expected) {
    problems.push(`${path}:EVIDENCE_ISSUED_AT_MISMATCH`);
  }
  return parsed;
}

function validateAcceptedMediumFindings(
  claims,
  path,
  receipt,
  evidence,
  problems,
  allowedRunIds = null,
) {
  if (
    !Number.isSafeInteger(claims.medium) ||
    claims.medium < 0 ||
    Object.is(claims.medium, -0)
  ) {
    problems.push(`${path}.medium:NON_NEGATIVE_INTEGER_REQUIRED`);
  }
  if (!Array.isArray(claims.mediumFindings)) {
    problems.push(`${path}.mediumFindings:ARRAY_REQUIRED`);
    return { digests: [], refs: [] };
  }
  if (claims.mediumFindings.length !== claims.medium) {
    problems.push(`${path}.mediumFindings:EXACT_MEDIUM_COUNT_REQUIRED`);
  }

  const evidenceIssuedAt = instant(evidence?.issuedAt);
  const receiptExpiresAt = instant(receipt?.expiresAt);
  const refs = [];
  const digests = [];
  claims.mediumFindings.forEach((finding, index) => {
    const findingPath = `${path}.mediumFindings[${index}]`;
    exactKeys(
      finding,
      allowedRunIds ? ZAP_MEDIUM_FINDING_KEYS : MEDIUM_FINDING_KEYS,
      findingPath,
      problems,
    );
    if (!plainObject(finding)) return;
    if (finding.acceptance !== "ACCEPTED") {
      problems.push(`${findingPath}.acceptance:EXPECTED_ACCEPTED`);
    }
    if (!GITHUB_USER_REF.test(finding.ownerRef ?? "")) {
      problems.push(`${findingPath}.ownerRef:GITHUB_USER_REF_REQUIRED`);
    }
    requireImmutableRef(
      finding.findingRef,
      findingPath,
      "findingRef",
      problems,
    );
    requireSha256(
      finding.findingSha256,
      findingPath,
      "findingSha256",
      problems,
    );
    refs.push(finding.findingRef);
    digests.push(finding.findingSha256);
    if (allowedRunIds && !allowedRunIds.has(finding.runId)) {
      problems.push(`${findingPath}.runId:UNKNOWN_ZAP_RUN`);
    }

    const acceptedAt = instant(finding.acceptedAt);
    const expiresAt = instant(finding.expiresAt);
    if (acceptedAt === null) {
      problems.push(`${findingPath}.acceptedAt:ISO_UTC_REQUIRED`);
    }
    if (expiresAt === null) {
      problems.push(`${findingPath}.expiresAt:ISO_UTC_REQUIRED`);
    }
    if (
      acceptedAt !== null &&
      evidenceIssuedAt !== null &&
      acceptedAt > evidenceIssuedAt
    ) {
      problems.push(`${findingPath}.acceptedAt:MUST_NOT_POSTDATE_EVIDENCE`);
    }
    if (
      expiresAt !== null &&
      receiptExpiresAt !== null &&
      expiresAt < receiptExpiresAt
    ) {
      problems.push(`${findingPath}.expiresAt:MUST_COVER_RECEIPT`);
    }
    if (acceptedAt !== null && expiresAt !== null && expiresAt <= acceptedAt) {
      problems.push(`${findingPath}:INVALID_ACCEPTANCE_WINDOW`);
    }
  });
  duplicateProblem(
    refs,
    `${path}.mediumFindings:DUPLICATE_FINDING_REF`,
    problems,
  );
  duplicateProblem(
    digests,
    `${path}.mediumFindings:DUPLICATE_FINDING_DIGEST`,
    problems,
  );
  return { digests, refs };
}

function validateServiceDeployments(value, requiredServices, path, problems) {
  if (!Array.isArray(value)) {
    problems.push(`${path}:ARRAY_REQUIRED`);
    return;
  }
  if (value.length !== requiredServices.length) {
    problems.push(`${path}:EXACT_SERVICE_COUNT_REQUIRED`);
  }

  const services = [];
  const deploymentIds = [];
  value.forEach((deployment, index) => {
    const deploymentPath = `${path}[${index}]`;
    exactKeys(deployment, SERVICE_DEPLOYMENT_KEYS, deploymentPath, problems);
    if (!plainObject(deployment)) return;
    if (deployment.service !== requiredServices[index]) {
      problems.push(`${deploymentPath}.service:ORDER_OR_VALUE_INVALID`);
    }
    if (!LOWERCASE_UUID.test(deployment.deploymentId ?? "")) {
      problems.push(`${deploymentPath}.deploymentId:LOWERCASE_UUID_REQUIRED`);
    }
    services.push(deployment.service);
    deploymentIds.push(deployment.deploymentId);
  });

  duplicateProblem(services, `${path}:DUPLICATE_SERVICE`, problems);
  duplicateProblem(deploymentIds, `${path}:DUPLICATE_DEPLOYMENT_ID`, problems);
}

function validateServiceIds(value, requiredServices, path, problems) {
  if (!Array.isArray(value)) {
    problems.push(`${path}:ARRAY_REQUIRED`);
    return;
  }
  if (value.length !== requiredServices.length) {
    problems.push(`${path}:EXACT_SERVICE_COUNT_REQUIRED`);
  }
  const services = [];
  const serviceIds = [];
  value.forEach((identity, index) => {
    const identityPath = `${path}[${index}]`;
    exactKeys(identity, SERVICE_ID_KEYS, identityPath, problems);
    if (!plainObject(identity)) return;
    if (identity.service !== requiredServices[index]) {
      problems.push(`${identityPath}.service:ORDER_OR_VALUE_INVALID`);
    }
    if (!LOWERCASE_UUID.test(identity.serviceId ?? "")) {
      problems.push(`${identityPath}.serviceId:LOWERCASE_UUID_REQUIRED`);
    }
    services.push(identity.service);
    serviceIds.push(identity.serviceId);
  });
  duplicateProblem(services, `${path}:DUPLICATE_SERVICE`, problems);
  duplicateProblem(serviceIds, `${path}:DUPLICATE_SERVICE_ID`, problems);
}

function validateRollbackOwner(owner, path, problems) {
  exactKeys(owner, ROLLBACK_OWNER_KEYS, path, problems);
  if (!plainObject(owner)) return;
  if (owner.role !== "OPERATIONS") {
    problems.push(`${path}.role:EXPECTED_OPERATIONS`);
  }
  if (!GITHUB_USER_REF.test(owner.ref ?? "")) {
    problems.push(`${path}.ref:GITHUB_USER_REF_REQUIRED`);
  }
}

function deploymentIdsByService(value) {
  if (!Array.isArray(value)) return new Map();
  return new Map(
    value
      .filter(
        (entry) =>
          plainObject(entry) &&
          typeof entry.service === "string" &&
          typeof entry.deploymentId === "string",
      )
      .map((entry) => [entry.service, entry.deploymentId]),
  );
}

function serviceIdsByService(value) {
  if (!Array.isArray(value)) return new Map();
  return new Map(
    value
      .filter(
        (entry) =>
          plainObject(entry) &&
          typeof entry.service === "string" &&
          typeof entry.serviceId === "string",
      )
      .map((entry) => [entry.service, entry.serviceId]),
  );
}

function validateBackups(claims, path, problems) {
  requireAtMost(claims.rpoHours, 24, path, "rpoHours", problems);
  if (!Array.isArray(claims.backups) || claims.backups.length !== 3) {
    problems.push(`${path}.backups:EXACTLY_THREE_REQUIRED`);
    return;
  }
  const ids = new Set();
  const deployments = new Set();
  const manifests = new Set();
  const ciphertexts = new Set();
  const keys = [
    "automatic",
    "backupId",
    "ciphertextSha256",
    "deploymentId",
    "finishedAt",
    "manifestSha256",
    "startedAt",
    "state",
    "verification",
  ];
  claims.backups.forEach((backup, index) => {
    const backupPath = `${path}.backups[${index}]`;
    exactKeys(backup, keys, backupPath, problems);
    if (!plainObject(backup)) return;
    if (!SAFE_ID.test(backup.backupId ?? ""))
      problems.push(`${backupPath}.backupId:INVALID`);
    if (!SAFE_ID.test(backup.deploymentId ?? "")) {
      problems.push(`${backupPath}.deploymentId:INVALID`);
    }
    if (backup.automatic !== true)
      problems.push(`${backupPath}.automatic:EXPECTED_TRUE`);
    if (backup.state !== "COMMITTED")
      problems.push(`${backupPath}.state:EXPECTED_COMMITTED`);
    if (backup.verification !== "VERIFIED") {
      problems.push(`${backupPath}.verification:EXPECTED_VERIFIED`);
    }
    requireSha256(
      backup.manifestSha256,
      backupPath,
      "manifestSha256",
      problems,
    );
    requireSha256(
      backup.ciphertextSha256,
      backupPath,
      "ciphertextSha256",
      problems,
    );
    const startedAt = instant(backup.startedAt);
    const finishedAt = instant(backup.finishedAt);
    if (startedAt === null || finishedAt === null || finishedAt <= startedAt) {
      problems.push(`${backupPath}:INVALID_TIME_WINDOW`);
    }
    ids.add(backup.backupId);
    deployments.add(backup.deploymentId);
    manifests.add(backup.manifestSha256);
    ciphertexts.add(backup.ciphertextSha256);
  });
  if (ids.size !== 3) problems.push(`${path}.backups:DUPLICATE_BACKUP_ID`);
  if (deployments.size !== 3)
    problems.push(`${path}.backups:DUPLICATE_DEPLOYMENT_ID`);
  if (manifests.size !== 3)
    problems.push(`${path}.backups:DUPLICATE_MANIFEST_DIGEST`);
  if (ciphertexts.size !== 3)
    problems.push(`${path}.backups:DUPLICATE_CIPHERTEXT_DIGEST`);
}

function validateBackupRecoveryBindings(
  backupsEvidence,
  restoreEvidence,
  receiptIssuedAt,
  problems,
) {
  if (!plainObject(backupsEvidence?.claims)) return;
  const backups = backupsEvidence.claims.backups;
  if (!Array.isArray(backups) || backups.length !== 3) return;
  const receiptTime = instant(receiptIssuedAt);
  const evidenceTime = instant(backupsEvidence.issuedAt);
  const rpoHours = backupsEvidence.claims.rpoHours;
  if (
    receiptTime === null ||
    evidenceTime === null ||
    !finiteNumber(rpoHours) ||
    rpoHours < 0 ||
    rpoHours > 24
  ) {
    return;
  }
  const boundMs = rpoHours * 60 * 60_000;
  const finishedTimes = backups
    .map((backup) => instant(backup?.finishedAt))
    .filter((value) => value !== null)
    .sort((left, right) => left - right);
  if (finishedTimes.length !== 3) return;
  const latest = finishedTimes[finishedTimes.length - 1];
  if (latest > evidenceTime || latest > receiptTime) {
    problems.push(
      "receipt.evidence.backups.claims.backups:RECOVERY_POINT_FROM_FUTURE",
    );
  }
  if (receiptTime - latest > boundMs) {
    problems.push(
      "receipt.evidence.backups.claims.rpoHours:ACTUAL_RPO_EXCEEDED",
    );
  }
  for (let index = 1; index < finishedTimes.length; index += 1) {
    if (finishedTimes[index] - finishedTimes[index - 1] > boundMs) {
      problems.push(
        "receipt.evidence.backups.claims.backups:CONSECUTIVE_RPO_GAP_EXCEEDED",
      );
    }
  }

  if (!plainObject(restoreEvidence?.claims)) return;
  const restore = restoreEvidence.claims;
  const matches = backups.filter(
    (backup) =>
      backup?.backupId === restore.backupId &&
      backup?.manifestSha256 === restore.manifestSha256 &&
      backup?.ciphertextSha256 === restore.ciphertextSha256,
  );
  if (matches.length !== 1) {
    problems.push(
      "receipt.evidence.restore.claims:SOURCE_BACKUP_BINDING_MISMATCH",
    );
    return;
  }
  // A successful restore of an older member does not exercise the newest
  // recovery point. Compare timestamps, not array order; equally recent
  // backups are valid only with their own exact ID and both digests above.
  if (instant(matches[0].finishedAt) !== latest) {
    problems.push("receipt.evidence.restore.claims:SOURCE_BACKUP_NOT_LATEST");
  }
  const restoreStartedAt = instant(restore.restoreStartedAt);
  const restoreIssuedAt = instant(restoreEvidence.issuedAt);
  const backupFinishedAt = instant(matches[0].finishedAt);
  if (
    restoreStartedAt === null ||
    restoreIssuedAt === null ||
    backupFinishedAt === null
  ) {
    return;
  }
  if (
    restoreStartedAt < backupFinishedAt ||
    restoreStartedAt > restoreIssuedAt ||
    restoreStartedAt > receiptTime
  ) {
    problems.push(
      "receipt.evidence.restore.claims.restoreStartedAt:INVALID_RECOVERY_TIME_WINDOW",
    );
    return;
  }
  const restoreRpoMs = restoreStartedAt - backupFinishedAt;
  if (
    !finiteNumber(restore.rpoHours) ||
    restoreRpoMs > restore.rpoHours * 60 * 60_000 ||
    restoreRpoMs > 24 * 60 * 60_000
  ) {
    problems.push(
      "receipt.evidence.restore.claims.rpoHours:ACTUAL_RPO_EXCEEDED",
    );
  }
  const restoreRtoMs = restoreIssuedAt - restoreStartedAt;
  if (
    !finiteNumber(restore.rtoMinutes) ||
    restoreRtoMs > restore.rtoMinutes * 60_000 ||
    restoreRtoMs > 60 * 60_000
  ) {
    problems.push(
      "receipt.evidence.restore.claims.rtoMinutes:ACTUAL_RTO_EXCEEDED",
    );
  }
}

function validateNoDuplicateSourcesOrNonces(receipt, problems) {
  const refs = [receipt.requestRef];
  const digests = [receipt.requestSha256];
  const nonces = [receipt.nonce];
  for (const evidence of Array.isArray(receipt.evidence)
    ? receipt.evidence
    : []) {
    refs.push(evidence?.source?.ref);
    digests.push(evidence?.source?.sha256);
    nonces.push(evidence?.nonce);
  }
  for (const approval of Array.isArray(receipt.approvals)
    ? receipt.approvals
    : []) {
    refs.push(approval?.source?.ref);
    digests.push(approval?.source?.sha256);
    nonces.push(approval?.nonce);
  }
  duplicateProblem(refs, "receipt.sources:DUPLICATE_REF", problems);
  duplicateProblem(digests, "receipt.sources:DUPLICATE_DIGEST", problems);
  duplicateProblem(nonces, "receipt:DUPLICATE_NONCE", problems);
}

function validateSignature(receipt, options, problems) {
  exactKeys(receipt?.signature, SIGNATURE_KEYS, "receipt.signature", problems);
  if (!plainObject(receipt?.signature) || !plainObject(receipt)) return;
  const signature = receipt.signature;
  if (signature.algorithm !== "Ed25519") {
    problems.push("receipt.signature.algorithm:EXPECTED_ED25519");
  }
  if (!SAFE_ID.test(signature.keyId ?? "")) {
    problems.push("receipt.signature.keyId:INVALID");
  }
  if (!Number.isSafeInteger(signature.keyVersion) || signature.keyVersion < 1) {
    problems.push("receipt.signature.keyVersion:INVALID");
  }
  if (!SHA256.test(signature.signedDigest ?? "")) {
    problems.push("receipt.signature.signedDigest:INVALID");
  }
  if (
    !strictBase64(signature.value) ||
    Buffer.from(signature.value, "base64").length !== 64
  ) {
    problems.push("receipt.signature.value:INVALID_ED25519_SIGNATURE");
  }

  const payload = { ...receipt };
  delete payload.signature;
  let canonical;
  try {
    canonical = canonicalJson(payload);
    if (signature.signedDigest !== canonicalSha256(payload)) {
      problems.push("receipt.signature.signedDigest:MISMATCH");
    }
  } catch {
    return;
  }

  const key = selectedTrustedKey(
    options.trustedKeyring,
    signature.keyId,
    signature.keyVersion,
    receipt.issuedAt,
    receipt.expiresAt,
    problems,
  );
  if (!key || !strictBase64(signature.value)) return;
  try {
    const publicKey = createPublicKey(key.publicKeyPem);
    if (publicKey.asymmetricKeyType !== "ed25519") {
      problems.push("trustedKeyring.selectedKey:NOT_ED25519");
      return;
    }
    if (
      !cryptoVerify(
        null,
        Buffer.from(canonical),
        publicKey,
        Buffer.from(signature.value, "base64"),
      )
    ) {
      problems.push("receipt.signature:VERIFICATION_FAILED");
    }
  } catch {
    problems.push("trustedKeyring.selectedKey:PUBLIC_KEY_INVALID");
  }
}

function selectedSigningKey(options, issuedAt, expiresAt) {
  const problems = [];
  if (!SAFE_ID.test(options.keyId ?? "")) problems.push("sign.keyId:INVALID");
  if (!Number.isSafeInteger(options.keyVersion) || options.keyVersion < 1) {
    problems.push("sign.keyVersion:INVALID");
  }
  const key = selectedTrustedKey(
    options.trustedKeyring,
    options.keyId,
    options.keyVersion,
    issuedAt,
    expiresAt,
    problems,
  );
  if (problems.length > 0 || !key) {
    throw new GoPromotionReceiptError(
      "GO_PROMOTION_SIGNING_KEY_INVALID",
      uniqueProblems(problems),
    );
  }
  return key;
}

function selectedTrustedKey(
  keyring,
  keyId,
  keyVersion,
  issuedAt,
  expiresAt,
  problems,
) {
  exactKeys(keyring, KEYRING_KEYS, "trustedKeyring", problems);
  if (!plainObject(keyring)) return null;
  if (keyring.schemaVersion !== GO_PROMOTION_KEYRING_SCHEMA_VERSION) {
    problems.push("trustedKeyring.schemaVersion:EXPECTED_1");
  }
  if (!Array.isArray(keyring.keys) || keyring.keys.length === 0) {
    problems.push("trustedKeyring.keys:NON_EMPTY_ARRAY_REQUIRED");
    return null;
  }
  const identities = new Set();
  let selected = null;
  keyring.keys.forEach((key, index) => {
    const path = `trustedKeyring.keys[${index}]`;
    exactKeys(key, KEY_KEYS, path, problems);
    if (!plainObject(key)) return;
    if (!SAFE_ID.test(key.keyId ?? "")) problems.push(`${path}.keyId:INVALID`);
    if (!Number.isSafeInteger(key.keyVersion) || key.keyVersion < 1) {
      problems.push(`${path}.keyVersion:INVALID`);
    }
    if (key.algorithm !== "Ed25519")
      problems.push(`${path}.algorithm:EXPECTED_ED25519`);
    if (key.status !== "ACTIVE")
      problems.push(`${path}.status:EXPECTED_ACTIVE`);
    if (
      typeof key.publicKeyPem !== "string" ||
      key.publicKeyPem.length > 4_096 ||
      !PUBLIC_KEY_PEM.test(key.publicKeyPem)
    ) {
      problems.push(`${path}.publicKeyPem:INVALID`);
    }
    const notBefore = instant(key.notBefore);
    const notAfter = instant(key.notAfter);
    if (notBefore === null || notAfter === null || notAfter <= notBefore) {
      problems.push(`${path}:INVALID_VALIDITY_WINDOW`);
    }
    const identity = `${key.keyId}@${key.keyVersion}`;
    if (identities.has(identity))
      problems.push("trustedKeyring.keys:DUPLICATE_VERSIONED_KEY");
    identities.add(identity);
    if (key.keyId === keyId && key.keyVersion === keyVersion) selected = key;
  });
  if (!selected) {
    problems.push("trustedKeyring:UNKNOWN_VERSIONED_KEY");
    return null;
  }
  const keyStart = instant(selected.notBefore);
  const keyEnd = instant(selected.notAfter);
  const receiptStart = instant(issuedAt);
  const receiptEnd = instant(expiresAt);
  if (
    keyStart === null ||
    keyEnd === null ||
    receiptStart === null ||
    receiptEnd === null ||
    receiptStart < keyStart ||
    receiptEnd > keyEnd
  ) {
    problems.push("trustedKeyring.selectedKey:NOT_VALID_FOR_RECEIPT_WINDOW");
  }
  return selected;
}

function assertNonExportableReceiptSigner(value) {
  const problems = [];
  if (!plainObject(value)) {
    problems.push("receiptSigner:SIGN_ONLY_OBJECT_REQUIRED");
  } else {
    const ownKeys = Reflect.ownKeys(value);
    if (
      ownKeys.length !== 1 ||
      ownKeys[0] !== "sign" ||
      typeof ownKeys[0] !== "string"
    ) {
      problems.push(
        "receiptSigner:NON_EXPORTABLE_SIGN_ONLY_INTERFACE_REQUIRED",
      );
    }
    const descriptor = Object.getOwnPropertyDescriptor(value, "sign");
    if (
      descriptor === undefined ||
      !("value" in descriptor) ||
      typeof descriptor.value !== "function"
    ) {
      problems.push("receiptSigner.sign:FUNCTION_REQUIRED");
    }
  }
  if (problems.length > 0) {
    throw new GoPromotionReceiptError(
      "GO_PROMOTION_RECEIPT_SIGNER_INVALID",
      uniqueProblems(problems),
    );
  }
  return value;
}

function receiptSignerResponseProblems(value, { key, signedDigest }) {
  const problems = [];
  exactKeys(value, SIGNATURE_KEYS, "receiptSigner.response", problems);
  if (!plainObject(value)) return uniqueProblems(problems);
  const ownKeys = Reflect.ownKeys(value);
  if (
    ownKeys.length !== SIGNATURE_KEYS.length ||
    ownKeys.some(
      (field) => typeof field !== "string" || !SIGNATURE_KEYS.includes(field),
    )
  ) {
    problems.push("receiptSigner.response:EXACT_OWN_KEYS_MISMATCH");
  }
  let dataPropertiesOnly = true;
  for (const field of SIGNATURE_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, field);
    if (descriptor === undefined || !("value" in descriptor)) {
      problems.push(`receiptSigner.response.${field}:DATA_PROPERTY_REQUIRED`);
      dataPropertiesOnly = false;
    }
  }
  if (!dataPropertiesOnly) return uniqueProblems(problems);
  if (value.algorithm !== "Ed25519") {
    problems.push("receiptSigner.response.algorithm:EXPECTED_ED25519");
  }
  if (value.keyId !== key.keyId || value.keyVersion !== key.keyVersion) {
    problems.push("receiptSigner.response:CROSS_KEY_IDENTITY_FORBIDDEN");
  }
  if (value.signedDigest !== signedDigest) {
    problems.push("receiptSigner.response.signedDigest:CROSS_DIGEST_FORBIDDEN");
  }
  if (
    !strictBase64(value.value) ||
    Buffer.from(value.value ?? "", "base64").length !== 64
  ) {
    problems.push("receiptSigner.response.value:INVALID_ED25519_SIGNATURE");
  }
  return uniqueProblems(problems);
}

function parseEd25519PrivateKey(value) {
  try {
    const key = value?.type === "private" ? value : createPrivateKey(value);
    if (key.asymmetricKeyType !== "ed25519") throw new Error("not ed25519");
    return key;
  } catch {
    throw new GoPromotionReceiptError("GO_PROMOTION_PRIVATE_KEY_INVALID", [
      "privateKey:VALID_ED25519_PRIVATE_KEY_REQUIRED",
    ]);
  }
}

function expectedIdentityProblems(options, problems) {
  if (!SAFE_REPOSITORY.test(options.expectedRepository ?? "")) {
    problems.push("options.expectedRepository:REQUIRED");
  }
  if (!SAFE_RELEASE.test(options.expectedReleaseId ?? "")) {
    problems.push("options.expectedReleaseId:REQUIRED");
  }
  if (!FULL_SHA.test(options.expectedCandidateSha ?? "")) {
    problems.push("options.expectedCandidateSha:REQUIRED");
  }
  if (!REQUEST_REF.test(options.expectedRequestRef ?? "")) {
    problems.push("options.expectedRequestRef:REQUIRED");
  }
  if (!SHA256.test(options.expectedRequestSha256 ?? "")) {
    problems.push("options.expectedRequestSha256:REQUIRED");
  }
}

function validateWindow(issuedAtValue, expiresAtValue, policy, path, problems) {
  const issuedAt = instant(issuedAtValue);
  const expiresAt = instant(expiresAtValue);
  if (issuedAt === null) problems.push(`${path}.issuedAt:INVALID_UTC_INSTANT`);
  if (expiresAt === null)
    problems.push(`${path}.expiresAt:INVALID_UTC_INSTANT`);
  if (issuedAt === null || expiresAt === null || policy.now === null)
    return null;
  if (issuedAt > policy.now + policy.maxFutureSkewMs) {
    problems.push(`${path}.issuedAt:TOO_FAR_IN_FUTURE`);
  }
  if (issuedAt < policy.now - policy.maxAgeMs)
    problems.push(`${path}.issuedAt:STALE`);
  if (expiresAt <= policy.now) problems.push(`${path}.expiresAt:EXPIRED`);
  if (expiresAt <= issuedAt) problems.push(`${path}:INVALID_TIME_WINDOW`);
  if (expiresAt - issuedAt > policy.maxAgeMs)
    problems.push(`${path}:VALIDITY_TOO_LONG`);
  return { issuedAt, expiresAt };
}

function optionNow(options, problems) {
  const now =
    options.now === undefined ? Date.now() : instantInput(options.now);
  if (now === null) problems.push("options.now:INVALID");
  return now;
}

function optionDuration(value, fallback, name, problems) {
  const selected = value === undefined ? fallback : value;
  if (!Number.isSafeInteger(selected) || selected <= 0) {
    problems.push(`options.${name}:POSITIVE_SAFE_INTEGER_REQUIRED`);
    return fallback;
  }
  return selected;
}

function exactKeys(value, expected, path, problems) {
  if (!plainObject(value)) {
    problems.push(`${path}:OBJECT_REQUIRED`);
    return;
  }
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (actual.join("\n") !== wanted.join("\n")) {
    problems.push(`${path}:EXACT_KEYS_MISMATCH`);
  }
}

function scanForUnsafeEvidence(value, path, problems, seen = new Set()) {
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return;
  if (typeof value === "string") {
    const cryptographicEnvelopeValue =
      SHA256.test(value) ||
      FINGERPRINT.test(value) ||
      LOWERCASE_UUID.test(value) ||
      (path === "receipt.signature.value" && strictBase64(value));
    if (!cryptographicEnvelopeValue && FORBIDDEN_STATE.test(value)) {
      problems.push(`${path}:FORBIDDEN_NON_PASS_STATE`);
    }
    if (
      EMAIL.test(value) ||
      JWT.test(value) ||
      BEARER.test(value) ||
      PRIVATE_KEY.test(value) ||
      PROVIDER_SECRET.test(value) ||
      (!cryptographicEnvelopeValue && containsLuhnPan(value))
    ) {
      problems.push(`${path}:SECRET_OR_PII_VALUE_FORBIDDEN`);
    }
    return;
  }
  if (typeof value !== "object" || seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((entry, index) =>
      scanForUnsafeEvidence(entry, `${path}[${index}]`, problems, seen),
    );
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.toLowerCase().replaceAll(/[^a-z0-9]/gu, "");
    if (UNSAFE_FIELD_NAMES.has(normalized))
      problems.push(`${path}.${key}:UNSAFE_FIELD_FORBIDDEN`);
    scanForUnsafeEvidence(entry, `${path}.${key}`, problems, seen);
  }
}

function containsLuhnPan(value) {
  const candidates = value.match(/(?:\d[ -]?){13,19}/gu) ?? [];
  return candidates.some((candidate) => {
    const digits = candidate.replaceAll(/\D/gu, "");
    if (digits.length < 13 || digits.length > 19) return false;
    let sum = 0;
    let double = false;
    for (let index = digits.length - 1; index >= 0; index -= 1) {
      let digit = Number(digits[index]);
      if (double) {
        digit *= 2;
        if (digit > 9) digit -= 9;
      }
      sum += digit;
      double = !double;
    }
    return sum % 10 === 0;
  });
}

function canonicalValue(value, seen, path) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value) || Object.is(value, -0))
      throw new TypeError(`${path}:number`);
    return JSON.stringify(value);
  }
  if (typeof value !== "object") throw new TypeError(`${path}:type`);
  if (seen.has(value)) throw new TypeError(`${path}:cycle`);
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      return `[${value.map((entry, index) => canonicalValue(entry, seen, `${path}[${index}]`)).join(",")}]`;
    }
    if (!plainObject(value)) throw new TypeError(`${path}:prototype`);
    return `{${Object.keys(value)
      .sort()
      .map(
        (key) =>
          `${JSON.stringify(key)}:${canonicalValue(value[key], seen, `${path}.${key}`)}`,
      )
      .join(",")}}`;
  } finally {
    seen.delete(value);
  }
}

function cloneJson(value) {
  return JSON.parse(canonicalJson(value));
}

function deepFreeze(value) {
  if (!value || typeof value !== "object" || Object.isFrozen(value))
    return value;
  Object.freeze(value);
  for (const entry of Object.values(value)) deepFreeze(entry);
  return value;
}

function plainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function instant(value) {
  if (typeof value !== "string" || !ISO_UTC.test(value)) return null;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return null;
  const normalizedInput = value.includes(".")
    ? value
    : value.replace("Z", ".000Z");
  return new Date(parsed).toISOString() === normalizedInput ? parsed : null;
}

function instantInput(value) {
  if (value instanceof Date)
    return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  return instant(value);
}

function finiteNumber(value) {
  return (
    typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)
  );
}

function requireAtMost(value, maximum, path, field, problems) {
  if (!finiteNumber(value) || value < 0 || value > maximum) {
    problems.push(`${path}.${field}:EXPECTED_0_TO_${maximum}`);
  }
}

function requirePositiveInteger(value, path, field, problems) {
  if (!Number.isSafeInteger(value) || value < 1) {
    problems.push(`${path}.${field}:POSITIVE_INTEGER_REQUIRED`);
  }
}

function requireSha256(value, path, field, problems) {
  if (!SHA256.test(value ?? ""))
    problems.push(`${path}.${field}:SHA256_REQUIRED`);
}

function requireImmutableRef(value, path, field, problems) {
  if (!IMMUTABLE_REF.test(value ?? "")) {
    problems.push(`${path}.${field}:IMMUTABLE_REF_REQUIRED`);
  }
}

function requireLowercaseUuid(value, path, field, problems) {
  if (!LOWERCASE_UUID.test(value ?? "")) {
    problems.push(`${path}.${field}:LOWERCASE_UUID_REQUIRED`);
  }
}

function requireFingerprint(value, path, field, problems) {
  if (!FINGERPRINT.test(value ?? ""))
    problems.push(`${path}.${field}:FINGERPRINT_REQUIRED`);
}

function requireSafeId(value, path, field, problems) {
  if (!SAFE_ID.test(value ?? ""))
    problems.push(`${path}.${field}:SAFE_ID_REQUIRED`);
}

function duplicateProblem(values, code, problems) {
  const present = values.filter((value) => typeof value === "string");
  if (new Set(present).size !== present.length) problems.push(code);
}

function strictBase64(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length % 4 === 0 &&
    BASE64.test(value)
  );
}

function canonicalComparable(value) {
  try {
    return canonicalJson(value);
  } catch {
    return "<invalid>";
  }
}

function uniqueProblems(problems) {
  return [...new Set(problems)];
}

function errorCode(error) {
  return error instanceof Error ? error.message : "UNKNOWN";
}

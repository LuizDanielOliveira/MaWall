import { createHash } from "node:crypto";

import {
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES,
  canonicalJson,
  canonicalSha256,
} from "./go-promotion-receipt.mjs";
import { parseStrictJson } from "./strict-json.mjs";

const REQUEST_SCHEMA_VERSION = 1;
const TRUST_POLICY_SCHEMA_VERSION = 2;
const APPROVAL_SCHEMA_VERSION = 1;
const FULL_SHA = /^[0-9a-f]{40}$/u;
const SHA256 = /^sha256:[0-9a-f]{64}$/u;
const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;
const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{2,127}$/u;
const SAFE_NONCE = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/u;
const WORKFLOW_PATH = /^\.github\/workflows\/[A-Za-z0-9._-]+\.ya?ml$/u;
const R2_KEY = /^[A-Za-z0-9][A-Za-z0-9!_.*'()/-]{0,1023}\.manifest\.json$/u;
const REQUEST_SOURCE_KEYS = Object.freeze(["ref", "sha256"]);
const MAX_REQUEST_BYTES = 256 * 1024;
const TOP_KEYS = Object.freeze([
  "approvals",
  "candidateSha",
  "evidence",
  "expiresAt",
  "github",
  "githubEnvironment",
  "issuedAt",
  "nonce",
  "railway",
  "releaseId",
  "repository",
  "schemaVersion",
  "testOnly",
]);
const GITHUB_KEYS = Object.freeze(["ci", "security"]);
const RUN_KEYS = Object.freeze([
  "requiredArtifactNames",
  "requiredJobNames",
  "runAttempt",
  "runId",
  "workflowPath",
]);
const RAILWAY_KEYS = Object.freeze(["production", "staging"]);
const RAILWAY_TARGET_KEYS = Object.freeze([
  "branch",
  "environment",
  "project",
  "rootDirectory",
]);
const CANONICAL_RAILWAY_TARGETS = Object.freeze({
  production: Object.freeze({
    branch: "main",
    environment: "production",
    project: "zoological-energy",
    rootDirectory: "/restaurant-os",
  }),
  staging: Object.freeze({
    branch: "main",
    environment: "staging",
    project: "zoological-energy",
    rootDirectory: "/restaurant-os",
  }),
});
const EVIDENCE_REF_KEYS = Object.freeze(["category", "key", "sha256"]);
const APPROVAL_REF_KEYS = Object.freeze([
  "actor",
  "bodySha256",
  "commentId",
  "role",
]);
const TRUST_KEYS = Object.freeze([
  "approvers",
  "evidenceKeyringSha256",
  "environment",
  "railwayIdentityPolicySha256",
  "receiptKeyringSha256",
  "repository",
  "schemaVersion",
  "signingKeyId",
  "signingKeyVersion",
]);
const APPROVAL_KEYS = Object.freeze([
  "approvedAt",
  "candidateSha",
  "decision",
  "evidenceDigest",
  "expiresAt",
  "kind",
  "nonce",
  "releaseId",
  "repository",
  "role",
  "schemaVersion",
  "testOnly",
]);
const DIRECT_CATEGORIES = new Set([
  "github-ci",
  "github-security",
  "railway-production",
  "railway-staging",
]);
export const GO_PROMOTION_R2_EVIDENCE_CATEGORIES = Object.freeze(
  GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES.filter(
    (category) => !DIRECT_CATEGORIES.has(category),
  ),
);

export class GoPromotionRequestError extends Error {
  constructor(code, problems) {
    super(code);
    this.name = "GoPromotionRequestError";
    this.code = code;
    this.problems = Object.freeze([...problems]);
  }
}

export function assertValidPromotionRequest(
  request,
  {
    expectedRepository,
    expectedReleaseId,
    expectedCandidateSha,
    expectedEnvironment = "go-promotion",
    requireApprovals = true,
    now = new Date().toISOString(),
  } = {},
) {
  const problems = [];
  exactKeys(request, TOP_KEYS, "$", problems);
  if (request?.schemaVersion !== REQUEST_SCHEMA_VERSION) {
    problems.push("$.schemaVersion:INVALID");
  }
  if (request?.testOnly !== false) problems.push("$.testOnly:MUST_BE_FALSE");
  same(request?.repository, expectedRepository, "$.repository", problems);
  same(request?.releaseId, expectedReleaseId, "$.releaseId", problems);
  same(request?.candidateSha, expectedCandidateSha, "$.candidateSha", problems);
  if (!REPOSITORY.test(request?.repository ?? ""))
    problems.push("$.repository:INVALID");
  if (!SAFE_ID.test(request?.releaseId ?? ""))
    problems.push("$.releaseId:INVALID");
  if (!FULL_SHA.test(request?.candidateSha ?? ""))
    problems.push("$.candidateSha:INVALID");
  if (!SAFE_NONCE.test(request?.nonce ?? "") || request.nonce.length > 80) {
    problems.push("$.nonce:INVALID");
  }
  if (request?.githubEnvironment !== expectedEnvironment) {
    problems.push("$.githubEnvironment:MISMATCH");
  }
  validateWindow(
    request?.issuedAt,
    request?.expiresAt,
    now,
    problems,
    24 * 60 * 60_000,
  );
  validateGithub(request?.github, problems);
  validateRailway(request?.railway, problems);
  validateEvidenceRefs(request?.evidence, request?.candidateSha, problems);
  validateApprovalRefs(request?.approvals, problems, { requireApprovals });
  if (problems.length > 0) fail("GO_PROMOTION_REQUEST_INVALID", problems);
  return deepFreeze(structuredClone(request));
}

/**
 * Binds the exact UTF-8 bytes reopened by the trusted executor to the parsed
 * request, its content-addressed R2 reference and its raw SHA-256. Callers may
 * keep a parsed copy for dispatch ergonomics, but it is never trusted unless it
 * is semantically identical to the reopened bytes.
 */
export function verifyPromotionRequestBytes(
  request,
  requestBytes,
  requestSource,
  { now = new Date().toISOString() } = {},
) {
  const problems = [];
  exactKeys(requestSource, REQUEST_SOURCE_KEYS, "$source", problems);
  if (!(requestBytes instanceof Uint8Array)) {
    problems.push("$bytes:UINT8_ARRAY_REQUIRED");
  }
  const bytes =
    requestBytes instanceof Uint8Array ? Buffer.from(requestBytes) : null;
  if (bytes === null || bytes.length < 2 || bytes.length > MAX_REQUEST_BYTES) {
    problems.push("$bytes:SIZE_INVALID");
  }

  let parsed = null;
  if (
    bytes !== null &&
    bytes.length >= 2 &&
    bytes.length <= MAX_REQUEST_BYTES
  ) {
    try {
      parsed = parseStrictJson(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch {
      problems.push("$bytes:STRICT_JSON_INVALID");
    }
  }
  if (!plainObject(parsed)) problems.push("$bytes:OBJECT_REQUIRED");

  let declaredDigest = null;
  let parsedDigest = null;
  try {
    declaredDigest = canonicalSha256(request);
  } catch {
    problems.push("$request:CANONICALIZATION_INVALID");
  }
  try {
    parsedDigest = canonicalSha256(parsed);
  } catch {
    problems.push("$bytes:CANONICALIZATION_INVALID");
  }
  if (
    declaredDigest !== null &&
    parsedDigest !== null &&
    declaredDigest !== parsedDigest
  ) {
    problems.push("$bytes:DECLARED_REQUEST_MISMATCH");
  }

  const rawSha256 =
    bytes === null
      ? null
      : `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
  if (!SHA256.test(requestSource?.sha256 ?? "")) {
    problems.push("$source.sha256:INVALID");
  } else if (rawSha256 !== requestSource.sha256) {
    problems.push("$source.sha256:BYTES_MISMATCH");
  }
  const expectedRef =
    rawSha256 !== null && FULL_SHA.test(parsed?.candidateSha ?? "")
      ? `r2:go-promotion/${parsed.candidateSha}/${rawSha256.slice("sha256:".length)}.manifest.json`
      : null;
  if (requestSource?.ref !== expectedRef) {
    problems.push("$source.ref:CONTENT_ADDRESS_MISMATCH");
  }
  if (problems.length > 0) {
    fail("GO_PROMOTION_REQUEST_BYTES_INVALID", problems);
  }

  const verifiedRequest = assertValidPromotionRequest(parsed, {
    expectedCandidateSha: request.candidateSha,
    expectedEnvironment: request.githubEnvironment,
    expectedReleaseId: request.releaseId,
    expectedRepository: request.repository,
    now,
  });
  return deepFreeze({
    request: verifiedRequest,
    source: {
      ref: requestSource.ref,
      sha256: rawSha256,
    },
  });
}

export function assertValidPromotionTrustPolicy(
  policy,
  { expectedRepository, expectedEnvironment = "go-promotion" } = {},
) {
  const problems = [];
  exactKeys(policy, TRUST_KEYS, "$", problems);
  if (policy?.schemaVersion !== TRUST_POLICY_SCHEMA_VERSION) {
    problems.push("$.schemaVersion:INVALID");
  }
  same(policy?.repository, expectedRepository, "$.repository", problems);
  same(policy?.environment, expectedEnvironment, "$.environment", problems);
  for (const name of [
    "evidenceKeyringSha256",
    "railwayIdentityPolicySha256",
    "receiptKeyringSha256",
  ]) {
    if (!SHA256.test(policy?.[name] ?? "")) {
      problems.push(`$.${name}:INVALID`);
    }
  }
  if (!SAFE_ID.test(policy?.signingKeyId ?? "")) {
    problems.push("$.signingKeyId:INVALID");
  }
  if (
    !Number.isSafeInteger(policy?.signingKeyVersion) ||
    policy.signingKeyVersion < 1
  ) {
    problems.push("$.signingKeyVersion:INVALID");
  }
  exactKeys(
    policy?.approvers,
    GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
    "$.approvers",
    problems,
  );
  const seen = new Set();
  for (const role of GO_PROMOTION_REQUIRED_APPROVAL_ROLES) {
    const actors = policy?.approvers?.[role];
    if (!Array.isArray(actors) || actors.length < 1) {
      problems.push(`$.approvers.${role}:EMPTY`);
      continue;
    }
    for (const actor of actors) {
      if (!LOGIN.test(actor ?? ""))
        problems.push(`$.approvers.${role}:ACTOR_INVALID`);
      const key = String(actor).toLowerCase();
      if (seen.has(key))
        problems.push(`$.approvers.${role}:ACTOR_ROLE_AMBIGUOUS`);
      seen.add(key);
    }
  }
  if (problems.length > 0) fail("GO_PROMOTION_TRUST_POLICY_INVALID", problems);
  return deepFreeze(structuredClone(policy));
}

export function assertTrustedApprovalActor(policy, role, actor) {
  const allowed = policy?.approvers?.[role];
  if (
    !Array.isArray(allowed) ||
    !allowed.some(
      (entry) => entry.toLowerCase() === String(actor).toLowerCase(),
    )
  ) {
    fail("GO_PROMOTION_APPROVER_NOT_TRUSTED", [`${role}:${actor}`]);
  }
  return actor;
}

export function parseAndValidateApprovalStatement(
  body,
  {
    repository,
    releaseId,
    candidateSha,
    role,
    evidenceDigest,
    requestNonce,
    now = new Date().toISOString(),
  },
) {
  let statement;
  try {
    statement = parseStrictJson(body);
  } catch {
    fail("GO_PROMOTION_APPROVAL_JSON_INVALID", [role]);
  }
  const problems = [];
  exactKeys(statement, APPROVAL_KEYS, "$", problems);
  if (statement?.schemaVersion !== APPROVAL_SCHEMA_VERSION) {
    problems.push("$.schemaVersion:INVALID");
  }
  if (statement?.kind !== "mawall-go-promotion-approval") {
    problems.push("$.kind:INVALID");
  }
  if (statement?.decision !== "APPROVE") problems.push("$.decision:INVALID");
  if (statement?.testOnly !== false) problems.push("$.testOnly:MUST_BE_FALSE");
  same(statement?.repository, repository, "$.repository", problems);
  same(statement?.releaseId, releaseId, "$.releaseId", problems);
  same(statement?.candidateSha, candidateSha, "$.candidateSha", problems);
  same(statement?.role, role, "$.role", problems);
  same(statement?.evidenceDigest, evidenceDigest, "$.evidenceDigest", problems);
  if (!SHA256.test(statement?.evidenceDigest ?? "")) {
    problems.push("$.evidenceDigest:INVALID");
  }
  if (
    !SAFE_NONCE.test(statement?.nonce ?? "") ||
    !statement.nonce.startsWith(`${requestNonce}:`)
  ) {
    problems.push("$.nonce:NOT_BOUND_TO_REQUEST");
  }
  validateWindow(
    statement?.approvedAt,
    statement?.expiresAt,
    now,
    problems,
    24 * 60 * 60_000,
  );
  if (problems.length > 0) fail("GO_PROMOTION_APPROVAL_INVALID", problems);
  return deepFreeze(structuredClone(statement));
}

export function buildApprovalStatement(input) {
  const statement = {
    approvedAt: input.approvedAt,
    candidateSha: input.candidateSha,
    decision: "APPROVE",
    evidenceDigest: input.evidenceDigest,
    expiresAt: input.expiresAt,
    kind: "mawall-go-promotion-approval",
    nonce: input.nonce,
    releaseId: input.releaseId,
    repository: input.repository,
    role: input.role,
    schemaVersion: APPROVAL_SCHEMA_VERSION,
    testOnly: false,
  };
  return `${canonicalJson(statement)}\n`;
}

export function promotionRequestDigest(request) {
  return canonicalSha256(request);
}

export const GO_PROMOTION_CANONICAL_RAILWAY_TARGETS = CANONICAL_RAILWAY_TARGETS;

function validateGithub(github, problems) {
  exactKeys(github, GITHUB_KEYS, "$.github", problems);
  for (const name of GITHUB_KEYS) {
    const run = github?.[name];
    const path = `$.github.${name}`;
    exactKeys(run, RUN_KEYS, path, problems);
    if (!Number.isSafeInteger(run?.runId) || run.runId < 1)
      problems.push(`${path}.runId:INVALID`);
    if (!Number.isSafeInteger(run?.runAttempt) || run.runAttempt < 1) {
      problems.push(`${path}.runAttempt:INVALID`);
    }
    if (!WORKFLOW_PATH.test(run?.workflowPath ?? "")) {
      problems.push(`${path}.workflowPath:INVALID`);
    }
    validateUniqueStrings(
      run?.requiredJobNames,
      `${path}.requiredJobNames`,
      problems,
    );
    validateUniqueStrings(
      run?.requiredArtifactNames,
      `${path}.requiredArtifactNames`,
      problems,
      { allowEmpty: false },
    );
  }
}

function validateRailway(railway, problems) {
  exactKeys(railway, RAILWAY_KEYS, "$.railway", problems);
  for (const target of RAILWAY_KEYS) {
    const value = railway?.[target];
    const path = `$.railway.${target}`;
    exactKeys(value, RAILWAY_TARGET_KEYS, path, problems);
    for (const key of RAILWAY_TARGET_KEYS) {
      if (
        typeof value?.[key] !== "string" ||
        value[key].length < 1 ||
        value[key].length > 160 ||
        /[\u0000-\u001f\u007f]/u.test(value[key])
      ) {
        problems.push(`${path}.${key}:INVALID`);
      }
      if (value?.[key] !== CANONICAL_RAILWAY_TARGETS[target][key]) {
        problems.push(`${path}.${key}:NOT_CANONICAL`);
      }
    }
  }
}

function validateEvidenceRefs(evidence, candidateSha, problems) {
  if (!Array.isArray(evidence)) {
    problems.push("$.evidence:INVALID");
    return;
  }
  if (evidence.length !== GO_PROMOTION_R2_EVIDENCE_CATEGORIES.length) {
    problems.push("$.evidence:COUNT_INVALID");
  }
  evidence.forEach((entry, index) => {
    const path = `$.evidence[${index}]`;
    exactKeys(entry, EVIDENCE_REF_KEYS, path, problems);
    if (entry?.category !== GO_PROMOTION_R2_EVIDENCE_CATEGORIES[index]) {
      problems.push(`${path}.category:ORDER_OR_VALUE_INVALID`);
    }
    const digest = SHA256.test(entry?.sha256 ?? "")
      ? entry.sha256.slice("sha256:".length)
      : null;
    const expectedKey =
      FULL_SHA.test(candidateSha ?? "") && digest !== null
        ? `go-promotion/${candidateSha}/${digest}.manifest.json`
        : null;
    if (
      !R2_KEY.test(entry?.key ?? "") ||
      entry.key.includes("..") ||
      entry.key.includes("//") ||
      entry.key !== expectedKey
    ) {
      problems.push(`${path}.key:INVALID`);
    }
    if (!SHA256.test(entry?.sha256 ?? ""))
      problems.push(`${path}.sha256:INVALID`);
  });
  const keys = evidence.map((entry) => entry?.key);
  if (new Set(keys).size !== keys.length)
    problems.push("$.evidence:KEY_REUSED");
}

function validateApprovalRefs(approvals, problems, { requireApprovals }) {
  if (!Array.isArray(approvals)) {
    problems.push("$.approvals:INVALID");
    return;
  }
  if (!requireApprovals && approvals.length === 0) return;
  if (approvals.length !== GO_PROMOTION_REQUIRED_APPROVAL_ROLES.length) {
    problems.push("$.approvals:COUNT_INVALID");
  }
  approvals.forEach((entry, index) => {
    const path = `$.approvals[${index}]`;
    exactKeys(entry, APPROVAL_REF_KEYS, path, problems);
    if (entry?.role !== GO_PROMOTION_REQUIRED_APPROVAL_ROLES[index]) {
      problems.push(`${path}.role:ORDER_OR_VALUE_INVALID`);
    }
    if (!Number.isSafeInteger(entry?.commentId) || entry.commentId < 1) {
      problems.push(`${path}.commentId:INVALID`);
    }
    if (!LOGIN.test(entry?.actor ?? "")) problems.push(`${path}.actor:INVALID`);
    if (!SHA256.test(entry?.bodySha256 ?? ""))
      problems.push(`${path}.bodySha256:INVALID`);
  });
  const ids = approvals.map((entry) => entry?.commentId);
  const actors = approvals.map((entry) => String(entry?.actor).toLowerCase());
  if (new Set(ids).size !== ids.length)
    problems.push("$.approvals:COMMENT_REUSED");
  if (new Set(actors).size !== actors.length)
    problems.push("$.approvals:ACTOR_REUSED");
}

function validateUniqueStrings(
  value,
  path,
  problems,
  { allowEmpty = false } = {},
) {
  if (!Array.isArray(value) || (!allowEmpty && value.length < 1)) {
    problems.push(`${path}:INVALID`);
    return;
  }
  for (const entry of value) {
    if (
      typeof entry !== "string" ||
      entry.length < 1 ||
      entry.length > 160 ||
      /[\u0000-\u001f\u007f]/u.test(entry)
    ) {
      problems.push(`${path}:ENTRY_INVALID`);
    }
  }
  if (new Set(value).size !== value.length) problems.push(`${path}:DUPLICATE`);
}

function validateWindow(start, end, now, problems, maxMs = 60 * 60_000) {
  const startMs = Date.parse(start);
  const endMs = Date.parse(end);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(startMs)) problems.push("$.issuedAt:INVALID");
  if (!Number.isFinite(endMs)) problems.push("$.expiresAt:INVALID");
  if (!Number.isFinite(nowMs)) problems.push("$verificationTime:INVALID");
  if (![startMs, endMs, nowMs].every(Number.isFinite)) return;
  if (startMs > nowMs + 5 * 60_000) problems.push("$:FROM_FUTURE");
  if (endMs <= nowMs) problems.push("$:EXPIRED");
  if (endMs <= startMs || endMs - startMs > maxMs)
    problems.push("$:WINDOW_INVALID");
}

function exactKeys(value, expected, path, problems) {
  if (!plainObject(value)) {
    problems.push(`${path}:OBJECT_REQUIRED`);
    return;
  }
  if (
    canonicalJson(Object.keys(value).sort()) !==
    canonicalJson([...expected].sort())
  ) {
    problems.push(`${path}:KEYS_INVALID`);
  }
}

function same(actual, expected, path, problems) {
  if (actual !== expected) problems.push(`${path}:MISMATCH`);
}

function fail(code, problems) {
  throw new GoPromotionRequestError(code, [...new Set(problems)]);
}

function plainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) deepFreeze(entry);
  }
  return value;
}

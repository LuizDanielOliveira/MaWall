import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  canonicalSha256,
} from "../lib/go-promotion-receipt.mjs";
import {
  GO_PROMOTION_R2_EVIDENCE_CATEGORIES,
  GoPromotionRequestError,
  assertTrustedApprovalActor,
  assertValidPromotionRequest,
  assertValidPromotionTrustPolicy,
  buildApprovalStatement,
  parseAndValidateApprovalStatement,
  verifyPromotionRequestBytes,
} from "../lib/go-promotion-request.mjs";

const SHA = "a".repeat(40);
const DIGEST = `sha256:${"b".repeat(64)}`;
const NOW = "2026-09-01T20:00:00.000Z";
const REPOSITORY = "LuizDanielOliveira/MaWall";
const RELEASE = "rel-go-2026-09-01";
const NONCE = "request-nonce-00000001";

function request() {
  return {
    approvals: GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role, index) => ({
      actor: `approver-${index}`,
      bodySha256: DIGEST,
      commentId: index + 1,
      role,
    })),
    candidateSha: SHA,
    evidence: GO_PROMOTION_R2_EVIDENCE_CATEGORIES.map((category) => {
      const evidenceDigest = canonicalSha256({ category });
      return {
        category,
        key: `go-promotion/${SHA}/${evidenceDigest.slice("sha256:".length)}.manifest.json`,
        sha256: evidenceDigest,
      };
    }),
    expiresAt: "2026-09-01T20:55:00.000Z",
    github: {
      ci: {
        requiredArtifactNames: ["ci-evidence"],
        requiredJobNames: ["Full static, database and integration suite"],
        runAttempt: 2,
        runId: 101,
        workflowPath: ".github/workflows/ci.yml",
      },
      security: {
        requiredArtifactNames: ["security-evidence"],
        requiredJobNames: [
          "Portable Semgrep SAST",
          "CodeQL JavaScript and TypeScript",
        ],
        runAttempt: 1,
        runId: 102,
        workflowPath: ".github/workflows/security.yml",
      },
    },
    githubEnvironment: "go-promotion",
    issuedAt: "2026-09-01T19:55:00.000Z",
    nonce: NONCE,
    railway: {
      production: {
        branch: "main",
        environment: "production",
        project: "zoological-energy",
        rootDirectory: "/restaurant-os",
      },
      staging: {
        branch: "main",
        environment: "staging",
        project: "zoological-energy",
        rootDirectory: "/restaurant-os",
      },
    },
    releaseId: RELEASE,
    repository: REPOSITORY,
    schemaVersion: 1,
    testOnly: false,
  };
}

function trustPolicy() {
  return {
    approvers: Object.fromEntries(
      GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role, index) => [
        role,
        [`approver-${index}`],
      ]),
    ),
    evidenceKeyringSha256: `sha256:${"1".repeat(64)}`,
    environment: "go-promotion",
    railwayIdentityPolicySha256: `sha256:${"2".repeat(64)}`,
    receiptKeyringSha256: `sha256:${"3".repeat(64)}`,
    repository: REPOSITORY,
    schemaVersion: 2,
    signingKeyId: "mawall-go-2026-01",
    signingKeyVersion: 1,
  };
}

test("accepts one exact, ordered, same-SHA promotion request", () => {
  const result = assertValidPromotionRequest(request(), {
    expectedRepository: REPOSITORY,
    expectedReleaseId: RELEASE,
    expectedCandidateSha: SHA,
    now: NOW,
  });
  assert.equal(
    result.evidence.length,
    GO_PROMOTION_R2_EVIDENCE_CATEGORIES.length,
  );
  assert.equal(Object.isFrozen(result), true);
});

test("reopened request bytes bind the parsed request, raw digest and content address", () => {
  const value = request();
  const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`, "utf8");
  const sha256 = rawSha256(bytes);
  const source = {
    ref: `r2:go-promotion/${SHA}/${sha256.slice("sha256:".length)}.manifest.json`,
    sha256,
  };
  const result = verifyPromotionRequestBytes(value, bytes, source, {
    now: NOW,
  });
  assert.deepEqual(result.request, value);
  assert.deepEqual(result.source, source);
  assert.equal(Object.isFrozen(result), true);
});

test("request bytes fail closed on byte, declaration, digest, ref and JSON ambiguity", () => {
  const value = request();
  const bytes = Buffer.from(JSON.stringify(value), "utf8");
  const sha256 = rawSha256(bytes);
  const source = {
    ref: `r2:go-promotion/${SHA}/${sha256.slice("sha256:".length)}.manifest.json`,
    sha256,
  };
  const attacks = [
    () => [value, Buffer.concat([bytes, Buffer.from(" ")]), source],
    () => [{ ...value, releaseId: "rel-go-tampered" }, bytes, source],
    () => [value, bytes, { ...source, sha256: `sha256:${"f".repeat(64)}` }],
    () => [
      value,
      bytes,
      { ...source, ref: source.ref.replace(SHA, "c".repeat(40)) },
    ],
    () => [
      value,
      Buffer.from(`{"schemaVersion":1,"schemaVersion":1}`, "utf8"),
      source,
    ],
  ];
  for (const attack of attacks) {
    const [declared, attackedBytes, attackedSource] = attack();
    assert.throws(
      () =>
        verifyPromotionRequestBytes(declared, attackedBytes, attackedSource, {
          now: NOW,
        }),
      (error) =>
        error instanceof GoPromotionRequestError &&
        error.code === "GO_PROMOTION_REQUEST_BYTES_INVALID",
    );
  }
});

test("request rejects cross-SHA, stale, simulated, reordered or reused evidence", () => {
  const mutations = [
    (value) => (value.candidateSha = "c".repeat(40)),
    (value) => (value.expiresAt = "2026-09-01T19:59:59.000Z"),
    (value) => (value.testOnly = true),
    (value) => (value.nonce = `nonce-${"x".repeat(90)}`),
    (value) => (value.railway.production.environment = "staging"),
    (value) => (value.github.ci.runAttempt = 0),
    (value) => value.evidence.reverse(),
    (value) => (value.evidence[1].key = value.evidence[0].key),
    (value) => {
      const digest = value.evidence[0].sha256.slice("sha256:".length);
      value.evidence[0].key = `go-promotion/${"c".repeat(40)}/${digest}.manifest.json`;
    },
  ];
  for (const mutate of mutations) {
    const value = request();
    mutate(value);
    assert.throws(
      () =>
        assertValidPromotionRequest(value, {
          expectedRepository: REPOSITORY,
          expectedReleaseId: RELEASE,
          expectedCandidateSha: SHA,
          now: NOW,
        }),
      (error) => error instanceof GoPromotionRequestError,
    );
  }
});

test("collection phase may omit approvals but never canonical Railway coordinates", () => {
  const value = request();
  value.approvals = [];
  assert.doesNotThrow(() =>
    assertValidPromotionRequest(value, {
      expectedRepository: REPOSITORY,
      expectedReleaseId: RELEASE,
      expectedCandidateSha: SHA,
      requireApprovals: false,
      now: NOW,
    }),
  );
  assert.throws(() =>
    assertValidPromotionRequest(value, {
      expectedRepository: REPOSITORY,
      expectedReleaseId: RELEASE,
      expectedCandidateSha: SHA,
      requireApprovals: true,
      now: NOW,
    }),
  );
});

test("trust policy requires five distinct role-bound GitHub identities", () => {
  const result = assertValidPromotionTrustPolicy(trustPolicy(), {
    expectedRepository: REPOSITORY,
  });
  assert.equal(
    assertTrustedApprovalActor(result, "OWNER", "APPROVER-0"),
    "APPROVER-0",
  );
  assert.throws(
    () => assertTrustedApprovalActor(result, "OWNER", "approver-1"),
    (error) => error.code === "GO_PROMOTION_APPROVER_NOT_TRUSTED",
  );
  const ambiguous = trustPolicy();
  ambiguous.approvers.SUPPORT = ["approver-0"];
  assert.throws(
    () =>
      assertValidPromotionTrustPolicy(ambiguous, {
        expectedRepository: REPOSITORY,
      }),
    (error) => error.code === "GO_PROMOTION_TRUST_POLICY_INVALID",
  );
  for (const name of [
    "evidenceKeyringSha256",
    "railwayIdentityPolicySha256",
    "receiptKeyringSha256",
  ]) {
    const invalid = trustPolicy();
    invalid[name] = `sha256:${"A".repeat(64)}`;
    assert.throws(
      () =>
        assertValidPromotionTrustPolicy(invalid, {
          expectedRepository: REPOSITORY,
        }),
      (error) => error.code === "GO_PROMOTION_TRUST_POLICY_INVALID",
    );
  }
});

test("approval statement is exact JSON bound to evidence, request and role", () => {
  const evidenceDigest = canonicalSha256([{ category: "github-ci" }]);
  const body = buildApprovalStatement({
    approvedAt: "2026-09-01T19:58:00.000Z",
    candidateSha: SHA,
    evidenceDigest,
    expiresAt: "2026-09-02T19:58:00.000Z",
    nonce: `${NONCE}:owner-approval`,
    releaseId: RELEASE,
    repository: REPOSITORY,
    role: "OWNER",
  });
  const result = parseAndValidateApprovalStatement(body, {
    repository: REPOSITORY,
    releaseId: RELEASE,
    candidateSha: SHA,
    role: "OWNER",
    evidenceDigest,
    requestNonce: NONCE,
    now: NOW,
  });
  assert.equal(result.decision, "APPROVE");
  assert.throws(
    () =>
      parseAndValidateApprovalStatement(body, {
        repository: REPOSITORY,
        releaseId: RELEASE,
        candidateSha: SHA,
        role: "SECURITY",
        evidenceDigest,
        requestNonce: NONCE,
        now: NOW,
      }),
    (error) => error.code === "GO_PROMOTION_APPROVAL_INVALID",
  );
  const duplicateRole = body.replace("{", '{"role":"SECURITY",');
  assert.throws(
    () =>
      parseAndValidateApprovalStatement(duplicateRole, {
        repository: REPOSITORY,
        releaseId: RELEASE,
        candidateSha: SHA,
        role: "OWNER",
        evidenceDigest,
        requestNonce: NONCE,
        now: NOW,
      }),
    (error) => error.code === "GO_PROMOTION_APPROVAL_JSON_INVALID",
  );
});

function rawSha256(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

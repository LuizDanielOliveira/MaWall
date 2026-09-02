import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { resolve } from "node:path";
import { test } from "node:test";

import {
  GoPromotionActivationError,
  loadCanonicalTrustDocument,
  reopenRequestBytes,
  runPromotionActivation,
} from "../lib/go-promotion-activation.mjs";
import { verifyCheckedOutCandidateWithoutExecution } from "../lib/go-promotion-git.mjs";
import {
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  canonicalJson,
  canonicalSha256,
} from "../lib/go-promotion-receipt.mjs";
import { sha256 } from "../lib/go-promotion-sources.mjs";
import { failureDecision } from "../run-go-promotion.mjs";

const CANDIDATE_SHA = "a".repeat(40);
const VERIFIER_SHA = "b".repeat(40);
const RELEASE = "rel-go-2026-09-01";
const REPOSITORY = "LuizDanielOliveira/MaWall";
const VERIFIER_REF = "refs/tags/go-promotion-verifier-v1";
const { publicKey } = generateKeyPairSync("ed25519");
const PUBLIC_KEY_PEM = publicKey.export({ format: "pem", type: "spki" });

function uuid(value) {
  return `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
}

function documents() {
  const receiptKeyring = {
    keys: [
      {
        algorithm: "Ed25519",
        keyId: "go-root",
        keyVersion: 1,
        notAfter: "2027-01-01T00:00:00.000Z",
        notBefore: "2026-01-01T00:00:00.000Z",
        publicKeyPem: PUBLIC_KEY_PEM,
        status: "ACTIVE",
      },
    ],
    schemaVersion: 1,
  };
  const evidenceKeyring = {
    keys: [
      {
        algorithm: "Ed25519",
        categories: ["program-truth"],
        keyId: "evidence-root",
        keyVersion: 1,
        notAfter: "2027-01-01T00:00:00.000Z",
        notBefore: "2026-01-01T00:00:00.000Z",
        publicKeyPem: PUBLIC_KEY_PEM,
        status: "ACTIVE",
        toolId: "program-truth-producer",
        workflowPath: ".github/workflows/program-truth.yml",
      },
    ],
    schemaVersion: 1,
  };
  const railwayIdentityPolicy = {
    environments: {
      production: { id: uuid(2), name: "production" },
      staging: { id: uuid(3), name: "staging" },
    },
    platformServices: {
      postgres: {
        id: uuid(4),
        instances: { production: uuid(5), staging: uuid(6) },
      },
      redis: {
        id: uuid(7),
        instances: { production: uuid(8), staging: uuid(9) },
      },
    },
    project: { id: uuid(1), name: "zoological-energy" },
    schemaVersion: 1,
    services: Object.fromEntries(
      GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service, index) => [
        service,
        {
          id: uuid(100 + index),
          instances: {
            production: uuid(200 + index),
            staging: uuid(300 + index),
          },
        },
      ]),
    ),
  };
  const trustPolicy = {
    approvers: Object.fromEntries(
      GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role, index) => [
        role,
        [`approver-${index}`],
      ]),
    ),
    environment: "go-promotion",
    evidenceKeyringSha256: canonicalSha256(evidenceKeyring),
    railwayIdentityPolicySha256: canonicalSha256(railwayIdentityPolicy),
    receiptKeyringSha256: canonicalSha256(receiptKeyring),
    repository: REPOSITORY,
    schemaVersion: 2,
    signingKeyId: "go-root",
    signingKeyVersion: 1,
  };
  return {
    evidenceKeyring,
    railwayIdentityPolicy,
    receiptKeyring,
    trustPolicy,
  };
}

function b64(value) {
  return Buffer.from(canonicalJson(value), "utf8").toString("base64");
}

test("activation binds all canonical trust roots and injects the no-execution candidate verifier", async () => {
  const docs = documents();
  const requestDocument = {
    candidateSha: CANDIDATE_SHA,
    githubEnvironment: "go-promotion",
    marker: "request",
    releaseId: RELEASE,
    repository: REPOSITORY,
  };
  const requestBytes = Buffer.from(canonicalJson(requestDocument), "utf8");
  const requestSha = sha256(requestBytes).slice("sha256:".length);
  const requestKey = `go-promotion/${CANDIDATE_SHA}/${requestSha}.manifest.json`;
  const candidateRoot = resolve("activation-candidate");
  const verifierRoot = resolve("activation-verifier");
  const outputDir = resolve("activation-output");
  const env = {
    GITHUB_READ_TOKEN: "github-read-token-long-enough",
    GITHUB_REF: VERIFIER_REF,
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_SHA: VERIFIER_SHA,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/go-promotion.yml@${VERIFIER_REF}`,
    GITHUB_WORKFLOW_SHA: VERIFIER_SHA,
    GO_PROMOTION_EVIDENCE_KEYRING_JCS_BASE64: b64(docs.evidenceKeyring),
    GO_PROMOTION_R2_ACCESS_KEY_ID: "a".repeat(32),
    GO_PROMOTION_R2_BUCKET: "mawall-go-promotion",
    GO_PROMOTION_R2_ENDPOINT: `https://${"a".repeat(32)}.r2.cloudflarestorage.com`,
    GO_PROMOTION_R2_SECRET_ACCESS_KEY: "s".repeat(32),
    GO_PROMOTION_RAILWAY_IDENTITY_POLICY_JCS_BASE64: b64(
      docs.railwayIdentityPolicy,
    ),
    GO_PROMOTION_RAILWAY_PRODUCTION_TOKEN: "production-token-long-enough",
    GO_PROMOTION_RAILWAY_STAGING_TOKEN: "staging-token-long-enough",
    GO_PROMOTION_RECEIPT_KEYRING_JCS_BASE64: b64(docs.receiptKeyring),
    GO_PROMOTION_TRUST_POLICY_JCS_BASE64: b64(docs.trustPolicy),
    GO_PROMOTION_VERIFIER_REF: VERIFIER_REF,
    GO_PROMOTION_VERIFIER_SHA: VERIFIER_SHA,
  };
  const executeCalls = [];
  const r2Objects = new Map([[requestKey, requestBytes]]);
  let githubClientCreations = 0;
  let gateInput;
  const receipt = { marker: "signed-receipt" };
  const activationInput = {
    candidateRoot,
    candidateSha: CANDIDATE_SHA,
    outputDir,
    releaseId: RELEASE,
    requestKey,
    requestSha256: requestSha,
    verifierRoot,
  };
  const dependencies = {
    collectAndSignPromotion: async (input, gateDependencies) => {
      gateInput = input;
      assert.equal(
        gateDependencies.verifyCheckedOutCandidate,
        verifyCheckedOutCandidateWithoutExecution,
      );
      return { receipt };
    },
    createGitHubReadClient: ({ repository, token }) => {
      githubClientCreations += 1;
      return {
        repository,
        token,
      };
    },
    createPromotionR2Client: () => ({
      get: async (key) => {
        const bytes = r2Objects.get(key);
        return bytes ? { arrayBuffer: async () => bytes } : null;
      },
    }),
    execute: async (_command, args, options) => {
      executeCalls.push({ args, env: options.env });
      if (args[0] === "rev-parse") {
        return {
          stdout: `${options.cwd === candidateRoot ? CANDIDATE_SHA : VERIFIER_SHA}\n`,
        };
      }
      return { stdout: "" };
    },
    now: () => "2026-09-01T20:00:00.000Z",
    realpath: async (path) => {
      if (path.endsWith("restaurant-os"))
        return resolve(verifierRoot, "restaurant-os");
      return path;
    },
    receiptSigner: Object.freeze({ sign: async () => ({}) }),
    verifyGoPromotionReceipt: () => ({
      decision: "GO",
      keyId: "go-root",
      keyVersion: 1,
      promotionEligible: true,
      valid: true,
    }),
  };
  const result = await runPromotionActivation(
    activationInput,
    env,
    dependencies,
  );

  assert.equal(result.decision.decision, "GO");
  assert.equal(result.decision.promotionEligible, true);
  assert.equal(result.receipt, receipt);
  assert.deepEqual(gateInput.request, requestDocument);
  assert.deepEqual(Buffer.from(gateInput.requestBytes), requestBytes);
  assert.equal(gateInput.requestSource.sha256, `sha256:${requestSha}`);
  assert.equal(gateInput.githubClient.repository, REPOSITORY);
  assert.deepEqual(gateInput.trustedVerifier, {
    ref: VERIFIER_REF,
    sha: VERIFIER_SHA,
  });
  assert.equal(executeCalls.length, 5);
  assert.deepEqual(executeCalls.at(-1).args, [
    "cat-file",
    "-e",
    `${CANDIDATE_SHA}^{commit}`,
  ]);
  for (const call of executeCalls) {
    assert.equal(
      Object.keys(call.env).some((name) =>
        /TOKEN|SECRET|AUTHORIZATION|GO_PROMOTION/u.test(name),
      ),
      false,
    );
  }

  const wrongReleaseBytes = Buffer.from(
    canonicalJson({ ...requestDocument, releaseId: "rel-cross-release" }),
    "utf8",
  );
  const wrongReleaseSha = sha256(wrongReleaseBytes).slice("sha256:".length);
  const wrongReleaseKey = `go-promotion/${CANDIDATE_SHA}/${wrongReleaseSha}.manifest.json`;
  r2Objects.set(wrongReleaseKey, wrongReleaseBytes);
  await assert.rejects(
    runPromotionActivation(
      {
        ...activationInput,
        requestKey: wrongReleaseKey,
        requestSha256: wrongReleaseSha,
      },
      env,
      dependencies,
    ),
    (error) => error.code === "REQUEST_DISPATCH_TRUST_IDENTITY_MISMATCH",
  );
  assert.equal(githubClientCreations, 1);
});

test("activation fails before readers when the verifier cannot reopen the candidate commit", async () => {
  const input = {
    candidateRoot: resolve("missing-object-candidate"),
    candidateSha: CANDIDATE_SHA,
    outputDir: resolve("missing-object-output"),
    releaseId: RELEASE,
    requestKey: `go-promotion/${CANDIDATE_SHA}/${"c".repeat(64)}.manifest.json`,
    requestSha256: "c".repeat(64),
    verifierRoot: resolve("missing-object-verifier"),
  };
  const env = {
    GITHUB_REF: VERIFIER_REF,
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_SHA: VERIFIER_SHA,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/go-promotion.yml@${VERIFIER_REF}`,
    GITHUB_WORKFLOW_SHA: VERIFIER_SHA,
    GO_PROMOTION_VERIFIER_REF: VERIFIER_REF,
    GO_PROMOTION_VERIFIER_SHA: VERIFIER_SHA,
  };
  let readerCreated = false;
  await assert.rejects(
    runPromotionActivation(input, env, {
      createPromotionR2Client: () => {
        readerCreated = true;
        return {};
      },
      execute: async (_command, args, options) => {
        if (args[0] === "rev-parse") {
          return {
            stdout: `${options.cwd === input.candidateRoot ? CANDIDATE_SHA : VERIFIER_SHA}\n`,
          };
        }
        if (args[0] === "cat-file") throw new Error("missing candidate");
        return { stdout: "" };
      },
      realpath: async (path) => {
        if (path.endsWith("restaurant-os")) {
          return resolve(input.verifierRoot, "restaurant-os");
        }
        return path;
      },
    }),
    (error) => error.code === "VERIFIER_CANDIDATE_OBJECT_MISSING",
  );
  assert.equal(readerCreated, false);
});

test("activation refuses main/candidate workflow identity before any credentialed reader", async () => {
  const requestSha256 = "c".repeat(64);
  const input = {
    candidateRoot: resolve("identity-candidate"),
    candidateSha: CANDIDATE_SHA,
    outputDir: resolve("identity-output"),
    releaseId: RELEASE,
    requestKey: `go-promotion/${CANDIDATE_SHA}/${requestSha256}.manifest.json`,
    requestSha256,
    verifierRoot: resolve("identity-verifier"),
  };
  const env = {
    GITHUB_REF: VERIFIER_REF,
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_SHA: VERIFIER_SHA,
    GITHUB_WORKFLOW_REF: `${REPOSITORY}/.github/workflows/go-promotion.yml@${VERIFIER_REF}`,
    GITHUB_WORKFLOW_SHA: VERIFIER_SHA,
    GO_PROMOTION_VERIFIER_REF: VERIFIER_REF,
    GO_PROMOTION_VERIFIER_SHA: VERIFIER_SHA,
  };
  const cases = [
    [
      { ...env, GITHUB_REF: "refs/heads/main" },
      input,
      "GITHUB_REF_NOT_TRUSTED_VERIFIER",
    ],
    [{ ...env, GITHUB_SHA: CANDIDATE_SHA }, input, "GITHUB_SHA_NOT_VERIFIER"],
    [
      { ...env, GITHUB_WORKFLOW_SHA: CANDIDATE_SHA },
      input,
      "GITHUB_WORKFLOW_SHA_NOT_VERIFIER",
    ],
    [
      {
        ...env,
        GITHUB_SHA: CANDIDATE_SHA,
        GITHUB_WORKFLOW_SHA: CANDIDATE_SHA,
        GO_PROMOTION_VERIFIER_SHA: CANDIDATE_SHA,
      },
      input,
      "CANDIDATE_EQUALS_VERIFIER_SHA",
    ],
  ];
  for (const [hostEnv, candidate, expectedCode] of cases) {
    await assert.rejects(
      runPromotionActivation(candidate, hostEnv),
      (error) => error.code === expectedCode,
    );
  }
});

test("canonical roots reject ambiguity, cross-SHA refs and non-JCS bytes", async () => {
  const client = { get: async () => null };
  await assert.rejects(
    loadCanonicalTrustDocument(
      {
        base64: b64({ schemaVersion: 1 }),
        candidateSha: CANDIDATE_SHA,
        label: "TRUST_POLICY",
        ref: `r2:go-promotion/${CANDIDATE_SHA}/${"c".repeat(64)}.manifest.json`,
      },
      client,
    ),
    (error) => error.code === "TRUST_POLICY_SOURCE_EXACTLY_ONE_REQUIRED",
  );
  await assert.rejects(
    loadCanonicalTrustDocument(
      {
        base64: Buffer.from('{ "schemaVersion": 1 }').toString("base64"),
        candidateSha: CANDIDATE_SHA,
        label: "TRUST_POLICY",
      },
      client,
    ),
    (error) => error.code === "TRUST_POLICY_JCS_REQUIRED",
  );
  await assert.rejects(
    loadCanonicalTrustDocument(
      {
        candidateSha: CANDIDATE_SHA,
        label: "TRUST_POLICY",
        ref: `r2:go-promotion/${VERIFIER_SHA}/${"c".repeat(64)}.manifest.json`,
      },
      client,
    ),
    (error) => error.code === "TRUST_POLICY_REF_INVALID",
  );
});

test("request reopening rejects cross-digest bytes before parsing", async () => {
  const bytes = Buffer.from('{"request":true}', "utf8");
  const claimed = "c".repeat(64);
  await assert.rejects(
    reopenRequestBytes(
      { get: async () => ({ arrayBuffer: async () => bytes }) },
      {
        candidateSha: CANDIDATE_SHA,
        key: `go-promotion/${CANDIDATE_SHA}/${claimed}.manifest.json`,
        rawSha256: claimed,
      },
    ),
    (error) =>
      error instanceof GoPromotionActivationError &&
      error.code === "REQUEST_R2_DIGEST_MISMATCH",
  );
});

test("failure decisions expose only stable codes and public identity", () => {
  const secret = "Bearer secret-value-that-must-never-appear";
  const decision = failureDecision(
    new Error(secret),
    { candidateSha: CANDIDATE_SHA, releaseId: RELEASE },
    {
      GITHUB_REPOSITORY: REPOSITORY,
      GO_PROMOTION_R2_SECRET_ACCESS_KEY: secret,
      GO_PROMOTION_VERIFIER_SHA: VERIFIER_SHA,
    },
    "2026-09-01T20:00:00.000Z",
  );
  const serialized = JSON.stringify(decision);
  assert.equal(decision.decision, "NO_GO");
  assert.equal(decision.promotionEligible, false);
  assert.equal(serialized.includes(secret), false);
  assert.deepEqual(decision.blockerCodes, ["GO_PROMOTION_ACTIVATION_FAILED"]);
});

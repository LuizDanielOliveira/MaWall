import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import {
  GO_PROMOTION_CI_JOB_NAMES,
  GO_PROMOTION_SECURITY_JOB_NAMES,
  assertRailwayTargetTokens,
  assertTrustedVerifierIdentity,
  collectAndSignPromotion,
  collectPromotionEvidence,
  goPromotionCanonicalWorkflowSpec,
} from "../lib/go-promotion-gate.mjs";
import {
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES,
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
  canonicalSha256,
} from "../lib/go-promotion-receipt.mjs";
import { GO_PROMOTION_R2_EVIDENCE_CATEGORIES } from "../lib/go-promotion-request.mjs";

const SHA = "a".repeat(40);
const VERIFIER_SHA = "b".repeat(40);
const VERIFIER_REF = "refs/tags/go-promotion-verifier-2026-09-01";
const NOW = "2026-09-01T20:00:00.000Z";
const EXPIRES = "2026-09-01T20:30:00.000Z";
const NONCE = "request-nonce-00000001";
const REPOSITORY = "LuizDanielOliveira/MaWall";
const RELEASE = "rel-go-2026-09-01";
const RAILWAY_IDENTITY_POLICY = Object.freeze({
  environments: {
    production: { id: syntheticUuid(901), name: "production" },
    staging: { id: syntheticUuid(902), name: "staging" },
  },
  project: { id: syntheticUuid(900), name: "zoological-energy" },
  platformServices: {
    postgres: {
      id: syntheticUuid(4000),
      instances: {
        production: syntheticUuid(4100),
        staging: syntheticUuid(4200),
      },
    },
    redis: {
      id: syntheticUuid(4001),
      instances: {
        production: syntheticUuid(4101),
        staging: syntheticUuid(4201),
      },
    },
  },
  schemaVersion: 1,
  services: Object.fromEntries(
    GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service, index) => [
      service,
      {
        id: syntheticUuid(1000 + index),
        instances: {
          production: syntheticUuid(2000 + index),
          staging: syntheticUuid(3000 + index),
        },
      },
    ]),
  ),
});

function digest(label) {
  return canonicalSha256({ label });
}

function request() {
  const ciRun = { id: 101, run_attempt: 2 };
  const securityRun = { id: 102, run_attempt: 1 };
  return {
    approvals: GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role, index) => ({
      actor: `approver-${index}`,
      bodySha256: digest(`comment-${index}`),
      commentId: index + 201,
      role,
    })),
    candidateSha: SHA,
    evidence: GO_PROMOTION_R2_EVIDENCE_CATEGORIES.map((category) => {
      const sha256 = digest(category);
      return {
        category,
        key: `go-promotion/${SHA}/${sha256.slice("sha256:".length)}.manifest.json`,
        sha256,
      };
    }),
    expiresAt: EXPIRES,
    github: {
      ci: goPromotionCanonicalWorkflowSpec("ci", ciRun),
      security: goPromotionCanonicalWorkflowSpec("security", securityRun),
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

function githubClient() {
  return {
    getProtectedEnvironment: async () => ({ name: "go-promotion" }),
    getMainProtection: async () => ({
      rules: [{ ruleset_id: 1, type: "protected-main" }],
      rulesets: [{ bypass_actors: [], enforcement: "active", id: 1 }],
    }),
    getMainRef: async () => ({
      ref: "refs/heads/main",
      object: { type: "commit", sha: SHA },
    }),
    getWorkflowRun: async (runId) => ({
      id: runId,
      run_attempt: runId === 101 ? 2 : 1,
    }),
    getRunJobs: async () => [],
    getRunArtifacts: async () => [],
    reopenArtifactArchive: async ({
      digest: archiveSha256,
      id,
      workflowArtifact,
    }) => {
      if (workflowArtifact === undefined) {
        const payload = {
          path: `artifact-${id}.json`,
          sha256: digest(`artifact-file-${id}`),
          sizeInBytes: 1,
        };
        return {
          archiveSha256,
          archiveSizeInBytes: 123,
          artifactId: id,
          manifest: [payload],
          result: "REOPENED",
        };
      }
      const type = artifactType(workflowArtifact.name);
      const rawZap = type === "zap-baseline-raw";
      const semanticZap = type === "zap-baseline";
      const reportSha256 = digest("canonical-zap-report");
      const claims =
        rawZap || semanticZap
          ? {
              alertCount: 12,
              artifactType: type,
              criticalAlerts: 0,
              highAlerts: 0,
              reportPath: "report_json.json",
              sourceSha: workflowArtifact.candidateSha,
              target: "https://restaurant-os.up.railway.app",
            }
          : { fixture: "validated-by-client" };
      const payloads = rawZap
        ? [
            {
              path: "report_html.html",
              sha256: digest("canonical-zap-report-html"),
              sizeInBytes: 3,
            },
            {
              path: "report_json.json",
              sha256: reportSha256,
              sizeInBytes: 2,
            },
            {
              path: "report_md.md",
              sha256: digest("canonical-zap-report-markdown"),
              sizeInBytes: 4,
            },
          ]
        : [
            {
              path: semanticZap ? "report_json.json" : `artifact-${id}.json`,
              sha256: semanticZap
                ? reportSha256
                : digest(`artifact-file-${id}`),
              sizeInBytes: 1,
            },
          ];
      const manifestEntry = {
        path: "go-artifact-manifest.json",
        sha256: digest(`go-artifact-manifest-${id}`),
        sizeInBytes: 2,
      };
      return {
        archiveSha256,
        archiveSizeInBytes: 123,
        artifactId: id,
        manifest: (rawZap ? payloads : [...payloads, manifestEntry]).sort(
          (left, right) => left.path.localeCompare(right.path),
        ),
        result: "REOPENED",
        workflowArtifact: {
          artifactName: workflowArtifact.name,
          artifactType: type,
          candidateSha: workflowArtifact.candidateSha,
          claims,
          claimsSha256: canonicalSha256(claims),
          fileCount: payloads.length,
          filesSha256: canonicalSha256(payloads),
          kind: workflowArtifact.kind,
          manifestPath: rawZap ? null : "go-artifact-manifest.json",
          manifestSha256: rawZap ? null : manifestEntry.sha256,
          ...(rawZap || semanticZap ? { reportSha256 } : {}),
          result: "VERIFIED",
          runAttempt: workflowArtifact.runAttempt,
          runId: workflowArtifact.runId,
          schemaVersion: 1,
          workflowPath: workflowArtifact.workflowPath,
        },
      };
    },
    getIssueComment: async (commentId) => ({
      body: JSON.stringify({ commentId }),
      created_at: "2026-09-01T19:59:00.000Z",
      id: commentId,
    }),
  };
}

function dependencies(captured) {
  return {
    now: () => captured.now ?? NOW,
    approvalBodySha256: (body) => digest(body),
    assertCurrentMainRef: (ref, { expectedSha }) => {
      assert.equal(ref.object.sha, expectedSha);
      return ref;
    },
    assertProtectedEnvironment: (environment) => environment,
    assertProtectedMain: (proof) => proof,
    assertTrustedApprovalActor: (_policy, _role, actor) => actor,
    collectAuthenticatedRailwayInventory: async ({
      capturedAt,
      environment,
      expectedEnvironmentId,
      expectedProjectId,
      expectedServices,
      expectedPlatformServices,
    }) => ({
      inventory: {
        capturedAt,
        environment: { id: expectedEnvironmentId, name: environment },
        project: { id: expectedProjectId, name: "zoological-energy" },
        platformServices: ["postgres", "redis"].map((service) => ({
          environmentServiceInstanceId:
            expectedPlatformServices[service].instances[environment],
          railwayServiceId: expectedPlatformServices[service].id,
          railwayServiceName: service,
        })),
        services: Object.fromEntries(
          GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service, index) => [
            service,
            {
              currentDeployment: {
                deploymentId: syntheticUuid(
                  (environment === "production" ? 1 : 101) + index,
                ),
              },
              previousSuccessfulDeployment:
                service === "redpanda"
                  ? null
                  : {
                      deploymentId: syntheticUuid(
                        (environment === "production" ? 201 : 301) + index,
                      ),
                    },
              environmentServiceInstanceId:
                expectedServices[service].instances[environment],
              railwayServiceId: expectedServices[service].id,
            },
          ]),
        ),
        state: "AUTHENTICATED_COMPLETE",
      },
      captureSha256: digest(`railway-capture-${environment}-${capturedAt}`),
      sha256: digest(`railway-${environment}`),
    }),
    parseAndValidateApprovalStatement: (_body, options) => ({
      approvedAt: "2026-09-01T19:59:00.000Z",
      expiresAt: EXPIRES,
      nonce: `${NONCE}:${options.role.toLowerCase()}-approval`,
    }),
    readR2JsonManifest: async (_client, { key, expectedSha256 }) => ({
      document: {
        payload: {
          category: request().evidence.find((entry) => entry.key === key)
            ?.category,
        },
      },
      key,
      objectSha256: expectedSha256,
    }),
    signGoPromotionReceiptWithSigner: async (draft, options) => {
      captured.draft = draft;
      captured.signingOptions = options;
      return {
        ...draft,
        decision: "GO",
        evidenceDigest: canonicalSha256(draft.evidence),
        promotionEligible: true,
        signature: { keyId: "test" },
      };
    },
    verifyApprovalComment: (comment, { expectedActor }) => ({
      actor: expectedActor,
      commentId: comment.id,
      createdAt: comment.created_at,
      result: "VERIFIED",
    }),
    verifyCheckedOutCandidate: async (input) => {
      captured.git = input;
      return {
        candidateManifestDigest: digest("manifest"),
        programTruthDigest: digest("program"),
      };
    },
    verifyOperationalEvidenceManifest: (document, options) => ({
      candidateSha: SHA,
      capturedAt: "2026-09-01T19:50:00.000Z",
      category: options.category,
      expiresAt: EXPIRES,
      payloadSha256: digest(options.category),
      producer: {
        toolId: "GO-TOOL-TEST",
        toolSha: SHA,
        workflowPath: ".github/workflows/evidence.yml",
        workflowRunAttempt: 1,
        workflowRunId: 103,
      },
      document,
    }),
    verifyProducerWorkflowRun: (run, options) => {
      assert.equal(String(run.id), String(options.expectedRunId));
      assert.equal(options.expectedSha, SHA);
      return {
        attemptCompletedAt: "2026-09-01T19:51:00.000Z",
        attemptStartedAt: "2026-09-01T19:49:00.000Z",
        completedAt: "2026-09-01T19:51:00.000Z",
        createdAt: "2026-09-01T19:49:00.000Z",
        id: run.id,
        result: "VERIFIED",
        runAttempt: options.expectedRunAttempt,
      };
    },
    verifyProducerEvidenceArtifact: (_artifacts, options) => ({
      artifactDigest: digest(`producer-artifact-${options.category}`),
      artifactId: options.expectedRunId * 100,
      createdAt: "2026-09-01T19:50:00.000Z",
      expiresAt: EXPIRES,
      name: `go-evidence-${options.category}-${options.objectSha256.slice(7)}-${options.expectedRunId}-${options.expectedRunAttempt}`,
      objectSha256: options.objectSha256,
      runAttempt: options.expectedRunAttempt,
      sizeInBytes: 123,
    }),
    verifyProducerArtifactArchive: (archive, options) => ({
      ...archive,
      objectSha256: options.objectSha256,
      result: "VERIFIED",
    }),
    verifyWorkflowRunSnapshot: ({ run }, options) => ({
      artifacts: options.requiredArtifactNames.map((name, index) => ({
        digest: digest(`${run.id}-artifact-${index}`),
        id: index + 1,
        name,
        sizeInBytes: 123,
      })),
      jobs: options.requiredJobNames.map((name, index) => ({
        id: index + 1,
        name,
      })),
      result: "VERIFIED",
      run: {
        completedAt: "2026-09-01T19:45:00.000Z",
        createdAt: "2026-09-01T19:30:00.000Z",
        headSha: SHA,
        id: run.id,
        runAttempt: run.run_attempt,
        workflowPath: options.expectedWorkflowPath,
      },
    }),
  };
}

test("assembles all 26 sources in order and signs only after git and five approvals", async () => {
  const captured = {};
  const value = request();
  const result = await collectAndSignPromotion(
    {
      githubClient: githubClient(),
      projectRoot: "C:/workspace/restaurant-os",
      railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
      railwayTokens: railwayTokens(),
      r2Bucket: "mawall-evidence",
      r2Client: {},
      receiptSigner: testReceiptSigner(),
      ...requestBinding(value),
      trustPolicy: {
        signingKeyId: "mawall-go-root",
        signingKeyVersion: 1,
      },
      trustedKeyring: {},
      verificationNow: NOW,
    },
    dependencies(captured),
  );

  assert.equal(result.receipt.promotionEligible, true);
  assert.equal(
    captured.signingOptions.receiptSigner.sign instanceof Function,
    true,
  );
  assert.equal("privateKey" in captured.signingOptions, false);
  assert.deepEqual(
    captured.draft.evidence.map((entry) => entry.category),
    GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES,
  );
  assert.deepEqual(
    captured.draft.approvals.map((entry) => entry.role),
    GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  );
  assert.equal(captured.git.candidateSha, SHA);
  assert.equal(captured.git.programTruthClaims.category, "program-truth");
  assert.equal(
    captured.git.candidateManifestClaims.category,
    "candidate-manifest",
  );
  for (const entry of [
    ...captured.draft.evidence,
    ...captured.draft.approvals,
  ]) {
    assert.equal(entry.source.authenticated, true);
    assert.equal(entry.source.sanitized, true);
    assert.equal(entry.source.immutable, true);
    assert.equal(entry.source.verified, true);
  }
});

test("gate rejects a synchronous receipt completion boundary", async () => {
  const promotionInput = () => ({
    githubClient: githubClient(),
    projectRoot: "C:/workspace/restaurant-os",
    railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
    railwayTokens: railwayTokens(),
    r2Bucket: "mawall-evidence",
    r2Client: {},
    receiptSigner: testReceiptSigner(),
    ...requestBinding(),
    trustPolicy: {
      signingKeyId: "mawall-go-root",
      signingKeyVersion: 1,
    },
    trustedKeyring: {},
    verificationNow: NOW,
  });
  const deps = dependencies({});
  deps.signGoPromotionReceiptWithSigner = (draft) => ({
    ...draft,
    decision: "GO",
  });
  await assert.rejects(
    collectAndSignPromotion(promotionInput(), deps),
    (error) => error.code === "GO_PROMOTION_RECEIPT_SIGNER_NOT_ASYNC",
  );

  const throwingDeps = dependencies({});
  throwingDeps.signGoPromotionReceiptWithSigner = () => {
    throw new Error("synchronous signer failure");
  };
  await assert.rejects(
    collectAndSignPromotion(promotionInput(), throwingDeps),
    (error) => error.code === "GO_PROMOTION_RECEIPT_SIGNER_SYNC_FAILURE",
  );
});

test("request cannot shrink the canonical CI or security job/artifact coverage", async () => {
  const value = request();
  value.github.ci.requiredJobNames = value.github.ci.requiredJobNames.slice(1);
  await assert.rejects(
    collectAndSignPromotion(
      {
        githubClient: githubClient(),
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "bucket",
        r2Client: {},
        receiptSigner: testReceiptSigner(),
        ...requestBinding(value),
        trustPolicy: {},
        trustedKeyring: {},
        verificationNow: NOW,
      },
      dependencies({}),
    ),
    (error) => error.code === "GITHUB_RUN_SPEC_NOT_CANONICAL",
  );
});

test("trusted verifier input is an exact immutable tag identity distinct from the candidate", () => {
  assert.deepEqual(
    assertTrustedVerifierIdentity(
      { ref: VERIFIER_REF, sha: VERIFIER_SHA },
      SHA,
    ),
    { ref: VERIFIER_REF, sha: VERIFIER_SHA },
  );
  for (const [value, candidateSha, code] of [
    [undefined, SHA, "GO_PROMOTION_TRUSTED_VERIFIER_INVALID"],
    [
      { ref: VERIFIER_REF, sha: VERIFIER_SHA, wildcard: "*" },
      SHA,
      "GO_PROMOTION_TRUSTED_VERIFIER_INVALID",
    ],
    [
      { ref: "refs/heads/main", sha: VERIFIER_SHA },
      SHA,
      "GO_PROMOTION_TRUSTED_VERIFIER_REF_INVALID",
    ],
    [
      { ref: "refs/tags/go-promotion-verifier-*", sha: VERIFIER_SHA },
      SHA,
      "GO_PROMOTION_TRUSTED_VERIFIER_REF_INVALID",
    ],
    [
      { ref: VERIFIER_REF, sha: "short" },
      SHA,
      "GO_PROMOTION_TRUSTED_VERIFIER_SHA_INVALID",
    ],
    [
      { ref: VERIFIER_REF, sha: SHA },
      SHA,
      "GO_PROMOTION_TRUSTED_VERIFIER_EQUALS_CANDIDATE",
    ],
  ]) {
    assert.throws(
      () => assertTrustedVerifierIdentity(value, candidateSha),
      (error) => error.code === code,
    );
  }
});

test("approval body time must equal the immutable GitHub comment creation time", async () => {
  const deps = dependencies({});
  deps.parseAndValidateApprovalStatement = (_body, options) => ({
    approvedAt: "2026-09-01T19:58:00.000Z",
    expiresAt: EXPIRES,
    nonce: `${NONCE}:${options.role.toLowerCase()}-approval`,
  });
  await assert.rejects(
    collectAndSignPromotion(
      {
        evidenceTrustedKeyring: {},
        githubClient: githubClient(),
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "bucket",
        r2Client: {},
        receiptSigner: testReceiptSigner(),
        ...requestBinding(),
        trustPolicy: {},
        trustedKeyring: {},
        verificationNow: NOW,
      },
      deps,
    ),
    (error) => error.code === "GO_PROMOTION_APPROVAL_TIME_MISMATCH",
  );
});

test("main protection is reopened and must be unchanged immediately before signing", async () => {
  const client = githubClient();
  let protectionReads = 0;
  client.getMainProtection = async () => {
    protectionReads += 1;
    return {
      rules: [{ ruleset_id: 1, type: "protected-main" }],
      rulesets: [
        {
          bypass_actors: protectionReads < 3 ? [] : [{ actor_id: 5 }],
          enforcement: "active",
          id: 1,
        },
      ],
    };
  };
  await assert.rejects(
    collectAndSignPromotion(
      {
        evidenceTrustedKeyring: {},
        githubClient: client,
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "bucket",
        r2Client: {},
        receiptSigner: testReceiptSigner(),
        ...requestBinding(),
        trustPolicy: {},
        trustedKeyring: {},
        verificationNow: NOW,
      },
      dependencies({}),
    ),
    (error) =>
      error.code === "GO_PROMOTION_MAIN_PROTECTION_CHANGED_BEFORE_SIGNING",
  );
  assert.equal(protectionReads, 3);
});

test("environment tag proof is reopened with exact verifier ref and must not drift before signing", async () => {
  const client = githubClient();
  let environmentReads = 0;
  client.getProtectedEnvironment = async (_name, options) => {
    environmentReads += 1;
    assert.deepEqual(options, { trustedVerifierRef: VERIFIER_REF });
    return {
      generation: environmentReads < 3 ? 1 : 2,
      name: "go-promotion",
      verifierRef: VERIFIER_REF,
      verifierSha: VERIFIER_SHA,
    };
  };
  await assert.rejects(
    collectAndSignPromotion(
      {
        evidenceTrustedKeyring: {},
        githubClient: client,
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "bucket",
        r2Client: {},
        receiptSigner: testReceiptSigner(),
        ...requestBinding(),
        trustPolicy: {},
        trustedKeyring: {},
        verificationNow: NOW,
      },
      dependencies({}),
    ),
    (error) => error.code === "GO_PROMOTION_ENVIRONMENT_CHANGED_BEFORE_SIGNING",
  );
  assert.equal(environmentReads, 3);
});

test("canonical workflow specs include the complete current gate surface", () => {
  const ci = goPromotionCanonicalWorkflowSpec("ci", { id: 55, run_attempt: 3 });
  const security = goPromotionCanonicalWorkflowSpec("security", {
    id: 56,
    run_attempt: 2,
  });
  assert.equal(CI_JOB_NAMES_LENGTH(), 12);
  assert.equal(ci.requiredJobNames.length, GO_PROMOTION_CI_JOB_NAMES.length);
  assert.equal(ci.requiredArtifactNames.length, 10);
  assert.equal(
    security.requiredJobNames.length,
    GO_PROMOTION_SECURITY_JOB_NAMES.length,
  );
  assert.equal(security.requiredJobNames.length, 6);
  assert.equal(security.requiredArtifactNames.length, 3);
});

test("collection reopens every CI, security and producer artifact and binds internal manifests into evidence", async () => {
  const client = githubClient();
  const reopen = client.reopenArtifactArchive;
  const calls = [];
  client.reopenArtifactArchive = async (options) => {
    calls.push(options);
    return reopen(options);
  };
  const result = await collectPromotionEvidence(
    {
      evidenceTrustedKeyring: {},
      githubClient: client,
      projectRoot: "C:/workspace/restaurant-os",
      railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
      railwayTokens: railwayTokens(),
      r2Bucket: "mawall-evidence",
      r2Client: {},
      ...requestBinding(),
      verificationNow: NOW,
    },
    dependencies({}),
  );

  const ci = result.verification.authenticatedSources.github.ci;
  const security = result.verification.authenticatedSources.github.security;
  assert.equal(ci.artifactArchives.length, 10);
  assert.equal(security.artifactArchives.length, 3);
  assert.equal(calls.length, 13 + GO_PROMOTION_R2_EVIDENCE_CATEGORIES.length);
  for (const archive of [
    ...ci.artifactArchives,
    ...security.artifactArchives,
  ]) {
    assert.equal(archive.result, "REOPENED");
    assert.ok([2, 3].includes(archive.manifest.length));
    assert.equal(archive.workflowArtifact.result, "VERIFIED");
    if (archive.workflowArtifact.artifactType === "zap-baseline-raw") {
      assert.equal(archive.workflowArtifact.manifestSha256, null);
      assert.match(
        archive.workflowArtifact.reportSha256,
        /^sha256:[0-9a-f]{64}$/u,
      );
    } else {
      assert.match(
        archive.workflowArtifact.manifestSha256,
        /^sha256:[0-9a-f]{64}$/u,
      );
    }
  }

  const githubCiEvidence = result.evidence.find(
    (entry) => entry.category === "github-ci",
  );
  const mainProtectionProof =
    result.verification.authenticatedSources.github.mainProtection;
  const environmentProof =
    result.verification.authenticatedSources.github.environment;
  assert.equal(
    githubCiEvidence.source.sha256,
    canonicalSha256({ environmentProof, mainProtectionProof, snapshot: ci }),
  );
  const snapshotWithoutArchives = { ...ci };
  delete snapshotWithoutArchives.artifactArchives;
  assert.notEqual(
    githubCiEvidence.source.sha256,
    canonicalSha256({
      environmentProof,
      mainProtectionProof,
      snapshot: snapshotWithoutArchives,
    }),
  );
});

test("collection rejects a reopened CI/security archive without the semantic proof", async () => {
  const client = githubClient();
  const reopen = client.reopenArtifactArchive;
  let stripped = false;
  client.reopenArtifactArchive = async (options) => {
    const archive = await reopen(options);
    if (options.workflowArtifact !== undefined && !stripped) {
      stripped = true;
      const { workflowArtifact: _discarded, ...placeholder } = archive;
      return placeholder;
    }
    return archive;
  };
  await assert.rejects(
    collectPromotionEvidence(
      {
        evidenceTrustedKeyring: {},
        githubClient: client,
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "mawall-evidence",
        r2Client: {},
        ...requestBinding(),
        verificationNow: NOW,
      },
      dependencies({}),
    ),
    (error) => error.code === "GITHUB_WORKFLOW_ARTIFACT_ARCHIVE_INVALID",
  );
  assert.equal(stripped, true);
});

test("collection requires raw and bound ZAP artifacts to contain the same report", async () => {
  const client = githubClient();
  const reopen = client.reopenArtifactArchive;
  client.reopenArtifactArchive = async (options) => {
    const archive = await reopen(options);
    if (options.workflowArtifact?.name.startsWith("restaurant-os-zap-raw-")) {
      const claims = {
        ...archive.workflowArtifact.claims,
        alertCount: archive.workflowArtifact.claims.alertCount - 1,
      };
      return {
        ...archive,
        workflowArtifact: {
          ...archive.workflowArtifact,
          claims,
          claimsSha256: canonicalSha256(claims),
        },
      };
    }
    return archive;
  };
  await assert.rejects(
    collectPromotionEvidence(
      {
        evidenceTrustedKeyring: {},
        githubClient: client,
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "mawall-evidence",
        r2Client: {},
        ...requestBinding(),
        verificationNow: NOW,
      },
      dependencies({}),
    ),
    (error) => error.code === "GITHUB_ZAP_ARTIFACT_PAIR_MISMATCH",
  );
});

test("collection rejects a producer archive whose sole file does not match the R2 object", async () => {
  const deps = dependencies({});
  delete deps.verifyProducerArtifactArchive;
  await assert.rejects(
    collectPromotionEvidence(
      {
        evidenceTrustedKeyring: {},
        githubClient: githubClient(),
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "mawall-evidence",
        r2Client: {},
        ...requestBinding(),
        verificationNow: NOW,
      },
      deps,
    ),
    (error) => error.code === "GITHUB_PRODUCER_ARCHIVE_OBJECT_DIGEST_MISMATCH",
  );
});

test("collect is stable across verification time and reopens a shared producer run once", async () => {
  let producerReads = 0;
  const client = githubClient();
  const originalGetWorkflowRun = client.getWorkflowRun;
  client.getWorkflowRun = async (runId) => {
    if (runId === 103) producerReads += 1;
    return originalGetWorkflowRun(runId);
  };
  const input = {
    evidenceTrustedKeyring: {},
    githubClient: client,
    projectRoot: "C:/workspace/restaurant-os",
    railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
    railwayTokens: railwayTokens(),
    r2Bucket: "mawall-evidence",
    r2Client: {},
    ...requestBinding(),
  };
  const first = await collectPromotionEvidence(
    { ...input, verificationNow: NOW },
    dependencies({}),
  );
  const second = await collectPromotionEvidence(
    { ...input, verificationNow: "2026-09-01T20:05:00.000Z" },
    dependencies({ now: "2026-09-01T20:05:00.000Z" }),
  );
  assert.equal(first.evidenceDigest, second.evidenceDigest);
  assert.notEqual(first.captureEvidenceDigest, second.captureEvidenceDigest);
  assert.notEqual(
    first.verification.collectedAt,
    second.verification.collectedAt,
  );
  assert.equal(producerReads, 2);
});

test("tampered request bytes fail before any authenticated source is read", async () => {
  let sourceRead = false;
  const client = githubClient();
  for (const method of [
    "getMainRef",
    "getProtectedEnvironment",
    "getMainProtection",
    "getWorkflowRun",
    "getRunJobs",
    "getRunArtifacts",
  ]) {
    client[method] = async () => {
      sourceRead = true;
      throw new Error("must not run");
    };
  }
  const deps = dependencies({});
  deps.collectAuthenticatedRailwayInventory = async () => {
    sourceRead = true;
    throw new Error("must not run");
  };
  deps.readR2JsonManifest = async () => {
    sourceRead = true;
    throw new Error("must not run");
  };
  const binding = requestBinding();
  binding.requestBytes = Buffer.concat([
    binding.requestBytes,
    Buffer.from(" ", "utf8"),
  ]);
  await assert.rejects(
    collectPromotionEvidence(
      {
        evidenceTrustedKeyring: {},
        githubClient: client,
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: railwayTokens(),
        r2Bucket: "mawall-evidence",
        r2Client: {},
        ...binding,
        verificationNow: NOW,
      },
      deps,
    ),
    (error) => error.code === "GO_PROMOTION_REQUEST_BYTES_INVALID",
  );
  assert.equal(sourceRead, false);
});

test("Railway tokens are valid, distinct and rejected before collection", async () => {
  assert.equal(assertRailwayTargetTokens(railwayTokens()), true);
  for (const tokens of [
    { production: "same-token-value", staging: "same-token-value" },
    { production: "short", staging: "staging-token-unique" },
    { production: "production-token-unique", staging: "bad token value" },
  ]) {
    assert.throws(() => assertRailwayTargetTokens(tokens));
  }

  let sourceRead = false;
  const client = githubClient();
  for (const method of [
    "getMainRef",
    "getProtectedEnvironment",
    "getMainProtection",
    "getWorkflowRun",
    "getRunJobs",
    "getRunArtifacts",
  ]) {
    client[method] = async () => {
      sourceRead = true;
      throw new Error("must not run");
    };
  }
  const deps = dependencies({});
  deps.collectAuthenticatedRailwayInventory = async () => {
    sourceRead = true;
    throw new Error("must not run");
  };
  await assert.rejects(
    collectPromotionEvidence(
      {
        evidenceTrustedKeyring: {},
        githubClient: client,
        projectRoot: "C:/workspace/restaurant-os",
        railwayIdentityPolicy: RAILWAY_IDENTITY_POLICY,
        railwayTokens: {
          production: "same-token-value",
          staging: "same-token-value",
        },
        r2Bucket: "mawall-evidence",
        r2Client: {},
        ...requestBinding(),
        verificationNow: NOW,
      },
      deps,
    ),
  );
  assert.equal(sourceRead, false);
});

function CI_JOB_NAMES_LENGTH() {
  return GO_PROMOTION_CI_JOB_NAMES.length;
}

function syntheticUuid(value) {
  return `a0000000-a000-4000-8000-${value.toString(16).padStart(12, "0")}`;
}

function railwayTokens() {
  return {
    production: "production-token-unique",
    staging: "staging-token-unique",
  };
}

function testReceiptSigner() {
  return {
    sign: async () => {
      throw new Error("gate signing dependency should own the signer call");
    },
  };
}

function artifactType(name) {
  if (name.startsWith("web-browser-dist-")) return "web-dist";
  if (name.startsWith("web-browser-quality-evidence-")) {
    return "browser-quality-shard";
  }
  if (name.startsWith("web-browser-quality-final-")) {
    return "browser-quality-aggregate";
  }
  if (name.startsWith("restaurant-os-sbom-")) return "spdx-sbom";
  if (name.startsWith("restaurant-os-zap-raw-")) {
    return "zap-baseline-raw";
  }
  if (name.startsWith("restaurant-os-zap-baseline-")) return "zap-baseline";
  throw new Error(`unexpected artifact name: ${name}`);
}

function requestBinding(value = request()) {
  const requestBytes = Buffer.from(JSON.stringify(value), "utf8");
  const requestSha256 = `sha256:${createHash("sha256")
    .update(requestBytes)
    .digest("hex")}`;
  return {
    request: value,
    requestBytes,
    requestSource: {
      ref: `r2:go-promotion/${value.candidateSha}/${requestSha256.slice("sha256:".length)}.manifest.json`,
      sha256: requestSha256,
    },
    trustedVerifier: {
      ref: VERIFIER_REF,
      sha: VERIFIER_SHA,
    },
  };
}

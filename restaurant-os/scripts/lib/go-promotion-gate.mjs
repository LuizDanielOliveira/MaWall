import {
  GO_PROMOTION_EVIDENCE_CLAIM_KEYS,
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
  GO_PROMOTION_RECEIPT_KIND,
  GO_PROMOTION_RECEIPT_SCHEMA_VERSION,
  GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES,
  canonicalJson,
  canonicalSha256,
  goPromotionApprovalEvidenceDigest,
  signGoPromotionReceiptWithSigner,
} from "./go-promotion-receipt.mjs";
import {
  assertTrustedApprovalActor,
  parseAndValidateApprovalStatement,
  verifyPromotionRequestBytes,
} from "./go-promotion-request.mjs";
import {
  approvalBodySha256,
  assertCurrentMainRef,
  assertProtectedEnvironment,
  assertProtectedMain,
  verifyWorkflowArtifactArchive,
  verifyProducerArtifactArchive,
  verifyProducerEvidenceArtifact,
  verifyProducerWorkflowRun,
  verifyApprovalComment,
  verifyWorkflowRunSnapshot,
} from "./go-promotion-github.mjs";
import {
  assertValidRailwayIdentityPolicy,
  collectAuthenticatedRailwayInventory,
  readR2JsonManifest,
  verifyOperationalEvidenceManifest,
} from "./go-promotion-sources.mjs";
import { verifyCheckedOutCandidate } from "./go-promotion-git.mjs";

const CI_JOB_NAMES = Object.freeze([
  "Static checks and test suites (manual dispatch)",
  "Full static, database and integration suite",
  "Build exact web candidate for Chromium shards",
  ...["light", "dark"].flatMap((theme) =>
    [1, 2, 3, 4].map((shard) => `Chromium ${theme} shard ${shard}/4`),
  ),
  // Stable external check name. Actual evidence counts are independently verified as 269/538.
  "Aggregate exact 370-case Chromium evidence",
]);
const SECURITY_JOB_NAMES = Object.freeze([
  "Portable Semgrep SAST (manual dispatch)",
  // AUD-01: registry Semgrep is supplemental, not an accepted equivalent.
  // Any alternative needs a reviewed producer/triage/trust-policy contract;
  // keep CodeQL mandatory and keep skipped security jobs fail-closed below.
  "CodeQL JavaScript and TypeScript",
  "Locked dependency vulnerability audit",
  "Verified and unknown secret scan",
  "Generate immutable SPDX SBOM",
  "Passive OWASP ZAP production baseline",
]);
const CI_WORKFLOW = ".github/workflows/ci.yml";
const SECURITY_WORKFLOW = ".github/workflows/security.yml";
const FULL_SHA = /^[0-9a-f]{40}$/u;
const TRUSTED_VERIFIER_REF =
  /^refs\/tags\/go-promotion-verifier-[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/u;

export class GoPromotionGateError extends Error {
  constructor(code, problems = []) {
    super(code);
    this.name = "GoPromotionGateError";
    this.code = code;
    this.problems = Object.freeze([...problems]);
  }
}

export async function collectAndSignPromotion(
  {
    request: declaredRequest,
    requestBytes,
    requestSource: declaredRequestSource,
    trustPolicy,
    trustedKeyring,
    evidenceTrustedKeyring,
    receiptSigner,
    githubClient,
    r2Client,
    r2Bucket,
    projectRoot,
    railwayIdentityPolicy,
    railwayTokens,
    trustedVerifier,
    verificationNow = new Date().toISOString(),
  },
  dependencies = {},
) {
  const helpers = promotionHelpers(dependencies);
  const requestBinding = helpers.verifyRequest(
    declaredRequest,
    requestBytes,
    declaredRequestSource,
    { now: verificationNow },
  );
  const request = requestBinding.request;
  const requestSource = requestBinding.source;
  const verifiedTrustedVerifier = assertTrustedVerifierIdentity(
    trustedVerifier,
    request.candidateSha,
  );
  const collectionInput = {
    request,
    requestBytes,
    requestSource,
    githubClient,
    r2Client,
    r2Bucket,
    projectRoot,
    railwayIdentityPolicy,
    railwayTokens,
    evidenceTrustedKeyring,
    trustedVerifier: verifiedTrustedVerifier,
  };
  const initialCollection = await collectPromotionEvidence(
    { ...collectionInput, verificationNow },
    dependencies,
  );
  const initialApprovals = await collectApprovals({
    evidenceDigest: initialCollection.approvalEvidenceDigest,
    githubClient,
    helpers,
    now: helpers.now(),
    request,
    trustPolicy,
  });

  // Reopen every authenticated source after approvals. This catches deploys,
  // expired artifacts, changed R2 objects, policy drift and main movement.
  const finalCollection = await collectPromotionEvidence(
    { ...collectionInput, verificationNow: helpers.now() },
    dependencies,
  );
  if (
    finalCollection.approvalEvidenceDigest !==
    initialCollection.approvalEvidenceDigest
  ) {
    throw new GoPromotionGateError(
      "GO_PROMOTION_EVIDENCE_CHANGED_AFTER_APPROVAL",
    );
  }
  const approvals = await collectApprovals({
    evidenceDigest: finalCollection.approvalEvidenceDigest,
    githubClient,
    helpers,
    now: helpers.now(),
    request,
    trustPolicy,
  });
  if (canonicalSha256(approvals) !== canonicalSha256(initialApprovals)) {
    throw new GoPromotionGateError(
      "GO_PROMOTION_APPROVAL_CHANGED_BEFORE_SIGNING",
    );
  }

  await verifyCurrentMain(
    githubClient,
    request.candidateSha,
    helpers.assertMainRef,
  );
  const signingEnvironment = await verifyProtectedEnvironment(
    githubClient,
    request.githubEnvironment,
    verifiedTrustedVerifier,
    helpers.assertEnvironment,
  );
  if (
    canonicalSha256(signingEnvironment) !==
    canonicalSha256(
      finalCollection.verification.authenticatedSources.github.environment,
    )
  ) {
    throw new GoPromotionGateError(
      "GO_PROMOTION_ENVIRONMENT_CHANGED_BEFORE_SIGNING",
    );
  }
  const signingMainProtection = await verifyProtectedMain(
    githubClient,
    helpers.assertMainProtection,
  );
  if (
    canonicalSha256(signingMainProtection) !==
    canonicalSha256(
      finalCollection.verification.authenticatedSources.github.mainProtection,
    )
  ) {
    throw new GoPromotionGateError(
      "GO_PROMOTION_MAIN_PROTECTION_CHANGED_BEFORE_SIGNING",
    );
  }
  const signingNow = helpers.now();
  assertSigningWindow(
    signingNow,
    finalCollection.verification.collectedAt,
    request.expiresAt,
  );
  const receiptExpiresAt = receiptExpiry(
    signingNow,
    request.expiresAt,
    finalCollection.evidence,
  );
  const draft = {
    approvalEvidenceDigest: finalCollection.approvalEvidenceDigest,
    approvals,
    blockers: [],
    candidateSha: request.candidateSha,
    evidence: finalCollection.evidence,
    expiresAt: receiptExpiresAt,
    issuedAt: signingNow,
    kind: GO_PROMOTION_RECEIPT_KIND,
    nonce: request.nonce,
    requestRef: requestSource.ref,
    requestSha256: requestSource.sha256,
    releaseId: request.releaseId,
    repository: request.repository,
    schemaVersion: GO_PROMOTION_RECEIPT_SCHEMA_VERSION,
    testOnly: false,
  };
  const signingOptions = {
    expectedCandidateSha: request.candidateSha,
    expectedReleaseId: request.releaseId,
    expectedRepository: request.repository,
    expectedRequestRef: requestSource.ref,
    expectedRequestSha256: requestSource.sha256,
    keyId: trustPolicy.signingKeyId,
    keyVersion: trustPolicy.signingKeyVersion,
    now: signingNow,
    receiptSigner,
    trustedKeyring,
  };
  let pendingReceipt;
  try {
    pendingReceipt = helpers.sign(draft, signingOptions);
  } catch {
    throw new GoPromotionGateError("GO_PROMOTION_RECEIPT_SIGNER_SYNC_FAILURE", [
      "receiptSigner.sign:SYNCHRONOUS_THROW_FORBIDDEN",
    ]);
  }
  if (!(pendingReceipt instanceof Promise)) {
    throw new GoPromotionGateError("GO_PROMOTION_RECEIPT_SIGNER_NOT_ASYNC", [
      "receiptSigner.sign:PROMISE_REQUIRED",
    ]);
  }
  const receipt = await pendingReceipt;
  return Object.freeze({
    receipt,
    verification: Object.freeze({
      ...finalCollection.verification,
      approvedEvidenceCollectedAt: initialCollection.verification.collectedAt,
      evidenceDigest: receipt.evidenceDigest,
      signedAt: signingNow,
    }),
  });
}

export async function collectPromotionEvidence(
  {
    request: declaredRequest,
    requestBytes,
    requestSource: declaredRequestSource,
    githubClient,
    r2Client,
    r2Bucket,
    projectRoot,
    railwayIdentityPolicy,
    railwayTokens,
    evidenceTrustedKeyring,
    trustedVerifier,
    verificationNow = new Date().toISOString(),
  },
  dependencies = {},
) {
  const helpers = promotionHelpers(dependencies);
  const requestBinding = helpers.verifyRequest(
    declaredRequest,
    requestBytes,
    declaredRequestSource,
    { now: verificationNow },
  );
  const request = requestBinding.request;
  const requestSource = requestBinding.source;
  const verifiedTrustedVerifier = assertTrustedVerifierIdentity(
    trustedVerifier,
    request.candidateSha,
  );
  assertRailwayTargetTokens(railwayTokens);
  const verifiedRailwayIdentityPolicy = assertValidRailwayIdentityPolicy(
    railwayIdentityPolicy,
  );
  await verifyCurrentMain(
    githubClient,
    request.candidateSha,
    helpers.assertMainRef,
  );
  const environmentProof = await verifyProtectedEnvironment(
    githubClient,
    request.githubEnvironment,
    verifiedTrustedVerifier,
    helpers.assertEnvironment,
  );
  const mainProtectionProof = await verifyProtectedMain(
    githubClient,
    helpers.assertMainProtection,
  );
  const [ci, security] = await Promise.all([
    verifiedGitHubWorkflow(
      githubClient,
      request.github.ci,
      {
        candidateSha: request.candidateSha,
        kind: "ci",
        now: verificationNow,
      },
      helpers.verifyRun,
    ),
    verifiedGitHubWorkflow(
      githubClient,
      request.github.security,
      {
        candidateSha: request.candidateSha,
        kind: "security",
        now: verificationNow,
      },
      helpers.verifyRun,
    ),
  ]);

  const railwayProduction = await helpers.collectRailway(
    railwayOptions(
      request,
      "production",
      verificationNow,
      railwayTokens,
      verifiedRailwayIdentityPolicy,
    ),
  );
  const railwayStaging = await helpers.collectRailway(
    railwayOptions(
      request,
      "staging",
      verificationNow,
      railwayTokens,
      verifiedRailwayIdentityPolicy,
    ),
  );

  const producerRunReads = new Map();
  const verifiedR2Sources = await Promise.all(
    request.evidence.map(async (descriptor) => {
      const object = await helpers.readR2(r2Client, {
        key: descriptor.key,
        expectedSha256: descriptor.sha256,
        expectedCandidateSha: request.candidateSha,
      });
      const verified = helpers.verifyEvidence(object.document, {
        category: descriptor.category,
        repository: request.repository,
        releaseId: request.releaseId,
        candidateSha: request.candidateSha,
        now: verificationNow,
        trustedKeyring: evidenceTrustedKeyring,
      });
      const producerRun = await readProducerRun(
        githubClient,
        verified.producer,
        producerRunReads,
      );
      const producerProof = helpers.verifyProducerRun(producerRun.run, {
        attemptJobs: producerRun.jobs,
        expectedCapturedAt: verified.capturedAt,
        expectedRunAttempt: verified.producer.workflowRunAttempt,
        expectedRunId: verified.producer.workflowRunId,
        expectedSha: request.candidateSha,
        expectedWorkflowPath: verified.producer.workflowPath,
        now: verificationNow,
      });
      const producerArtifactProof = helpers.verifyProducerArtifact(
        producerRun.artifacts,
        {
          category: descriptor.category,
          expectedRunId: verified.producer.workflowRunId,
          expectedRunAttempt: verified.producer.workflowRunAttempt,
          expectedSha: request.candidateSha,
          now: verificationNow,
          objectSha256: object.objectSha256,
          attemptStartedAt: producerProof.attemptStartedAt,
          attemptCompletedAt: producerProof.attemptCompletedAt,
          runCompletedAt: producerProof.completedAt,
          runCreatedAt: producerProof.createdAt,
        },
      );
      const reopenedProducerArtifact = await reopenArtifact(
        githubClient,
        producerArtifactProof,
      );
      const producerArchiveProof = helpers.verifyProducerArchive(
        reopenedProducerArtifact,
        {
          artifactDigest: producerArtifactProof.artifactDigest,
          artifactId: producerArtifactProof.artifactId,
          artifactSizeInBytes: producerArtifactProof.sizeInBytes,
          objectSha256: object.objectSha256,
        },
      );
      return Object.freeze({
        evidence: buildEvidence({
          request,
          category: descriptor.category,
          claims: object.document.payload,
          issuedAt: verified.capturedAt,
          expiresAt: verified.expiresAt,
          source: {
            authenticated: true,
            immutable: true,
            ref: `r2+github:${descriptor.key}@run/${verified.producer.workflowRunId}/artifact/${producerArtifactProof.artifactId}`,
            sanitized: true,
            sha256: canonicalSha256({
              objectSha256: object.objectSha256,
              producerArtifactArchive: producerArchiveProof,
              producerArtifactDigest: producerArtifactProof.artifactDigest,
              producerArtifactId: producerArtifactProof.artifactId,
              producerRunAttempt: producerProof.runAttempt,
              producerRunId: producerProof.id,
            }),
            verified: true,
          },
        }),
        proof: Object.freeze({
          category: descriptor.category,
          key: descriptor.key,
          manifest: object.document,
          objectSha256: object.objectSha256,
          producerArchive: producerArchiveProof,
          producerArtifact: producerArtifactProof,
          producerRun: producerProof,
        }),
      });
    }),
  );
  const r2Evidence = verifiedR2Sources.map((entry) => entry.evidence);

  const evidenceByCategory = new Map(
    r2Evidence.map((entry) => [entry.category, entry]),
  );
  const directEvidence = new Map([
    [
      "github-ci",
      buildGitHubEvidence(
        request,
        "github-ci",
        ci,
        mainProtectionProof,
        environmentProof,
      ),
    ],
    [
      "github-security",
      buildGitHubEvidence(
        request,
        "github-security",
        security,
        mainProtectionProof,
        environmentProof,
      ),
    ],
    [
      "railway-production",
      buildRailwayEvidence(
        request,
        "railway-production",
        railwayProduction,
        verifiedRailwayIdentityPolicy,
      ),
    ],
    [
      "railway-staging",
      buildRailwayEvidence(
        request,
        "railway-staging",
        railwayStaging,
        verifiedRailwayIdentityPolicy,
      ),
    ],
  ]);
  const evidence = GO_PROMOTION_REQUIRED_EVIDENCE_CATEGORIES.map(
    (category) =>
      directEvidence.get(category) ?? evidenceByCategory.get(category),
  );
  if (evidence.some((entry) => entry === undefined)) {
    throw new GoPromotionGateError("GO_PROMOTION_EVIDENCE_ASSEMBLY_INCOMPLETE");
  }

  const candidateProof = await helpers.verifyCandidate({
    candidateSha: request.candidateSha,
    releaseId: request.releaseId,
    programTruthClaims: evidenceByCategory.get("program-truth")?.claims,
    candidateManifestClaims:
      evidenceByCategory.get("candidate-manifest")?.claims,
    schemaClaims: evidenceByCategory.get("schema")?.claims,
    restoreClaims: evidenceByCategory.get("restore")?.claims,
    projectRoot,
  });
  await verifyCurrentMain(
    githubClient,
    request.candidateSha,
    helpers.assertMainRef,
  );
  const collectedAt = helpers.now();
  assertCollectionWindow({
    collectedAt,
    evidence,
    expiresAt: request.expiresAt,
    startedAt: verificationNow,
  });
  const captureEvidenceDigest = canonicalSha256(evidence);
  const approvalEvidenceDigest = goPromotionApprovalEvidenceDigest(evidence);
  const evidenceDigest = approvalEvidenceDigest;
  return Object.freeze({
    approvalEvidenceDigest,
    captureEvidenceDigest,
    evidence: Object.freeze(evidence),
    evidenceDigest,
    verification: Object.freeze({
      candidateSha: request.candidateSha,
      collectedAt,
      approvalEvidenceDigest,
      captureEvidenceDigest,
      evidenceDigest,
      environment: request.githubEnvironment,
      trustedVerifier: verifiedTrustedVerifier,
      authenticatedSources: Object.freeze({
        candidate: candidateProof,
        github: Object.freeze({
          ci,
          environment: environmentProof,
          mainProtection: mainProtectionProof,
          security,
        }),
        operationalManifests: Object.freeze(
          verifiedR2Sources.map((entry) => entry.proof),
        ),
        railway: Object.freeze({
          identityPolicy: Object.freeze({
            policy: verifiedRailwayIdentityPolicy,
            sha256: canonicalSha256(verifiedRailwayIdentityPolicy),
          }),
          production: railwayProduction,
          staging: railwayStaging,
        }),
      }),
      requestRef: requestSource.ref,
      requestSha256: requestSource.sha256,
      r2Bucket,
    }),
  });
}

export function assertTrustedVerifierIdentity(value, candidateSha) {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.getPrototypeOf(value) !== Object.prototype ||
    canonicalJson(Object.keys(value).sort()) !== canonicalJson(["ref", "sha"])
  ) {
    throw new GoPromotionGateError("GO_PROMOTION_TRUSTED_VERIFIER_INVALID");
  }
  if (!TRUSTED_VERIFIER_REF.test(value.ref ?? "")) {
    throw new GoPromotionGateError("GO_PROMOTION_TRUSTED_VERIFIER_REF_INVALID");
  }
  if (!FULL_SHA.test(value.sha ?? "")) {
    throw new GoPromotionGateError("GO_PROMOTION_TRUSTED_VERIFIER_SHA_INVALID");
  }
  if (!FULL_SHA.test(candidateSha ?? "")) {
    throw new GoPromotionGateError("GO_PROMOTION_CANDIDATE_SHA_INVALID");
  }
  if (value.sha === candidateSha) {
    throw new GoPromotionGateError(
      "GO_PROMOTION_TRUSTED_VERIFIER_EQUALS_CANDIDATE",
    );
  }
  return Object.freeze({ ref: value.ref, sha: value.sha });
}

export function assertRailwayTargetTokens(tokens) {
  const valid = (value) =>
    typeof value === "string" &&
    value.length >= 16 &&
    value.length <= 1024 &&
    !/[\u0000-\u0020\u007f]/u.test(value);
  if (!valid(tokens?.production) || !valid(tokens?.staging)) {
    throw new GoPromotionGateError("RAILWAY_TARGET_TOKENS_INVALID");
  }
  if (tokens.production === tokens.staging) {
    throw new GoPromotionGateError("RAILWAY_TARGET_TOKENS_NOT_DISTINCT");
  }
  return true;
}

function promotionHelpers(dependencies) {
  return {
    approvalDigest: dependencies.approvalBodySha256 ?? approvalBodySha256,
    now: dependencies.now ?? (() => new Date().toISOString()),
    assertActor:
      dependencies.assertTrustedApprovalActor ?? assertTrustedApprovalActor,
    assertEnvironment:
      dependencies.assertProtectedEnvironment ?? assertProtectedEnvironment,
    assertMainProtection:
      dependencies.assertProtectedMain ?? assertProtectedMain,
    assertMainRef: dependencies.assertCurrentMainRef ?? assertCurrentMainRef,
    collectRailway:
      dependencies.collectAuthenticatedRailwayInventory ??
      collectAuthenticatedRailwayInventory,
    readR2: dependencies.readR2JsonManifest ?? readR2JsonManifest,
    parseApproval:
      dependencies.parseAndValidateApprovalStatement ??
      parseAndValidateApprovalStatement,
    sign:
      dependencies.signGoPromotionReceiptWithSigner ??
      signGoPromotionReceiptWithSigner,
    verifyApproval: dependencies.verifyApprovalComment ?? verifyApprovalComment,
    verifyCandidate:
      dependencies.verifyCheckedOutCandidate ?? verifyCheckedOutCandidate,
    verifyEvidence:
      dependencies.verifyOperationalEvidenceManifest ??
      verifyOperationalEvidenceManifest,
    verifyProducerRun:
      dependencies.verifyProducerWorkflowRun ?? verifyProducerWorkflowRun,
    verifyProducerArtifact:
      dependencies.verifyProducerEvidenceArtifact ??
      verifyProducerEvidenceArtifact,
    verifyProducerArchive:
      dependencies.verifyProducerArtifactArchive ??
      verifyProducerArtifactArchive,
    verifyRun:
      dependencies.verifyWorkflowRunSnapshot ?? verifyWorkflowRunSnapshot,
    verifyRequest:
      dependencies.verifyPromotionRequestBytes ?? verifyPromotionRequestBytes,
  };
}

async function collectApprovals({
  evidenceDigest,
  githubClient,
  helpers,
  now,
  request,
  trustPolicy,
}) {
  return Promise.all(
    request.approvals.map(async (descriptor) => {
      helpers.assertActor(trustPolicy, descriptor.role, descriptor.actor);
      const comment = await githubClient.getIssueComment(descriptor.commentId);
      const verifiedComment = helpers.verifyApproval(comment, {
        expectedActor: descriptor.actor,
        expectedBodySha256: descriptor.bodySha256,
      });
      const statement = helpers.parseApproval(comment.body, {
        repository: request.repository,
        releaseId: request.releaseId,
        candidateSha: request.candidateSha,
        role: descriptor.role,
        evidenceDigest,
        requestNonce: request.nonce,
        now,
      });
      if (
        Date.parse(statement.approvedAt) !==
          Date.parse(verifiedComment.createdAt) ||
        Date.parse(verifiedComment.createdAt) < Date.parse(request.issuedAt)
      ) {
        throw new GoPromotionGateError("GO_PROMOTION_APPROVAL_TIME_MISMATCH", [
          descriptor.role,
        ]);
      }
      return {
        approvedAt: statement.approvedAt,
        approverRef: `github-user:${descriptor.actor}`,
        candidateSha: request.candidateSha,
        decision: "APPROVE",
        evidenceDigest,
        expiresAt: statement.expiresAt,
        nonce: statement.nonce,
        releaseId: request.releaseId,
        role: descriptor.role,
        source: {
          authenticated: true,
          immutable: true,
          ref: `github-comment:${verifiedComment.commentId}`,
          sanitized: true,
          sha256: helpers.approvalDigest(comment.body),
          verified: true,
        },
        testOnly: false,
      };
    }),
  );
}

function assertCollectionWindow({
  collectedAt,
  evidence,
  expiresAt,
  startedAt,
}) {
  const startMs = Date.parse(startedAt);
  const endMs = Date.parse(collectedAt);
  const expiresMs = Date.parse(expiresAt);
  if (
    ![startMs, endMs, expiresMs].every(Number.isFinite) ||
    endMs < startMs ||
    endMs - startMs > 15 * 60_000 ||
    endMs >= expiresMs ||
    evidence.some((entry) => Date.parse(entry.expiresAt) <= endMs)
  ) {
    throw new GoPromotionGateError("GO_PROMOTION_COLLECTION_WINDOW_INVALID");
  }
}

function assertSigningWindow(signingNow, collectedAt, requestExpiresAt) {
  const signingMs = Date.parse(signingNow);
  const collectedMs = Date.parse(collectedAt);
  const requestMs = Date.parse(requestExpiresAt);
  if (
    ![signingMs, collectedMs, requestMs].every(Number.isFinite) ||
    signingMs < collectedMs ||
    signingMs - collectedMs > 5 * 60_000 ||
    signingMs >= requestMs
  ) {
    throw new GoPromotionGateError("GO_PROMOTION_SIGNING_WINDOW_INVALID");
  }
}

async function readProducerRun(client, producer, cache) {
  const runId = producer?.workflowRunId;
  const runAttempt = producer?.workflowRunAttempt;
  if (!Number.isSafeInteger(runId) || runId < 1) {
    throw new GoPromotionGateError("GO_PROMOTION_PRODUCER_RUN_ID_INVALID");
  }
  if (!Number.isSafeInteger(runAttempt) || runAttempt < 1) {
    throw new GoPromotionGateError("GO_PROMOTION_PRODUCER_RUN_ATTEMPT_INVALID");
  }
  const cacheKey = `${runId}:${runAttempt}`;
  if (!cache.has(cacheKey)) {
    cache.set(
      cacheKey,
      Promise.all([
        client.getWorkflowRun(runId),
        client.getRunJobs(runId, runAttempt),
        client.getRunArtifacts(runId),
      ]).then(([run, jobs, artifacts]) =>
        Object.freeze({ artifacts, jobs, run }),
      ),
    );
  }
  return cache.get(cacheKey);
}

async function verifyCurrentMain(client, candidateSha, verify) {
  const ref = await client.getMainRef();
  return verify(ref, { expectedSha: candidateSha });
}

function receiptExpiry(now, requestExpiry, evidence) {
  const nowMs = Date.parse(now);
  const requestMs = Date.parse(requestExpiry);
  const evidenceExpiryTimes = Array.isArray(evidence)
    ? evidence.map((entry) => Date.parse(entry?.expiresAt))
    : [];
  if (
    !Number.isFinite(nowMs) ||
    !Number.isFinite(requestMs) ||
    requestMs <= nowMs ||
    evidenceExpiryTimes.length === 0 ||
    evidenceExpiryTimes.some((value) => !Number.isFinite(value))
  ) {
    throw new GoPromotionGateError("GO_PROMOTION_RECEIPT_WINDOW_INVALID");
  }
  const expiresMs = Math.min(
    requestMs,
    nowMs + 60 * 60_000,
    ...evidenceExpiryTimes,
  );
  if (expiresMs <= nowMs) {
    throw new GoPromotionGateError("GO_PROMOTION_RECEIPT_WINDOW_INVALID");
  }
  return new Date(expiresMs).toISOString();
}

function railwayOptions(
  request,
  target,
  capturedAt,
  railwayTokens,
  railwayIdentityPolicy,
) {
  const config = request.railway[target];
  return {
    candidateSha: request.candidateSha,
    project: config.project,
    environment: config.environment,
    repository: request.repository,
    branch: config.branch,
    rootDirectory: config.rootDirectory,
    expectedProjectId: railwayIdentityPolicy.project.id,
    expectedEnvironmentId: railwayIdentityPolicy.environments[target].id,
    expectedServices: railwayIdentityPolicy.services,
    expectedPlatformServices: railwayIdentityPolicy.platformServices,
    railwayToken: railwayTokens?.[target],
    capturedAt,
  };
}

async function verifyProtectedEnvironment(
  client,
  name,
  trustedVerifier,
  verify,
) {
  const environment = await client.getProtectedEnvironment(name, {
    trustedVerifierRef: trustedVerifier.ref,
  });
  return verify(environment, {
    expectedName: name,
    expectedVerifierRef: trustedVerifier.ref,
    expectedVerifierSha: trustedVerifier.sha,
  });
}

async function verifyProtectedMain(client, verify) {
  const proof = await client.getMainProtection();
  return verify(proof, { expectedBranch: "main" });
}

async function verifiedGitHubWorkflow(client, spec, identity, verify) {
  const run = await client.getWorkflowRun(spec.runId);
  const canonicalSpec = canonicalWorkflowSpec(identity.kind, run);
  assertSameRunSpec(spec, canonicalSpec);
  const [jobs, artifacts] = await Promise.all([
    client.getRunJobs(spec.runId, spec.runAttempt),
    client.getRunArtifacts(spec.runId),
  ]);
  if (
    identity.kind === "security" &&
    jobs.some((job) => job.conclusion === "skipped")
  ) {
    throw new GoPromotionGateError("GITHUB_SECURITY_JOB_SKIPPED");
  }
  const snapshot = verify(
    { run, jobs, artifacts },
    {
      expectedSha: identity.candidateSha,
      expectedRunAttempt: canonicalSpec.runAttempt,
      expectedWorkflowPath: canonicalSpec.workflowPath,
      requiredJobNames: canonicalSpec.requiredJobNames,
      requiredArtifactNames: canonicalSpec.requiredArtifactNames,
      now: identity.now,
    },
  );
  const artifactArchives = await Promise.all(
    snapshot.artifacts.map((artifact) =>
      reopenArtifact(client, artifact, {
        candidateSha: identity.candidateSha,
        kind: identity.kind,
        name: artifact.name,
        runAttempt: snapshot.run.runAttempt,
        runId: snapshot.run.id,
        workflowPath: snapshot.run.workflowPath,
      }),
    ),
  );
  if (identity.kind === "security") {
    assertMatchingZapArtifacts(artifactArchives);
  }
  return Object.freeze({
    ...snapshot,
    artifactArchives: Object.freeze(artifactArchives),
  });
}

async function reopenArtifact(client, artifact, workflowArtifact) {
  if (typeof client?.reopenArtifactArchive !== "function") {
    throw new GoPromotionGateError("GITHUB_ARTIFACT_REOPEN_UNAVAILABLE");
  }
  const archive = await client.reopenArtifactArchive({
    digest: artifact?.digest ?? artifact?.artifactDigest,
    id: artifact?.id ?? artifact?.artifactId,
    sizeInBytes: artifact?.sizeInBytes,
    ...(workflowArtifact === undefined ? {} : { workflowArtifact }),
  });
  return workflowArtifact === undefined
    ? archive
    : verifyWorkflowArtifactArchive(archive, workflowArtifact);
}

function canonicalWorkflowSpec(kind, run) {
  if (
    !Number.isSafeInteger(run?.id) ||
    !Number.isSafeInteger(run?.run_attempt)
  ) {
    throw new GoPromotionGateError("GITHUB_RUN_IDENTITY_INVALID");
  }
  if (kind === "ci") {
    return {
      runId: run.id,
      runAttempt: run.run_attempt,
      workflowPath: CI_WORKFLOW,
      requiredJobNames: [...CI_JOB_NAMES],
      requiredArtifactNames: [
        `web-browser-dist-${run.id}-${run.run_attempt}`,
        ...["light", "dark"].flatMap((theme) =>
          [1, 2, 3, 4].map(
            (shard) =>
              `web-browser-quality-evidence-${theme}-${shard}-${run.id}-${run.run_attempt}`,
          ),
        ),
        `web-browser-quality-final-${run.id}-${run.run_attempt}`,
      ],
    };
  }
  if (kind === "security") {
    return {
      runId: run.id,
      runAttempt: run.run_attempt,
      workflowPath: SECURITY_WORKFLOW,
      requiredJobNames: [...SECURITY_JOB_NAMES],
      requiredArtifactNames: [
        `restaurant-os-sbom-${run.id}-${run.run_attempt}.spdx.json`,
        `restaurant-os-zap-raw-${run.id}-${run.run_attempt}`,
        `restaurant-os-zap-baseline-${run.id}-${run.run_attempt}`,
      ],
    };
  }
  throw new GoPromotionGateError("GITHUB_WORKFLOW_KIND_INVALID");
}

function assertMatchingZapArtifacts(archives) {
  const raw = archives.filter(
    (archive) => archive?.workflowArtifact?.artifactType === "zap-baseline-raw",
  );
  const bound = archives.filter(
    (archive) => archive?.workflowArtifact?.artifactType === "zap-baseline",
  );
  if (raw.length !== 1 || bound.length !== 1) {
    throw new GoPromotionGateError("GITHUB_ZAP_ARTIFACT_PAIR_MISSING");
  }
  const rawProof = raw[0].workflowArtifact;
  const boundProof = bound[0].workflowArtifact;
  const comparable = (proof) => ({
    alertCount: proof?.claims?.alertCount,
    criticalAlerts: proof?.claims?.criticalAlerts,
    highAlerts: proof?.claims?.highAlerts,
    reportPath: proof?.claims?.reportPath,
    reportSha256: proof?.reportSha256,
    sourceSha: proof?.claims?.sourceSha,
    target: proof?.claims?.target,
  });
  if (
    canonicalJson(comparable(rawProof)) !==
    canonicalJson(comparable(boundProof))
  ) {
    throw new GoPromotionGateError("GITHUB_ZAP_ARTIFACT_PAIR_MISMATCH");
  }
}

function assertSameRunSpec(actual, expected) {
  if (
    actual.runId !== expected.runId ||
    actual.runAttempt !== expected.runAttempt ||
    actual.workflowPath !== expected.workflowPath ||
    canonicalJson([...actual.requiredJobNames].sort()) !==
      canonicalJson([...expected.requiredJobNames].sort()) ||
    canonicalJson([...actual.requiredArtifactNames].sort()) !==
      canonicalJson([...expected.requiredArtifactNames].sort())
  ) {
    throw new GoPromotionGateError("GITHUB_RUN_SPEC_NOT_CANONICAL");
  }
}

function buildGitHubEvidence(
  request,
  category,
  snapshot,
  mainProtectionProof,
  environmentProof,
) {
  const isSecurity = category === "github-security";
  return buildEvidence({
    request,
    category,
    claims: isSecurity
      ? {
          conclusion: "success",
          fullSuite: true,
          headSha: request.candidateSha,
          sameSha: true,
          skippedJobs: 0,
        }
      : {
          conclusion: "success",
          fullSuite: true,
          headSha: request.candidateSha,
          sameSha: true,
        },
    issuedAt: snapshot.run.completedAt,
    expiresAt: githubEvidenceExpiry(
      snapshot.run.completedAt,
      request.expiresAt,
    ),
    source: {
      authenticated: true,
      immutable: true,
      ref: `github-actions:run/${snapshot.run.id}/attempt/${snapshot.run.runAttempt}`,
      sanitized: true,
      sha256: canonicalSha256({
        environmentProof,
        mainProtectionProof,
        snapshot,
      }),
      verified: true,
    },
  });
}

function githubEvidenceExpiry(completedAt, requestExpiresAt) {
  const completedMs = Date.parse(completedAt);
  const requestMs = Date.parse(requestExpiresAt);
  if (!Number.isFinite(completedMs) || !Number.isFinite(requestMs)) {
    throw new GoPromotionGateError("GITHUB_EVIDENCE_WINDOW_INVALID");
  }
  return new Date(
    Math.min(requestMs, completedMs + 24 * 60 * 60_000),
  ).toISOString();
}

function buildRailwayEvidence(
  request,
  category,
  result,
  railwayIdentityPolicy,
) {
  const target = category === "railway-production" ? "production" : "staging";
  const capturedAt = result.inventory?.capturedAt;
  return buildEvidence({
    request,
    category,
    claims: {
      capturedAt,
      captureSha256: result.captureSha256,
      deploymentIdsBound: true,
      deployments: railwayDeploymentIds(result.inventory),
      environmentId: railwayIdentityId(
        result.inventory?.environment?.id,
        "RAILWAY_ENVIRONMENT_ID_MISSING",
      ),
      expectedSha: request.candidateSha,
      findings: 0,
      identityPolicySha256: canonicalSha256(railwayIdentityPolicy),
      inventoryDigest: result.sha256,
      previousSuccessfulDeployments: railwayPreviousSuccessfulDeploymentIds(
        result.inventory,
      ),
      projectId: railwayIdentityId(
        result.inventory?.project?.id,
        "RAILWAY_PROJECT_ID_MISSING",
      ),
      serviceIds: railwayServiceIds(result.inventory),
      state: "AUTHENTICATED_COMPLETE",
    },
    issuedAt: capturedAt,
    expiresAt: request.expiresAt,
    source: {
      authenticated: true,
      immutable: true,
      ref: `railway:${target}/${request.candidateSha}/${result.captureSha256.slice(7)}`,
      sanitized: true,
      sha256: result.captureSha256,
      verified: true,
    },
  });
}

function railwayDeploymentIds(inventory) {
  return GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service) => {
    const deploymentId =
      inventory?.services?.[service]?.currentDeployment?.deploymentId;
    if (
      typeof deploymentId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
        deploymentId,
      )
    ) {
      throw new GoPromotionGateError("RAILWAY_DEPLOYMENT_ID_MISSING", [
        service,
      ]);
    }
    return { deploymentId, service };
  });
}

function railwayPreviousSuccessfulDeploymentIds(inventory) {
  return GO_PROMOTION_RAILWAY_RELEASE_SERVICES.filter(
    (service) => service !== "redpanda",
  ).map((service) => {
    const deploymentId =
      inventory?.services?.[service]?.previousSuccessfulDeployment
        ?.deploymentId;
    return {
      deploymentId: railwayIdentityId(
        deploymentId,
        "RAILWAY_PREVIOUS_SUCCESSFUL_DEPLOYMENT_ID_MISSING",
        service,
      ),
      service,
    };
  });
}

function railwayServiceIds(inventory) {
  return GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service) => ({
    service,
    serviceId: railwayIdentityId(
      inventory?.services?.[service]?.railwayServiceId,
      "RAILWAY_SERVICE_ID_MISSING",
      service,
    ),
  }));
}

function railwayIdentityId(value, code, detail) {
  if (
    typeof value !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
      value,
    )
  ) {
    throw new GoPromotionGateError(code, detail ? [detail] : []);
  }
  return value;
}

function buildEvidence({
  request,
  category,
  claims,
  issuedAt,
  expiresAt,
  source,
}) {
  if (!Array.isArray(GO_PROMOTION_EVIDENCE_CLAIM_KEYS?.[category])) {
    throw new GoPromotionGateError("GO_PROMOTION_CATEGORY_UNKNOWN", [category]);
  }
  return {
    candidateSha: request.candidateSha,
    category,
    claims,
    expiresAt,
    issuedAt,
    nonce: `${request.nonce}:${category}`,
    releaseId: request.releaseId,
    repository: request.repository,
    source,
    status: "PASS",
    testOnly: false,
  };
}

export const GO_PROMOTION_CI_JOB_NAMES = CI_JOB_NAMES;
export const GO_PROMOTION_SECURITY_JOB_NAMES = SECURITY_JOB_NAMES;
export { canonicalWorkflowSpec as goPromotionCanonicalWorkflowSpec };

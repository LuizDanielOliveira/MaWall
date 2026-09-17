import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";

import {
  GoPromotionGitHubError,
  approvalBodySha256,
  assertCurrentMainRef,
  assertProtectedEnvironment,
  assertProtectedMain,
  createWorkflowArtifactManifest,
  createGitHubReadClient,
  verifyApprovalComment,
  verifyProducerArtifactArchive,
  verifyProducerEvidenceArtifact,
  verifyProducerWorkflowRun,
  verifyWorkflowArtifactArchive,
  verifyWorkflowRunSnapshot,
} from "../lib/go-promotion-github.mjs";
import {
  canonicalJson,
  canonicalSha256,
} from "../lib/go-promotion-receipt.mjs";

const REPOSITORY = "MaWall-Org/MaWall";
const TOKEN = "github-test-token-never-leak";
const ENVIRONMENT_NAME = "go-production";
const WORKFLOW_PATH = ".github/workflows/go-promotion.yml";
const SHA = "a".repeat(40);
const OTHER_SHA = "b".repeat(40);
const VERIFIER_SHA = "c".repeat(40);
const VERIFIER_TAG = "go-promotion-verifier-2026-09-01";
const VERIFIER_REF = `refs/tags/${VERIFIER_TAG}`;
const ARTIFACT_DIGEST = `sha256:${"c".repeat(64)}`;
const CREATED_AT = "2026-09-01T20:00:00Z";
const UPDATED_AT = "2026-09-01T20:01:00Z";

function environment(overrides = {}) {
  return {
    can_admins_bypass: false,
    id: 1,
    name: ENVIRONMENT_NAME,
    protection_rules: [
      {
        id: 2,
        type: "required_reviewers",
        prevent_self_review: true,
        reviewers: [
          {
            type: "User",
            reviewer: { id: 99, login: "release-reviewer" },
          },
        ],
      },
    ],
    deployment_branch_policy: {
      protected_branches: false,
      custom_branch_policies: true,
    },
    html_url: "https://github.com/ignored",
    ...overrides,
  };
}

function sanitizedEnvironment(overrides = {}) {
  return {
    can_admins_bypass: false,
    id: 1,
    name: ENVIRONMENT_NAME,
    protection_rules: [
      {
        id: 2,
        type: "required_reviewers",
        prevent_self_review: true,
        reviewers: [{ id: 99, identity: "release-reviewer", type: "User" }],
      },
    ],
    deployment_branch_policy: {
      protected_branches: false,
      custom_branch_policies: true,
    },
    ...overrides,
  };
}

function deploymentBranchPolicy(overrides = {}) {
  return {
    id: 3,
    name: VERIFIER_TAG,
    type: "tag",
    node_id: "ignored",
    ...overrides,
  };
}

function protectedEnvironmentProof(overrides = {}) {
  return {
    environment: sanitizedEnvironment(),
    deploymentBranchPolicies: [deploymentBranchPolicy()],
    trustedVerifierRef: {
      ref: VERIFIER_REF,
      object: { type: "commit", sha: VERIFIER_SHA },
    },
    ...overrides,
  };
}

function environmentExpectation(overrides = {}) {
  return {
    expectedName: ENVIRONMENT_NAME,
    expectedVerifierRef: VERIFIER_REF,
    expectedVerifierSha: VERIFIER_SHA,
    ...overrides,
  };
}

function workflowRun(overrides = {}) {
  return {
    id: 10,
    name: "GO promotion",
    path: WORKFLOW_PATH,
    event: "workflow_dispatch",
    status: "completed",
    conclusion: "success",
    head_sha: SHA,
    head_branch: "main",
    run_number: 9,
    run_attempt: 1,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    logs_url: "https://api.github.com/ignored",
    ...overrides,
  };
}

function workflowJob(overrides = {}) {
  return {
    id: 11,
    run_id: 10,
    name: "CI integral",
    status: "completed",
    conclusion: "success",
    started_at: CREATED_AT,
    completed_at: UPDATED_AT,
    steps: [{ name: "ignored" }],
    ...overrides,
  };
}

function artifact(overrides = {}) {
  return {
    id: 21,
    name: "ci-evidence-10-1",
    size_in_bytes: 1234,
    expired: false,
    digest: ARTIFACT_DIGEST,
    created_at: CREATED_AT,
    updated_at: UPDATED_AT,
    expires_at: "2026-09-08T20:00:00Z",
    workflow_run: { id: 10, head_sha: SHA },
    archive_download_url: "https://api.github.com/ignored",
    ...overrides,
  };
}

function mainProtectionRules() {
  const common = {
    ruleset_id: 21083236,
    ruleset_source: "MaWall",
    ruleset_source_type: "Repository",
  };
  return [
    { ...common, type: "deletion" },
    { ...common, type: "non_fast_forward" },
    {
      ...common,
      type: "pull_request",
      parameters: { required_approving_review_count: 1 },
    },
    {
      ...common,
      type: "required_status_checks",
      parameters: {
        do_not_enforce_on_create: false,
        strict_required_status_checks_policy: true,
        required_status_checks: [
          {
            context: "Static checks and test suites",
            integration_id: 15368,
          },
          { context: "Portable Semgrep SAST", integration_id: 15368 },
        ],
      },
    },
  ];
}

function mainProtectionRuleset(overrides = {}) {
  return {
    id: 21083236,
    name: "Protect main",
    target: "branch",
    source_type: "Repository",
    source: "MaWall",
    enforcement: "active",
    bypass_actors: [],
    node_id: "ignored",
    ...overrides,
  };
}

function issueComment(overrides = {}) {
  return {
    id: 31,
    body: `Aprovo a promoção\nSHA ${SHA}`,
    user: {
      login: "LuizDanielOliveira",
      type: "User",
      avatar_url: "https://avatars.githubusercontent.com/ignored",
    },
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    html_url: "https://github.com/ignored",
    ...overrides,
  };
}

function response(body, { status = 200, redirected = false, url = "" } = {}) {
  return {
    status,
    redirected,
    url,
    async json() {
      return structuredClone(body);
    },
  };
}

function redirectResponse(location, url, overrides = {}) {
  return {
    body: null,
    headers: headerBag({ location }),
    redirected: false,
    status: 302,
    url,
    ...overrides,
  };
}

function archiveResponse(
  bytes,
  url,
  {
    body = streamBody([bytes]),
    contentLength = bytes.length,
    ...overrides
  } = {},
) {
  const headers = {};
  if (contentLength !== null) headers["content-length"] = String(contentLength);
  return {
    body,
    headers: headerBag(headers),
    redirected: false,
    status: 200,
    url,
    ...overrides,
  };
}

function headerBag(values) {
  const entries = new Map(
    Object.entries(values).map(([name, value]) => [
      name.toLowerCase(),
      String(value),
    ]),
  );
  return Object.freeze({
    get(name) {
      return entries.get(String(name).toLowerCase()) ?? null;
    },
  });
}

function streamBody(chunks) {
  return {
    getReader() {
      let index = 0;
      return {
        async read() {
          if (index >= chunks.length) return { done: true, value: undefined };
          const value = chunks[index];
          index += 1;
          return { done: false, value: new Uint8Array(value) };
        },
        releaseLock() {},
      };
    },
  };
}

function makeStoredZip(files) {
  const locals = [];
  const centrals = [];
  let localOffset = 0;
  for (const [name, declaredBytes] of files) {
    const nameBytes = Buffer.from(name, "utf8");
    const bytes = Buffer.from(declaredBytes);
    const checksum = crc32(bytes);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(10, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(bytes.length, 18);
    local.writeUInt32LE(bytes.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, bytes);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(0x0314, 4);
    central.writeUInt16LE(10, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(bytes.length, 20);
    central.writeUInt32LE(bytes.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    central.writeUInt32LE(localOffset, 42);
    centrals.push(central, nameBytes);
    localOffset += local.length + nameBytes.length + bytes.length;
  }
  const localBytes = Buffer.concat(locals);
  const centralBytes = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(localBytes.length, 16);
  return Buffer.concat([localBytes, centralBytes, eocd]);
}

function sha256(bytes) {
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

function sbomWorkflowArtifact(overrides = {}) {
  return {
    candidateSha: SHA,
    kind: "security",
    name: "restaurant-os-sbom-10-1.spdx.json",
    runAttempt: 1,
    runId: 10,
    workflowPath: ".github/workflows/security.yml",
    ...overrides,
  };
}

function makeCanonicalWorkflowZip(expected, claims, declaredFiles) {
  const payloadFiles = declaredFiles.map(([path, value]) => [
    path,
    Buffer.isBuffer(value) ? value : Buffer.from(value, "utf8"),
  ]);
  const built = createWorkflowArtifactManifest({
    claims,
    expected,
    files: new Map(payloadFiles),
  });
  return makeStoredZip([
    ["go-artifact-manifest.json", Buffer.from(built.text, "utf8")],
    ...payloadFiles,
  ]);
}

function browserCase(runIdentity, theme, ordinal) {
  const id = `${theme}-case-${String(ordinal).padStart(3, "0")}`;
  const shardIndex = (ordinal % 4) + 1;
  const document = {
    case: { id, ordinal, path: `/case/${ordinal}`, viewport: "desktop" },
    completedAt: CREATED_AT,
    error: null,
    fingerprints: { sourceSha: SHA },
    kind: "web-browser-quality-case",
    result: { failures: [] },
    runId: runIdentity,
    shard: { index: shardIndex, total: 4 },
    status: "passed",
    theme,
    version: 1,
  };
  const identity = createHash("sha256").update(id).digest("hex").slice(0, 12);
  return {
    document,
    path: `${runIdentity}/cases/${theme}/case-${String(ordinal + 1).padStart(
      3,
      "0",
    )}-${identity}.json`,
  };
}

function browserShard(runIdentity, theme, shardIndex, cases) {
  return {
    document: {
      caseIds: cases.map((entry) => entry.document.case.id),
      cases: cases.length,
      completedAt: CREATED_AT,
      failedCases: [],
      fingerprints: { sourceSha: SHA },
      kind: "web-browser-quality-shard",
      runId: runIdentity,
      shard: { index: shardIndex, total: 4 },
      status: "passed",
      theme,
      version: 1,
    },
    path: `${runIdentity}/shards/${theme}/shard-${String(shardIndex).padStart(
      3,
      "0",
    )}-of-004.json`,
  };
}

function makeSbomWorkflowArtifactZip({
  documentOverrides = {},
  manifestOverrides = {},
} = {}) {
  const expected = sbomWorkflowArtifact();
  const payloadPath = "restaurant-os.spdx.json";
  const payload = Buffer.from(
    JSON.stringify({
      SPDXID: "SPDXRef-DOCUMENT",
      creationInfo: { creators: ["Tool: syft"] },
      dataLicense: "CC0-1.0",
      documentNamespace: "https://spdx.org/spdxdocs/mawall-test",
      packages: [{ SPDXID: "SPDXRef-Package-mawall", name: "mawall" }],
      spdxVersion: "SPDX-2.3",
      ...documentOverrides,
    }),
    "utf8",
  );
  const files = [
    {
      path: payloadPath,
      sha256: sha256(payload),
      sizeInBytes: payload.length,
    },
  ];
  const manifest = {
    artifactName: expected.name,
    candidateSha: expected.candidateSha,
    claims: {
      artifactType: "spdx-sbom",
      documentPath: payloadPath,
      packageCount: 1,
      sourceSha: expected.candidateSha,
      spdxVersion: "SPDX-2.3",
    },
    files,
    kind: expected.kind,
    runAttempt: expected.runAttempt,
    runId: expected.runId,
    schemaVersion: 1,
    status: "PASS",
    workflowPath: expected.workflowPath,
    ...manifestOverrides,
  };
  const manifestBytes = Buffer.from(`${canonicalJson(manifest)}\n`, "utf8");
  return {
    expected,
    manifest,
    payload,
    zip: makeStoredZip([
      ["go-artifact-manifest.json", manifestBytes],
      [payloadPath, payload],
    ]),
  };
}

function archiveClient(zip) {
  const apiUrl =
    "https://api.github.com/repos/MaWall-Org/MaWall/actions/artifacts/21/zip";
  const archiveUrl =
    "https://productionresultssa0.blob.core.windows.net/actions-results/a.zip?sig=redacted";
  let calls = 0;
  return client(async () => {
    calls += 1;
    if (calls === 1) return redirectResponse(archiveUrl, apiUrl);
    return archiveResponse(zip, archiveUrl);
  });
}

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
  }
  return (value ^ 0xffffffff) >>> 0;
}

function client(fetcher, overrides = {}) {
  return createGitHubReadClient({
    repository: REPOSITORY,
    token: TOKEN,
    fetcher,
    ...overrides,
  });
}

function assertCode(error, code) {
  assert.ok(error instanceof GoPromotionGitHubError);
  assert.equal(error.code, code);
  return true;
}

function assertFrozen(value) {
  if (value === null || typeof value !== "object") return;
  assert.equal(Object.isFrozen(value), true);
  for (const child of Object.values(value)) assertFrozen(child);
}

function verifiedSnapshot(overrides = {}) {
  return {
    run: workflowRun(),
    jobs: [workflowJob()],
    artifacts: [artifact()],
    ...overrides,
  };
}

function verifySnapshot(snapshot = verifiedSnapshot(), options = {}) {
  return verifyWorkflowRunSnapshot(snapshot, {
    expectedSha: SHA,
    expectedRunAttempt: 1,
    expectedWorkflowPath: WORKFLOW_PATH,
    requiredJobNames: ["CI integral"],
    requiredArtifactNames: ["ci-evidence-10-1"],
    now: UPDATED_AT,
    ...options,
  });
}

test("authenticated read client sanitizes and freezes all supported GitHub evidence", async () => {
  const calls = [];
  const fetcher = async (input, options) => {
    calls.push({ input, options });
    const url = new URL(input);
    let body;
    if (
      url.pathname.endsWith(
        `/environments/${ENVIRONMENT_NAME}/deployment-branch-policies`,
      )
    ) {
      body = {
        total_count: 1,
        branch_policies: [deploymentBranchPolicy()],
      };
    } else if (url.pathname.endsWith(`/environments/${ENVIRONMENT_NAME}`)) {
      body = environment();
    } else if (url.pathname.endsWith(`/git/ref/tags/${VERIFIER_TAG}`)) {
      body = {
        ref: VERIFIER_REF,
        object: { type: "commit", sha: VERIFIER_SHA, url: "https://ignored" },
      };
    } else if (url.pathname.endsWith("/actions/runs/10/attempts/1/jobs")) {
      body = { total_count: 1, jobs: [workflowJob()] };
    } else if (url.pathname.endsWith("/actions/runs/10/artifacts")) {
      body = { total_count: 1, artifacts: [artifact()] };
    } else if (url.pathname.endsWith("/actions/runs/10")) {
      body = workflowRun();
    } else if (url.pathname.endsWith("/issues/comments/31")) {
      body = issueComment();
    } else if (url.pathname.endsWith("/git/ref/heads/main")) {
      body = {
        ref: "refs/heads/main",
        object: { type: "commit", sha: SHA, url: "https://ignored" },
      };
    } else if (url.pathname.endsWith("/rules/branches/main")) {
      body = [...mainProtectionRules()].reverse();
    } else if (url.pathname.endsWith("/rulesets/21083236")) {
      body = mainProtectionRuleset();
    } else {
      throw new Error(`unexpected route: ${url.pathname}`);
    }
    return response(body, { url: input });
  };

  const github = client(fetcher);
  const observedEnvironmentProof = await github.getProtectedEnvironment(
    ENVIRONMENT_NAME,
    {
      trustedVerifierRef: VERIFIER_REF,
    },
  );
  const observedRun = await github.getWorkflowRun(10);
  const observedJobs = await github.getRunJobs("10", 1);
  const observedArtifacts = await github.getRunArtifacts(10);
  const observedComment = await github.getIssueComment(31);
  const observedMain = await github.getMainRef();
  const observedMainProtection = await github.getMainProtection();

  assert.equal(calls.length, 10);
  for (const call of calls) {
    assert.equal(call.options.method, "GET");
    assert.equal(call.options.redirect, "manual");
    assert.equal(call.options.headers.Authorization, `Bearer ${TOKEN}`);
    assert.equal(call.options.headers.Accept, "application/vnd.github+json");
    assert.equal(new URL(call.input).origin, "https://api.github.com");
  }
  const policyCall = calls.find(({ input }) =>
    new URL(input).pathname.endsWith("/deployment-branch-policies"),
  );
  const jobsCall = calls.find(({ input }) =>
    new URL(input).pathname.endsWith("/jobs"),
  );
  const artifactsCall = calls.find(({ input }) =>
    new URL(input).pathname.endsWith("/artifacts"),
  );
  const branchRulesCall = calls.find(({ input }) =>
    new URL(input).pathname.endsWith("/rules/branches/main"),
  );
  const rulesetCall = calls.find(({ input }) =>
    new URL(input).pathname.endsWith("/rulesets/21083236"),
  );
  assert.equal(new URL(policyCall.input).searchParams.get("per_page"), "100");
  assert.equal(new URL(policyCall.input).searchParams.get("page"), "1");
  assert.equal(
    new URL(jobsCall.input).pathname.endsWith("/runs/10/attempts/1/jobs"),
    true,
  );
  assert.equal(new URL(jobsCall.input).searchParams.get("filter"), null);
  assert.equal(new URL(jobsCall.input).searchParams.get("per_page"), "100");
  assert.equal(
    new URL(artifactsCall.input).searchParams.get("per_page"),
    "100",
  );
  assert.equal(
    new URL(branchRulesCall.input).searchParams.get("per_page"),
    "100",
  );
  assert.equal(
    new URL(rulesetCall.input).searchParams.get("includes_parents"),
    "true",
  );

  assert.deepEqual(Object.keys(observedEnvironmentProof).sort(), [
    "deploymentBranchPolicies",
    "environment",
    "trustedVerifierRef",
  ]);
  assert.deepEqual(Object.keys(observedEnvironmentProof.environment).sort(), [
    "can_admins_bypass",
    "deployment_branch_policy",
    "id",
    "name",
    "protection_rules",
  ]);
  assert.deepEqual(
    Object.keys(observedEnvironmentProof.deploymentBranchPolicies[0]).sort(),
    ["id", "name", "type"],
  );
  assert.equal("logs_url" in observedRun, false);
  assert.equal("steps" in observedJobs[0], false);
  assert.equal("archive_download_url" in observedArtifacts[0], false);
  assert.equal("html_url" in observedComment, false);
  assert.equal("avatar_url" in observedComment.user, false);
  assert.deepEqual(Object.keys(observedMainProtection).sort(), [
    "rules",
    "rulesets",
  ]);
  assert.equal(observedMainProtection.rules[0].type, "deletion");
  assert.equal("node_id" in observedMainProtection.rulesets[0], false);
  for (const value of [
    github,
    observedEnvironmentProof,
    observedEnvironmentProof.trustedVerifierRef,
    observedRun,
    observedJobs,
    observedArtifacts,
    observedComment,
    observedMain,
    observedMainProtection,
  ]) {
    assertFrozen(value);
    assert.equal(JSON.stringify(value).includes(TOKEN), false);
  }

  const protectedEnvironment = assertProtectedEnvironment(
    observedEnvironmentProof,
    {
      expectedName: ENVIRONMENT_NAME,
      expectedVerifierRef: VERIFIER_REF,
      expectedVerifierSha: VERIFIER_SHA,
    },
  );
  const protectedMain = assertProtectedMain(observedMainProtection);
  const verified = verifySnapshot({
    run: observedRun,
    jobs: observedJobs,
    artifacts: observedArtifacts,
  });
  const approval = verifyApprovalComment(observedComment, {
    expectedActor: "LuizDanielOliveira",
    expectedBodySha256: approvalBodySha256(observedComment.body),
  });

  assert.deepEqual(protectedEnvironment.deploymentPolicy, {
    customBranchPolicies: true,
    name: VERIFIER_TAG,
    protectedBranches: false,
    ref: VERIFIER_REF,
    sha: VERIFIER_SHA,
    type: "tag",
  });
  assert.equal(protectedEnvironment.canAdminsBypass, false);
  assert.deepEqual(protectedEnvironment.requiredReviewers, {
    preventSelfReview: true,
    reviewers: [{ id: 99, identity: "release-reviewer", type: "User" }],
  });
  assert.equal(protectedMain.branch, "main");
  assert.equal(protectedMain.allowDeletions, false);
  assert.equal(protectedMain.allowForcePushes, false);
  assert.deepEqual(protectedMain.rulesets[0].bypass_actors, []);
  assert.equal(verified.result, "VERIFIED");
  assert.equal(verified.run.headSha, SHA);
  assert.equal(approval.result, "VERIFIED");
  assert.equal(observedMain.object.sha, SHA);
  assert.equal("body" in approval, false);
  assertFrozen(protectedEnvironment);
  assertFrozen(protectedMain);
  assertFrozen(verified);
  assertFrozen(approval);
});

test("artifact archive is reopened through one authenticated 302 and streamed without forwarding authorization", async () => {
  const file = Buffer.from('{"result":"PASS"}\n', "utf8");
  const zip = makeStoredZip([["evidence/result.json", file]]);
  const apiUrl =
    "https://api.github.com/repos/MaWall-Org/MaWall/actions/artifacts/21/zip";
  const archiveUrl =
    "https://productionresultssa0.blob.core.windows.net/actions-results/run/job/artifact.zip?sig=redacted";
  const calls = [];
  const github = client(async (input, options) => {
    calls.push({ input, options });
    if (input === apiUrl) return redirectResponse(archiveUrl, apiUrl);
    if (input === archiveUrl) {
      return archiveResponse(zip, archiveUrl, {
        body: streamBody([zip.subarray(0, 17), zip.subarray(17)]),
      });
    }
    throw new Error("unexpected route");
  });

  const proof = await github.reopenArtifactArchive({
    digest: sha256(zip),
    id: 21,
    sizeInBytes: zip.length,
  });

  assert.equal(calls.length, 2);
  assert.equal(calls[0].options.redirect, "manual");
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${TOKEN}`);
  assert.equal(calls[1].options.redirect, "manual");
  assert.equal(Object.hasOwn(calls[1].options.headers, "Authorization"), false);
  assert.deepEqual(proof, {
    archiveSha256: sha256(zip),
    archiveSizeInBytes: zip.length,
    artifactId: 21,
    manifest: [
      {
        path: "evidence/result.json",
        sha256: sha256(file),
        sizeInBytes: file.length,
      },
    ],
    result: "REOPENED",
  });
  assertFrozen(proof);
});

test("required workflow artifact binds canonical semantic manifest, run, attempt, SHA and SPDX counts", async () => {
  const fixture = makeSbomWorkflowArtifactZip();
  const proof = await archiveClient(fixture.zip).reopenArtifactArchive({
    digest: sha256(fixture.zip),
    id: 21,
    sizeInBytes: fixture.zip.length,
    workflowArtifact: fixture.expected,
  });
  const verified = verifyWorkflowArtifactArchive(proof, fixture.expected);

  assert.equal(verified.workflowArtifact.result, "VERIFIED");
  assert.equal(verified.workflowArtifact.artifactType, "spdx-sbom");
  assert.equal(verified.workflowArtifact.candidateSha, SHA);
  assert.equal(verified.workflowArtifact.runId, 10);
  assert.equal(verified.workflowArtifact.runAttempt, 1);
  assert.equal(verified.workflowArtifact.fileCount, 1);
  assert.equal(
    verified.workflowArtifact.filesSha256,
    canonicalSha256(
      verified.manifest.filter(
        (entry) => entry.path !== "go-artifact-manifest.json",
      ),
    ),
  );
  assertFrozen(verified);
});

test("canonical semantic contracts validate dist, browser shard, browser aggregate and ZAP payloads", async () => {
  const runIdentity = `10-1-${SHA}`;
  const distExpected = {
    candidateSha: SHA,
    kind: "ci",
    name: "web-browser-dist-10-1",
    runAttempt: 1,
    runId: 10,
    workflowPath: ".github/workflows/ci.yml",
  };
  const distZip = makeCanonicalWorkflowZip(
    distExpected,
    {
      artifactType: "web-dist",
      entrypoint: "index.html",
      fileCount: 2,
      sourceSha: SHA,
      versionPath: "version.json",
    },
    [
      [
        "index.html",
        `<!doctype html><html><head><meta name="app-commit" content="${SHA}" /></head><body></body></html>`,
      ],
      [
        "version.json",
        JSON.stringify({
          builtAt: CREATED_AT,
          commit: SHA,
          configFingerprint: `sha256:${"d".repeat(16)}`,
          service: "restaurant-os-web",
        }),
      ],
    ],
  );

  const lightCases = Array.from({ length: 185 }, (_, ordinal) =>
    browserCase(runIdentity, "light", ordinal),
  );
  const shardCases = lightCases.filter(
    (entry) => entry.document.shard.index === 1,
  );
  const shardSummary = browserShard(runIdentity, "light", 1, shardCases);
  const shardExpected = {
    ...distExpected,
    name: "web-browser-quality-evidence-light-1-10-1",
  };
  const shardZip = makeCanonicalWorkflowZip(
    shardExpected,
    {
      artifactType: "browser-quality-shard",
      caseCount: 47,
      failedCases: 0,
      runIdentity,
      shardIndex: 1,
      shardTotal: 4,
      sourceSha: SHA,
      theme: "light",
    },
    [...shardCases, shardSummary].map((entry) => [
      entry.path,
      JSON.stringify(entry.document),
    ]),
  );

  const darkCases = Array.from({ length: 185 }, (_, ordinal) =>
    browserCase(runIdentity, "dark", ordinal),
  );
  const allCases = [...lightCases, ...darkCases];
  const allShards = ["light", "dark"].flatMap((theme) =>
    [1, 2, 3, 4].map((shardIndex) =>
      browserShard(
        runIdentity,
        theme,
        shardIndex,
        allCases.filter(
          (entry) =>
            entry.document.theme === theme &&
            entry.document.shard.index === shardIndex,
        ),
      ),
    ),
  );
  const aggregateExpected = {
    ...distExpected,
    name: "web-browser-quality-final-10-1",
  };
  const aggregateZip = makeCanonicalWorkflowZip(
    aggregateExpected,
    {
      artifactType: "browser-quality-aggregate",
      failedCases: 0,
      runIdentity,
      sourceSha: SHA,
      themes: ["dark", "light"],
      totalCases: 370,
    },
    [
      ...[...allCases, ...allShards].map((entry) => [
        entry.path,
        JSON.stringify(entry.document),
      ]),
      [
        `${runIdentity}/final.json`,
        JSON.stringify({
          casesPerTheme: 185,
          fingerprints: { sourceSha: SHA },
          gate: "web-browser-quality",
          mode: "aggregated-evidence",
          runId: runIdentity,
          status: "passed",
          themes: { dark: { status: "passed" }, light: { status: "passed" } },
          totalCases: 370,
        }),
      ],
    ],
  );

  const zapExpected = {
    candidateSha: SHA,
    kind: "security",
    name: "restaurant-os-zap-baseline-10-1",
    runAttempt: 1,
    runId: 10,
    workflowPath: ".github/workflows/security.yml",
  };
  const zapZip = makeCanonicalWorkflowZip(
    zapExpected,
    {
      alertCount: 2,
      artifactType: "zap-baseline",
      criticalAlerts: 0,
      highAlerts: 0,
      reportPath: "report_json.json",
      sourceSha: SHA,
      target: "https://restaurant-os.up.railway.app",
    },
    [
      [
        "report_json.json",
        JSON.stringify({
          site: [
            {
              "@name": "https://restaurant-os.up.railway.app/",
              alerts: [
                { riskcode: "2", riskdesc: "Medium (High)" },
                { riskcode: "0", riskdesc: "Informational (High)" },
              ],
            },
          ],
        }),
      ],
    ],
  );

  for (const { expected, zip, type } of [
    { expected: distExpected, type: "web-dist", zip: distZip },
    { expected: shardExpected, type: "browser-quality-shard", zip: shardZip },
    {
      expected: aggregateExpected,
      type: "browser-quality-aggregate",
      zip: aggregateZip,
    },
    { expected: zapExpected, type: "zap-baseline", zip: zapZip },
  ]) {
    const proof = await archiveClient(zip).reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
      workflowArtifact: expected,
    });
    assert.equal(proof.workflowArtifact.artifactType, type);
    assert.equal(proof.workflowArtifact.result, "VERIFIED");
  }
});

test("trusted raw ZAP archive preserves provenance and fails closed", async () => {
  const expected = {
    candidateSha: SHA,
    kind: "security",
    name: "restaurant-os-zap-raw-10-1",
    runAttempt: 1,
    runId: 10,
    workflowPath: ".github/workflows/security.yml",
  };
  const makeRawZip = (alerts, { includeMarkdown = true } = {}) =>
    makeStoredZip([
      ["report_html.html", Buffer.from("<html>report</html>")],
      [
        "report_json.json",
        Buffer.from(
          JSON.stringify({
            site: [
              {
                "@name": "https://restaurant-os.up.railway.app/",
                alerts,
              },
            ],
          }),
        ),
      ],
      ...(includeMarkdown
        ? [["report_md.md", Buffer.from("# ZAP report")]]
        : []),
    ]);

  const valid = makeRawZip([
    { riskcode: "2", riskdesc: "Medium (High)" },
    { riskcode: "0", riskdesc: "Informational (High)" },
  ]);
  const proof = await archiveClient(valid).reopenArtifactArchive({
    digest: sha256(valid),
    id: 21,
    sizeInBytes: valid.length,
    workflowArtifact: expected,
  });
  assert.equal(proof.workflowArtifact.artifactType, "zap-baseline-raw");
  assert.equal(proof.workflowArtifact.claims.alertCount, 2);
  assert.equal(proof.workflowArtifact.claims.highAlerts, 0);
  assert.match(proof.workflowArtifact.reportSha256, /^sha256:[0-9a-f]{64}$/u);

  for (const { code, zip } of [
    {
      code: "GITHUB_ZAP_REPORT_BLOCKING_ALERT",
      zip: makeRawZip([{ riskcode: "3", riskdesc: "High (High)" }]),
    },
    {
      code: "GITHUB_ZAP_REPORT_RISK_INVALID",
      zip: makeRawZip([{ riskcode: "2", riskdesc: "High (High)" }]),
    },
    {
      code: "GITHUB_ZAP_RAW_FILES_MISMATCH",
      zip: makeRawZip([], { includeMarkdown: false }),
    },
  ]) {
    await assert.rejects(
      archiveClient(zip).reopenArtifactArchive({
        digest: sha256(zip),
        id: 21,
        sizeInBytes: zip.length,
        workflowArtifact: expected,
      }),
      (error) => error.code === code,
    );
  }
});

test("required workflow artifact rejects empty, placeholder, noncanonical and identity-drifting ZIPs", async () => {
  const fixture = makeSbomWorkflowArtifactZip();
  const placeholder = makeStoredZip([["placeholder.txt", Buffer.from("ok")]]);
  const empty = makeStoredZip([]);
  for (const zip of [empty, placeholder]) {
    await assert.rejects(
      archiveClient(zip).reopenArtifactArchive({
        digest: sha256(zip),
        id: 21,
        sizeInBytes: zip.length,
        workflowArtifact: fixture.expected,
      }),
      (error) =>
        [
          "GITHUB_ARTIFACT_ZIP_INVALID",
          "GITHUB_WORKFLOW_ARTIFACT_MANIFEST_MISSING",
          "GITHUB_WORKFLOW_ARTIFACT_PAYLOAD_EMPTY",
        ].includes(error.code),
    );
  }

  const wrongSha = makeSbomWorkflowArtifactZip({
    manifestOverrides: { candidateSha: OTHER_SHA },
  });
  await assert.rejects(
    archiveClient(wrongSha.zip).reopenArtifactArchive({
      digest: sha256(wrongSha.zip),
      id: 21,
      sizeInBytes: wrongSha.zip.length,
      workflowArtifact: fixture.expected,
    }),
    (error) =>
      assertCode(error, "GITHUB_WORKFLOW_ARTIFACT_MANIFEST_IDENTITY_MISMATCH"),
  );

  const wrongAttempt = makeSbomWorkflowArtifactZip({
    manifestOverrides: { runAttempt: 2 },
  });
  await assert.rejects(
    archiveClient(wrongAttempt.zip).reopenArtifactArchive({
      digest: sha256(wrongAttempt.zip),
      id: 21,
      sizeInBytes: wrongAttempt.zip.length,
      workflowArtifact: fixture.expected,
    }),
    (error) =>
      assertCode(error, "GITHUB_WORKFLOW_ARTIFACT_MANIFEST_IDENTITY_MISMATCH"),
  );

  const wrongClaims = makeSbomWorkflowArtifactZip({
    manifestOverrides: {
      claims: {
        artifactType: "spdx-sbom",
        documentPath: "restaurant-os.spdx.json",
        packageCount: 0,
        sourceSha: SHA,
        spdxVersion: "SPDX-2.3",
      },
    },
  });
  await assert.rejects(
    archiveClient(wrongClaims.zip).reopenArtifactArchive({
      digest: sha256(wrongClaims.zip),
      id: 21,
      sizeInBytes: wrongClaims.zip.length,
      workflowArtifact: fixture.expected,
    }),
    (error) => assertCode(error, "GITHUB_SBOM_CLAIMS_MISMATCH"),
  );

  const noncanonicalManifest = Buffer.from(
    `${JSON.stringify(fixture.manifest, null, 2)}\n`,
    "utf8",
  );
  const noncanonical = makeStoredZip([
    ["go-artifact-manifest.json", noncanonicalManifest],
    ["restaurant-os.spdx.json", fixture.payload],
  ]);
  await assert.rejects(
    archiveClient(noncanonical).reopenArtifactArchive({
      digest: sha256(noncanonical),
      id: 21,
      sizeInBytes: noncanonical.length,
      workflowArtifact: fixture.expected,
    }),
    (error) =>
      assertCode(error, "GITHUB_WORKFLOW_ARTIFACT_MANIFEST_NOT_CANONICAL"),
  );
});

test("artifact redirect target is HTTPS, portless, fragmentless and limited to public artifact hosts", async () => {
  const zip = makeStoredZip([["file.txt", Buffer.from("body")]]);
  const apiUrl =
    "https://api.github.com/repos/MaWall-Org/MaWall/actions/artifacts/21/zip";
  const refused = [
    "http://productionresultssa0.blob.core.windows.net/actions-results/a.zip",
    "https://user@productionresultssa0.blob.core.windows.net/actions-results/a.zip",
    "https://productionresultssa0.blob.core.windows.net:443/actions-results/a.zip",
    "https://productionresultssa0.blob.core.windows.net/actions-results/a.zip#fragment",
    "https://127.0.0.1/actions-results/a.zip",
    "https://evil.blob.core.windows.net/actions-results/a.zip",
    "https://productionresultssa0.blob.core.windows.net.evil.test/actions-results/a.zip",
    "https://productionresultssa0.blob.core.windows.net/not-actions-results/a.zip",
  ];

  for (const location of refused) {
    const github = client(async () => redirectResponse(location, apiUrl));
    await assert.rejects(
      github.reopenArtifactArchive({
        digest: sha256(zip),
        id: 21,
        sizeInBytes: zip.length,
      }),
      (error) => {
        assert.ok(error instanceof GoPromotionGitHubError);
        assert.ok(
          [
            "GITHUB_ARTIFACT_REDIRECT_HOST_REFUSED",
            "GITHUB_ARTIFACT_REDIRECT_PATH_INVALID",
            "GITHUB_ARTIFACT_REDIRECT_URL_INVALID",
          ].includes(error.code),
        );
        return true;
      },
    );
  }

  const archiveUrl =
    "https://productionresultssa1.blob.core.windows.net/actions-results/a.zip?sig=redacted";
  let calls = 0;
  const extraRedirect = client(async (input) => {
    calls += 1;
    if (calls === 1) return redirectResponse(archiveUrl, apiUrl);
    return redirectResponse(
      "https://productionresultssa2.blob.core.windows.net/actions-results/b.zip",
      input,
    );
  });
  await assert.rejects(
    extraRedirect.reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_EXTRA_REDIRECT_REFUSED"),
  );
  assert.equal(calls, 2);

  const not302 = client(async () =>
    redirectResponse(archiveUrl, apiUrl, { status: 301 }),
  );
  await assert.rejects(
    not302.reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_REDIRECT_REQUIRED"),
  );

  let leakCalls = 0;
  const tokenLeak = client(async (_input, options) => {
    leakCalls += 1;
    if (leakCalls === 1) return redirectResponse(archiveUrl, apiUrl);
    assert.equal(Object.hasOwn(options.headers, "Authorization"), false);
    throw new Error(`archive upstream echoed ${TOKEN}`);
  });
  await assert.rejects(
    tokenLeak.reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => {
      assertCode(error, "GITHUB_ARTIFACT_NETWORK_ERROR");
      assert.equal(error.message.includes(TOKEN), false);
      assert.equal(JSON.stringify(error).includes(TOKEN), false);
      return true;
    },
  );

  const secretNameZip = makeStoredZip([[`${TOKEN}.txt`, Buffer.from("body")]]);
  let secretCalls = 0;
  const secretName = client(async () => {
    secretCalls += 1;
    if (secretCalls === 1) return redirectResponse(archiveUrl, apiUrl);
    return archiveResponse(secretNameZip, archiveUrl);
  });
  await assert.rejects(
    secretName.reopenArtifactArchive({
      digest: sha256(secretNameZip),
      id: 21,
      sizeInBytes: secretNameZip.length,
    }),
    (error) => {
      assertCode(error, "GITHUB_SECRET_IN_RESPONSE");
      assert.equal(error.message.includes(TOKEN), false);
      return true;
    },
  );
});

test("artifact archive rejects digest, declared size, truncation, invalid ZIP and configured byte overflow", async () => {
  const zip = makeStoredZip([["file.txt", Buffer.from("body")]]);
  const apiUrl =
    "https://api.github.com/repos/MaWall-Org/MaWall/actions/artifacts/21/zip";
  const archiveUrl =
    "https://productionresultssa0.blob.core.windows.net/actions-results/a.zip?sig=redacted";
  const reopen = (archiveBytes, options = {}) => {
    let calls = 0;
    return client(async () => {
      calls += 1;
      if (calls === 1) return redirectResponse(archiveUrl, apiUrl);
      return archiveResponse(archiveBytes, archiveUrl, options);
    });
  };

  await assert.rejects(
    reopen(zip).reopenArtifactArchive({
      digest: sha256(Buffer.from("different")),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_DIGEST_MISMATCH"),
  );
  await assert.rejects(
    reopen(zip, { contentLength: zip.length + 1 }).reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_SIZE_MISMATCH"),
  );
  const truncated = zip.subarray(0, zip.length - 1);
  await assert.rejects(
    reopen(truncated, { contentLength: null }).reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_SIZE_MISMATCH"),
  );
  const malformedZip = Buffer.alloc(22);
  await assert.rejects(
    reopen(malformedZip).reopenArtifactArchive({
      digest: sha256(malformedZip),
      id: 21,
      sizeInBytes: malformedZip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_ZIP_INVALID"),
  );
  const bounded = client(
    () => {
      throw new Error("must fail before fetch");
    },
    { maxArtifactBytes: 22 },
  );
  await assert.rejects(
    bounded.reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_SIZE_LIMIT"),
  );
});

test("artifact stream timeout fails closed without reading an unbounded body", async () => {
  const zip = makeStoredZip([["file.txt", Buffer.from("body")]]);
  const apiUrl =
    "https://api.github.com/repos/MaWall-Org/MaWall/actions/artifacts/21/zip";
  const archiveUrl =
    "https://productionresultssa0.blob.core.windows.net/actions-results/a.zip?sig=redacted";
  let calls = 0;
  const stalledBody = {
    getReader() {
      return {
        read: () => new Promise(() => {}),
        releaseLock() {},
      };
    },
  };
  const github = client(
    async () => {
      calls += 1;
      if (calls === 1) return redirectResponse(archiveUrl, apiUrl);
      return archiveResponse(zip, archiveUrl, { body: stalledBody });
    },
    { timeoutMs: 5 },
  );
  await assert.rejects(
    github.reopenArtifactArchive({
      digest: sha256(zip),
      id: 21,
      sizeInBytes: zip.length,
    }),
    (error) => assertCode(error, "GITHUB_ARTIFACT_TIMEOUT"),
  );
});

test("producer archive requires exactly one regular file matching the R2 object digest", () => {
  const objectSha256 = sha256(Buffer.from("r2-object"));
  const archiveSha256 = sha256(Buffer.from("zip-archive"));
  const proof = {
    archiveSha256,
    archiveSizeInBytes: 123,
    artifactId: 21,
    manifest: [
      {
        path: "manifest.json",
        sha256: objectSha256,
        sizeInBytes: 9,
      },
    ],
    result: "REOPENED",
  };
  const verified = verifyProducerArtifactArchive(proof, {
    artifactDigest: archiveSha256,
    artifactId: 21,
    artifactSizeInBytes: 123,
    objectSha256,
  });
  assert.equal(verified.objectSha256, objectSha256);
  assertFrozen(verified);

  assert.throws(
    () =>
      verifyProducerArtifactArchive(
        {
          ...proof,
          manifest: [
            ...proof.manifest,
            { path: "extra.txt", sha256: objectSha256, sizeInBytes: 1 },
          ],
        },
        {
          artifactDigest: archiveSha256,
          artifactId: 21,
          artifactSizeInBytes: 123,
          objectSha256,
        },
      ),
    (error) => assertCode(error, "GITHUB_PRODUCER_ARCHIVE_FILE_COUNT_INVALID"),
  );
  assert.throws(
    () =>
      verifyProducerArtifactArchive(
        {
          ...proof,
          manifest: [
            { ...proof.manifest[0], sha256: sha256(Buffer.from("wrong")) },
          ],
        },
        {
          artifactDigest: archiveSha256,
          artifactId: 21,
          artifactSizeInBytes: 123,
          objectSha256,
        },
      ),
    (error) =>
      assertCode(error, "GITHUB_PRODUCER_ARCHIVE_OBJECT_DIGEST_MISMATCH"),
  );
});

test("client validates repository, token, API origin, timeout, and identifiers", async () => {
  const neverCalled = () => {
    throw new Error("must not be called");
  };

  assert.throws(
    () =>
      createGitHubReadClient({
        repository: "owner/repo/extra",
        token: TOKEN,
        fetcher: neverCalled,
      }),
    (error) => assertCode(error, "GITHUB_REPOSITORY_INVALID"),
  );
  assert.throws(
    () =>
      createGitHubReadClient({
        repository: REPOSITORY,
        token: ` ${TOKEN}`,
        fetcher: neverCalled,
      }),
    (error) => assertCode(error, "GITHUB_TOKEN_INVALID"),
  );
  const credentialBearingApiBase = new URL("https://api.github.com");
  credentialBearingApiBase.username = "user";
  credentialBearingApiBase.password = "pass";

  for (const apiBase of [
    "http://api.github.com",
    "https://github.example.com",
    "https://api.github.com.evil.test",
    "https://api.github.com/v3",
    credentialBearingApiBase.href,
  ]) {
    assert.throws(
      () =>
        createGitHubReadClient({
          repository: REPOSITORY,
          token: TOKEN,
          fetcher: neverCalled,
          apiBase,
        }),
      (error) => assertCode(error, "GITHUB_API_BASE_INVALID"),
    );
  }
  assert.throws(
    () => client(neverCalled, { timeoutMs: 0 }),
    (error) => assertCode(error, "GITHUB_TIMEOUT_INVALID"),
  );
  const github = client(neverCalled);
  await assert.rejects(
    github.getWorkflowRun("1?redirect=https://evil.test"),
    (error) => assertCode(error, "GITHUB_RUN_ID_INVALID"),
  );
});

test("client refuses redirects and every non-200 status without exposing response data", async () => {
  const redirectClient = client(async () =>
    response({ token: TOKEN }, { status: 302, redirected: false }),
  );
  await assert.rejects(redirectClient.getWorkflowRun(10), (error) => {
    assertCode(error, "GITHUB_REDIRECT_REFUSED");
    assert.equal(error.status, 302);
    assert.equal(JSON.stringify(error).includes(TOKEN), false);
    assert.equal(error.message.includes(TOKEN), false);
    return true;
  });

  for (const status of [201, 204, 404, 500]) {
    const strictClient = client(async () =>
      response({ message: `secret ${TOKEN}` }, { status }),
    );
    await assert.rejects(strictClient.getWorkflowRun(10), (error) => {
      assertCode(error, "GITHUB_HTTP_STATUS");
      assert.equal(error.status, status);
      assert.equal(JSON.stringify(error).includes(TOKEN), false);
      return true;
    });
  }
});

test("client refuses a changed final response URL even with status 200", async () => {
  const github = client(async () =>
    response(workflowRun(), {
      status: 200,
      url: "https://api.github.com/repos/other/repository/actions/runs/10",
    }),
  );
  await assert.rejects(github.getWorkflowRun(10), (error) =>
    assertCode(error, "GITHUB_REDIRECT_REFUSED"),
  );
});

test("network and response-secret failures cannot leak the GitHub token", async () => {
  const networkClient = client(async () => {
    throw new Error(`upstream said ${TOKEN}`);
  });
  await assert.rejects(networkClient.getWorkflowRun(10), (error) => {
    assertCode(error, "GITHUB_NETWORK_ERROR");
    assert.equal(error.message.includes(TOKEN), false);
    assert.equal(JSON.stringify(error).includes(TOKEN), false);
    assert.equal("cause" in error, false);
    return true;
  });

  const forgedErrorClient = client(async () => {
    throw new GoPromotionGitHubError(TOKEN, { operation: TOKEN });
  });
  await assert.rejects(forgedErrorClient.getWorkflowRun(10), (error) => {
    assertCode(error, "GITHUB_NETWORK_ERROR");
    assert.equal(error.message.includes(TOKEN), false);
    assert.equal(JSON.stringify(error).includes(TOKEN), false);
    return true;
  });

  const responseSecretClient = client(async () =>
    response(issueComment({ body: `approval ${TOKEN}` })),
  );
  await assert.rejects(responseSecretClient.getIssueComment(31), (error) => {
    assertCode(error, "GITHUB_SECRET_IN_RESPONSE");
    assert.equal(error.message.includes(TOKEN), false);
    assert.equal(JSON.stringify(error).includes(TOKEN), false);
    return true;
  });
});

test("client times out stalled headers and stalled JSON bodies", async () => {
  const stalledHeaders = client(() => new Promise(() => {}), {
    timeoutMs: 5,
  });
  await assert.rejects(stalledHeaders.getWorkflowRun(10), (error) =>
    assertCode(error, "GITHUB_REQUEST_TIMEOUT"),
  );

  const stalledBody = client(
    async () => ({
      status: 200,
      redirected: false,
      url: "",
      json: () => new Promise(() => {}),
    }),
    { timeoutMs: 5 },
  );
  await assert.rejects(stalledBody.getWorkflowRun(10), (error) =>
    assertCode(error, "GITHUB_REQUEST_TIMEOUT"),
  );
});

test("pagination collects complete bounded pages and freezes the result", async () => {
  const firstPage = Array.from({ length: 100 }, (_, index) =>
    workflowJob({ id: index + 1, name: `job-${index + 1}` }),
  );
  const finalJob = workflowJob({ id: 101, name: "job-101" });
  const requestedPages = [];
  const github = client(async (input) => {
    const url = new URL(input);
    const page = Number(url.searchParams.get("page"));
    requestedPages.push(page);
    return response({
      total_count: 101,
      jobs: page === 1 ? firstPage : [finalJob],
    });
  });

  const jobs = await github.getRunJobs(10, 1);
  assert.deepEqual(requestedPages, [1, 2]);
  assert.equal(jobs.length, 101);
  assert.equal(jobs.at(-1).name, "job-101");
  assertFrozen(jobs);
});

test("environment deployment policies use bounded pagination and sanitized results", async (t) => {
  const firstPage = Array.from({ length: 100 }, (_, index) =>
    deploymentBranchPolicy({
      id: index + 1,
      name: `branch-${index + 1}`,
    }),
  );
  const policyPages = [];
  const github = client(async (input) => {
    const url = new URL(input);
    if (url.pathname.endsWith(`/environments/${ENVIRONMENT_NAME}`)) {
      return response(environment());
    }
    if (url.pathname.endsWith(`/git/ref/tags/${VERIFIER_TAG}`)) {
      return response({
        ref: VERIFIER_REF,
        object: { type: "commit", sha: VERIFIER_SHA },
      });
    }
    assert.equal(
      url.pathname.endsWith(
        `/environments/${ENVIRONMENT_NAME}/deployment-branch-policies`,
      ),
      true,
    );
    const page = Number(url.searchParams.get("page"));
    policyPages.push(page);
    return response({
      total_count: 101,
      branch_policies:
        page === 1
          ? firstPage
          : [deploymentBranchPolicy({ id: 101, name: "main" })],
    });
  });

  const proof = await github.getProtectedEnvironment(ENVIRONMENT_NAME, {
    trustedVerifierRef: VERIFIER_REF,
  });
  assert.deepEqual(policyPages, [1, 2]);
  assert.equal(proof.deploymentBranchPolicies.length, 101);
  assert.deepEqual(proof.deploymentBranchPolicies.at(-1), {
    id: 101,
    name: "main",
    type: "tag",
  });
  assert.equal("node_id" in proof.deploymentBranchPolicies.at(-1), false);
  assertFrozen(proof);

  await t.test("hard item limit applies to environment policies", async () => {
    const limited = client(async (input) => {
      const url = new URL(input);
      if (url.pathname.endsWith(`/environments/${ENVIRONMENT_NAME}`)) {
        return response(environment());
      }
      return response({ total_count: 1001, branch_policies: [] });
    });
    await assert.rejects(
      limited.getProtectedEnvironment(ENVIRONMENT_NAME, {
        trustedVerifierRef: VERIFIER_REF,
      }),
      (error) => assertCode(error, "GITHUB_PAGINATION_LIMIT_EXCEEDED"),
    );
  });
});

test("environment API proof rejects absent reviewers before policy collection", async () => {
  const github = client(async (input) => {
    const url = new URL(input);
    assert.equal(
      url.pathname.endsWith(`/environments/${ENVIRONMENT_NAME}`),
      true,
    );
    return response(
      environment({
        protection_rules: [
          {
            id: 2,
            type: "required_reviewers",
            prevent_self_review: true,
            reviewers: [],
          },
        ],
      }),
    );
  });
  await assert.rejects(
    github.getProtectedEnvironment(ENVIRONMENT_NAME, {
      trustedVerifierRef: VERIFIER_REF,
    }),
    (error) => assertCode(error, "GITHUB_ENVIRONMENT_REVIEWERS_INVALID"),
  );
});

test("effective main protection refuses an ambiguous full page", async () => {
  const github = client(async () =>
    response(Array.from({ length: 100 }, () => ({}))),
  );
  await assert.rejects(github.getMainProtection(), (error) =>
    assertCode(error, "GITHUB_MAIN_PROTECTION_TRUNCATED"),
  );
});

test("pagination fails closed on incomplete, duplicate, changing, or excessive collections", async (t) => {
  await t.test("incomplete page", async () => {
    const github = client(async () =>
      response({ total_count: 2, jobs: [workflowJob()] }),
    );
    await assert.rejects(github.getRunJobs(10, 1), (error) =>
      assertCode(error, "GITHUB_PAGINATION_INCOMPLETE"),
    );
  });

  await t.test("duplicate identity", async () => {
    const github = client(async () =>
      response({
        total_count: 2,
        jobs: [workflowJob(), workflowJob({ name: "other" })],
      }),
    );
    await assert.rejects(github.getRunJobs(10, 1), (error) =>
      assertCode(error, "GITHUB_PAGINATION_DUPLICATE_ID"),
    );
  });

  await t.test("changing total", async () => {
    const page = Array.from({ length: 100 }, (_, index) =>
      workflowJob({ id: index + 1, name: `job-${index + 1}` }),
    );
    const github = client(async (input) => {
      const pageNumber = Number(new URL(input).searchParams.get("page"));
      return response({
        total_count: pageNumber === 1 ? 101 : 102,
        jobs:
          pageNumber === 1 ? page : [workflowJob({ id: 101, name: "job-101" })],
      });
    });
    await assert.rejects(github.getRunJobs(10, 1), (error) =>
      assertCode(error, "GITHUB_PAGINATION_TOTAL_CHANGED"),
    );
  });

  await t.test("hard item limit", async () => {
    const github = client(async () =>
      response({ total_count: 1001, jobs: [] }),
    );
    await assert.rejects(github.getRunJobs(10, 1), (error) =>
      assertCode(error, "GITHUB_PAGINATION_LIMIT_EXCEEDED"),
    );
  });
});

test("environment proof requires reviewers and one exact trusted verifier tag", () => {
  const verified = assertProtectedEnvironment(
    protectedEnvironmentProof(),
    environmentExpectation(),
  );
  assert.deepEqual(verified.protectionRuleTypes, ["required_reviewers"]);
  assert.equal(verified.canAdminsBypass, false);
  assert.deepEqual(verified.requiredReviewers, {
    preventSelfReview: true,
    reviewers: [{ id: 99, identity: "release-reviewer", type: "User" }],
  });
  assert.deepEqual(verified.deploymentPolicy, {
    customBranchPolicies: true,
    name: VERIFIER_TAG,
    protectedBranches: false,
    ref: VERIFIER_REF,
    sha: VERIFIER_SHA,
    type: "tag",
  });
  assertFrozen(verified);

  assert.throws(
    () =>
      assertProtectedEnvironment(
        protectedEnvironmentProof({
          environment: sanitizedEnvironment({ protection_rules: [] }),
        }),
        environmentExpectation(),
      ),
    (error) => assertCode(error, "GITHUB_ENVIRONMENT_UNPROTECTED"),
  );
  assert.throws(
    () =>
      assertProtectedEnvironment(
        protectedEnvironmentProof({
          environment: sanitizedEnvironment({
            protection_rules: [{ id: 2, type: "wait_timer" }],
          }),
        }),
        environmentExpectation(),
      ),
    (error) => assertCode(error, "GITHUB_ENVIRONMENT_REVIEWERS_MISSING"),
  );

  for (const [environmentOverride, code] of [
    [{ can_admins_bypass: true }, "GITHUB_ENVIRONMENT_ADMIN_BYPASS_PRESENT"],
    [
      {
        protection_rules: [
          {
            id: 2,
            type: "required_reviewers",
            prevent_self_review: false,
            reviewers: [{ id: 99, identity: "release-reviewer", type: "User" }],
          },
        ],
      },
      "GITHUB_ENVIRONMENT_SELF_REVIEW_ALLOWED",
    ],
    [
      {
        protection_rules: [
          {
            id: 2,
            type: "required_reviewers",
            prevent_self_review: true,
            reviewers: [],
          },
        ],
      },
      "GITHUB_ENVIRONMENT_REVIEWERS_INVALID",
    ],
    [
      {
        protection_rules: [
          ...sanitizedEnvironment().protection_rules,
          {
            id: 3,
            type: "required_reviewers",
            prevent_self_review: true,
            reviewers: [{ id: 100, identity: "release-team", type: "Team" }],
          },
        ],
      },
      "GITHUB_ENVIRONMENT_REVIEWER_RULE_COUNT_INVALID",
    ],
  ]) {
    assert.throws(
      () =>
        assertProtectedEnvironment(
          protectedEnvironmentProof({
            environment: sanitizedEnvironment(environmentOverride),
          }),
          environmentExpectation(),
        ),
      (error) => assertCode(error, code),
    );
  }

  for (const deploymentBranchPolicyFlags of [
    { protected_branches: true, custom_branch_policies: false },
    { protected_branches: false, custom_branch_policies: false },
    { protected_branches: true, custom_branch_policies: true },
  ]) {
    assert.throws(
      () =>
        assertProtectedEnvironment(
          protectedEnvironmentProof({
            environment: sanitizedEnvironment({
              deployment_branch_policy: deploymentBranchPolicyFlags,
            }),
          }),
          environmentExpectation(),
        ),
      (error) =>
        assertCode(error, "GITHUB_ENVIRONMENT_BRANCH_POLICY_NOT_EXCLUSIVE"),
    );
  }

  assert.throws(
    () =>
      assertProtectedEnvironment(
        protectedEnvironmentProof({ deploymentBranchPolicies: undefined }),
        environmentExpectation(),
      ),
    (error) =>
      assertCode(error, "GITHUB_ENVIRONMENT_DEPLOYMENT_POLICIES_INVALID"),
  );
  for (const deploymentBranchPolicies of [
    [],
    [deploymentBranchPolicy(), deploymentBranchPolicy({ id: 4 })],
    [
      deploymentBranchPolicy(),
      deploymentBranchPolicy({ id: 4, name: "develop" }),
    ],
  ]) {
    assert.throws(
      () =>
        assertProtectedEnvironment(
          protectedEnvironmentProof({ deploymentBranchPolicies }),
          environmentExpectation(),
        ),
      (error) =>
        assertCode(error, "GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_COUNT_INVALID"),
    );
  }

  for (const policy of [
    deploymentBranchPolicy({ name: "*" }),
    deploymentBranchPolicy({ name: "main*" }),
    deploymentBranchPolicy({ name: "release/*" }),
    deploymentBranchPolicy({ name: "develop" }),
    deploymentBranchPolicy({ name: "main", type: "branch" }),
    deploymentBranchPolicy({ type: "branch" }),
  ]) {
    assert.throws(
      () =>
        assertProtectedEnvironment(
          protectedEnvironmentProof({ deploymentBranchPolicies: [policy] }),
          environmentExpectation(),
        ),
      (error) =>
        assertCode(
          error,
          "GITHUB_ENVIRONMENT_DEPLOYMENT_POLICY_NOT_EXACT_VERIFIER_TAG",
        ),
    );
  }

  assert.throws(
    () =>
      assertProtectedEnvironment(
        protectedEnvironmentProof(),
        environmentExpectation({ expectedName: "another-environment" }),
      ),
    (error) => assertCode(error, "GITHUB_ENVIRONMENT_NAME_MISMATCH"),
  );

  for (const [proofOverride, expectationOverride] of [
    [
      {
        trustedVerifierRef: {
          ref: "refs/tags/go-promotion-verifier-other",
          object: { type: "commit", sha: VERIFIER_SHA },
        },
      },
      {},
    ],
    [
      {
        trustedVerifierRef: {
          ref: VERIFIER_REF,
          object: { type: "commit", sha: OTHER_SHA },
        },
      },
      {},
    ],
    [
      {
        trustedVerifierRef: {
          ref: VERIFIER_REF,
          object: { type: "tag", sha: VERIFIER_SHA },
        },
      },
      {},
    ],
    [{}, { expectedVerifierRef: "refs/heads/main" }],
    [{}, { expectedVerifierSha: "f".repeat(40) }],
  ]) {
    assert.throws(
      () =>
        assertProtectedEnvironment(
          protectedEnvironmentProof(proofOverride),
          environmentExpectation(expectationOverride),
        ),
      (error) => {
        assert.ok(
          [
            "GITHUB_ENVIRONMENT_VERIFIER_REF_MISMATCH",
            "GITHUB_TRUSTED_VERIFIER_REF_INVALID",
          ].includes(error.code),
        );
        return true;
      },
    );
  }
});

test("main proof binds active branch rulesets with no bypass and all required controls", () => {
  const proof = {
    rules: mainProtectionRules(),
    rulesets: [mainProtectionRuleset()],
  };
  const verified = assertProtectedMain(proof);
  assert.equal(verified.branch, "main");
  assert.equal(verified.requiredApprovingReviewCount, 1);
  assert.equal(verified.strictStatusChecks, true);
  assert.deepEqual(
    verified.requiredChecks.map(({ context }) => context),
    ["Portable Semgrep SAST", "Static checks and test suites"],
  );
  assert.deepEqual(verified.rulesets[0].bypass_actors, []);
  assertFrozen(verified);

  for (const [mutate, code] of [
    [
      (value) => {
        value.rules.find(
          (rule) => rule.type === "pull_request",
        ).parameters.required_approving_review_count = 0;
      },
      "GITHUB_MAIN_PULL_REQUEST_REVIEWS_MISSING",
    ],
    [
      (value) => {
        value.rules = value.rules.filter(
          (rule) => rule.type !== "pull_request",
        );
      },
      "GITHUB_MAIN_PULL_REQUEST_REVIEWS_MISSING",
    ],
    [
      (value) => {
        value.rules = value.rules.filter(
          (rule) => rule.type !== "required_status_checks",
        );
      },
      "GITHUB_MAIN_STATUS_CHECKS_MISSING",
    ],
    [
      (value) => {
        value.rules
          .find((rule) => rule.type === "required_status_checks")
          .parameters.required_status_checks.pop();
      },
      "GITHUB_MAIN_STATUS_CHECKS_NOT_CANONICAL",
    ],
    [
      (value) => {
        value.rules
          .find((rule) => rule.type === "required_status_checks")
          .parameters.required_status_checks.push({
            context: "Irrelevant green check",
            integration_id: 15368,
          });
      },
      "GITHUB_MAIN_STATUS_CHECKS_NOT_CANONICAL",
    ],
    [
      (value) => {
        value.rules.find(
          (rule) => rule.type === "required_status_checks",
        ).parameters.required_status_checks[0].integration_id = 99999;
      },
      "GITHUB_MAIN_STATUS_CHECKS_NOT_CANONICAL",
    ],
    [
      (value) => {
        value.rules = value.rules.filter(
          (rule) => rule.type !== "non_fast_forward",
        );
      },
      "GITHUB_MAIN_FORCE_PUSH_NOT_DISABLED",
    ],
    [
      (value) => {
        value.rules = value.rules.filter((rule) => rule.type !== "deletion");
      },
      "GITHUB_MAIN_DELETION_NOT_DISABLED",
    ],
    [
      (value) => {
        value.rules.find(
          (rule) => rule.type === "required_status_checks",
        ).parameters.strict_required_status_checks_policy = false;
      },
      "GITHUB_MAIN_STATUS_CHECKS_MISSING",
    ],
    [
      (value) => {
        value.rulesets[0].target = "tag";
      },
      "GITHUB_MAIN_RULESET_TARGET_INVALID",
    ],
    [
      (value) => {
        value.rulesets[0].enforcement = "evaluate";
      },
      "GITHUB_MAIN_RULESET_NOT_ACTIVE",
    ],
    [
      (value) => {
        value.rulesets[0].bypass_actors = [
          {
            actor_id: 5,
            actor_type: "RepositoryRole",
            bypass_mode: "always",
          },
        ];
      },
      "GITHUB_MAIN_RULESET_BYPASS_PRESENT",
    ],
    [
      (value) => {
        value.rulesets[0].id = 999;
      },
      "GITHUB_MAIN_RULESET_BINDING_INVALID",
    ],
  ]) {
    const invalid = structuredClone(proof);
    mutate(invalid);
    assert.throws(
      () => assertProtectedMain(invalid),
      (error) => assertCode(error, code),
    );
  }
});

test("current main ref must still point to the exact candidate commit", () => {
  assert.deepEqual(
    assertCurrentMainRef(
      { ref: "refs/heads/main", object: { type: "commit", sha: SHA } },
      { expectedSha: SHA },
    ),
    { ref: "refs/heads/main", sha: SHA },
  );
  assert.throws(
    () =>
      assertCurrentMainRef(
        { ref: "refs/heads/main", object: { type: "commit", sha: OTHER_SHA } },
        { expectedSha: SHA },
      ),
    (error) => assertCode(error, "GITHUB_MAIN_REF_MOVED"),
  );
});

test("workflow snapshot accepts only the exact successful SHA/run/jobs/artifacts", () => {
  const verified = verifySnapshot();
  assert.equal(verified.result, "VERIFIED");
  assert.equal(verified.run.headSha, SHA);
  assert.equal(verified.run.runAttempt, 1);
  assert.equal(verified.run.completedAt, UPDATED_AT);
  assert.equal(verified.run.apiUpdatedAt, CREATED_AT);
  assert.deepEqual(
    verified.jobs.map(({ name }) => name),
    ["CI integral"],
  );
  assert.deepEqual(
    verified.artifacts.map(({ name }) => name),
    ["ci-evidence-10-1"],
  );
  assertFrozen(verified);

  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({ run: workflowRun({ head_sha: OTHER_SHA }) }),
      ),
    (error) => assertCode(error, "GITHUB_WORKFLOW_SHA_MISMATCH"),
  );
  assert.throws(
    () => verifySnapshot(verifiedSnapshot(), { expectedSha: SHA.slice(0, 12) }),
    (error) => assertCode(error, "GITHUB_EXPECTED_SHA_INVALID"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          run: workflowRun({ conclusion: "skipped" }),
        }),
      ),
    (error) => assertCode(error, "GITHUB_WORKFLOW_NOT_SUCCESSFUL"),
  );
  assert.throws(
    () =>
      verifySnapshot(verifiedSnapshot({ run: workflowRun({ event: "push" }) })),
    (error) => assertCode(error, "GITHUB_WORKFLOW_EVENT_INVALID"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({ run: workflowRun({ head_branch: "feature" }) }),
      ),
    (error) => assertCode(error, "GITHUB_WORKFLOW_BRANCH_MISMATCH"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({ run: workflowRun({ run_attempt: 1.5 }) }),
      ),
    (error) => assertCode(error, "GITHUB_WORKFLOW_ATTEMPT_INVALID"),
  );
  assert.throws(
    () => verifySnapshot(verifiedSnapshot(), { expectedRunAttempt: 2 }),
    (error) => assertCode(error, "GITHUB_WORKFLOW_ATTEMPT_MISMATCH"),
  );
  assert.throws(
    () =>
      verifySnapshot(verifiedSnapshot(), {
        requiredArtifactNames: ["ci-evidence"],
      }),
    (error) => assertCode(error, "GITHUB_REQUIRED_ARTIFACT_ATTEMPT_UNBOUND"),
  );
});

test("producer run is reopened on exact main SHA workflow and run id", () => {
  const run = workflowRun();
  const proof = verifyProducerWorkflowRun(run, {
    attemptJobs: [workflowJob()],
    expectedCapturedAt: CREATED_AT,
    expectedRunAttempt: 1,
    expectedRunId: run.id,
    expectedSha: SHA,
    expectedWorkflowPath: WORKFLOW_PATH,
    now: UPDATED_AT,
  });
  assert.equal(proof.id, run.id);
  for (const mutation of [
    { head_sha: OTHER_SHA },
    { head_branch: "feature" },
    { path: ".github/workflows/other.yml" },
    { event: "push" },
    { conclusion: "failure" },
    { id: 99 },
  ]) {
    assert.throws(
      () =>
        verifyProducerWorkflowRun(workflowRun(mutation), {
          attemptJobs: [workflowJob()],
          expectedRunId: run.id,
          expectedRunAttempt: 1,
          expectedSha: SHA,
          expectedWorkflowPath: WORKFLOW_PATH,
          now: UPDATED_AT,
        }),
      (error) => error instanceof GoPromotionGitHubError,
    );
  }
  assert.throws(
    () =>
      verifyProducerWorkflowRun(run, {
        attemptJobs: [workflowJob()],
        expectedRunAttempt: 2,
        expectedRunId: run.id,
        expectedSha: SHA,
        expectedWorkflowPath: WORKFLOW_PATH,
        now: UPDATED_AT,
      }),
    (error) => assertCode(error, "GITHUB_PRODUCER_RUN_ATTEMPT_MISMATCH"),
  );
});

test("producer attempt rejects every non-completed or non-successful job", () => {
  const run = workflowRun();
  for (const [mutation, code] of [
    [
      { status: "in_progress", conclusion: null },
      "GITHUB_PRODUCER_JOB_NOT_COMPLETED",
    ],
    [
      { status: "completed", conclusion: "skipped" },
      "GITHUB_PRODUCER_JOB_SKIPPED",
    ],
    [
      { status: "completed", conclusion: "failure" },
      "GITHUB_PRODUCER_JOB_NOT_SUCCESSFUL",
    ],
    [
      { status: "completed", conclusion: "cancelled" },
      "GITHUB_PRODUCER_JOB_NOT_SUCCESSFUL",
    ],
    [
      { status: "completed", conclusion: "timed_out" },
      "GITHUB_PRODUCER_JOB_NOT_SUCCESSFUL",
    ],
  ]) {
    assert.throws(
      () =>
        verifyProducerWorkflowRun(run, {
          attemptJobs: [
            workflowJob(),
            workflowJob({ id: 12, name: "other", ...mutation }),
          ],
          expectedRunAttempt: 1,
          expectedRunId: run.id,
          expectedSha: SHA,
          expectedWorkflowPath: WORKFLOW_PATH,
          now: UPDATED_AT,
        }),
      (error) => assertCode(error, code),
    );
  }
});

test("current attempt job window rejects artifacts left by an earlier attempt", () => {
  const attemptTwoRun = workflowRun({
    run_attempt: 2,
    created_at: "2026-09-01T19:00:00Z",
    updated_at: UPDATED_AT,
  });
  const attemptTwoJob = workflowJob({
    started_at: CREATED_AT,
    completed_at: UPDATED_AT,
  });
  const priorAttemptCreatedAt = "2026-09-01T19:30:00Z";
  assert.throws(
    () =>
      verifyWorkflowRunSnapshot(
        {
          run: attemptTwoRun,
          jobs: [attemptTwoJob],
          artifacts: [
            artifact({
              name: "ci-evidence-10-2",
              created_at: priorAttemptCreatedAt,
            }),
          ],
        },
        {
          expectedSha: SHA,
          expectedRunAttempt: 2,
          expectedWorkflowPath: WORKFLOW_PATH,
          requiredJobNames: ["CI integral"],
          requiredArtifactNames: ["ci-evidence-10-2"],
          now: UPDATED_AT,
        },
      ),
    (error) =>
      assertCode(error, "GITHUB_REQUIRED_ARTIFACT_OUTSIDE_ATTEMPT_WINDOW"),
  );

  const producerOptions = {
    attemptJobs: [attemptTwoJob],
    expectedRunAttempt: 2,
    expectedRunId: 10,
    expectedSha: SHA,
    expectedWorkflowPath: WORKFLOW_PATH,
    now: UPDATED_AT,
  };
  assert.throws(
    () =>
      verifyProducerWorkflowRun(attemptTwoRun, {
        ...producerOptions,
        expectedCapturedAt: priorAttemptCreatedAt,
      }),
    (error) =>
      assertCode(error, "GITHUB_PRODUCER_CAPTURE_OUTSIDE_ATTEMPT_WINDOW"),
  );
  const producerProof = verifyProducerWorkflowRun(
    attemptTwoRun,
    producerOptions,
  );
  const objectSha256 = `sha256:${"d".repeat(64)}`;
  assert.throws(
    () =>
      verifyProducerEvidenceArtifact(
        [
          artifact({
            name: `go-evidence-backups-${"d".repeat(64)}-10-2`,
            created_at: priorAttemptCreatedAt,
          }),
        ],
        {
          category: "backups",
          expectedRunId: 10,
          expectedRunAttempt: 2,
          expectedSha: SHA,
          objectSha256,
          attemptStartedAt: producerProof.attemptStartedAt,
          attemptCompletedAt: producerProof.attemptCompletedAt,
          runCreatedAt: producerProof.createdAt,
          runCompletedAt: producerProof.completedAt,
          now: UPDATED_AT,
        },
      ),
    (error) =>
      assertCode(error, "GITHUB_PRODUCER_ARTIFACT_OUTSIDE_ATTEMPT_WINDOW"),
  );
});

test("workflow and producer evidence reject stale runs and bind the object digest to one artifact", () => {
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          run: workflowRun({
            created_at: "2026-08-31T19:00:00Z",
            updated_at: "2026-08-31T19:00:59Z",
          }),
        }),
        { now: "2026-09-01T19:01:00Z" },
      ),
    (error) => assertCode(error, "GITHUB_WORKFLOW_RUN_STALE"),
  );

  const staleCreatedAt = "2026-08-01T20:00:00Z";
  const staleCompletedAt = "2026-08-01T20:01:00Z";
  const freshUpdatedAt = "2026-09-01T20:01:00Z";
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          run: workflowRun({
            created_at: staleCreatedAt,
            updated_at: freshUpdatedAt,
          }),
          jobs: [
            workflowJob({
              started_at: staleCreatedAt,
              completed_at: staleCompletedAt,
            }),
          ],
          artifacts: [
            artifact({
              created_at: staleCompletedAt,
              expires_at: "2026-10-01T20:00:00Z",
            }),
          ],
        }),
        { now: freshUpdatedAt },
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_JOB_STALE"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          run: workflowRun({
            created_at: staleCreatedAt,
            updated_at: freshUpdatedAt,
          }),
          jobs: [workflowJob()],
          artifacts: [
            artifact({
              created_at: staleCompletedAt,
              expires_at: "2026-10-01T20:00:00Z",
            }),
          ],
        }),
        { now: freshUpdatedAt },
      ),
    (error) =>
      assertCode(error, "GITHUB_REQUIRED_ARTIFACT_OUTSIDE_ATTEMPT_WINDOW"),
  );

  const objectSha256 = `sha256:${"d".repeat(64)}`;
  const expectedName = `go-evidence-backups-${"d".repeat(64)}-10-1`;
  const proof = verifyProducerEvidenceArtifact(
    [artifact({ name: expectedName })],
    {
      category: "backups",
      expectedRunId: 10,
      expectedRunAttempt: 1,
      expectedSha: SHA,
      now: UPDATED_AT,
      objectSha256,
      attemptStartedAt: CREATED_AT,
      attemptCompletedAt: UPDATED_AT,
      runCompletedAt: UPDATED_AT,
      runCreatedAt: CREATED_AT,
    },
  );
  assert.equal(proof.name, expectedName);
  assert.equal(proof.objectSha256, objectSha256);

  assert.throws(
    () =>
      verifyProducerEvidenceArtifact([artifact({ name: "unbound" })], {
        category: "backups",
        expectedRunId: 10,
        expectedRunAttempt: 1,
        expectedSha: SHA,
        now: UPDATED_AT,
        objectSha256,
        attemptStartedAt: CREATED_AT,
        attemptCompletedAt: UPDATED_AT,
        runCompletedAt: UPDATED_AT,
        runCreatedAt: CREATED_AT,
      }),
    (error) => assertCode(error, "GITHUB_PRODUCER_ARTIFACT_MISSING"),
  );
});

test("workflow snapshot rejects skipped, missing, duplicate, or cross-run required jobs", () => {
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          jobs: [workflowJob({ conclusion: "skipped" })],
        }),
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_JOB_SKIPPED"),
  );
  assert.throws(
    () => verifySnapshot(verifiedSnapshot({ jobs: [] })),
    (error) => assertCode(error, "GITHUB_REQUIRED_JOB_MISSING"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          jobs: [workflowJob(), workflowJob({ id: 12 })],
        }),
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_JOB_DUPLICATE"),
  );
  assert.throws(
    () =>
      verifySnapshot(verifiedSnapshot({ jobs: [workflowJob({ run_id: 99 })] })),
    (error) => assertCode(error, "GITHUB_REQUIRED_JOB_RUN_MISMATCH"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          jobs: [
            workflowJob(),
            workflowJob({
              id: 12,
              name: "optional lane",
              conclusion: "skipped",
              started_at: null,
              completed_at: null,
            }),
          ],
        }),
      ),
    (error) => assertCode(error, "GITHUB_WORKFLOW_JOB_NOT_SUCCESSFUL"),
  );
});

test("workflow snapshot rejects expired, digestless, duplicate, or cross-SHA artifacts", () => {
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({ artifacts: [artifact({ size_in_bytes: 0 })] }),
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_ARTIFACT_EMPTY"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({ artifacts: [artifact({ expired: true })] }),
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_ARTIFACT_EXPIRED"),
  );
  for (const digest of [null, "", "sha256:abc", "d".repeat(64)]) {
    assert.throws(
      () =>
        verifySnapshot(verifiedSnapshot({ artifacts: [artifact({ digest })] })),
      (error) => assertCode(error, "GITHUB_REQUIRED_ARTIFACT_DIGEST_INVALID"),
    );
  }
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          artifacts: [artifact(), artifact({ id: 22 })],
        }),
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_ARTIFACT_DUPLICATE"),
  );
  assert.throws(
    () =>
      verifySnapshot(
        verifiedSnapshot({
          artifacts: [
            artifact({ workflow_run: { id: 10, head_sha: OTHER_SHA } }),
          ],
        }),
      ),
    (error) => assertCode(error, "GITHUB_REQUIRED_ARTIFACT_SHA_MISMATCH"),
  );
});

test("approval comment binds the exact actor and canonical UTF-8 body hash", () => {
  const decomposedBody = `Aprovac\u0327a\u0303o\r\nSHA ${SHA}`;
  const canonicalBody = `Aprovação\nSHA ${SHA}`;
  const expectedDigest = approvalBodySha256(canonicalBody);
  assert.equal(approvalBodySha256(decomposedBody), expectedDigest);

  const verified = verifyApprovalComment(
    issueComment({ body: decomposedBody }),
    {
      expectedActor: "LuizDanielOliveira",
      expectedBodySha256: expectedDigest.slice("sha256:".length),
    },
  );
  assert.equal(verified.actor, "LuizDanielOliveira");
  assert.equal(verified.bodySha256, expectedDigest);
  assert.equal("body" in verified, false);
  assertFrozen(verified);

  assert.throws(
    () =>
      verifyApprovalComment(issueComment({ body: decomposedBody }), {
        expectedActor: "luizdanieloliveira",
        expectedBodySha256: expectedDigest,
      }),
    (error) => assertCode(error, "GITHUB_APPROVAL_ACTOR_MISMATCH"),
  );
  assert.throws(
    () =>
      verifyApprovalComment(issueComment({ body: `${decomposedBody}!` }), {
        expectedActor: "LuizDanielOliveira",
        expectedBodySha256: expectedDigest,
      }),
    (error) => assertCode(error, "GITHUB_APPROVAL_BODY_HASH_MISMATCH"),
  );
  assert.throws(
    () =>
      verifyApprovalComment(issueComment({ updated_at: UPDATED_AT }), {
        expectedActor: "LuizDanielOliveira",
        expectedBodySha256: approvalBodySha256(issueComment().body),
      }),
    (error) => assertCode(error, "GITHUB_APPROVAL_COMMENT_EDITED"),
  );
  assert.throws(
    () =>
      verifyApprovalComment(
        issueComment({ user: { login: "LuizDanielOliveira", type: "Bot" } }),
        {
          expectedActor: "LuizDanielOliveira",
          expectedBodySha256: approvalBodySha256(issueComment().body),
        },
      ),
    (error) => assertCode(error, "GITHUB_APPROVAL_ACTOR_TYPE_INVALID"),
  );
});

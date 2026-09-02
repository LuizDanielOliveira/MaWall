import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";

import {
  GO_PROMOTION_CANDIDATE_MANIFEST_PATH,
  GO_PROMOTION_CI_WORKFLOW_PATH,
  GO_PROMOTION_PROGRAM_TRUTH_PATHS,
  GO_PROMOTION_SECURITY_WORKFLOW_PATH,
  GoPromotionGitError,
  verifyCheckedOutCandidate,
  verifyCheckedOutCandidateWithoutExecution,
} from "../lib/go-promotion-git.mjs";
import { canonicalSha256 } from "../lib/go-promotion-receipt.mjs";
import { sha256 } from "../lib/go-promotion-sources.mjs";

const SHA = "a".repeat(40);
const TREE_OID = "e".repeat(40);
const ROOT = resolve("go-promotion-fixture-root", "restaurant-os");
const ROOT_KEY = normalizePath(ROOT);
const REPOSITORY_ROOT_KEY = normalizePath(resolve(ROOT, ".."));
const RELEASE = "rel-00-beta-foundation";

function normalizePath(path) {
  return String(path).replaceAll("\\", "/");
}

function fixtures(blockers = []) {
  const files = new Map(
    GO_PROMOTION_PROGRAM_TRUTH_PATHS.map((path) => [
      `${ROOT_KEY}/${path}`,
      Buffer.from(`# ${path}\n`, "utf8"),
    ]),
  );
  const manifest = {
    betaProfile: {},
    branchCapabilities: {},
    candidate: { branch: "main", shaBinding: "operator-supplied-full-sha" },
    migrationPolicy: { baseSha: "b".repeat(40) },
    promotion: {
      blockerCodes: blockers,
      decision: blockers.length === 0 ? "PENDING" : "NO_GO",
      promotionEligible: false,
      waivers: [],
    },
    railwayInventoryBinding: {
      path: "restaurant-os/docs/releases/rel-00-railway-inventory-2026-08-20.json",
      sha256: `sha256:${"c".repeat(64)}`,
      state: "AUTHENTICATED_COMPLETE",
    },
    releaseId: "rel-00-beta-foundation",
    runtimePrerequisites: {},
    schemaActual: {
      datamodelFingerprint: `sha256:${"d".repeat(64)}`,
      migrationCount: 1,
      migrationHead: "migration_head_001",
      schemaFingerprint: "sha256:0123456789abcdef",
      source: "candidate-tree",
    },
    schemaVersion: 2,
    services: {},
  };
  files.set(
    `${ROOT_KEY}/${GO_PROMOTION_CANDIDATE_MANIFEST_PATH}`,
    Buffer.from(JSON.stringify(manifest), "utf8"),
  );
  files.set(
    `${REPOSITORY_ROOT_KEY}/${GO_PROMOTION_CI_WORKFLOW_PATH}`,
    Buffer.from("name: CI\njobs:\n  tests:\n    runs-on: ubuntu-latest\n"),
  );
  files.set(
    `${REPOSITORY_ROOT_KEY}/${GO_PROMOTION_SECURITY_WORKFLOW_PATH}`,
    Buffer.from("name: Security\njobs:\n  zap:\n    runs-on: ubuntu-latest\n"),
  );
  return files;
}

function claims(files, blockers = []) {
  const digests = Object.fromEntries(
    GO_PROMOTION_PROGRAM_TRUTH_PATHS.map((path) => [
      path,
      sha256(files.get(`${ROOT_KEY}/${path}`)),
    ]),
  );
  return {
    programTruthClaims: {
      deterministic: true,
      digest: canonicalSha256(digests),
      validated: true,
    },
    candidateManifestClaims: {
      blockerCount: blockers.length,
      digest: sha256(
        files.get(`${ROOT_KEY}/${GO_PROMOTION_CANDIDATE_MANIFEST_PATH}`),
      ),
      validated: true,
    },
    schemaClaims: {
      compatible: true,
      migrationCount: 1,
      migrationHead: "migration_head_001",
      schemaFingerprint: `sha256:${"d".repeat(64)}`,
    },
    restoreClaims: {
      migrationCount: 1,
      migrationHead: "migration_head_001",
      schemaFingerprint: `sha256:${"d".repeat(64)}`,
    },
  };
}

function dependencies(files, head = SHA, overrides = {}) {
  let headCall = 0;
  let statusCall = 0;
  let treeCall = 0;
  return {
    execute: async (command, args, options) => {
      assert.equal(
        Object.keys(options.env).some((name) =>
          name.startsWith("GO_PROMOTION_"),
        ),
        false,
      );
      if (command === "git" && args[0] === "rev-parse") {
        if (args[1] === "--show-toplevel") {
          return { stdout: `${resolve(ROOT, "..")}\n` };
        }
        if (args[1] === "HEAD") {
          const value = overrides.heads?.[headCall] ?? head;
          headCall += 1;
          return { stdout: `${value}\n` };
        }
        if (args[1] === "HEAD^{tree}") {
          const value = overrides.trees?.[treeCall] ?? TREE_OID;
          treeCall += 1;
          return { stdout: `${value}\n` };
        }
      }
      if (command === "git" && args[0] === "status") {
        const value = overrides.statuses?.[statusCall] ?? "";
        statusCall += 1;
        return { stdout: value };
      }
      if (command === "git" && args[0] === "show") {
        const separator = args[1].indexOf(":");
        const repositoryPath = args[1].slice(separator + 1);
        const value = files.get(
          normalizePath(resolve(ROOT, "..", repositoryPath)),
        );
        if (!value) throw new Error("missing committed fixture");
        assert.equal(options.encoding, null);
        return { stdout: value };
      }
      return { stdout: "Program Truth OK\n" };
    },
    node: "node",
    validateManifest: () => [],
  };
}

test("binds checked-out SHA, validated Program Truth and blocker-free manifest bytes", async () => {
  const files = fixtures();
  const result = await verifyCheckedOutCandidate(
    {
      candidateSha: SHA,
      releaseId: RELEASE,
      projectRoot: ROOT,
      ...claims(files),
    },
    dependencies(files),
  );
  assert.match(result.programTruthDigest, /^sha256:[0-9a-f]{64}$/u);
  assert.match(result.candidateManifestDigest, /^sha256:[0-9a-f]{64}$/u);
  assert.match(result.ciWorkflowDigest, /^sha256:[0-9a-f]{64}$/u);
  assert.equal(result.candidateTreeOid, TREE_OID);
});

test("privileged verifier reads only committed git objects and never executes candidate code", async () => {
  const files = fixtures();
  const base = dependencies(files);
  const commands = [];
  const execute = async (command, args, options) => {
    commands.push([command, ...args]);
    assert.equal(command, "git");
    return base.execute(command, args, options);
  };

  const result = await verifyCheckedOutCandidateWithoutExecution(
    {
      candidateSha: SHA,
      releaseId: RELEASE,
      projectRoot: ROOT,
      ...claims(files),
    },
    { ...base, execute },
  );

  assert.equal(result.candidateTreeOid, TREE_OID);
  assert.equal(
    commands.some((entry) => entry.includes("check-program-truth.mjs")),
    false,
  );
  assert.deepEqual([...new Set(commands.map((entry) => entry[1]))].sort(), [
    "rev-parse",
    "show",
    "status",
  ]);
});

test("fails closed for a dirty or changing checkout while reading committed blobs", async () => {
  const dirtyFiles = fixtures();
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(dirtyFiles),
      },
      dependencies(dirtyFiles, SHA, {
        statuses: [" M docs/program/README.md\n"],
      }),
    ),
    (error) => error.code === "CANDIDATE_WORKTREE_DIRTY",
  );

  const dirtiedDuringVerificationFiles = fixtures();
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(dirtiedDuringVerificationFiles),
      },
      dependencies(dirtiedDuringVerificationFiles, SHA, {
        statuses: ["", " M docs/program/current-state.md\n"],
      }),
    ),
    (error) => error.code === "CANDIDATE_WORKTREE_DIRTY",
  );

  const changedHeadFiles = fixtures();
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(changedHeadFiles),
      },
      dependencies(changedHeadFiles, SHA, {
        heads: [SHA, "b".repeat(40)],
      }),
    ),
    (error) => error.code === "CHECKED_OUT_SHA_MISMATCH",
  );

  const changedTreeFiles = fixtures();
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(changedTreeFiles),
      },
      dependencies(changedTreeFiles, SHA, {
        trees: [TREE_OID, "f".repeat(40)],
      }),
    ),
    (error) => error.code === "CANDIDATE_TREE_CHANGED_DURING_VERIFICATION",
  );
});

test("fails closed for another checkout SHA or changed Program Truth bytes", async () => {
  const files = fixtures();
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(files),
      },
      dependencies(files, "b".repeat(40)),
    ),
    (error) =>
      error instanceof GoPromotionGitError &&
      error.code === "CHECKED_OUT_SHA_MISMATCH",
  );
  const expected = claims(files);
  files.set(
    `${ROOT_KEY}/${GO_PROMOTION_PROGRAM_TRUTH_PATHS[0]}`,
    Buffer.from("tampered"),
  );
  await assert.rejects(
    verifyCheckedOutCandidate(
      { candidateSha: SHA, releaseId: RELEASE, projectRoot: ROOT, ...expected },
      dependencies(files),
    ),
    (error) => error.code === "PROGRAM_TRUTH_BINDING_MISMATCH",
  );
});

test("never promotes a manifest with blockers or promotionEligible already true", async () => {
  const blockers = ["RESTORE_UNPROVEN"];
  const blocked = fixtures(blockers);
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(blocked, blockers),
      },
      dependencies(blocked),
    ),
    (error) => error.code === "CANDIDATE_MANIFEST_BLOCKERS_PRESENT",
  );
  const files = fixtures();
  const path = `${ROOT_KEY}/${GO_PROMOTION_CANDIDATE_MANIFEST_PATH}`;
  const manifest = JSON.parse(files.get(path));
  manifest.promotion.promotionEligible = true;
  files.set(path, Buffer.from(JSON.stringify(manifest)));
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(files),
      },
      dependencies(files),
    ),
    (error) =>
      [
        "CANDIDATE_MANIFEST_INVALID",
        "CANDIDATE_MANIFEST_PREMATURE_PROMOTION",
      ].includes(error.code),
  );
});

test("binds the receipt release to the canonical manifest release and main", async () => {
  const files = fixtures();
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: "rel-untrusted-alias",
        projectRoot: ROOT,
        ...claims(files),
      },
      dependencies(files),
    ),
    (error) => error.code === "CANDIDATE_MANIFEST_RELEASE_MISMATCH",
  );
  const path = `${ROOT_KEY}/${GO_PROMOTION_CANDIDATE_MANIFEST_PATH}`;
  const manifest = JSON.parse(files.get(path));
  manifest.candidate.branch = "feature";
  files.set(path, Buffer.from(JSON.stringify(manifest)));
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(files),
      },
      dependencies(files),
    ),
    (error) => error.code === "CANDIDATE_MANIFEST_BRANCH_MISMATCH",
  );
});

test("binds schema and restore evidence to the candidate manifest", async () => {
  const files = fixtures();
  const value = claims(files);
  value.schemaClaims.schemaFingerprint = `sha256:${"f".repeat(64)}`;
  await assert.rejects(
    verifyCheckedOutCandidate(
      { candidateSha: SHA, releaseId: RELEASE, projectRoot: ROOT, ...value },
      dependencies(files),
    ),
    (error) => error.code === "SCHEMA_MANIFEST_BINDING_MISMATCH",
  );
});

test("rejects a security workflow that can ignore ZAP or scan an arbitrary target", async () => {
  for (const insecure of [
    "continue-on-error: false\n",
    '"continue-on-error": false\n',
    "fail_action: false\n",
    '"fail_action": false\n',
    "cmd_options: '-I'\n",
    '"cmd_options": "-I"\n',
    "target: ${{ inputs.dast_target }}\n",
  ]) {
    const files = fixtures();
    files.set(
      `${REPOSITORY_ROOT_KEY}/${GO_PROMOTION_SECURITY_WORKFLOW_PATH}`,
      Buffer.from(insecure),
    );
    await assert.rejects(
      verifyCheckedOutCandidate(
        {
          candidateSha: SHA,
          releaseId: RELEASE,
          projectRoot: ROOT,
          ...claims(files),
        },
        dependencies(files),
      ),
      (error) => error.code === "SECURITY_WORKFLOW_NOT_BLOCKING",
    );
  }
});

test("rejects continue-on-error anywhere in the canonical CI workflow", async () => {
  const files = fixtures();
  files.set(
    `${REPOSITORY_ROOT_KEY}/${GO_PROMOTION_CI_WORKFLOW_PATH}`,
    Buffer.from(
      'name: CI\njobs:\n  tests:\n    steps:\n      - run: exit 1\n        "continue-on-error": true\n',
    ),
  );
  await assert.rejects(
    verifyCheckedOutCandidate(
      {
        candidateSha: SHA,
        releaseId: RELEASE,
        projectRoot: ROOT,
        ...claims(files),
      },
      dependencies(files),
    ),
    (error) =>
      error.code === "CI_WORKFLOW_NOT_BLOCKING" &&
      error.problems.includes("CI_CONTINUE_ON_ERROR_PRESENT"),
  );
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

import {
  assertOfflineReceiptTrust,
  assertTrustPolicyBindings,
  offlineVerify,
  parseArguments,
  parseInvocation,
} from "../go-promotion.mjs";
import {
  GO_PROMOTION_RAILWAY_RELEASE_SERVICES,
  GO_PROMOTION_REQUIRED_APPROVAL_ROLES,
  canonicalSha256,
} from "../lib/go-promotion-receipt.mjs";

const SHA = "a".repeat(40);
const REQUEST_SHA256 = `sha256:${"b".repeat(64)}`;
const REQUEST_REF = `r2:go-promotion/${SHA}/${REQUEST_SHA256.slice("sha256:".length)}.manifest.json`;

test("candidate-repository CLI exposes offline verification only", () => {
  assert.deepEqual(parseInvocation(["verify", "--candidate-sha", SHA]), {
    command: "verify",
    rawArgs: ["--candidate-sha", SHA],
  });
  for (const args of [
    [],
    ["collect"],
    ["issue"],
    ["sign"],
    ["--candidate-sha"],
    ["VERIFY"],
  ]) {
    assert.throws(() => parseInvocation(args), /COMMAND_REQUIRED_VERIFY/u);
  }
});

test("direct collect and issue invocations fail before reading credentials", () => {
  for (const command of ["collect", "issue"]) {
    const result = spawnSync(
      process.execPath,
      ["scripts/go-promotion.mjs", command],
      {
        cwd: new URL("../..", import.meta.url),
        encoding: "utf8",
        env: {
          ...process.env,
          GO_PROMOTION_SIGNING_PRIVATE_KEY_PEM_BASE64:
            "candidate-must-never-receive-this-value",
        },
      },
    );
    assert.equal(result.status, 1);
    assert.match(result.stderr, /NO_GO code=COMMAND_REQUIRED_VERIFY/u);
    assert.equal(result.stdout, "");
  }
});

test("offline trust policy binds every mutable public trust input", () => {
  const values = {
    evidenceTrustedKeyring: { keys: [{ keyId: "producer" }] },
    railwayIdentityPolicy: { project: { id: "project" } },
    receiptTrustedKeyring: { keys: [{ keyId: "receipt" }] },
  };
  const policy = {
    evidenceKeyringSha256: canonicalSha256(values.evidenceTrustedKeyring),
    railwayIdentityPolicySha256: canonicalSha256(values.railwayIdentityPolicy),
    receiptKeyringSha256: canonicalSha256(values.receiptTrustedKeyring),
  };
  assert.equal(assertTrustPolicyBindings(policy, values), true);
  for (const name of Object.keys(policy)) {
    const tampered = { ...policy, [name]: `sha256:${"f".repeat(64)}` };
    assert.throws(() => assertTrustPolicyBindings(tampered, values));
  }
});

test("offline verification binds signer, approvers and both Railway identities", () => {
  const policyDigest = `sha256:${"a".repeat(64)}`;
  const railwayIdentityPolicy = {
    project: { id: uuid(1) },
    environments: {
      production: { id: uuid(2) },
      staging: { id: uuid(3) },
    },
    services: Object.fromEntries(
      GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service, index) => [
        service,
        { id: uuid(100 + index) },
      ]),
    ),
  };
  const receipt = {
    approvals: GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role) => ({
      approverRef: `github-user:${role.toLowerCase()}-approver`,
      role,
    })),
    evidence: ["railway-production", "railway-staging"].map((category) => ({
      category,
      claims: {
        environmentId:
          railwayIdentityPolicy.environments[
            category === "railway-production" ? "production" : "staging"
          ].id,
        identityPolicySha256: policyDigest,
        projectId: railwayIdentityPolicy.project.id,
        serviceIds: GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service) => ({
          service,
          serviceId: railwayIdentityPolicy.services[service].id,
        })),
      },
    })),
  };
  const verification = { keyId: "go-root", keyVersion: 2 };
  const trustPolicy = {
    approvers: Object.fromEntries(
      GO_PROMOTION_REQUIRED_APPROVAL_ROLES.map((role) => [
        role,
        [`${role.toLowerCase()}-approver`],
      ]),
    ),
    railwayIdentityPolicySha256: policyDigest,
    signingKeyId: "go-root",
    signingKeyVersion: 2,
  };
  assert.equal(
    assertOfflineReceiptTrust(
      receipt,
      verification,
      trustPolicy,
      railwayIdentityPolicy,
    ),
    true,
  );
  assert.throws(() =>
    assertOfflineReceiptTrust(
      receipt,
      { ...verification, keyVersion: 3 },
      trustPolicy,
      railwayIdentityPolicy,
    ),
  );
  const untrustedApprover = structuredClone(receipt);
  untrustedApprover.approvals[0].approverRef = "github-user:mallory";
  assert.throws(
    () =>
      assertOfflineReceiptTrust(
        untrustedApprover,
        verification,
        trustPolicy,
        railwayIdentityPolicy,
      ),
    /GO_PROMOTION_APPROVER_NOT_TRUSTED/u,
  );
  const wrongService = structuredClone(receipt);
  wrongService.evidence[0].claims.serviceIds[0].serviceId = uuid(999);
  assert.throws(
    () =>
      assertOfflineReceiptTrust(
        wrongService,
        verification,
        trustPolicy,
        railwayIdentityPolicy,
      ),
    /OFFLINE_RAILWAY_IDENTITY_POLICY_MISMATCH/u,
  );
  receipt.evidence[1].claims.identityPolicySha256 = `sha256:${"b".repeat(64)}`;
  assert.throws(() =>
    assertOfflineReceiptTrust(
      receipt,
      verification,
      trustPolicy,
      railwayIdentityPolicy,
    ),
  );
});

test("offline verifier requires request binding, all trust roots and no signing options", () => {
  const args = [
    "--candidate-sha",
    SHA,
    "--release-id",
    "rel-go-2026-09-01",
    "--repository",
    "LuizDanielOliveira/MaWall",
    "--request-ref",
    REQUEST_REF,
    "--request-sha256",
    REQUEST_SHA256,
    "--receipt",
    "promotion-receipt.json",
    "--keyring",
    "trusted-keyring.json",
    "--trust-policy",
    "trust-policy.json",
    "--railway-identity-policy",
    "railway-identity.json",
    "--evidence-keyring",
    "evidence-keyring.json",
  ];
  const result = parseArguments(args, "verify");
  assert.equal(result.receipt, "promotion-receipt.json");
  assert.equal(result.requestRef, REQUEST_REF);
  assert.equal(result.requestSha256, REQUEST_SHA256);
  for (const forbidden of [
    "--request-key",
    "--output-dir",
    "--require-protected-environment",
    "--signing-private-key",
  ]) {
    assert.throws(() =>
      parseArguments([...args, forbidden, "value"], "verify"),
    );
  }
  assert.throws(
    () => parseArguments(args, "issue"),
    /COMMAND_REQUIRED_VERIFY/u,
  );
  assert.throws(() => parseArguments(args.slice(0, -2), "verify"));
  assert.throws(() =>
    parseArguments([...args, "--candidate-sha", SHA], "verify"),
  );
});

test("offline verification rejects a cross-candidate request ref before reading files", async () => {
  await assert.rejects(
    offlineVerify({
      candidateSha: SHA,
      evidenceKeyring: "must-not-be-read.json",
      keyring: "must-not-be-read.json",
      railwayIdentityPolicy: "must-not-be-read.json",
      receipt: "must-not-be-read.json",
      releaseId: "rel-go-2026-09-01",
      repository: "LuizDanielOliveira/MaWall",
      requestRef: REQUEST_REF.replace(SHA, "c".repeat(40)),
      requestSha256: REQUEST_SHA256,
      trustPolicy: "must-not-be-read.json",
    }),
    (error) => error.code === "REQUEST_BINDING_INVALID",
  );
});

function uuid(value) {
  return `00000000-0000-4000-8000-${String(value).padStart(12, "0")}`;
}

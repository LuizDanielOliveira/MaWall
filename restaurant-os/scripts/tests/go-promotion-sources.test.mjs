import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { test } from "node:test";

import {
  GoPromotionSourceError,
  assertValidRailwayIdentityPolicy,
  canonicalJson,
  collectAuthenticatedRailwayInventory,
  readR2JsonManifest,
  sha256,
  signOperationalEvidenceManifest,
  verifyOperationalEvidenceManifest,
} from "../lib/go-promotion-sources.mjs";
import { GO_PROMOTION_RAILWAY_RELEASE_SERVICES } from "../lib/go-promotion-receipt.mjs";

const SHA = "a".repeat(40);
const REPOSITORY = "LuizDanielOliveira/MaWall";
const RELEASE_ID = "rel-go-2026-09-01";
const NOW = "2026-09-01T20:00:00.000Z";
const PROJECT_ID = syntheticUuid(900);
const PRODUCTION_ENVIRONMENT_ID = syntheticUuid(901);
const SERVICE_IDENTITIES = Object.freeze(
  Object.fromEntries(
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
);
const PLATFORM_IDENTITIES = Object.freeze({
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
});
const RAILWAY_IDENTITY_OPTIONS = Object.freeze({
  expectedEnvironmentId: PRODUCTION_ENVIRONMENT_ID,
  expectedPlatformServices: PLATFORM_IDENTITIES,
  expectedProjectId: PROJECT_ID,
  expectedServices: SERVICE_IDENTITIES,
});
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const EVIDENCE_KEYRING = {
  keys: [
    {
      algorithm: "Ed25519",
      categories: ["backup-restore"],
      keyId: "go-tool-backup",
      keyVersion: 1,
      notAfter: "2026-09-03T00:00:00.000Z",
      notBefore: "2026-08-31T00:00:00.000Z",
      publicKeyPem: publicKey
        .export({ format: "pem", type: "spki" })
        .toString(),
      status: "ACTIVE",
      toolId: "GO-TOOL-BACKUP",
      workflowPath: ".github/workflows/backup-proof.yml",
    },
  ],
  schemaVersion: 1,
};

function evidence(overrides = {}) {
  const payload = overrides.payload ?? { backupCount: 3, restore: "PASS" };
  const unsigned = {
    blockerCodes: [],
    candidateSha: SHA,
    capturedAt: "2026-09-01T19:55:00.000Z",
    category: "backup-restore",
    expiresAt: "2026-09-02T19:55:00.000Z",
    kind: "mawall-go-operational-evidence",
    payload,
    payloadSha256: sha256(Buffer.from(canonicalJson(payload), "utf8")),
    producer: {
      toolId: "GO-TOOL-BACKUP",
      toolSha: SHA,
      workflowPath: ".github/workflows/backup-proof.yml",
      workflowRunAttempt: 1,
      workflowRunId: 123,
    },
    releaseId: RELEASE_ID,
    repository: REPOSITORY,
    schemaVersion: 3,
    status: "PASS",
    testOnly: false,
    ...overrides,
  };
  return signOperationalEvidenceManifest(unsigned, {
    privateKey,
    keyId: "go-tool-backup",
    keyVersion: 1,
    trustedKeyring: EVIDENCE_KEYRING,
  });
}

function errorCode(error, code) {
  return error instanceof GoPromotionSourceError && error.code === code;
}

test("reads an immutable R2 manifest only when its exact byte digest matches", async () => {
  const document = evidence();
  const bytes = Buffer.from(`${JSON.stringify(document)}\n`, "utf8");
  const objectDigest = sha256(bytes);
  const key = `go-promotion/${SHA}/${objectDigest.slice(7)}.manifest.json`;
  const client = {
    async get(observedKey) {
      assert.equal(observedKey, key);
      return { arrayBuffer: async () => bytes };
    },
  };
  const result = await readR2JsonManifest(client, {
    key,
    expectedSha256: objectDigest,
    expectedCandidateSha: SHA,
  });
  assert.equal(result.objectSha256, sha256(bytes));
  assert.equal(result.document.candidateSha, SHA);
  assert.equal(Object.isFrozen(result.document), true);
});

test("R2 JSON rejects duplicate keys before a hidden secret can be overwritten", async () => {
  const bytes = Buffer.from(
    `{"candidateSha":"${SHA}","payload":"APP_USR-hidden-secret-value","payload":"safe"}`,
    "utf8",
  );
  const objectDigest = sha256(bytes);
  const key = `go-promotion/${SHA}/${objectDigest.slice(7)}.manifest.json`;
  await assert.rejects(
    readR2JsonManifest(
      { get: async () => ({ arrayBuffer: async () => bytes }) },
      {
        key,
        expectedSha256: objectDigest,
        expectedCandidateSha: SHA,
      },
    ),
    (error) => errorCode(error, "R2_JSON_INVALID"),
  );
});

test("fails closed for missing objects, traversal and a different digest", async () => {
  await assert.rejects(
    readR2JsonManifest(
      { get: async () => null },
      {
        key: `go-promotion/${SHA}/${"1".repeat(64)}.manifest.json`,
        expectedSha256: `sha256:${"1".repeat(64)}`,
        expectedCandidateSha: SHA,
      },
    ),
    (error) => errorCode(error, "R2_OBJECT_MISSING"),
  );
  await assert.rejects(
    readR2JsonManifest(
      { get: async () => null },
      {
        key: `promotion/${SHA}/../escape.manifest.json`,
        expectedSha256: `sha256:${"1".repeat(64)}`,
        expectedCandidateSha: SHA,
      },
    ),
    (error) => errorCode(error, "R2_OBJECT_KEY_INVALID"),
  );
  await assert.rejects(
    readR2JsonManifest(
      { get: async () => ({ arrayBuffer: async () => Buffer.from("{}") }) },
      {
        key: `go-promotion/${SHA}/${"1".repeat(64)}.manifest.json`,
        expectedSha256: `sha256:${"1".repeat(64)}`,
        expectedCandidateSha: SHA,
      },
    ),
    (error) => errorCode(error, "R2_OBJECT_DIGEST_MISMATCH"),
  );
});

test("accepts only fresh, real, blocker-free, same-SHA operational evidence", () => {
  const result = verifyOperationalEvidenceManifest(evidence(), {
    category: "backup-restore",
    repository: REPOSITORY,
    releaseId: RELEASE_ID,
    candidateSha: SHA,
    now: NOW,
    trustedKeyring: EVIDENCE_KEYRING,
  });
  assert.deepEqual(result, {
    category: "backup-restore",
    candidateSha: SHA,
    capturedAt: "2026-09-01T19:55:00.000Z",
    expiresAt: "2026-09-02T19:55:00.000Z",
    payloadSha256: evidence().payloadSha256,
    producer: {
      toolId: "GO-TOOL-BACKUP",
      toolSha: SHA,
      workflowPath: ".github/workflows/backup-proof.yml",
      workflowRunAttempt: 1,
      workflowRunId: 123,
    },
  });
});

test("rejects simulated, stale, cross-SHA, blocked and tampered evidence", () => {
  const cases = [
    evidence({ testOnly: true }),
    evidence({ expiresAt: "2026-09-01T19:59:59.000Z" }),
    evidence({ candidateSha: "b".repeat(40) }),
    evidence({ blockerCodes: ["RESTORE_UNPROVEN"] }),
    evidence({ payloadSha256: `sha256:${"0".repeat(64)}` }),
  ];
  for (const document of cases) {
    assert.throws(
      () =>
        verifyOperationalEvidenceManifest(document, {
          category: "backup-restore",
          repository: REPOSITORY,
          releaseId: RELEASE_ID,
          candidateSha: SHA,
          now: NOW,
          trustedKeyring: EVIDENCE_KEYRING,
        }),
      (error) => errorCode(error, "OPERATIONAL_EVIDENCE_INVALID"),
    );
  }
});

test("rejects signature tampering, wrong key scope and private key material", () => {
  const signed = evidence();
  const tampered = structuredClone(signed);
  tampered.payload.restore = "ALTERED";
  const signatureTampered = structuredClone(signed);
  signatureTampered.attestation.value = `${signatureTampered.attestation.value.slice(0, -2)}AA`;
  const wrongScope = structuredClone(EVIDENCE_KEYRING);
  wrongScope.keys[0].categories = ["smoke"];
  const privateMaterial = structuredClone(EVIDENCE_KEYRING);
  privateMaterial.keys[0].publicKeyPem = privateKey
    .export({ format: "pem", type: "pkcs8" })
    .toString();
  const invalidDateWindow = structuredClone(EVIDENCE_KEYRING);
  invalidDateWindow.keys[0].notAfter = "2026-13-03T00:00:00.000Z";
  const reversedWindow = structuredClone(EVIDENCE_KEYRING);
  reversedWindow.keys[0].notAfter = "2026-08-30T00:00:00.000Z";
  const emptyWindow = structuredClone(EVIDENCE_KEYRING);
  emptyWindow.keys[0].notAfter = emptyWindow.keys[0].notBefore;

  for (const [document, keyring] of [
    [tampered, EVIDENCE_KEYRING],
    [signatureTampered, EVIDENCE_KEYRING],
    [signed, wrongScope],
    [signed, privateMaterial],
    [signed, invalidDateWindow],
    [signed, reversedWindow],
    [signed, emptyWindow],
  ]) {
    assert.throws(
      () =>
        verifyOperationalEvidenceManifest(document, {
          category: "backup-restore",
          repository: REPOSITORY,
          releaseId: RELEASE_ID,
          candidateSha: SHA,
          now: NOW,
          trustedKeyring: keyring,
        }),
      (error) => errorCode(error, "OPERATIONAL_EVIDENCE_INVALID"),
    );
  }
});

test("rejects secret-shaped keys and values before they can enter evidence", async () => {
  const document = evidence({
    payload: { authorization: "Bearer do-not-print-this-value" },
  });
  // The signed envelope may still contain a forbidden field. The R2 boundary
  // must reject it before the signature verifier ever sees the payload.
  const bytes = Buffer.from(JSON.stringify(document));
  const objectDigest = sha256(bytes);
  await assert.rejects(
    readR2JsonManifest(
      { get: async () => ({ arrayBuffer: async () => bytes }) },
      {
        key: `go-promotion/${SHA}/${objectDigest.slice(7)}.manifest.json`,
        expectedSha256: objectDigest,
        expectedCandidateSha: SHA,
      },
    ),
    (error) => errorCode(error, "SENSITIVE_KEY_REFUSED"),
  );
});

test("reopens Railway through the authenticated collector and binds the full SHA", async () => {
  let invocation;
  let projectionOptions;
  const inventory = railwayInventory();
  inventory.project.name = "Mawall Tecnology Sistems";
  const result = await collectAuthenticatedRailwayInventory(
    {
      candidateSha: SHA,
      capturedAt: NOW,
      railwayToken: "r".repeat(32),
      ...RAILWAY_IDENTITY_OPTIONS,
    },
    {
      execute: async (command, args, options) => {
        invocation = { command, args, options };
        return { stdout: JSON.stringify(inventory) };
      },
      cwd: "C:/workspace/restaurant-os",
      validateInventory: (_value, options) => {
        projectionOptions = options;
        return inventory;
      },
    },
  );
  assert.equal(invocation.command, process.execPath);
  assert.ok(invocation.args.includes(`--project=${PROJECT_ID}`));
  assert.ok(invocation.args.includes(`--expected-project-id=${PROJECT_ID}`));
  assert.ok(
    invocation.args.includes(
      `--expected-environment-id=${PRODUCTION_ENVIRONMENT_ID}`,
    ),
  );
  assert.ok(
    !invocation.args.some((arg) => arg.startsWith("--expected-project=")),
  );
  assert.deepEqual(projectionOptions, {
    expectedEnvironment: "production",
    expectedProjectId: PROJECT_ID,
    expectedEnvironmentId: PRODUCTION_ENVIRONMENT_ID,
  });
  assert.equal(
    invocation.args.includes(`--expected-deployment-sha=${SHA}`),
    true,
  );
  assert.equal(invocation.options.env.RAILWAY_TOKEN, "r".repeat(32));
  assert.equal(
    Object.hasOwn(
      invocation.options.env,
      "GO_PROMOTION_SIGNING_PRIVATE_KEY_PEM_BASE64",
    ),
    false,
  );
  assert.equal(result.inventory.state, "AUTHENTICATED_COMPLETE");
  assert.match(result.sha256, /^sha256:[0-9a-f]{64}$/u);
});

test("staging usa os UUIDs da politica sem herdar o ambiente de producao", async () => {
  const stagingId = syntheticUuid(902);
  const inventory = railwayInventory({
    environment: { name: "staging", id: stagingId },
  });
  for (const [name, record] of Object.entries(inventory.services)) {
    record.environmentServiceInstanceId =
      SERVICE_IDENTITIES[name].instances.staging;
  }
  for (const record of inventory.platformServices) {
    record.environmentServiceInstanceId =
      PLATFORM_IDENTITIES[record.railwayServiceName].instances.staging;
  }
  await collectAuthenticatedRailwayInventory(
    {
      candidateSha: SHA,
      capturedAt: NOW,
      railwayToken: "r".repeat(32),
      ...RAILWAY_IDENTITY_OPTIONS,
      environment: "staging",
      expectedEnvironmentId: stagingId,
    },
    {
      cwd: "C:/workspace/restaurant-os",
      execute: async (_command, args) => {
        assert.ok(args.includes(`--expected-environment-id=${stagingId}`));
        assert.ok(args.includes("--environment=staging"));
        return { stdout: JSON.stringify(inventory) };
      },
      validateInventory: (_value, options) => {
        assert.equal(options.expectedEnvironmentId, stagingId);
        assert.equal(options.expectedEnvironment, "staging");
        assert.equal(options.expectedProjectId, PROJECT_ID);
        return inventory;
      },
    },
  );
});

test("Railway fails closed for partial, stale or cross-SHA inventories", async () => {
  const wrongServiceInstance = railwayInventory();
  wrongServiceInstance.services.api.environmentServiceInstanceId =
    syntheticUuid(9990);
  const wrongPlatformInstance = railwayInventory();
  wrongPlatformInstance.platformServices[0].environmentServiceInstanceId =
    syntheticUuid(9991);
  for (const inventory of [
    railwayInventory({
      findings: [{ code: "SERVICE_BUILD_ONLY" }],
      state: "AUTHENTICATED_PARTIAL",
    }),
    railwayInventory({
      expectedDeploymentSha: "b".repeat(40),
    }),
    railwayInventory({
      capturedAt: "2026-08-31T00:00:00.000Z",
    }),
    railwayInventory({
      project: { id: syntheticUuid(999), name: "zoological-energy" },
    }),
    wrongServiceInstance,
    wrongPlatformInstance,
  ]) {
    await assert.rejects(
      collectAuthenticatedRailwayInventory(
        {
          candidateSha: SHA,
          capturedAt: NOW,
          railwayToken: "r".repeat(32),
          ...RAILWAY_IDENTITY_OPTIONS,
        },
        {
          execute: async () => ({ stdout: JSON.stringify(inventory) }),
          cwd: "C:/workspace/restaurant-os",
          validateInventory: () => inventory,
        },
      ),
      (error) => errorCode(error, "RAILWAY_INVENTORY_NOT_PROMOTABLE"),
    );
  }
});

test("Railway authenticated complete literal cannot replace canonical projection validation", async () => {
  const inventory = railwayInventory();
  await assert.rejects(
    collectAuthenticatedRailwayInventory(
      {
        candidateSha: SHA,
        capturedAt: NOW,
        railwayToken: "r".repeat(32),
        ...RAILWAY_IDENTITY_OPTIONS,
      },
      {
        execute: async () => ({ stdout: JSON.stringify(inventory) }),
        cwd: "C:/workspace/restaurant-os",
      },
    ),
    (error) => errorCode(error, "RAILWAY_INVENTORY_NOT_PROMOTABLE"),
  );
});

test("upstream Railway errors are redacted and never echo tokens", async () => {
  const token = "railway-secret-token-that-must-not-leak";
  await assert.rejects(
    collectAuthenticatedRailwayInventory(
      {
        candidateSha: SHA,
        capturedAt: NOW,
        railwayToken: "r".repeat(32),
        ...RAILWAY_IDENTITY_OPTIONS,
      },
      {
        execute: async () => {
          const error = new Error(`failed with ${token}`);
          error.stderr = token;
          throw error;
        },
        cwd: "C:/workspace/restaurant-os",
      },
    ),
    (error) => {
      assert.equal(error.code, "RAILWAY_AUTHENTICATED_READ_FAILED");
      assert.equal(JSON.stringify(error).includes(token), false);
      assert.equal(error.message.includes(token), false);
      return true;
    },
  );
});

test("Railway identity policy pins project, environments and every canonical service UUID", () => {
  const policy = {
    environments: {
      production: { id: PRODUCTION_ENVIRONMENT_ID, name: "production" },
      staging: { id: syntheticUuid(902), name: "staging" },
    },
    project: { id: PROJECT_ID, name: "zoological-energy" },
    platformServices: PLATFORM_IDENTITIES,
    schemaVersion: 1,
    services: SERVICE_IDENTITIES,
  };
  assert.deepEqual(assertValidRailwayIdentityPolicy(policy), policy);

  const reusedEnvironment = structuredClone(policy);
  reusedEnvironment.environments.staging.id = PRODUCTION_ENVIRONMENT_ID;
  assert.throws(
    () => assertValidRailwayIdentityPolicy(reusedEnvironment),
    (error) => errorCode(error, "RAILWAY_IDENTITY_POLICY_INVALID"),
  );
  const reusedInstance = structuredClone(policy);
  reusedInstance.services.api.instances.staging =
    reusedInstance.services.api.instances.production;
  assert.throws(
    () => assertValidRailwayIdentityPolicy(reusedInstance),
    (error) => errorCode(error, "RAILWAY_IDENTITY_POLICY_INVALID"),
  );
});

function railwayInventory(overrides = {}) {
  return {
    capturedAt: NOW,
    environment: { id: PRODUCTION_ENVIRONMENT_ID, name: "production" },
    expectedDeploymentSha: SHA,
    findings: [],
    project: { id: PROJECT_ID, name: "zoological-energy" },
    platformServices: ["postgres", "redis"].map((service) => ({
      environmentServiceInstanceId:
        PLATFORM_IDENTITIES[service].instances.production,
      railwayServiceId: PLATFORM_IDENTITIES[service].id,
      railwayServiceName: service,
    })),
    repositoryHead: SHA,
    services: Object.fromEntries(
      GO_PROMOTION_RAILWAY_RELEASE_SERVICES.map((service) => [
        service,
        {
          environmentServiceInstanceId:
            SERVICE_IDENTITIES[service].instances.production,
          railwayServiceId: SERVICE_IDENTITIES[service].id,
        },
      ]),
    ),
    state: "AUTHENTICATED_COMPLETE",
    ...overrides,
  };
}

function syntheticUuid(value) {
  return `a0000000-a000-4000-8000-${value.toString(16).padStart(12, "0")}`;
}

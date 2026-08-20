import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  assessRollbackReadiness,
  classifyRollbackTargets,
} from "../lib/release-rollback-check.mjs";

const HEAD_SHA = "e".repeat(40);
const VERSIONED_MANIFEST = JSON.parse(
  await readFile(
    new URL("../../docs/releases/rel-00-beta-candidate.json", import.meta.url),
    "utf8",
  ),
);
const VERSIONED_INVENTORY = JSON.parse(
  await readFile(
    new URL(
      "../../docs/releases/rel-00-railway-inventory-2026-08-20.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

const gitAlwaysTrue = {
  commitExists: async () => true,
  isAncestor: async () => true,
};

test("inventario parcial classifica 7 rollbacks, 2 BUILD_ONLY, 1 RETAIN e 1 ABSENT sem PASS silencioso", async () => {
  const assessment = await assessRollbackReadiness(
    frozenManifest(),
    frozenInventory(),
    { headSha: HEAD_SHA, ...gitAlwaysTrue },
  );

  assert.equal(assessment.result, "NO_GO");
  assert.equal(assessment.inventoryClaimsComplete, false);
  assert.equal(
    assessment.externalEvidenceAttestation,
    "UNVERIFIED_OPAQUE_REFERENCES",
  );
  assert.deepEqual(assessment.readyServices, [
    "api",
    "kafka-consumer",
    "menu",
    "web",
    "worker",
    "worker-analytics",
    "worker-outbound",
  ]);
  assert.deepEqual(assessment.buildOnlyServices, [
    "db-backup",
    "db-backup-watchdog",
  ]);
  assert.deepEqual(assessment.retainedServices, ["redpanda"]);
  assert.deepEqual(assessment.absentServices, ["synthetic-monitor"]);
  assert.equal(assessment.ancestry.length, 7);
});

test("inventario autodeclarado completo produz somente estrutura valida, nunca PASS", async () => {
  const manifest = frozenManifest();
  const inventory = executableInventory();
  inventory.capturedAt = "2000-01-01T00:00:00.000Z";
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";

  const assessment = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });

  assert.equal(assessment.result, "ROLLBACK_STRUCTURE_VALID");
  assert.equal(assessment.promotionDecision, "NO_GO");
  assert.equal(assessment.inventoryClaimsComplete, true);
  assert.equal(assessment.structureValid, true);
  assert.equal(
    assessment.externalEvidenceAttestation,
    "UNVERIFIED_OPAQUE_REFERENCES",
  );
  assert.equal(assessment.readyServices.length, 10);
  assert.deepEqual(assessment.retainedServices, ["redpanda"]);
  assert.deepEqual(assessment.buildOnlyServices, []);
  assert.deepEqual(assessment.absentServices, []);
});

test("alvo igual ao proprio candidato e NO_GO, nunca rollback executavel", async () => {
  const manifest = frozenManifest();
  const inventory = executableInventory();
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";
  inventory.services.api.currentDeployment.gitSha = HEAD_SHA;

  const assessment = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });

  assert.equal(assessment.result, "NO_GO");
  assert.match(assessment.problems.join("\n"), /rollback no-op e proibido/u);
});

test("estado livre como DONE e recusado estruturalmente", () => {
  const inventory = frozenInventory();
  inventory.services.api.observationState = "DONE";

  const classification = classifyRollbackTargets(frozenManifest(), inventory);
  assert.match(
    classification.problems.join("\n"),
    /services\.api\.observationState e invalido/u,
  );
});

test("targetRef escolhe exatamente current ou previous observado", async () => {
  const manifest = frozenManifest();
  manifest.services.api.rollback.targetRef = "previousSuccessfulDeployment";
  const inventory = frozenInventory();

  const assessment = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });
  const api = assessment.ancestry.find((entry) => entry.service === "api");
  assert.equal(
    api.deploymentId,
    inventory.services.api.previousSuccessfulDeployment.deploymentId,
  );
  assert.equal(
    api.gitSha,
    inventory.services.api.previousSuccessfulDeployment.gitSha,
  );
});

test("alvo Git inexistente ou fora da ancestralidade do HEAD reprova", async () => {
  const manifest = frozenManifest();
  const inventory = executableInventory();
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";
  const missing = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    commitExists: async () => false,
    isAncestor: async () => true,
  });
  assert.equal(missing.result, "NO_GO");
  assert.match(missing.problems.join("\n"), /SHA inexistente/u);

  const divergent = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    commitExists: async () => true,
    isAncestor: async () => false,
  });
  assert.equal(divergent.result, "NO_GO");
  assert.match(divergent.problems.join("\n"), /nao e ancestral do HEAD/u);
});

test("manifesto estruturalmente quebrado reprova antes de olhar targets", async () => {
  const manifest = frozenManifest();
  delete manifest.services.api;

  const assessment = await assessRollbackReadiness(
    manifest,
    frozenInventory(),
    { headSha: HEAD_SHA, ...gitAlwaysTrue },
  );
  assert.equal(assessment.result, "NO_GO");
  assert.ok(assessment.problems.length > 0);
  assert.deepEqual(assessment.readyServices, []);
});

test("HEAD irresoluvel e NO_GO com motivo proprio", async () => {
  const assessment = await assessRollbackReadiness(
    frozenManifest(),
    frozenInventory(),
    { headSha: null, ...gitAlwaysTrue },
  );
  assert.equal(assessment.result, "NO_GO");
  assert.match(assessment.problems.join("\n"), /HEAD invalido/u);
});

function frozenManifest() {
  return structuredClone(VERSIONED_MANIFEST);
}

function frozenInventory() {
  return structuredClone(VERSIONED_INVENTORY);
}

function executableInventory() {
  const inventory = frozenInventory();
  inventory.state = "AUTHENTICATED_COMPLETE";
  inventory.capturedAt = "2026-08-20T12:00:00.000Z";
  inventory.project.id = "11111111-1111-4111-8111-111111111111";
  inventory.environment.id = "22222222-2222-4222-8222-222222222222";
  for (const [index, [service, observed]] of Object.entries(
    inventory.services,
  ).entries()) {
    observed.railwayServiceName ??= service;
    observed.railwayServiceId ??= `60000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`;
  }
  inventory.services["db-backup"].observationState = "DEPLOYMENT_SUCCESS";
  inventory.services["db-backup-watchdog"].observationState =
    "DEPLOYMENT_SUCCESS";
  inventory.services["synthetic-monitor"] = {
    railwayServiceName: "synthetic-monitor",
    railwayServiceId: "33333333-3333-4333-8333-333333333333",
    observationState: "DEPLOYMENT_SUCCESS",
    currentDeployment: {
      deploymentId: "44444444-4444-4444-8444-444444444444",
      gitSha: VERSIONED_INVENTORY.repositoryHead,
    },
    previousSuccessfulDeployment: {
      deploymentId: "55555555-5555-4555-8555-555555555555",
      gitSha: VERSIONED_INVENTORY.repositoryHead,
    },
  };
  return inventory;
}

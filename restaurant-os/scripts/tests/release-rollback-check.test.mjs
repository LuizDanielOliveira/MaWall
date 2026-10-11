import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  assessRollbackReadiness,
  classifyRollbackTargets,
} from "../lib/release-rollback-check.mjs";
import {
  completeRailwayInventoryV2,
  partialRailwayInventoryV2,
} from "./helpers/railway-inventory-v2.mjs";

const HEAD_SHA = "e".repeat(40);
const VERSIONED_MANIFEST = JSON.parse(
  await readFile(
    new URL("../../docs/releases/rel-00-beta-candidate.json", import.meta.url),
    "utf8",
  ),
);
const gitAlwaysTrue = {
  commitExists: async () => true,
  isAncestor: async () => true,
};

test("inventario parcial classifica 7 rollbacks, 2 BUILD_ONLY, 1 RETAIN e 1 alvo nao reexecutavel sem PASS silencioso", async () => {
  const assessment = await assessRollbackReadiness(
    frozenManifest(),
    frozenInventory(),
    { headSha: HEAD_SHA, now: "2026-08-20T12:00:00.000Z", ...gitAlwaysTrue },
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
  // synthetic-monitor existe desde 21/08; o degrade real que sobra e o alvo
  // de rollback ainda nao reexecutavel, que aparece como problema declarado.
  assert.deepEqual(assessment.absentServices, []);
  assert.deepEqual(assessment.problems, [
    "services.synthetic-monitor.rollback.targetRef nao resolve deployment executavel: target nao redeployable",
  ]);
  assert.equal(assessment.ancestry.length, 0);
});

test("inventario autodeclarado completo produz somente estrutura valida, nunca PASS", async () => {
  const manifest = frozenManifest();
  const inventory = executableInventory();
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";

  const assessment = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    // Relogio explicito alinhado ao CAPTURED_AT do fixture: sem ele o teste
    // usa o relogio real e apodrece 24h depois da data fixa (mordido 21/08).
    now: "2026-08-20T12:00:00.000Z",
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

test("rollback recusa inventario stale ou futuro com relogio explicito", async () => {
  const baseline = executableInventory();
  const manifest = frozenManifest();
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";

  for (const [name, capturedAt, now, pattern] of [
    ["stale", "2026-08-19T11:29:59.999Z", "2026-08-20T11:30:00.000Z", /stale/u],
    [
      "future",
      "2026-08-20T11:35:00.001Z",
      "2026-08-20T11:30:00.000Z",
      /futuro/u,
    ],
  ]) {
    const inventory = structuredClone(baseline);
    inventory.capturedAt = capturedAt;
    const assessment = await assessRollbackReadiness(manifest, inventory, {
      headSha: HEAD_SHA,
      now,
      ...gitAlwaysTrue,
    });
    assert.equal(assessment.result, "NO_GO", name);
    assert.match(assessment.problems.join("\n"), pattern, name);
  }
});

test("alvo igual ao proprio candidato e NO_GO, nunca rollback executavel", async () => {
  const manifest = frozenManifest();
  const inventory = executableInventory();
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";
  // O alvo e o deployment que o MANIFESTO aponta para a API. Ate 11/10/2026
  // era sempre `currentDeployment`; o GO W1 (post-hoc, com o release ja no
  // ar) aponta `previousSuccessfulDeployment`. O invariante e o mesmo nos
  // dois: o alvo nunca pode ser o proprio candidato.
  const targetRef = manifest.services.api.rollback.targetRef;
  inventory.services.api[targetRef].gitSha = HEAD_SHA;
  if (targetRef === "currentDeployment") {
    inventory.services.api.latestAttempt.gitSha = HEAD_SHA;
    inventory.state = "AUTHENTICATED_PARTIAL";
    inventory.findings = [
      {
        code: "DEPLOYMENT_SHA_DIVERGES",
        service: "api",
        detail: {
          actualSha: HEAD_SHA,
          expectedSha: inventory.expectedDeploymentSha,
        },
      },
    ];
    manifest.railwayInventoryBinding.state = "AUTHENTICATED_PARTIAL";
  }

  const assessment = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });

  assert.equal(assessment.result, "NO_GO");
  assert.match(assessment.problems.join("\n"), /SHA candidato/u);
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
  // Inventario completo: o parcial carrega o alvo nao reexecutavel do
  // synthetic-monitor, que zera a ancestralidade e esconderia esta prova.
  const inventory = executableInventory();
  manifest.railwayInventoryBinding.state = "AUTHENTICATED_COMPLETE";

  const assessment = await assessRollbackReadiness(manifest, inventory, {
    headSha: HEAD_SHA,
    now: "2026-08-20T12:00:00.000Z",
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
  return partialRailwayInventoryV2();
}

function executableInventory() {
  return completeRailwayInventoryV2();
}

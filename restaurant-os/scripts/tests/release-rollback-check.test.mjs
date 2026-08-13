import assert from "node:assert/strict";
import test from "node:test";

import { BETA_PROFILE, RELEASE_SERVICES } from "../lib/release-candidate.mjs";
import {
  assessRollbackReadiness,
  classifyRollbackTargets,
} from "../lib/release-rollback-check.mjs";

const BASE_SHA = "1dcb53badf370fe3274e380974d97daae2b584f4";
const HEAD_SHA = "e".repeat(40);
const BRANCH = "codex/rel-00-20260811";

const gitAlwaysTrue = {
  commitExists: async () => true,
  isAncestor: async () => true,
};

test("deploymentId null com EXTERNAL_INVENTORY_PENDING e NO_GO listando os servicos, nunca PASS silencioso", async () => {
  const assessment = await assessRollbackReadiness(frozenManifest(), {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });

  assert.equal(assessment.result, "NO_GO");
  assert.deepEqual(assessment.problems, []);
  assert.deepEqual(assessment.pendingServices, [...RELEASE_SERVICES]);
  assert.deepEqual(assessment.readyServices, []);
  assert.equal(assessment.ancestry.length, 1);
  assert.equal(assessment.ancestry[0].gitSha, BASE_SHA);
});

test("com todos os deploymentIds reais preenchidos o veredito e PASS", async () => {
  const manifest = frozenManifest();
  for (const service of Object.values(manifest.services)) {
    service.rollbackTarget.deploymentId = "deploy-abc-123";
    service.rollbackTarget.deploymentIdState = "EXTERNAL_INVENTORY_VERIFIED";
  }
  const assessment = await assessRollbackReadiness(manifest, {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });

  assert.equal(assessment.result, "PASS");
  assert.deepEqual(assessment.pendingServices, []);
  assert.deepEqual(assessment.readyServices, [...RELEASE_SERVICES]);
});

test("deploymentId null sem estado pendente explicito e problema, nao pendencia", () => {
  const manifest = frozenManifest();
  manifest.services.api.rollbackTarget.deploymentIdState = "DONE";

  const classification = classifyRollbackTargets(manifest);
  assert.equal(classification.pendingServices.includes("api"), false);
  assert.match(
    classification.problems.join("\n"),
    /services\.api\.rollbackTarget sem deploymentId e sem EXTERNAL_INVENTORY_PENDING explicito/u,
  );
});

test("deploymentId preenchido junto com EXTERNAL_INVENTORY_PENDING e contradicao", () => {
  const manifest = frozenManifest();
  manifest.services.web.rollbackTarget.deploymentId = "deploy-web-1";

  const classification = classifyRollbackTargets(manifest);
  assert.match(
    classification.problems.join("\n"),
    /services\.web\.rollbackTarget declara EXTERNAL_INVENTORY_PENDING mas deploymentId esta preenchido/u,
  );
});

test("alvo Git inexistente ou fora da ancestralidade do HEAD reprova", async () => {
  const missing = await assessRollbackReadiness(frozenManifest(), {
    headSha: HEAD_SHA,
    commitExists: async () => false,
    isAncestor: async () => true,
  });
  assert.equal(missing.result, "NO_GO");
  assert.match(missing.problems.join("\n"), /nao existe neste repositorio/u);

  const divergent = await assessRollbackReadiness(frozenManifest(), {
    headSha: HEAD_SHA,
    commitExists: async () => true,
    isAncestor: async () => false,
  });
  assert.equal(divergent.result, "NO_GO");
  assert.match(divergent.problems.join("\n"), /nao e ancestral do HEAD/u);
});

test("manifesto estruturalmente quebrado reprova antes de olhar deployments", async () => {
  const manifest = frozenManifest();
  delete manifest.services.api;

  const assessment = await assessRollbackReadiness(manifest, {
    headSha: HEAD_SHA,
    ...gitAlwaysTrue,
  });
  assert.equal(assessment.result, "NO_GO");
  assert.ok(assessment.problems.length > 0);
  assert.deepEqual(assessment.pendingServices, []);
});

test("HEAD irresoluvel e NO_GO com motivo proprio", async () => {
  const assessment = await assessRollbackReadiness(frozenManifest(), {
    headSha: null,
    ...gitAlwaysTrue,
  });
  assert.equal(assessment.result, "NO_GO");
  assert.match(assessment.problems.join("\n"), /HEAD invalido/u);
});

function frozenManifest() {
  return {
    schemaVersion: 1,
    releaseId: "rel-00-beta-foundation",
    candidate: {
      branch: BRANCH,
      baseSha: BASE_SHA,
      shaBinding: "operator-supplied-full-sha",
    },
    schema: {
      migrationHead: "20260813020000_ai01_ai02_private_chat",
      schemaFingerprint: "sha256:a79bd382ec08ed3b",
      migrationCount: 195,
    },
    betaProfile: { ...BETA_PROFILE },
    runtimePrerequisites: { PUBLIC_STORE_ENABLED: "true" },
    branchCapabilities: { CASH_CARD_ON_DELIVERY: "per-branch" },
    services: Object.fromEntries(
      RELEASE_SERVICES.map((service) => [
        service,
        {
          platform: "railway",
          rollbackTarget: {
            gitSha: BASE_SHA,
            deploymentId: null,
            deploymentIdState: "EXTERNAL_INVENTORY_PENDING",
          },
        },
      ]),
    ),
  };
}

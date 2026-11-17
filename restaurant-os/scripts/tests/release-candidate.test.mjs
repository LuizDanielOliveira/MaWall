import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  BETA_PROFILE,
  BETA_PROFILE_CANARY_REVERSIBLE,
  FULL_CAPABILITY_REQUIRED_ADAPTERS,
  FULL_CAPABILITY_SANDBOX_CAPABILITIES,
  RAILWAY_INVENTORY_MAX_AGE_MS,
  RAILWAY_INVENTORY_MAX_FUTURE_SKEW_MS,
  RELEASE_SERVICES,
  assertValidRailwayInventoryProjection,
  canonicalCapabilityKeyProblems,
  candidateInventoryBindingProblems,
  derivedPromotionBlockerCodes,
  migrationPolicyBaseProblems,
  candidateIdentityProblems,
  candidateManifestProblems,
  fullCapabilitySandboxProblems,
  migrationPolicyFindings,
  REVIEWED_BETA_MIGRATION_EXCEPTIONS,
  migrationHistoryProblems,
  parseExpectedToolchain,
  parseGitStatus,
  railwayInventoryProblems,
  railwayInventoryFreshnessProblems,
  railwayRollbackTargetProblems,
  sanitizeEvidenceText,
  strictVersionIdentityProblems,
  toolchainProblems,
  worktreeProblems,
  writeJsonAtomic,
} from "../lib/release-candidate.mjs";
import {
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
  RAILWAY_RELEASE_SERVICES,
  digestCanonical,
  normalizeRailwayRepositoryManifest,
} from "../lib/railway-inventory.mjs";
import {
  candidateRailwayAuthorityProblems,
  candidateRailwayManifestFingerprintProblems,
  candidateRailwayManifestFingerprints,
  parseStrictJsonBytes,
  railwayInventoryGitShas,
} from "../lib/release-runner.mjs";
import {
  CANDIDATE_SHA,
  bindManifestToInventory,
  completeRailwayInventoryV2,
  inventoryBytes,
  partialRailwayInventoryV2,
} from "./helpers/railway-inventory-v2.mjs";

const SHA = "1dcb53badf370fe3274e380974d97daae2b584f4";
const OTHER_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BRANCH = "codex/rel-00-20260811";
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
const VERSIONED_SANDBOX = JSON.parse(
  await readFile(
    new URL(
      "../../docs/releases/full-capability-sandbox.json",
      import.meta.url,
    ),
    "utf8",
  ),
);

test("freshness Railway exige relogio explicito e respeita limites exatos", () => {
  const now = "2026-08-20T12:00:00.000Z";
  const inventory = completeRailwayInventoryV2({ capturedAt: now });
  assert.deepEqual(railwayInventoryFreshnessProblems(inventory), [
    "inventario Railway freshness exige now ISO UTC explicito",
  ]);

  inventory.capturedAt = new Date(
    Date.parse(now) - RAILWAY_INVENTORY_MAX_AGE_MS,
  ).toISOString();
  assert.deepEqual(railwayInventoryFreshnessProblems(inventory, { now }), []);
  inventory.capturedAt = new Date(
    Date.parse(inventory.capturedAt) - 1,
  ).toISOString();
  assert.match(
    railwayInventoryFreshnessProblems(inventory, { now }).join("\n"),
    /stale/u,
  );

  inventory.capturedAt = new Date(
    Date.parse(now) + RAILWAY_INVENTORY_MAX_FUTURE_SKEW_MS,
  ).toISOString();
  assert.deepEqual(railwayInventoryFreshnessProblems(inventory, { now }), []);
  inventory.capturedAt = new Date(
    Date.parse(inventory.capturedAt) + 1,
  ).toISOString();
  assert.match(
    railwayInventoryFreshnessProblems(inventory, { now }).join("\n"),
    /futuro/u,
  );
});

test("binding do inventario preserva bytes invalidos sem colisao por normalizacao UTF-8", () => {
  const invalidUtf8 = Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0x7d]);
  const replacementUtf8 = Buffer.from([
    0x7b, 0x22, 0x78, 0x22, 0x3a, 0xef, 0xbf, 0xbd, 0x7d,
  ]);
  const manifest = structuredClone(VERSIONED_MANIFEST);
  const inventory = completeRailwayInventoryV2();
  manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
    .update(invalidUtf8)
    .digest("hex")}`;
  const exactProblems = candidateInventoryBindingProblems({
    manifest,
    inventory,
    inventoryText: invalidUtf8,
    sandboxProfile: VERSIONED_SANDBOX,
    candidateSha: CANDIDATE_SHA,
  });
  assert.equal(
    exactProblems.some((problem) =>
      problem.startsWith("railwayInventoryBinding.sha256 diverge"),
    ),
    false,
  );

  manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
    .update(replacementUtf8)
    .digest("hex")}`;
  assert.ok(
    candidateInventoryBindingProblems({
      manifest,
      inventory,
      inventoryText: invalidUtf8,
      sandboxProfile: VERSIONED_SANDBOX,
      candidateSha: CANDIDATE_SHA,
    }).some((problem) =>
      problem.startsWith("railwayInventoryBinding.sha256 diverge"),
    ),
  );
});

test("volume retido por decisao do dono e declarado, nunca escondido", () => {
  const orphan = {
    id: "70000000-0000-4000-8000-000000000009",
    name: "volume-orfao-retido",
    serviceName: null,
    mountPath: "/var/lib/postgresql/data",
    state: "READY",
    sizeMB: 5000,
    currentSizeMB: 128,
    pendingDeletion: false,
    retained: false,
  };

  // Sem retencao declarada, volume sem dono continua reprovando (a catraca).
  const naoRetido = completeRailwayInventoryV2();
  naoRetido.volumes.unshift(structuredClone(orphan));
  assert.match(
    railwayInventoryProblems(naoRetido).join("\n"),
    /exige exatamente um owner aninhado/u,
  );

  // Retido + finding declarado + estado PARTIAL: aceita limpo.
  const retido = completeRailwayInventoryV2();
  const retainedVolume = structuredClone(orphan);
  retainedVolume.retained = true;
  retido.volumes.unshift(retainedVolume);
  retido.findings.push({
    code: "VOLUME_RETAINED_WITHOUT_OWNER",
    service: "platform",
    detail: { name: retainedVolume.name, volumeId: retainedVolume.id },
  });
  retido.state = "AUTHENTICATED_PARTIAL";
  assert.deepEqual(railwayInventoryProblems(retido), []);

  // Retencao sem o finding correspondente: incoerencia reprovada.
  const semFinding = structuredClone(retido);
  semFinding.findings = [];
  semFinding.state = "AUTHENTICATED_COMPLETE";
  assert.match(
    railwayInventoryProblems(semFinding).join("\n"),
    /findings operacionais divergem/u,
  );

  // Volume retido nao pode ter dono aninhado.
  const comDono = structuredClone(retido);
  const postgres = comDono.platformServices.find(
    (service) => service.railwayServiceName === "Postgres",
  );
  postgres.volumes.push(
    structuredClone(comDono.volumes.find((v) => v.id === retainedVolume.id)),
  );
  assert.match(
    railwayInventoryProblems(comDono).join("\n"),
    /declarado retido nao pode ter owner aninhado/u,
  );
});

test("inventario prende UUIDs de producao e aceita renome de exibicao", () => {
  const inventory = completeRailwayInventoryV2();
  inventory.project.name = "Mawall Tecnology Sistems";
  assert.deepEqual(railwayInventoryProblems(inventory), []);
  for (const [scope, field] of [
    ["project", "project.id"],
    ["environment", "environment.id"],
  ]) {
    const wrong = structuredClone(inventory);
    wrong[scope].id = "90000000-0000-4000-8000-000000000999";
    assert.ok(
      railwayInventoryProblems(wrong).some((message) =>
        message.includes(`${field} diverge`),
      ),
    );
    assert.throws(
      () => assertValidRailwayInventoryProjection(wrong),
      /RAILWAY_INVENTORY_PROJECTION_INVALID/u,
    );
  }
  inventory.project.name = "Mawall?token=secret";
  assert.ok(
    railwayInventoryProblems(inventory).some((message) =>
      message.includes("project.name"),
    ),
  );
});

test("inventario Railway aceita somente schema v2 sanitizado e fechado", () => {
  assert.deepEqual(railwayInventoryProblems(completeRailwayInventoryV2()), []);
  // O snapshot versionado passou a ser uma captura v2 autenticada real
  // (20/08/2026); o contrato agora exige que ele valide limpo, e a rejeicao
  // de schema v1 continua provada por mutacao sintetica.
  assert.deepEqual(railwayInventoryProblems(VERSIONED_INVENTORY), []);
  const legacySchema = completeRailwayInventoryV2();
  legacySchema.schemaVersion = 1;
  assert.match(
    railwayInventoryProblems(legacySchema).join("\n"),
    /schemaVersion deve ser 2/u,
  );

  const mutations = [
    ["top-level extra", (value) => (value.token = "extra"), /chaves/u],
    [
      "secret policy",
      (value) => (value.collection.secretValuesPersisted = true),
      /politica sanitizada|politica de secrets/u,
    ],
    [
      "variable value",
      (value) => (value.services.api.variables.DATABASE_URL = "forbidden"),
      /politica sanitizada|chaves/u,
    ],
    [
      "deployment field",
      (value) => delete value.services.api.currentDeployment.createdAt,
      /currentDeployment.*chaves|createdAt/u,
    ],
    [
      "deployment capability",
      (value) => (value.services.api.currentDeployment.canRedeploy = "yes"),
      /canRedeploy/u,
    ],
    [
      "chronology",
      (value) =>
        (value.services.api.currentDeployment.createdAt = value.capturedAt),
      /anterior a captura/u,
    ],
    [
      "latest attempt chronology",
      (value) =>
        (value.services.api.latestAttempt.createdAt = value.capturedAt),
      /latestAttempt deve ser anterior a captura/u,
    ],
    [
      "platform latest chronology",
      (value) =>
        (value.platformServices[0].latestDeployment.createdAt =
          value.capturedAt),
      /latestDeployment.createdAt deve ser anterior a captura/u,
    ],
    [
      "complete latest attempt required",
      (value) => (value.services.api.latestAttempt = null),
      /latestAttempt exige material completo/u,
    ],
    [
      "same current latest git sha exact",
      (value) => (value.services.api.latestAttempt.gitSha = "e".repeat(40)),
      /igual ao currentDeployment exige id, gitSha, status e createdAt exatos/u,
    ],
    [
      "same current latest status exact",
      (value) => (value.services.api.latestAttempt.status = "SKIPPED"),
      /igual ao currentDeployment exige id, gitSha, status e createdAt exatos/u,
    ],
    [
      "same current latest timestamp exact",
      (value) =>
        (value.services.api.latestAttempt.createdAt =
          "2026-08-20T09:59:00.000Z"),
      /igual ao currentDeployment exige id, gitSha, status e createdAt exatos/u,
    ],
    [
      "same current latest build only forbidden",
      (value) => (value.services.api.latestAttempt.buildOnly = true),
      /buildOnly=false|igual ao currentDeployment/u,
    ],
    [
      "distinct latest status restricted",
      (value) => {
        value.services.api.latestAttempt.deploymentId =
          "a0000000-0000-4000-8000-000000000001";
        value.services.api.latestAttempt.status = "BUILDING";
      },
      /distinto deve ter status SKIPPED ou SUCCESS/u,
    ],
    [
      "distinct latest material required",
      (value) => {
        value.services.api.latestAttempt.deploymentId =
          "a0000000-0000-4000-8000-000000000001";
        value.services.api.latestAttempt.gitSha = null;
      },
      /exige material completo/u,
    ],
    [
      "previous status restricted",
      (value) =>
        (value.services.api.previousSuccessfulDeployment.status = "FAILED"),
      /previousSuccessfulDeployment.status deve ser SUCCESS ou REMOVED/u,
    ],
    [
      "capturedAt calendar roundtrip",
      (value) => (value.capturedAt = "2026-02-30T11:30:00.000Z"),
      /capturedAt deve ser ISO UTC/u,
    ],
    [
      "current deployment calendar roundtrip",
      (value) =>
        (value.services.api.currentDeployment.createdAt =
          "2026-02-30T10:00:00.000Z"),
      /currentDeployment.createdAt deve ser ISO UTC/u,
    ],
    [
      "previous deployment calendar roundtrip",
      (value) =>
        (value.services.api.previousSuccessfulDeployment.createdAt =
          "2026-02-30T09:00:00.000Z"),
      /previousSuccessfulDeployment.createdAt deve ser ISO UTC/u,
    ],
    [
      "latest attempt calendar roundtrip",
      (value) =>
        (value.services.api.latestAttempt.createdAt =
          "2026-02-30T10:00:00.000Z"),
      /latestAttempt.createdAt deve ser ISO UTC/u,
    ],
    [
      "platform deployment calendar roundtrip",
      (value) =>
        (value.platformServices[0].latestDeployment.createdAt =
          "2026-02-30T09:00:00.000Z"),
      /platformServices\[0\].latestDeployment.createdAt deve ser ISO UTC/u,
    ],
    [
      "redis authority",
      (value) =>
        (value.platformServices = value.platformServices.filter(
          (service) => service.railwayServiceName !== "Redis",
        )),
      /autoridade Redis/u,
    ],
    [
      "redpanda retained volume",
      (value) => (value.services.redpanda.volumes[0].pendingDeletion = true),
      /RETAIN nao esta presente e estavel/u,
    ],
    [
      "redpanda volume collection type",
      (value) => (value.services.redpanda.volumes = {}),
      /volumes deve ser array|RETAIN nao esta presente e estavel/u,
    ],
    [
      "platform authority volume collection type",
      (value) =>
        (value.platformServices.find(
          (service) => service.railwayServiceName === "Redis",
        ).volumes = {}),
      /volumes deve ser array|autoridade Redis esta incompleta/u,
    ],
    [
      "global null volume",
      (value) => (value.volumes[0] = null),
      /volumes\[0\] deve ser objeto|referencia volume nao global/u,
    ],
    [
      "manifest drift",
      (value) =>
        value.services.api.manifest.drift.push({
          path: "$.deploy.numReplicas",
          change: "VALUE_CHANGED",
        }),
      /manifesto implantado sem drift/u,
    ],
    [
      "self-declared partial",
      (value) => (value.state = "AUTHENTICATED_PARTIAL"),
      /state diverge de findings/u,
    ],
    [
      "canonical railway service identity reuse",
      (value) =>
        (value.services.web.railwayServiceId =
          value.services.api.railwayServiceId),
      /railwayServiceId .* reutilizado/u,
    ],
    [
      "cross-role railway service identity reuse",
      (value) =>
        (value.platformServices[0].railwayServiceId =
          value.services.api.railwayServiceId),
      /railwayServiceId .* reutilizado/u,
    ],
    [
      "cross-role environment instance identity reuse",
      (value) =>
        (value.platformServices[0].environmentServiceInstanceId =
          value.services.api.environmentServiceInstanceId),
      /environmentServiceInstanceId .* reutilizado/u,
    ],
    [
      "cross-namespace identity reuse",
      (value) =>
        (value.platformServices[0].environmentServiceInstanceId =
          value.services.api.railwayServiceId),
      /identidade .* reutilizada/u,
    ],
    [
      "canonical deployment identity reuse",
      (value) =>
        (value.services.web.currentDeployment.deploymentId =
          value.services.api.currentDeployment.deploymentId),
      /deploymentId .* reutilizado/u,
    ],
    [
      "cross-role deployment identity reuse",
      (value) =>
        (value.platformServices[0].latestDeployment.deploymentId =
          value.services.api.previousSuccessfulDeployment.deploymentId),
      /deploymentId .* reutilizado/u,
    ],
    [
      "project and environment identity disjoint",
      (value) => (value.environment.id = value.project.id),
      /identidade .* reutilizada/u,
    ],
    [
      "domain identity globally disjoint",
      (value) =>
        value.services.api.domains.push({
          kind: "RAILWAY",
          id: value.services.web.railwayServiceId,
          domain: "api.example.test",
          targetPort: 3000,
        }),
      /identidade .* reutilizada/u,
    ],
    [
      "runtime instance identity globally disjoint",
      (value) =>
        (value.services.api.runtime.instances[0].id = value.environment.id),
      /identidade .* reutilizada/u,
    ],
    [
      "volume cannot have multiple owners",
      (value) =>
        value.services.api.volumes.push(
          structuredClone(value.services.redpanda.volumes[0]),
        ),
      /volumeId .* exatamente um owner/u,
    ],
    [
      "volume cannot repeat in the global projection",
      (value) => value.volumes.push(structuredClone(value.volumes[0])),
      /volumeId .* exatamente um owner/u,
    ],
  ];
  for (const [name, mutate, pattern] of mutations) {
    const inventory = completeRailwayInventoryV2();
    mutate(inventory);
    assert.match(railwayInventoryProblems(inventory).join("\n"), pattern, name);
  }

  for (const [field, invalid] of [
    ["services", []],
    ["platformServices", {}],
    ["volumes", {}],
    ["findings", {}],
  ]) {
    const inventory = completeRailwayInventoryV2();
    inventory[field] = invalid;
    assert.doesNotThrow(() => railwayInventoryProblems(inventory), field);
    assert.ok(railwayInventoryProblems(inventory).length > 0, field);
  }
});

test("arrays Railway exigem ordem e unicidade semantica", async (t) => {
  await t.test("domains duplicados por kind+domain", () => {
    const inventory = completeRailwayInventoryV2();
    inventory.services.api.domains = [
      {
        kind: "RAILWAY",
        id: "a0000000-0000-4000-8000-000000000001",
        domain: "api.example.test",
        targetPort: 3000,
      },
      {
        kind: "RAILWAY",
        id: "a0000000-0000-4000-8000-000000000002",
        domain: "api.example.test",
        targetPort: 3000,
      },
    ];
    assert.match(
      railwayInventoryProblems(inventory).join("\n"),
      /domains nao pode conter duplicatas semanticas/u,
    );
  });

  await t.test("regions fora de ordem", () => {
    const inventory = completeRailwayInventoryV2();
    inventory.services.api.runtime.regions.push({
      region: "aa-east1",
      replicas: 0,
    });
    assert.match(
      railwayInventoryProblems(inventory).join("\n"),
      /regions deve estar ordenado canonicamente/u,
    );
  });

  await t.test("instances fora de ordem", () => {
    const inventory = completeRailwayInventoryV2();
    inventory.services.api.runtime.instances.unshift({
      id: "f0000000-0000-4000-8000-000000000001",
      status: "REMOVED",
    });
    assert.match(
      railwayInventoryProblems(inventory).join("\n"),
      /instances deve estar ordenado canonicamente/u,
    );
  });
});

test("COMPLETE aceita latest distinto somente material SKIPPED/SUCCESS e preserva RETAIN no-git", () => {
  for (const status of ["SKIPPED", "SUCCESS"]) {
    const inventory = completeRailwayInventoryV2();
    inventory.services.api.latestAttempt = {
      deploymentId: "a0000000-0000-4000-8000-000000000001",
      gitSha: "e".repeat(40),
      status,
      createdAt: "2026-08-20T10:15:00.000Z",
      buildOnly: false,
    };
    assert.deepEqual(railwayInventoryProblems(inventory), [], status);
  }

  const retained = completeRailwayInventoryV2();
  retained.services.redpanda.observationState = "NO_GIT_DEPLOYMENT";
  retained.services.redpanda.deploymentStatus = "SUCCESS";
  retained.services.redpanda.currentDeployment = null;
  retained.services.redpanda.previousSuccessfulDeployment = null;
  retained.services.redpanda.latestAttempt = {
    deploymentId: "a0000000-0000-4000-8000-000000000002",
    gitSha: null,
    status: "SUCCESS",
    createdAt: "2026-08-20T10:15:00.000Z",
    buildOnly: false,
  };
  assert.deepEqual(railwayInventoryProblems(retained), []);
});

test("P1.2 recusa cronologia, ownership e RETAIN incoerentes no binding canonico", () => {
  const completeBlockers = [
    "FULL_CAPABILITY_SANDBOX_BLOCKED",
    "PROGRAM_GATES_INCONCLUSIVE",
    "PROGRAM_TRUTH_EXTERNAL_ATTESTATION_MISSING",
  ];
  const noGitRedpanda = (inventory, overrides = {}) => {
    const service = inventory.services.redpanda;
    service.observationState = "NO_GIT_DEPLOYMENT";
    service.deploymentStatus = "SUCCESS";
    service.currentDeployment = null;
    service.previousSuccessfulDeployment = null;
    service.latestAttempt = {
      deploymentId: "a0000000-0000-4000-8000-000000000099",
      gitSha: null,
      status: "SUCCESS",
      createdAt: "2026-08-20T10:15:00.000Z",
      buildOnly: false,
      ...overrides,
    };
  };
  const cases = [
    [
      "latest distinto anterior ao current",
      (inventory) => {
        inventory.services.api.latestAttempt = {
          deploymentId: "a0000000-0000-4000-8000-000000000091",
          gitSha: "e".repeat(40),
          status: "SKIPPED",
          createdAt: "2026-08-20T09:59:59.999Z",
          buildOnly: false,
        };
      },
      /estritamente posterior/u,
    ],
    [
      "volume global orfao",
      (inventory) => {
        inventory.volumes.push({
          id: "a0000000-0000-4000-8000-000000000092",
          name: "orphan",
          serviceName: "ghost",
          mountPath: "/orphan",
          state: "READY",
          sizeMB: 1,
          currentSizeMB: 1,
          pendingDeletion: false,
        });
      },
      /exige exatamente um owner aninhado/u,
    ],
    [
      "serviceName do volume diverge do owner",
      (inventory) => {
        inventory.services.redpanda.volumes[0].serviceName = "wrong-owner";
      },
      /serviceName diverge do owner/u,
    ],
    [
      "Redpanda tem dois volumes READY no mount autoritativo",
      (inventory) => {
        const duplicate = {
          ...inventory.services.redpanda.volumes[0],
          id: "a0000000-0000-4000-8000-000000000093",
          name: "redpanda-data-2",
        };
        inventory.services.redpanda.volumes.push(duplicate);
        inventory.volumes.push(duplicate);
      },
      /RETAIN nao esta presente e estavel/u,
    ],
    [
      "Redpanda NO_GIT carrega SHA",
      (inventory) => noGitRedpanda(inventory, { gitSha: "e".repeat(40) }),
      /NO_GIT_DEPLOYMENT exige|material completo/u,
    ],
    [
      "Redpanda NO_GIT declara deployment FAILED",
      (inventory) => {
        noGitRedpanda(inventory);
        inventory.services.redpanda.deploymentStatus = "FAILED";
      },
      /NO_GIT_DEPLOYMENT exige/u,
    ],
    [
      "Redpanda NO_GIT tenta usar SKIPPED",
      (inventory) => {
        noGitRedpanda(inventory, { status: "SKIPPED" });
        inventory.services.redpanda.deploymentStatus = "SKIPPED";
      },
      /NO_GIT_DEPLOYMENT exige/u,
    ],
  ];

  for (const [name, mutate, expectedProblem] of cases) {
    const manifest = structuredClone(VERSIONED_MANIFEST);
    const inventory = completeRailwayInventoryV2();
    mutate(inventory);
    const bytes = bindManifestToInventory(
      manifest,
      inventory,
      completeBlockers,
    );
    assert.match(
      railwayInventoryProblems(inventory).join("\n"),
      expectedProblem,
      name,
    );
    assert.throws(
      () => assertValidRailwayInventoryProjection(inventory),
      /RAILWAY_INVENTORY_PROJECTION_INVALID/u,
      name,
    );
    assert.match(
      candidateInventoryBindingProblems({
        manifest,
        inventory,
        inventoryText: bytes,
        sandboxProfile: VERSIONED_SANDBOX,
        candidateSha: CANDIDATE_SHA,
      }).join("\n"),
      /exige inventario Railway v2 valido/u,
      name,
    );
  }
});

test("P1.2 exige semantica latest=current inclusive em inventario parcial", () => {
  const inventory = partialRailwayInventoryV2();
  inventory.services.api.latestAttempt.gitSha = "e".repeat(40);
  assert.match(
    railwayInventoryProblems(inventory).join("\n"),
    /igual ao currentDeployment exige id, gitSha, status e createdAt exatos/u,
  );
  assert.throws(
    () => assertValidRailwayInventoryProjection(inventory),
    /RAILWAY_INVENTORY_PROJECTION_INVALID/u,
  );
});

test("P1.2 rederiva findings operacionais inclusive em inventario parcial", async (t) => {
  const mutations = [
    [
      "convergencia ativa",
      (inventory) => {
        inventory.services.api.activeDeploymentCount = 2;
      },
    ],
    [
      "saude runtime",
      (inventory) => {
        inventory.services.api.runtime.instances[0].status = "CRASHED";
      },
    ],
    [
      "cron sintetico",
      (inventory) => {
        inventory.services["synthetic-monitor"] = structuredClone(
          completeRailwayInventoryV2().services["synthetic-monitor"],
        );
        inventory.services["synthetic-monitor"].runtime.cronSchedule =
          "* * * * *";
      },
    ],
    [
      "saude da autoridade plataforma",
      (inventory) => {
        inventory.platformServices[0].deploymentStatus = "CRASHED";
        inventory.platformServices[0].latestDeployment.status = "CRASHED";
      },
    ],
  ];

  for (const [name, mutate] of mutations) {
    await t.test(name, () => {
      const inventory = partialRailwayInventoryV2();
      mutate(inventory);
      assert.match(
        railwayInventoryProblems(inventory).join("\n"),
        /findings operacionais divergem/u,
      );
      assert.throws(
        () => assertValidRailwayInventoryProjection(inventory),
        /RAILWAY_INVENTORY_PROJECTION_INVALID/u,
      );
    });
  }
});

test("veredito da projecao Railway nomeia o reu: o erro carrega problems", () => {
  const inventory = partialRailwayInventoryV2();
  inventory.services.api.latestAttempt.gitSha = "e".repeat(40);
  const expected = railwayInventoryProblems(inventory);
  assert.ok(expected.length > 0, "a fixture precisa reprovar para medir algo");

  let thrown = null;
  try {
    assertValidRailwayInventoryProjection(inventory);
  } catch (error) {
    thrown = error;
  }

  assert.ok(thrown instanceof Error);
  assert.equal(thrown.message, "RAILWAY_INVENTORY_PROJECTION_INVALID");
  // `Array.isArray(error?.problems)` e EXATAMENTE o predicado que o coletor usa
  // para decidir se imprime a lista (scripts/collect-railway-inventory.mjs).
  assert.ok(Array.isArray(thrown.problems));
  assert.deepEqual(thrown.problems, expected);
  assert.ok(thrown.problems.every((problem) => typeof problem === "string"));
  // O codigo sozinho nao diz QUAL campo divergiu; a lista diz.
  assert.match(
    thrown.problems.join("\n"),
    /igual ao currentDeployment exige id, gitSha, status e createdAt exatos/u,
  );
  assert.doesNotMatch(
    thrown.message,
    /igual ao currentDeployment/u,
    "a mensagem continua sendo um codigo estavel; o detalhe mora em problems",
  );
});

test("P1.2 inclui o SHA do latestAttempt na prova Git do candidate", () => {
  const inventory = completeRailwayInventoryV2();
  inventory.services.api.latestAttempt = {
    deploymentId: "a0000000-0000-4000-8000-000000000094",
    gitSha: "e".repeat(40),
    status: "SKIPPED",
    createdAt: "2026-08-20T10:15:00.000Z",
    buildOnly: false,
  };
  assert.ok(railwayInventoryGitShas(inventory).includes("e".repeat(40)));
  inventory.expectedDeploymentSha = "f".repeat(40);
  assert.ok(railwayInventoryGitShas(inventory).includes("f".repeat(40)));
});

test("binding prende objeto aos bytes exatos e nao aceita troca sem novo hash", () => {
  const manifest = structuredClone(VERSIONED_MANIFEST);
  const inventory = completeRailwayInventoryV2();
  const bytes = bindManifestToInventory(manifest, inventory);
  const different = structuredClone(inventory);
  different.expectedDeploymentSha = "e".repeat(40);

  assert.match(
    candidateInventoryBindingProblems({
      manifest,
      inventory: different,
      inventoryText: bytes,
      sandboxProfile: VERSIONED_SANDBOX,
      candidateSha: CANDIDATE_SHA,
    }).join("\n"),
    /objeto diverge dos bytes/u,
  );

  manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
    .update(inventoryBytes(different))
    .digest("hex")}`;
  assert.match(
    candidateInventoryBindingProblems({
      manifest,
      inventory: different,
      inventoryText: bytes,
      sandboxProfile: VERSIONED_SANDBOX,
      candidateSha: CANDIDATE_SHA,
    }).join("\n"),
    /sha256 diverge dos bytes/u,
  );
});

test("binding exige bytes canonicos mesmo com hash recalculado", () => {
  const inventory = completeRailwayInventoryV2();
  const canonical = inventoryBytes(inventory);
  const canonicalText = canonical.toString("utf8");
  const secretMarker = "binding-secret-must-never-surface";
  const variants = [
    ["whitespace", Buffer.concat([canonical, Buffer.from(" \n", "utf8")])],
    ["BOM", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), canonical])],
    [
      "duplicate key",
      Buffer.from(
        canonicalText.replace(
          "{\n",
          `{\n  "capturedAt": ${JSON.stringify(inventory.capturedAt)},\n`,
        ),
        "utf8",
      ),
    ],
    [
      "hidden secret in shadowed duplicate key",
      Buffer.from(
        canonicalText.replace(
          '  "collection": {',
          `  "collection": {"secretToken": ${JSON.stringify(secretMarker)}},\n  "collection": {`,
        ),
        "utf8",
      ),
    ],
  ];

  for (const [name, bytes] of variants) {
    const manifest = structuredClone(VERSIONED_MANIFEST);
    manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
      .update(bytes)
      .digest("hex")}`;
    const problems = candidateInventoryBindingProblems({
      manifest,
      inventory,
      inventoryText: bytes,
      sandboxProfile: VERSIONED_SANDBOX,
      candidateSha: CANDIDATE_SHA,
    }).join("\n");
    assert.match(problems, /bytes devem ser o JSON canonico exato/u, name);
    assert.equal(problems.includes(secretMarker), false, name);
  }
});

test("binding deriva requiredNames do candidato e missing dos nomes observados", () => {
  const bindingProblems = (manifest, inventory) => {
    const bytes = inventoryBytes(inventory);
    manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
      .update(bytes)
      .digest("hex")}`;
    return candidateInventoryBindingProblems({
      manifest,
      inventory,
      inventoryText: bytes,
      sandboxProfile: VERSIONED_SANDBOX,
      candidateSha: CANDIDATE_SHA,
    }).filter((problem) => problem.includes(".variables."));
  };

  const baselineManifest = structuredClone(VERSIONED_MANIFEST);
  const baselineInventory = completeRailwayInventoryV2();
  bindManifestToInventory(baselineManifest, baselineInventory);
  assert.deepEqual(bindingProblems(baselineManifest, baselineInventory), []);

  const missingRequirementManifest = structuredClone(VERSIONED_MANIFEST);
  const missingRequirementInventory = completeRailwayInventoryV2();
  bindManifestToInventory(
    missingRequirementManifest,
    missingRequirementInventory,
  );
  missingRequirementInventory.services.api.variables.requiredNames.pop();
  assert.match(
    bindingProblems(
      missingRequirementManifest,
      missingRequirementInventory,
    ).join("\n"),
    /services\.api\.variables\.requiredNames diverge/u,
  );

  const nonBackendManifest = structuredClone(VERSIONED_MANIFEST);
  const nonBackendInventory = completeRailwayInventoryV2();
  bindManifestToInventory(nonBackendManifest, nonBackendInventory);
  nonBackendInventory.services.web.variables.names = ["AI_MODE"];
  nonBackendInventory.services.web.variables.requiredNames = ["AI_MODE"];
  assert.match(
    bindingProblems(nonBackendManifest, nonBackendInventory).join("\n"),
    /services\.web\.variables\.requiredNames diverge/u,
  );

  const missingDerivedManifest = structuredClone(VERSIONED_MANIFEST);
  const missingDerivedInventory = completeRailwayInventoryV2();
  bindManifestToInventory(missingDerivedManifest, missingDerivedInventory);
  missingDerivedInventory.services.api.variables.names =
    missingDerivedInventory.services.api.variables.names.filter(
      (name) => name !== "AI_MODE",
    );
  assert.match(
    bindingProblems(missingDerivedManifest, missingDerivedInventory).join("\n"),
    /services\.api\.variables\.missingRequiredNames diverge.*AI_MODE/u,
  );
});

test("fingerprints Railway sao lidos do candidateSha e ignoram somente $schema", async () => {
  const inventory = completeRailwayInventoryV2({
    repositoryHead: "f".repeat(40),
  });
  const candidateManifests = Object.fromEntries(
    RAILWAY_RELEASE_SERVICES.map((service) => [
      service,
      {
        $schema: "https://railway.com/railway.schema.json?old",
        build: { builder: "RAILPACK" },
        deploy: { startCommand: `start-${service}` },
      },
    ]),
  );
  for (const service of RAILWAY_RELEASE_SERVICES) {
    const fingerprint = digestCanonical(
      normalizeRailwayRepositoryManifest(candidateManifests[service]),
    );
    inventory.services[service].manifest.repositorySha256 = fingerprint;
    inventory.services[service].manifest.deployedSha256 = fingerprint;
    candidateManifests[service].$schema =
      "https://railway.com/railway.schema.json?new";
  }

  const calls = [];
  const git = {
    bytes: async (args) => {
      calls.push(args);
      const spec = args[1];
      const service = RAILWAY_RELEASE_SERVICES.find((name) => {
        const path = RAILWAY_RELEASE_SERVICE_DEFINITIONS[name].manifestPath;
        return spec === `${CANDIDATE_SHA}:restaurant-os/${path}`;
      });
      assert.ok(service, spec);
      return Buffer.from(JSON.stringify(candidateManifests[service]), "utf8");
    },
  };
  const sameContent = await candidateRailwayManifestFingerprints({
    candidateSha: CANDIDATE_SHA,
    git,
  });
  assert.deepEqual(
    candidateRailwayManifestFingerprintProblems(inventory, sameContent),
    [],
  );
  assert.equal(calls.length, RAILWAY_RELEASE_SERVICES.length);

  const authorityGit = Object.assign(async () => "", {
    bytes: git.bytes,
    exitCode: async () => 0,
  });
  assert.deepEqual(
    await candidateRailwayAuthorityProblems({
      candidateSha: CANDIDATE_SHA,
      inventories: [{ label: "production", inventory }],
      git: authorityGit,
    }),
    [],
  );
  authorityGit.exitCode = async (args) =>
    args[2] === inventory.expectedDeploymentSha ? 1 : 0;
  assert.match(
    (
      await candidateRailwayAuthorityProblems({
        candidateSha: CANDIDATE_SHA,
        inventories: [{ label: "production", inventory }],
        git: authorityGit,
      })
    ).join("\n"),
    new RegExp(
      `SHA Railway nao ancestral do candidateSha: ${inventory.expectedDeploymentSha}`,
      "u",
    ),
  );

  candidateManifests.api.deploy.startCommand = "changed-at-candidate";
  const changed = await candidateRailwayManifestFingerprints({
    candidateSha: CANDIDATE_SHA,
    git,
  });
  assert.match(
    candidateRailwayManifestFingerprintProblems(inventory, changed).join("\n"),
    /services\.api\.manifest\.repositorySha256 diverge/u,
  );
});

test("rollback v2 exige targetRef literal, redeployable, N-1 e anterior a captura", () => {
  const inventory = completeRailwayInventoryV2();
  assert.deepEqual(
    railwayRollbackTargetProblems({
      inventory,
      service: "api",
      targetRef: "currentDeployment",
      candidateSha: CANDIDATE_SHA,
    }),
    [],
  );

  inventory.services.api.currentDeployment.canRedeploy = false;
  assert.match(
    railwayRollbackTargetProblems({
      inventory,
      service: "api",
      targetRef: "currentDeployment",
      candidateSha: CANDIDATE_SHA,
    }).join("\n"),
    /nao redeployable/u,
  );
  inventory.services.api.currentDeployment.canRedeploy = true;
  inventory.services.api.currentDeployment.gitSha = CANDIDATE_SHA;
  assert.match(
    railwayRollbackTargetProblems({
      inventory,
      service: "api",
      targetRef: "currentDeployment",
      candidateSha: CANDIDATE_SHA,
    }).join("\n"),
    /SHA candidato/u,
  );
  inventory.services.api.currentDeployment.gitSha = "b".repeat(40);
  inventory.services.api.currentDeployment.createdAt = inventory.capturedAt;
  assert.match(
    railwayRollbackTargetProblems({
      inventory,
      service: "api",
      targetRef: "currentDeployment",
      candidateSha: CANDIDATE_SHA,
    }).join("\n"),
    /anterior a captura/u,
  );
});

test("parser de artefato versionado recusa UTF-8 invalido em vez de substituir bytes", () => {
  assert.deepEqual(
    parseStrictJsonBytes(Buffer.from('{"ok":true}\n', "utf8"), "fixture"),
    { ok: true },
  );
  assert.throws(
    () =>
      parseStrictJsonBytes(
        Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d]),
        "fixture",
      ),
    /UTF-8 invalido/u,
  );
});

test("toolchain exige versoes exatas declaradas no package raiz", () => {
  const expected = parseExpectedToolchain({
    engines: { node: "22.23.4" },
    packageManager: "pnpm@11.26.0+sha512.integrity",
  });

  assert.deepEqual(expected, { node: "22.23.4", pnpm: "11.26.0" });
  assert.deepEqual(
    toolchainProblems({
      expected,
      actual: { node: "22.23.4", pnpm: "11.26.0" },
    }),
    [],
  );
  assert.match(
    toolchainProblems({
      expected,
      actual: { node: "22.23.2", pnpm: "11.26.0" },
    })[0],
    /Node 22\.23\.2.*22\.23\.4/u,
  );
  assert.match(
    toolchainProblems({
      expected,
      actual: { node: "22.23.4", pnpm: "11.9.0" },
    })[0],
    /pnpm 11\.9\.0.*11\.26\.0/u,
  );
  assert.match(
    toolchainProblems({
      expected,
      actual: { node: "24.16.0", pnpm: "11.26.0" },
    })[0],
    /Node 24\.16\.0.*22\.23\.4/u,
  );
  assert.throws(
    () =>
      parseExpectedToolchain({
        engines: { node: ">=22" },
        packageManager: "pnpm@11.26.0",
      }),
    /versao exata/u,
  );
});

test("identidade do candidato exige SHA completo e igualdade com HEAD e branch", () => {
  assert.deepEqual(
    candidateIdentityProblems({
      candidateSha: SHA,
      candidateBranch: BRANCH,
      actualSha: SHA,
      actualBranch: BRANCH,
    }),
    [],
  );
  assert.equal(
    candidateIdentityProblems({
      candidateSha: SHA.slice(0, 8),
      candidateBranch: BRANCH,
      actualSha: SHA,
      actualBranch: BRANCH,
    }).length,
    1,
  );
  assert.equal(
    candidateIdentityProblems({
      candidateSha: SHA,
      candidateBranch: "main",
      actualSha: SHA,
      actualBranch: BRANCH,
    }).length,
    1,
  );
  assert.equal(
    candidateIdentityProblems({
      candidateSha: OTHER_SHA,
      candidateBranch: BRANCH,
      actualSha: SHA,
      actualBranch: BRANCH,
    }).length,
    1,
  );
});

test("worktree aceita somente o settings local exato e recusa toda outra sujeira", () => {
  const allowed = "restaurant-os/.claude/settings.local.json";
  assert.deepEqual(worktreeProblems(parseGitStatus(`?? ${allowed}\n`)), []);
  assert.match(
    worktreeProblems(
      parseGitStatus(`?? ${allowed}\n M restaurant-os/package.json\n`),
    )[0],
    /restaurant-os\/package\.json/u,
  );
  assert.match(
    worktreeProblems(
      parseGitStatus("?? restaurant-os/.claude/other.local.json\n"),
    )[0],
    /other\.local\.json/u,
  );
  assert.match(
    worktreeProblems(parseGitStatus(`R  old.txt -> ${allowed}\n`))[0],
    /old\.txt/u,
  );
});

test("manifesto v2 separa policy de migration e rollback observado por servico", () => {
  const manifest = validManifest();
  assert.deepEqual(candidateManifestProblems(manifest), []);
  // AS CAPACIDADES QUE SAIRAM DA PAREDE E O PERFIL DECLARA LIGADAS, e nada
  // alem delas. O Pix virou "true" no canario de 25/08/2026; o cartao virou
  // "true" em 26/08/2026, quando o dono aprovou BLK-CARD-001
  // (docs/releases/cartao-online-decisao-do-dono-2026-08-26.md). Cupom e vale
  // na entrega viraram "true" em 24/09/2026 (tarefa 22): a trava de codigo ja
  // tinha caido, e o dono decidiu "preparar tudo; eu ligo depois"
  // (docs/releases/cupom-vale-decisao-do-dono-PENDENTE-2026-09-24.md). Ate
  // esta data a linha do vale exigia "false" — a verdade velha, trocada aqui
  // pela nova, e nao apagada. Os pedidos do iFood viraram "true" em 25/09/2026:
  // o iFood aprovou Order e Events, e o dono decidiu operar so esse escopo
  // (docs/releases/ifood-pedidos-decisao-do-dono-2026-09-25.md). As duas chaves
  // da parede INT-01 continuam "false" logo abaixo.
  //
  // AS VIZINHAS CONTINUAM AQUI DE PROPOSITO, e agora valem mais do que quando
  // so o Pix tinha saido: cada saida individual e uma chance de arrastar as
  // outras junto, e este caso e onde isso apareceria. A maquininha entrou na
  // lista porque, com o cartao liberado, ela e a UNICA parede de dinheiro que
  // sobrou de pe (BLK-TEF-001, `BLOCKED_HARDWARE`).
  assert.equal(manifest.betaProfile.PUBLIC_PIX_ONLINE, "true");
  assert.equal(manifest.betaProfile.PUBLIC_CARD_ONLINE, "true");
  assert.equal(manifest.betaProfile.TERMINAL_PAYMENTS, "false");
  assert.equal(manifest.betaProfile.PUBLIC_VOUCHER_ON_DELIVERY, "true");
  assert.equal(manifest.betaProfile.PUBLIC_COUPON, "true");
  assert.equal(manifest.betaProfile.IFOOD_ORDERS_ENABLED, "true");
  assert.equal(manifest.betaProfile.IFOOD_MANAGEMENT_ENABLED, "true");
  assert.equal(manifest.betaProfile.IFOOD_ENABLED, "false");
  assert.equal(manifest.betaProfile.INTEGRATION_WRITES_ENABLED, "false");

  manifest.betaProfile.PUBLIC_PIX_ONLINE = "on";
  assert.match(
    candidateManifestProblems(manifest).join("\n"),
    /PUBLIC_PIX_ONLINE/u,
  );

  // A FOLGA DO CANARIO E DO AMBIENTE, NUNCA DO MANIFESTO. O ensaio aceita
  // `PUBLIC_COUPON=false` no ambiente real (BETA_PROFILE_CANARY_REVERSIBLE),
  // mas o manifesto declara a intencao e continua exato: um manifesto que
  // declare "false" para cupom, vale ou pedidos do iFood e outra intencao, e
  // reprova aqui.
  for (const key of [
    "PUBLIC_COUPON",
    "PUBLIC_VOUCHER_ON_DELIVERY",
    "IFOOD_ORDERS_ENABLED",
  ]) {
    const reverted = validManifest();
    reverted.betaProfile[key] = "false";
    assert.match(
      candidateManifestProblems(reverted).join("\n"),
      new RegExp(`betaProfile\\.${key} deve ser "true"`, "u"),
    );
  }

  const withInvalidRollback = validManifest();
  withInvalidRollback.services.api.rollback.targetRef = "inventado";
  assert.match(
    candidateManifestProblems(withInvalidRollback).join("\n"),
    /targetRef.*deployment observado/u,
  );

  const legacyV1 = validManifest();
  legacyV1.schemaVersion = 1;
  assert.match(candidateManifestProblems(legacyV1).join("\n"), /deve ser 2/u);

  const missingService = validManifest();
  delete missingService.services[RELEASE_SERVICES[0]];
  assert.match(
    candidateManifestProblems(missingService).join("\n"),
    /services/u,
  );
});

test("FULL_CAPABILITY_SANDBOX enumera tudo e nunca promove adapter fake/manual/shadow/disabled", async () => {
  const profile = JSON.parse(
    await readFile(
      new URL(
        "../../docs/releases/full-capability-sandbox.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(profile.capabilities, FULL_CAPABILITY_SANDBOX_CAPABILITIES);
  assert.deepEqual(
    Object.keys(profile.adapters),
    FULL_CAPABILITY_REQUIRED_ADAPTERS,
  );
  assert.deepEqual(fullCapabilitySandboxProblems(profile), []);
  assert.equal(profile.adapters.captcha.mode, "DISABLED");
  assert.ok(profile.blockingAdapters.includes("captcha"));
  assert.equal(profile.status, "BLOCKED");
  assert.equal(profile.decision, "NO_GO");
  assert.equal(profile.promotionEligible, false);

  const falseReady = structuredClone(profile);
  falseReady.status = "READY_FOR_FINAL_GATES";
  assert.match(
    fullCapabilitySandboxProblems(falseReady).join("\n"),
    /status BLOCKED/u,
  );

  const fakeGo = structuredClone(profile);
  fakeGo.promotionEligible = true;
  fakeGo.decision = "PENDING_FINAL_GATES";
  assert.match(
    fullCapabilitySandboxProblems(fakeGo).join("\n"),
    /adapter bloqueado.*NO_GO|promotionEligible=false/u,
  );

  const silentWaiver = structuredClone(profile);
  silentWaiver.blockingAdapters = silentWaiver.blockingAdapters.filter(
    (name) => name !== "billing",
  );
  assert.match(
    fullCapabilitySandboxProblems(silentWaiver).join("\n"),
    /blockingAdapters diverge/u,
  );

  const inventedMode = structuredClone(profile);
  inventedMode.adapters.pix.mode = "READY";
  assert.match(
    fullCapabilitySandboxProblems(inventedMode).join("\n"),
    /adapters\.pix\.mode e invalido/u,
  );
});

// A auditoria de 20/08/2026 pede, com todas as letras, que adapter obrigatorio
// em fake/manual/shadow/disabled REPROVE e que nao exista waiver silencioso. O
// codigo ja fazia as duas coisas; o que faltava era prova. Sem estes casos, um
// futuro `mode` tratado como aceitavel — ou um `waivers` que passa a ser
// respeitado — sairia verde, e a lista de blockers do manifesto viraria
// decoracao. O caso do waiver e o mais perigoso dos dois: ele nao muda numero
// nenhum na tela, so apaga a parede.
test("adapter obrigatorio nao-real reprova em TODOS os modos, um por um", () => {
  const base = {
    schemaVersion: 1,
    profileId: "FULL_CAPABILITY_SANDBOX",
    environment: "sandbox",
    capabilities: { ...FULL_CAPABILITY_SANDBOX_CAPABILITIES },
    adapters: Object.fromEntries(
      FULL_CAPABILITY_REQUIRED_ADAPTERS.map((name) => [
        name,
        { mode: "DISABLED", evidenceId: null },
      ]),
    ),
    blockingAdapters: [...FULL_CAPABILITY_REQUIRED_ADAPTERS].sort(),
    status: "BLOCKED",
    decision: "NO_GO",
    promotionEligible: false,
  };
  assert.deepEqual(fullCapabilitySandboxProblems(base), []);

  // Cada modo que nao e REAL_SANDBOX precisa continuar bloqueando por si so.
  // Omitir o adapter da lista e a forma barata de esconder a parede.
  for (const mode of ["FAKE", "MANUAL", "SHADOW", "DISABLED", "NOOP"]) {
    const hidden = structuredClone(base);
    hidden.adapters.pix = { mode, evidenceId: null };
    hidden.blockingAdapters = hidden.blockingAdapters.filter(
      (name) => name !== "pix",
    );
    assert.match(
      fullCapabilitySandboxProblems(hidden).join("\n"),
      /blockingAdapters diverge dos adapters nao reais/u,
      `modo ${mode} deveria continuar bloqueando mesmo omitido da lista`,
    );
  }

  // Nem mesmo REAL_SANDBOX promove sozinho no schemaVersion 1: sem receipt
  // externo, evidenceId declarativo nao vale prova.
  const declarative = structuredClone(base);
  declarative.adapters.pix = { mode: "REAL_SANDBOX", evidenceId: "EV-PIX-001" };
  declarative.blockingAdapters = declarative.blockingAdapters.filter(
    (name) => name !== "pix",
  );
  assert.match(
    fullCapabilitySandboxProblems(declarative).join("\n"),
    /REAL_SANDBOX exige receipt externo/u,
  );
});

test("promotion.waivers nao aceita waiver silencioso", async () => {
  const manifest = JSON.parse(
    await readFile(
      new URL(
        "../../docs/releases/rel-00-beta-candidate.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  assert.deepEqual(candidateManifestProblems(manifest), []);
  assert.deepEqual(manifest.promotion.waivers, []);

  const waived = structuredClone(manifest);
  waived.promotion.waivers = [
    {
      code: "RAILWAY_INVENTORY_AUTHENTICATED_PARTIAL",
      reason: "depois eu vejo",
    },
  ];
  assert.match(
    candidateManifestProblems(waived).join("\n"),
    /waivers deve permanecer vazio; waiver silencioso e proibido/u,
  );

  // Apagar o blocker da lista tambem nao promove: sem blocker o manifesto passa
  // a dever PENDING_FINAL_GATES, e um NO_GO orfao vira contradicao declarada.
  const erased = structuredClone(manifest);
  erased.promotion.blockerCodes = [];
  assert.ok(candidateManifestProblems(erased).length > 0);
});

test("perfil beta usa exatamente as chaves canonicas do backend", () => {
  const source = `
export const RELEASE_CAPABILITY_DEFINITIONS = {
  PUBLIC_STOREFRONT: { kind: 'boolean' },
  AI_MODE: { kind: 'ai-mode' },
} as const;
`;
  assert.deepEqual(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: { PUBLIC_STOREFRONT: "true", AI_MODE: "off" },
    }),
    [],
  );
  assert.match(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: { PUBLIC_STOREFRONT: "true", EXTRA: "false" },
    })[0],
    /divergem/u,
  );
});

/*
 * A FOLGA DO CANARIO SO CEDE NA DIRECAO DO FREIO.
 *
 * `BETA_PROFILE_CANARY_REVERSIBLE` diz qual OUTRO valor o ambiente real pode
 * ter sem reprovar o ensaio. Enquanto esse outro valor for sempre o desligado,
 * a folga so torna barato PUXAR o freio. No dia em que alguem escrever "true"
 * ali (ou puser no mapa uma chave que o perfil ja declara "false"), a folga
 * passa a aceitar LIGAR uma superficie no ambiente sem o manifesto declarar —
 * e isso nao e freio, e porta. Este caso existe desde 24/09/2026 (tarefa 22),
 * quando cupom e vale entraram no mapa e o mapa passou de duas para quatro
 * chaves: quanto maior a lista, mais facil uma entrada invertida passar. Em
 * 25/09/2026 os pedidos do iFood fizeram a quinta. Em 09/10/2026 a entrega
 * publica e o mapa do endereco fizeram a sexta e a setima — o perfil passou a
 * declarar a decisao do dono de 27/08/2026
 * (docs/releases/delivery-publico-decisao-do-dono-2026-08-27.md), com o
 * piloto ainda pendente. Ainda em 09/10/2026 o portal do entregador fez a
 * oitava, pela decisao do dono daquele dia
 * (docs/releases/courier-link-decisao-do-dono-2026-10-09.md). Em 11/10/2026 a
 * conta do cliente por senha e a mesa pelo QR fizeram a nona e a decima, pela
 * decisao do dono daquele dia ("Incluir no GO";
 * docs/releases/escopo-go-w1-decisao-do-dono-2026-10-11.md). Em 15/10/2026 a
 * Smart pela API de Orders (`TERMINAL_ORDERS`) fez a decima primeira, pela
 * decisao do dono daquele dia e pelo desenho aprovado (especificacao da
 * maquininha §6.13). Em 17/10/2026 ela saiu: o dono adiou a liberacao e a
 * parede de catalogo voltou. O legado (`TERMINAL_PAYMENTS`) continua de fora
 * — o caso seguinte prende os dois bloqueios.
 */
test("mapa reversivel so aceita o desligado, e so para o que o perfil declara ligado", () => {
  assert.deepEqual(Object.keys(BETA_PROFILE_CANARY_REVERSIBLE).sort(), [
    "COURIER_LINK",
    "IFOOD_ORDERS_ENABLED",
    "PUBLIC_ADDRESS_MAP",
    "PUBLIC_CARD_ONLINE",
    "PUBLIC_COUPON",
    "PUBLIC_CUSTOMER_PASSWORD_LOGIN",
    "PUBLIC_DELIVERY",
    "PUBLIC_PIX_ONLINE",
    "PUBLIC_TABLE",
    "PUBLIC_VOUCHER_ON_DELIVERY",
  ]);
  for (const [key, reversal] of Object.entries(
    BETA_PROFILE_CANARY_REVERSIBLE,
  )) {
    assert.equal(reversal, "false", key);
    assert.equal(BETA_PROFILE[key], "true", key);
  }
});

/*
 * A SMART FOI ADIADA; SMART E LEGADO FICAM SEM FOLGA (17/10/2026).
 *
 * O catalogo bloqueia producao enquanto faltam grant por filial e prova
 * fisica. Perfil e manifesto exigem `"false"`, sem valor alternativo aceito
 * no ambiente. O sandbox continua `"true"` para development/test explicitos.
 */
test("a Smart pela API de Orders adiada e o legado exigem false; sandbox preserva true", () => {
  assert.equal(BETA_PROFILE.TERMINAL_ORDERS, "false");
  assert.equal(VERSIONED_MANIFEST.betaProfile.TERMINAL_ORDERS, "false");
  assert.equal(FULL_CAPABILITY_SANDBOX_CAPABILITIES.TERMINAL_ORDERS, "true");
  assert.equal(BETA_PROFILE.TERMINAL_PAYMENTS, "false");
  assert.equal(VERSIONED_MANIFEST.betaProfile.TERMINAL_PAYMENTS, "false");
  assert.equal(
    Object.hasOwn(BETA_PROFILE_CANARY_REVERSIBLE, "TERMINAL_PAYMENTS"),
    false,
  );
  assert.equal(
    Object.hasOwn(BETA_PROFILE_CANARY_REVERSIBLE, "TERMINAL_ORDERS"),
    false,
  );

  // A ativacao da Smart nao pode passar como alternativa de canario.
  for (const declarado of ["true", "TRUE", "on"]) {
    const manifest = structuredClone(VERSIONED_MANIFEST);
    manifest.betaProfile.TERMINAL_ORDERS = declarado;
    assert.match(
      candidateManifestProblems(manifest).join("\n"),
      /TERMINAL_ORDERS/u,
      declarado,
    );
  }
  const semAChave = structuredClone(VERSIONED_MANIFEST);
  delete semAChave.betaProfile.TERMINAL_ORDERS;
  assert.match(
    candidateManifestProblems(semAChave).join("\n"),
    /TERMINAL_ORDERS/u,
  );
});

test("perfil beta versionado acompanha o catalogo canonico real do backend", async () => {
  const source = await readFile(
    new URL(
      "../../services/api/src/config/release-capabilities.ts",
      import.meta.url,
    ),
    "utf8",
  );
  assert.deepEqual(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: BETA_PROFILE,
    }),
    [],
  );
  assert.deepEqual(
    canonicalCapabilityKeyProblems({
      source,
      manifestProfile: FULL_CAPABILITY_SANDBOX_CAPABILITIES,
    }),
    [],
  );
});

test("migration policy barra operacoes destrutivas inclusive em ALTER multiacao", () => {
  const additive = migrationPolicyFindings([
    {
      path: "services/api/prisma/migrations/20260812000000_add_safe/migration.sql",
      sql: 'ALTER TABLE "Bill" ADD COLUMN "note" TEXT;',
    },
  ]);
  assert.deepEqual(additive, []);

  const destructive = migrationPolicyFindings([
    {
      path: "services/api/prisma/migrations/20260812000100_bad/migration.sql",
      sql: 'ALTER TABLE "Bill" ADD COLUMN "note" TEXT, DROP COLUMN "totalCents";',
    },
    {
      path: "services/api/prisma/migrations/20260812000200_bad_data/migration.sql",
      sql: 'DELETE FROM "Order";',
    },
    {
      path: "services/api/prisma/migrations/20260812000201_bad_finance/migration.sql",
      sql: 'UPDATE "Bill" SET "paidCents" = 0;',
    },
  ]);
  assert.equal(destructive.length, 3);
  assert.equal(destructive[0].rule, "drop-column");
  assert.equal(destructive[1].rule, "data-write");
  assert.equal(destructive[2].rule, "data-write");
  assert.ok(
    destructive.every((finding) => !Object.hasOwn(finding, "statement")),
  );

  assert.deepEqual(
    migrationPolicyFindings([
      {
        path: "services/api/prisma/migrations/20260812000300_comment/migration.sql",
        sql: '-- DROP TABLE "Bill";\nCREATE INDEX "Bill_note_idx" ON "Bill"("note");',
      },
    ]),
    [],
  );
});

test("migration exceptions are exact path, rule and statement digests", () => {
  // A contagem e travada de proposito: abrir excecao para uma migracao exige
  // tocar este teste, entao nenhuma escrita de dados entra sem revisao. A 7a
  // e o backfill dos FloorObject das plantas nascidas incompletas (15/08).
  // Da 8a a 9a: as chaves document.* que nasciam de script manual e deixavam
  // o dono sem impressao num cargo protegido que a tela nao corrige (15/08).
  // Da 10a a 12a: a separacao da autoridade de cortesia (bill.courtesy.apply)
  // — catalogo, compatibilidade por cargo e rotulo (15/08).
  // A 13a NAO e escrita de dado: e o DROP+ADD da checagem MONEY-01 de
  // CashMovement, que devolve vida ao ajuste negativo de caixa (15/08).
  // Da 14a a 18a sao valores de enum aditivos, sem default/backfill, presos a
  // hard-offs ou defaults false durante a convivencia com N-1 (16-18/08).
  // Da 19a a 22a e a regua de inadimplencia (25/08): dois valores de enum
  // (LIMITED e SUSPENSION_SCHEDULED) cujo unico escritor e o tick do lifecycle,
  // default-off em DUAS camadas; mais o DROP+CREATE do indice unico parcial,
  // que so ALARGA o predicado na mesma transacao (nunca ha janela sem indice),
  // e o DROP IF EXISTS de uma constraint que ainda nao existe em ambiente
  // nenhum — metade idempotente do par que CRIA a exigencia da data prometida.
  // 22 -> 25 em 26/08/2026: os tres `DROP COLUMN` que descartam endereco IP em
  // texto claro (`20260826120000_ip_e_dado_pessoal`). Sao a unica excecao desta
  // lista em que a PERDA DE DADO e o objetivo declarado, e nao um custo aceito.
  // 25 -> 30: three transactional CHECK replacements and the additive ledger
  // function/trigger, with PostgreSQL fixtures and whole-file digest binding.
  // 30 -> 33: terminal expand-only enums, zero production census and hard-off.
  // 33 -> 35: source-revision trigger keeps legacy NULL and fences races.
  // 35 -> 44 (27/09/2026): Entregas V3 — seis funcoes e o bloco dos gatilhos
  // adiados da revisao do portal (so na migration dos gatilhos,
  // 20260927180100; a da coluna e da tabela, 20260927180000, nao gera
  // finding), mais a funcao e o gatilho append-only do recibo da corrida,
  // cada um preso ao arquivo inteiro e a prova PG18 dos bytes finais.
  // 44 -> 47 (28/09/2026): Entregas V3 3.6 — a courier_portal_bump que passa
  // a avisar o canal, a funcao do aviso de revogacao do link e o bloco dos
  // dois gatilhos de CourierRunToken (20260928090000), presos ao arquivo
  // inteiro e a prova PG18 do aviso so depois do COMMIT.
  // 47 -> 49 (28/09/2026): Entregas V3 4.4 — a funcao e o bloco dos dois
  // gatilhos adiados da revisao do portal na tabela NOVA das ocorrencias
  // (20260928140000_ocorrencias_da_entrega), presos ao arquivo inteiro e a
  // prova PG18.
  // 49 -> 50 (28/09/2026, juncao com o 5.5): o bloco dos dois gatilhos da
  // revisao do plano (20260928140000_revisao_do_plano_no_portal), preso ao
  // arquivo inteiro e a prova PG18 de uma subida por replanejamento e de
  // nenhuma pelas linhas do plano.
  // 50 -> 51 (28/09/2026, juncao com o 8.3): o valor de enum da chave de
  // tenant da Sinapse Chegada (SINAPSE_ARRIVAL_ASSIST_ENABLED), sozinho no
  // proprio arquivo, sem padrao nem backfill, provado em PG18 contra leitor e
  // escritor N-1 do livro de flags.
  // 51 -> 54 (09/10/2026): as tres escritas de dados da Loja App v5 (opt-in
  // legado, agendamento desligado e contatos da identidade persistente),
  // aprovadas pelo dono em 09/10/2026 e presas ao arquivo inteiro e a prova
  // PG16 local (migration-loja-v5-local-2026-10-09.json).
  // 54 -> 56 (15/11/2026): os dois blocos DO do pronto pelo tempo (filial e
  // comanda), cada um so repetindo um ALTER aditivo ate pegar a trava, presos
  // ao arquivo inteiro e ao ensaio K9 em PG16 local.
  assert.equal(REVIEWED_BETA_MIGRATION_EXCEPTIONS.length, 56);
  assert.equal(
    new Set(
      REVIEWED_BETA_MIGRATION_EXCEPTIONS.map(
        ({ path, rule, statementSha256 }) =>
          `${path}:${rule}:${statementSha256}`,
      ),
    ).size,
    REVIEWED_BETA_MIGRATION_EXCEPTIONS.length,
  );
  for (const exception of REVIEWED_BETA_MIGRATION_EXCEPTIONS) {
    assert.match(exception.path, /^services\/api\/prisma\/migrations\//u);
    assert.match(exception.statementSha256, /^[0-9a-f]{64}$/u);
    if (exception.migrationSha256)
      assert.match(exception.migrationSha256, /^[0-9a-f]{64}$/u);
    assert.ok(exception.rationale.length >= 40);
  }

  const reviewed = REVIEWED_BETA_MIGRATION_EXCEPTIONS[0];
  assert.equal(
    migrationPolicyFindings([
      {
        path: reviewed.path,
        sql: 'UPDATE "Bill" SET "paidCents" = 0;',
      },
    ]).length,
    1,
    "a reviewed path never authorizes another statement",
  );
});

test("os cinco enums pos-base so passam com os bytes exatos e guardas revisadas", async () => {
  const cases = [
    [
      "services/api/prisma/migrations/20260816120000_recibo_da_secao_do_catalogo/migration.sql",
      "CREATE_CATALOG_CATEGORY",
    ],
    [
      "services/api/prisma/migrations/20260817230000_pix_online_metodo_proprio/migration.sql",
      "PIX_ONLINE",
    ],
    [
      "services/api/prisma/migrations/20260818010000_vale_refeicao_no_link/migration.sql",
      "VOUCHER_ON_DELIVERY",
    ],
    [
      "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
      "CARD_ONLINE",
    ],
    [
      "services/api/prisma/migrations/20260818020000_cartao_online_no_link/migration.sql",
      "CARD_ONLINE",
      2,
    ],
  ];

  for (const [path, value, occurrence = 1] of cases) {
    const sql = await readFile(join(process.cwd(), path), "utf8");
    assert.deepEqual(migrationPolicyFindings([{ path, sql }]), []);
    const statement = `ADD VALUE IF NOT EXISTS '${value}'`;
    const mutated = replaceOccurrence(
      sql,
      statement,
      `ADD VALUE IF NOT EXISTS '${value}_MUTATED'`,
      occurrence,
    );
    assert.equal(
      migrationPolicyFindings([{ path, sql: mutated }]).length,
      1,
      `${path} ${value} precisa voltar a bloquear ao mudar o statement`,
    );
  }

  const guardContracts = [
    [
      "services/api/src/integrations/catalog-publication.controller.ts",
      "@RequireReleaseCapability('IFOOD_MANAGEMENT_ENABLED')",
    ],
    [
      "services/api/src/public-store/public-store.controller.ts",
      "!release.PUBLIC_VOUCHER_ON_DELIVERY",
    ],
    [
      "services/api/src/public-store/public-store.controller.ts",
      "!release.PUBLIC_CARD_ONLINE",
    ],
    [
      "services/api/src/payments/payments.controller.ts",
      "!release.PUBLIC_PIX_ONLINE",
    ],
    [
      "services/api/src/bills/bills.service.ts",
      "assertManualOnlinePaymentEnabled",
    ],
  ];
  for (const [path, needle] of guardContracts) {
    const source = await readFile(join(process.cwd(), path), "utf8");
    assert.ok(source.includes(needle), `${path} precisa preservar ${needle}`);
  }
});

test("PUB-01 scrub exception authorizes only the fail-closed legacy transition", async () => {
  const path =
    "services/api/prisma/migrations/20260812045000_pub01_public_order_idempotency/migration.sql";
  const sql = await readFile(join(process.cwd(), path), "utf8");
  assert.deepEqual(migrationPolicyFindings([{ path, sql }]), []);

  const unsafeRetryLane = sql.replace(
    '"fingerprintVersion" = NULL',
    '"fingerprintVersion" = 1',
  );
  const findings = migrationPolicyFindings([{ path, sql: unsafeRetryLane }]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].rule, "data-write");
  assert.notEqual(
    findings[0].statementSha256,
    REVIEWED_BETA_MIGRATION_EXCEPTIONS.find(
      (exception) => exception.path === path,
    )?.statementSha256,
  );
});

test("historico de migration recusa alteracao, delete e rename", () => {
  assert.deepEqual(migrationHistoryProblems(""), []);
  const problems = migrationHistoryProblems(
    "M\tservices/api/prisma/migrations/existing/migration.sql\n" +
      "D\tservices/api/prisma/migrations/old/migration.sql\n" +
      "R100\tservices/api/prisma/migrations/a/migration.sql\tservices/api/prisma/migrations/b/migration.sql\n",
  );
  assert.equal(problems.length, 3);
  assert.match(problems[0], /alterada/u);
  assert.match(problems[1], /removida/u);
  assert.match(problems[2], /renomeada/u);
});

test("identidade strict recusa commit null, SHA divergente e chaves extras", () => {
  const base = {
    service: "restaurant-os-web",
    commit: SHA,
    builtAt: "2026-08-12T03:00:00.000Z",
    configFingerprint: "sha256:0123456789abcdef",
  };
  assert.deepEqual(
    strictVersionIdentityProblems(base, {
      expectedService: "restaurant-os-web",
      expectedCommit: SHA,
    }),
    [],
  );
  assert.match(
    strictVersionIdentityProblems(
      { ...base, commit: null },
      {
        expectedService: "restaurant-os-web",
        expectedCommit: SHA,
      },
    ).join("\n"),
    /commit.*nulo/u,
  );
  assert.match(
    strictVersionIdentityProblems(
      { ...base, commit: OTHER_SHA },
      {
        expectedService: "restaurant-os-web",
        expectedCommit: SHA,
      },
    ).join("\n"),
    /diverge/u,
  );
  assert.match(
    strictVersionIdentityProblems(
      { ...base, token: "nao pode" },
      {
        expectedService: "restaurant-os-web",
        expectedCommit: SHA,
      },
    ).join("\n"),
    /chaves/u,
  );
});

test("sanitizacao remove credenciais e tokens sem registrar o valor", () => {
  const secretUrl = new URL("postgresql://db.example.com:5432/prod");
  secretUrl.username = "alice";
  secretUrl.password = "super-secret";
  const secret = secretUrl.toString();
  const token = "sk.eyJabcdefghijk.ABCDEFGHIJK";
  const sanitized = sanitizeEvidenceText(
    `falhou DATABASE_URL=${secret} token=${token}`,
  );
  assert.equal(sanitized.includes("super-secret"), false);
  assert.equal(sanitized.includes(token), false);
  assert.match(sanitized, /\[REDACTED/u);
});

test("evidence JSON e gravado atomicamente sem deixar temporario", async () => {
  const directory = await mkdtemp(join(tmpdir(), "release-evidence-"));
  const target = join(directory, "nested", "evidence.json");
  await writeJsonAtomic(target, { schemaVersion: 1, result: "PASS" });
  await writeJsonAtomic(target, { schemaVersion: 1, result: "NO_GO" });

  assert.deepEqual(JSON.parse(await readFile(target, "utf8")), {
    schemaVersion: 1,
    result: "NO_GO",
  });
  assert.deepEqual(await readdir(join(directory, "nested")), ["evidence.json"]);
});

function validManifest() {
  return structuredClone(VERSIONED_MANIFEST);
}

function replaceOccurrence(value, search, replacement, occurrence) {
  let cursor = -1;
  for (let index = 0; index < occurrence; index += 1) {
    cursor = value.indexOf(search, cursor + 1);
  }
  assert.notEqual(cursor, -1, `ocorrencia ${occurrence} de ${search} ausente`);
  return `${value.slice(0, cursor)}${replacement}${value.slice(cursor + search.length)}`;
}

/*
 * A BASE DA POLITICA DE MIGRATIONS SO ANDA JUNTO COM A PRODUCAO (10/10/2026).
 *
 * `migrationPolicy.baseSha` passou a ser o SHA que a producao ja aplicou.
 * Mover a base esconderia migrations da politica se fosse so uma declaracao;
 * por isso ela tem de ser o deployment atual SUCCESS da API no inventario
 * autenticado (a API aplica as migrations no pre-deploy) e o SHA esperado do
 * proprio inventario.
 */
test("a base da politica de migrations e o deployment atual da API no inventario", () => {
  const inventory = completeRailwayInventoryV2();
  const base = inventory.expectedDeploymentSha;
  const manifest = structuredClone(VERSIONED_MANIFEST);
  manifest.migrationPolicy.baseSha = base;
  assert.deepEqual(migrationPolicyBaseProblems({ manifest, inventory }), []);

  // Base movida por declaracao, sem a producao estar la.
  const moved = structuredClone(manifest);
  moved.migrationPolicy.baseSha = "e".repeat(40);
  assert.equal(
    migrationPolicyBaseProblems({ manifest: moved, inventory }).length,
    2,
  );

  for (const mutate of [
    (api) => {
      api.currentDeployment.status = "FAILED";
    },
    (api) => {
      api.observationState = "ABSENT";
    },
    (api) => {
      api.currentDeployment.createdAt = "2026-08-20T12:00:00.000Z";
    },
    (api) => {
      api.currentDeployment.gitSha = "f".repeat(40);
    },
  ]) {
    const changed = structuredClone(inventory);
    mutate(changed.services.api);
    assert.match(
      migrationPolicyBaseProblems({ manifest, inventory: changed }).join("\n"),
      /deployment atual SUCCESS da API/u,
    );
  }

  const declared = structuredClone(inventory);
  declared.expectedDeploymentSha = "f".repeat(40);
  assert.match(
    migrationPolicyBaseProblems({ manifest, inventory: declared }).join("\n"),
    /diverge do SHA de producao do inventario/u,
  );
  assert.deepEqual(
    migrationPolicyBaseProblems({
      manifest: { migrationPolicy: { baseSha: "abc" } },
      inventory,
    }),
    ["migrationPolicy.baseSha deve ser SHA completo"],
  );
});

test("o manifesto versionado usa a producao 00403de6 como base e alvo de rollback", () => {
  assert.equal(
    VERSIONED_MANIFEST.migrationPolicy.baseSha,
    "00403de6645bbcc22200baa092daf44e15596030",
  );
  assert.equal(
    VERSIONED_MANIFEST.migrationPolicy.rollbackTargetSha,
    VERSIONED_MANIFEST.migrationPolicy.baseSha,
  );
});

/*
 * RELIGAR O MANIFESTO A UM INVENTARIO NOVO PELA REGRA DO GATE (09/10/2026).
 *
 * Ate aqui o dono recalculava `railwayInventoryBinding.sha256` e reescrevia
 * `promotion.blockerCodes` a mao depois de cada captura autenticada. O modo
 * `inventory-binding` do `release-manifest.mjs` faz isso com
 * `derivedPromotionBlockerCodes` — a mesma derivacao que
 * `candidateInventoryBindingProblems` confere — e nunca toca a decisao.
 */
test("release:manifest inventory-binding religa sha256, estado e bloqueios derivados sem tocar a decisao", async () => {
  const { spawnSync } = await import("node:child_process");
  const { rm, writeFile } = await import("node:fs/promises");
  const { fileURLToPath } = await import("node:url");
  const directory = await mkdtemp(join(tmpdir(), "mawall-binding-"));
  try {
    const inventory = completeRailwayInventoryV2();
    const manifest = structuredClone(VERSIONED_MANIFEST);
    const bytes = bindManifestToInventory(manifest, inventory);
    // Binding velho: outro hash e outro estado, como depois de uma captura nova.
    manifest.railwayInventoryBinding.sha256 = `sha256:${"0".repeat(64)}`;
    manifest.railwayInventoryBinding.state = "AUTHENTICATED_PARTIAL";
    const manifestPath = join(directory, "manifest.json");
    const inventoryPath = join(directory, "inventory.json");
    const sandboxPath = join(directory, "sandbox.json");
    await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    await writeFile(inventoryPath, bytes);
    await writeFile(sandboxPath, JSON.stringify(VERSIONED_SANDBOX));
    const run = (...extra) =>
      spawnSync(
        process.execPath,
        [
          // `.pathname` vira `/C:/...` no Windows e o Node nao acha o script.
          fileURLToPath(new URL("../release-manifest.mjs", import.meta.url)),
          "inventory-binding",
          `--manifest=${manifestPath}`,
          `--inventory=${inventoryPath}`,
          `--sandbox=${sandboxPath}`,
          `--candidate-sha=${CANDIDATE_SHA}`,
          ...extra,
        ],
        { encoding: "utf8" },
      );

    const stale = run();
    assert.equal(stale.status, 1, stale.stderr);
    assert.equal(JSON.parse(stale.stdout).status, "INVENTORY_BINDING_STALE");

    const written = run("--write");
    assert.equal(written.status, 0, written.stderr);
    assert.equal(
      JSON.parse(written.stdout).status,
      "INVENTORY_BINDING_WRITTEN",
    );
    const after = JSON.parse(await readFile(manifestPath, "utf8"));
    assert.equal(
      after.railwayInventoryBinding.sha256,
      `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
    );
    assert.equal(after.railwayInventoryBinding.state, inventory.state);
    assert.deepEqual(
      after.promotion.blockerCodes,
      derivedPromotionBlockerCodes({
        manifest: after,
        inventory,
        sandboxProfile: VERSIONED_SANDBOX,
        candidateSha: CANDIDATE_SHA,
      }),
    );
    assert.equal(after.promotion.decision, "NO_GO");
    assert.equal(after.promotion.promotionEligible, false);
    assert.deepEqual(after.promotion.waivers, []);
    assert.deepEqual(
      candidateInventoryBindingProblems({
        manifest: after,
        inventory,
        inventoryText: bytes,
        sandboxProfile: VERSIONED_SANDBOX,
        candidateSha: CANDIDATE_SHA,
      }),
      [],
    );
    // So o binding e os bloqueios mudam.
    assert.deepEqual(
      { ...after, railwayInventoryBinding: null, promotion: null },
      { ...manifest, railwayInventoryBinding: null, promotion: null },
    );
    assert.equal(run().status, 0);

    // Inventario de catalogo velho continua NO_GO, com a lista impressa.
    const old = structuredClone(inventory);
    old.services.api.variables.requiredNames = ["DATABASE_URL"];
    await writeFile(inventoryPath, inventoryBytes(old));
    const invalid = run("--write");
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /INVENTORY_BINDING_INVALID/u);
    assert.match(invalid.stderr, /requiredNames diverge do catalogo/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

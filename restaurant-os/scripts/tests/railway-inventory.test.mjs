import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import test from "node:test";

import {
  RAILWAY_CRON_SCHEDULES,
  RAILWAY_INVENTORY_ARTIFACT_DIRECTORY,
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
  RAILWAY_RELEASE_SERVICES,
  RAILWAY_VERSIONED_INVENTORY_PATH,
  assertPhysicalProjectConfinement,
  assertRailwayInventoryScope,
  assertSanitizedRailwayInventory,
  authorizeRailwayInventoryOutput,
  buildRailwayInventory,
  canonicalJson,
  classifyRailwayInventoryOutput,
  resolveConfinedProjectPath,
  railwayRequiredVariableNames,
  variableNamesFromRailwayJson,
} from "../lib/railway-inventory.mjs";
import { assertValidRailwayInventoryProjection } from "../lib/release-candidate.mjs";

const CURRENT_SHA = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const PREVIOUS_SHA = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const CAPTURED_AT = "2026-08-20T15:30:00.000Z";
const SECRET_SENTINEL = "never-persist-this-secret-value";

test("variable list e projetado por nome e nunca persiste valores", () => {
  const names = variableNamesFromRailwayJson(
    JSON.stringify({
      DATABASE_URL: `postgres://user:${SECRET_SENTINEL}@private/db`,
      JWT_ACCESS_SECRET: SECRET_SENTINEL,
      PUBLIC_VOUCHER_ON_DELIVERY: "false",
    }),
  );

  assert.deepEqual(names, [
    "DATABASE_URL",
    "JWT_ACCESS_SECRET",
    "PUBLIC_VOUCHER_ON_DELIVERY",
  ]);
  assert.equal(JSON.stringify(names).includes(SECRET_SENTINEL), false);
  assert.throws(
    () => variableNamesFromRailwayJson("not-json"),
    /RAILWAY_VARIABLE_JSON_INVALID/u,
  );
});

test("collector valida a projecao integral antes da serializacao", async () => {
  const source = await readFile(
    new URL("../collect-railway-inventory.mjs", import.meta.url),
    "utf8",
  );
  const builtAt = source.indexOf("const inventory = buildRailwayInventory(");
  const validatedAt = source.indexOf(
    "assertValidRailwayInventoryProjection(inventory",
  );
  const serializedAt = source.indexOf("const serialized = canonicalJson(");
  assert.ok(builtAt >= 0);
  assert.ok(validatedAt > builtAt);
  assert.ok(serializedAt > validatedAt);
  assert.match(source, /query DeploymentProofs/u);
  assert.match(source, /canRedeploy canRollback deploymentStopped/u);
  assert.doesNotMatch(source, /"deployment",\s*"list"/u);
});

test("coletor imprime a lista de problems depois do codigo NO_GO", async () => {
  const source = await readFile(
    new URL("../collect-railway-inventory.mjs", import.meta.url),
    "utf8",
  );
  // Regressao de 29/08/2026: o coletor imprimia so
  // `NO_GO: RAILWAY_INVENTORY_PROJECTION_INVALID` e engolia a lista que o
  // boundary ja tinha em maos — veredito sem reu. O par (erro carrega
  // `problems`, coletor imprime `problems`) so serve junto: a metade da lib
  // esta medida em release-candidate.test.mjs.
  const noGoAt = source.indexOf("] NO_GO: ${safeErrorCode(error)}");
  const guardAt = source.indexOf("Array.isArray(error?.problems)");
  const printAt = source.indexOf("for (const problem of error.problems)");
  assert.ok(noGoAt >= 0, "o coletor precisa imprimir o codigo do NO_GO");
  assert.ok(guardAt > noGoAt, "a lista so entra depois do codigo");
  assert.ok(printAt > guardAt, "cada problema precisa sair em uma linha");
  assert.match(source, /\[railway-inventory\] {3}- \$\{problem\}/u);
});

test("coletor aceita o separador `--` que o pnpm 11 repassa e continua recusando flag desconhecida", async () => {
  // Regressao de 09/10/2026: o runbook mandava `pnpm release:railway-inventory
  // -- --flag=...`; o pnpm 11 entrega o `--` ao script, e o coletor parava em
  // ARGUMENT_INVALID antes de falar com a Railway. Nenhum dos dois casos
  // abaixo chega a Railway: o primeiro para no SHA esperado obrigatorio, o
  // segundo na flag desconhecida.
  const { spawnSync } = await import("node:child_process");
  const { fileURLToPath } = await import("node:url");
  const collector = fileURLToPath(
    new URL("../collect-railway-inventory.mjs", import.meta.url),
  );
  const environment = { ...process.env, RAILWAY_CLI_JS: "" };
  delete environment.RAILWAY_CLI_JS;
  const separator = spawnSync(process.execPath, [collector, "--"], {
    encoding: "utf8",
    env: environment,
  });
  assert.equal(separator.status, 2, separator.stderr);
  assert.doesNotMatch(separator.stderr, /ARGUMENT_INVALID/u);
  assert.match(
    separator.stderr,
    /--expected-deployment-sha=<SHA completo> e obrigatorio/u,
  );

  const unknown = spawnSync(
    process.execPath,
    [collector, "--", "--flag-que-nao-existe=1"],
    { encoding: "utf8", env: environment },
  );
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /ARGUMENT_UNKNOWN/u);
});

test("snapshot completo captura identidade, deploys, config, dominio e volume", () => {
  const fixture = completeFixture();
  const inventory = buildRailwayInventory(fixture.input);

  assert.equal(inventory.schemaVersion, 2);
  assert.equal(
    inventory.state,
    "AUTHENTICATED_COMPLETE",
    canonicalJson(inventory.findings),
  );
  assert.deepEqual(inventory.findings, []);
  assert.equal(inventory.collection.secretValuesPersisted, false);
  assert.equal(inventory.collection.variableProjection, "NAMES_ONLY");
  assert.equal(inventory.project.id, fixture.projectId);
  assert.equal(inventory.environment.id, fixture.environmentId);

  const api = inventory.services.api;
  assert.equal(api.railwayServiceId, fixture.serviceIds.api);
  assert.equal(api.currentDeployment.gitSha, CURRENT_SHA);
  assert.equal(api.previousSuccessfulDeployment.gitSha, PREVIOUS_SHA);
  assert.equal(
    api.source.configFile,
    RAILWAY_RELEASE_SERVICE_DEFINITIONS.api.configFile,
  );
  assert.equal(api.runtime.healthcheckPath, "/health/ready");
  assert.equal(api.runtime.replicas, 1);
  assert.deepEqual(api.variables.missingRequiredNames, []);
  assert.equal(api.variables.valuesPersisted, false);
  assert.equal(api.manifest.drift.length, 0);

  const redpanda = inventory.services.redpanda;
  assert.equal(redpanda.volumes[0].mountPath, "/var/lib/redpanda/data");
  assert.equal(redpanda.domains[0].kind, "RAILWAY");
  assert.equal(inventory.platformServices.length, 2);
  assert.equal(
    inventory.volumes.some((volume) => volume.serviceName === "Postgres"),
    true,
  );
  assert.equal(canonicalJson(inventory).includes(SECRET_SENTINEL), false);
});

test("UUIDs autenticam projeto renomeado e ambiente antes da coleta", () => {
  const fixture = completeFixture();
  fixture.input.status.name = "Mawall Tecnology Sistems";
  fixture.input.expectedProject = null;
  assert.equal(
    buildRailwayInventory(fixture.input).project.name,
    fixture.input.status.name,
  );
  const scope = {
    expectedProjectId: fixture.projectId,
    expectedEnvironmentId: fixture.environmentId,
    expectedEnvironment: "production",
  };
  assert.equal(
    assertRailwayInventoryScope(fixture.input.status, scope).id,
    fixture.environmentId,
  );
  for (const id of [null, uuid(999)]) {
    const wrongProject = structuredClone(fixture.input.status);
    wrongProject.id = id;
    assert.throws(
      () => assertRailwayInventoryScope(wrongProject, scope),
      /RAILWAY_PROJECT_ID_MISMATCH/u,
    );
    const wrongEnvironment = structuredClone(fixture.input.status);
    wrongEnvironment.environments.edges[0].node.id = id;
    assert.throws(
      () => assertRailwayInventoryScope(wrongEnvironment, scope),
      /RAILWAY_ENVIRONMENT_ID_MISMATCH/u,
    );
  }
  assert.throws(
    () =>
      assertRailwayInventoryScope(fixture.input.status, {
        ...scope,
        expectedEnvironment: "staging",
      }),
    /RAILWAY_ENVIRONMENT_AMBIGUOUS/u,
  );
  assert.throws(
    () =>
      assertRailwayInventoryScope(fixture.input.status, {
        ...scope,
        expectedEnvironmentId: null,
      }),
    /RAILWAY_EXPECTED_ENVIRONMENT_ID_INVALID/u,
  );
  assert.throws(
    () =>
      assertRailwayInventoryScope(fixture.input.status, {
        ...scope,
        expectedProjectId: null,
      }),
    /RAILWAY_EXPECTED_PROJECT_ID_INVALID/u,
  );
  for (const name of [
    "",
    "<script>",
    "project\nforged",
    "project\n",
    "../other",
    "name?token=secret",
    "x".repeat(129),
  ]) {
    const invalid = { ...fixture.input.status, name };
    assert.throws(
      () => assertRailwayInventoryScope(invalid, scope),
      /RAILWAY_PROJECT_NAME_INVALID/u,
      name,
    );
  }
});

test("cron crashed permanece parcial com status observado sem deployment atual fabricado", () => {
  const fixture = completeFixture();
  const monitor = environmentNode(fixture).serviceInstances.edges.find(
    ({ node }) => node.serviceName === "synthetic-monitor",
  ).node;
  monitor.latestDeployment.status = "CRASHED";
  monitor.activeDeployments = [structuredClone(monitor.latestDeployment)];
  fixture.input.deploymentsByServiceId[
    fixture.serviceIds["synthetic-monitor"]
  ] = [structuredClone(monitor.latestDeployment)];
  const inventory = buildRailwayInventory(fixture.input);
  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.equal(
    inventory.services["synthetic-monitor"].deploymentStatus,
    "CRASHED",
  );
  assert.equal(inventory.services["synthetic-monitor"].currentDeployment, null);
  assert.equal(
    inventory.services["synthetic-monitor"].latestAttempt.status,
    "CRASHED",
  );
  assert.ok(
    inventory.findings.some(
      ({ code, service }) =>
        service === "synthetic-monitor" &&
        code === "CURRENT_DEPLOYMENT_UNPROVEN",
    ),
  );
  assertValidRailwayInventoryProjection(inventory, {
    expectedProjectId: fixture.projectId,
    expectedEnvironmentId: fixture.environmentId,
  });
});

test("cron em execucao preserva buildOnly=false e identidade exata no inventario", () => {
  const fixture = completeFixture();
  for (const service of Object.keys(RAILWAY_CRON_SCHEDULES)) {
    const node = environmentNode(fixture).serviceInstances.edges.find(
      ({ node }) => node.serviceId === fixture.serviceIds[service],
    ).node;
    node.latestDeployment.deploymentStopped = false;
    node.latestDeployment.meta.buildOnly = false;
    node.latestDeployment.instances[0].status = "RUNNING";
  }
  const inventory = buildRailwayInventory(fixture.input);
  assert.equal(inventory.state, "AUTHENTICATED_COMPLETE");
  for (const service of Object.keys(RAILWAY_CRON_SCHEDULES)) {
    assert.equal(inventory.services[service].latestAttempt.buildOnly, false);
    assert.equal(
      inventory.services[service].latestAttempt.deploymentId,
      inventory.services[service].currentDeployment.deploymentId,
    );
  }
  const scope = {
    expectedProjectId: fixture.projectId,
    expectedEnvironmentId: fixture.environmentId,
  };
  assertValidRailwayInventoryProjection(inventory, scope);
  for (const field of ["gitSha", "status", "createdAt"]) {
    const forged = structuredClone(inventory);
    forged.services["synthetic-monitor"].latestAttempt[field] =
      field === "gitSha"
        ? PREVIOUS_SHA
        : field === "status"
          ? "CRASHED"
          : "2026-08-20T14:59:00.000Z";
    assert.throws(
      () => assertValidRailwayInventoryProjection(forged, scope),
      /RAILWAY_INVENTORY_PROJECTION_INVALID/u,
      field,
    );
  }
});

test("complete exige IDs, proveniencia canonica e runtime material", async (t) => {
  const cases = [
    {
      name: "service id",
      code: "SERVICE_ID_MISSING",
      mutate: (fixture) => {
        apiNode(fixture).serviceId = null;
      },
    },
    {
      name: "environment service instance id",
      code: "SERVICE_INSTANCE_ID_MISSING",
      mutate: (fixture) => {
        apiNode(fixture).id = null;
      },
    },
    {
      name: "service name",
      code: "SERVICE_NAME_MISSING",
      mutate: (fixture) => {
        apiNode(fixture).serviceName = null;
      },
    },
    {
      name: "source repository",
      code: "SOURCE_REPOSITORY_DIVERGES",
      mutate: (fixture) => {
        apiNode(fixture).source.repo = "attacker/fork";
      },
    },
    {
      name: "source branch",
      code: "SOURCE_BRANCH_DIVERGES",
      mutate: (fixture) => {
        activeDeployment(fixture).meta.branch = "feature";
      },
    },
    {
      name: "root directory",
      code: "ROOT_DIRECTORY_DIVERGES",
      mutate: (fixture) => {
        activeDeployment(fixture).meta.rootDirectory = "/wrong-root";
      },
    },
    {
      name: "config file",
      code: "CONFIG_FILE_DIVERGES",
      mutate: (fixture) => {
        activeDeployment(fixture).meta.configFile =
          "/restaurant-os/deploy/railway/wrong/railway.json";
      },
    },
    {
      name: "runtime plan",
      code: "RUNTIME_PLAN_MISSING",
      mutate: (fixture) => {
        activeDeployment(fixture).meta.plan = null;
      },
    },
    {
      name: "runtime engine",
      code: "RUNTIME_ENGINE_MISSING",
      mutate: (fixture) => {
        activeDeployment(fixture).meta.runtime = null;
      },
    },
    {
      name: "runtime replicas",
      code: "RUNTIME_REPLICAS_INVALID",
      mutate: (fixture) => {
        activeDeployment(fixture).meta.serviceManifest.deploy.numReplicas =
          null;
        apiNode(fixture).numReplicas = null;
      },
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, () => {
      const fixture = completeFixture();
      scenario.mutate(fixture);
      const inventory = buildRailwayInventory(fixture.input);
      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.ok(
        inventory.findings.some((finding) => finding.code === scenario.code),
        `${scenario.code} deveria bloquear complete`,
      );
    });
  }
});

test("snapshot e deterministico mesmo quando a CLI muda a ordem", () => {
  const first = completeFixture();
  const second = structuredClone(first.input);
  const environment = second.status.environments.edges[0].node;
  environment.serviceInstances.edges.reverse();
  environment.volumeInstances.edges.reverse();
  for (const history of Object.values(second.deploymentsByServiceId)) {
    history.reverse();
  }
  for (const names of Object.values(second.variableNamesByServiceId)) {
    names.reverse();
  }
  for (const edge of environment.serviceInstances.edges) {
    edge.node.domains?.serviceDomains?.reverse();
    edge.node.domains?.customDomains?.reverse();
    edge.node.latestDeployment?.instances?.reverse();
  }

  assert.equal(
    canonicalJson(buildRailwayInventory(first.input)),
    canonicalJson(buildRailwayInventory(second)),
  );
});

test("drift, servico ausente, variavel, volume e autoridade ambigua falham fechado", () => {
  const fixture = completeFixture();
  const environment = fixture.input.status.environments.edges[0].node;
  environment.serviceInstances.edges =
    environment.serviceInstances.edges.filter(
      (edge) => edge.node.serviceName !== "synthetic-monitor",
    );
  fixture.input.variableNamesByServiceId[fixture.serviceIds.api] = ["NODE_ENV"];
  fixture.input.repositoryManifests.api.deploy.healthcheckPath =
    "/api/health/ready";
  environment.volumeInstances.edges = environment.volumeInstances.edges.filter(
    (edge) => edge.node.serviceId !== fixture.serviceIds.redpanda,
  );
  const duplicatePostgres = platformInstance({
    serviceName: "Postgres-GuDM",
    serviceId: uuid(900),
    instanceId: uuid(901),
  });
  environment.serviceInstances.edges.push({ node: duplicatePostgres });

  const inventory = buildRailwayInventory(fixture.input);
  const codes = inventory.findings.map(
    ({ code, service }) => `${code}:${service}`,
  );

  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.ok(codes.includes("REQUIRED_SERVICE_ABSENT:synthetic-monitor"));
  assert.ok(codes.includes("REQUIRED_VARIABLE_NAMES_MISSING:api"));
  assert.ok(codes.includes("MANIFEST_DRIFT:api"));
  assert.ok(codes.includes("REQUIRED_VOLUME_MISSING:redpanda"));
  assert.ok(codes.includes("POSTGRES_AUTHORITY_AMBIGUOUS:platform"));
  assert.deepEqual(
    inventory.services.api.variables.missingRequiredNames,
    railwayRequiredVariableNames("api", {
      candidateProfileNames: ["PUBLIC_VOUCHER_ON_DELIVERY", "NODE_ENV"],
    }).filter((name) => name !== "NODE_ENV"),
  );
  assert.equal(
    inventory.services.api.manifest.drift.some(
      (entry) => entry.path === "$.deploy.healthcheckPath",
    ),
    true,
  );
});

test("cada servico falha fechado se perder uma variavel exigida por seu contrato", async (t) => {
  for (const service of RAILWAY_RELEASE_SERVICES) {
    const requiredNames = railwayRequiredVariableNames(service, {
      candidateProfileNames: ["PUBLIC_VOUCHER_ON_DELIVERY", "NODE_ENV"],
    });
    if (requiredNames.length === 0) continue;
    await t.test(service, () => {
      const fixture = completeFixture();
      const missing = requiredNames[0];
      fixture.input.variableNamesByServiceId[fixture.serviceIds[service]] =
        requiredNames.filter((name) => name !== missing);

      const inventory = buildRailwayInventory(fixture.input);

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.deepEqual(
        inventory.services[service].variables.missingRequiredNames,
        [missing],
      );
      assert.ok(
        inventory.findings.some(
          (finding) =>
            finding.code === "REQUIRED_VARIABLE_NAMES_MISSING" &&
            finding.service === service,
        ),
      );
    });
  }
});

test("metadado Railway suspeito nunca atravessa a projecao nem o erro", async (t) => {
  for (const [name, mutate] of [
    [
      "service name",
      (fixture) =>
        (apiNode(fixture).serviceName =
          `DATABASE_URL=postgresql://user:${SECRET_SENTINEL}@db/private`),
    ],
    [
      "repository",
      (fixture) =>
        (apiNode(fixture).source.repo =
          `postgresql://user:${SECRET_SENTINEL}@db/private`),
    ],
    [
      "runtime plan",
      (fixture) =>
        (activeDeployment(fixture).meta.plan = `Bearer ${SECRET_SENTINEL}`),
    ],
  ]) {
    await t.test(name, () => {
      const fixture = completeFixture();
      mutate(fixture);

      const inventory = buildRailwayInventory(fixture.input);
      const serialized = canonicalJson(inventory);

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.equal(serialized.includes(SECRET_SENTINEL), false);
      assert.doesNotThrow(() => assertSanitizedRailwayInventory(inventory));
    });
  }
});

test("autoridade Redis exige exatamente um servico plataforma", async (t) => {
  await t.test("ausente", () => {
    const fixture = completeFixture();
    const environment = environmentNode(fixture);
    environment.serviceInstances.edges =
      environment.serviceInstances.edges.filter(
        (edge) => edge.node.serviceName !== "Redis",
      );

    const inventory = buildRailwayInventory(fixture.input);
    const finding = inventory.findings.find(
      (entry) => entry.code === "REDIS_AUTHORITY_AMBIGUOUS",
    );

    assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
    assert.deepEqual(finding?.detail.serviceIds, []);
  });

  await t.test("duplicada", () => {
    const fixture = completeFixture();
    const environment = environmentNode(fixture);
    const existingRedis = environment.serviceInstances.edges.find(
      (edge) => edge.node.serviceName === "Redis",
    ).node;
    const duplicateRedisId = uuid(902);
    environment.serviceInstances.edges.push({
      node: platformInstance({
        serviceName: "Redis-duplicate",
        serviceId: duplicateRedisId,
        instanceId: uuid(903),
      }),
    });

    const inventory = buildRailwayInventory(fixture.input);
    const finding = inventory.findings.find(
      (entry) => entry.code === "REDIS_AUTHORITY_AMBIGUOUS",
    );

    assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
    assert.deepEqual(
      new Set(finding?.detail.serviceIds),
      new Set([existingRedis.serviceId, duplicateRedisId]),
    );
  });
});

test("autoridades plataforma exigem identidade, deploy, runtime e volume", async (t) => {
  for (const { serviceName, codePrefix } of [
    { serviceName: "Postgres", codePrefix: "POSTGRES" },
    { serviceName: "Redis", codePrefix: "REDIS" },
  ]) {
    await t.test(`${serviceName} sem IDs`, () => {
      const fixture = completeFixture();
      const authority = platformNode(fixture, serviceName);
      authority.serviceId = null;
      authority.id = null;

      const inventory = buildRailwayInventory(fixture.input);
      const finding = inventory.findings.find(
        (entry) => entry.code === `${codePrefix}_AUTHORITY_INCOMPLETE`,
      );

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.ok(finding?.detail.missing.includes("SERVICE_ID"));
      assert.ok(
        finding?.detail.missing.includes("ENVIRONMENT_SERVICE_INSTANCE_ID"),
      );
    });

    await t.test(`${serviceName} sem material operacional`, () => {
      const fixture = completeFixture();
      const authority = platformNode(fixture, serviceName);
      authority.latestDeployment.id = null;
      authority.latestDeployment.status = "FAILED";
      authority.latestDeployment.createdAt = "2026-02-30T14:00:00.000Z";
      authority.latestDeployment.meta.runtime = null;
      authority.latestDeployment.meta.serviceManifest.deploy.numReplicas = 0;
      authority.numReplicas = 0;
      platformVolume(fixture, authority.serviceId).state = "FAILED";

      const inventory = buildRailwayInventory(fixture.input);
      const finding = inventory.findings.find(
        (entry) => entry.code === `${codePrefix}_AUTHORITY_INCOMPLETE`,
      );

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.deepEqual(
        new Set(finding?.detail.missing),
        new Set([
          "DEPLOYMENT_CREATED_AT",
          "DEPLOYMENT_ID",
          "DEPLOYMENT_STATUS_SUCCESS",
          "READY_VOLUME",
          "REPLICAS",
          "RUNTIME",
          "RUNTIME_INSTANCE_COUNT_INVALID",
        ]),
      );
    });
  }
});

test("mapeamento por config path e ambiguo falha em vez de adivinhar", () => {
  const fixture = completeFixture();
  const environment = fixture.input.status.environments.edges[0].node;
  const api = environment.serviceInstances.edges.find(
    (edge) => edge.node.serviceName === "intelligent-charm",
  ).node;
  const duplicate = structuredClone(api);
  duplicate.id = uuid(950);
  duplicate.serviceId = uuid(951);
  environment.serviceInstances.edges.push({ node: duplicate });

  assert.throws(
    () => buildRailwayInventory(fixture.input),
    /RAILWAY_SERVICE_MAPPING_AMBIGUOUS:api/u,
  );
});

test("mapeamento falha quando config e nome apontam para identidades distintas", () => {
  const fixture = completeFixture();
  const environment = environmentNode(fixture);
  const configured = apiNode(fixture);
  configured.serviceName = "api-renamed";
  const named = structuredClone(configured);
  named.id = uuid(952);
  named.serviceId = uuid(953);
  named.serviceName = RAILWAY_RELEASE_SERVICE_DEFINITIONS.api.railwayName;
  named.latestDeployment.meta.configFile = "/restaurant-os/wrong.json";
  environment.serviceInstances.edges.push({ node: named });

  assert.throws(
    () => buildRailwayInventory(fixture.input),
    /RAILWAY_SERVICE_MAPPING_AMBIGUOUS:api/u,
  );
});

test("collector recusa reutilizacao global de identidades entre roles", async (t) => {
  await t.test("railwayServiceId canonico reutilizado por plataforma", () => {
    const fixture = completeFixture();
    platformNode(fixture, "Postgres").serviceId = fixture.serviceIds.api;
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_STATUS_IDENTITY_REUSE:.*railwayServiceId/u,
    );
  });

  await t.test(
    "environmentServiceInstanceId canonico reutilizado por plataforma",
    () => {
      const fixture = completeFixture();
      platformNode(fixture, "Postgres").id = apiNode(fixture).id;
      assert.throws(
        () => buildRailwayInventory(fixture.input),
        /RAILWAY_STATUS_IDENTITY_REUSE:.*environmentServiceInstanceId/u,
      );
    },
  );

  await t.test("UUID reutilizado entre namespaces de identidade", () => {
    const fixture = completeFixture();
    platformNode(fixture, "Postgres").id = fixture.serviceIds.api;
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_STATUS_IDENTITY_REUSE:.*identidade .* reutilizada/u,
    );
  });

  await t.test("deploymentId canonico reutilizado por plataforma", () => {
    const fixture = completeFixture();
    platformNode(fixture, "Postgres").latestDeployment.id =
      activeDeployment(fixture).id;
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_INVENTORY_IDENTITY_REUSE:.*deploymentId .* reutilizado/u,
    );
  });

  await t.test("projectId reutilizado como environmentId", () => {
    const fixture = completeFixture();
    environmentNode(fixture).id = fixture.projectId;
    fixture.input.expectedEnvironmentId = fixture.projectId;
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_INVENTORY_IDENTITY_REUSE:.*identidade .* reutilizada/u,
    );
  });

  await t.test("domainId reutilizado como railwayServiceId", () => {
    const fixture = completeFixture();
    apiNode(fixture).domains.serviceDomains[0].id = fixture.serviceIds.web;
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_INVENTORY_IDENTITY_REUSE:.*identidade .* reutilizada/u,
    );
  });

  await t.test("runtimeInstanceId reutilizado como projectId", () => {
    const fixture = completeFixture();
    activeDeployment(fixture).instances[0].id = fixture.projectId;
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_INVENTORY_IDENTITY_REUSE:.*identidade .* reutilizada/u,
    );
  });

  await t.test("volumeId nao pode pertencer a dois owners", () => {
    const fixture = completeFixture();
    const environment = environmentNode(fixture);
    const redpandaVolume = environment.volumeInstances.edges.find(
      (edge) => edge.node.serviceId === fixture.serviceIds.redpanda,
    );
    const secondOwner = structuredClone(redpandaVolume);
    secondOwner.node.serviceId = fixture.serviceIds.api;
    environment.volumeInstances.edges.push(secondOwner);
    assert.throws(
      () => buildRailwayInventory(fixture.input),
      /RAILWAY_INVENTORY_IDENTITY_REUSE:.*volumeId .* exatamente um owner/u,
    );
  });
});

test("deploy anterior ignora skipped/failed e escolhe sucesso mais recente", () => {
  const fixture = completeFixture();
  const serviceId = fixture.serviceIds.api;
  const history = fixture.input.deploymentsByServiceId[serviceId];
  history.push(
    deployment({
      id: uuid(970),
      sha: "cccccccccccccccccccccccccccccccccccccccc",
      createdAt: "2026-08-20T15:29:59.000Z",
      status: "SKIPPED",
    }),
    deployment({
      id: uuid(971),
      sha: "dddddddddddddddddddddddddddddddddddddddd",
      createdAt: "2026-08-20T15:29:58.000Z",
      status: "FAILED",
    }),
  );
  history.reverse();

  const inventory = buildRailwayInventory(fixture.input);
  assert.equal(
    inventory.services.api.previousSuccessfulDeployment.gitSha,
    PREVIOUS_SHA,
  );
});

test("rollback anterior exige canRedeploy true inclusive para REMOVED", () => {
  for (const canRedeploy of [false, null]) {
    const fixture = completeFixture();
    const history =
      fixture.input.deploymentsByServiceId[fixture.serviceIds.api];
    const previous = history.find((entry) => entry.status === "REMOVED");
    previous.canRedeploy = canRedeploy;

    const inventory = buildRailwayInventory(fixture.input);
    assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
    assert.equal(
      inventory.services.api.previousSuccessfulDeployment.canRedeploy,
      canRedeploy,
    );
    assert.ok(
      inventory.findings.some(
        (finding) =>
          finding.code === "ROLLBACK_DEPLOYMENT_NOT_REDEPLOYABLE" &&
          finding.service === "api",
      ),
    );
  }
});

test("deployment atual prova canRedeploy pelo history e falha fechado quando falso", () => {
  const enriched = completeFixture();
  const enrichedCurrent = activeDeployment(enriched);
  enriched.input.deploymentsByServiceId[enriched.serviceIds.api][0] =
    structuredClone(enrichedCurrent);
  delete enrichedCurrent.canRedeploy;
  assert.equal(
    buildRailwayInventory(enriched.input).services.api.currentDeployment
      .canRedeploy,
    true,
  );

  const blocked = completeFixture();
  const blockedCurrent = activeDeployment(blocked);
  blockedCurrent.canRedeploy = false;
  const historyCurrent = blocked.input.deploymentsByServiceId[
    blocked.serviceIds.api
  ].find((entry) => entry.id === blockedCurrent.id);
  historyCurrent.canRedeploy = false;
  const inventory = buildRailwayInventory(blocked.input);
  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.equal(inventory.services.api.currentDeployment.canRedeploy, false);
  assert.ok(
    inventory.findings.some(
      (finding) =>
        finding.code === "CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE" &&
        finding.service === "api",
    ),
  );
});

test("rollback anterior exige timestamp valido e estritamente mais antigo", async (t) => {
  for (const createdAt of [
    "2026-08-20T15:00:00.000Z",
    "2026-08-20T16:00:00.000Z",
    "2026-02-30T14:00:00.000Z",
  ]) {
    await t.test(createdAt, () => {
      const fixture = completeFixture();
      const history =
        fixture.input.deploymentsByServiceId[fixture.serviceIds.api];
      history.find((entry) => entry.status === "REMOVED").createdAt = createdAt;

      const inventory = buildRailwayInventory(fixture.input);

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.equal(inventory.services.api.previousSuccessfulDeployment, null);
      assert.ok(
        inventory.findings.some(
          (finding) =>
            finding.code === "ROLLBACK_DEPLOYMENT_UNPROVEN" &&
            finding.service === "api",
        ),
      );
    });
  }
});

test("deploy ativo continua autoridade enquanto latest nao assentou", () => {
  const fixture = completeFixture();
  const api =
    fixture.input.status.environments.edges[0].node.serviceInstances.edges.find(
      (edge) => edge.node.serviceName === "intelligent-charm",
    ).node;
  const attempt = structuredClone(api.latestDeployment);
  attempt.id = uuid(980);
  attempt.status = "BUILDING";
  attempt.createdAt = "2026-08-20T15:29:59.000Z";
  attempt.meta.commitHash = "cccccccccccccccccccccccccccccccccccccccc";
  attempt.meta.buildOnly = true;
  attempt.meta.fileServiceManifest.deploy.healthcheckPath = "/drift-nao-ativo";
  api.latestDeployment = attempt;
  fixture.input.deploymentsByServiceId[fixture.serviceIds.api].push(attempt);

  const inventory = buildRailwayInventory(fixture.input);
  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.equal(inventory.services.api.currentDeployment.gitSha, CURRENT_SHA);
  assert.equal(inventory.services.api.latestAttempt.status, "BUILDING");
  assert.ok(
    inventory.findings.some(
      (finding) =>
        finding.code === "LATEST_DEPLOYMENT_NOT_SETTLED" &&
        finding.service === "api",
    ),
  );
});

test("runtime Railway diferencia historico terminal, falha ativa e replicas", async (t) => {
  await t.test(
    "RUNNING com instancia REMOVED historica continua saudavel",
    () => {
      const fixture = completeFixture();
      activeDeployment(fixture).instances.push({
        id: uuid(981),
        status: "REMOVED",
      });

      const inventory = buildRailwayInventory(fixture.input);

      assert.equal(inventory.state, "AUTHENTICATED_COMPLETE");
      assert.deepEqual(inventory.findings, []);
    },
  );

  for (const status of ["CRASHED", "EXITED", "RESTARTING", "STOPPED"]) {
    await t.test(`instancia continua ${status} falha fechado`, () => {
      const fixture = completeFixture();
      activeDeployment(fixture).instances[0].status = status;

      const inventory = buildRailwayInventory(fixture.input);

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.ok(
        inventory.findings.some(
          (finding) =>
            finding.code === "RUNTIME_INSTANCE_UNHEALTHY" &&
            finding.service === "api",
        ),
      );
    });
  }

  await t.test("replicas e soma regional precisam ser coerentes", () => {
    const fixture = completeFixture();
    activeDeployment(fixture).meta.serviceManifest.deploy.numReplicas = 2;

    const inventory = buildRailwayInventory(fixture.input);

    assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
    assert.ok(
      inventory.findings.some(
        (finding) =>
          finding.code === "RUNTIME_INSTANCE_COUNT_INVALID" &&
          finding.service === "api",
      ),
    );
  });
});

test("convergencia conta o conjunto ativo bruto sem esconder sobreposicao", async (t) => {
  for (const secondStatus of ["SUCCESS", "CRASHED"]) {
    await t.test(`SUCCESS + ${secondStatus}`, () => {
      const fixture = completeFixture();
      const api = apiNode(fixture);
      const second = structuredClone(api.activeDeployments[0]);
      second.id = uuid(secondStatus === "SUCCESS" ? 982 : 983);
      second.status = secondStatus;
      second.createdAt = "2026-08-20T15:00:01.000Z";
      api.activeDeployments.push(second);

      const inventory = buildRailwayInventory(fixture.input);

      assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
      assert.ok(
        inventory.findings.some(
          (finding) =>
            finding.code === "ACTIVE_DEPLOYMENT_COUNT_INVALID" &&
            finding.service === "api" &&
            finding.detail.count === 2,
        ),
      );
    });
  }
});

test("cron idle usa schedule canonico e exige evidencia de instancia", () => {
  const fixture = completeFixture();
  const backup =
    fixture.input.status.environments.edges[0].node.serviceInstances.edges.find(
      (edge) => edge.node.serviceName === "mawall-backup",
    ).node;

  let inventory = buildRailwayInventory(fixture.input);
  assert.equal(
    inventory.services["db-backup"].observationState,
    "DEPLOYMENT_SUCCESS",
  );
  assert.equal(
    inventory.services["db-backup"].runtime.instances[0].status,
    "EXITED",
  );

  backup.latestDeployment.instances = [];
  inventory = buildRailwayInventory(fixture.input);
  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.ok(
    inventory.findings.some(
      (finding) =>
        finding.code === "RUNTIME_INSTANCE_COUNT_INVALID" &&
        finding.service === "db-backup",
    ),
  );
});

test("cron divergente e projetado como finding parcial fail-closed", () => {
  const fixture = completeFixture();
  const synthetic =
    fixture.input.status.environments.edges[0].node.serviceInstances.edges.find(
      (edge) => edge.node.serviceName === "synthetic-monitor",
    ).node;
  synthetic.latestDeployment.meta.serviceManifest.deploy.cronSchedule =
    "* * * * *";
  synthetic.activeDeployments[0].meta.serviceManifest.deploy.cronSchedule =
    "* * * * *";

  const inventory = buildRailwayInventory(fixture.input);

  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.ok(
    inventory.findings.some(
      (finding) =>
        finding.code === "CRON_SCHEDULE_INVALID" &&
        finding.service === "synthetic-monitor" &&
        finding.detail.actual === "* * * * *" &&
        finding.detail.expected === RAILWAY_CRON_SCHEDULES["synthetic-monitor"],
    ),
  );
});

test("autoridade plataforma dispensa SHA Git mas exige active e latest iguais", () => {
  const fixture = completeFixture();
  const postgres = platformNode(fixture, "Postgres");
  assert.equal(postgres.latestDeployment.meta.commitHash, undefined);
  assert.equal(
    buildRailwayInventory(fixture.input).state,
    "AUTHENTICATED_COMPLETE",
  );

  postgres.latestDeployment = {
    ...structuredClone(postgres.latestDeployment),
    id: uuid(984),
  };
  const inventory = buildRailwayInventory(fixture.input);
  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.ok(
    inventory.findings.some(
      (finding) => finding.code === "POSTGRES_AUTHORITY_INCOMPLETE",
    ),
  );
});

test("history mais novo e a autoridade de latestAttempt mesmo se status.latest e o current", () => {
  const fixture = completeFixture();
  const skipped = deployment({
    id: uuid(985),
    sha: "c".repeat(40),
    createdAt: "2026-08-20T15:20:00.000Z",
    status: "SKIPPED",
  });
  skipped.meta.buildOnly = false;
  fixture.input.deploymentsByServiceId[fixture.serviceIds.api].push(skipped);

  const inventory = buildRailwayInventory(fixture.input);

  assert.equal(inventory.services.api.latestAttempt.deploymentId, skipped.id);
  assert.equal(inventory.services.api.latestAttempt.status, "SKIPPED");
  assert.equal(
    inventory.services.api.currentDeployment.deploymentId,
    activeDeployment(fixture).id,
  );
});

test("policy estrutural recusa qualquer campo de valor em variables", () => {
  const fixture = completeFixture();
  const inventory = buildRailwayInventory(fixture.input);
  inventory.services.api.variables.value = SECRET_SENTINEL;
  assert.throws(
    () => assertSanitizedRailwayInventory(inventory),
    /RAILWAY_INVENTORY_VARIABLE_FIELDS_INVALID:api/u,
  );
});

test("drift de manifesto persiste somente caminho e classificacao", () => {
  const fixture = completeFixture();
  const liveManifest = activeDeployment(fixture).meta.fileServiceManifest;
  liveManifest.deploy.startCommand = SECRET_SENTINEL;

  const inventory = buildRailwayInventory(fixture.input);
  const serialized = canonicalJson(inventory);

  assert.equal(serialized.includes(SECRET_SENTINEL), false);
  assert.deepEqual(inventory.services.api.manifest.drift, [
    { change: "UNEXPECTED_FIELD", path: "$.deploy.startCommand" },
  ]);
  assert.doesNotThrow(() => assertSanitizedRailwayInventory(inventory));

  inventory.services.api.manifest.drift[0].actual = SECRET_SENTINEL;
  assert.throws(
    () => assertSanitizedRailwayInventory(inventory),
    /RAILWAY_INVENTORY_MANIFEST_DRIFT_INVALID:api/u,
  );
});

test("drift efetivo compara somente campos operacionais declarados", () => {
  const fixture = completeFixture();
  activeDeployment(fixture).meta.serviceManifest.deploy.healthcheckPath =
    "/wrong-ready";

  const inventory = buildRailwayInventory(fixture.input);

  assert.equal(inventory.state, "AUTHENTICATED_PARTIAL");
  assert.deepEqual(inventory.services.api.manifest.drift, []);
  assert.deepEqual(inventory.services.api.manifest.effectiveDrift, [
    { change: "VALUE_CHANGED", path: "$.deploy.healthcheckPath" },
  ]);
  assert.ok(
    inventory.findings.some(
      (finding) =>
        finding.code === "EFFECTIVE_MANIFEST_DRIFT" &&
        finding.service === "api",
    ),
  );
});

test("output fica confinado e replace versionado exige autorizacao propria", () => {
  const root = resolve(process.cwd(), "fixture-project", "restaurant-os");
  const artifact = `${RAILWAY_INVENTORY_ARTIFACT_DIRECTORY}/capture.json`;
  assert.equal(classifyRailwayInventoryOutput(root, artifact).kind, "ARTIFACT");
  assert.equal(
    classifyRailwayInventoryOutput(root, RAILWAY_VERSIONED_INVENTORY_PATH).kind,
    "VERSIONED",
  );

  assert.throws(
    () => resolveConfinedProjectPath(root, "../outside.json"),
    /RAILWAY_INVENTORY_PATH_OUTSIDE_PROJECT/u,
  );
  const caseSibling = resolve(
    root,
    "..",
    "Restaurant-OS",
    "artifacts",
    "railway-inventory",
    "capture.json",
  );
  assert.throws(
    () => resolveConfinedProjectPath(root, caseSibling),
    /RAILWAY_INVENTORY_PATH_OUTSIDE_PROJECT/u,
  );
  assert.throws(
    () => classifyRailwayInventoryOutput(root, "package.json"),
    /RAILWAY_INVENTORY_OUTPUT_NOT_ALLOWED/u,
  );
  assert.throws(
    () =>
      authorizeRailwayInventoryOutput(root, RAILWAY_VERSIONED_INVENTORY_PATH, {
        replace: true,
        targetExists: true,
      }),
    /RAILWAY_INVENTORY_VERSIONED_WRITE_NOT_AUTHORIZED/u,
  );
  assert.equal(
    authorizeRailwayInventoryOutput(root, RAILWAY_VERSIONED_INVENTORY_PATH, {
      replaceVersioned: true,
      targetExists: true,
    }).kind,
    "VERSIONED",
  );
  assert.throws(
    () =>
      authorizeRailwayInventoryOutput(root, artifact, {
        replaceVersioned: true,
      }),
    /RAILWAY_INVENTORY_VERSIONED_TARGET_INVALID/u,
  );
  assert.throws(
    () =>
      authorizeRailwayInventoryOutput(root, artifact, {
        targetExists: true,
      }),
    /RAILWAY_INVENTORY_OUTPUT_EXISTS/u,
  );
  assert.equal(
    authorizeRailwayInventoryOutput(root, artifact, {
      replace: true,
      targetExists: true,
    }).kind,
    "ARTIFACT",
  );
});

test("confinamento fisico recusa symlink ou junction", async () => {
  const sandbox = await mkdtemp(join(tmpdir(), "mawall-railway-inventory-"));
  const project = join(sandbox, "project");
  const outside = join(sandbox, "outside");
  await mkdir(project, { recursive: true });
  await mkdir(outside, { recursive: true });
  try {
    await assert.doesNotReject(() =>
      assertPhysicalProjectConfinement(
        project,
        `${RAILWAY_INVENTORY_ARTIFACT_DIRECTORY}/capture.json`,
      ),
    );
    await symlink(
      outside,
      join(project, "artifacts"),
      process.platform === "win32" ? "junction" : "dir",
    );
    await assert.rejects(
      () =>
        assertPhysicalProjectConfinement(
          project,
          `${RAILWAY_INVENTORY_ARTIFACT_DIRECTORY}/capture.json`,
        ),
      /RAILWAY_INVENTORY_PATH_REPARSE_POINT/u,
    );
  } finally {
    const temporaryRoot = resolve(tmpdir());
    const sandboxPath = resolve(sandbox);
    const relativeSandbox = relative(temporaryRoot, sandboxPath);
    assert.equal(dirname(sandboxPath), temporaryRoot);
    assert.equal(isAbsolute(relativeSandbox), false);
    assert.equal(relativeSandbox.startsWith(`..${sep}`), false);
    await rm(sandboxPath, { recursive: true, force: true });
  }
});

function environmentNode(fixture) {
  return fixture.input.status.environments.edges[0].node;
}

function apiNode(fixture) {
  return environmentNode(fixture).serviceInstances.edges.find(
    (edge) =>
      edge.node.latestDeployment?.meta?.configFile ===
      RAILWAY_RELEASE_SERVICE_DEFINITIONS.api.configFile,
  ).node;
}

function platformNode(fixture, serviceName) {
  return environmentNode(fixture).serviceInstances.edges.find(
    (edge) => edge.node.serviceName === serviceName,
  ).node;
}

function platformVolume(fixture, serviceId) {
  return environmentNode(fixture).volumeInstances.edges.find(
    (edge) => edge.node.serviceId === serviceId,
  ).node;
}

function activeDeployment(fixture) {
  return apiNode(fixture).activeDeployments[0];
}

function completeFixture() {
  const projectId = uuid(1);
  const environmentId = uuid(2);
  const serviceIds = {};
  const repositoryManifests = {};
  const deploymentsByServiceId = {};
  const variableNamesByServiceId = {};
  const serviceEdges = [];
  const volumeEdges = [];
  let counter = 10;

  for (const canonicalName of RAILWAY_RELEASE_SERVICES) {
    const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[canonicalName];
    const serviceId = uuid(counter++);
    const instanceId = uuid(counter++);
    const currentId = uuid(counter++);
    const previousId = uuid(counter++);
    const processId = uuid(counter++);
    serviceIds[canonicalName] = serviceId;
    const manifest = manifestFor(canonicalName);
    repositoryManifests[canonicalName] = manifest;
    const fileServiceManifest = structuredClone(manifest);
    delete fileServiceManifest.$schema;
    const current = deployment({
      id: currentId,
      sha: CURRENT_SHA,
      createdAt: "2026-08-20T15:00:00.000Z",
      status: "SUCCESS",
      configFile: definition.configFile,
      fileServiceManifest,
      serviceManifest: effectiveManifest(fileServiceManifest),
      instanceId: processId,
    });
    if (Object.hasOwn(RAILWAY_CRON_SCHEDULES, canonicalName)) {
      current.deploymentStopped = true;
      current.meta.buildOnly = true;
      current.instances[0].status = "EXITED";
    }
    current.meta.commitMessage = SECRET_SENTINEL;
    const previous = deployment({
      id: previousId,
      sha: PREVIOUS_SHA,
      createdAt: "2026-08-19T15:00:00.000Z",
      status: "REMOVED",
      configFile: definition.configFile,
      fileServiceManifest,
      serviceManifest: effectiveManifest(fileServiceManifest),
      instanceId: uuid(counter++),
    });
    serviceEdges.push({
      node: {
        id: instanceId,
        serviceId,
        serviceName: definition.railwayName,
        source: { repo: "LuizDanielOliveira/MaWall" },
        numReplicas: 1,
        activeDeployments: [current],
        latestDeployment: current,
        domains: {
          customDomains:
            canonicalName === "web"
              ? [domain(`${host(canonicalName)}.mawall.example`, counter++)]
              : [],
          serviceDomains: [
            domain(`${host(canonicalName)}.up.railway.app`, counter++),
          ],
        },
      },
    });
    deploymentsByServiceId[serviceId] = [current, previous];
    variableNamesByServiceId[serviceId] = railwayRequiredVariableNames(
      canonicalName,
      {
        candidateProfileNames: ["PUBLIC_VOUCHER_ON_DELIVERY", "NODE_ENV"],
      },
    );
    const mountPath = manifest.deploy.requiredMountPath;
    if (mountPath) {
      volumeEdges.push({
        node: volumeNode({
          serviceId,
          id: uuid(counter++),
          name: `${canonicalName}-volume`,
          mountPath,
        }),
      });
    }
  }

  const postgresId = uuid(counter++);
  const redisId = uuid(counter++);
  serviceEdges.push(
    {
      node: platformInstance({
        serviceName: "Postgres",
        serviceId: postgresId,
        instanceId: uuid(counter++),
      }),
    },
    {
      node: platformInstance({
        serviceName: "Redis",
        serviceId: redisId,
        instanceId: uuid(counter++),
      }),
    },
  );
  volumeEdges.push(
    {
      node: volumeNode({
        serviceId: postgresId,
        id: uuid(counter++),
        name: "postgres-volume",
        mountPath: "/var/lib/postgresql/data",
      }),
    },
    {
      node: volumeNode({
        serviceId: redisId,
        id: uuid(counter++),
        name: "redis-volume",
        mountPath: "/data",
      }),
    },
  );

  return {
    projectId,
    environmentId,
    serviceIds,
    input: {
      status: {
        id: projectId,
        name: "zoological-energy",
        environments: {
          edges: [
            {
              node: {
                id: environmentId,
                name: "production",
                serviceInstances: { edges: serviceEdges },
                volumeInstances: { edges: volumeEdges },
              },
            },
          ],
        },
      },
      deploymentsByServiceId,
      variableNamesByServiceId,
      repositoryManifests,
      repositoryHead: CURRENT_SHA,
      expectedDeploymentSha: CURRENT_SHA,
      capturedAt: CAPTURED_AT,
      railwayCliVersion: "5.29.0",
      expectedProject: "zoological-energy",
      expectedProjectId: projectId,
      expectedEnvironmentId: environmentId,
      expectedEnvironment: "production",
      requiredBackendVariableNames: ["PUBLIC_VOUCHER_ON_DELIVERY", "NODE_ENV"],
    },
  };
}

function manifestFor(canonicalName) {
  const deploy = {
    healthcheckPath: "/health/ready",
    healthcheckTimeout: 180,
    restartPolicyType: "ON_FAILURE",
    restartPolicyMaxRetries: 3,
    overlapSeconds: 30,
    drainingSeconds: 60,
  };
  if (Object.hasOwn(RAILWAY_CRON_SCHEDULES, canonicalName)) {
    deploy.cronSchedule = RAILWAY_CRON_SCHEDULES[canonicalName];
  }
  if (canonicalName === "redpanda") {
    deploy.requiredMountPath = "/var/lib/redpanda/data";
  }
  if (canonicalName === "synthetic-monitor") {
    deploy.requiredMountPath = "/var/lib/mawall-synthetic";
  }
  return {
    $schema: "https://railway.com/railway.schema.json",
    build: {
      builder: "RAILPACK",
      buildCommand: "pnpm build",
    },
    deploy,
  };
}

function effectiveManifest(fileServiceManifest) {
  return {
    build: structuredClone(fileServiceManifest.build),
    deploy: {
      ...structuredClone(fileServiceManifest.deploy),
      numReplicas: 1,
      multiRegionConfig: { sfo: { numReplicas: 1 } },
    },
  };
}

function deployment({
  id,
  sha,
  createdAt,
  status,
  configFile = null,
  fileServiceManifest = null,
  serviceManifest = null,
  instanceId = null,
}) {
  return {
    id,
    status,
    createdAt,
    canRedeploy: true,
    deploymentStopped: false,
    instances: instanceId
      ? [
          {
            id: instanceId,
            status: status === "SUCCESS" ? "RUNNING" : "REMOVED",
          },
        ]
      : [],
    meta: {
      branch: "main",
      commitHash: sha,
      configFile,
      fileServiceManifest,
      serviceManifest,
      rootDirectory: "/restaurant-os",
      plan: "hobby",
      runtime: "V2",
      buildOnly: false,
    },
  };
}

function platformInstance({ serviceName, serviceId, instanceId }) {
  const latestDeployment = {
    id: uuid(Number.parseInt(serviceId.slice(-4), 16) + 1000),
    status: "SUCCESS",
    createdAt: "2026-08-20T14:00:00.000Z",
    instances: [
      {
        id: uuid(Number.parseInt(serviceId.slice(-4), 16) + 2000),
        status: "RUNNING",
      },
    ],
    meta: {
      serviceManifest: {
        deploy: {
          numReplicas: 1,
          multiRegionConfig: { sfo: { numReplicas: 1 } },
        },
      },
      runtime: "V2",
    },
  };
  return {
    id: instanceId,
    serviceId,
    serviceName,
    source: { repo: null },
    numReplicas: 1,
    activeDeployments: [latestDeployment],
    latestDeployment,
    domains: { customDomains: [], serviceDomains: [] },
  };
}

function volumeNode({ serviceId, id, name, mountPath }) {
  return {
    serviceId,
    mountPath,
    state: "READY",
    sizeMB: 5000,
    currentSizeMB: 100,
    isPendingDeletion: false,
    volume: { id, name },
  };
}

function domain(name, counter) {
  return { id: uuid(counter), domain: name, targetPort: 8080 };
}

function host(value) {
  return value.replace(/[^a-z0-9]+/giu, "-").replace(/^-|-$/gu, "");
}

function uuid(value) {
  return `00000000-0000-4000-8000-${Number(value).toString(16).padStart(12, "0")}`;
}

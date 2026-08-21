import { createHash } from "node:crypto";

import {
  RAILWAY_CRON_SCHEDULES,
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
  RAILWAY_RELEASE_SERVICES,
  canonicalJson,
  railwayRequiredVariableNames,
} from "../../lib/railway-inventory.mjs";

export const CANDIDATE_SHA = "a".repeat(40);
export const CURRENT_SHA = "b".repeat(40);
export const PREVIOUS_SHA = "c".repeat(40);
export const CAPTURED_AT = "2026-08-20T11:30:00.000Z";

export function completeRailwayInventoryV2({
  environment = "production",
  environmentId = uuid(8, 1),
  repositoryHead = CANDIDATE_SHA,
  expectedDeploymentSha = CURRENT_SHA,
  capturedAt = CAPTURED_AT,
} = {}) {
  const capturedAtMs = Date.parse(capturedAt);
  const currentCreatedAt = new Date(capturedAtMs - 90 * 60_000).toISOString();
  const previousCreatedAt = new Date(capturedAtMs - 150 * 60_000).toISOString();
  const redpandaVolume = volume({
    id: uuid(7, 1),
    name: "redpanda-data",
    serviceName: "restaurant-os-kafka",
    mountPath: "/var/lib/redpanda/data",
  });
  const postgresVolume = volume({
    id: uuid(7, 2),
    name: "postgres-data",
    serviceName: "Postgres",
    mountPath: "/var/lib/postgresql/data",
  });
  const redisVolume = volume({
    id: uuid(7, 3),
    name: "redis-data",
    serviceName: "Redis",
    mountPath: "/data",
  });

  const services = Object.fromEntries(
    RAILWAY_RELEASE_SERVICES.map((service, index) => {
      const current = deployment({
        id: uuid(1, index + 1),
        sha: expectedDeploymentSha,
        createdAt: currentCreatedAt,
      });
      const previous = deployment({
        id: uuid(2, index + 1),
        sha: PREVIOUS_SHA,
        createdAt: previousCreatedAt,
      });
      const manifestSha = `sha256:${"d".repeat(64)}`;
      const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[service];
      const cron = Object.hasOwn(RAILWAY_CRON_SCHEDULES, service);
      return [
        service,
        {
          activeDeploymentCount: 1,
          railwayServiceName: definition.railwayName,
          railwayServiceId: uuid(3, index + 1),
          environmentServiceInstanceId: uuid(4, index + 1),
          observationState: "DEPLOYMENT_SUCCESS",
          deploymentStatus: "SUCCESS",
          latestAttempt: {
            deploymentId: current.deploymentId,
            gitSha: current.gitSha,
            status: "SUCCESS",
            createdAt: current.createdAt,
            buildOnly: cron,
          },
          currentDeployment: current,
          previousSuccessfulDeployment: previous,
          source: {
            repository: "LuizDanielOliveira/MaWall",
            branch: "main",
            rootDirectory: "/restaurant-os",
            configFile: definition.configFile,
          },
          runtime: runtime(service, index),
          domains: [],
          volumes: service === "redpanda" ? [redpandaVolume] : [],
          variables: {
            names: [],
            requiredNames: [],
            missingRequiredNames: [],
            valuesPersisted: false,
          },
          manifest: {
            path: definition.manifestPath,
            repositorySha256: manifestSha,
            deployedSha256: manifestSha,
            drift: [],
            effectiveDrift: [],
          },
        },
      ];
    }),
  );

  const platformServices = [
    platformService({
      name: "Postgres",
      serviceId: uuid(5, 1),
      instanceId: uuid(6, 1),
      deploymentId: uuid(9, 1),
      deploymentCreatedAt: currentCreatedAt,
      volumes: [postgresVolume],
    }),
    platformService({
      name: "Redis",
      serviceId: uuid(5, 2),
      instanceId: uuid(6, 2),
      deploymentId: uuid(9, 2),
      deploymentCreatedAt: currentCreatedAt,
      volumes: [redisVolume],
    }),
  ];

  return {
    schemaVersion: 2,
    source: "railway-authenticated-cli-read-only",
    capturedAt,
    repositoryHead,
    expectedDeploymentSha,
    state: "AUTHENTICATED_COMPLETE",
    collection: {
      railwayCliVersion: "5.29.0",
      secretValuesPersisted: false,
      variableProjection: "NAMES_ONLY",
    },
    project: { name: "zoological-energy", id: uuid(8, 2) },
    environment: { name: environment, id: environmentId },
    services,
    platformServices,
    volumes: [postgresVolume, redpandaVolume, redisVolume].sort((left, right) =>
      `${left.serviceName}\0${left.mountPath}\0${left.id}`.localeCompare(
        `${right.serviceName}\0${right.mountPath}\0${right.id}`,
      ),
    ),
    findings: [],
  };
}

export function partialRailwayInventoryV2(options = {}) {
  const inventory = completeRailwayInventoryV2(options);
  for (const service of ["db-backup", "db-backup-watchdog"]) {
    inventory.services[service].observationState = "BUILD_ONLY";
    inventory.services[service].latestAttempt.buildOnly = true;
  }
  inventory.services["synthetic-monitor"] = absentService("synthetic-monitor");
  inventory.state = "AUTHENTICATED_PARTIAL";
  inventory.findings = [
    {
      code: "REQUIRED_SERVICE_ABSENT",
      service: "synthetic-monitor",
      detail: {},
    },
    { code: "SERVICE_BUILD_ONLY", service: "db-backup", detail: {} },
    {
      code: "SERVICE_BUILD_ONLY",
      service: "db-backup-watchdog",
      detail: {},
    },
  ];
  return inventory;
}

export function inventoryBytes(inventory) {
  return Buffer.from(canonicalJson(inventory), "utf8");
}

export function bindManifestToInventory(manifest, inventory, blockers) {
  bindInventoryVariablesToCandidate(manifest, inventory);
  const bytes = inventoryBytes(inventory);
  manifest.railwayInventoryBinding.sha256 = `sha256:${createHash("sha256")
    .update(bytes)
    .digest("hex")}`;
  manifest.railwayInventoryBinding.state = inventory.state;
  if (blockers) manifest.promotion.blockerCodes = [...blockers].sort();
  return bytes;
}

export function bindInventoryVariablesToCandidate(manifest, inventory) {
  const requiredBackendNames = [
    ...new Set([
      ...Object.keys(manifest?.betaProfile ?? {}),
      ...Object.keys(manifest?.runtimePrerequisites ?? {}),
    ]),
  ].sort();
  for (const service of RAILWAY_RELEASE_SERVICES) {
    const requiredNames = railwayRequiredVariableNames(service, {
      candidateProfileNames: requiredBackendNames,
    });
    inventory.services[service].variables.names = [...requiredNames];
    inventory.services[service].variables.requiredNames = [...requiredNames];
    inventory.services[service].variables.missingRequiredNames = [];
  }
  return inventory;
}

function absentService(service) {
  const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[service];
  return {
    activeDeploymentCount: null,
    railwayServiceName: null,
    railwayServiceId: null,
    environmentServiceInstanceId: null,
    observationState: "ABSENT",
    deploymentStatus: null,
    latestAttempt: null,
    currentDeployment: null,
    previousSuccessfulDeployment: null,
    source: {
      repository: null,
      branch: null,
      rootDirectory: null,
      configFile: null,
    },
    runtime: emptyRuntime(),
    domains: [],
    volumes: [],
    variables: {
      names: [],
      requiredNames: [],
      missingRequiredNames: [],
      valuesPersisted: false,
    },
    manifest: {
      path: definition.manifestPath,
      repositorySha256: `sha256:${"d".repeat(64)}`,
      deployedSha256: null,
      drift: [],
      effectiveDrift: [],
    },
  };
}

function deployment({ id, sha, createdAt }) {
  return {
    deploymentId: id,
    gitSha: sha,
    status: "SUCCESS",
    createdAt,
    canRedeploy: true,
  };
}

function runtime(service, index) {
  const cronSchedule = RAILWAY_CRON_SCHEDULES[service] ?? null;
  return {
    plan: "pro",
    runtime: "V2",
    replicas: 1,
    regions: [{ region: "us-west2", replicas: 1 }],
    healthcheckPath: "/health",
    healthcheckTimeout: 30,
    restartPolicyType: "ON_FAILURE",
    restartPolicyMaxRetries: 3,
    overlapSeconds: 0,
    drainingSeconds: 30,
    cronSchedule,
    instances: [
      { id: uuid(0, index + 1), status: cronSchedule ? "EXITED" : "RUNNING" },
    ],
  };
}

function emptyRuntime() {
  return {
    plan: null,
    runtime: null,
    replicas: null,
    regions: [],
    healthcheckPath: null,
    healthcheckTimeout: null,
    restartPolicyType: null,
    restartPolicyMaxRetries: null,
    overlapSeconds: null,
    drainingSeconds: null,
    cronSchedule: null,
    instances: [],
  };
}

function platformService({
  name,
  serviceId,
  instanceId,
  deploymentId,
  deploymentCreatedAt,
  volumes,
}) {
  return {
    activeDeploymentCount: 1,
    railwayServiceName: name,
    railwayServiceId: serviceId,
    environmentServiceInstanceId: instanceId,
    deploymentStatus: "SUCCESS",
    latestDeployment: {
      deploymentId,
      status: "SUCCESS",
      createdAt: deploymentCreatedAt,
    },
    runtime: runtime(null, 50 + Number(serviceId.at(-1))),
    domains: [],
    volumes,
  };
}

function volume({ id, name, serviceName, mountPath, retained = false }) {
  return {
    id,
    name,
    serviceName,
    mountPath,
    state: "READY",
    sizeMB: 1024,
    currentSizeMB: 128,
    pendingDeletion: false,
    retained,
  };
}

function uuid(prefix, index) {
  return `${prefix}0000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

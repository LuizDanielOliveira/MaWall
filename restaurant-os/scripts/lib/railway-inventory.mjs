import { createHash } from "node:crypto";
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

const FULL_SHA = /^[0-9a-f]{40}$/u;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export const RAILWAY_INVENTORY_SCHEMA_VERSION = 2;
// UUIDs sobrevivem a renomes; nomes de exibicao nunca autenticam o projeto.
export const RAILWAY_RELEASE_PROJECT_ID =
  "e479532f-934b-48c4-a03b-e4fb52b685e2";
export const RAILWAY_PRODUCTION_ENVIRONMENT_ID =
  "462e1f50-6a07-4673-8e63-d3251d91eb78";
export const RAILWAY_VERSIONED_INVENTORY_PATH =
  "docs/releases/rel-00-railway-inventory-2026-08-20.json";
export const RAILWAY_INVENTORY_ARTIFACT_DIRECTORY =
  "artifacts/railway-inventory";

export const RAILWAY_RELEASE_SERVICE_DEFINITIONS = Object.freeze({
  api: serviceDefinition({
    railwayName: "intelligent-charm",
    configFile: "/restaurant-os/deploy/railway/api/railway.json",
    manifestPath: "deploy/railway/api/railway.json",
    variables: "backend",
  }),
  "db-backup": serviceDefinition({
    railwayName: "mawall-backup",
    configFile: "/restaurant-os/deploy/railway/db-backup/railway.json",
    manifestPath: "deploy/railway/db-backup/railway.json",
  }),
  "db-backup-watchdog": serviceDefinition({
    railwayName: "db-backup-watchdog",
    configFile: "/restaurant-os/deploy/railway/db-backup-watchdog/railway.json",
    manifestPath: "deploy/railway/db-backup-watchdog/railway.json",
  }),
  "kafka-consumer": serviceDefinition({
    railwayName: "restaurant-os-kafka-consumer",
    configFile: "/restaurant-os/deploy/railway/kafka-consumer/railway.json",
    manifestPath: "deploy/railway/kafka-consumer/railway.json",
    variables: "backend",
  }),
  menu: serviceDefinition({
    railwayName: "storefront",
    configFile: "/restaurant-os/deploy/railway/menu/railway.json",
    manifestPath: "deploy/railway/menu/railway.json",
  }),
  redpanda: serviceDefinition({
    railwayName: "restaurant-os-kafka",
    configFile: "/restaurant-os/deploy/railway/redpanda/railway.json",
    manifestPath: "deploy/railway/redpanda/railway.json",
  }),
  "synthetic-monitor": serviceDefinition({
    railwayName: "synthetic-monitor",
    configFile: "/restaurant-os/deploy/railway/synthetic-monitor/railway.json",
    manifestPath: "deploy/railway/synthetic-monitor/railway.json",
  }),
  web: serviceDefinition({
    railwayName: "MaWall",
    configFile: "/restaurant-os/railway.json",
    manifestPath: "railway.json",
  }),
  worker: serviceDefinition({
    railwayName: "restaurant-os-worker",
    configFile: "/restaurant-os/deploy/railway/worker/railway.json",
    manifestPath: "deploy/railway/worker/railway.json",
    variables: "backend",
  }),
  "worker-analytics": serviceDefinition({
    railwayName: "restaurant-os-worker-analytics",
    configFile: "/restaurant-os/deploy/railway/worker-analytics/railway.json",
    manifestPath: "deploy/railway/worker-analytics/railway.json",
    variables: "backend",
  }),
  "worker-outbound": serviceDefinition({
    railwayName: "restaurant-os-worker-outbound",
    configFile: "/restaurant-os/deploy/railway/worker-outbound/railway.json",
    manifestPath: "deploy/railway/worker-outbound/railway.json",
    variables: "backend",
  }),
});

export const RAILWAY_RELEASE_SERVICES = Object.freeze(
  Object.keys(RAILWAY_RELEASE_SERVICE_DEFINITIONS).sort(),
);

export const RAILWAY_CRON_SCHEDULES = Object.freeze({
  "db-backup": "15 6 * * *",
  "db-backup-watchdog": "45 * * * *",
  "synthetic-monitor": "*/15 * * * *",
});

const COMMON_BACKEND_REQUIRED_VARIABLE_NAMES = Object.freeze([
  "DATABASE_URL",
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
  "MFA_ENCRYPTION_KEY",
  "MFA_ENCRYPTION_KEY_VERSION",
  "NODE_ENV",
  "REDIS_URL",
  "TENANT_GUARD_MODE",
]);

export const RAILWAY_REQUIRED_VARIABLE_NAMES = Object.freeze({
  api: Object.freeze([
    ...COMMON_BACKEND_REQUIRED_VARIABLE_NAMES,
    "CORS_ORIGIN",
    "DATABASE_STORAGE_LIMIT_BYTES",
    "FRONTEND_URL",
    "LOG_PSEUDONYM_KEY",
    "METRICS_ENABLED",
    "METRICS_TOKEN",
    "PUBLIC_STORE_ORIGIN",
    "TRUST_PROXY",
    "VAPID_PRIVATE_KEY",
    "VAPID_PUBLIC_KEY",
    "VAPID_SUBJECT",
  ]),
  "db-backup": Object.freeze([
    "BACKUP_AGE_RECIPIENT",
    "BACKUP_ALERT_WEBHOOK_TOKEN",
    "BACKUP_ALERT_WEBHOOK_URL",
    "BACKUP_ENVIRONMENT",
    "DATABASE_URL",
    "R2_ACCESS_KEY_ID",
    "R2_BUCKET",
    "R2_ENDPOINT",
    "R2_SECRET_ACCESS_KEY",
  ]),
  "db-backup-watchdog": Object.freeze([
    "BACKUP_ALERT_WEBHOOK_TOKEN",
    "BACKUP_ALERT_WEBHOOK_URL",
    "BACKUP_ENVIRONMENT",
    "R2_ACCESS_KEY_ID",
    "R2_BUCKET",
    "R2_ENDPOINT",
    "R2_SECRET_ACCESS_KEY",
  ]),
  "kafka-consumer": Object.freeze([
    ...COMMON_BACKEND_REQUIRED_VARIABLE_NAMES,
    "KAFKA_BROKERS",
    "KAFKA_CONSUMER_CLIENT_ID",
    "KAFKA_CONSUMER_DLQ_TOPIC",
    "KAFKA_CONSUMER_FROM_BEGINNING",
    "KAFKA_CONSUMER_GROUP_ID",
    "KAFKA_CONSUMER_TOPICS",
    "REALTIME_REDIS_ADAPTER_ENABLED",
  ]),
  menu: Object.freeze(["VITE_API_URL"]),
  redpanda: Object.freeze([]),
  "synthetic-monitor": Object.freeze([
    "SYNTHETIC_API_ORIGIN",
    "SYNTHETIC_EFFECTS_ACK",
    "SYNTHETIC_ENVIRONMENT",
    "SYNTHETIC_EXPECTED_STORE_NAME",
    "SYNTHETIC_MONITOR_ENABLED",
    "SYNTHETIC_PRODUCT_ID",
    "SYNTHETIC_PUBLIC_ORIGIN",
    "SYNTHETIC_SANDBOX_PROOF",
    "SYNTHETIC_STORE_SLUG",
    "SYNTHETIC_WATCHDOG_TOKEN",
    "SYNTHETIC_WATCHDOG_URL",
  ]),
  web: Object.freeze([
    "API_PROXY_UPSTREAM",
    "VITE_API_URL",
    "VITE_REALTIME_URL",
  ]),
  worker: COMMON_BACKEND_REQUIRED_VARIABLE_NAMES,
  "worker-analytics": COMMON_BACKEND_REQUIRED_VARIABLE_NAMES,
  "worker-outbound": COMMON_BACKEND_REQUIRED_VARIABLE_NAMES,
});

export function railwayRequiredVariableNames(
  service,
  { candidateProfileNames = [] } = {},
) {
  if (!RAILWAY_RELEASE_SERVICES.includes(service)) {
    throw new Error(`RAILWAY_SERVICE_UNKNOWN:${service}`);
  }
  const names = [...(RAILWAY_REQUIRED_VARIABLE_NAMES[service] ?? [])];
  if (RAILWAY_RELEASE_SERVICE_DEFINITIONS[service]?.variables === "backend") {
    names.push(...candidateProfileNames);
  }
  return normalizeVariableNames(names);
}

const SAFE_DEPLOYMENT_STATUSES = new Set(["SUCCESS", "REMOVED"]);
const EFFECTIVE_DEPLOY_FIELDS = Object.freeze([
  "cronSchedule",
  "drainingSeconds",
  "healthcheckPath",
  "healthcheckTimeout",
  "multiRegionConfig",
  "numReplicas",
  "overlapSeconds",
  "restartPolicyMaxRetries",
  "restartPolicyType",
]);

/**
 * Produz um snapshot por allowlist. Nenhum valor vindo de `variable list`
 * entra no objeto: o chamador entrega somente os nomes previamente projetados.
 */
export function buildRailwayInventory({
  status,
  deploymentsByServiceId = {},
  variableNamesByServiceId = {},
  repositoryManifests,
  repositoryHead,
  expectedDeploymentSha,
  capturedAt,
  railwayCliVersion,
  expectedProject = null,
  expectedProjectId = RAILWAY_RELEASE_PROJECT_ID,
  expectedEnvironment = "production",
  expectedEnvironmentId = expectedEnvironment === "production"
    ? RAILWAY_PRODUCTION_ENVIRONMENT_ID
    : null,
  expectedRepository = "LuizDanielOliveira/MaWall",
  expectedBranch = "main",
  expectedRootDirectory = "/restaurant-os",
  requiredBackendVariableNames = [],
  requiredVariableNamesByService = null,
  retainedVolumeIds = [],
}) {
  requireFullSha(repositoryHead, "repositoryHead");
  requireFullSha(expectedDeploymentSha, "expectedDeploymentSha");
  requireIsoUtc(capturedAt, "capturedAt");
  if (!plainObject(status)) throw new Error("RAILWAY_STATUS_INVALID");
  if (!plainObject(repositoryManifests)) {
    throw new Error("RAILWAY_REPOSITORY_MANIFESTS_INVALID");
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(expectedRepository)) {
    throw new Error("RAILWAY_EXPECTED_REPOSITORY_INVALID");
  }
  if (!/^[A-Za-z0-9._/-]+$/u.test(expectedBranch)) {
    throw new Error("RAILWAY_EXPECTED_BRANCH_INVALID");
  }
  if (!/^\/[A-Za-z0-9._/-]+$/u.test(expectedRootDirectory)) {
    throw new Error("RAILWAY_EXPECTED_ROOT_DIRECTORY_INVALID");
  }

  const environment = assertRailwayInventoryScope(status, {
    expectedProject,
    expectedProjectId,
    expectedEnvironment,
    expectedEnvironmentId,
  });
  const instances = serviceInstances(environment);
  const statusIdentityProblems = statusInstanceIdentityProblems(instances);
  if (statusIdentityProblems.length > 0) {
    throw new Error(
      `RAILWAY_STATUS_IDENTITY_REUSE:${statusIdentityProblems.join("|")}`,
    );
  }
  const volumes = projectVolumes(environment, instances);
  // Volume retido por decisao do dono: existe, nao tem dono e FICA — declarado
  // nominalmente, nunca escondido. A retencao e fail-closed nas duas pontas:
  // id declarado que nao existe (ou que TEM dono) derruba a captura, para que
  // uma declaracao velha nunca sobreviva ao estado real.
  const retainedIds = new Set(
    (Array.isArray(retainedVolumeIds) ? retainedVolumeIds : []).map((id) => {
      const value = String(id ?? "");
      if (!UUID.test(value)) {
        throw new Error("RAILWAY_RETAINED_VOLUME_ID_INVALID");
      }
      return value;
    }),
  );
  for (const volume of volumes) {
    volume.retained = volume.id !== null && retainedIds.has(volume.id);
  }
  for (const id of retainedIds) {
    const match = volumes.find((volume) => volume.id === id);
    if (!match) {
      throw new Error(`RAILWAY_RETAINED_VOLUME_NOT_FOUND:${id}`);
    }
    if (match.serviceId !== null) {
      throw new Error(`RAILWAY_RETAINED_VOLUME_HAS_OWNER:${id}`);
    }
  }
  const findings = [];
  for (const volume of volumes) {
    if (volume.retained) {
      findings.push(
        finding("VOLUME_RETAINED_WITHOUT_OWNER", "platform", {
          name: volume.name,
          volumeId: volume.id,
        }),
      );
    }
  }
  const projectId = safeUuidOrNull(status.id);
  const environmentId = safeUuidOrNull(environment.id);
  if (!projectId) findings.push(finding("PROJECT_ID_MISSING", "project"));
  if (!environmentId) {
    findings.push(finding("ENVIRONMENT_ID_MISSING", "environment"));
  }
  const mappedInstances = new Set();
  const services = {};

  const requiredNamesFor = (service) => {
    const candidate = plainObject(requiredVariableNamesByService)
      ? requiredVariableNamesByService[service]
      : undefined;
    return candidate === undefined
      ? railwayRequiredVariableNames(service, {
          candidateProfileNames: requiredBackendVariableNames,
        })
      : normalizeVariableNames(candidate);
  };

  for (const canonicalName of RAILWAY_RELEASE_SERVICES) {
    const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[canonicalName];
    const instance = selectServiceInstance(
      instances,
      definition,
      canonicalName,
    );
    const repoManifest = repositoryManifests[canonicalName];
    if (!plainObject(repoManifest)) {
      throw new Error(`RAILWAY_REPOSITORY_MANIFEST_MISSING:${canonicalName}`);
    }
    const normalizedRepoManifest =
      normalizeRailwayRepositoryManifest(repoManifest);
    const repoManifestSha256 = digestCanonical(normalizedRepoManifest);

    if (!instance) {
      findings.push(finding("REQUIRED_SERVICE_ABSENT", canonicalName));
      services[canonicalName] = absentService({
        definition,
        repoManifestSha256,
        requiredVariableNames: requiredNamesFor(canonicalName),
      });
      continue;
    }
    mappedInstances.add(instance);

    const serviceId = safeUuidOrNull(instance.serviceId);
    const serviceName = safeRailwayLabel(instance.serviceName);
    const environmentServiceInstanceId = safeUuidOrNull(instance.id);
    if (!serviceId) findings.push(finding("SERVICE_ID_MISSING", canonicalName));
    if (!serviceName) {
      findings.push(finding("SERVICE_NAME_MISSING", canonicalName));
    }
    if (!environmentServiceInstanceId) {
      findings.push(finding("SERVICE_INSTANCE_ID_MISSING", canonicalName));
    }
    const isCronService = Object.hasOwn(RAILWAY_CRON_SCHEDULES, canonicalName);
    const requiresGitSha = canonicalName !== "redpanda";
    const history =
      serviceId && Array.isArray(deploymentsByServiceId[serviceId])
        ? deploymentsByServiceId[serviceId]
        : [];
    const latestAttempt = selectLatestAttempt(instance, history);
    const rawActiveDeployments = activeDeployments(instance);
    const validActiveDeployments = activeSuccessfulDeployments(instance, {
      allowStopped: isCronService,
      requiresGitSha,
    });
    const statusLatestId = safeUuidOrNull(instance.latestDeployment?.id);
    const activeMatchesLatest =
      rawActiveDeployments.length === 0 ||
      (rawActiveDeployments.length === 1 &&
        safeUuidOrNull(rawActiveDeployments[0].id) === statusLatestId);
    const activeDeploymentShapeValid = isCronService
      ? rawActiveDeployments.length <= 1 &&
        rawActiveDeployments.length === validActiveDeployments.length &&
        activeMatchesLatest
      : rawActiveDeployments.length === 1 &&
        validActiveDeployments.length === 1;
    if (!activeDeploymentShapeValid) {
      findings.push(
        finding("ACTIVE_DEPLOYMENT_COUNT_INVALID", canonicalName, {
          count: rawActiveDeployments.length,
        }),
      );
    }
    const current = selectCurrentDeployment(instance, {
      cron: isCronService,
      requiresGitSha,
    });
    const liveMeta = plainObject(current?.meta) ? current.meta : {};
    const liveFileManifest = plainObject(liveMeta.fileServiceManifest)
      ? liveMeta.fileServiceManifest
      : null;
    const manifestDrift = liveFileManifest
      ? objectDiff(normalizedRepoManifest, liveFileManifest)
      : [
          {
            path: "$",
            change: "LIVE_MANIFEST_MISSING",
          },
        ];
    const liveManifestSha256 = liveFileManifest
      ? digestCanonical(liveFileManifest)
      : null;
    if (manifestDrift.length > 0) {
      findings.push(
        finding("MANIFEST_DRIFT", canonicalName, {
          count: manifestDrift.length,
        }),
      );
    }
    const effectiveManifestDrift = effectiveDeployDrift(
      normalizedRepoManifest,
      liveMeta.serviceManifest,
    );
    if (effectiveManifestDrift.length > 0) {
      findings.push(
        finding("EFFECTIVE_MANIFEST_DRIFT", canonicalName, {
          count: effectiveManifestDrift.length,
        }),
      );
    }

    const currentDeployment = deploymentRecordWithHistory(current, history);
    const previousSuccessfulDeployment = previousSuccessfulRecord(
      history,
      currentDeployment,
    );
    const observationState = classifyObservation(current, currentDeployment, {
      cron: isCronService,
    });
    if (canonicalName !== "redpanda") {
      if (!currentDeployment) {
        findings.push(finding("CURRENT_DEPLOYMENT_UNPROVEN", canonicalName));
      } else if (currentDeployment.canRedeploy !== true) {
        findings.push(
          finding("CURRENT_DEPLOYMENT_NOT_REDEPLOYABLE", canonicalName, {
            deploymentId: currentDeployment.deploymentId,
            status: currentDeployment.status,
          }),
        );
      }
      if (!previousSuccessfulDeployment) {
        findings.push(finding("ROLLBACK_DEPLOYMENT_UNPROVEN", canonicalName));
      } else if (previousSuccessfulDeployment.canRedeploy !== true) {
        findings.push(
          finding("ROLLBACK_DEPLOYMENT_NOT_REDEPLOYABLE", canonicalName, {
            deploymentId: previousSuccessfulDeployment.deploymentId,
            status: previousSuccessfulDeployment.status,
          }),
        );
      }
    }
    if (observationState === "BUILD_ONLY") {
      findings.push(finding("SERVICE_BUILD_ONLY", canonicalName));
    }
    if (observationState === "DEPLOYMENT_NOT_SUCCESSFUL") {
      findings.push(finding("DEPLOYMENT_NOT_SUCCESSFUL", canonicalName));
    }
    if (
      latestAttempt?.id !== current?.id &&
      !["SKIPPED", "SUCCESS"].includes(String(latestAttempt?.status ?? ""))
    ) {
      findings.push(
        finding("LATEST_DEPLOYMENT_NOT_SETTLED", canonicalName, {
          status: safeStatusToken(latestAttempt?.status),
        }),
      );
    }
    if (
      latestAttempt?.id !== current?.id &&
      latestAttempt?.meta?.buildOnly === true
    ) {
      findings.push(finding("LATEST_DEPLOYMENT_BUILD_ONLY", canonicalName));
    }
    if (
      currentDeployment?.gitSha &&
      currentDeployment.gitSha !== expectedDeploymentSha
    ) {
      findings.push(
        finding("DEPLOYMENT_SHA_DIVERGES", canonicalName, {
          actualSha: currentDeployment.gitSha,
          expectedSha: expectedDeploymentSha,
        }),
      );
    }

    const requiredVariableNames = requiredNamesFor(canonicalName);
    const variableNames = normalizeVariableNames(
      serviceId ? (variableNamesByServiceId[serviceId] ?? []) : [],
    );
    const missingRequiredNames = requiredVariableNames.filter(
      (name) => !variableNames.includes(name),
    );
    if (missingRequiredNames.length > 0) {
      findings.push(
        finding("REQUIRED_VARIABLE_NAMES_MISSING", canonicalName, {
          names: missingRequiredNames,
        }),
      );
    }

    const attachedVolumes = serviceId
      ? volumes.filter((volume) => volume.serviceId === serviceId)
      : [];
    const expectedMount = text(
      normalizedRepoManifest.deploy?.requiredMountPath,
    );
    if (
      expectedMount &&
      !attachedVolumes.some((volume) => volume.mountPath === expectedMount)
    ) {
      findings.push(
        finding("REQUIRED_VOLUME_MISSING", canonicalName, {
          mountPath: expectedMount,
        }),
      );
    }

    const source = {
      repository: safeRepository(instance.source?.repo),
      branch: safeGitRef(liveMeta.branch),
      rootDirectory: safeAbsolutePath(liveMeta.rootDirectory),
      configFile: safeAbsolutePath(liveMeta.configFile),
    };
    if (source.repository !== expectedRepository) {
      findings.push(
        finding("SOURCE_REPOSITORY_DIVERGES", canonicalName, {
          actual: source.repository,
          expected: expectedRepository,
        }),
      );
    }
    if (source.branch !== expectedBranch) {
      findings.push(
        finding("SOURCE_BRANCH_DIVERGES", canonicalName, {
          actual: source.branch,
          expected: expectedBranch,
        }),
      );
    }
    if (source.rootDirectory !== expectedRootDirectory) {
      findings.push(
        finding("ROOT_DIRECTORY_DIVERGES", canonicalName, {
          actual: source.rootDirectory,
          expected: expectedRootDirectory,
        }),
      );
    }
    if (source.configFile !== definition.configFile) {
      findings.push(
        finding("CONFIG_FILE_DIVERGES", canonicalName, {
          actual: source.configFile,
          expected: definition.configFile,
        }),
      );
    }
    const runtime = runtimeProjection(current, instance);
    if (!runtime.plan) {
      findings.push(finding("RUNTIME_PLAN_MISSING", canonicalName));
    }
    if (!runtime.runtime) {
      findings.push(finding("RUNTIME_ENGINE_MISSING", canonicalName));
    }
    if (!Number.isSafeInteger(runtime.replicas) || runtime.replicas < 1) {
      findings.push(finding("RUNTIME_REPLICAS_INVALID", canonicalName));
    }
    for (const code of railwayRuntimeHealthProblemCodes(runtime, {
      cron: isCronService,
    })) {
      findings.push(finding(code, canonicalName));
    }
    const cronScheduleFinding = railwayCronScheduleFinding(
      canonicalName,
      runtime,
    );
    if (cronScheduleFinding) findings.push(cronScheduleFinding);

    services[canonicalName] = {
      activeDeploymentCount: rawActiveDeployments.length,
      railwayServiceName: serviceName,
      railwayServiceId: serviceId,
      environmentServiceInstanceId,
      observationState,
      deploymentStatus: safeStatusToken(
        currentDeployment?.status ?? latestAttempt?.status,
      ),
      latestAttempt: deploymentAttemptRecord(latestAttempt),
      currentDeployment,
      previousSuccessfulDeployment,
      source,
      runtime,
      domains: domainProjection(instance.domains),
      volumes: attachedVolumes.map(volumeWithoutServiceId),
      variables: {
        names: variableNames,
        requiredNames: requiredVariableNames,
        missingRequiredNames,
        valuesPersisted: false,
      },
      manifest: {
        path: definition.manifestPath,
        repositorySha256: repoManifestSha256,
        deployedSha256: liveManifestSha256,
        drift: manifestDrift,
        effectiveDrift: effectiveManifestDrift,
      },
    };
  }

  const platformServices = instances
    .filter((instance) => !mappedInstances.has(instance))
    .map((instance) => platformServiceProjection(instance, volumes))
    .sort(compareBy("railwayServiceName", "railwayServiceId"));
  validatePlatformAuthority(platformServices, findings, {
    codePrefix: "POSTGRES",
    namePattern: /^postgres(?:-|$)/iu,
    requiredMountPath: "/var/lib/postgresql/data",
  });
  validatePlatformAuthority(platformServices, findings, {
    codePrefix: "REDIS",
    namePattern: /^redis(?:-|$)/iu,
    requiredMountPath: "/data",
  });

  findings.sort(compareFindings);
  const state =
    findings.length === 0 ? "AUTHENTICATED_COMPLETE" : "AUTHENTICATED_PARTIAL";
  const inventory = {
    schemaVersion: RAILWAY_INVENTORY_SCHEMA_VERSION,
    source: "railway-authenticated-cli-read-only",
    capturedAt,
    repositoryHead,
    expectedDeploymentSha,
    state,
    collection: {
      railwayCliVersion: safeCliVersion(railwayCliVersion),
      secretValuesPersisted: false,
      variableProjection: "NAMES_ONLY",
    },
    project: {
      name: safeRailwayLabel(status.name),
      id: projectId,
    },
    environment: {
      name: safeRailwayLabel(environment.name),
      id: environmentId,
    },
    services,
    platformServices,
    volumes: volumes.map(volumeWithoutServiceId),
    findings,
  };
  const identityProblems = railwayInventoryIdentityProblems(inventory);
  if (identityProblems.length > 0) {
    throw new Error(
      `RAILWAY_INVENTORY_IDENTITY_REUSE:${identityProblems.join("|")}`,
    );
  }
  assertSanitizedRailwayInventory(inventory);
  return inventory;
}

/**
 * Recebe o JSON bruto da CLI, mas devolve apenas nomes. Valores literais,
 * referencias resolvidas e secrets nunca atravessam este boundary.
 */
export function variableNamesFromRailwayJson(raw) {
  let parsed;
  try {
    parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
  } catch {
    throw new Error("RAILWAY_VARIABLE_JSON_INVALID");
  }
  if (!plainObject(parsed)) throw new Error("RAILWAY_VARIABLE_JSON_INVALID");
  return normalizeVariableNames(Object.keys(parsed));
}

export function railwayReleaseServiceIds(
  status,
  { expectedEnvironment = "production" } = {},
) {
  const environment = selectEnvironment(status, expectedEnvironment);
  const instances = serviceInstances(environment);
  return Object.fromEntries(
    RAILWAY_RELEASE_SERVICES.map((canonicalName) => {
      const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[canonicalName];
      const instance = selectServiceInstance(
        instances,
        definition,
        canonicalName,
      );
      return [canonicalName, safeUuidOrNull(instance?.serviceId)];
    }),
  );
}

export function resolveConfinedProjectPath(projectRoot, value) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error("RAILWAY_INVENTORY_PATH_INVALID");
  }
  const root = resolve(projectRoot);
  const target = resolve(root, value);
  const relativePath = relative(root, target);
  const exactPrefix = `${root}${sep}`;
  if (
    relativePath === "" ||
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath) ||
    !target.startsWith(exactPrefix)
  ) {
    throw new Error("RAILWAY_INVENTORY_PATH_OUTSIDE_PROJECT");
  }
  return {
    target,
    relativePath: relativePath.split(sep).join("/"),
  };
}

export async function assertPhysicalProjectConfinement(
  projectRoot,
  value,
  { allowMissing = true } = {},
) {
  const resolved = resolveConfinedProjectPath(projectRoot, value);
  const root = resolve(projectRoot);
  let rootStats;
  try {
    rootStats = await lstat(root);
  } catch {
    throw new Error("RAILWAY_INVENTORY_PROJECT_ROOT_INVALID");
  }
  if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) {
    throw new Error("RAILWAY_INVENTORY_PROJECT_ROOT_REPARSE_POINT");
  }
  const physicalRoot = await realpath(root);
  const components = relative(root, resolved.target).split(sep);
  let cursor = root;

  for (let index = 0; index < components.length; index += 1) {
    cursor = resolve(cursor, components[index]);
    let stats;
    try {
      stats = await lstat(cursor);
    } catch (error) {
      if (error?.code === "ENOENT" && allowMissing) return resolved;
      if (error?.code === "ENOENT") {
        throw new Error("RAILWAY_INVENTORY_PHYSICAL_PATH_MISSING");
      }
      throw new Error("RAILWAY_INVENTORY_PHYSICAL_PATH_INVALID");
    }
    if (stats.isSymbolicLink()) {
      throw new Error("RAILWAY_INVENTORY_PATH_REPARSE_POINT");
    }
    if (index < components.length - 1 && !stats.isDirectory()) {
      throw new Error("RAILWAY_INVENTORY_PATH_COMPONENT_INVALID");
    }
    const physicalCursor = await realpath(cursor);
    if (!isConfinedPath(physicalRoot, physicalCursor)) {
      throw new Error("RAILWAY_INVENTORY_PATH_PHYSICALLY_OUTSIDE_PROJECT");
    }
  }
  return resolved;
}

export function classifyRailwayInventoryOutput(projectRoot, value) {
  const resolved = resolveConfinedProjectPath(projectRoot, value);
  if (resolved.relativePath === RAILWAY_VERSIONED_INVENTORY_PATH) {
    return { ...resolved, kind: "VERSIONED" };
  }
  const artifactPrefix = `${RAILWAY_INVENTORY_ARTIFACT_DIRECTORY}/`;
  if (
    resolved.relativePath.startsWith(artifactPrefix) &&
    resolved.relativePath.length > artifactPrefix.length &&
    resolved.relativePath.endsWith(".json")
  ) {
    return { ...resolved, kind: "ARTIFACT" };
  }
  throw new Error("RAILWAY_INVENTORY_OUTPUT_NOT_ALLOWED");
}

export function authorizeRailwayInventoryOutput(
  projectRoot,
  value,
  { replace = false, replaceVersioned = false, targetExists = false } = {},
) {
  const output = classifyRailwayInventoryOutput(projectRoot, value);
  if (output.kind === "VERSIONED") {
    if (!replaceVersioned) {
      throw new Error("RAILWAY_INVENTORY_VERSIONED_WRITE_NOT_AUTHORIZED");
    }
    return output;
  }
  if (replaceVersioned) {
    throw new Error("RAILWAY_INVENTORY_VERSIONED_TARGET_INVALID");
  }
  if (targetExists && !replace) {
    throw new Error("RAILWAY_INVENTORY_OUTPUT_EXISTS");
  }
  return output;
}

export function assertSanitizedRailwayInventory(inventory) {
  if (!plainObject(inventory)) throw new Error("RAILWAY_INVENTORY_INVALID");
  if (inventory.collection?.secretValuesPersisted !== false) {
    throw new Error("RAILWAY_INVENTORY_SECRET_POLICY_INVALID");
  }
  if (inventory.collection?.variableProjection !== "NAMES_ONLY") {
    throw new Error("RAILWAY_INVENTORY_VARIABLE_POLICY_INVALID");
  }
  for (const [service, record] of Object.entries(inventory.services ?? {})) {
    const variables = record?.variables;
    if (!plainObject(variables)) {
      throw new Error(`RAILWAY_INVENTORY_VARIABLES_INVALID:${service}`);
    }
    const exact = Object.keys(variables).sort().join(",");
    if (exact !== "missingRequiredNames,names,requiredNames,valuesPersisted") {
      throw new Error(`RAILWAY_INVENTORY_VARIABLE_FIELDS_INVALID:${service}`);
    }
    if (variables.valuesPersisted !== false) {
      throw new Error(`RAILWAY_INVENTORY_SECRET_POLICY_INVALID:${service}`);
    }
    for (const name of [
      ...(variables.names ?? []),
      ...(variables.requiredNames ?? []),
      ...(variables.missingRequiredNames ?? []),
    ]) {
      if (!/^[A-Z][A-Z0-9_]*$/u.test(name)) {
        throw new Error(`RAILWAY_INVENTORY_VARIABLE_NAME_INVALID:${service}`);
      }
    }
    for (const driftName of ["drift", "effectiveDrift"]) {
      const drift = record?.manifest?.[driftName];
      if (!Array.isArray(drift)) {
        throw new Error(`RAILWAY_INVENTORY_MANIFEST_DRIFT_INVALID:${service}`);
      }
      for (const entry of drift) {
        if (
          !plainObject(entry) ||
          Object.keys(entry).sort().join(",") !== "change,path" ||
          typeof entry.path !== "string" ||
          ![
            "FIELD_MISSING",
            "LIVE_MANIFEST_MISSING",
            "UNEXPECTED_FIELD",
            "VALUE_CHANGED",
          ].includes(entry.change)
        ) {
          throw new Error(
            `RAILWAY_INVENTORY_MANIFEST_DRIFT_INVALID:${service}`,
          );
        }
      }
    }
  }
  const sensitiveProblems = railwayInventorySensitiveContentProblems(inventory);
  if (sensitiveProblems.length > 0) {
    throw new Error(
      `RAILWAY_INVENTORY_SENSITIVE_CONTENT:${sensitiveProblems[0]}`,
    );
  }
  return inventory;
}

export function railwayInventorySensitiveContentProblems(inventory) {
  const problems = [];
  const walk = (value, path) => {
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`));
      return;
    }
    if (plainObject(value)) {
      for (const [key, item] of Object.entries(value)) {
        walk(item, `${path}.${key}`);
      }
      return;
    }
    if (typeof value !== "string") return;
    if (
      /^[A-Z][A-Z0-9_]*$/u.test(value) &&
      /(?:\.variables\.(?:names|requiredNames|missingRequiredNames)|\.detail\.names)\[\d+\]$/u.test(
        path,
      )
    ) {
      if (!/^[A-Z][A-Z0-9_]*$/u.test(value)) problems.push(path);
      return;
    }
    if (/\p{Cc}/u.test(value) || sensitiveInventoryText(value)) {
      problems.push(path);
    }
  };
  walk(inventory, "$inventory");
  return [...new Set(problems)].sort();
}

export function canonicalJson(value) {
  return `${JSON.stringify(sortRecursively(value), null, 2)}\n`;
}

export function digestCanonical(value) {
  return `sha256:${createHash("sha256").update(canonicalJson(value)).digest("hex")}`;
}

/**
 * A Railway inclui `$schema` apenas como metadado editorial. O fingerprint do
 * manifesto versionado e do manifesto observado usa exatamente a mesma
 * projecao sem esse campo, com chaves recursivamente canonicas.
 */
export function normalizeRailwayRepositoryManifest(manifest) {
  if (!plainObject(manifest)) {
    throw new Error("RAILWAY_REPOSITORY_MANIFEST_INVALID");
  }
  const clone = structuredClone(manifest);
  delete clone.$schema;
  return clone;
}

/**
 * Registry global das identidades Railway. Toda identidade fica disjunta entre
 * projeto, ambiente, servicos, instancias, deployments, volumes, dominios e
 * runtime; ha somente duas projecoes deliberadas: latest=current no mesmo
 * servico e um volume global espelhado em exatamente um owner aninhado.
 */
export function railwayInventoryIdentityProblems(inventory) {
  if (!plainObject(inventory)) return [];
  const problems = [];
  const identities = new Map();
  const register = (candidate, occurrence) => {
    const id = String(candidate ?? "");
    if (!UUID.test(id)) return;
    const occurrences = identities.get(id) ?? [];
    occurrences.push(occurrence);
    identities.set(id, occurrences);
  };
  register(inventory.project?.id, {
    kind: "projectId",
    label: "project.id",
  });
  register(inventory.environment?.id, {
    kind: "environmentId",
    label: "environment.id",
  });

  const owners = [];
  if (plainObject(inventory.services)) {
    for (const [service, record] of Object.entries(inventory.services)) {
      if (plainObject(record)) {
        owners.push({
          owner: `services.${service}`,
          role: "canonical",
          record,
        });
      }
    }
  }
  if (Array.isArray(inventory.platformServices)) {
    for (const [index, record] of inventory.platformServices.entries()) {
      if (plainObject(record)) {
        owners.push({
          owner: `platformServices[${index}]`,
          role: "platform",
          record,
        });
      }
    }
  }
  for (const { owner, role, record } of owners) {
    register(record.railwayServiceId, {
      kind: "railwayServiceId",
      label: `${owner}.railwayServiceId`,
      owner,
      role,
    });
    register(record.environmentServiceInstanceId, {
      kind: "environmentServiceInstanceId",
      label: `${owner}.environmentServiceInstanceId`,
      owner,
      role,
    });
    const slots =
      role === "canonical"
        ? [
            ["latestAttempt", record.latestAttempt],
            ["currentDeployment", record.currentDeployment],
            [
              "previousSuccessfulDeployment",
              record.previousSuccessfulDeployment,
            ],
          ]
        : [["latestDeployment", record.latestDeployment]];
    for (const [slot, deployment] of slots) {
      register(deployment?.deploymentId, {
        kind: "deploymentId",
        label: `${owner}.${slot}.deploymentId`,
        owner,
        role,
        slot,
      });
    }
    for (const [index, volume] of (Array.isArray(record.volumes)
      ? record.volumes
      : []
    ).entries()) {
      register(volume?.id, {
        kind: "volumeNestedId",
        label: `${owner}.volumes[${index}].id`,
        owner,
        role,
      });
    }
    for (const [index, domain] of (Array.isArray(record.domains)
      ? record.domains
      : []
    ).entries()) {
      register(domain?.id, {
        kind: "domainId",
        label: `${owner}.domains[${index}].id`,
        owner,
        role,
      });
    }
    for (const [index, instance] of (Array.isArray(record.runtime?.instances)
      ? record.runtime.instances
      : []
    ).entries()) {
      register(instance?.id, {
        kind: "runtimeInstanceId",
        label: `${owner}.runtime.instances[${index}].id`,
        owner,
        role,
      });
    }
  }
  for (const [index, volume] of (Array.isArray(inventory.volumes)
    ? inventory.volumes
    : []
  ).entries()) {
    register(volume?.id, {
      kind: "volumeGlobalId",
      label: `volumes[${index}].id`,
      role: "global",
    });
  }

  for (const [id, occurrences] of identities) {
    if (occurrences.length === 1) continue;
    const volumeOccurrences = occurrences.filter((entry) =>
      ["volumeGlobalId", "volumeNestedId"].includes(entry.kind),
    );
    if (volumeOccurrences.length > 0) {
      if (
        volumeOccurrences.length === occurrences.length &&
        volumeOccurrences.length === 2 &&
        volumeOccurrences.filter((entry) => entry.kind === "volumeGlobalId")
          .length === 1 &&
        volumeOccurrences.filter((entry) => entry.kind === "volumeNestedId")
          .length === 1
      ) {
        continue;
      }
      problems.push(
        `volumeId ${id} exige uma ocorrencia global e exatamente um owner aninhado; encontrado ${occurrences.map((entry) => entry.label).join(", ")}`,
      );
      continue;
    }
    if (
      occurrences.length === 2 &&
      occurrences.every((entry) => entry.kind === "deploymentId") &&
      sameServiceCurrentAttempt(occurrences[0], occurrences[1])
    ) {
      continue;
    }
    const kinds = new Set(occurrences.map((entry) => entry.kind));
    const prefix =
      kinds.size === 1
        ? `${occurrences[0].kind} ${id} reutilizado`
        : `identidade ${id} reutilizada`;
    problems.push(
      `${prefix} entre ${occurrences.map((entry) => entry.label).join(", ")}`,
    );
  }
  return problems;
}

export function objectDiff(expected, actual, path = "$", output = []) {
  if (Object.is(expected, actual)) return output;
  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (canonicalJson(expected) !== canonicalJson(actual)) {
      output.push({ path, change: "VALUE_CHANGED" });
    }
    return output;
  }
  if (!plainObject(expected) || !plainObject(actual)) {
    output.push({
      path,
      change:
        expected === undefined
          ? "UNEXPECTED_FIELD"
          : actual === undefined
            ? "FIELD_MISSING"
            : "VALUE_CHANGED",
    });
    return output;
  }
  const keys = [
    ...new Set([...Object.keys(expected), ...Object.keys(actual)]),
  ].sort();
  for (const key of keys) {
    objectDiff(expected[key], actual[key], `${path}.${key}`, output);
  }
  return output;
}

function effectiveDeployDrift(repositoryManifest, liveServiceManifest) {
  const expectedDeploy = plainObject(repositoryManifest?.deploy)
    ? repositoryManifest.deploy
    : {};
  const actualDeploy = plainObject(liveServiceManifest?.deploy)
    ? liveServiceManifest.deploy
    : {};
  const output = [];
  for (const key of EFFECTIVE_DEPLOY_FIELDS) {
    if (!Object.hasOwn(expectedDeploy, key)) continue;
    objectDiff(
      expectedDeploy[key],
      actualDeploy[key],
      `$.deploy.${key}`,
      output,
    );
  }
  return output;
}

function serviceDefinition({
  railwayName,
  configFile,
  manifestPath,
  variables = null,
}) {
  return Object.freeze({ railwayName, configFile, manifestPath, variables });
}

/** Valida o escopo antes de ler variaveis ou deployments de qualquer servico. */
export function assertRailwayInventoryScope(
  status,
  {
    expectedProject = null,
    expectedProjectId,
    expectedEnvironment,
    expectedEnvironmentId,
  },
) {
  if (!UUID.test(expectedProjectId ?? "")) {
    throw new Error("RAILWAY_EXPECTED_PROJECT_ID_INVALID");
  }
  if (!UUID.test(expectedEnvironmentId ?? "")) {
    throw new Error("RAILWAY_EXPECTED_ENVIRONMENT_ID_INVALID");
  }
  if (status?.id !== expectedProjectId) {
    throw new Error("RAILWAY_PROJECT_ID_MISMATCH");
  }
  if (!safeRailwayLabel(status.name)) {
    throw new Error("RAILWAY_PROJECT_NAME_INVALID");
  }
  if (expectedProject !== null) {
    if (!safeRailwayLabel(expectedProject)) {
      throw new Error("RAILWAY_EXPECTED_PROJECT_NAME_INVALID");
    }
    if (status.name !== expectedProject) {
      throw new Error("RAILWAY_PROJECT_MISMATCH");
    }
  }
  if (!safeRailwayLabel(expectedEnvironment)) {
    throw new Error("RAILWAY_EXPECTED_ENVIRONMENT_NAME_INVALID");
  }
  const environment = selectEnvironment(status, expectedEnvironment);
  if (environment.id !== expectedEnvironmentId) {
    throw new Error("RAILWAY_ENVIRONMENT_ID_MISMATCH");
  }
  return environment;
}

function selectEnvironment(status, expectedEnvironment) {
  const edges = status.environments?.edges;
  if (!Array.isArray(edges)) throw new Error("RAILWAY_ENVIRONMENTS_INVALID");
  const matches = edges
    .map((edge) => edge?.node)
    .filter((node) => node?.name === expectedEnvironment);
  if (matches.length !== 1) throw new Error("RAILWAY_ENVIRONMENT_AMBIGUOUS");
  return matches[0];
}

function serviceInstances(environment) {
  const edges = environment.serviceInstances?.edges;
  if (!Array.isArray(edges))
    throw new Error("RAILWAY_SERVICE_INSTANCES_INVALID");
  return edges
    .map((edge) => edge?.node)
    .filter(plainObject)
    .sort(compareBy("serviceName", "serviceId"));
}

function selectServiceInstance(instances, definition, canonicalName) {
  const byConfig = instances.filter(
    (instance) =>
      instance.latestDeployment?.meta?.configFile === definition.configFile,
  );
  const byName = instances.filter(
    (instance) => instance.serviceName === definition.railwayName,
  );
  const candidates = new Map();
  for (const instance of [...byConfig, ...byName]) {
    const instanceId = safeUuidOrNull(instance.id);
    const serviceId = safeUuidOrNull(instance.serviceId);
    const identity = instanceId
      ? `instance:${instanceId}`
      : serviceId
        ? `service:${serviceId}`
        : instance;
    if (!candidates.has(identity)) candidates.set(identity, instance);
  }
  if (candidates.size > 1) {
    throw new Error(`RAILWAY_SERVICE_MAPPING_AMBIGUOUS:${canonicalName}`);
  }
  return candidates.values().next().value ?? null;
}

function projectVolumes(environment, instances) {
  const serviceNames = new Map(
    instances.map((instance) => [instance.serviceId, instance.serviceName]),
  );
  const edges = environment.volumeInstances?.edges;
  if (!Array.isArray(edges)) return [];
  return edges
    .map((edge) => edge?.node)
    .filter(plainObject)
    .map((node) => ({
      id: safeUuidOrNull(node.volume?.id),
      name: safeRailwayLabel(node.volume?.name),
      serviceId: safeUuidOrNull(node.serviceId),
      serviceName: safeRailwayLabel(serviceNames.get(node.serviceId)),
      mountPath: safeAbsolutePath(node.mountPath),
      state: safeStatusToken(node.state),
      sizeMB: safeNumberOrNull(node.sizeMB),
      currentSizeMB: safeNumberOrNull(node.currentSizeMB),
      pendingDeletion: node.isPendingDeletion === true,
    }))
    .sort(compareBy("serviceName", "mountPath", "id"));
}

function absentService({
  definition,
  repoManifestSha256,
  requiredVariableNames,
}) {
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
      requiredNames: normalizeVariableNames(requiredVariableNames),
      missingRequiredNames: normalizeVariableNames(requiredVariableNames),
      valuesPersisted: false,
    },
    manifest: {
      path: definition.manifestPath,
      repositorySha256: repoManifestSha256,
      deployedSha256: null,
      drift: [],
      effectiveDrift: [],
    },
  };
}

function activeDeployments(instance) {
  return Array.isArray(instance.activeDeployments)
    ? instance.activeDeployments
        .filter(plainObject)
        .sort((left, right) =>
          String(right?.createdAt ?? "").localeCompare(
            String(left?.createdAt ?? ""),
          ),
        )
    : [];
}

function activeSuccessfulDeployments(
  instance,
  { allowStopped = false, requiresGitSha = true } = {},
) {
  return activeDeployments(instance).filter(
    (deployment) =>
      deployment.status === "SUCCESS" &&
      (allowStopped || deployment.deploymentStopped !== true) &&
      (!requiresGitSha ||
        FULL_SHA.test(String(deployment.meta?.commitHash ?? ""))),
  );
}

function selectCurrentDeployment(
  instance,
  { cron = false, requiresGitSha = true } = {},
) {
  if (cron) {
    const active = activeSuccessfulDeployments(instance, {
      allowStopped: true,
      requiresGitSha,
    });
    if (active.length === 1) {
      const statusLatest = plainObject(instance.latestDeployment)
        ? instance.latestDeployment
        : null;
      if (statusLatest?.id !== active[0].id) return active[0];
      return {
        ...active[0],
        ...statusLatest,
        meta: { ...(active[0].meta ?? {}), ...(statusLatest.meta ?? {}) },
      };
    }
    const latest = plainObject(instance.latestDeployment)
      ? instance.latestDeployment
      : null;
    const idleLatestIsValid =
      activeDeployments(instance).length === 0 &&
      latest?.status === "SUCCESS" &&
      latest?.deploymentStopped === true &&
      latest?.meta?.buildOnly === true &&
      (!requiresGitSha ||
        FULL_SHA.test(String(latest?.meta?.commitHash ?? "")));
    return idleLatestIsValid ? latest : null;
  }
  const active = activeSuccessfulDeployments(instance, { requiresGitSha });
  if (active.length !== 1) return null;
  const current = active[0];
  const statusLatest = plainObject(instance.latestDeployment)
    ? instance.latestDeployment
    : null;
  if (statusLatest?.id !== current.id) return current;
  return {
    ...current,
    ...statusLatest,
    meta: { ...(current.meta ?? {}), ...(statusLatest.meta ?? {}) },
  };
}

function selectLatestAttempt(instance, history) {
  const newestHistory = Array.isArray(history)
    ? [...history]
        .filter(
          (deployment) =>
            plainObject(deployment) && safeIsoOrNull(deployment.createdAt),
        )
        .sort((left, right) =>
          String(right.createdAt).localeCompare(String(left.createdAt)),
        )[0]
    : null;
  const statusLatest = plainObject(instance.latestDeployment)
    ? instance.latestDeployment
    : null;
  if (!newestHistory) return statusLatest;
  if (newestHistory.id !== statusLatest?.id) return newestHistory;
  return { ...newestHistory, ...statusLatest, meta: statusLatest.meta };
}

function classifyObservation(
  current,
  currentDeployment,
  { cron = false } = {},
) {
  if (!currentDeployment) return "NO_GIT_DEPLOYMENT";
  if (
    (!cron && current?.meta?.buildOnly === true) ||
    (!cron && current?.deploymentStopped === true)
  ) {
    return "BUILD_ONLY";
  }
  return currentDeployment.status === "SUCCESS"
    ? "DEPLOYMENT_SUCCESS"
    : "DEPLOYMENT_NOT_SUCCESSFUL";
}

function deploymentAttemptRecord(deployment) {
  if (!plainObject(deployment)) return null;
  return {
    deploymentId: safeUuidOrNull(deployment.id),
    gitSha: FULL_SHA.test(String(deployment.meta?.commitHash ?? ""))
      ? deployment.meta.commitHash
      : null,
    status: safeStatusToken(deployment.status),
    createdAt: safeIsoOrNull(deployment.createdAt),
    buildOnly: deployment.meta?.buildOnly === true,
  };
}

function deploymentRecord(deployment) {
  if (!plainObject(deployment)) return null;
  const deploymentId = safeUuidOrNull(deployment.id);
  const gitSha = FULL_SHA.test(String(deployment.meta?.commitHash ?? ""))
    ? deployment.meta.commitHash
    : null;
  const createdAt = safeIsoOrNull(deployment.createdAt);
  if (!deploymentId || !gitSha || !createdAt) return null;
  return {
    deploymentId,
    gitSha,
    status: safeStatusToken(deployment.status),
    createdAt,
    canRedeploy:
      typeof deployment.canRedeploy === "boolean"
        ? deployment.canRedeploy
        : null,
  };
}

function deploymentRecordWithHistory(deployment, history) {
  const current = deploymentRecord(deployment);
  if (!current || current.canRedeploy !== null) return current;
  const historical = Array.isArray(history)
    ? history.find((entry) => entry?.id === current.deploymentId)
    : null;
  const historicalCanRedeploy = historical?.canRedeploy;
  return typeof historicalCanRedeploy === "boolean"
    ? { ...current, canRedeploy: historicalCanRedeploy }
    : current;
}

function previousSuccessfulRecord(history, currentDeployment) {
  if (!currentDeployment?.deploymentId || !currentDeployment.createdAt) {
    return null;
  }
  const currentCreatedAt = Date.parse(currentDeployment.createdAt);
  const newestFirst = [...history].sort((left, right) =>
    String(right?.createdAt ?? "").localeCompare(String(left?.createdAt ?? "")),
  );
  for (const entry of newestFirst) {
    if (!plainObject(entry) || entry.id === currentDeployment.deploymentId) {
      continue;
    }
    if (!SAFE_DEPLOYMENT_STATUSES.has(String(entry.status ?? ""))) continue;
    const record = deploymentRecord(entry);
    if (record && Date.parse(record.createdAt) < currentCreatedAt)
      return record;
  }
  return null;
}

function runtimeProjection(latest, instance) {
  if (!plainObject(latest)) return emptyRuntime();
  const deploy = plainObject(latest.meta?.serviceManifest?.deploy)
    ? latest.meta.serviceManifest.deploy
    : {};
  const regionConfig = plainObject(deploy.multiRegionConfig)
    ? deploy.multiRegionConfig
    : {};
  return {
    plan: safeRuntimeToken(latest.meta?.plan),
    runtime: safeRuntimeToken(latest.meta?.runtime),
    replicas: safeIntegerOrNull(deploy.numReplicas ?? instance.numReplicas),
    regions: Object.entries(regionConfig)
      .map(([region, value]) => ({
        region,
        replicas: safeIntegerOrNull(value?.numReplicas),
      }))
      .sort(compareBy("region")),
    healthcheckPath: safeAbsolutePath(deploy.healthcheckPath),
    healthcheckTimeout: safeIntegerOrNull(deploy.healthcheckTimeout),
    restartPolicyType: safeStatusToken(deploy.restartPolicyType),
    restartPolicyMaxRetries: safeIntegerOrNull(deploy.restartPolicyMaxRetries),
    overlapSeconds: safeIntegerOrNull(deploy.overlapSeconds),
    drainingSeconds: safeIntegerOrNull(deploy.drainingSeconds),
    cronSchedule: safeCron(deploy.cronSchedule),
    instances: Array.isArray(latest.instances)
      ? latest.instances
          .map((entry) => ({
            id: safeUuidOrNull(entry?.id),
            status: safeStatusToken(entry?.status),
          }))
          .sort(compareBy("id", "status"))
      : [],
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

export function railwayRuntimeHealthProblemCodes(
  runtime,
  { cron = false } = {},
) {
  const instances = Array.isArray(runtime?.instances) ? runtime.instances : [];
  const allowedStatuses = cron
    ? new Set(["EXITED", "REMOVED", "RUNNING"])
    : new Set(["REMOVED", "RUNNING"]);
  const unhealthy = instances.some(
    (instance) => !instance?.id || !allowedStatuses.has(instance?.status),
  );
  const duplicateIds =
    new Set(instances.map((instance) => instance?.id).filter(Boolean)).size !==
    instances.length;
  const output = [];
  if (unhealthy || duplicateIds) output.push("RUNTIME_INSTANCE_UNHEALTHY");
  const expected = runtime?.replicas;
  const regions = Array.isArray(runtime?.regions) ? runtime.regions : [];
  const regionalReplicas = regions.reduce(
    (total, region) =>
      total + (Number.isSafeInteger(region?.replicas) ? region.replicas : 0),
    0,
  );
  const regionMismatch = regions.length > 0 && regionalReplicas !== expected;
  const servingCount = instances.filter(
    (instance) => instance?.status === "RUNNING",
  ).length;
  const invalidCount = cron
    ? instances.length === 0 || ![0, expected].includes(servingCount)
    : servingCount !== expected;
  if (
    !Number.isSafeInteger(expected) ||
    expected < 1 ||
    regionMismatch ||
    invalidCount
  ) {
    output.push("RUNTIME_INSTANCE_COUNT_INVALID");
  }
  return output;
}

export function railwayCronScheduleFinding(canonicalName, runtime) {
  const expected = RAILWAY_CRON_SCHEDULES[canonicalName] ?? null;
  const actual = runtime?.cronSchedule ?? null;
  return actual === expected
    ? null
    : finding("CRON_SCHEDULE_INVALID", canonicalName, { actual, expected });
}

function domainProjection(domains) {
  const records = [];
  for (const [kind, values] of [
    ["CUSTOM", domains?.customDomains],
    ["RAILWAY", domains?.serviceDomains],
  ]) {
    if (!Array.isArray(values)) continue;
    for (const value of values) {
      records.push({
        kind,
        id: safeUuidOrNull(value?.id),
        domain: safeHostnameOrNull(value?.domain),
        targetPort: safeIntegerOrNull(value?.targetPort),
      });
    }
  }
  return records.sort(compareBy("kind", "domain", "id"));
}

function platformServiceProjection(instance, volumes) {
  const latest = plainObject(instance.latestDeployment)
    ? instance.latestDeployment
    : null;
  const rawActive = activeDeployments(instance);
  const validActive = activeSuccessfulDeployments(instance, {
    requiresGitSha: false,
  });
  const activeCurrent =
    rawActive.length === 1 && validActive.length === 1 ? validActive[0] : null;
  const authoritativeLatest = activeCurrent?.id === latest?.id ? latest : null;
  return {
    activeDeploymentCount: rawActive.length,
    railwayServiceName: safeRailwayLabel(instance.serviceName),
    railwayServiceId: safeUuidOrNull(instance.serviceId),
    environmentServiceInstanceId: safeUuidOrNull(instance.id),
    deploymentStatus: safeStatusToken(authoritativeLatest?.status),
    latestDeployment: platformDeploymentRecord(authoritativeLatest),
    runtime: runtimeProjection(authoritativeLatest, instance),
    domains: domainProjection(instance.domains),
    volumes: volumes
      .filter((volume) => volume.serviceId === instance.serviceId)
      .map(volumeWithoutServiceId),
  };
}

function platformDeploymentRecord(deployment) {
  if (!plainObject(deployment)) return null;
  return {
    deploymentId: safeUuidOrNull(deployment.id),
    status: safeStatusToken(deployment.status),
    createdAt: safeIsoOrNull(deployment.createdAt),
  };
}

function validatePlatformAuthority(platformServices, findings, options) {
  const authorityFinding = railwayPlatformAuthorityFinding(
    platformServices,
    options,
  );
  if (authorityFinding) findings.push(authorityFinding);
}

export function railwayPlatformAuthorityFinding(
  platformServices,
  { codePrefix, namePattern, requiredMountPath },
) {
  const matches = platformServices.filter((service) =>
    namePattern.test(service?.railwayServiceName ?? ""),
  );
  if (matches.length !== 1) {
    return finding(`${codePrefix}_AUTHORITY_AMBIGUOUS`, "platform", {
      serviceIds: matches.map((service) => service?.railwayServiceId ?? null),
    });
  }

  const authority = matches[0];
  const missing = new Set();
  if (!authority.railwayServiceId) missing.add("SERVICE_ID");
  if (!authority.environmentServiceInstanceId) {
    missing.add("ENVIRONMENT_SERVICE_INSTANCE_ID");
  }
  if (authority.activeDeploymentCount !== 1) {
    missing.add("ACTIVE_DEPLOYMENT_COUNT");
  }
  if (!authority.latestDeployment?.deploymentId) {
    missing.add("DEPLOYMENT_ID");
  }
  if (
    authority.deploymentStatus !== "SUCCESS" ||
    authority.latestDeployment?.status !== "SUCCESS"
  ) {
    missing.add("DEPLOYMENT_STATUS_SUCCESS");
  }
  if (!authority.latestDeployment?.createdAt) {
    missing.add("DEPLOYMENT_CREATED_AT");
  }
  if (!authority.runtime?.runtime) missing.add("RUNTIME");
  if (
    !Number.isSafeInteger(authority.runtime?.replicas) ||
    authority.runtime.replicas < 1
  ) {
    missing.add("REPLICAS");
  }
  for (const code of railwayRuntimeHealthProblemCodes(authority.runtime)) {
    missing.add(code);
  }
  const coherentVolumes = (
    Array.isArray(authority.volumes) ? authority.volumes : []
  ).filter(
    (volume) =>
      volume.id &&
      volume.name &&
      volume.mountPath === requiredMountPath &&
      volume.state === "READY" &&
      volume.pendingDeletion === false,
  );
  if (coherentVolumes.length !== 1) missing.add("READY_VOLUME");

  return missing.size > 0
    ? finding(`${codePrefix}_AUTHORITY_INCOMPLETE`, "platform", {
        environmentServiceInstanceId: authority.environmentServiceInstanceId,
        missing: [...missing].sort(),
        serviceId: authority.railwayServiceId,
      })
    : null;
}

function volumeWithoutServiceId(volume) {
  return {
    id: volume.id,
    name: volume.name,
    serviceName: volume.serviceName,
    mountPath: volume.mountPath,
    state: volume.state,
    sizeMB: volume.sizeMB,
    currentSizeMB: volume.currentSizeMB,
    pendingDeletion: volume.pendingDeletion,
    retained: volume.retained === true,
  };
}

function finding(code, service, detail = {}) {
  return { code, service, detail: sortRecursively(detail) };
}

function compareFindings(left, right) {
  return (
    left.code.localeCompare(right.code) ||
    left.service.localeCompare(right.service) ||
    canonicalJson(left.detail).localeCompare(canonicalJson(right.detail))
  );
}

function compareBy(...keys) {
  return (left, right) => {
    for (const key of keys) {
      const comparison = String(left?.[key] ?? "").localeCompare(
        String(right?.[key] ?? ""),
      );
      if (comparison !== 0) return comparison;
    }
    return 0;
  };
}

function normalizeVariableNames(names) {
  if (!Array.isArray(names)) return [];
  return [
    ...new Set(
      names
        .map((name) => String(name))
        .filter((name) => /^[A-Z][A-Z0-9_]*$/u.test(name)),
    ),
  ].sort();
}

function statusInstanceIdentityProblems(instances) {
  const problems = [];
  const railwayServiceIds = new Map();
  const environmentServiceInstanceIds = new Map();
  for (const [index, instance] of instances.entries()) {
    registerUniqueIdentity(
      railwayServiceIds,
      instance.serviceId,
      `status.serviceInstances[${index}].serviceId`,
      "status",
      "railwayServiceId",
      problems,
    );
    registerUniqueIdentity(
      environmentServiceInstanceIds,
      instance.id,
      `status.serviceInstances[${index}].id`,
      "status",
      "environmentServiceInstanceId",
      problems,
    );
  }
  for (const [id, railwayOwner] of railwayServiceIds) {
    const instanceOwner = environmentServiceInstanceIds.get(id);
    if (instanceOwner) {
      problems.push(
        `identidade ${id} reutilizada entre ${railwayOwner.label} e ${instanceOwner.label}`,
      );
    }
  }
  return problems;
}

function registerUniqueIdentity(
  registry,
  candidate,
  label,
  role,
  kind,
  problems,
) {
  const id = String(candidate ?? "");
  if (!UUID.test(id)) return;
  const previous = registry.get(id);
  if (previous) {
    problems.push(
      `${kind} ${id} reutilizado entre ${previous.label} (${previous.role}) e ${label} (${role})`,
    );
    return;
  }
  registry.set(id, { label, role });
}

function sameServiceCurrentAttempt(left, right) {
  return (
    left.owner === right.owner &&
    new Set([left.slot, right.slot]).size === 2 &&
    [left.slot, right.slot].every((slot) =>
      ["currentDeployment", "latestAttempt"].includes(slot),
    )
  );
}

function sortRecursively(value) {
  if (Array.isArray(value)) return value.map(sortRecursively);
  if (!plainObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortRecursively(value[key])]),
  );
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isConfinedPath(root, target) {
  const relativePath = relative(root, target);
  return (
    relativePath === "" ||
    (!relativePath.startsWith(`..${sep}`) &&
      relativePath !== ".." &&
      !isAbsolute(relativePath))
  );
}

function text(value) {
  return typeof value === "string" && value.trim() ? value : null;
}

function safeRailwayLabel(value) {
  const result = text(value);
  return result !== null && /^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/u.test(result)
    ? result
    : null;
}

function safeStatusToken(value) {
  const result = text(value);
  return result !== null && /^[A-Z][A-Z0-9_-]{0,63}$/u.test(result)
    ? result
    : null;
}

function safeRuntimeToken(value) {
  const result = text(value);
  return result !== null && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u.test(result)
    ? result
    : null;
}

function safeRepository(value) {
  const result = text(value);
  return result !== null && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(result)
    ? result
    : null;
}

function safeGitRef(value) {
  const result = text(value);
  return result !== null && /^[A-Za-z0-9._/-]{1,255}$/u.test(result)
    ? result
    : null;
}

function safeAbsolutePath(value) {
  const result = text(value);
  return result !== null && /^\/[A-Za-z0-9._~/-]{0,499}$/u.test(result)
    ? result
    : null;
}

function safeCron(value) {
  const result = text(value);
  return result === null || /^[A-Za-z0-9*?,/ -]{1,128}$/u.test(result)
    ? result
    : null;
}

function safeCliVersion(value) {
  const result = text(value);
  return result !== null &&
    /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/u.test(result)
    ? result
    : null;
}

function sensitiveInventoryText(value) {
  return [
    /(?:postgres(?:ql)?|redis|mysql|mongodb(?:\+srv)?):\/\//iu,
    /\b[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@\s:]+:[^/@\s]+@/u,
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u,
    /AGE-SECRET-KEY-/u,
    /\b(?:authorization|bearer)\s*[:= ]\s*\S+/iu,
    /\b[A-Z][A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|PRIVATE_KEY|DATABASE_URL|REDIS_URL)\s*[:=]\s*\S+/u,
    /(?:^|[?&\s])(?:access[_-]?token|api[_-]?key|password|secret|token)=\S+/iu,
    /\b(?:secret|password|access[_ -]?token|private[_ -]?key|database_url|redis_url)\b/iu,
  ].some((pattern) => pattern.test(value));
}

function safeHostnameOrNull(value) {
  const result = text(value);
  if (!result) return null;
  return /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/iu.test(
    result,
  )
    ? result.toLowerCase()
    : null;
}

function safeNumberOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function safeIntegerOrNull(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function safeUuidOrNull(value) {
  return UUID.test(String(value ?? "")) ? String(value) : null;
}

function safeIsoOrNull(value) {
  const input = String(value ?? "");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(input)) {
    return null;
  }
  const normalizedInput = input.includes(".")
    ? input
    : input.replace(/Z$/u, ".000Z");
  const parsed = new Date(input);
  return !Number.isNaN(parsed.valueOf()) &&
    parsed.toISOString() === normalizedInput
    ? input
    : null;
}

function requireFullSha(value, label) {
  if (!FULL_SHA.test(String(value ?? ""))) {
    throw new Error(`RAILWAY_SHA_INVALID:${label}`);
  }
}

function requireIsoUtc(value, label) {
  if (!safeIsoOrNull(value))
    throw new Error(`RAILWAY_ISO_TIME_INVALID:${label}`);
}

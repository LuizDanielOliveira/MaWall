#!/usr/bin/env node

import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { access, mkdir, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

import {
  RAILWAY_RELEASE_SERVICE_DEFINITIONS,
  RAILWAY_RELEASE_SERVICES,
  RAILWAY_RELEASE_PROJECT_ID,
  RAILWAY_PRODUCTION_ENVIRONMENT_ID,
  assertRailwayInventoryScope,
  assertPhysicalProjectConfinement,
  authorizeRailwayInventoryOutput,
  buildRailwayInventory,
  canonicalJson,
  classifyRailwayInventoryOutput,
  railwayRequiredVariableNames,
  railwayReleaseServiceIds,
  variableNamesFromRailwayJson,
} from "./lib/railway-inventory.mjs";
import {
  assertValidRailwayInventoryProjection,
  candidateManifestProblems,
} from "./lib/release-candidate.mjs";

const execFile = promisify(execFileCallback);
const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const repositoryRoot = resolve(projectRoot, "..");
const candidateManifestPath =
  "restaurant-os/docs/releases/rel-00-beta-candidate.json";
const DEPLOYMENT_HISTORY_QUERY =
  "query DeploymentProofs($input: DeploymentListInput!, $first: Int) { deployments(input: $input, first: $first) { edges { node { id status createdAt canRedeploy canRollback deploymentStopped meta } } } }";
const options = parseArguments(process.argv.slice(2));

try {
  const invocation = await railwayInvocation();
  const repositoryHead =
    options.repositoryHead ?? (await gitOutput(["rev-parse", "HEAD"]));
  const expectedDeploymentSha = options.expectedDeploymentSha;
  if (!expectedDeploymentSha) {
    failUsage("--expected-deployment-sha=<SHA completo> e obrigatorio");
  }

  await gitOutput(["cat-file", "-e", `${repositoryHead}^{commit}`]);
  const candidateManifest = JSON.parse(
    await gitBlobText(repositoryHead, candidateManifestPath),
  );
  if (candidateManifestProblems(candidateManifest).length > 0) {
    throw new Error("RAILWAY_CANDIDATE_MANIFEST_INVALID");
  }
  const candidateProfileVariableNames = [
    ...Object.keys(candidateManifest.betaProfile ?? {}),
    ...Object.keys(candidateManifest.runtimePrerequisites ?? {}),
  ];
  const requiredVariableNamesByService = Object.fromEntries(
    RAILWAY_RELEASE_SERVICES.map((service) => [
      service,
      railwayRequiredVariableNames(service, {
        candidateProfileNames: candidateProfileVariableNames,
      }),
    ]),
  );

  const railwayCliVersion = await railwayVersion(invocation);
  const status = await railwayJson(invocation, [
    "status",
    "--project",
    options.project,
    "--environment",
    options.environment,
    "--json",
  ]);
  const environmentId = assertRailwayInventoryScope(status, {
    expectedProject: options.expectedProject,
    expectedProjectId: options.expectedProjectId,
    expectedEnvironment: options.environment,
    expectedEnvironmentId: options.expectedEnvironmentId,
  }).id;
  const serviceIds = railwayReleaseServiceIds(status, {
    expectedEnvironment: options.environment,
  });
  const deploymentsByServiceId = {};
  const variableNamesByServiceId = {};

  await mapLimit(RAILWAY_RELEASE_SERVICES, 4, async (canonicalName) => {
    const serviceId = serviceIds[canonicalName];
    if (!serviceId) return;
    const needsVariables =
      requiredVariableNamesByService[canonicalName].length > 0;
    const [deployments, rawVariables] = await Promise.all([
      railwayDeploymentHistory(invocation, {
        projectId: status.id,
        environmentId,
        serviceId,
      }),
      needsVariables
        ? railwayOutput(invocation, [
            "variable",
            "list",
            "--service",
            serviceId,
            "--environment",
            options.environment,
            "--project",
            options.project,
            "--json",
          ])
        : Promise.resolve(null),
    ]);
    deploymentsByServiceId[serviceId] = deployments;
    if (rawVariables !== null) {
      variableNamesByServiceId[serviceId] =
        variableNamesFromRailwayJson(rawVariables);
    }
  });

  const repositoryManifests = Object.fromEntries(
    await Promise.all(
      RAILWAY_RELEASE_SERVICES.map(async (canonicalName) => {
        const definition = RAILWAY_RELEASE_SERVICE_DEFINITIONS[canonicalName];
        const manifest = JSON.parse(
          await gitBlobText(
            repositoryHead,
            `restaurant-os/${definition.manifestPath}`,
          ),
        );
        return [canonicalName, manifest];
      }),
    ),
  );
  const verificationNow = new Date().toISOString();
  const capturedAt = options.capturedAt ?? verificationNow;
  assertLiveCaptureTime(capturedAt, verificationNow);

  const inventory = buildRailwayInventory({
    status,
    deploymentsByServiceId,
    variableNamesByServiceId,
    repositoryManifests,
    repositoryHead,
    expectedDeploymentSha,
    capturedAt,
    railwayCliVersion,
    expectedProject: options.expectedProject,
    expectedProjectId: options.expectedProjectId,
    expectedEnvironment: options.environment,
    expectedEnvironmentId: options.expectedEnvironmentId,
    expectedRepository: options.expectedRepository,
    expectedBranch: options.expectedBranch,
    expectedRootDirectory: options.expectedRootDirectory,
    requiredVariableNamesByService,
    retainedVolumeIds: options.retainedVolumeIds,
  });
  assertValidRailwayInventoryProjection(inventory, {
    expectedEnvironment: options.environment,
    expectedProjectId: options.expectedProjectId,
    expectedEnvironmentId: options.expectedEnvironmentId,
  });
  const serialized = canonicalJson(inventory);
  if (options.output) {
    const classifiedOutput = classifyRailwayInventoryOutput(
      projectRoot,
      options.output,
    );
    const outputPolicy = authorizeRailwayInventoryOutput(
      projectRoot,
      options.output,
      {
        replace: options.replace,
        replaceVersioned: options.replaceVersioned,
        targetExists: await exists(classifiedOutput.target),
      },
    );
    await writeAtomic(outputPolicy.target, serialized);
    process.stderr.write(
      `[railway-inventory] ${inventory.state}; findings=${inventory.findings.length}; output=${options.output}\n`,
    );
  } else {
    process.stdout.write(serialized);
  }
} catch (error) {
  process.stderr.write(`[railway-inventory] NO_GO: ${safeErrorCode(error)}\n`);
  // O codigo diz QUE reprovou; a lista diz O QUE reprovou. Sem ela, quem
  // captura o inventario recebe um veredito sem reu (ver o comentario em
  // `assertValidRailwayInventoryProjection`).
  if (Array.isArray(error?.problems)) {
    for (const problem of error.problems) {
      process.stderr.write(`[railway-inventory]   - ${problem}\n`);
    }
  }
  process.exitCode = 1;
}

function assertLiveCaptureTime(capturedAt, verificationNow) {
  const capturedMs = Date.parse(capturedAt);
  const verificationMs = Date.parse(verificationNow);
  if (
    !Number.isFinite(capturedMs) ||
    !Number.isFinite(verificationMs) ||
    Math.abs(capturedMs - verificationMs) > 5 * 60_000
  ) {
    throw new Error("RAILWAY_CAPTURE_TIME_OUTSIDE_LIVE_WINDOW");
  }
}

function parseArguments(args) {
  const values = {
    project: RAILWAY_RELEASE_PROJECT_ID,
    expectedProject: null,
    expectedProjectId: RAILWAY_RELEASE_PROJECT_ID,
    expectedEnvironmentId: null,
    environment: "production",
    expectedRepository: "LuizDanielOliveira/MaWall",
    expectedBranch: "main",
    expectedRootDirectory: "/restaurant-os",
    repositoryHead: null,
    expectedDeploymentSha: null,
    capturedAt: null,
    output: null,
    replace: false,
    replaceVersioned: false,
    retainedVolumeIds: [],
  };
  for (const argument of args) {
    // O pnpm 11 repassa o separador `--` ao script (`pnpm
    // release:railway-inventory -- --x=y` chega aqui com `--` na frente; medido
    // no `release:smoke` em 26/09/2026). O runbook usava essa forma e o
    // coletor parava em ARGUMENT_INVALID antes de falar com a Railway. O
    // separador nao carrega valor nenhum: ignorar e seguro.
    if (argument === "--") continue;
    if (argument === "--replace") {
      values.replace = true;
      continue;
    }
    if (argument.startsWith("--retained-volume=")) {
      const value = argument.slice("--retained-volume=".length);
      if (
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u.test(
          value,
        )
      ) {
        failUsage("--retained-volume deve ser UUID minusculo");
      }
      values.retainedVolumeIds.push(value);
      continue;
    }
    if (argument === "--replace-versioned") {
      values.replaceVersioned = true;
      continue;
    }
    const [name, ...rest] = argument.split("=");
    const value = rest.join("=");
    if (!name.startsWith("--") || !value) failUsage("ARGUMENT_INVALID");
    const key = {
      "--project": "project",
      "--expected-project": "expectedProject",
      "--expected-project-id": "expectedProjectId",
      "--expected-environment-id": "expectedEnvironmentId",
      "--environment": "environment",
      "--expected-repository": "expectedRepository",
      "--expected-branch": "expectedBranch",
      "--expected-root-directory": "expectedRootDirectory",
      "--repository-head": "repositoryHead",
      "--expected-deployment-sha": "expectedDeploymentSha",
      "--captured-at": "capturedAt",
      "--output": "output",
    }[name];
    if (!key) failUsage("ARGUMENT_UNKNOWN");
    values[key] = value;
  }
  if (!/^[A-Za-z0-9_-]+$/u.test(values.project)) {
    failUsage("--project invalido");
  }
  if (
    values.expectedProject !== null &&
    !/^[A-Za-z0-9][A-Za-z0-9._ -]{0,127}$/u.test(values.expectedProject)
  ) {
    failUsage("--expected-project invalido");
  }
  values.expectedEnvironmentId ??=
    values.environment === "production"
      ? RAILWAY_PRODUCTION_ENVIRONMENT_ID
      : null;
  for (const name of ["expectedProjectId", "expectedEnvironmentId"]) {
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(
        values[name] ?? "",
      )
    ) {
      failUsage(`${name} deve ser UUID explicito valido`);
    }
  }
  if (!/^[A-Za-z0-9_-]+$/u.test(values.environment)) {
    failUsage("--environment invalido");
  }
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(values.expectedRepository)) {
    failUsage("--expected-repository invalido");
  }
  if (!/^[A-Za-z0-9._/-]+$/u.test(values.expectedBranch)) {
    failUsage("--expected-branch invalido");
  }
  if (!/^\/[A-Za-z0-9._/-]+$/u.test(values.expectedRootDirectory)) {
    failUsage("--expected-root-directory invalido");
  }
  for (const [name, value] of [
    ["--repository-head", values.repositoryHead],
    ["--expected-deployment-sha", values.expectedDeploymentSha],
  ]) {
    if (value !== null && !/^[0-9a-f]{40}$/u.test(value)) {
      failUsage(`${name} deve ser SHA completo`);
    }
  }
  if (
    values.capturedAt !== null &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(
      values.capturedAt,
    )
  ) {
    failUsage("--captured-at deve ser ISO UTC");
  }
  return values;
}

async function railwayInvocation() {
  if (process.env.RAILWAY_CLI_JS) {
    const path = resolve(process.env.RAILWAY_CLI_JS);
    await access(path);
    return { command: process.execPath, prefix: [path] };
  }
  if (process.platform === "win32" && process.env.APPDATA) {
    const path = resolve(
      process.env.APPDATA,
      "npm",
      "node_modules",
      "@railway",
      "cli",
      "bin",
      "railway.js",
    );
    if (await exists(path)) {
      return { command: process.execPath, prefix: [path] };
    }
    throw new Error("RAILWAY_CLI_NOT_FOUND");
  }
  return { command: "railway", prefix: [] };
}

async function railwayVersion(invocation) {
  const output = await railwayOutput(invocation, ["--version"]);
  const version = output.match(/\b\d+\.\d+\.\d+\b/u)?.[0];
  if (!version) throw new Error("RAILWAY_CLI_VERSION_INVALID");
  return version;
}

async function railwayDeploymentHistory(
  invocation,
  { projectId, environmentId, serviceId },
) {
  const response = await railwayJson(invocation, [
    "api",
    DEPLOYMENT_HISTORY_QUERY,
    "--variables",
    JSON.stringify({
      input: { projectId, environmentId, serviceId },
      first: 100,
    }),
    "--compact",
  ]);
  const edges = response?.data?.deployments?.edges;
  if (!Array.isArray(edges)) {
    throw new Error("RAILWAY_DEPLOYMENT_PROOFS_INVALID");
  }
  return edges.map((edge) => edge?.node);
}

async function railwayJson(invocation, args) {
  const output = await railwayOutput(invocation, args);
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`RAILWAY_JSON_INVALID:${safeCommandName(args)}`);
  }
}

async function railwayOutput(invocation, args) {
  try {
    const result = await execFile(
      invocation.command,
      [...invocation.prefix, ...args],
      {
        cwd: projectRoot,
        encoding: "utf8",
        maxBuffer: 64 * 1024 * 1024,
        windowsHide: true,
      },
    );
    return result.stdout;
  } catch (error) {
    const exitCode = Number.isInteger(error?.code) ? error.code : "UNKNOWN";
    throw new Error(
      `RAILWAY_COMMAND_FAILED:${safeCommandName(args)}:${exitCode}`,
    );
  }
}

async function gitOutput(args) {
  const result = await execFile("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
    windowsHide: true,
  });
  return result.stdout.trim();
}

async function gitBlobText(repositoryHead, repositoryPath) {
  const result = await execFile(
    "git",
    ["show", `${repositoryHead}:${repositoryPath}`],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
      windowsHide: true,
    },
  );
  return result.stdout;
}

async function writeAtomic(target, contents) {
  await assertPhysicalProjectConfinement(projectRoot, target, {
    allowMissing: true,
  });
  const directory = dirname(target);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await assertPhysicalProjectConfinement(projectRoot, target, {
    allowMissing: true,
  });
  const temporary = resolve(
    directory,
    `.${fileURLToPath(import.meta.url)
      .split(/[\\/]/u)
      .pop()}.${process.pid}.${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporary, contents, { encoding: "utf8", mode: 0o600 });
    await assertPhysicalProjectConfinement(projectRoot, temporary, {
      allowMissing: false,
    });
    await assertPhysicalProjectConfinement(projectRoot, target, {
      allowMissing: true,
    });
    await rename(temporary, target);
    await assertPhysicalProjectConfinement(projectRoot, target, {
      allowMissing: false,
    });
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

async function mapLimit(values, concurrency, mapper) {
  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, values.length) },
    async () => {
      while (cursor < values.length) {
        const index = cursor;
        cursor += 1;
        await mapper(values[index], index);
      }
    },
  );
  await Promise.all(workers);
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function safeCommandName(args) {
  return args
    .filter((argument) => !String(argument).startsWith("-"))
    .slice(0, 2)
    .map((argument) => String(argument).replace(/[^A-Za-z0-9_-]/gu, "_"))
    .join("_");
}

function safeErrorCode(error) {
  const message = error instanceof Error ? error.message : "UNKNOWN_ERROR";
  return /^[A-Z0-9_:-]+$/u.test(message) ? message : "RAILWAY_INVENTORY_FAILED";
}

function failUsage(message) {
  process.stderr.write(`[railway-inventory] uso invalido: ${message}\n`);
  process.exit(2);
}

import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const [apiManifest, workerManifest, apiPackage, ciWorkflow] = await Promise.all(
  [
    readJson("deploy/railway/api/railway.json"),
    readJson("deploy/railway/worker/railway.json"),
    readJson("services/api/package.json"),
    readText("../.github/workflows/ci.yml"),
  ],
);

const apiPreDeploy = command(apiManifest.deploy?.preDeployCommand);
const workerPreDeploy = command(workerManifest.deploy?.preDeployCommand);
const apiStart = command(apiManifest.deploy?.startCommand);
const workerStart = command(workerManifest.deploy?.startCommand);

invariant(
  apiPreDeploy.includes("deploy:preflight:api"),
  "API_PREFLIGHT_MISSING",
);
invariant(
  apiPreDeploy.includes("db:migrate:deploy"),
  "API_MIGRATION_OWNER_MISSING",
);
invariant(
  apiPreDeploy.indexOf("deploy:preflight:api") <
    apiPreDeploy.indexOf("db:preflight:onda2c:pre") &&
    apiPreDeploy.indexOf("db:preflight:onda2c:pre") <
      apiPreDeploy.indexOf("db:migrate:deploy") &&
    apiPreDeploy.indexOf("db:preflight:onda2c:strict") >
      apiPreDeploy.indexOf("db:migrate:deploy"),
  "API_DATABASE_PREFLIGHT_PHASE_ORDER_INVALID",
);
invariant(
  apiStart.includes("deploy:preflight:api") &&
    apiStart.includes("db:preflight:onda2c:strict") &&
    !apiStart.includes("db:preflight:onda2c:pre") &&
    apiStart.includes("start:prod") &&
    apiStart.indexOf("db:preflight:onda2c:strict") <
      apiStart.indexOf("start:prod"),
  "API_START_NOT_GUARDED",
);
invariant(
  apiManifest.deploy?.healthcheckPath === "/api/health/ready",
  "API_READINESS_GATE_INVALID",
);
invariant(
  apiManifest.deploy?.healthcheckTimeout === 180,
  "API_HEALTHCHECK_TIMEOUT_INVALID",
);
invariant(
  apiManifest.deploy?.restartPolicyMaxRetries === 3,
  "API_RESTART_RETRIES_INVALID",
);
invariant(
  apiManifest.deploy?.overlapSeconds === 30 &&
    apiManifest.deploy?.drainingSeconds === 45,
  "API_TEARDOWN_TIMINGS_INVALID",
);

invariant(
  workerPreDeploy.includes("deploy:preflight:worker"),
  "WORKER_PREFLIGHT_MISSING",
);
invariant(
  workerPreDeploy.includes("db:preflight:onda2c:wait") &&
    !workerPreDeploy.includes("db:preflight:onda2c:strict") &&
    workerPreDeploy.indexOf("deploy:preflight:worker") <
      workerPreDeploy.indexOf("db:preflight:onda2c:wait"),
  "WORKER_DATABASE_PREFLIGHT_MISSING",
);
invariant(
  !workerPreDeploy.includes("migrate") && !workerStart.includes("migrate"),
  "WORKER_MUST_NOT_RUN_MIGRATIONS",
);
invariant(
  workerStart.includes("deploy:preflight:worker") &&
    workerStart.includes("db:preflight:onda2c:strict") &&
    workerStart.includes("start:worker") &&
    workerStart.indexOf("db:preflight:onda2c:strict") <
      workerStart.indexOf("start:worker"),
  "WORKER_START_NOT_GUARDED",
);
invariant(
  !("healthcheckPath" in (workerManifest.deploy ?? {})),
  "WORKER_HTTP_HEALTHCHECK_FORBIDDEN",
);
invariant(
  workerManifest.deploy?.restartPolicyMaxRetries === 3,
  "WORKER_RESTART_RETRIES_INVALID",
);
invariant(
  workerManifest.deploy?.overlapSeconds === 30 &&
    workerManifest.deploy?.drainingSeconds === 60,
  "WORKER_TEARDOWN_TIMINGS_INVALID",
);

invariant(
  apiPackage.scripts?.["deploy:preflight:api"] ===
    "node dist/config/production-deploy-preflight.js api",
  "API_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["deploy:preflight:worker"] ===
    "node dist/config/production-deploy-preflight.js worker",
  "WORKER_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c"] ===
    "node dist/database/onda2c-preflight.cli.js strict",
  "API_DATABASE_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c:pre"] ===
    "node dist/database/onda2c-preflight.cli.js pre-migration",
  "API_DATABASE_PRE_MIGRATION_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c:strict"] ===
    "node dist/database/onda2c-preflight.cli.js strict",
  "API_DATABASE_STRICT_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  apiPackage.scripts?.["db:preflight:onda2c:wait"] ===
    "node dist/database/onda2c-preflight.cli.js wait-strict",
  "WORKER_DATABASE_WAIT_PREFLIGHT_SCRIPT_DRIFT",
);
invariant(
  ciWorkflow.indexOf("db:preflight:onda2c:pre") >= 0 &&
    ciWorkflow.indexOf("db:preflight:onda2c:pre") <
      ciWorkflow.indexOf("db:migrate:deploy") &&
    ciWorkflow.indexOf("db:migrate:deploy") <
      ciWorkflow.indexOf("db:preflight:onda2c:strict"),
  "CI_DATABASE_PREFLIGHT_PHASE_ORDER_INVALID",
);
for (const writerFlag of [
  "PATTERN_MONITOR_ENABLED",
  "CONSOLIDATION_MONITOR_ENABLED",
  "ALERTS_ENGINE_ENABLED",
  "DEADLINE_MONITOR_ENABLED",
  "OUTCOME_MONITOR_ENABLED",
  "INITIATIVE_MONITOR_ENABLED",
]) {
  invariant(
    new RegExp(`^\\s*${writerFlag}:\\s*["']false["']\\s*$`, "m").test(
      ciWorkflow,
    ),
    `CI_WRITER_NOT_QUIESCED:${writerFlag}`,
  );
}

console.log(
  "Railway deploy contract passed: recovery-safe API migration and strict API/worker schema gates",
);

async function readJson(relativePath) {
  try {
    return JSON.parse(await readFile(resolve(root, relativePath), "utf8"));
  } catch {
    throw new Error(`DEPLOY_CONTRACT_JSON_INVALID:${relativePath}`);
  }
}

async function readText(relativePath) {
  try {
    return await readFile(resolve(root, relativePath), "utf8");
  } catch {
    throw new Error(`DEPLOY_CONTRACT_FILE_INVALID:${relativePath}`);
  }
}

function command(value) {
  return Array.isArray(value) ? value.join(" && ") : String(value ?? "");
}

function invariant(condition, code) {
  if (!condition) {
    throw new Error(`DEPLOY_CONTRACT_INVALID:${code}`);
  }
}

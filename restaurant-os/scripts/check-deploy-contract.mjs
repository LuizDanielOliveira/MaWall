import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const [apiManifest, workerManifest, apiPackage] = await Promise.all([
  readJson("deploy/railway/api/railway.json"),
  readJson("deploy/railway/worker/railway.json"),
  readJson("services/api/package.json"),
]);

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
    apiPreDeploy.indexOf("db:migrate:deploy"),
  "API_PREFLIGHT_MUST_PRECEDE_MIGRATION",
);
invariant(
  apiStart.includes("deploy:preflight:api") && apiStart.includes("start:prod"),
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
  !workerPreDeploy.includes("migrate") && !workerStart.includes("migrate"),
  "WORKER_MUST_NOT_RUN_MIGRATIONS",
);
invariant(
  workerStart.includes("deploy:preflight:worker") &&
    workerStart.includes("start:worker"),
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

console.log(
  "Railway deploy contract passed: guarded API migration/readiness and isolated worker",
);

async function readJson(relativePath) {
  try {
    return JSON.parse(await readFile(resolve(root, relativePath), "utf8"));
  } catch {
    throw new Error(`DEPLOY_CONTRACT_JSON_INVALID:${relativePath}`);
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

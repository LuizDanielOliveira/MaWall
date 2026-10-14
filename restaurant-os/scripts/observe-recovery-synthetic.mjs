import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  evaluateSyntheticLogs,
  selectSyntheticDeployment,
} from "./lib/synthetic-observations.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const execute = promisify(execFile);
const project = "e479532f-934b-48c4-a03b-e4fb52b685e2";
// O caminho do CLI da maquina do dono continua o padrao; `RAILWAY_CLI_JS`
// troca para outra instalacao (etapa `canario` do roteiro, 11/10/2026).
const railway =
  process.env.RAILWAY_CLI_JS ??
  "C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.js";
const options = Object.fromEntries(
  process.argv.slice(2).map((argument) => {
    const match = /^--(deployment-id|image-digest)=(.+)$/u.exec(argument);
    if (!match) throw new Error("EXPECTED_DEPLOYMENT_OR_IMAGE_PIN");
    return [match[1], match[2]];
  }),
);
const report = {
  schemaVersion: 1,
  scope: "READ_ONLY_NATURAL_SYNTHETIC_CRON_LOGS",
  startedAt: new Date().toISOString(),
  manualRuns: 0,
  alertsSent: 0,
  tenantWrites: 0,
  sourceDatabaseConnections: 0,
  humanAcknowledgementProven: false,
  deploymentReads: 0,
  logReads: 0,
  observations: [],
  limitations: [
    "HEALTHY is the monitor contract after tracking, cancellation verification and accepted heartbeat; no fresh customer payment is performed by this observer.",
    "Log observations do not prove human acknowledgement or production browser/mobile behavior.",
    "The monitor may retain an older source SHA under watch patterns; it is not the API artifact identity.",
    "Image identity is recorded and optionally pinned, never inferred equivalent to an earlier image. Logs do not identify who triggered a deployment or independently prove trigger origin.",
  ],
};
async function cli(args) {
  const result = await execute(
    process.execPath,
    [
      railway,
      ...args,
      "--service",
      "synthetic-monitor",
      "--environment",
      "production",
      "--project",
      project,
      "--json",
    ],
    {
      cwd: root,
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
    },
  );
  return result.stdout;
}
try {
  const query =
    "query SyntheticActive($environmentId:String!,$serviceId:String!){serviceInstance(environmentId:$environmentId,serviceId:$serviceId){serviceId serviceName activeDeployments{id projectId environmentId serviceId status createdAt meta}}}";
  const readActive = async () => {
    const response = await execute(
      process.execPath,
      [
        railway,
        "api",
        query,
        "--variables",
        JSON.stringify({
          environmentId: "462e1f50-6a07-4673-8e63-d3251d91eb78",
          serviceId: "f934e2fb-b7ef-4369-8bb6-efb49593aceb",
        }),
        "--compact",
      ],
      {
        cwd: root,
        windowsHide: true,
        timeout: 30000,
        maxBuffer: 2 * 1024 * 1024,
      },
    );
    const parsed = JSON.parse(response.stdout);
    if (parsed.errors || !parsed.data)
      throw new Error("SYNTHETIC_ACTIVE_QUERY_FAILED");
    return selectSyntheticDeployment(parsed.data, {
      id: options["deployment-id"],
      imageDigest: options["image-digest"],
    });
  };
  const active = await readActive();
  report.deploymentReads++;
  report.deployments = [active];
  report.expectedDeploymentId = options["deployment-id"] ?? null;
  report.expectedImageDigest = options["image-digest"] ?? null;
  report.observedDeploymentId = active.id;
  const log = await cli(["logs", active.id, "--since", "2h", "--lines", "200"]);
  report.logReads++;
  Object.assign(report, evaluateSyntheticLogs(log));
  const after = await readActive();
  report.deploymentReads++;
  if (
    after.id !== active.id ||
    after.imageDigest !== active.imageDigest ||
    after.sourceSha !== active.sourceSha
  )
    throw new Error("SYNTHETIC_DEPLOYMENT_CHANGED_DURING_OBSERVATION");
  report.deploymentIdentityStable = true;
} catch (error) {
  report.status = "FAILED";
  report.errorCode = /^[A-Z][A-Z0-9_]{1,80}$/.test(
    error.code ?? error.message ?? "",
  )
    ? (error.code ?? error.message)
    : "SYNTHETIC_OBSERVATION_FAILED";
}
report.finishedAt = new Date().toISOString();
report.runnerSha256 = createHash("sha256")
  .update(await readFile(fileURLToPath(import.meta.url)))
  .digest("hex");
report.parserSha256 = createHash("sha256")
  .update(
    await readFile(
      new URL("./lib/synthetic-observations.mjs", import.meta.url),
    ),
  )
  .digest("hex");
const output = join(
  root,
  "docs/releases/evidence",
  `synthetic-recovery-natural-${report.startedAt.replace(/[:.]/g, "-")}.json`,
);
await writeFile(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
console.log(
  JSON.stringify({
    output,
    status: report.status,
    observations: report.observations.length,
    twoLatestConsecutiveHealthy: report.twoLatestConsecutiveHealthy,
    lastSuccessAgeSeconds: report.lastSuccessAgeSeconds,
  }),
);
process.exitCode = report.status.startsWith("VERIFIED") ? 0 : 1;

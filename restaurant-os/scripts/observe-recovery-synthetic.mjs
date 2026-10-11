import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const execute = promisify(execFile);
const project = "e479532f-934b-48c4-a03b-e4fb52b685e2";
// O caminho do CLI da maquina do dono continua o padrao; `RAILWAY_CLI_JS`
// troca para outra instalacao (etapa `canario` do roteiro, 11/10/2026).
const railway =
  process.env.RAILWAY_CLI_JS ??
  "C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.js";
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
  const deployments = JSON.parse(
    await cli(["deployment", "list", "--limit", "30"]),
  );
  report.deploymentReads++;
  report.deployments = deployments.map((value) => ({
    id: value.id,
    status: value.status,
    createdAt: value.createdAt,
    sourceSha: /^[a-f0-9]{40}$/.test(value.meta?.commitHash ?? "")
      ? value.meta.commitHash
      : null,
  }));
  const active = deployments.find((value) => value.status === "SUCCESS");
  if (!active)
    throw Object.assign(Error(), { code: "NO_SUCCESSFUL_MONITOR_DEPLOYMENT" });
  report.observedDeploymentId = active.id;
  const log = await cli(["logs", active.id, "--since", "2h", "--lines", "200"]);
  report.logReads++;
  for (const line of log.split(/\r?\n/).filter(Boolean)) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    let message;
    try {
      message = JSON.parse(row.message);
    } catch {
      message = row;
    }
    if (!/^synthetic_monitor_(completed|failed)$/.test(message.event ?? ""))
      continue;
    report.observations.push({
      timestamp: row.timestamp,
      event: message.event,
      status: ["HEALTHY", "FAILED", "UNHEALTHY"].includes(message.status)
        ? message.status
        : null,
      observedAt: message.observedAt,
      recovered:
        typeof message.recovered === "boolean" ? message.recovered : null,
      durationMs: Number.isFinite(message.durationMs)
        ? message.durationMs
        : null,
      code: /^[A-Z][A-Z0-9_]{0,80}$/.test(message.code ?? "")
        ? message.code
        : null,
    });
  }
  report.observations.sort(
    (a, b) =>
      Date.parse(a.observedAt ?? a.timestamp) -
      Date.parse(b.observedAt ?? b.timestamp),
  );
  const recent = report.observations.slice(-2);
  report.twoLatestConsecutiveHealthy =
    recent.length === 2 && recent.every((row) => row.status === "HEALTHY");
  report.lastSuccessAgeSeconds = recent.length
    ? Math.round(
        (Date.now() -
          Date.parse(recent.at(-1).observedAt ?? recent.at(-1).timestamp)) /
          1000,
      )
    : null;
  report.status =
    report.twoLatestConsecutiveHealthy && report.lastSuccessAgeSeconds < 1800
      ? "VERIFIED_TWO_RECENT_NATURAL_JOURNEYS"
      : "INCOMPLETE";
} catch (error) {
  report.status = "FAILED";
  report.errorCode = /^[A-Z][A-Z0-9_]{1,80}$/.test(error.code ?? "")
    ? error.code
    : "SYNTHETIC_OBSERVATION_FAILED";
}
report.finishedAt = new Date().toISOString();
report.runnerSha256 = createHash("sha256")
  .update(await readFile(fileURLToPath(import.meta.url)))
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

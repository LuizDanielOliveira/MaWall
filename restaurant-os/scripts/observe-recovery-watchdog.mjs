import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  buildReleaseRoster,
  releaseRosterLine,
} from "../services/external-watchdog/scripts/release-roster.mjs";

const execute = promisify(execFile);
const project = process.cwd();
const worker = resolve(project, "services/external-watchdog");
const wrangler = resolve(worker, "node_modules/wrangler/bin/wrangler.js");
const release = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(release ?? ""))
  throw Error("FULL_RELEASE_SHA_REQUIRED");
const namespace = "71b844ca77a84ff59e50ea7ca49c4310";
const origin = "https://mawall-external-watchdog.tisoudrop.workers.dev";
const env = { ...process.env, WRANGLER_SEND_METRICS: "false" };
const sha = (text) => createHash("sha256").update(text).digest("hex");
const pick = (v, fields) =>
  Object.fromEntries(
    fields.filter((k) => v && Object.hasOwn(v, k)).map((k) => [k, v[k]]),
  );
async function command(bin, args, cwd = project) {
  try {
    return (
      await execute(bin, args, {
        cwd,
        env,
        windowsHide: true,
        timeout: 120000,
        maxBuffer: 8 * 1024 * 1024,
      })
    ).stdout.trim();
  } catch (error) {
    throw new Error(
      `COMMAND_FAILED_${typeof error.code === "number" ? error.code : "TRANSPORT"}`,
    );
  }
}
const git = (args) => command("git", args);
const cli = (args) => command(process.execPath, [wrangler, ...args], worker);
async function publication() {
  const ds = JSON.parse(await cli(["deployments", "list", "--json"]));
  const deployment = [...ds].sort(
    (a, b) => Date.parse(b.created_on) - Date.parse(a.created_on),
  )[0];
  if (
    !deployment ||
    deployment.versions.length !== 1 ||
    deployment.versions[0].percentage !== 100
  )
    throw Error("AMBIGUOUS_ACTIVE_WORKER_VERSION");
  const version = JSON.parse(
    await cli([
      "versions",
      "view",
      deployment.versions[0].version_id,
      "--json",
    ]),
  );
  const bindings = version.resources?.bindings ?? [];
  const vars = bindings
    .filter(
      (b) => b.type === "plain_text" && b.name !== "WATCHDOG_RELEASE_ROSTER",
    )
    .map((b) => [b.name, b.text])
    .sort(([a], [b]) => a.localeCompare(b));
  return {
    deploymentId: deployment.id,
    deployedAt: deployment.created_on,
    versionId: version.id,
    tag: version.annotations?.["workers/tag"] ?? null,
    roster:
      bindings.find((b) => b.name === "WATCHDOG_RELEASE_ROSTER")?.text ?? null,
    plainBindingsPreservedDigest: sha(JSON.stringify(vars)),
    secretBindingNames: bindings
      .filter((b) => b.type === "secret_text")
      .map((b) => b.name)
      .sort(),
    plainBindingNames: vars.map(([name]) => name),
  };
}
async function publicVersions() {
  const result = [];
  for (const [service, url] of [
    ["restaurant-os-web", "https://restaurant-os.up.railway.app/version.json"],
    [
      "restaurant-os-menu",
      "https://storefront-production-aa20.up.railway.app/version.json",
    ],
  ]) {
    const response = await fetch(url, {
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    });
    const value = await response.json();
    result.push({
      service,
      http: response.status,
      ...pick(value, ["commit", "builtAt"]),
    });
  }
  return result;
}
const report = {
  schemaVersion: 1,
  release,
  startedAt: new Date().toISOString(),
  mode: "observe",
  operations: {
    deploy: 0,
    kvRead: 0,
    kvWrite: 0,
    manualAlertPost: 0,
    manualCron: 0,
  },
  limits: [
    "A receiver HTTP success is not human acknowledgement.",
    "Worker cron may naturally send recovery notifications after a release correction.",
    "This script never directly sends an alert or overwrites check states.",
  ],
};
try {
  report.head = await git(["rev-parse", "HEAD"]);
  report.services = buildReleaseRoster(release);
  report.roster = releaseRosterLine(release, report.services);
  await git(["merge-base", "--is-ancestor", release, "HEAD"]);
  const difference = await git([
    "diff",
    "--name-only",
    release,
    "--",
    "services/external-watchdog",
    "deploy/railway/api/railway.json",
    "deploy/railway/web/railway.json",
    "deploy/railway/menu/railway.json",
  ]);
  if (difference)
    throw Error("WATCHDOG_OR_MANIFEST_SOURCE_DIFFERS_FROM_RELEASE");
  report.workerSourceTree = await git([
    "rev-parse",
    `${release}:restaurant-os/services/external-watchdog`,
  ]);
  if (
    !/"keep_vars"\s*:\s*true/.test(
      readFileSync(resolve(worker, "wrangler.jsonc"), "utf8"),
    )
  )
    throw Error("KEEP_VARS_NOT_ENABLED");
  report.keepVars = true;
  {
    report.publication = await publication();
    report.publicVersions = await publicVersions();
    report.kv = {};
    const keys = [
      "release:production:first-seen",
      ...[
        "api-live",
        "api-ready",
        "api-fleet",
        "api-version",
        "admin-health",
        "admin-version",
        "menu-health",
        "menu-version",
      ].map((k) => `check:production:${k}`),
      "delivery:production:latest",
      "cron:production:last-error",
    ];
    for (const key of keys) {
      const value = JSON.parse(
        await cli([
          "kv",
          "key",
          "get",
          key,
          "--namespace-id",
          namespace,
          "--remote",
          "--text",
        ]),
      );
      report.operations.kvRead++;
      report.kv[key] = pick(value, [
        "version",
        "phase",
        "consecutiveFailures",
        "firstFailureAt",
        "lastObservedAt",
        "lastAlertAt",
        "code",
        "releaseSha",
        "services",
        "previousReleaseSha",
        "previousServices",
        "at",
        "observedAt",
        "status",
        "channel",
        "detail",
      ]);
    }
    const firstSeen = report.kv["release:production:first-seen"];
    report.releaseGraceElapsed =
      firstSeen.releaseSha === release &&
      Date.now() - Date.parse(firstSeen.at) > 20 * 60000;
    report.allEightChecksHealthy = Object.entries(report.kv)
      .filter(([key]) => key.startsWith("check:"))
      .every(([, value]) => value.phase === "healthy" && value.code === "OK");
    const identityChecks = [
      "api-fleet",
      "api-version",
      "admin-health",
      "admin-version",
      "menu-health",
      "menu-version",
    ];
    report.expectedIdentityShaByCheck = Object.fromEntries(
      identityChecks.map((key) => [
        key,
        report.services[
          key.startsWith("api-")
            ? "restaurant-os-api"
            : key.startsWith("admin-")
              ? "restaurant-os-web"
              : "restaurant-os-menu"
        ],
      ]),
    );
    report.allIdentityChecksMatchRelease = identityChecks.every(
      (key) =>
        report.kv[`check:production:${key}`].releaseSha ===
        report.expectedIdentityShaByCheck[key],
    );
    report.allIdentityChecksObservedAfterGrace = identityChecks.every(
      (key) =>
        Date.parse(report.kv[`check:production:${key}`].lastObservedAt) >
        Date.parse(firstSeen.at) + 20 * 60000,
    );
    report.limits.push(
      "Healthy unchanged check states are persisted at most hourly; lastObservedAt must be inspected before claiming a post-grace cron observation.",
    );
    report.outcome =
      report.releaseGraceElapsed &&
      report.allEightChecksHealthy &&
      report.allIdentityChecksMatchRelease &&
      report.allIdentityChecksObservedAfterGrace
        ? "HEALTHY_EXACT_RELEASE_STATES_READ_AFTER_GRACE"
        : "OBSERVED_NOT_YET_FINAL";
  }
} catch (error) {
  report.outcome = "FAILED";
  report.safeError = /^[A-Z0-9_]+$/.test(error.message)
    ? error.message
    : "UNEXPECTED_LOCAL_ERROR";
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString();
const file = resolve(
  project,
  `docs/releases/evidence/watchdog-recovery-after-grace-${release.slice(0, 8)}-${report.startedAt.replace(/[:.]/g, "-")}.json`,
);
writeFileSync(file, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ file, ...report }, null, 2));

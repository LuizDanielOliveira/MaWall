#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import {
  auditStructuralBaseline,
  browserQualityPolicyDescriptor,
  fullBrowserQualityCaseMatrix,
  visualBaselinePaths,
} from "./check-web-browser-quality.mjs";
import {
  atomicWriteJsonExclusive,
  baselineFingerprints,
  createBrowserQualityAggregateReport,
  createBrowserQualityThemeReport,
  directorySha256,
  policySha256,
  progressLine,
  readEvidenceDocuments,
  validateBrowserQualityEvidence,
  validateRunId,
  WEB_BROWSER_THEMES,
} from "./lib/web-browser-quality-evidence.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

async function aggregateBrowserQualityEvidence({
  evidenceDir,
  runId,
  expectedSourceSha = sourceRevision(),
  progress = false,
}) {
  validateRunId(runId);
  assert(
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(expectedSourceSha),
    `WEB_BROWSER_INVALID_SOURCE_SHA:${expectedSourceSha}`,
  );
  emitProgress(progress, { event: "aggregate-start", runId });
  const baselines = await baselineFingerprints({
    root,
    baselinePaths: visualBaselinePaths,
  });
  const expectedFingerprints = {
    sourceSha: expectedSourceSha.toLowerCase(),
    distSha256: await directorySha256(resolve(root, "apps/web/dist")),
    baselineSetSha256: baselines.setSha256,
    policySha256: policySha256(browserQualityPolicyDescriptor()),
    baselines: Object.fromEntries(
      WEB_BROWSER_THEMES.map((theme) => [theme, baselines.entries[theme]]),
    ),
  };
  const evidence = await readEvidenceDocuments({ evidenceDir, runId });
  const validated = validateBrowserQualityEvidence({
    documents: evidence.documents,
    expectedCases: fullBrowserQualityCaseMatrix,
    runId,
    expectedFingerprints,
  });
  const themeReports = {};
  const failures = [];
  for (const theme of WEB_BROWSER_THEMES) {
    const baseline = await auditStructuralBaseline(
      validated.resultsByTheme[theme],
      {
        baselinePath: visualBaselinePaths[theme],
        update: false,
        theme,
      },
    );
    failures.push(
      ...baseline.failures.map((failure) => `${theme}: ${failure}`),
    );
    themeReports[theme] = createBrowserQualityThemeReport({
      browser: validated.fingerprints.chrome.browser,
      baseline: baseline.summary,
      results: validated.resultsByTheme[theme],
    });
    emitProgress(progress, {
      event: "theme-aggregated",
      runId,
      theme,
      cases: validated.resultsByTheme[theme].length,
      baseline: baseline.summary.mode,
      failures: baseline.failures.length,
    });
  }
  const report = {
    ...createBrowserQualityAggregateReport({
      runId,
      fingerprints: validated.fingerprints,
      themeReports,
    }),
    status: failures.length > 0 ? "failed" : "passed",
    failures,
  };
  const finalPath = join(evidence.runRoot, "final.json");
  await atomicWriteJsonExclusive(finalPath, report);
  emitProgress(progress, {
    event: "aggregate-complete",
    runId,
    status: report.status,
    cases: report.totalCases,
    final: finalPath,
  });
  if (failures.length > 0) {
    throw new Error(
      `WEB_BROWSER_AGGREGATE_BASELINE_FAILED\n- ${failures.join("\n- ")}\nFINAL_EVIDENCE:${finalPath}`,
    );
  }
  return { report, finalPath };
}

function parseOptions(args) {
  const known = ["--evidence-dir=", "--run-id=", "--expected-source-sha="];
  const unknown = args.filter(
    (argument) =>
      argument.startsWith("--") &&
      argument !== "--progress" &&
      !known.some((prefix) => argument.startsWith(prefix)),
  );
  assert(
    unknown.length === 0,
    `WEB_BROWSER_UNKNOWN_OPTION:${unknown.join(",")}`,
  );
  const evidenceDir = option(args, "--evidence-dir");
  const runId = option(args, "--run-id");
  const expectedSourceSha = option(args, "--expected-source-sha");
  for (const name of ["--evidence-dir", "--run-id", "--expected-source-sha"]) {
    assert(!args.includes(name), `WEB_BROWSER_OPTION_VALUE_REQUIRED:${name}`);
  }
  assert(
    evidenceDir && runId,
    "WEB_BROWSER_AGGREGATE_ARGS_REQUIRED: --evidence-dir and --run-id",
  );
  return {
    evidenceDir: resolve(root, evidenceDir),
    runId,
    expectedSourceSha: expectedSourceSha ?? sourceRevision(),
    progress: args.includes("--progress"),
  };
}

function option(args, name) {
  const values = args
    .filter((argument) => argument.startsWith(`${name}=`))
    .map((argument) => argument.slice(name.length + 1));
  assert(values.length <= 1, `WEB_BROWSER_OPTION_DUPLICATE:${name}`);
  return values[0] ?? null;
}

function sourceRevision() {
  const configured =
    process.env.BROWSER_QUALITY_SOURCE_SHA ?? process.env.GITHUB_SHA;
  const revision = configured
    ? String(configured).trim()
    : execFileSync("git", ["rev-parse", "HEAD"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
  assert(
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(revision),
    `WEB_BROWSER_INVALID_SOURCE_SHA:${revision}`,
  );
  return revision.toLowerCase();
}

function emitProgress(enabled, event) {
  const line = progressLine(enabled, event);
  if (line) process.stderr.write(`${line}\n`);
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const output = await aggregateBrowserQualityEvidence(
    parseOptions(process.argv.slice(2)),
  );
  console.log(JSON.stringify(output.report, null, 2));
}

export { aggregateBrowserQualityEvidence };

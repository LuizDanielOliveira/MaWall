#!/usr/bin/env node

import { createHash } from "node:crypto";
import {
  lstat,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import {
  GO_PROMOTION_WORKFLOW_ARTIFACT_MANIFEST_PATH,
  createWorkflowArtifactManifest,
} from "./lib/go-promotion-github.mjs";
import { canonicalJson } from "./lib/go-promotion-receipt.mjs";
import { summarizeZapAlertRisks } from "./lib/go-promotion-zap-risk.mjs";
import { parseStrictJson } from "./lib/strict-json.mjs";

const MANIFEST_PATH = GO_PROMOTION_WORKFLOW_ARTIFACT_MANIFEST_PATH;
const FULL_SHA = /^[0-9a-f]{40}$/u;
const SAFE_ARTIFACT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,254}$/u;
const WORKFLOW_PATH =
  /^\.github\/workflows\/[A-Za-z0-9][A-Za-z0-9._/-]*\.ya?ml$/u;
const THEMES = Object.freeze(["dark", "light"]);
// TERCEIRA copia deliberada do numero (as outras duas: scripts/lib/
// web-browser-quality-evidence.mjs, que a matriz exporta, e scripts/lib/
// go-promotion-github.mjs, que confere). O PRODUTOR da prova nao pode importar
// do modulo que produz a prova: seria o mesmo lado dos dois lados da conferencia.
// 185 -> 269 on 24/10/2026: fourteen additional Platform routes, six viewports each.
const CASES_PER_THEME = 269;
const TOTAL_CASES = CASES_PER_THEME * THEMES.length;
const ZAP_TARGET = "https://restaurant-os.up.railway.app";

export class GoWorkflowArtifactManifestError extends Error {
  constructor(code) {
    super(code);
    this.name = "GoWorkflowArtifactManifestError";
    this.code = code;
  }
}

export async function createGoWorkflowArtifactManifest(input) {
  const identity = validateIdentity(input);
  const artifactRoot = resolve(input.artifactRoot);
  let rootStat;
  try {
    rootStat = await lstat(artifactRoot);
  } catch {
    fail("GO_ARTIFACT_ROOT_UNAVAILABLE");
  }
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
    fail("GO_ARTIFACT_ROOT_INVALID");
  }
  const collected = await collectPayloadFiles(artifactRoot);
  if (collected.files.length < 1) fail("GO_ARTIFACT_PAYLOAD_EMPTY");
  const claims = await buildClaims(identity, collected);
  const { document, text } = createWorkflowArtifactManifest({
    claims,
    expected: {
      candidateSha: identity.candidateSha,
      kind: identity.kind,
      name: identity.artifactName,
      runAttempt: identity.runAttempt,
      runId: identity.runId,
      workflowPath: identity.workflowPath,
    },
    files: collected.fileBytes,
  });
  const bytes = text;
  const destination = join(artifactRoot, MANIFEST_PATH);
  const temporary = join(
    artifactRoot,
    `.${MANIFEST_PATH}.${process.pid}.${Date.now()}.tmp`,
  );
  await writeFile(temporary, bytes, {
    encoding: "utf8",
    flag: "wx",
    mode: 0o600,
  });
  try {
    // Aggregate jobs download shard artifacts first. Replace only the exact
    // root sidecar; payload files and the runtime dist are never modified.
    await rm(destination, { force: true });
    await rename(temporary, destination);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
  return Object.freeze({
    document,
    manifestPath: destination,
    sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
  });
}

function validateIdentity(input) {
  if (
    typeof input?.artifactRoot !== "string" ||
    input.artifactRoot.length < 1 ||
    !SAFE_ARTIFACT_NAME.test(input?.artifactName ?? "") ||
    !FULL_SHA.test(input?.candidateSha ?? "") ||
    !["ci", "security"].includes(input?.kind) ||
    !Number.isSafeInteger(input?.runId) ||
    input.runId < 1 ||
    !Number.isSafeInteger(input?.runAttempt) ||
    input.runAttempt < 1 ||
    !WORKFLOW_PATH.test(input?.workflowPath ?? "")
  ) {
    fail("GO_ARTIFACT_IDENTITY_INVALID");
  }
  const artifactType = input.artifactType;
  const suffix = `${input.runId}-${input.runAttempt}`;
  let expectedName;
  let expectedKind;
  let expectedWorkflow;
  if (artifactType === "web-dist") {
    expectedName = `web-browser-dist-${suffix}`;
    expectedKind = "ci";
    expectedWorkflow = ".github/workflows/ci.yml";
  } else if (artifactType === "browser-quality-shard") {
    if (
      !THEMES.includes(input.theme) ||
      !Number.isSafeInteger(input.shardIndex) ||
      input.shardIndex < 1 ||
      input.shardIndex > 4
    ) {
      fail("GO_ARTIFACT_SHARD_IDENTITY_INVALID");
    }
    expectedName = `web-browser-quality-evidence-${input.theme}-${input.shardIndex}-${suffix}`;
    expectedKind = "ci";
    expectedWorkflow = ".github/workflows/ci.yml";
  } else if (artifactType === "browser-quality-aggregate") {
    expectedName = `web-browser-quality-final-${suffix}`;
    expectedKind = "ci";
    expectedWorkflow = ".github/workflows/ci.yml";
  } else if (artifactType === "spdx-sbom") {
    expectedName = `restaurant-os-sbom-${suffix}.spdx.json`;
    expectedKind = "security";
    expectedWorkflow = ".github/workflows/security.yml";
  } else if (artifactType === "zap-baseline") {
    expectedName = `restaurant-os-zap-baseline-${suffix}`;
    expectedKind = "security";
    expectedWorkflow = ".github/workflows/security.yml";
  } else {
    fail("GO_ARTIFACT_TYPE_INVALID");
  }
  if (
    input.artifactName !== expectedName ||
    input.kind !== expectedKind ||
    input.workflowPath !== expectedWorkflow
  ) {
    fail("GO_ARTIFACT_IDENTITY_MISMATCH");
  }
  return Object.freeze({ ...input });
}

async function collectPayloadFiles(artifactRoot) {
  const fileBytes = new Map();
  const files = [];
  const walk = async (directory) => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const absolute = join(directory, entry.name);
      const path = relative(artifactRoot, absolute).split(sep).join("/");
      if (
        path === MANIFEST_PATH ||
        /^\.go-artifact-manifest\.json\./u.test(path)
      ) {
        continue;
      }
      if (entry.isSymbolicLink()) fail("GO_ARTIFACT_SYMLINK_FORBIDDEN");
      if (entry.isDirectory()) {
        await walk(absolute);
        continue;
      }
      if (!entry.isFile() || !safeRelativePath(path)) {
        fail("GO_ARTIFACT_PATH_INVALID");
      }
      const bytes = await readFile(absolute);
      if (bytes.length < 1) fail("GO_ARTIFACT_EMPTY_FILE");
      fileBytes.set(path, bytes);
      files.push({
        path,
        sha256: `sha256:${createHash("sha256").update(bytes).digest("hex")}`,
        sizeInBytes: bytes.length,
      });
    }
  };
  await walk(artifactRoot);
  files.sort((left, right) => left.path.localeCompare(right.path));
  return { fileBytes, files };
}

async function buildClaims(identity, { fileBytes, files }) {
  const runIdentity = `${identity.runId}-${identity.runAttempt}-${identity.candidateSha}`;
  switch (identity.artifactType) {
    case "web-dist": {
      const index = utf8(
        fileBytes.get("index.html"),
        "GO_ARTIFACT_DIST_INDEX_INVALID",
      );
      const version = json(
        fileBytes.get("version.json"),
        "GO_ARTIFACT_DIST_VERSION_INVALID",
      );
      if (
        !index.includes(
          `<meta name="app-commit" content="${identity.candidateSha}" />`,
        ) ||
        !exactKeys(version, [
          "builtAt",
          "commit",
          "configFingerprint",
          "service",
        ]) ||
        version.commit !== identity.candidateSha ||
        version.service !== "restaurant-os-web" ||
        !/^sha256:[0-9a-f]{16}$/u.test(version.configFingerprint ?? "")
      ) {
        fail("GO_ARTIFACT_DIST_IDENTITY_MISMATCH");
      }
      return {
        artifactType: "web-dist",
        entrypoint: "index.html",
        fileCount: files.length,
        sourceSha: identity.candidateSha,
        versionPath: "version.json",
      };
    }
    case "browser-quality-shard": {
      const expectedCases =
        Math.floor((CASES_PER_THEME - identity.shardIndex) / 4) + 1;
      const shardPath = `${runIdentity}/shards/${identity.theme}/shard-${String(
        identity.shardIndex,
      ).padStart(3, "0")}-of-004.json`;
      const shard = json(
        fileBytes.get(shardPath),
        "GO_ARTIFACT_SHARD_SUMMARY_INVALID",
      );
      const casePrefix = `${runIdentity}/cases/${identity.theme}/`;
      const caseFiles = files.filter((entry) =>
        entry.path.startsWith(casePrefix),
      );
      if (
        files.length !== expectedCases + 1 ||
        caseFiles.length !== expectedCases ||
        shard.kind !== "web-browser-quality-shard" ||
        shard.runId !== runIdentity ||
        shard.theme !== identity.theme ||
        shard.status !== "passed" ||
        shard.shard?.index !== identity.shardIndex ||
        shard.shard?.total !== 4 ||
        shard.cases !== expectedCases ||
        !Array.isArray(shard.failedCases) ||
        shard.failedCases.length !== 0 ||
        shard.fingerprints?.sourceSha !== identity.candidateSha
      ) {
        fail("GO_ARTIFACT_SHARD_PAYLOAD_INVALID");
      }
      return {
        artifactType: "browser-quality-shard",
        caseCount: expectedCases,
        failedCases: 0,
        runIdentity,
        shardIndex: identity.shardIndex,
        shardTotal: 4,
        sourceSha: identity.candidateSha,
        theme: identity.theme,
      };
    }
    case "browser-quality-aggregate": {
      const final = json(
        fileBytes.get(`${runIdentity}/final.json`),
        "GO_ARTIFACT_AGGREGATE_INVALID",
      );
      if (
        final.gate !== "web-browser-quality" ||
        final.mode !== "aggregated-evidence" ||
        final.runId !== runIdentity ||
        final.status !== "passed" ||
        final.totalCases !== TOTAL_CASES ||
        final.fingerprints?.sourceSha !== identity.candidateSha ||
        !Array.isArray(final.failures) ||
        final.failures.length !== 0
      ) {
        fail("GO_ARTIFACT_AGGREGATE_INVALID");
      }
      return {
        artifactType: "browser-quality-aggregate",
        failedCases: 0,
        runIdentity,
        sourceSha: identity.candidateSha,
        themes: [...THEMES],
        totalCases: TOTAL_CASES,
      };
    }
    case "spdx-sbom": {
      if (files.length !== 1 || !files[0].path.endsWith(".spdx.json")) {
        fail("GO_ARTIFACT_SBOM_PAYLOAD_INVALID");
      }
      const spdx = json(
        fileBytes.get(files[0].path),
        "GO_ARTIFACT_SBOM_PAYLOAD_INVALID",
      );
      if (
        spdx.spdxVersion !== "SPDX-2.3" ||
        spdx.dataLicense !== "CC0-1.0" ||
        spdx.SPDXID !== "SPDXRef-DOCUMENT" ||
        !Array.isArray(spdx.packages) ||
        spdx.packages.length < 1
      ) {
        fail("GO_ARTIFACT_SBOM_PAYLOAD_INVALID");
      }
      return {
        artifactType: "spdx-sbom",
        documentPath: files[0].path,
        packageCount: spdx.packages.length,
        sourceSha: identity.candidateSha,
        spdxVersion: "SPDX-2.3",
      };
    }
    case "zap-baseline": {
      const allowed = new Set([
        "report_html.html",
        "report_json.json",
        "report_md.md",
      ]);
      if (files.some((entry) => !allowed.has(entry.path))) {
        fail("GO_ARTIFACT_ZAP_PATH_INVALID");
      }
      const report = json(
        fileBytes.get("report_json.json"),
        "GO_ARTIFACT_ZAP_REPORT_INVALID",
      );
      if (!Array.isArray(report.site) || report.site.length < 1) {
        fail("GO_ARTIFACT_ZAP_REPORT_INVALID");
      }
      const alerts = report.site.flatMap((site) => {
        if (
          String(site?.["@name"] ?? "").replace(/\/$/u, "") !== ZAP_TARGET ||
          !Array.isArray(site?.alerts)
        ) {
          fail("GO_ARTIFACT_ZAP_TARGET_MISMATCH");
        }
        return site.alerts;
      });
      let risks;
      try {
        risks = summarizeZapAlertRisks(alerts);
      } catch {
        fail("GO_ARTIFACT_ZAP_RISK_INVALID");
      }
      if (risks.high !== 0 || risks.critical !== 0) {
        fail("GO_ARTIFACT_ZAP_BLOCKING_ALERT");
      }
      return {
        alertCount: alerts.length,
        artifactType: "zap-baseline",
        criticalAlerts: risks.critical,
        highAlerts: risks.high,
        reportPath: "report_json.json",
        sourceSha: identity.candidateSha,
        target: ZAP_TARGET,
      };
    }
    default:
      fail("GO_ARTIFACT_TYPE_INVALID");
  }
}

function parseArguments(args) {
  const allowed = new Set([
    "artifact-name",
    "artifact-root",
    "artifact-type",
    "candidate-sha",
    "kind",
    "run-attempt",
    "run-id",
    "shard-index",
    "theme",
    "workflow-path",
  ]);
  const values = {};
  for (const token of args) {
    if (
      typeof token !== "string" ||
      !token.startsWith("--") ||
      !token.includes("=")
    ) {
      fail("GO_ARTIFACT_ARGUMENT_INVALID");
    }
    const separator = token.indexOf("=");
    const name = token.slice(2, separator);
    const value = token.slice(separator + 1);
    if (!allowed.has(name) || Object.hasOwn(values, name) || value.length < 1) {
      fail("GO_ARTIFACT_ARGUMENT_INVALID");
    }
    values[name] = value;
  }
  for (const name of [
    "artifact-name",
    "artifact-root",
    "artifact-type",
    "candidate-sha",
    "kind",
    "run-attempt",
    "run-id",
    "workflow-path",
  ]) {
    if (!Object.hasOwn(values, name)) fail("GO_ARTIFACT_ARGUMENT_MISSING");
  }
  return {
    artifactName: values["artifact-name"],
    artifactRoot: values["artifact-root"],
    artifactType: values["artifact-type"],
    candidateSha: values["candidate-sha"],
    kind: values.kind,
    runAttempt: integer(values["run-attempt"]),
    runId: integer(values["run-id"]),
    ...(values["shard-index"] === undefined
      ? {}
      : { shardIndex: integer(values["shard-index"]) }),
    ...(values.theme === undefined ? {} : { theme: values.theme }),
    workflowPath: values["workflow-path"],
  };
}

function json(bytes, code) {
  try {
    const value = parseStrictJson(utf8(bytes, code));
    if (!plainObject(value)) fail(code);
    return value;
  } catch (error) {
    if (error instanceof GoWorkflowArtifactManifestError) throw error;
    fail(code);
  }
}

function utf8(bytes, code) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 1) fail(code);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail(code);
  }
}

function exactKeys(value, keys) {
  return (
    plainObject(value) &&
    canonicalJson(Object.keys(value).sort()) === canonicalJson([...keys].sort())
  );
}

function plainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function safeRelativePath(path) {
  return (
    path.length > 0 &&
    path.length <= 512 &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !/[\u0000-\u001f\u007f]/u.test(path) &&
    path
      .split("/")
      .every((part) => part !== "" && part !== "." && part !== "..")
  );
}

function integer(value) {
  if (!/^[1-9][0-9]*$/u.test(value ?? "")) {
    fail("GO_ARTIFACT_INTEGER_INVALID");
  }
  const number = Number(value);
  if (!Number.isSafeInteger(number)) fail("GO_ARTIFACT_INTEGER_INVALID");
  return number;
}

function fail(code) {
  throw new GoWorkflowArtifactManifestError(code);
}

const isEntrypoint =
  Boolean(process.argv[1]) &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const result = await createGoWorkflowArtifactManifest(
    parseArguments(process.argv.slice(2)),
  );
  process.stdout.write(
    `[go-artifact-manifest] PASS artifact=${basename(
      result.document.artifactName,
    )} sha256=${result.sha256}\n`,
  );
}

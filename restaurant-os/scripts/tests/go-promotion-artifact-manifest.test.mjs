import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";

import {
  GoWorkflowArtifactManifestError,
  createGoWorkflowArtifactManifest,
} from "../create-go-workflow-artifact-manifest.mjs";
import { canonicalJson } from "../lib/go-promotion-receipt.mjs";

const SHA = "a".repeat(40);

async function fixtureRoot(t, name) {
  const root = await mkdtemp(join(tmpdir(), `mawall-${name}-`));
  t.after(async () =>
    rm(root, {
      force: true,
      maxRetries: 5,
      recursive: true,
      retryDelay: 50,
    }),
  );
  return root;
}

async function jsonFile(root, path, value) {
  const destination = join(root, ...path.split("/"));
  await mkdir(join(destination, ".."), { recursive: true });
  await writeFile(destination, JSON.stringify(value), "utf8");
}

function casePath(runIdentity, theme, ordinal, id) {
  const identity = createHash("sha256")
    .update(id, "utf8")
    .digest("hex")
    .slice(0, 12);
  return `${runIdentity}/cases/${theme}/case-${String(ordinal + 1).padStart(
    3,
    "0",
  )}-${identity}.json`;
}

function input(root, overrides) {
  return {
    artifactRoot: root,
    candidateSha: SHA,
    runAttempt: 3,
    runId: 42,
    ...overrides,
  };
}

test("producer writes one canonical dist sidecar using the verifier's own builder", async (t) => {
  const root = await fixtureRoot(t, "go-dist");
  await writeFile(
    join(root, "index.html"),
    `<html><head><meta name="app-commit" content="${SHA}" /></head></html>`,
    "utf8",
  );
  await jsonFile(root, "version.json", {
    builtAt: "2026-09-02T02:00:00.000Z",
    commit: SHA,
    configFingerprint: "sha256:0123456789abcdef",
    service: "restaurant-os-web",
  });
  const result = await createGoWorkflowArtifactManifest(
    input(root, {
      artifactName: "web-browser-dist-42-3",
      artifactType: "web-dist",
      kind: "ci",
      workflowPath: ".github/workflows/ci.yml",
    }),
  );
  const bytes = await readFile(join(root, "go-artifact-manifest.json"), "utf8");
  assert.equal(bytes, `${canonicalJson(result.document)}\n`);
  assert.deepEqual(
    result.document.files.map((entry) => entry.path),
    ["index.html", "version.json"],
  );
  assert.equal(result.document.claims.fileCount, 2);
  assert.equal(result.document.status, "PASS");
});

test("producer derives and validates every browser shard payload before PASS", async (t) => {
  const root = await fixtureRoot(t, "go-shard");
  const runIdentity = `42-3-${SHA}`;
  const caseIds = [];
  for (let ordinal = 0; ordinal < 178; ordinal += 4) {
    const id = `case-${ordinal}`;
    caseIds.push(id);
    await jsonFile(root, casePath(runIdentity, "light", ordinal, id), {
      case: { id, ordinal },
      error: null,
      fingerprints: { sourceSha: SHA },
      kind: "web-browser-quality-case",
      runId: runIdentity,
      shard: { index: 1, total: 4 },
      status: "passed",
      theme: "light",
      version: 1,
    });
  }
  await jsonFile(root, `${runIdentity}/shards/light/shard-001-of-004.json`, {
    caseIds,
    cases: caseIds.length,
    failedCases: [],
    fingerprints: { sourceSha: SHA },
    kind: "web-browser-quality-shard",
    runId: runIdentity,
    shard: { index: 1, total: 4 },
    status: "passed",
    theme: "light",
    version: 1,
  });
  const result = await createGoWorkflowArtifactManifest(
    input(root, {
      artifactName: "web-browser-quality-evidence-light-1-42-3",
      artifactType: "browser-quality-shard",
      kind: "ci",
      shardIndex: 1,
      theme: "light",
      workflowPath: ".github/workflows/ci.yml",
    }),
  );
  assert.equal(result.document.claims.caseCount, 45);
  assert.equal(result.document.files.length, 46);
});

test("producer validates the complete 356-case aggregate before adding its sidecar", async (t) => {
  const root = await fixtureRoot(t, "go-aggregate");
  const runIdentity = `42-3-${SHA}`;
  for (const theme of ["light", "dark"]) {
    const byShard = new Map([1, 2, 3, 4].map((index) => [index, []]));
    for (let ordinal = 0; ordinal < 178; ordinal += 1) {
      const shardIndex = (ordinal % 4) + 1;
      const id = `${theme}-case-${ordinal}`;
      byShard.get(shardIndex).push(id);
      await jsonFile(root, casePath(runIdentity, theme, ordinal, id), {
        case: { id, ordinal },
        error: null,
        fingerprints: { sourceSha: SHA },
        kind: "web-browser-quality-case",
        runId: runIdentity,
        shard: { index: shardIndex, total: 4 },
        status: "passed",
        theme,
        version: 1,
      });
    }
    for (const [shardIndex, caseIds] of byShard) {
      await jsonFile(
        root,
        `${runIdentity}/shards/${theme}/shard-${String(shardIndex).padStart(3, "0")}-of-004.json`,
        {
          caseIds,
          cases: caseIds.length,
          failedCases: [],
          fingerprints: { sourceSha: SHA },
          kind: "web-browser-quality-shard",
          runId: runIdentity,
          shard: { index: shardIndex, total: 4 },
          status: "passed",
          theme,
          version: 1,
        },
      );
    }
  }
  await jsonFile(root, `${runIdentity}/final.json`, {
    casesPerTheme: 178,
    failures: [],
    fingerprints: { sourceSha: SHA },
    gate: "web-browser-quality",
    mode: "aggregated-evidence",
    runId: runIdentity,
    status: "passed",
    themes: { dark: {}, light: {} },
    totalCases: 356,
  });
  const result = await createGoWorkflowArtifactManifest(
    input(root, {
      artifactName: "web-browser-quality-final-42-3",
      artifactType: "browser-quality-aggregate",
      kind: "ci",
      workflowPath: ".github/workflows/ci.yml",
    }),
  );
  assert.deepEqual(result.document.claims.themes, ["dark", "light"]);
  assert.equal(result.document.files.length, 365);
});

test("producer derives SPDX and ZAP claims from the exact staged bytes", async (t) => {
  const sbomRoot = await fixtureRoot(t, "go-sbom");
  const sbomName = "restaurant-os-sbom-42-3.spdx.json";
  await jsonFile(sbomRoot, sbomName, {
    SPDXID: "SPDXRef-DOCUMENT",
    creationInfo: { creators: ["Tool: syft"] },
    dataLicense: "CC0-1.0",
    documentNamespace: "https://example.invalid/spdx/42",
    packages: [{ SPDXID: "SPDXRef-Package" }],
    spdxVersion: "SPDX-2.3",
  });
  const sbom = await createGoWorkflowArtifactManifest(
    input(sbomRoot, {
      artifactName: sbomName,
      artifactType: "spdx-sbom",
      kind: "security",
      workflowPath: ".github/workflows/security.yml",
    }),
  );
  assert.equal(sbom.document.claims.packageCount, 1);

  const zapRoot = await fixtureRoot(t, "go-zap");
  await jsonFile(zapRoot, "report_json.json", {
    site: [
      {
        "@name": "https://restaurant-os.up.railway.app/",
        alerts: [
          { riskcode: "2", riskdesc: "Medium (High)" },
          { riskcode: "0", riskdesc: "Informational (High)" },
        ],
      },
    ],
  });
  const zap = await createGoWorkflowArtifactManifest(
    input(zapRoot, {
      artifactName: "restaurant-os-zap-baseline-42-3",
      artifactType: "zap-baseline",
      kind: "security",
      workflowPath: ".github/workflows/security.yml",
    }),
  );
  assert.equal(zap.document.claims.alertCount, 2);
  assert.equal(zap.document.claims.highAlerts, 0);
});

test("ZAP producer blocks real High and invalid risk metadata", async (t) => {
  for (const [name, alert, code] of [
    [
      "high",
      { riskcode: "3", riskdesc: "High (Medium)" },
      "GO_ARTIFACT_ZAP_BLOCKING_ALERT",
    ],
    [
      "mismatch",
      { riskcode: "2", riskdesc: "High (High)" },
      "GO_ARTIFACT_ZAP_RISK_INVALID",
    ],
  ]) {
    const root = await fixtureRoot(t, `go-zap-${name}`);
    await jsonFile(root, "report_json.json", {
      site: [
        {
          "@name": "https://restaurant-os.up.railway.app/",
          alerts: [alert],
        },
      ],
    });
    await assert.rejects(
      createGoWorkflowArtifactManifest(
        input(root, {
          artifactName: "restaurant-os-zap-baseline-42-3",
          artifactType: "zap-baseline",
          kind: "security",
          workflowPath: ".github/workflows/security.yml",
        }),
      ),
      (error) =>
        error instanceof GoWorkflowArtifactManifestError && error.code === code,
    );
  }
});

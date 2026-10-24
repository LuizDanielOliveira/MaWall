import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import {
  auditStructuralBaseline,
  browserQualityPolicyDescriptor,
  fullBrowserQualityCaseMatrix,
  visualBaselinePaths,
} from "../check-web-browser-quality.mjs";
import {
  atomicWriteJsonExclusive,
  createBrowserQualityAggregateReport,
  createBrowserQualityThemeReport,
  createCaseEvidenceDocument,
  createShardEvidenceDocument,
  parseBrowserQualityOptions,
  selectBrowserQualityScope,
  partitionBrowserQualityCases,
  policySha256,
  readEvidenceDocuments,
  validateBrowserQualityEvidence,
  WEB_BROWSER_CASES_PER_THEME,
  WEB_BROWSER_THEMES,
  WEB_BROWSER_TOTAL_CASES,
} from "../lib/web-browser-quality-evidence.mjs";

const runId = "quality-test-run";

test("scope rejects each unknown filter and impossible route/viewport pairs", () => {
  const pages = [{ path: "/platform" }, { path: "/platform/clients" }];
  const viewports = [{ name: "desktop" }, { name: "mobile", phone: true }];
  assert.throws(
    () =>
      selectBrowserQualityScope(pages, viewports, {
        requestedRoutes: ["/platform", "/platform/missing"],
      }),
    /UNKNOWN_ROUTE_FILTER:\/platform\/missing/,
  );
  assert.throws(
    () =>
      selectBrowserQualityScope(pages, viewports, {
        requestedViewports: ["desktop", "missing"],
      }),
    /UNKNOWN_VIEWPORT_FILTER:missing/,
  );
  assert.throws(
    () =>
      selectBrowserQualityScope(pages, viewports, {
        requestedRoutes: ["/platform"],
        requestedViewports: ["mobile"],
      }),
    /WITHOUT_ELIGIBLE_VIEWPORT/,
  );
  assert.deepEqual(
    selectBrowserQualityScope(pages, viewports, {
      requestedRoutes: ["/platform"],
      requestedViewports: ["desktop"],
    }),
    { pages: [pages[0]], viewports: [viewports[0]] },
  );
});

test("Platform matrix has six global routes and all ten tenant destinations in six supported viewports", () => {
  const cases = fullBrowserQualityCaseMatrix.filter((entry) =>
    entry.path.startsWith("/platform"),
  );
  const paths = [...new Set(cases.map((entry) => entry.path))];
  assert.equal(paths.length, 16);
  assert.equal(cases.length, 96);
  assert.equal(
    paths.filter((path) => path.startsWith("/platform/tenants/")).length,
    10,
  );
  assert.ok(
    cases.every(
      (entry) =>
        entry.page.readySelector.startsWith("[data-platform-page=") &&
        !entry.page.readySelector.includes("drawer"),
    ),
  );
});

test("settings readiness excludes the lazy fallback in every viewport", () => {
  const requireWeb = createRequire(
    new URL("../../apps/web/package.json", import.meta.url),
  );
  const { JSDOM } = requireWeb("jsdom");
  const dom = new JSDOM(
    '<main><div class="set-page"><div class="set-body"><p class="skit-loading" role="status">Carregando configurações…</p></div></div></main>',
  );
  try {
    const settingsCases = fullBrowserQualityCaseMatrix.filter(
      (entry) => entry.path === "/app/settings",
    );
    assert.equal(settingsCases.length, 7);
    for (const entry of settingsCases) {
      assert.equal(
        dom.window.document.querySelector(entry.page.readySelector),
        null,
        `${entry.id} must not accept the lazy fallback`,
      );
    }
    dom.window.document.querySelector(".set-body").innerHTML =
      '<section class="skit-shell"><button>Ver como aparece</button></section>';
    for (const entry of settingsCases) {
      assert.equal(
        dom.window.document.querySelector(entry.page.readySelector)?.className,
        "skit-shell",
        `${entry.id} waits for the editor shell`,
      );
    }
  } finally {
    dom.window.close();
  }
});

test("canonical 269-case matrix partitions every N without duplicates or gaps", () => {
  assert.equal(
    fullBrowserQualityCaseMatrix.length,
    WEB_BROWSER_CASES_PER_THEME,
  );
  for (let total = 1; total <= 19; total += 1) {
    const shards = Array.from({ length: total }, (_, zeroIndex) =>
      partitionBrowserQualityCases(fullBrowserQualityCaseMatrix, {
        index: zeroIndex + 1,
        total,
      }),
    );
    const flattened = shards.flat();
    assert.equal(flattened.length, WEB_BROWSER_CASES_PER_THEME);
    assert.equal(new Set(flattened.map((entry) => entry.id)).size, 269);
    assert.deepEqual(
      [...flattened].sort((left, right) => left.ordinal - right.ordinal),
      fullBrowserQualityCaseMatrix,
    );
    const sizes = shards.map((entries) => entries.length);
    assert.equal(Math.max(...sizes) - Math.min(...sizes) <= 1, true);
  }
});

test("CLI keeps integral defaults and rejects unsafe shard combinations", () => {
  assert.deepEqual(parseBrowserQualityOptions([]), {
    theme: "light",
    shard: null,
    evidenceDir: null,
    runId: null,
    progress: false,
    updateBaseline: false,
    requestedRoutes: [],
    requestedViewports: [],
    scopedAudit: false,
  });
  assert.equal(parseBrowserQualityOptions(["--theme=dark"]).theme, "dark");
  assert.throws(
    () => parseBrowserQualityOptions(["--shard=1/4"]),
    /WEB_BROWSER_SHARD_EVIDENCE_REQUIRED/u,
  );
  assert.throws(
    () =>
      parseBrowserQualityOptions([
        "--shard=1/4",
        "--evidence-dir=evidence",
        "--run-id=test",
        "--route=\/login",
      ]),
    /WEB_BROWSER_SHARD_SCOPE_FORBIDDEN/u,
  );
  assert.throws(
    () => parseBrowserQualityOptions(["--theme=sepia"]),
    /WEB_BROWSER_INVALID_THEME/u,
  );
  assert.throws(
    () => parseBrowserQualityOptions(["--force"]),
    /WEB_BROWSER_UNKNOWN_OPTION/u,
  );
});

test("killed atomic write and missing case are rejected as partial evidence", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "web-quality-evidence-test-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const runRoot = join(directory, runId);
  await mkdir(runRoot, { recursive: true });
  await writeFile(
    join(runRoot, "case.json.tmp-killed-process"),
    '{"partial":true',
    "utf8",
  );
  await assert.rejects(
    readEvidenceDocuments({ evidenceDir: directory, runId }),
    /WEB_BROWSER_EVIDENCE_PARTIAL_FILE/u,
  );

  const complete = evidenceFixture({ shardTotal: 4 });
  complete.documents.splice(
    complete.documents.findIndex(
      (entry) => entry.kind === "web-browser-quality-case",
    ),
    1,
  );
  assert.throws(
    () =>
      validateBrowserQualityEvidence({
        documents: complete.documents,
        expectedCases: fullBrowserQualityCaseMatrix,
        runId,
      }),
    /WEB_BROWSER_EVIDENCE_CASE_COUNT:537\/538/u,
  );
});

test("atomic JSON publication never overwrites prior evidence", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "web-quality-atomic-test-"));
  t.after(() => rm(directory, { force: true, recursive: true }));
  const target = join(directory, "evidence.json");
  await atomicWriteJsonExclusive(target, { complete: true });
  await assert.rejects(
    atomicWriteJsonExclusive(target, { complete: false }),
    /WEB_BROWSER_EVIDENCE_ALREADY_EXISTS/u,
  );
});

test("aggregator rejects mixed SHA, dist, baseline, policy and Chrome", async (t) => {
  const mutations = [
    [
      "source SHA",
      (entry) => (entry.fingerprints.sourceSha = "b".repeat(40)),
      /MIXED_SOURCESHA/u,
    ],
    [
      "dist",
      (entry) => (entry.fingerprints.distSha256 = "b".repeat(64)),
      /MIXED_DISTSHA256/u,
    ],
    [
      "baseline set",
      (entry) => (entry.fingerprints.baselineSetSha256 = "b".repeat(64)),
      /MIXED_BASELINESETSHA256/u,
    ],
    [
      "selected baseline",
      (entry) => (entry.fingerprints.baselineSha256 = "b".repeat(64)),
      /MIXED_BASELINESHA256:light/u,
    ],
    [
      "policy",
      (entry) => (entry.fingerprints.policySha256 = "b".repeat(64)),
      /MIXED_POLICYSHA256/u,
    ],
    [
      "Chrome",
      (entry) => {
        entry.fingerprints.chrome = {
          ...entry.fingerprints.chrome,
          browser: "Chrome/999.0.0.0",
        };
        entry.fingerprints.chromeSha256 = "b".repeat(64);
      },
      /MIXED_CHROMESHA256/u,
    ],
  ];
  for (const [name, mutate, expected] of mutations) {
    await t.test(name, () => {
      const fixture = evidenceFixture({ shardTotal: 4 });
      const selected = fixture.documents.find(
        (entry) =>
          entry.kind === "web-browser-quality-case" && entry.theme === "light",
      );
      mutate(selected);
      assert.throws(
        () =>
          validateBrowserQualityEvidence({
            documents: fixture.documents,
            expectedCases: fullBrowserQualityCaseMatrix,
            runId,
          }),
        expected,
      );
    });
  }
});

test("aggregator rejects incomplete or mixed shard manifests", () => {
  const missing = evidenceFixture({ shardTotal: 4 });
  missing.documents.splice(
    missing.documents.findIndex(
      (entry) =>
        entry.kind === "web-browser-quality-shard" &&
        entry.theme === "dark" &&
        entry.shard.index === 4,
    ),
    1,
  );
  assert.throws(
    () =>
      validateBrowserQualityEvidence({
        documents: missing.documents,
        expectedCases: fullBrowserQualityCaseMatrix,
        runId,
      }),
    /WEB_BROWSER_EVIDENCE_SHARD_COUNT:dark:3\/4/u,
  );

  const mixed = evidenceFixture({ shardTotal: 4 });
  const selected = mixed.documents.find(
    (entry) =>
      entry.kind === "web-browser-quality-shard" && entry.theme === "dark",
  );
  selected.shard.total = 5;
  assert.throws(
    () =>
      validateBrowserQualityEvidence({
        documents: mixed.documents,
        expectedCases: fullBrowserQualityCaseMatrix,
        runId,
      }),
    /WEB_BROWSER_EVIDENCE_MIXED_SHARD_TOTAL:dark/u,
  );
});

test("aggregator rejects a forged Chrome payload even when all files agree", () => {
  const fixture = evidenceFixture({ shardTotal: 4 });
  for (const document of fixture.documents) {
    document.fingerprints.chrome = {
      ...document.fingerprints.chrome,
      browser: "Chrome/forged",
    };
  }
  assert.throws(
    () =>
      validateBrowserQualityEvidence({
        documents: fixture.documents,
        expectedCases: fullBrowserQualityCaseMatrix,
        runId,
      }),
    /WEB_BROWSER_EVIDENCE_CHROME_FINGERPRINT_INVALID/u,
  );
});

test("integral theme report has parity with the exact aggregate", () => {
  const fixture = evidenceFixture({ shardTotal: 7 });
  const validated = validateBrowserQualityEvidence({
    documents: fixture.documents,
    expectedCases: fullBrowserQualityCaseMatrix,
    runId,
  });
  const themeReports = Object.fromEntries(
    WEB_BROWSER_THEMES.map((theme) => [
      theme,
      createBrowserQualityThemeReport({
        browser: validated.fingerprints.chrome.browser,
        baseline: {
          mode: "verified",
          path: `scripts/baselines/web-browser-quality${theme === "dark" ? ".dark" : ""}.json`,
          entries: WEB_BROWSER_CASES_PER_THEME,
        },
        results: validated.resultsByTheme[theme],
      }),
    ]),
  );
  const aggregate = createBrowserQualityAggregateReport({
    runId,
    fingerprints: validated.fingerprints,
    themeReports,
  });
  assert.equal(aggregate.totalCases, WEB_BROWSER_TOTAL_CASES);
  assert.deepEqual(aggregate.themes.light, themeReports.light);
  assert.deepEqual(aggregate.themes.dark, themeReports.dark);
  assert.equal(aggregate.themes.light.pages.length, 269);
  assert.equal(aggregate.themes.dark.pages.length, 269);
});

test("baseline verifier preserves existing contracts and refuses every unreviewed new case", async () => {
  for (const theme of WEB_BROWSER_THEMES) {
    const baselineContents = await readFile(visualBaselinePaths[theme], "utf8");
    const baseline = JSON.parse(baselineContents);
    const existingCases = fullBrowserQualityCaseMatrix.filter(
      (entry) => baseline.entries[entry.id],
    );
    const results = existingCases.map((caseDefinition) => {
      const contract = baseline.entries[caseDefinition.id].contract;
      return {
        ...resultFor(caseDefinition),
        readySelector: contract.readySelector,
        visual: {
          ...resultFor(caseDefinition).visual,
          structure: {
            readyVisible: contract.readyVisible,
            readyElement: contract.readyElement,
            mainVisible: contract.mainVisible,
            h1Text: contract.h1Text,
            visibleTextLength: contract.stableVisibleTextLengthBand,
            volatileTextLength: 0,
            visibleInteractiveCount: contract.visibleInteractiveCount,
            visibleSectionCount: contract.visibleSectionCount,
            visibleDialogCount: contract.visibleDialogCount,
            visibleLandmarkCount: contract.visibleLandmarkCount,
            visualAnchors: contract.visualAnchors,
          },
        },
      };
    });
    const verified = await auditStructuralBaseline(results, {
      baselinePath: visualBaselinePaths[theme],
      update: false,
      theme,
    });
    assert.deepEqual(verified.failures, []);
    assert.equal(verified.summary.mode, "verified");
    assert.equal(verified.summary.entries, existingCases.length);
    const missingCases = fullBrowserQualityCaseMatrix.filter(
      (entry) => !baseline.entries[entry.id],
    );
    if (missingCases.length) {
      const expanded = await auditStructuralBaseline(
        [...results, ...missingCases.map(resultFor)],
        { baselinePath: visualBaselinePaths[theme], update: false, theme },
      );
      for (const entry of missingCases)
        assert.ok(
          expanded.failures.some(
            (failure) =>
              failure === `structural baseline has no entry for ${entry.id}`,
          ),
        );
    }

    // A fresh Menu client mount changes only opaque namespaces. The actual
    // immutable baselines remain compatible with the new semantic comparator.
    const renamed = structuredClone(results);
    for (const result of renamed.filter(
      (entry) => entry.path === "/app/menu",
    )) {
      const namespaces = new Map();
      for (const anchor of result.visual.structure.visualAnchors) {
        if (typeof anchor.id !== "string") continue;
        anchor.id = anchor.id.replace(/^_r_[0-9a-v]+_/, (prefix) => {
          if (!namespaces.has(prefix))
            namespaces.set(prefix, `_r_a${namespaces.size}_`);
          return namespaces.get(prefix);
        });
      }
      assert.equal(namespaces.size, 2);
    }
    const renamedVerification = await auditStructuralBaseline(renamed, {
      baselinePath: visualBaselinePaths[theme],
      update: false,
      theme,
    });
    assert.deepEqual(renamedVerification.failures, []);
    assert.equal(
      await readFile(visualBaselinePaths[theme], "utf8"),
      baselineContents,
    );
  }
});

test("Menu accessibility policy changes the evidence fingerprint without changing baseline schema", () => {
  const current = browserQualityPolicyDescriptor();
  const previous = {
    ...current,
    accessibilityChecks: current.accessibilityChecks.filter(
      (check) => !check.startsWith("Menu workspace and mode tabs"),
    ),
  };
  assert.equal(
    current.accessibilityChecks.length,
    previous.accessibilityChecks.length + 1,
  );
  assert.equal(current.structuralBaselineVersion, 2);
  const currentHash = policySha256(current);
  const previousHash = policySha256(previous);
  assert.notEqual(currentHash, previousHash);
  const fixture = evidenceFixture({ shardTotal: 1 });
  for (const document of fixture.documents)
    document.fingerprints.policySha256 = currentHash;
  assert.doesNotThrow(() =>
    validateBrowserQualityEvidence({
      documents: fixture.documents,
      expectedCases: fullBrowserQualityCaseMatrix,
      runId,
      expectedFingerprints: { policySha256: currentHash },
    }),
  );
  assert.throws(
    () =>
      validateBrowserQualityEvidence({
        documents: fixture.documents,
        expectedCases: fullBrowserQualityCaseMatrix,
        runId,
        expectedFingerprints: { policySha256: previousHash },
      }),
    /LOCAL_POLICYSHA256_MISMATCH/,
  );
});

test("authoritative root CI shards both themes and aggregates all evidence", async () => {
  const workflowPath = new URL(
    "../../../.github/workflows/ci.yml",
    import.meta.url,
  );
  const workflow = await readFile(workflowPath, "utf8");
  assert.match(workflow, /browser-quality-shard:/u);
  assert.match(workflow, /theme: \[light, dark\]/u);
  assert.match(workflow, /shard: \[1, 2, 3, 4\]/u);
  assert.match(
    workflow,
    /--shard=\$\{\{ matrix\.shard \}\}\/4[\s\S]*--progress/u,
  );
  assert.match(workflow, /browser-quality-aggregate:/u);
  assert.match(
    workflow,
    /aggregate-web-browser-quality-evidence\.mjs[\s\S]*--expected-source-sha=\$\{\{ env\.CANDIDATE_SHA \}\}/u,
  );
  assert.match(
    workflow,
    /actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4\.6\.2/u,
  );
  assert.match(
    workflow,
    /actions\/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093 # v4\.3\.0/u,
  );
});

function evidenceFixture({ shardTotal }) {
  const documents = [];
  for (const theme of WEB_BROWSER_THEMES) {
    const fingerprints = fingerprintsFor(theme);
    const byShard = new Map();
    for (let index = 1; index <= shardTotal; index += 1) {
      byShard.set(index, []);
    }
    for (const caseDefinition of fullBrowserQualityCaseMatrix) {
      const index = (caseDefinition.ordinal % shardTotal) + 1;
      const document = createCaseEvidenceDocument({
        runId,
        theme,
        shard: { index, total: shardTotal },
        caseDefinition,
        fingerprints,
        completedAt: "2026-08-13T12:00:00.000Z",
        result: resultFor(caseDefinition),
      });
      documents.push(document);
      byShard.get(index).push(document);
    }
    for (let index = 1; index <= shardTotal; index += 1) {
      documents.push(
        createShardEvidenceDocument({
          runId,
          theme,
          shard: { index, total: shardTotal },
          fingerprints,
          caseDocuments: byShard.get(index),
          completedAt: "2026-08-13T12:30:00.000Z",
        }),
      );
    }
  }
  return { documents };
}

function fingerprintsFor(theme) {
  return {
    sourceSha: "a".repeat(40),
    distSha256: "1".repeat(64),
    baselineSetSha256: "2".repeat(64),
    baselinePath: `scripts/baselines/web-browser-quality${theme === "dark" ? ".dark" : ""}.json`,
    baselineSha256: theme === "dark" ? "3".repeat(64) : "4".repeat(64),
    policySha256: "5".repeat(64),
    chrome: {
      browser: "Chrome/150.0.7871.128",
      protocolVersion: "1.3",
      userAgent: "quality-agent",
      v8Version: "15.0",
      webKitVersion: "537.36",
    },
    chromeSha256:
      "782fda2b124cf5f679c0b699f01ded9e263e2997b23165b9fa2917d949e97a96",
  };
}

function resultFor(caseDefinition) {
  return {
    path: caseDefinition.path,
    readySelector: caseDefinition.page.readySelector,
    viewport: caseDefinition.viewportName,
    finalUrl: `http://127.0.0.1${caseDefinition.path}`,
    performance: {
      cumulativeLayoutShift: 0,
      largestContentfulPaintMs: 1,
      loadMs: 1,
      transferBytes: 1,
      scriptTransferBytes: 1,
      stylesheetTransferBytes: 1,
    },
    visual: {
      screenshotBytes: 2_048,
      screenshotSha256: "7".repeat(64),
      structuralSha256: "8".repeat(64),
      structure: {},
    },
    interaction: { checks: [], failures: [] },
    failures: [],
  };
}

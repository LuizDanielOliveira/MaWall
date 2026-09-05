import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  link,
  mkdir,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import {
  caseScreenshotDirectory,
  validateCaseScreenshotArtifacts,
} from "./web-browser-screenshots.mjs";

export const WEB_BROWSER_EVIDENCE_VERSION = 1;
export const WEB_BROWSER_CASES_PER_THEME = 178;
export const WEB_BROWSER_TOTAL_CASES = 356;
export const WEB_BROWSER_THEMES = Object.freeze(["light", "dark"]);

export const WEB_BROWSER_SCREENSHOT_POLICY =
  "Evidence runs retain initial and interaction PNGs by run attempt, theme and case. Recorded paths, sizes and SHA-256 digests are verified; cross-machine pixel equality is not a gate.";

export const WEB_BROWSER_ACCESSIBILITY_CHECKS = Object.freeze([
  "document language and viewport",
  "landmarks and heading hierarchy",
  "accessible controls and images",
  "duplicate ids and ARIA focus traps",
  "keyboard focus visibility",
  "WCAG AA text contrast",
  "horizontal overflow at mobile and desktop widths",
  "deterministic screenshot capture with SHA-256 evidence",
  "floor selection keeps its target visible outside contextual safe insets",
  "floor locator stays out of the permanent canvas and opens on demand",
  "floor movement radar is confined to Flow mode",
  "floor command rail remains reachable without browser zoom",
  "table primary action opens its operational modal",
  "free and occupied table flows use the v2 modal surface",
  "MFA fits every viewport without global page scrolling",
  "three-level navigation preserves rail proportions, containment and dialog bounds",
  "alert bell badge and dropdown stay inside their composition",
  "delivery uses vector vehicle markers without emoji",
  "delivery courier action opens its accessible modal",
  "legacy customer, reservation, access and platform dialogs stay contained, trap focus and restore their trigger",
  "short laptop viewport validates sticky actions and internal dialog scrolling",
  "font readiness and image decode before screenshot capture",
  "cross-machine Chromium baseline with geometry, color, border and radius evidence",
  "fatal-runtime-error and unhandled-rejection detection",
]);

/**
 * Materializa a matriz na mesma ordem historica do gate: viewport por fora,
 * rota por dentro. O ordinal vira a autoridade de particionamento; nenhum
 * shard depende de hash aleatorio ou da ordem em que processos terminam.
 */
export function buildBrowserQualityCaseMatrix(pages, viewports) {
  const cases = [];
  for (const viewport of viewports) {
    for (const page of pages) {
      if (!isEligibleBrowserQualityCase(page, viewport)) continue;
      const id = `${viewport.name}:${page.path}`;
      cases.push({
        id,
        ordinal: cases.length,
        page,
        viewport,
        path: page.path,
        viewportName: viewport.name,
      });
    }
  }
  const ids = new Set(cases.map((entry) => entry.id));
  assert(ids.size === cases.length, "WEB_BROWSER_MATRIX_DUPLICATE_CASE_ID");
  return cases;
}

export function isEligibleBrowserQualityCase(page, viewport) {
  if (viewport.waiterOnly && !page.path.startsWith("/waiter/")) return false;
  if (page.waiterMobileOnly && !viewport.phone) return false;
  if (page.phoneOnly && !viewport.phone) return false;
  if (
    viewport.phone &&
    !page.phoneOnly &&
    !page.path.startsWith("/waiter/") &&
    page.path !== "/login" &&
    !page.consultation
  ) {
    return false;
  }
  return true;
}

export function parseShardSpec(raw) {
  const match = /^(\d+)\/(\d+)$/u.exec(String(raw ?? ""));
  assert(match, "WEB_BROWSER_INVALID_SHARD: use --shard=<index>/<total>");
  const index = Number(match[1]);
  const total = Number(match[2]);
  assert(
    Number.isSafeInteger(index) &&
      Number.isSafeInteger(total) &&
      index >= 1 &&
      total >= 1 &&
      index <= total,
    "WEB_BROWSER_INVALID_SHARD: index must be between 1 and total",
  );
  return { index, total };
}

export function partitionBrowserQualityCases(cases, shard) {
  const normalized = typeof shard === "string" ? parseShardSpec(shard) : shard;
  assert(
    normalized &&
      Number.isSafeInteger(normalized.index) &&
      Number.isSafeInteger(normalized.total) &&
      normalized.index >= 1 &&
      normalized.index <= normalized.total,
    "WEB_BROWSER_INVALID_SHARD",
  );
  return cases.filter(
    (entry) => entry.ordinal % normalized.total === normalized.index - 1,
  );
}

export function parseBrowserQualityOptions(args, { cwd = process.cwd() } = {}) {
  const knownFlags = new Set(["--progress", "--update-baseline"]);
  const knownOptions = [
    "--theme=",
    "--shard=",
    "--evidence-dir=",
    "--run-id=",
    "--route=",
    "--viewport=",
  ];
  const unknown = args.filter(
    (argument) =>
      argument.startsWith("--") &&
      !knownFlags.has(argument) &&
      !knownOptions.some((prefix) => argument.startsWith(prefix)),
  );
  assert(
    unknown.length === 0,
    `WEB_BROWSER_UNKNOWN_OPTION:${unknown.join(",")}`,
  );
  const themeValue = singleOption(args, "--theme");
  const shardValue = singleOption(args, "--shard");
  const evidenceValue = singleOption(args, "--evidence-dir");
  const runIdValue = singleOption(args, "--run-id");
  const requestedRoutes = repeatedOption(args, "--route");
  const requestedViewports = repeatedOption(args, "--viewport");
  const theme = themeValue ?? "light";
  assert(
    WEB_BROWSER_THEMES.includes(theme),
    `WEB_BROWSER_INVALID_THEME:${theme}`,
  );
  const shard = shardValue ? parseShardSpec(shardValue) : null;
  const evidenceDir = evidenceValue ? resolve(cwd, evidenceValue) : null;
  const runId = runIdValue ?? null;
  assert(
    Boolean(evidenceDir) === Boolean(runId),
    "WEB_BROWSER_EVIDENCE_ARGS_INCOMPLETE: --evidence-dir and --run-id are required together",
  );
  if (runId) validateRunId(runId);
  if (shard) {
    assert(
      evidenceDir && runId,
      "WEB_BROWSER_SHARD_EVIDENCE_REQUIRED: --shard requires --evidence-dir and --run-id",
    );
    assert(
      requestedRoutes.length === 0 && requestedViewports.length === 0,
      "WEB_BROWSER_SHARD_SCOPE_FORBIDDEN: shards always partition the canonical full matrix",
    );
    assert(
      !args.includes("--update-baseline"),
      "WEB_BROWSER_SHARD_BASELINE_UPDATE_FORBIDDEN",
    );
  }
  if (evidenceDir) {
    assert(
      requestedRoutes.length === 0 && requestedViewports.length === 0,
      "WEB_BROWSER_EVIDENCE_SCOPE_FORBIDDEN: aggregate evidence requires the canonical full matrix",
    );
    assert(
      !args.includes("--update-baseline"),
      "WEB_BROWSER_EVIDENCE_BASELINE_UPDATE_FORBIDDEN",
    );
  }
  for (const name of ["--theme", "--shard", "--evidence-dir", "--run-id"]) {
    assert(!args.includes(name), `WEB_BROWSER_OPTION_VALUE_REQUIRED:${name}`);
  }
  return {
    theme,
    shard,
    evidenceDir,
    runId,
    progress: args.includes("--progress"),
    updateBaseline: args.includes("--update-baseline"),
    requestedRoutes,
    requestedViewports,
    scopedAudit: requestedRoutes.length > 0 || requestedViewports.length > 0,
  };
}

export function validateRunId(runId) {
  assert(
    /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u.test(String(runId)),
    "WEB_BROWSER_INVALID_RUN_ID",
  );
  return runId;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value));
}

export function policySha256(policy) {
  return sha256(Buffer.from(canonicalJson(policy), "utf8"));
}

export async function directorySha256(directory) {
  const absolute = resolve(directory);
  assert(existsSync(absolute), `WEB_BROWSER_DIST_MISSING:${absolute}`);
  const files = await listFiles(absolute);
  assert(files.length > 0, `WEB_BROWSER_DIST_EMPTY:${absolute}`);
  const hash = createHash("sha256");
  for (const file of files) {
    const label = relative(absolute, file).replaceAll("\\", "/");
    const content = await readFile(file);
    hash.update(`${label.length}:${label}\0${content.byteLength}:`, "utf8");
    hash.update(content);
    hash.update("\0", "utf8");
  }
  return hash.digest("hex");
}

export async function baselineFingerprints({ root, baselinePaths }) {
  const entries = {};
  for (const theme of WEB_BROWSER_THEMES) {
    const path = resolve(baselinePaths[theme]);
    assert(existsSync(path), `WEB_BROWSER_BASELINE_MISSING:${theme}:${path}`);
    entries[theme] = {
      path: relative(root, path).replaceAll("\\", "/"),
      sha256: sha256(await readFile(path)),
    };
  }
  return {
    entries,
    setSha256: sha256(Buffer.from(canonicalJson(entries), "utf8")),
  };
}

export function chromeFingerprint(version) {
  const chrome = {
    browser: String(version?.Browser ?? ""),
    protocolVersion: String(version?.["Protocol-Version"] ?? ""),
    userAgent: String(version?.["User-Agent"] ?? ""),
    v8Version: String(version?.["V8-Version"] ?? ""),
    webKitVersion: String(version?.["WebKit-Version"] ?? ""),
  };
  assert(chrome.browser.length > 0, "WEB_BROWSER_CHROME_VERSION_MISSING");
  return {
    chrome,
    chromeSha256: sha256(Buffer.from(canonicalJson(chrome), "utf8")),
  };
}

export async function createEvidenceFingerprints({
  root,
  theme,
  sourceSha,
  distDirectory,
  baselinePaths,
  policy,
  browserVersion,
}) {
  assert(
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(sourceSha),
    `WEB_BROWSER_INVALID_SOURCE_SHA:${sourceSha}`,
  );
  const baselines = await baselineFingerprints({ root, baselinePaths });
  const chrome = chromeFingerprint(browserVersion);
  return {
    sourceSha,
    distSha256: await directorySha256(distDirectory),
    baselineSetSha256: baselines.setSha256,
    baselinePath: baselines.entries[theme].path,
    baselineSha256: baselines.entries[theme].sha256,
    policySha256: policySha256(policy),
    ...chrome,
  };
}

export function createCaseEvidenceDocument({
  runId,
  theme,
  shard,
  caseDefinition,
  fingerprints,
  result = null,
  error = null,
  screenshots = [],
  screenshotArtifact = null,
  completedAt = new Date().toISOString(),
}) {
  validateRunId(runId);
  assert(
    WEB_BROWSER_THEMES.includes(theme),
    "WEB_BROWSER_EVIDENCE_THEME_INVALID",
  );
  const failures = Array.isArray(result?.failures) ? result.failures : [];
  const status = error ? "error" : failures.length > 0 ? "failed" : "passed";
  return {
    version: WEB_BROWSER_EVIDENCE_VERSION,
    kind: "web-browser-quality-case",
    runId,
    theme,
    shard: { index: shard.index, total: shard.total },
    case: {
      id: caseDefinition.id,
      ordinal: caseDefinition.ordinal,
      path: caseDefinition.path,
      viewport: caseDefinition.viewportName,
    },
    status,
    completedAt,
    fingerprints: canonicalize(fingerprints),
    result,
    screenshots,
    screenshotArtifact,
    error: error
      ? error instanceof Error
        ? error.message
        : String(error)
      : null,
  };
}

export function createShardEvidenceDocument({
  runId,
  theme,
  shard,
  fingerprints,
  caseDocuments,
  completedAt = new Date().toISOString(),
}) {
  validateRunId(runId);
  const failed = caseDocuments.filter((entry) => entry.status !== "passed");
  return {
    version: WEB_BROWSER_EVIDENCE_VERSION,
    kind: "web-browser-quality-shard",
    runId,
    theme,
    shard: { index: shard.index, total: shard.total },
    status: failed.length > 0 ? "failed" : "passed",
    completedAt,
    fingerprints: canonicalize(fingerprints),
    caseIds: caseDocuments.map((entry) => entry.case.id),
    cases: caseDocuments.length,
    failedCases: failed.map((entry) => entry.case.id),
  };
}

export async function writeCaseEvidence({ evidenceDir, document }) {
  const target = caseEvidencePath(evidenceDir, document);
  await atomicWriteJsonExclusive(target, document);
  return target;
}

export async function writeCaseScreenshotEvidence({
  evidenceDir,
  runId,
  theme,
  caseDefinition,
  name,
  bytes,
}) {
  validateRunId(runId);
  assert(
    /^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/u.test(name),
    "WEB_BROWSER_SCREENSHOT_NAME_INVALID",
  );
  const directory = caseScreenshotDirectory({ theme, case: caseDefinition });
  const path = `${directory}/${name}`;
  const target = safeEvidencePath(evidenceDir, runId, path);
  await atomicWriteExclusive(target, bytes);
  return { path, bytes: bytes.length, sha256: sha256(bytes) };
}

/** Separate visual artifact: canonical GO JSON files and parsers stay intact. */
export async function writeCaseScreenshotManifest({ evidenceDir, document }) {
  const directory = caseScreenshotDirectory(document);
  const name = directory.split("/").at(-1);
  const target = safeEvidencePath(
    evidenceDir,
    document.runId,
    "manifests",
    document.theme,
    `${name}.json`,
  );
  const manifest = {
    version: 1,
    kind: "web-browser-quality-screenshots",
    runId: document.runId,
    artifact: document.screenshotArtifact,
    sourceSha: document.fingerprints.sourceSha,
    theme: document.theme,
    case: document.case,
    status: document.status,
    completedAt: document.completedAt,
    screenshots: document.screenshots,
    visual: document.result?.visual ?? null,
  };
  await atomicWriteJsonExclusive(target, manifest);
  return target;
}

/** Reopen the separately downloaded visual artifact and verify every PNG. */
export async function readScreenshotEvidence({
  evidenceDir,
  runId,
  sourceSha,
}) {
  validateRunId(runId);
  assert(
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(sourceSha ?? ""),
    "WEB_BROWSER_VISUAL_SOURCE_SHA_INVALID",
  );
  const runRoot = safeEvidencePath(evidenceDir, runId);
  const files = await listFiles(runRoot);
  const manifests = [];
  const fileBytes = new Map();
  for (const file of files) {
    const label = relative(runRoot, file).replaceAll("\\", "/");
    const bytes = await readFile(file);
    if (label.endsWith(".png")) {
      fileBytes.set(label, bytes);
      continue;
    }
    assert(
      /^manifests\/(light|dark)\/case-[0-9]{3}-[a-f0-9]{12}\.json$/u.test(
        label,
      ),
      `WEB_BROWSER_VISUAL_UNEXPECTED_FILE:${label}`,
    );
    const manifest = JSON.parse(bytes.toString("utf8"));
    assert(
      manifest.version === 1 &&
        manifest.kind === "web-browser-quality-screenshots" &&
        manifest.runId === runId &&
        manifest.sourceSha === sourceSha,
      "WEB_BROWSER_VISUAL_IDENTITY_MISMATCH",
    );
    const expected =
      caseScreenshotDirectory(manifest).replace("screenshots/", "manifests/") +
      ".json";
    assert(label === expected, "WEB_BROWSER_VISUAL_CASE_PATH_MISMATCH");
    manifests.push(manifest);
  }
  assert(manifests.length > 0, "WEB_BROWSER_VISUAL_MANIFEST_MISSING");
  const screenshots = validateCaseScreenshotArtifacts({
    caseDocuments: manifests.map((manifest) => ({
      ...manifest,
      result: { visual: manifest.visual },
    })),
    fileBytes,
    requireScreenshots: true,
  });
  return { runId, sourceSha, manifests, screenshots };
}

export async function writeShardEvidence({ evidenceDir, document }) {
  const target = shardEvidencePath(evidenceDir, document);
  await atomicWriteJsonExclusive(target, document);
  return target;
}

export async function atomicWriteJsonExclusive(target, value) {
  return atomicWriteExclusive(target, `${JSON.stringify(value, null, 2)}\n`);
}

async function atomicWriteExclusive(target, payload) {
  const absolute = resolve(target);
  await mkdir(dirname(absolute), { recursive: true });
  const temporary = `${absolute}.tmp-${process.pid}-${randomUUID()}`;
  await writeFile(temporary, payload, { flag: "wx" });
  try {
    // `link` publica o inode completo e falha com EEXIST. Diferente de
    // `rename`, nao sobrescreve silenciosamente evidencia de outro processo.
    await link(temporary, absolute);
  } catch (error) {
    if (error?.code === "EEXIST") {
      throw new Error(`WEB_BROWSER_EVIDENCE_ALREADY_EXISTS:${absolute}`);
    }
    throw error;
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
  return absolute;
}

export async function readEvidenceDocuments({ evidenceDir, runId }) {
  validateRunId(runId);
  const runRoot = resolve(evidenceDir, runId);
  assert(
    isWithin(resolve(evidenceDir), runRoot),
    "WEB_BROWSER_EVIDENCE_RUN_PATH_ESCAPE",
  );
  assert(existsSync(runRoot), `WEB_BROWSER_EVIDENCE_RUN_MISSING:${runRoot}`);
  const files = await listFiles(runRoot);
  assert(files.length > 0, "WEB_BROWSER_EVIDENCE_RUN_EMPTY");
  const documents = [];
  for (const file of files) {
    const label = relative(runRoot, file).replaceAll("\\", "/");
    assert(
      !label.includes(".tmp-"),
      `WEB_BROWSER_EVIDENCE_PARTIAL_FILE:${label}`,
    );
    assert(
      label.endsWith(".json"),
      `WEB_BROWSER_EVIDENCE_UNEXPECTED_FILE:${label}`,
    );
    assert(label !== "final.json", "WEB_BROWSER_EVIDENCE_FINAL_ALREADY_EXISTS");
    let document;
    try {
      document = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      throw new Error(
        `WEB_BROWSER_EVIDENCE_INVALID_JSON:${label}:${error instanceof Error ? error.message : String(error)}`,
      );
    }
    documents.push({ file: label, document });
  }
  return { runRoot, documents };
}

export function validateBrowserQualityEvidence({
  documents,
  expectedCases,
  runId,
  expectedFingerprints = {},
}) {
  validateRunId(runId);
  assert(
    expectedCases.length === WEB_BROWSER_CASES_PER_THEME,
    `WEB_BROWSER_EVIDENCE_EXPECTED_MATRIX_SIZE:${expectedCases.length}`,
  );
  const expectedById = new Map(expectedCases.map((entry) => [entry.id, entry]));
  const caseDocuments = [];
  const shardDocuments = [];
  for (const entry of documents) {
    const document = entry.document ?? entry;
    assert(
      document.version === WEB_BROWSER_EVIDENCE_VERSION,
      `WEB_BROWSER_EVIDENCE_VERSION_MISMATCH:${entry.file ?? "memory"}`,
    );
    assert(
      document.runId === runId,
      `WEB_BROWSER_EVIDENCE_RUN_ID_MISMATCH:${document.runId}`,
    );
    assert(
      WEB_BROWSER_THEMES.includes(document.theme),
      `WEB_BROWSER_EVIDENCE_THEME_INVALID:${document.theme ?? "missing"}`,
    );
    if (document.kind === "web-browser-quality-case") {
      caseDocuments.push(document);
    } else if (document.kind === "web-browser-quality-shard") {
      shardDocuments.push(document);
    } else {
      throw new Error(
        `WEB_BROWSER_EVIDENCE_KIND_INVALID:${document.kind ?? "missing"}`,
      );
    }
  }

  assert(
    caseDocuments.length === WEB_BROWSER_TOTAL_CASES,
    `WEB_BROWSER_EVIDENCE_CASE_COUNT:${caseDocuments.length}/${WEB_BROWSER_TOTAL_CASES}`,
  );
  const seen = new Set();
  const resultsByTheme = {};
  const casesByTheme = {};
  const shardsByTheme = {};
  for (const theme of WEB_BROWSER_THEMES) {
    const cases = caseDocuments.filter((entry) => entry.theme === theme);
    const shards = shardDocuments.filter((entry) => entry.theme === theme);
    assert(
      cases.length === WEB_BROWSER_CASES_PER_THEME,
      `WEB_BROWSER_EVIDENCE_THEME_CASE_COUNT:${theme}:${cases.length}/${WEB_BROWSER_CASES_PER_THEME}`,
    );
    casesByTheme[theme] = cases;
    shardsByTheme[theme] = shards;
    for (const document of cases) {
      const compound = `${theme}:${document.case?.id}`;
      assert(
        !seen.has(compound),
        `WEB_BROWSER_EVIDENCE_DUPLICATE_CASE:${compound}`,
      );
      seen.add(compound);
      const expected = expectedById.get(document.case?.id);
      assert(expected, `WEB_BROWSER_EVIDENCE_UNKNOWN_CASE:${compound}`);
      assert(
        document.case.ordinal === expected.ordinal &&
          document.case.path === expected.path &&
          document.case.viewport === expected.viewportName,
        `WEB_BROWSER_EVIDENCE_CASE_IDENTITY_MISMATCH:${compound}`,
      );
      assert(
        document.status === "passed" &&
          !document.error &&
          Array.isArray(document.result?.failures) &&
          document.result.failures.length === 0,
        `WEB_BROWSER_EVIDENCE_CASE_FAILED:${compound}`,
      );
      assert(
        document.result.path === expected.path &&
          document.result.viewport === expected.viewportName &&
          document.result.visual &&
          document.result.performance,
        `WEB_BROWSER_EVIDENCE_RESULT_INCOMPLETE:${compound}`,
      );
    }
    const ordered = [...cases].sort(
      (left, right) => left.case.ordinal - right.case.ordinal,
    );
    resultsByTheme[theme] = ordered.map((entry) => entry.result);
  }

  validateFingerprintConsistency({
    documents: [...caseDocuments, ...shardDocuments],
    casesByTheme,
    expectedFingerprints,
  });
  validateShardCoverage({
    expectedCases,
    casesByTheme,
    shardsByTheme,
  });

  const fingerprints = caseDocuments[0].fingerprints;
  return {
    resultsByTheme,
    fingerprints: {
      sourceSha: fingerprints.sourceSha,
      distSha256: fingerprints.distSha256,
      baselineSetSha256: fingerprints.baselineSetSha256,
      policySha256: fingerprints.policySha256,
      chrome: fingerprints.chrome,
      chromeSha256: fingerprints.chromeSha256,
      baselines: Object.fromEntries(
        WEB_BROWSER_THEMES.map((theme) => {
          const selected = casesByTheme[theme][0].fingerprints;
          return [
            theme,
            {
              path: selected.baselinePath,
              sha256: selected.baselineSha256,
            },
          ];
        }),
      ),
    },
    caseDocuments,
    shardDocuments,
  };
}

export function createBrowserQualityThemeReport({
  browser,
  baseline,
  results,
  screenshotsDirectory = null,
}) {
  return {
    gate: "web-browser-quality",
    browser,
    visualBaseline: baseline,
    screenshots: {
      policy: WEB_BROWSER_SCREENSHOT_POLICY,
      directory: screenshotsDirectory,
    },
    pages: results.map(
      ({
        path,
        readySelector,
        viewport,
        finalUrl,
        performance,
        visual,
        interaction,
      }) => ({
        path,
        readySelector,
        viewport,
        finalUrl,
        performance,
        visual,
        interaction,
      }),
    ),
    accessibilityChecks: [...WEB_BROWSER_ACCESSIBILITY_CHECKS],
  };
}

export function createBrowserQualityAggregateReport({
  runId,
  fingerprints,
  themeReports,
}) {
  return {
    gate: "web-browser-quality",
    mode: "aggregated-evidence",
    status: "passed",
    runId,
    casesPerTheme: WEB_BROWSER_CASES_PER_THEME,
    totalCases: WEB_BROWSER_TOTAL_CASES,
    fingerprints,
    themes: Object.fromEntries(
      WEB_BROWSER_THEMES.map((theme) => [theme, themeReports[theme]]),
    ),
  };
}

export function progressLine(enabled, event) {
  if (!enabled) return null;
  return JSON.stringify({
    gate: "web-browser-quality",
    ...event,
  });
}

function validateFingerprintConsistency({
  documents,
  casesByTheme,
  expectedFingerprints,
}) {
  for (const field of [
    "sourceSha",
    "distSha256",
    "baselineSetSha256",
    "policySha256",
    "chromeSha256",
  ]) {
    const values = new Set(
      documents.map((entry) => canonicalJson(entry.fingerprints?.[field])),
    );
    assert(
      values.size === 1 && !values.has(undefined),
      `WEB_BROWSER_EVIDENCE_MIXED_${field.toUpperCase()}`,
    );
    if (expectedFingerprints[field]) {
      assert(
        documents[0].fingerprints[field] === expectedFingerprints[field],
        `WEB_BROWSER_EVIDENCE_LOCAL_${field.toUpperCase()}_MISMATCH`,
      );
    }
  }
  const chromeValues = new Set(
    documents.map((entry) => canonicalJson(entry.fingerprints?.chrome)),
  );
  assert(chromeValues.size === 1, "WEB_BROWSER_EVIDENCE_MIXED_CHROME");
  for (const document of documents) {
    assert(
      document.fingerprints.chromeSha256 ===
        sha256(
          Buffer.from(canonicalJson(document.fingerprints.chrome), "utf8"),
        ),
      "WEB_BROWSER_EVIDENCE_CHROME_FINGERPRINT_INVALID",
    );
  }
  for (const theme of WEB_BROWSER_THEMES) {
    const themeDocuments = documents.filter((entry) => entry.theme === theme);
    for (const field of ["baselinePath", "baselineSha256"]) {
      const values = new Set(
        themeDocuments.map((entry) =>
          canonicalJson(entry.fingerprints?.[field]),
        ),
      );
      assert(
        values.size === 1,
        `WEB_BROWSER_EVIDENCE_MIXED_${field.toUpperCase()}:${theme}`,
      );
      const expected =
        expectedFingerprints.baselines?.[theme]?.[
          field === "baselinePath" ? "path" : "sha256"
        ];
      if (expected) {
        assert(
          casesByTheme[theme][0].fingerprints[field] === expected,
          `WEB_BROWSER_EVIDENCE_LOCAL_${field.toUpperCase()}_MISMATCH:${theme}`,
        );
      }
    }
  }
}

function validateShardCoverage({ expectedCases, casesByTheme, shardsByTheme }) {
  for (const theme of WEB_BROWSER_THEMES) {
    const shards = shardsByTheme[theme];
    assert(shards.length > 0, `WEB_BROWSER_EVIDENCE_SHARDS_MISSING:${theme}`);
    const totals = new Set(shards.map((entry) => entry.shard?.total));
    assert(
      totals.size === 1,
      `WEB_BROWSER_EVIDENCE_MIXED_SHARD_TOTAL:${theme}`,
    );
    const total = shards[0].shard.total;
    assert(
      Number.isSafeInteger(total) && total >= 1 && shards.length === total,
      `WEB_BROWSER_EVIDENCE_SHARD_COUNT:${theme}:${shards.length}/${total}`,
    );
    const indices = new Set(shards.map((entry) => entry.shard?.index));
    assert(
      indices.size === total &&
        [...Array(total)].every((_, index) => indices.has(index + 1)),
      `WEB_BROWSER_EVIDENCE_SHARD_INDEX_GAP:${theme}`,
    );
    const caseById = new Map(
      casesByTheme[theme].map((entry) => [entry.case.id, entry]),
    );
    for (const shard of shards) {
      assert(
        shard.status === "passed" &&
          Array.isArray(shard.failedCases) &&
          shard.failedCases.length === 0,
        `WEB_BROWSER_EVIDENCE_SHARD_FAILED:${theme}:${shard.shard.index}`,
      );
      const assigned = partitionBrowserQualityCases(
        expectedCases,
        shard.shard,
      ).map((entry) => entry.id);
      assert(
        canonicalJson(shard.caseIds) === canonicalJson(assigned) &&
          shard.cases === assigned.length,
        `WEB_BROWSER_EVIDENCE_SHARD_ASSIGNMENT_MISMATCH:${theme}:${shard.shard.index}`,
      );
      for (const id of assigned) {
        const caseDocument = caseById.get(id);
        assert(
          caseDocument?.shard?.index === shard.shard.index &&
            caseDocument?.shard?.total === total,
          `WEB_BROWSER_EVIDENCE_CASE_SHARD_MISMATCH:${theme}:${id}`,
        );
      }
    }
  }
}

function caseEvidencePath(evidenceDir, document) {
  validateRunId(document.runId);
  const ordinal = String(document.case.ordinal + 1).padStart(3, "0");
  const identity = sha256(Buffer.from(document.case.id, "utf8")).slice(0, 12);
  return safeEvidencePath(
    evidenceDir,
    document.runId,
    "cases",
    document.theme,
    `case-${ordinal}-${identity}.json`,
  );
}

function shardEvidencePath(evidenceDir, document) {
  validateRunId(document.runId);
  const index = String(document.shard.index).padStart(3, "0");
  const total = String(document.shard.total).padStart(3, "0");
  return safeEvidencePath(
    evidenceDir,
    document.runId,
    "shards",
    document.theme,
    `shard-${index}-of-${total}.json`,
  );
}

function safeEvidencePath(evidenceDir, ...segments) {
  const base = resolve(evidenceDir);
  const target = resolve(base, ...segments);
  assert(isWithin(base, target), "WEB_BROWSER_EVIDENCE_PATH_ESCAPE");
  return target;
}

function isWithin(base, target) {
  const path = relative(base, target);
  return (
    path === "" ||
    (!path.startsWith(`..${sep}`) && path !== ".." && !isAbsolute(path))
  );
}

async function listFiles(directory) {
  const output = [];
  async function visit(current) {
    const entries = await readdir(current, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        await visit(path);
      } else if (entry.isFile()) {
        output.push(path);
      } else {
        throw new Error(`WEB_BROWSER_EVIDENCE_UNSUPPORTED_FILE:${path}`);
      }
    }
  }
  await visit(directory);
  return output;
}

function repeatedOption(args, name) {
  return args
    .filter((argument) => argument.startsWith(`${name}=`))
    .map((argument) => argument.slice(name.length + 1));
}

function singleOption(args, name) {
  const values = repeatedOption(args, name);
  assert(values.length <= 1, `WEB_BROWSER_OPTION_DUPLICATE:${name}`);
  return values[0] ?? null;
}

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalize(value[key])]),
    );
  }
  return value;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

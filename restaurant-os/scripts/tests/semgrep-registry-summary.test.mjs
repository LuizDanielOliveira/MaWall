import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { summarizeSemgrepSarif } from "../lib/semgrep-registry-summary.mjs";

const options = { candidateSha: "a".repeat(40), scanExitStatus: 0 };
const run = (rules, results) => ({ tool: { driver: { rules } }, results });
const document = (...runs) => ({ version: "2.1.0", runs });
const execute = promisify(execFile);

test("inherits SARIF rule defaults when result.level is omitted (04/09 regression)", () => {
  const summary = summarizeSemgrepSarif(
    document(
      run(
        [
          { id: "test-html", defaultConfiguration: { level: "warning" } },
          { id: "review-crypto", defaultConfiguration: { level: "error" } },
        ],
        [
          ...Array.from({ length: 7 }, () => ({ ruleId: "test-html" })),
          ...Array.from({ length: 2 }, () => ({ ruleId: "review-crypto" })),
        ],
      ),
    ),
    options,
  );
  assert.deepEqual(summary.findingsBySeverity, { error: 2, warning: 7 });
  assert.equal(summary.findingCount, 9);
  assert.equal(summary.scanExitStatus, 0); // Semgrep scan can return 0 WITH findings.
  assert.equal(summary.triageRequired, true);
  assert.equal(summary.promotionEvidence, false);
  assert.equal(summary.blocking, false);
  assert.equal("equivalentTo" in summary, false);
});

test("explicit level overrides default, explicit none survives, and absent defaults mean warning", () => {
  const summary = summarizeSemgrepSarif(
    document(
      run(
        [
          { id: "inherited", defaultConfiguration: { level: "error" } },
          { id: "unspecified" },
        ],
        [
          { ruleId: "inherited", level: "note" },
          { ruleIndex: 0, level: "none" },
          { ruleId: "unspecified", ruleIndex: 1 },
        ],
      ),
    ),
    options,
  );
  assert.deepEqual(summary.findingsBySeverity, {
    none: 1,
    note: 1,
    warning: 1,
  });
});

test("rule defaults are resolved inside each run and every raw finding remains counted", () => {
  const summary = summarizeSemgrepSarif(
    document(
      run(
        [{ id: "same", defaultConfiguration: { level: "error" } }],
        [{ ruleId: "same", suppressions: [{ kind: "inSource" }] }],
      ),
      run(
        [{ id: "same", defaultConfiguration: { level: "warning" } }],
        [{ ruleId: "same" }],
      ),
    ),
    options,
  );
  assert.deepEqual(summary.findingsBySeverity, { error: 1, warning: 1 });
  assert.deepEqual(summary.findingsByRule, { same: 2 });
});

test("valid no-findings report is not promoted to CodeQL evidence", () => {
  const summary = summarizeSemgrepSarif(document(run([], [])), options);
  assert.equal(summary.findingCount, 0);
  assert.equal(summary.triageRequired, false);
  assert.equal(summary.promotionEvidence, false);
});

test("malformed or unresolvable reports fail closed instead of emitting clean summary", () => {
  for (const report of [
    {},
    document(),
    document({}),
    document(run([{ id: "x" }, { id: "x" }], [])),
    document(
      run([{ id: "x", defaultConfiguration: { level: "critical" } }], []),
    ),
    document(run([{ id: "x" }], [{ ruleId: "unknown" }])),
    document(run([{ id: "x" }], [{ ruleId: "x", level: null }])),
    document(run([{ id: "x" }], [{ ruleIndex: -1 }])),
    document(run([{ id: "x" }, { id: "y" }], [{ ruleId: "x", ruleIndex: 1 }])),
    document({ ...run([], []), invocations: [{ executionSuccessful: false }] }),
  ])
    assert.throws(
      () => summarizeSemgrepSarif(report, options),
      /SEMGREP_SARIF_/u,
    );
  assert.throws(
    () =>
      summarizeSemgrepSarif(document(run([], [])), {
        ...options,
        scanExitStatus: 2,
      }),
    /SCAN_EXIT_INVALID/u,
  );
  assert.throws(
    () =>
      summarizeSemgrepSarif(document(run([], [])), {
        ...options,
        candidateSha: "main",
      }),
    /CANDIDATE_SHA_INVALID/u,
  );
});

test("workflow uses the tested parser and does not promise an unsupported CodeQL equivalence", async () => {
  const workflow = await readFile(
    new URL("../../../.github/workflows/security.yml", import.meta.url),
    "utf8",
  );
  assert.match(
    workflow,
    /node restaurant-os\/scripts\/summarize-semgrep-registry\.mjs/u,
  );
  assert.doesNotMatch(
    workflow,
    /result\.level \?\? "none"|equivalentTo:\s*"codeql-javascript-typescript"/u,
  );
});

test("CLI writes the inherited-level summary and rejects invalid input before replacing output", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "mawall-sarif-summary-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const input = join(directory, "report.sarif");
  const output = join(directory, "summary.json");
  const script = fileURLToPath(
    new URL("../summarize-semgrep-registry.mjs", import.meta.url),
  );
  const env = {
    REGISTRY_SOURCE_SHA: options.candidateSha,
    SEMGREP_SCAN_STATUS: "0",
    SEMGREP_SARIF_PATH: input,
    SEMGREP_SUMMARY_PATH: output,
  };
  await writeFile(
    input,
    JSON.stringify(
      document(
        run(
          [{ id: "inherited", defaultConfiguration: { level: "error" } }],
          [{ ruleId: "inherited" }],
        ),
      ),
    ),
  );
  await execute(process.execPath, [script], { env });
  const bytes = await readFile(output, "utf8");
  assert.deepEqual(JSON.parse(bytes).findingsBySeverity, { error: 1 });
  assert.equal(JSON.parse(bytes).candidateSha, options.candidateSha);
  await writeFile(input, JSON.stringify({ version: "2.1.0", runs: [] }));
  await assert.rejects(
    execute(process.execPath, [script], { env }),
    /SEMGREP_SARIF_DOCUMENT_INVALID/u,
  );
  assert.equal(await readFile(output, "utf8"), bytes);
  await assert.rejects(
    execute(process.execPath, [script], {
      env: { ...env, SEMGREP_SCAN_STATUS: "2" },
    }),
    /SEMGREP_SUMMARY_INPUT_INVALID/u,
  );
});

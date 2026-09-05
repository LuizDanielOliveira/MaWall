const LEVELS = new Set(["none", "note", "warning", "error"]);

function fail(code) {
  throw new Error(`SEMGREP_SARIF_${code}`);
}

function level(value) {
  if (!LEVELS.has(value)) fail("LEVEL_INVALID");
  return value;
}

// SARIF 2.1.0: result.level overrides the rule default; when neither is
// present the default is warning, NOT none. These are SARIF levels, not a
// declaration that a finding is an exploitable vulnerability.
export function summarizeSemgrepSarif(sarif, { candidateSha, scanExitStatus }) {
  if (!/^[0-9a-f]{40}$/u.test(candidateSha ?? ""))
    fail("CANDIDATE_SHA_INVALID");
  if (![0, 1].includes(scanExitStatus)) fail("SCAN_EXIT_INVALID");
  if (
    sarif?.version !== "2.1.0" ||
    !Array.isArray(sarif.runs) ||
    sarif.runs.length === 0
  ) {
    fail("DOCUMENT_INVALID");
  }
  const bySeverity = new Map();
  const byRule = new Map();
  let findingCount = 0;
  for (const run of sarif.runs) {
    const rules = run?.tool?.driver?.rules;
    if (!Array.isArray(rules) || !Array.isArray(run.results))
      fail("RUN_INVALID");
    if (
      run.invocations?.some(
        (invocation) => invocation.executionSuccessful === false,
      )
    ) {
      fail("EXECUTION_FAILED");
    }
    const rulesById = new Map();
    for (const rule of rules) {
      if (typeof rule?.id !== "string" || !rule.id || rulesById.has(rule.id)) {
        fail("RULE_INVALID");
      }
      if (rule.defaultConfiguration?.level !== undefined)
        level(rule.defaultConfiguration.level);
      rulesById.set(rule.id, rule);
    }
    for (const result of run.results) {
      if (!result || typeof result !== "object" || Array.isArray(result))
        fail("RESULT_INVALID");
      const index = result.ruleIndex;
      if (
        index !== undefined &&
        (!Number.isSafeInteger(index) || index < 0 || index >= rules.length)
      ) {
        fail("RULE_INDEX_INVALID");
      }
      const rule =
        result.ruleId === undefined
          ? rules[index]
          : rulesById.get(result.ruleId);
      if (!rule || (index !== undefined && rules[index] !== rule))
        fail("RULE_REFERENCE_INVALID");
      const severity = level(
        result.level === undefined
          ? (rule.defaultConfiguration?.level ?? "warning")
          : result.level,
      );
      bySeverity.set(severity, (bySeverity.get(severity) ?? 0) + 1);
      byRule.set(rule.id, (byRule.get(rule.id) ?? 0) + 1);
      findingCount += 1;
    }
  }
  return {
    blocking: false,
    candidateSha,
    findingCount,
    findingsByRule: Object.fromEntries(
      [...byRule].sort(([a], [b]) => a.localeCompare(b)),
    ),
    findingsBySeverity: Object.fromEntries(
      [...bySeverity].sort(([a], [b]) => a.localeCompare(b)),
    ),
    promotionEvidence: false,
    rulesets: ["p/security-audit", "p/nodejs", "p/typescript", "p/react"],
    scanExitStatus,
    schemaVersion: 2,
    triageRequired: findingCount > 0,
  };
}

import { ESLint } from 'eslint';
import { fileURLToPath } from 'node:url';

const projectDirectory = fileURLToPath(new URL('../', import.meta.url));

// Temporary, rule-scoped debt. Lower a cap in the same change that removes
// diagnostics; never raise one to make CI pass.
const warningBudgets = Object.freeze({
  'react-hooks/exhaustive-deps': 39,
  'react-refresh/only-export-components': 7,
});

const eslint = new ESLint({
  cwd: projectDirectory,
  errorOnUnmatchedPattern: true,
  fix: false,
});
const requiredRuleLevels = Object.freeze({
  '@typescript-eslint/no-unused-vars': 2,
  'react-hooks/exhaustive-deps': 1,
  'react-hooks/rules-of-hooks': 2,
  'react-refresh/only-export-components': 1,
});
const effectiveConfig = await eslint.calculateConfigForFile('src/main.tsx');
const policyViolations = [];

for (const [ruleId, expectedLevel] of Object.entries(requiredRuleLevels)) {
  const configuredRule = effectiveConfig?.rules?.[ruleId];
  const actualLevel = Array.isArray(configuredRule)
    ? configuredRule[0]
    : configuredRule;

  if (actualLevel !== expectedLevel) {
    policyViolations.push(
      `${ruleId}: expected severity ${expectedLevel}, received ${String(actualLevel)}`,
    );
  }
}

const results = await eslint.lintFiles(['.']);

const blockingDiagnostics = [];
const warningCounts = new Map(
  Object.keys(warningBudgets).map((ruleId) => [ruleId, 0]),
);

for (const result of results) {
  for (const message of result.messages) {
    const diagnostic = {
      filePath: result.filePath,
      message,
    };

    if (message.fatal || message.severity === 2) {
      blockingDiagnostics.push(diagnostic);
      continue;
    }

    const ruleId = message.ruleId;
    if (!ruleId || !(ruleId in warningBudgets)) {
      blockingDiagnostics.push(diagnostic);
      continue;
    }

    warningCounts.set(ruleId, (warningCounts.get(ruleId) ?? 0) + 1);
  }
}

const exceededBudgets = Object.entries(warningBudgets).filter(
  ([ruleId, limit]) => (warningCounts.get(ruleId) ?? 0) > limit,
);

console.log('Frontend lint gate (read-only)');
for (const [ruleId, limit] of Object.entries(warningBudgets)) {
  const count = warningCounts.get(ruleId) ?? 0;
  console.log(`  ${ruleId}: ${count}/${limit}`);
}

if (blockingDiagnostics.length > 0) {
  console.error('\nBlocking lint diagnostics:');
  for (const { filePath, message } of blockingDiagnostics) {
    const relativePath = filePath.slice(projectDirectory.length);
    const rule = message.ruleId ?? 'fatal';
    console.error(
      `  ${relativePath}:${message.line}:${message.column} ${rule} ${message.message}`,
    );
  }
}

if (exceededBudgets.length > 0) {
  console.error('\nLint debt budget exceeded:');
  for (const [ruleId, limit] of exceededBudgets) {
    console.error(`  ${ruleId}: ${warningCounts.get(ruleId) ?? 0} > ${limit}`);
  }
}

if (policyViolations.length > 0) {
  console.error('\nLint policy configuration is invalid:');
  for (const violation of policyViolations) {
    console.error(`  ${violation}`);
  }
}

if (
  blockingDiagnostics.length > 0 ||
  exceededBudgets.length > 0 ||
  policyViolations.length > 0
) {
  process.exitCode = 1;
} else {
  console.log('  status: PASS');
}

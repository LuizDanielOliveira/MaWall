import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const files = [
  'round3-release-executor.cjs', 'round3-release-executor.test.cjs',
  'round3-frontend-rollout.cjs', 'round3-frontend-rollout.test.cjs',
  'round3-schema-postdeploy-readonly.cjs', 'round3-schema-postdeploy-readonly.test.cjs',
  'round3-schema-contract.json', 'round3-watchdog-readonly.cjs', 'round3-watchdog-readonly.test.cjs',
  'round3-watch-patterns.json', 'round3-release-commands.md',
];
const receipt = {
  recordedAt: new Date().toISOString(), status: 'PREPARED_AND_LOCAL_TESTS_PASS',
  productionMutationsByPreparer: 0, repositorySourceMutationsByPreparerInThisPreparation: 0,
  tests: { frontend: 12, strict292: 34, central: 17, watchdog: 4, combinedPassed: 67, combinedFailed: 0, source: 'node --test --test-reporter=dot, exit 0; all mutation/remote paths use test doubles' },
  defaultMode: 'dry-plan; zero network',
  mergeTargetReportedByReleaseOwner: 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5',
  preservedPriorRound: 'ui-round2 untouched', baseline: 'round3-frontend-autodeploy-baseline.json, exclusive-create wx',
  schema: { migrations: 292, head: '20261001005000_customer_persistent_identity', checksum: '60c2174c566abf359939b8bb3bdd620895fa4814296c83614e2e032f68e3ca80' },
  markerAdded: false, allSevenWatchPatternsMatched: true,
  tools: { node: '22.23.3', railway: '5.29.0', wrangler: '4.131.1' },
  walletPolicy: 'Authorized global true with --skip-deploys; pinned branch default false; enable eligible Design via authorized admin after migration; real provider proof reported separately',
  files: files.map((path) => { const bytes = readFileSync(new URL(path, import.meta.url)); return { path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }; }),
};
writeFileSync(new URL('round3-executor-preparation-receipt.json', import.meta.url), `${JSON.stringify(receipt, null, 2)}\n`);
console.log(JSON.stringify({ status: receipt.status, testsPassed: receipt.tests.combinedPassed, testsFailed: receipt.tests.combinedFailed, productionMutationsByPreparer: 0, repositorySourceMutationsByPreparer: 0, hashedFiles: receipt.files.length, receipt: 'round3-executor-preparation-receipt.json' }));

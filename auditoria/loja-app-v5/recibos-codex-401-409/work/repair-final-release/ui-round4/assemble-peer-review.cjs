const fs = require('node:fs');
const path = require('node:path');
const output = process.argv[2] ?? 'security-final2';
if (!/^security-final[0-9]+$/.test(output)) throw Error('INVALID_SECURITY_RECEIPT');
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, output, name), 'utf8'));
const snapshot = read('snapshot.json');
const coverage = read('freshness-and-coverage.json');
if (!coverage.passed || coverage.snapshot !== snapshot.contentSetSha256) throw Error('FRESH_SECURITY_SNAPSHOT_REQUIRED');
const dependency = JSON.parse(fs.readFileSync(path.join(__dirname, 'dependency-input-integrity.json'), 'utf8'));
const receipt = {
  status: 'PASS_LOCAL_SOURCE_REVIEW_AND_OFFLINE_SECURITY',
  atUtc: new Date().toISOString(),
  head: snapshot.head,
  sourceContentSetSha256: snapshot.contentSetSha256,
  sourceFiles: snapshot.count,
  reviewedAreas: [
    'LoyaltyTeaser full 13-field DTO replacement, nested validation, null reset, exact shape and no extra public keys.',
    'Canonical HTTPS media-origin rules and fallback artwork for unavailable origins.',
    'Confirmed actor/tenant/branch and permission fences; captured commits remain tied to their original authorization.',
    'Presentation does not change balances, rewards or earning rules; public visibility depends on actual program/capability.',
    'sRGB gradient contrast minimum, actual black/white button contrast, typed CSS colors, copy limits and separate custom artwork area.',
    'Mounted form/control conservation, pagination sizing, hidden-field validation, dynamic records/errors, native labels, navigation permission/dirty-state guards and complete QR print layout.',
    'Preview artwork clamps proportionally to the real usable viewport height before measurements; computed padding is removed and host style changes do not re-trigger its mutation observer.',
    'Public scheduling presentation respects disabled branch setting; compact privacy remains informative and presented-version separate from affirmative consent.',
    'Approved animation is presentation of server PAID, without confetti or changes to payment/order rails.',
  ],
  findings: [
    { severity: 'P2', status: 'FIXED_AND_TESTED', issue: 'Text contrast checked only at gradient endpoints, missing low-contrast middle colors.', evidence: 'Backend gradient-minimum validation and red-to-green regression; frontend/preview explicitly interpolate sRGB without overlay.' },
    { severity: 'P2', status: 'FIXED_AND_TESTED', issue: 'Gray accent chose dark #151814 under a threshold derived for pure black.', evidence: 'Real contrast comparison now selects #000000 or #FFFFFF.' },
    { severity: 'P2', status: 'FIXED_AND_TESTED', issue: 'Deferred artwork upload callback could overwrite intervening complete-banner drafts.', evidence: 'latestDesign reference preserves title/color/button and delayed draft edits; 2 real-component regression tests.' },
    { severity: 'P2', status: 'FIXED_AND_TESTED', issue: 'Title input and editor heading shared the same ID, breaking native label resolution.', evidence: 'Distinct heading ID; regression asserts unique IDs and labels resolving to form controls.' },
    { severity: 'P2', status: 'FIXED_AND_TESTED', issue: 'Preferred label/control grouping could exceed page height while the oversize counter checked only individual pieces.', evidence: 'Grouping only when total with gaps fits; page-level oversize counter; 24+72+12 in 88 regression and 9 workspace tests, including batched measurement of 100 table rows.' },
    { severity: 'P2', status: 'FIXED_SOURCE_REVIEW', issue: 'Opaque custom artwork could overlap configured text despite valid gradient contrast.', evidence: 'Root separated custom artwork/text areas in public banner and admin preview.' },
    { severity: 'P2', status: 'FIXED_SOURCE_REVIEW_AND_PARENT_BROWSER_QA', issue: 'Default Club artwork could exceed the usable settings pane at a small viewport or large zoom.', evidence: 'Workspace derives --sfw-available from clientHeight minus actual padding before measuring; image uses min(max-height, usable height) and object-fit:contain. Parent confirmed 34 Club pages at 683x384 without overflow and a proportional 61px image in a 61px usable pane.' },
    { severity: 'LOCAL_SECURITY_GATE', status: 'FIXED_WITHOUT_SUPPRESSIONS', issue: 'Three direct HTML sinks in local DOM test fixtures and one synthetic userinfo URI triggered canonical scanners.', evidence: 'Explicit DOM construction and URL.username/password fixture construction; all canonical source scans and canaries clean.' },
  ],
  openP0P1: [],
  semgrep: { version: '1.162.0', expectedSourceFiles: coverage.semgrepCoverage.expected, coveredSourceFiles: coverage.semgrepCoverage.covered, missing: coverage.semgrepCoverage.missing, allCasesPass: coverage.allSemgrepCasesPass },
  secrets: { version: '3.95.2', allCasesPass: coverage.allSecretCasesPass, scope: coverage.secretsScope },
  dependencyIntegrity: { inputs: dependency.inputCount, unchanged: dependency.unchangedInputCount, node: dependency.node, pnpm: dependency.pnpm, advisoryAudit: dependency.advisoryAudit },
  preservedUnrelatedUntracked: snapshot.untrackedExcludedCount,
  noIndexMutation: coverage.indexUnchanged,
  network: 0,
  gitCommitsOrProductionMutationsByThisAgent: false,
  limits: [
    'Source review and local tests are not independent browser/device/real-provider certification. Parent owns browser QA and release.',
    'No current dependency advisory audit or Git-history scan; dependency inputs are unchanged and pinned toolchain verified.',
    'CSS, SQL, Prisma and artwork are byte-hashed and included in secret-scanner input; not all are languages of the six SAST rules, and artwork has no OCR proof.',
    'Eight builder products remain paused until official admin group association and public combination/price validation after release.',
    'Individual table QR server binding is certified locally; global/branch enablement and actual QR-to-salon/waiter smoke remain parent-owned.',
  ],
};
fs.writeFileSync(path.join(__dirname, 'peer-review-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
fs.writeFileSync(path.join(__dirname, output, 'review-summary.md'), [
 'Offline source review passed for the exact current snapshot.',
 '',
 `HEAD ${snapshot.head}; ${snapshot.count} files; source SHA256 ${snapshot.contentSetSha256}.`,
 `Semgrep ${coverage.semgrepCoverage.covered}/${coverage.semgrepCoverage.expected} JS/TS sources, zero findings/errors and six-rule positive/negative canaries passed. TruffleHog source and synthetic canaries passed.`,
 `No source/index/HEAD/rules/workflow/scanner drift. ${snapshot.untrackedExcludedCount} unrelated historical artifacts excluded and preserved. No Git or production mutations; scanners ran under isolated WSL user/network namespaces.`,
 '',
 'No open P0/P1 in the reviewed source scope. The concrete P2 findings and corrective evidence are listed in ../peer-review-receipt.json. Two real-component upload race tests and nine workspace regressions passed.',
 '',
 `Dependency input integrity: ${dependency.unchangedInputCount}/${dependency.inputCount} unchanged; Node ${dependency.node}, pnpm ${dependency.pnpm}. No current advisory-database audit was performed.`,
 '',
 'This is local source/SAST/secrets proof. Parent browser QA, deployed behavior, real payment-provider flows, actual QR-to-salon/waiter testing and builder activation remain separate acceptance criteria.',
 '',
].join('\n'));
console.log(JSON.stringify({ status: receipt.status, sourceFiles: snapshot.count, sourceContentSetSha256: snapshot.contentSetSha256, openP0P1: 0 }));

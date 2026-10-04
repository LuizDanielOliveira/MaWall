'use strict';
const fs = require('node:fs');
const path = require('node:path');
const sha = 'faa96e7b6be95e2564a6faa5773dfeb48b75cae5';
const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, name), 'utf8'));
const refs = {
  runtime: 'round3-executor-verify-release-2026-10-01T07-11-32-492Z.json',
  schema: 'round3-schema-PASS-2026-10-01T07-11-19-347Z.json',
  restore: 'round3-executor-restore-frontends-2026-10-01T07-12-10-732Z.json',
  retag: 'round3-executor-retag-watchdog-2026-10-01T07-12-43-528Z.json',
  watchdog: 'round3-watchdog-readonly-2026-10-01T07-16-46-677Z.json',
  guards: 'published-session-smoke-2026-10-01T07-12-04-030Z.json',
  admin: 'admin-design-final-config.json',
  publicSettings: 'published-design-projection-2026-10-01T07-09-43-428Z.json',
  browser: 'published-browser-final.json',
  backendLocal: 'customer-api-final-receipt.json',
  source: 'security-final4/candidate-merge-final-proof.json',
  security: 'security-final4/freshness-and-coverage.json',
  git: 'release-final-git.json',
};
const r = Object.fromEntries(Object.entries(refs).map(([key, filename]) => [key, read(filename)]));
const requireProof = (ok, name) => { if (!ok) throw Error('FINAL_RECEIPT_PROOF_REQUIRED:' + name); };
requireProof(r.runtime.status === 'WHOLE_SEVEN_STRICT292_RUNTIME_PASS' && r.runtime.target === sha && r.runtime.services.length === 7 && r.runtime.services.every(s => s.targetSuccess && s.commit === sha && s.status === 'SUCCESS'), 'whole7');
requireProof(r.schema.status === 'PASS' && r.schema.targetCommit === sha && r.schema.repositorySchema.migrationDirectoryCount === 292 && r.schema.requiredSchemaMigrations.confirmed && r.schema.fleet.ok, 'strict292');
requireProof(r.restore.status === 'ORIGINAL_AUTODEPLOY_RESTORED' && r.restore.target === sha && r.restore.actions.length === 2 && r.restore.actions.every(a => a.enabled && a.acknowledgedAt), 'autodeploy');
requireProof(r.retag.status === 'WHOLE_RELEASE_RETAGGED_PROBES_PENDING' && r.retag.target === sha && r.watchdog.status === 'PASS_CURRENT_RELEASE_PROBES_OBSERVED' && r.watchdog.targetSha === sha && r.watchdog.errors.length === 0 && r.watchdog.observations.every(o => o.passed), 'watchdog');
requireProof(r.guards.status === 'PASS' && r.guards.tests.length === 6 && r.guards.tests.every(t => t.passed), 'guards');
requireProof(r.admin.customerLoginEnabled && r.admin.requireCustomerAccountBeforePayment && r.admin.customerSavedCardsEnabled && r.admin.savedAcknowledgementsObserved && r.admin.persistedReadback, 'admin');
requireProof(r.publicSettings.requireAccount && r.publicSettings.passwordLogin && !r.publicSettings.otpLogin && r.publicSettings.checkoutVariant === 'STEPS', 'publicSettings');
requireProof(r.source.byteExactFiles === 106 && r.source.entireTreesIdentical && r.source.unrelatedUntrackedPathSetPreserved, 'source');
requireProof(r.git.checks.every(c => c.exit_code === 0) && r.git.checks.find(c => c.command === 'git rev-parse HEAD').output.trim() === sha && r.git.checks.find(c => c.command === 'git status --short --untracked-files=no').output === '' && r.git.checks.find(c => c.command === 'git ls-remote origin refs/heads/main').output.startsWith(sha), 'git');
const report = {
  recordedAt: new Date().toISOString(),
  release: sha,
  pullRequest: 'https://github.com/LuizDanielOliveira/MaWall/pull/405',
  publication: 'PASS',
  fullRealCustomerProviderAcceptance: 'PENDING_USER_HANDOFF_AND_DEVICE_PROOF',
  origin: 'https://pedir.mawall.com.br/pedir/design',
  checkout: { repo: 'C:/Users/Luiz/Documents/GitHub/MaWall', branch: 'feat/loja-app-v5', head: sha, remoteMainVerified: true, trackedClean: true, unrelatedUntrackedPreservedAtSourceProof: 349 },
  production: { services: r.runtime.services.map(s => ({ name: s.name, deploymentId: s.deploymentId, commit: s.commit, status: s.status })), strictMigrationCount: 292, strictMigrationHead: r.schema.repositorySchema.migrationHead, requiredChecksumsConfirmed: true, autodeployRestored: true, watchdog: 'PASS_CURRENT_RELEASE_PROBES_OBSERVED', watchdogObservedAt: r.watchdog.generatedAt, sessionGuards: '6/6 PASS' },
  design: { customerLoginEnabled: true, requireAccountBeforePayment: true, signupFields: ['phone', 'password'], emailRequiredForSignup: false, smsEnabled: false, savedCardsBranchEnabled: true, checkoutVariant: 'STEPS', loyaltyPointsPerReal: 1, realCardSaved: false, realPaymentCreated: false },
  implemented: [
    'Persistent server-revocable account session; account phone used canonically in checkout; explicit branch CRM contact',
    'Account address/history/documents protected from routine inactivity cleanup; explicit erasure and offboarding retained',
    'Mandatory login between prepared fulfillment and payment; local proof of delivery address save/requote after login',
    'Consistent orders cards/actions for account and guest; closed-store card/plain controls; original Club 3D artwork',
    'Card brands, organized front/back/CVV display and input modes; compact non-binding privacy notice',
    'Saved-card configuration, optional verified-email enrollment and PSP merchant/environment isolation'
  ],
  local: { backendUnitTests: 282, postgresTests: 63, apiTypecheckBuildLint: 'PASS', menuAndWebBuilds: 'PASS', localBrowserJourney: 'PASS_SIMULATED_FIXTURE', auditedFiles: 106, semgrepAndTrufflehog: 'PASS_WITH_CONTROLS', remoteActionsDispatched: false },
  publishedBrowser: { home: 'PASS', twoFieldSignup: 'PASS', checkoutStep1AndMandatoryAccountGate: 'PASS', existingCartPreserved: true, authenticatedCustomerSession: 'PENDING_USER_LOGIN', addressAccountSave: 'LOCAL_SIMULATION_ONLY', screenshots: r.browser.screenshots },
  pending: [
    { item: 'Production customer account creation/sign-in, cookie restore/logout and address save after login', reason: 'No real customer credentials entered; user must complete credential entry; checkout login handoff tab kept open' },
    { item: 'Real Mercado Pago saved-card enrollment/removal and real 3DS flows', reason: 'Requires customer/card entry by user; no card or charge created' },
    { item: 'Physical mobile keyboard and measured browser performance trace', reason: 'Physical device not tested; chrome-devtools MCP unavailable' },
    { item: 'Design billing reactivation', reason: 'Explicitly deferred by user; no bypass performed' }
  ],
  performanceSkill: { path: 'C:/Users/Luiz/.codex/skills/web-perf/SKILL.md', requiredInstruction: "If unavailable, STOP—the chrome-devtools MCP server isn't configured.", appliedLimit: 'No Core Web Vitals or trace certification' },
  evidence: refs,
};
fs.writeFileSync(path.join(__dirname, 'release-final-receipt.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ publication: report.publication, release: report.release, services: report.production.services.length, strictMigrationCount: report.production.strictMigrationCount, watchdog: report.production.watchdog, realCustomerAcceptance: report.fullRealCustomerProviderAcceptance }));

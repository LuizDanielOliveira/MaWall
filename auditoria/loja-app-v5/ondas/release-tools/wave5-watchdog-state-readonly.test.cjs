const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execute, kvArguments, readRemote, KEYS } = require('./wave5-watchdog-state-readonly.cjs');
const TARGET = 'a'.repeat(40), PREVIOUS = 'b'.repeat(40);
const AFTER = '2026-09-30T18:05:00.000Z', RETAG = '2026-09-30T18:00:00.000Z';
const NOW = new Date('2026-09-30T18:10:00.000Z');
const SERVICES = { 'restaurant-os-api': TARGET, 'restaurant-os-web': TARGET, 'restaurant-os-menu': TARGET };
const CONFIG = fs.readFileSync('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/services/external-watchdog/wrangler.jsonc', 'utf8');
const LEAK = 'SECRET_PHONE_TOKEN_NOT_FOR_REPORT';
function state(overrides = {}) {
  return { version: 2, phase: 'healthy', definition: null, consecutiveFailures: 0, firstFailureAt: null, lastObservedAt: AFTER, lastAlertAt: null, code: 'OK', releaseSha: TARGET, deploymentId: null, detail: LEAK, ...overrides };
}
function deps(overrides = {}) {
  return { now: NOW, readConfig: async () => CONFIG, buildRoster: () => SERVICES,
    readRemote: async (key) => key.startsWith('release:') ? { version: 3, releaseSha: TARGET, services: SERVICES, at: AFTER, detail: LEAK } : state(), ...overrides };
}

test('default dry-plan does no config, roster, authentication or network IO', async () => {
  const stop = () => { throw new Error('should not run'); };
  const report = await execute([], { now: NOW, readConfig: stop, buildRoster: stop, readRemote: stop });
  assert.equal(report.status, 'DRY_PLAN_NO_NETWORK');
  assert.equal(report.mutations, 0);
  assert.deepEqual(report.reads, KEYS.map(([key]) => key));
});
test('current release has five bounded whitelist reads and no raw detail', async () => {
  const reads = []; const d = deps(); const reader = d.readRemote;
  d.readRemote = async (key) => { reads.push(key); return reader(key); };
  const report = await execute(['read-status', TARGET, RETAG], d);
  assert.equal(report.status, 'PASS_CURRENT_RELEASE_PROBES_OBSERVED');
  assert.deepEqual(reads, KEYS.map(([key]) => key));
  assert.equal(JSON.stringify(report).includes(LEAK), false);
  assert.equal(report.mutations, 0);
});
test('old SHA healthy during rollout is incomplete, never current release PASS', async () => {
  const report = await execute(['read-status', TARGET, RETAG], deps({ readRemote: async (key) => key.startsWith('release:') ? { version: 3, releaseSha: TARGET, services: SERVICES, at: AFTER } : state({ releaseSha: PREVIOUS }) }));
  assert.equal(report.status, 'INCOMPLETE_INSPECT_FRESHNESS_AND_RELEASE');
  assert.equal(report.observations[0].transitionWindowOpen, true);
  assert.equal(report.observations[1].currentIdentity, false);
});
test('pre-retag healthy timestamp and malformed state cannot certify new observation', async () => {
  const old = await execute(['read-status', TARGET, RETAG], deps({ readRemote: async (key) => key.startsWith('release:') ? { version: 3, releaseSha: TARGET, services: SERVICES, at: AFTER } : state({ lastObservedAt: '2026-09-30T17:59:00.000Z' }) }));
  assert.equal(old.status, 'INCOMPLETE_INSPECT_FRESHNESS_AND_RELEASE');
  assert.equal(old.observations[1].afterRetag, false);
  const malformed = await execute(['read-status', TARGET, RETAG], deps({ readRemote: async () => ({ phase: LEAK, lastObservedAt: LEAK }) }));
  assert.equal(malformed.status, 'INCOMPLETE_INSPECT_FRESHNESS_AND_RELEASE');
  assert.equal(JSON.stringify(malformed).includes(LEAK), false);
});
test('bounded KV read failure returns closed error, does not echo exception or retry', async () => {
  let calls = 0;
  const report = await execute(['read-status', TARGET, RETAG], deps({ readRemote: async () => { calls++; throw new Error(LEAK); } }));
  assert.equal(calls, 5);
  assert.equal(report.errors.length, 5);
  assert.equal(JSON.stringify(report).includes(LEAK), false);
});
test('arguments and identity are checked before authenticated reads', async () => {
  let calls = 0; const reader = async () => { calls++; };
  await assert.rejects(execute(['read-status', 'invalid', RETAG], deps({ readRemote: reader })), /INVALID_ARGUMENTS/);
  await assert.rejects(execute(['read-status', TARGET, RETAG], deps({ readConfig: async () => CONFIG.replace('71b844ca77a84ff59e50ea7ca49c4310', 'c'.repeat(32)), readRemote: reader })), /KV_IDENTITY_MISMATCH/);
  await assert.rejects(execute(['read-status', TARGET, '2026-09-30T19:00:00.000Z'], deps({ readRemote: reader })), /RETAG_TIMESTAMP_IN_FUTURE/);
  assert.equal(calls, 0);
});
test('only exact keys can produce remote get arguments, never metrics or write verbs', () => {
  const args = kvArguments(KEYS[1][0]);
  assert.deepEqual(args.slice(1, 4), ['kv', 'key', 'get']);
  assert.equal(args.includes('--remote'), true);
  assert.equal(args.includes('--text'), false);
  assert.throws(() => kvArguments('probe:production:kv-write-selftest'), /KEY_NOT_ALLOWED/);
});
test('Wrangler execution captures stdout in RAM with timeout and log/telemetry disabled', async () => {
  let options;
  assert.deepEqual(await readRemote(KEYS[1][0], async (_exe, _args, opts) => { options = opts; return { stdout: JSON.stringify(state()) }; }), state());
  assert.equal(options.timeout, 25000);
  assert.equal(options.env.WRANGLER_WRITE_LOGS, 'false');
  assert.equal(options.env.WRANGLER_SEND_METRICS, 'false');
  await assert.rejects(readRemote(KEYS[1][0], async () => { throw new Error(LEAK); }), /KV_READ_FAILED_OR_INVALID_JSON/);
});

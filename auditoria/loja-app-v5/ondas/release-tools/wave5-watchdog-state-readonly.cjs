/* Release verification only: no /metrics, ingest token, KV writes or deploy. */
const { execFile } = require('node:child_process');
const { readFile, writeFile } = require('node:fs/promises');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const execFileAsync = promisify(execFile);

const REPO = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const WORKER_DIR = path.join(REPO, 'restaurant-os/services/external-watchdog');
const CONFIG = path.join(WORKER_DIR, 'wrangler.jsonc');
const WRANGLER = path.join(WORKER_DIR, 'node_modules/wrangler/bin/wrangler.js');
const NAMESPACE = '71b844ca77a84ff59e50ea7ca49c4310';
const WORKER = 'mawall-external-watchdog';
const SHA40 = /^[a-f0-9]{40}$/;
const KEYS = Object.freeze([
  ['release:production:first-seen', null],
  ['check:production:api-version', 'restaurant-os-api'],
  ['check:production:api-fleet', 'restaurant-os-api'],
  ['check:production:admin-version', 'restaurant-os-web'],
  ['check:production:menu-version', 'restaurant-os-menu'],
]);
const DOCS = [
  'https://developers.cloudflare.com/kv/reference/kv-commands/#kv-key-get',
  'https://developers.cloudflare.com/kv/concepts/how-kv-works/#consistency',
];
class SafeFailure extends Error { constructor(code) { super(code); this.code = code; } }
const instant = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
const sha = (value) => typeof value === 'string' && SHA40.test(value) ? value : null;

function assertIdentity(text) {
  if (!/"name"\s*:\s*"mawall-external-watchdog"/.test(text) ||
      !/"WATCHDOG_ENVIRONMENT"\s*:\s*"production"/.test(text)) throw new SafeFailure('CONFIG_IDENTITY_MISMATCH');
  const namespaces = text.match(/"kv_namespaces"\s*:\s*\[([\s\S]*?)\]/)?.[1];
  const entries = namespaces?.match(/\{[^{}]*\}/g) ?? [];
  if (entries.length !== 1 || !/"binding"\s*:\s*"WATCHDOG_STATE"/.test(entries[0]) ||
      !new RegExp('"id"\\s*:\\s*"' + NAMESPACE + '"').test(entries[0])) throw new SafeFailure('KV_IDENTITY_MISMATCH');
}

function kvArguments(key) {
  if (!KEYS.some(([allowed]) => key === allowed)) throw new SafeFailure('KEY_NOT_ALLOWED');
  // Omit --text: Wrangler's binary stdout bypasses logger banners. Raw bytes
  // stay in this process and are projected before any print or report write.
  return [WRANGLER, 'kv', 'key', 'get', key, '--namespace-id', NAMESPACE, '--remote', '--config', CONFIG];
}

async function readRemote(key, run = execFileAsync) {
  try {
    const result = await run(process.execPath, kvArguments(key), {
      cwd: WORKER_DIR, timeout: 25000, maxBuffer: 1024 * 1024, windowsHide: true,
      env: { ...process.env, WRANGLER_LOG: 'error', WRANGLER_WRITE_LOGS: 'false', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' },
    });
    return JSON.parse(String(result.stdout));
  } catch { throw new SafeFailure('KV_READ_FAILED_OR_INVALID_JSON'); }
}

async function projectCheck(raw, key, expected, sinceMs, nowMs) {
  const { readState } = await import(pathToFileURL(path.join(WORKER_DIR, 'src/alerts.mjs')).href);
  const state = await readState({ get: async () => raw }, key);
  const at = state?.lastObservedAt;
  const ageSeconds = instant(at) ? Math.floor((nowMs - Date.parse(at)) / 1000) : null;
  const afterRetag = instant(at) && Date.parse(at) >= sinceMs;
  const currentIdentity = sha(state?.releaseSha) === expected;
  return {
    key, phase: state?.phase ?? 'unknown', lastObservedAt: instant(at) ? at : null,
    releaseSha: sha(state?.releaseSha), expectedSha: expected,
    ageSeconds, afterRetag, currentIdentity,
    passed: state?.phase === 'healthy' && currentIdentity && afterRetag && ageSeconds !== null && ageSeconds >= 0 && ageSeconds <= 75 * 60,
  };
}

function projectRelease(raw, expectedSha, expectedServices, sinceMs, nowMs) {
  const at = instant(raw?.at) ? raw.at : null;
  const services = Object.fromEntries(Object.keys(expectedServices).map((name) => [name, sha(raw?.services?.[name])]));
  const currentRoster = Object.entries(expectedServices).every(([name, expected]) => services[name] === expected);
  const atMs = at ? Date.parse(at) : NaN;
  return {
    key: KEYS[0][0], releaseSha: sha(raw?.releaseSha), firstSeenAt: at, services,
    currentRoster, afterRetag: atMs >= sinceMs,
    transitionWindowOpen: Number.isFinite(atMs) && nowMs - atMs >= 0 && nowMs - atMs < 20 * 60 * 1000,
    passed: raw?.version === 3 && sha(raw?.releaseSha) === expectedSha && currentRoster && atMs >= sinceMs && atMs <= nowMs,
  };
}

async function execute(argv = [], deps = {}) {
  const mode = argv[0] ?? 'dry-plan';
  const now = deps.now ?? new Date();
  const base = { generatedAt: now.toISOString(), worker: WORKER, environment: 'production', namespaceId: NAMESPACE, mutations: 0, docs: DOCS };
  if (mode === 'dry-plan' && argv.length <= 1) return {
    ...base, status: 'DRY_PLAN_NO_NETWORK', reads: KEYS.map(([key]) => key),
    command: 'node work/wave5-watchdog-state-readonly.cjs read-status <SHA40-publicado> <retag-UTC-ISO>',
    limits: ['Read-only KV state; no /metrics KV selftest.', 'KV is eventually consistent; incomplete read requires a later bounded run.', 'Does not certify synthetic, backup, alert delivery, Worker activation variables or ledger.'],
  };
  if (mode !== 'read-status' || argv.length !== 3 || !SHA40.test(argv[1] ?? '') || !instant(argv[2])) throw new SafeFailure('INVALID_ARGUMENTS');
  const target = argv[1], sinceMs = Date.parse(argv[2]);
  if (sinceMs > now.getTime()) throw new SafeFailure('RETAG_TIMESTAMP_IN_FUTURE');
  assertIdentity(await (deps.readConfig ?? (() => readFile(CONFIG, 'utf8')))());
  const buildRoster = deps.buildRoster ?? (await import(pathToFileURL(path.join(WORKER_DIR, 'scripts/release-roster.mjs')).href)).buildReleaseRoster;
  let expectedServices;
  try { expectedServices = buildRoster(target); } catch { throw new SafeFailure('LOCAL_RELEASE_ROSTER_UNPROVEN'); }
  if (!['restaurant-os-api', 'restaurant-os-web', 'restaurant-os-menu'].every((name) => sha(expectedServices?.[name]))) throw new SafeFailure('LOCAL_RELEASE_ROSTER_UNPROVEN');
  const reader = deps.readRemote ?? readRemote;
  const errors = [];
  const observations = [];
  for (const [key, service] of KEYS) {
    try {
      const raw = await reader(key);
      observations.push(service ? await projectCheck(raw, key, expectedServices[service], sinceMs, now.getTime()) : projectRelease(raw, target, expectedServices, sinceMs, now.getTime()));
    } catch { errors.push({ key, code: 'KV_READ_OR_STATE_PROJECTION_FAILED' }); }
  }
  return {
    ...base, status: errors.length === 0 && observations.length === KEYS.length && observations.every((o) => o.passed) ? 'PASS_CURRENT_RELEASE_PROBES_OBSERVED' : 'INCOMPLETE_INSPECT_FRESHNESS_AND_RELEASE',
    targetSha: target, retaggedAt: argv[2], expectedServices, observations, errors,
    limits: ['Only the four release-bearing probe states and first-seen roster.', 'KV propagation can lag; an incomplete snapshot is not a definitive outage verdict.', 'Healthy unchanged states refresh at most hourly; afterRetag is required here to prove a post-retag observation.', 'No /metrics, synthetic/backup reads, alert sends, secret lookup or remote writes.'],
  };
}

module.exports = { execute, assertIdentity, kvArguments, readRemote, projectCheck, projectRelease, KEYS };
if (require.main === module) {
  (async () => {
    let report;
    try { report = await execute(process.argv.slice(2)); }
    catch (error) { report = { status: 'STOPPED', mutations: 0, error: error instanceof SafeFailure ? error.code : 'UNCLASSIFIED_LOCAL_FAILURE' }; process.exitCode = 1; }
    const serialized = JSON.stringify(report, null, 2);
    await writeFile(path.join(__dirname, 'wave5-watchdog-state-readonly.json'), serialized + '\n');
    process.stdout.write(serialized + '\n');
  })().catch(() => { process.stderr.write('WATCHDOG_READONLY_REPORT_WRITE_FAILED\n'); process.exitCode = 1; });
}

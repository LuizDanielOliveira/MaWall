const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const fs = require('node:fs');
const path = require('node:path');
const run = promisify(execFile);
const cli = 'C:/Users/Luiz/AppData/Roaming/npm/node_modules/@railway/cli/bin/railway.exe';
const cwd = 'C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os';
const project = 'e479532f-934b-48c4-a03b-e4fb52b685e2';
const services = ['intelligent-charm', 'restaurant-os-worker', 'restaurant-os-worker-outbound', 'restaurant-os-worker-analytics', 'restaurant-os-kafka-consumer', 'storefront', 'MaWall'];
const target = process.argv[2] || null;
if (target && !/^[a-f0-9]{40}$/.test(target)) throw Error('Expected SHA40 argument');
const report = { capturedAt: new Date().toISOString(), project, environment: 'production', targetCommit: target, mutations: 0, secretsEmitted: false, scope: 'Bounded deployment list only; no variables, logs, credentials or business data', services: [] };
const safeSha = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) ? value : null;
const safeDate = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? value : null;
const safeId = value => typeof value === 'string' && /^[a-f0-9-]{36}$/.test(value) ? value : null;
const safeStatus = value => ['SUCCESS','FAILED','BUILDING','INITIALIZING','DEPLOYING','CRASHED','REMOVED','SKIPPED','WAITING','QUEUED','CANCELED','CANCELLED','SLEEPING'].includes(value) ? value : 'UNKNOWN';
const take = row => ({ id: safeId(row.id), status: safeStatus(row.status), commit: safeSha(row.meta?.commitHash ?? row.meta?.commitSha ?? row.meta?.gitCommitHash ?? row.commitHash ?? row.commit), createdAt: safeDate(row.createdAt), updatedAt: safeDate(row.updatedAt), deployedAt: safeDate(row.deployedAt) });
const snapshot = async service => {
  const result = { service, checkedAt: new Date().toISOString(), attempts: 0 };
  for (let attempt = 1; attempt <= 2; attempt++) {
    result.attempts = attempt;
    try {
      const { stdout } = await run(cli, ['deployment', 'list', '-p', project, '-e', 'production', '-s', service, '--limit', '6', '--json'], { cwd, windowsHide: true, timeout: 20000, maxBuffer: 3000000, encoding: 'utf8' });
      const parsed = JSON.parse(stdout);const rows = Array.isArray(parsed) ? parsed : parsed.deployments;
      if (!Array.isArray(rows)) throw Error('Unexpected deployment shape');
      result.deployments = rows.map(take);
      result.latestSuccess = result.deployments.find(row => row.status === 'SUCCESS') ?? null;
      result.target = target ? result.deployments.find(row => row.commit === target) ?? null : null;
      result.observation = target ? result.target?.status === 'SUCCESS' ? 'TARGET_SUCCESS' : result.target ? 'TARGET_' + result.target.status : 'TARGET_NOT_IN_RECENT_SIX' : 'SNAPSHOT_ONLY';
      return result;
    } catch (error) {
      result.errorClass = error.killed ? 'TIMEOUT' : 'CLI_OR_JSON_UNAVAILABLE';
      if (attempt === 1) await new Promise(resolve => setTimeout(resolve, 1000));
    }
  }
  result.observation = 'INCONCLUSIVE';return result;
};
(async () => {
  // At most two control-plane calls in flight, two attempts each. No watch loop.
  for (let index = 0; index < services.length; index += 2) report.services.push(...await Promise.all(services.slice(index, index + 2).map(snapshot)));
  report.finishedAt = new Date().toISOString();
  report.status = target ? report.services.every(row => row.observation === 'TARGET_SUCCESS') ? 'ALL_SEVEN_TARGET_SUCCESS' : 'NOT_CONVERGED_OR_INCONCLUSIVE' : 'READ_ONLY_SNAPSHOT';
  const output = path.join(__dirname, 'wave5-deployments-readonly.json');fs.writeFileSync(output, JSON.stringify(report, null, 2));console.log(JSON.stringify(report));
})().catch(() => { console.log(JSON.stringify({ status: 'INCONCLUSIVE', secretsEmitted: false }));process.exitCode = 1; });

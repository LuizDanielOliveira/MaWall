'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const headSha = '6a7196bd15751b1eb2f25e16455ac6a64faf264e';
const gh = 'C:/Program Files/GitHub CLI/gh.exe';
try {
  const payload = JSON.parse(execFileSync(gh, ['api', `repos/LuizDanielOliveira/MaWall/actions/runs?event=deployment_status&head_sha=${headSha}&per_page=100`], { encoding: 'utf8', timeout: 30000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }));
  if (!Array.isArray(payload.workflow_runs) || payload.workflow_runs.length >= 100) throw new Error('unbounded response');
  const keys = ['id', 'event', 'status', 'conclusion', 'name', 'head_sha', 'created_at', 'updated_at'];
  const runs = payload.workflow_runs.filter(r => r.head_sha === headSha && r.event === 'deployment_status').map(r => Object.fromEntries(keys.map(k => [k, r[k] ?? null])));
  const receipt = { checkedAt: new Date().toISOString(), headSha, totalCount: runs.length, manualWorkflowDispatchByTeam: 0, runs, successfulCiClaimed: false };
  fs.writeFileSync(path.join(__dirname, 'github-automatic-deployment-status-readback.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ status: 'READBACK_RECORDED', checkedAt: receipt.checkedAt, headSha, totalCount: runs.length, conclusions: [...new Set(runs.map(r => r.conclusion))], manualWorkflowDispatchByTeam: 0, successfulCiClaimed: false }) + '\n');
} catch {
  process.stderr.write('Read-only GitHub readback did not complete; no workflow was dispatched. Raw output withheld.\n');
  process.exitCode = 1;
}

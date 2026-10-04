'use strict';
// Read-only Git inventory. Writes a proposal in this work directory; never stages.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).trim();
const paths = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }).split('\0').filter(Boolean);
const tracked = paths('diff', '--name-only', 'HEAD', '-z');
const untracked = paths('ls-files', '--others', '--exclude-standard', '-z');
const approvedNewPrefixes = [
  'restaurant-os/apps/menu/src/',
  'restaurant-os/apps/web/src/',
  'restaurant-os/services/api/src/',
  'restaurant-os/services/api/prisma/migrations/',
];
const approvedNewDocs = new Set([
  'restaurant-os/apps/menu/DESIGN-PARITY-REPAIR.md',
  'auditoria/loja-app-v5/ondas/repair-20260930-review.md',
]);
const excluded = [];
const selected = [];
for (const [state, list] of [['tracked-change', tracked], ['untracked', untracked]]) {
  for (const name of list) {
    let reason = null;
    if (name === 'pnpm-lock.yaml') reason = 'Root lockfile is unrelated; actual workspace lock lives under restaurant-os and is unchanged.';
    else if (state === 'untracked' && name.startsWith('auditoria/loja-app-v5/ondas/') && !approvedNewDocs.has(name)) reason = 'Historical wave evidence; do not relabel or mix with this repair.';
    else if (state === 'untracked' && !approvedNewDocs.has(name) && !approvedNewPrefixes.some(prefix => name.startsWith(prefix))) reason = 'Outside the reviewed new source/document allowlist; requires separate review.';
    else if (state === 'tracked-change' && !name.startsWith('restaurant-os/') && name !== 'auditoria/loja-app-v5/CONTINUAR-LOJA-APP-V5.md' && !approvedNewDocs.has(name)) reason = 'Outside reviewed tracked campaign scope.';
    if (reason) { excluded.push({ path: name, state, reason }); continue; }
    const full = path.resolve(repo, name);
    if (!full.startsWith(path.resolve(repo) + path.sep)) throw new Error('Path escaped repository');
    const present = fs.existsSync(full);
    const bytes = present ? fs.readFileSync(full) : null;
    selected.push({
      path: name, state, present,
      bytes: bytes?.length ?? 0,
      sha256Lf: bytes ? crypto.createHash('sha256').update(bytes.toString('utf8').replace(/\r\n/g, '\n')).digest('hex') : null,
    });
  }
}
selected.sort((a, b) => a.path.localeCompare(b.path));
excluded.sort((a, b) => a.path.localeCompare(b.path));
const manifest = {
  generatedAt: new Date().toISOString(), repository: repo, branch: git('branch', '--show-current'),
  head: git('rev-parse', 'HEAD'), originMainLocalRef: git('rev-parse', 'origin/main'),
  boundary: 'Proposal only. No add/commit/merge/fetch. Refresh before staging; source may still be edited by agents.',
  counts: { selected: selected.length, tracked: selected.filter(x => x.state === 'tracked-change').length, new: selected.filter(x => x.state === 'untracked').length, excluded: excluded.length },
  selected, excluded,
};
fs.writeFileSync(path.join(__dirname, 'staging-proposal.json'), JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(__dirname, 'staging-proposal.paths.nul'), Buffer.from(selected.map(x => x.path).join('\0') + '\0', 'utf8'));
fs.writeFileSync(path.join(__dirname, 'staging-proposal.paths.txt'), selected.map(x => x.path).join('\n') + '\n');
console.log(JSON.stringify({ branch: manifest.branch, head: manifest.head, counts: manifest.counts, migrations: selected.filter(x => x.path.includes('/prisma/migrations/')).map(x => x.path), excludedNonHistorical: excluded.filter(x => !x.path.startsWith('auditoria/loja-app-v5/ondas/')) }, null, 2));

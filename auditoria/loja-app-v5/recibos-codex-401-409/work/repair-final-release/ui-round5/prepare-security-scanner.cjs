'use strict';
const fs = require('node:fs');
const path = require('node:path');
const prior = path.join(__dirname, '../ui-round4/scan-round4.cjs');
const exactScope = [
  'restaurant-os/apps/web/src/components/menu/menu-workspace.css',
  'restaurant-os/deploy/railway/RELEASE_TRIGGER.md',
].sort();
let code = fs.readFileSync(prior, 'utf8')
  .replaceAll('ROUND4_SECURITY_OUTPUT', 'ROUND5_SECURITY_OUTPUT')
  .replaceAll('round4', 'round5')
  .replace(/const allowedNew = new Set\(\[[\s\S]*?\]\);/, 'const allowedNew = new Set();');
const from = code.indexOf('function names() {');
const to = code.indexOf('\nfunction inventory()', from);
if (from < 0 || to < 0) throw Error('Prior scanner structure changed');
code = code.slice(0, from) + `const exactScope = ${JSON.stringify(exactScope, null, 2)};
function names() {
  const tracked = list(git('diff','HEAD','--name-only','--diff-filter=ACMR','-z')).sort();
  if (JSON.stringify(tracked) !== JSON.stringify(exactScope)) throw Error('Changed tracked path set differs from reviewed CSS+release-marker scope');
  if (list(git('diff','HEAD','--name-only','--diff-filter=D','-z')).length) throw Error('Deletion needs separate review');
  for (const name of exactScope) {
    if (!fs.existsSync(path.join(repo,name))) throw Error('Reviewed file missing');
  }
  return exactScope;
}` + code.slice(to);
code = code.replace(
  'Exact working-tree bytes of tracked diff plus explicit reviewed new round5 sources, migration, document and local artwork; no index mutation, historical artifacts or Git history',
  'Exact two tracked working-tree files: responsive inspector CSS and release marker Markdown. No JavaScript changed; no historical artifacts, index mutation or Git history scan',
);
fs.writeFileSync(path.join(__dirname, 'scan-round5.cjs'), code);
console.log(JSON.stringify({prepared: true, exactScope, parentScanner: prior}));

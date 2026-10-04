'use strict';
const fs = require('node:fs');
const path = require('node:path');
const prior = path.join(__dirname, '../ui-round4/scan-round4.cjs');
const reviewed = JSON.parse(fs.readFileSync(path.join(__dirname, 'round6-new-source-scope.json'), 'utf8'));
const exactScope = [...reviewed.expectedPaths].sort();
const newFiles = [...reviewed.newFiles].sort();
if (exactScope.length !== 8 || newFiles.length !== 1 || !/^[a-f0-9]{40}$/.test(reviewed.baseSha)) throw Error('Unexpected reviewed scope');
let code = fs.readFileSync(prior, 'utf8')
  .replaceAll('ROUND4_SECURITY_OUTPUT', 'ROUND6_SECURITY_OUTPUT')
  .replaceAll('round4', 'round6')
  .replace(/const allowedNew = new Set\(\[[\s\S]*?\]\);/, `const allowedNew = new Set(${JSON.stringify(newFiles)});`);
const from = code.indexOf('function names() {');
const to = code.indexOf('\nfunction inventory()', from);
if (from < 0 || to < 0) throw Error('Prior scanner structure changed');
code = code.slice(0, from) + `const exactScope = ${JSON.stringify(exactScope, null, 2)};
const expectedBase = ${JSON.stringify(reviewed.baseSha)};
function names() {
  if (git('rev-parse','HEAD').toString().trim() !== expectedBase) throw Error('Reviewed base HEAD changed');
  const tracked = list(git('diff','HEAD','--name-only','--diff-filter=ACMR','-z')).sort();
  const expectedTracked = exactScope.filter(name => !allowedNew.has(name));
  if (JSON.stringify(tracked) !== JSON.stringify(expectedTracked)) throw Error('Changed tracked paths differ from reviewed seven-file scope');
  if (list(git('diff','HEAD','--name-only','--diff-filter=D','-z')).length) throw Error('Deletion needs separate review');
  const untracked = list(git('ls-files','--others','--exclude-standard','-z'));
  for (const name of allowedNew) if (!untracked.includes(name)) throw Error('Reviewed new test must remain explicit and untracked until security completes');
  for (const name of exactScope) if (!fs.existsSync(path.join(repo,name))) throw Error('Reviewed file missing');
  return exactScope;
}` + code.slice(to);
code = code.replace(
  'Exact working-tree bytes of tracked diff plus explicit reviewed new round6 sources, migration, document and local artwork; no index mutation, historical artifacts or Git history',
  'Exact eight-file Round6 scope: seven tracked files plus one explicitly reviewed new AuthProvider regression test; no historical artifacts, index mutation or Git history scan',
);
fs.writeFileSync(path.join(__dirname, 'scan-round6.cjs'), code);
console.log(JSON.stringify({prepared:true,base:reviewed.baseSha,exactScope,newFiles,parentScanner:prior}));

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const repo = 'C:/Users/Luiz/Documents/GitHub/MaWall';
const git = (...args) => cp.execFileSync('git', args, { cwd: repo, encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 }).trim();
const paths = git('ls-files', '-z').split('\0').filter(name => /(?:^|\/)(?:package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc)$/.test(name)).sort();
const entries = paths.map(name => {
  const bytes = fs.readFileSync(path.join(repo, name));
  const currentGitBlob = git('hash-object', `--path=${name}`, name);
  const headGitBlob = git('rev-parse', `HEAD:${name}`);
  return { path: name, bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), currentGitBlob, headGitBlob, unchanged: currentGitBlob === headGitBlob };
});
const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'restaurant-os/package.json'), 'utf8'));
const pnpm = cp.execFileSync('powershell.exe', ['-NoProfile', '-Command', "& 'C:\\Users\\Luiz\\AppData\\Local\\pnpm\\bin\\pnpm.ps1' --version"], { cwd: path.join(repo, 'restaurant-os'), encoding: 'utf8', windowsHide: true }).trim();
const pinnedPnpm = manifest.packageManager.match(/^pnpm@([^+]+)/)?.[1];
const result = {
  atUtc: new Date().toISOString(),
  status: 'PASS_LOCAL_DEPENDENCY_INPUT_INTEGRITY_ONLY',
  head: git('rev-parse', 'HEAD'),
  node: process.version,
  nodeRequired: manifest.engines.node,
  pnpm,
  pnpmRequired: pinnedPnpm,
  unchangedInputCount: entries.filter(entry => entry.unchanged).length,
  inputCount: entries.length,
  entries,
  network: 0,
  installedDependenciesReinstalled: false,
  advisoryAudit: 'NOT_RUN: no offline advisory procedure/cache was documented in the previous source-security receipt. No vulnerability-currentness claim.',
};
if (entries.some(entry => !entry.unchanged) || process.version !== `v${manifest.engines.node}` || pnpm !== pinnedPnpm) {
 console.log(JSON.stringify({ node: result.node, nodeRequired: result.nodeRequired, pnpm, pnpmRequired: pinnedPnpm, changedInputs: entries.filter(entry => !entry.unchanged).map(entry => entry.path) }));
 throw Error('DEPENDENCY_INPUT_OR_TOOLCHAIN_DRIFT');
}
fs.writeFileSync(path.join(__dirname, 'dependency-input-integrity.json'), JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ status: result.status, inputs: entries.length, unchanged: result.unchangedInputCount, node: result.node, pnpm: result.pnpm, network: 0 }));

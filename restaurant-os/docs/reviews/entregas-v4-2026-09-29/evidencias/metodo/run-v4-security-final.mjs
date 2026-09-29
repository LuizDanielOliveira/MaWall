import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, delimiter, resolve } from 'node:path';

const root = process.cwd();
const out = resolve(root, 'docs/reviews/entregas-v4-2026-09-29/evidencias/testes/security-final');
mkdirSync(out, { recursive: true });
if (process.version !== 'v22.23.2') throw Error('Expected Node 22.23.2');
const sha256 = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const git = args => {
  const r = spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 30000 });
  if (r.status !== 0) throw Error('Git identity check failed');
  return r.stdout.trim();
};
const head = git(['rev-parse', 'HEAD']);
if (head !== '3935f6a969f3df0a00d224a4bc8095d83e8a6c24') throw Error('Unexpected source checkpoint');
const identity = () => Object.fromEntries([
  'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
  'apps/web/dist/index.html', 'apps/menu/dist/index.html',
].map(path => [path, sha256(path)]));
const before = identity();
if (before['apps/web/dist/index.html'] !== 'f0a8ab2a89c6a65b29b7eb151ab791214e5950ed43a85654fbea5de488b67e5d') throw Error('Web artifact changed');
const menuManifestPath = resolve(root, 'docs/reviews/entregas-v4-2026-09-29/evidencias/portal-final-artifact-return-fixed/artifact.json');
const menuArtifact = JSON.parse(readFileSync(menuManifestPath, 'utf8').replace(/^\uFEFF/, ''));
for (const file of menuArtifact.files) {
  if (sha256(resolve(root, 'apps/menu/dist', file.path)) !== file.sha256) throw Error('Menu artifact differs from frozen manifest: ' + file.path);
}
const pathKey = Object.keys(process.env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
const env = { ...process.env, [pathKey]: dirname(process.execPath) + delimiter + process.env[pathKey] };
const steps = [
  ['web-security-baseline', 'node', ['scripts/check-web-security-baseline.mjs']],
  ['frontend-secret-exposure', 'node', ['scripts/check-frontend-secret-exposure.mjs']],
  ['public-store-isolation', 'node', ['scripts/check-public-store-isolation.mjs']],
  ['tenant-isolation', 'node', ['scripts/check-tenant-isolation.mjs']],
  ['tenant-query-scoping', 'node', ['scripts/check-tenant-query-scoping.mjs']],
  ['mfa-runtime', 'pnpm', ['check:mfa-runtime']],
  ['dependency-audit', 'pnpm', ['audit', '--audit-level=moderate', '--json']],
];
const report = { startedAt: new Date().toISOString(), head, node: process.version, before, menuManifestSha256: sha256(menuManifestPath), menuFilesVerified: menuArtifact.files.length, steps: [], boundary: 'Local source and compiled artifacts only; no publication, authenticated production audit or performance acceptance.' };
const save = () => writeFileSync(resolve(out, 'manifest.json'), JSON.stringify(report, null, 2) + '\n');
save();
for (const [name, command, args] of steps) {
  const started = Date.now();
  const result = spawnSync(command === 'node' ? process.execPath : command, args, {
    cwd: root, env, shell: command === 'pnpm' && process.platform === 'win32',
    encoding: 'utf8', timeout: 180000, maxBuffer: 16 * 1024 * 1024,
  });
  const log = name + '.log';
  writeFileSync(resolve(out, log), (result.stdout ?? '') + (result.stderr ?? ''));
  const entry = { name, command, args, log, exitCode: result.status, signal: result.signal, error: result.error?.code ?? null, elapsedMs: Date.now() - started, passed: result.status === 0 && !result.error };
  report.steps.push(entry); save(); console.log(JSON.stringify(entry));
}
report.after = identity();
report.identityUnchanged = JSON.stringify(before) === JSON.stringify(report.after) && head === git(['rev-parse', 'HEAD']);
report.completedAt = new Date().toISOString();
report.passed = report.identityUnchanged && report.steps.every(step => step.passed);
save();
if (!report.passed) process.exitCode = 1;

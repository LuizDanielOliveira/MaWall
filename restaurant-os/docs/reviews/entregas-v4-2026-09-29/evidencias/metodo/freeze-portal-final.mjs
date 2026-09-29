import { cp, readFile, readdir, mkdir, writeFile, access } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, relative } from 'node:path';
import assert from 'node:assert/strict';
const label = process.argv.find(value => value.startsWith('--label='))?.slice(8);
if (label && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(label)) throw new Error('Invalid artifact label');
const suffix = label ? `-${label}` : process.argv.includes('--3ds-fixed') ? '-3ds-fixed' : '';
const source = 'apps/menu/dist', target = `.tmp/portal-v4-final${suffix}-dist`;
const evidence = `docs/reviews/entregas-v4-2026-09-29/evidencias/portal-final-artifact${suffix}`;
async function inventory(root) {
  const rows = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) await walk(path);
      else {
        const data = await readFile(path);
        rows.push({ path: relative(root, path).replaceAll('\\', '/'), bytes: data.length, sha256: createHash('sha256').update(data).digest('hex') });
      }
    }
  }
  await walk(root); return rows.sort((a,b) => a.path.localeCompare(b.path));
}
let exists = false;
try { await access(target); exists = true; } catch (error) { if(error.code !== 'ENOENT') throw error; }
assert.equal(exists, false, 'Never overwrite an earlier pinned artifact');
const before = await inventory(source);
await cp(source, target, { recursive: true, errorOnExist: true });
const copied = await inventory(target), after = await inventory(source);
assert.deepEqual(copied, before); assert.deepEqual(after, before);
const manifest = {
  frozenAt: new Date().toISOString(), source, target,
  head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding:'utf8' }).trim(),
  sourceDiffSha256: createHash('sha256').update(execFileSync('git', ['diff', 'HEAD', '--', 'apps/menu', 'packages', 'pnpm-lock.yaml'], { encoding:'utf8' })).digest('hex'),
  build: JSON.parse(await readFile(join(target, 'version.json'), 'utf8')),
  verifiedEqualBeforeAfterAndCopy: true, files: copied,
};
await mkdir(evidence, { recursive: true });
await writeFile(join(evidence, 'artifact.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ head: manifest.head, files: copied.length, artifact: join(evidence, 'artifact.json') }));

import { readFile, realpath, stat } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { inspectCurationManifest } from './curation-manifest';

async function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || !args[0].startsWith('--manifest='))
    throw new Error('CURATION_MANIFEST_ARGUMENT_REQUIRED');
  const root = await realpath(process.cwd());
  const load = async (path: string) => {
    if (
      !path ||
      isAbsolute(path) ||
      path.includes('\\') ||
      path.split('/').includes('..')
    )
      throw new Error('CURATION_PATH_INVALID');
    const resolved = await realpath(resolve(root, path));
    const rel = relative(root, resolved);
    if (!rel || rel.startsWith('..') || isAbsolute(rel))
      throw new Error('CURATION_PATH_INVALID');
    if ((await stat(resolved)).size > 2 * 1024 * 1024)
      throw new Error('CURATION_ARTIFACT_TOO_LARGE');
    const bytes = await readFile(resolved);
    return { bytes, value: JSON.parse(bytes.toString('utf8')) as unknown };
  };
  const manifest = await load(args[0].slice(11));
  const report = await inspectCurationManifest(manifest.value, load);
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  if (report.issues.length) process.exitCode = 1;
}
void main().catch(() => {
  process.stderr.write('CURATION_INPUT_OR_ARTIFACT_INVALID\n');
  process.exitCode = 1;
});

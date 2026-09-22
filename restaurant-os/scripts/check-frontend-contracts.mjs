import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { createHermeticViteBuildEnvironment } from './lib/hermetic-vite-build.mjs';
import { artifactHash, assertArtifactReceipt, candidateInputs, runRequiredFrontend } from './lib/frontend-contract-artifact.mjs';

const app = process.argv.find((arg) => arg.startsWith('--app='))?.slice(6);
if (!['web', 'menu'].includes(app)) throw new Error('FRONTEND_APP_REQUIRED:web|menu');
const root = resolve(import.meta.dirname, '../..');
const project = join(root, 'restaurant-os');
const appDir = join(project, 'apps', app);
const dist = join(appDir, 'dist');
const receiptPath = join(project, '.tmp', 'frontend-contracts', `${app}.json`);

try {
  runRequiredFrontend({
    buildOnly: process.argv.includes('--build-only'),
    testOnly: process.argv.includes('--test-only'),
    build() {
      rmSync(receiptPath, { force: true });
      const candidate = candidateInputs(root, app);
      const env = createHermeticViteBuildEnvironment({ candidateSha: candidate.commit });
      const result = spawnSync('pnpm', ['--filter', `@restaurant-os/${app}`, 'build'], {
        cwd: project, env, shell: process.platform === 'win32', stdio: 'inherit', windowsHide: true,
      });
      if (result.status !== 0) throw new Error(`FRONTEND_BUILD_FAILED:${result.status}`);
      if (JSON.stringify(candidate) !== JSON.stringify(candidateInputs(root, app))) {
        throw new Error('FRONTEND_SOURCE_CHANGED_DURING_BUILD');
      }
      // This receipt stays outside the distributable. Same SHA with dirty source
      // or an old/dist-modified bundle is not accepted as the current candidate.
      mkdirSync(dirname(receiptPath), { recursive: true });
      writeFileSync(receiptPath, JSON.stringify({ schema: 1, app, ...candidate, artifactHash: artifactHash(dist) }));
    },
    verify() {
      assertArtifactReceipt({
        app, candidate: candidateInputs(root, app),
        receipt: JSON.parse(readFileSync(receiptPath, 'utf8')),
        manifest: JSON.parse(readFileSync(join(dist, 'version.json'), 'utf8')),
        digest: artifactHash(dist),
      });
    },
    test() {
      const command = JSON.parse(readFileSync(join(appDir, 'package.json'), 'utf8')).scripts.test;
      if (!command.startsWith('node --test ')) throw new Error('FRONTEND_TEST_COMMAND_UNRECOGNIZED');
      const env = createHermeticViteBuildEnvironment({ candidateSha: candidateInputs(root, app).commit });
      const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...command.slice(12).trim().split(/\s+/)], {
        cwd: appDir, env: { ...env, NODE_ENV: 'test', MENU_ARTIFACT_REQUIRED: '1', WEB_ARTIFACT_REQUIRED: '1' },
        encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, windowsHide: true,
      });
      process.stdout.write(result.stdout ?? '');
      process.stderr.write(result.stderr ?? '');
      return { status: result.status, output: result.stdout ?? '' };
    },
  });
} catch (error) {
  console.error(`[frontend-contracts:${app}] ${error.message}`);
  process.exitCode = 1;
}

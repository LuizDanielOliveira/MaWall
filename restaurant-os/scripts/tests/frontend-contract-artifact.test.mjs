import assert from 'node:assert/strict';
import test from 'node:test';
import { assertArtifactReceipt, assertNoSkippedTests, runRequiredFrontend } from '../lib/frontend-contract-artifact.mjs';

const candidate = { commit: 'a'.repeat(40), sourceHash: 'current source' };
const receipt = { schema: 1, app: 'menu', ...candidate, artifactHash: 'current bundle' };
const valid = { app: 'menu', candidate, receipt, manifest: { service: 'restaurant-os-menu', commit: candidate.commit }, digest: 'current bundle' };

test('somente artefato do commit, da fonte e dos bytes validados passa', () => {
  assert.doesNotThrow(() => assertArtifactReceipt(valid));
  assert.throws(() => assertArtifactReceipt({ ...valid, receipt: null }), /RECEIPT_MISSING/);
  assert.throws(() => assertArtifactReceipt({ ...valid, manifest: { ...valid.manifest, commit: 'b'.repeat(40) } }), /WRONG_COMMIT/);
  assert.throws(() => assertArtifactReceipt({ ...valid, candidate: { ...candidate, sourceHash: 'edited after build' } }), /STALE_SOURCE/);
  assert.throws(() => assertArtifactReceipt({ ...valid, digest: 'modified dist' }), /ARTIFACT_CHANGED/);
});

test('build quebrado não executa teste no dist anterior', () => {
  let reached = false;
  assert.throws(() => runRequiredFrontend({ build() { throw new Error('build failed'); }, verify() { reached = true; }, test() { reached = true; } }), /build failed/);
  assert.equal(reached, false);
});

test('artefato ausente ou velho interrompe antes dos testes; falha do teste propaga', () => {
  assert.throws(() => runRequiredFrontend({ build() {}, verify() { throw new Error('stale'); }, test() { assert.fail('unreachable'); } }), /stale/);
  assert.throws(() => runRequiredFrontend({ build() {}, verify() {}, test() { return { status: 1, output: '# skipped 0\n' }; } }), /TESTS_FAILED/);
});

test('perfil obrigatório recusa skip e saída incompleta', () => {
  assert.doesNotThrow(() => assertNoSkippedTests('# skipped 0\n'));
  for (const output of ['', '# skipped 1\n', 'ok 1 # SKIP dist missing\n# skipped 0\n']) {
    assert.throws(() => assertNoSkippedTests(output), /SKIPPED_OR_INCOMPLETE/);
  }
});

test('arquivo apagado na arvore (delecao ainda fora do indice) nao entra no hash', async () => {
  const { mkdtempSync, writeFileSync, mkdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { execFileSync } = await import('node:child_process');
  const { candidateInputs, hashFiles } = await import('../lib/frontend-contract-artifact.mjs');
  const root = mkdtempSync(join(tmpdir(), 'fca-'));
  try {
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
    git('init', '-q');
    git('config', 'user.email', 'gate@example.invalid');
    git('config', 'user.name', 'gate');
    mkdirSync(join(root, 'restaurant-os/apps/menu/src'), { recursive: true });
    writeFileSync(join(root, 'restaurant-os/apps/menu/src/fica.ts'), 'export const a = 1;\n');
    writeFileSync(join(root, 'restaurant-os/apps/menu/src/sai.ts'), 'export const b = 2;\n');
    git('add', '.');
    git('commit', '-qm', 'base');
    rmSync(join(root, 'restaurant-os/apps/menu/src/sai.ts'));
    // Antes: ENOENT. Agora: o hash e o da arvore presente — e muda se o que
    // ficou mudar (o arquivo presente continua coberto).
    const first = candidateInputs(root, 'menu');
    assert.equal(first.sourceHash, hashFiles(root, ['restaurant-os/apps/menu/src/fica.ts']));
    writeFileSync(join(root, 'restaurant-os/apps/menu/src/fica.ts'), 'export const a = 3;\n');
    assert.notEqual(candidateInputs(root, 'menu').sourceHash, first.sourceHash);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

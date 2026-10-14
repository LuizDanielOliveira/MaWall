import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CONTROLS, evidenceTemplate, assessSecurityEvidence } from './lib/security-homologation.mjs';
const now = Date.parse('2026-10-13T18:00:00.000Z');
async function fixture(t) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mawall-security-evidence-'));
  t.after(async () => {
    const actual = await realpath(directory);
    assert.equal(path.dirname(actual).toLowerCase(), (await realpath(tmpdir())).toLowerCase());
    assert.ok(path.basename(actual).startsWith('mawall-security-evidence-'));
    await rm(actual, { recursive: true, force: false });
  });
  const bytes = 'synthetic evidence only; not a provider export';
  await writeFile(path.join(directory, 'evidence.txt'), bytes);
  const bundle = evidenceTemplate();
  Object.assign(bundle, { targetFingerprint: 'a'.repeat(64), releaseSha: 'd'.repeat(40) });
  for (const [id, value] of Object.entries(CONTROLS)) bundle.controls[id] = { status: 'observed',
    observedAt: new Date(now - 1000).toISOString(), source: value.source[0], facts: { ...value.expected },
    evidence: { file: 'evidence.txt', sha256: createHash('sha256').update(bytes).digest('hex') } };
  return { directory, bundle };
}
test('complete synthetic bundle verifies hashes/policy but never claims provider or independent homologation', async t => {
  const f = await fixture(t); const result = await assessSecurityEvidence(f.bundle, { directory: f.directory, now });
  assert.equal(result.evidenceComplete, true); assert.equal(result.status, 'evidence-complete-await-review');
  assert.equal(result.independentlyHomologated, false); assert.equal(result.providerContacted, false); assert.equal(result.configurationChanged, false);
});
for (const id of Object.keys(CONTROLS)) test(`missing external control ${id} stays pending`, async t => {
  const f = await fixture(t); f.bundle.controls[id].status = 'pending';
  const result = await assessSecurityEvidence(f.bundle, { directory: f.directory, now });
  assert.equal(result.evidenceComplete, false); assert.equal(result.status, 'pending-external-evidence');
});
test('private source config or unit tests cannot substitute for control-plane observations', async t => {
  const f = await fixture(t); f.bundle.controls['bucket-access'].source = 'source-code';
  await assert.rejects(assessSecurityEvidence(f.bundle, { directory: f.directory, now }), /INVALID_SOURCE/);
});
test('production and missing environment identity are rejected', async t => {
  const f = await fixture(t); f.bundle.environment = 'production';
  await assert.rejects(assessSecurityEvidence(f.bundle, { directory: f.directory, now }), /HOMOLOGATION_ONLY/);
});
test('stale and future observations stay pending', async t => {
  const f = await fixture(t);
  for (const observedAt of [new Date(now + 1).toISOString(), new Date(now - 25 * 60 * 60_000).toISOString(), 'invalid']) {
    f.bundle.controls['key-custody'].observedAt = observedAt;
    assert.equal((await assessSecurityEvidence(f.bundle, { directory: f.directory, now })).evidenceComplete, false);
  }
});
test('hash mismatch, unknown fields and nonboolean claims fail closed', async t => {
  const f = await fixture(t); f.bundle.controls['bucket-access'].facts.r2DevEnabled = 'false';
  const result = await assessSecurityEvidence(f.bundle, { directory: f.directory, now }); assert.equal(result.status, 'fail');
  f.bundle.controls['bucket-access'].evidence.sha256 = '0'.repeat(64);
  await assert.rejects(assessSecurityEvidence(f.bundle, { directory: f.directory, now }), /HASH_MISMATCH/);
  f.bundle.secret = 'PRIVATE_TOKEN';
  await assert.rejects(assessSecurityEvidence(f.bundle, { directory: f.directory, now }), /INVALID_FIELDS/);
});
test('lifecycle or denied GET alone cannot certify exact-size writes', async t => {
  const f = await fixture(t); f.bundle.controls['r2-content-length-runtime'].facts.largerLengthRejected = false;
  assert.equal((await assessSecurityEvidence(f.bundle, { directory: f.directory, now })).status, 'fail');
  f.bundle.controls['lifecycle-runtime'].facts.authorizationControlPassed = false;
  const result = await assessSecurityEvidence(f.bundle, { directory: f.directory, now });
  assert.deepEqual(result.controls.filter(c => c.status === 'fail').map(c => c.id), ['lifecycle-runtime', 'r2-content-length-runtime']);
});
test('evidence bundle cannot cause reading outside its explicitly supplied directory', async t => {
  const f = await fixture(t);
  f.bundle.controls['key-custody'].evidence.file = fileURLToPath(import.meta.url);
  await assert.rejects(assessSecurityEvidence(f.bundle, { directory: f.directory, now }), /OUTSIDE_BUNDLE/);
});
test('CLI does not expose parser content or discover provider credentials', async t => {
  const f = await fixture(t); const input = path.join(f.directory, 'malformed.json');
  await writeFile(input, '{"SECRET_TOKEN":PRIVATE_SUPER_SECRET}');
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('./check-security-homologation.mjs', import.meta.url)), '--evidence', input], { encoding: 'utf8', windowsHide: true, env: { ...process.env, FAKE_PROVIDER_SECRET: 'PRIVATE_ENV_SECRET' } });
  assert.equal(result.status, 1); assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_|SECRET_TOKEN/);
  assert.equal(JSON.parse(result.stderr).providerContacted, false);
});

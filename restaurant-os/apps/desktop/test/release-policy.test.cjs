'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const policy = require('../scripts/lib/release-policy.cjs');
const { receiptTemplate, summarizeReceipt } = require('../scripts/lib/distribution-receipt.cjs');

// Ephemeral test keys only. No production key is generated, persisted or trusted.
const keys = generateKeyPairSync('ed25519');
const now = Date.parse('2026-10-13T12:00:00.000Z');
const artifact = Buffer.from('test fixture only; not an executable');
const sha256 = createHash('sha256').update(artifact).digest('hex');
function manifest(patch = {}) {
  return { schema: 2, product: 'com.mawall.desktop', sequence: 11, channel: 'piloto', platform: 'windows-x64',
    version: '0.1.0-beta.9', publishedAt: '2026-10-13T11:00:00.000Z', expiresAt: '2026-10-14T11:00:00.000Z', operation: 'update',
    file: { name: 'MaWall-0.1.0-beta.9-windows-x64-setup.exe',
      url: 'https://downloads.example/windows/0.1.0-beta.9/MaWall-0.1.0-beta.9-windows-x64-setup.exe', bytes: artifact.length, sha256 },
    compatibility: { minimumOS: '10.0.0', readStoreVersions: [1], writesStoreVersion: 1 },
    osSigning: { kind: 'authenticode', identity: 'Test publisher (fixture)', notarized: false }, ...patch };
}
function envelope(value = manifest(), key = keys) {
  const payload = Buffer.from(JSON.stringify(value));
  return { schema: 1, algorithm: 'Ed25519', keyId: 'test-only', payload: payload.toString('base64'),
    signature: sign(null, payload, key.privateKey).toString('base64') };
}
function trust() {
  return { schema: 1, allowedOrigins: ['https://downloads.example'], trustedKeys: [{ id: 'test-only',
    publicKey: keys.publicKey.export({ format: 'pem', type: 'spki' }), notBefore: '2026-01-01T00:00:00Z', notAfter: '2027-01-01T00:00:00Z',
    platforms: ['windows-x64', 'macos-x64', 'macos-arm64'], channels: ['piloto'], operations: ['update', 'rollback'] }] };
}
function context() { return { now, platform: 'windows-x64', channel: 'piloto', highestSequence: 10 }; }
function state(patch = {}) { return { schema: 1, platform: 'windows-x64', channel: 'piloto', version: '0.1.0-beta.8',
  osVersion: '10.0.26200', highestSequence: 10, storeVersion: 1, retained: [], ...patch }; }
const devices = () => ({ version: 1, routes: { cashier: 'Fixture printer' }, journal: [] });
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mawall-release-test-'));
  t.after(() => {
    const resolved = fs.realpathSync(dir);
    assert.equal(path.dirname(resolved).toLowerCase(), fs.realpathSync(os.tmpdir()).toLowerCase());
    assert.ok(path.basename(resolved).startsWith('mawall-release-test-'));
    fs.rmSync(resolved, { recursive: true, force: false });
  });
  return dir;
}

test('valid signature verifies exact bytes, target and sequence without authorizing installation', () => {
  const result = policy.verifyManifest(envelope(), trust(), context());
  assert.equal(result.manifest.version, '0.1.0-beta.9');
  assert.match(result.payloadSha256, /^[a-f0-9]{64}$/);
  const plan = policy.planTransition(result.manifest, state(), devices());
  assert.equal(plan.automaticInstall, false); assert.equal(plan.installAuthorized, false);
  assert.ok(plan.pending.includes('verify-os-signature-on-target'));
  assert.ok(plan.preserve.includes('devices/devices-v1.json'));
});
test('tampered signature, payload and attacker key fail even with valid structure', () => {
  const signed = envelope();
  assert.throws(() => policy.verifyManifest({ ...signed, payload: envelope(manifest({ sequence: 12 })).payload }, trust(), context()), /invalid-signature/);
  assert.throws(() => policy.verifyManifest({ ...signed, signature: Buffer.alloc(64).toString('base64') }, trust(), context()), /invalid-signature/);
  assert.throws(() => policy.verifyManifest(envelope(manifest(), generateKeyPairSync('ed25519')), trust(), context()), /invalid-signature/);
});
for (const [name, change, expected] of [
  ['empty anchors', p => { p.trustedKeys = []; }, /untrusted/],
  ['revoked key', p => { p.trustedKeys[0].revoked = true; }, /untrusted/],
  ['expired key', p => { p.trustedKeys[0].notAfter = '2026-10-12'; }, /expired/],
  ['future key', p => { p.trustedKeys[0].notBefore = '2026-10-14'; }, /expired/],
  ['wrong channel scope', p => { p.trustedKeys[0].channels = ['estavel']; }, /scope/],
  ['wrong platform scope', p => { p.trustedKeys[0].platforms = ['macos-x64']; }, /scope/],
  ['no operation scope', p => { p.trustedKeys[0].operations = []; }, /scope/],
  ['untrusted origin', p => { p.allowedOrigins = ['https://other.example']; }, /origin/],
  ['duplicate key ID', p => { p.trustedKeys.push(p.trustedKeys[0]); }, /untrusted/],
]) test(`trust policy rejects ${name}`, () => {
  const p = trust(); change(p); assert.throws(() => policy.verifyManifest(envelope(), p, context()), expected);
});
for (const [name, patch, expected] of [
  ['replay', { highestSequence: 11 }, /replay/],
  ['past validity', { now: Date.parse('2026-10-15') }, /expired/],
  ['not yet issued', { now: Date.parse('2026-10-13T10:00:00Z') }, /future/],
  ['cross channel', { channel: 'estavel' }, /mismatch/],
  ['cross architecture', { platform: 'macos-arm64' }, /mismatch/],
]) test(`manifest rejects ${name}`, () => assert.throws(() => policy.verifyManifest(envelope(), trust(), { ...context(), ...patch }), expected));
// Exercise rejection of URL userinfo with explicitly synthetic values.
const artifactUrlWithUserinfo = new URL("https://downloads.example/a");
artifactUrlWithUserinfo.username = 'fixture-user';
artifactUrlWithUserinfo.password = 'fixture-password';
for (const url of ['http://downloads.example/windows/x', artifactUrlWithUserinfo.href,
  'https://downloads.example/windows/latest.exe', 'https://downloads.example/windows/0.1.0-beta.9/%2e%2e/exe',
  manifest().file.url + '?token=1', manifest().file.url + '#fragment']) {
  test(`artifact URL constraint: ${url}`, () => {
    const m = manifest(); m.file.url = url;
    assert.throws(() => policy.verifyManifest(envelope(m), trust(), context()), /artifact/);
  });
}
test('legacy unsigned manifests and invented fields cannot enter signed preflight', () => {
  assert.throws(() => policy.verifyManifest({ schema: 1, signed: false, file: manifest().file }, trust(), context()));
  assert.throws(() => policy.verifyManifest({ ...envelope(), publicKey: trust().trustedKeys[0].publicKey }, trust(), context()), /fields/);
  assert.throws(() => policy.verifyManifest(envelope(manifest({ command: 'install.exe' })), trust(), context()), /fields/);
  assert.throws(() => policy.verifyManifest(envelope(manifest({ expiresAt: '2027-01-01T00:00:00.000Z' })), trust(), context()), /expired-or-future/);
});
test('artifact reads are bounded by signed byte count and verify local SHA-256', async t => {
  const file = path.join(temp(t), 'fixture.bin'); fs.writeFileSync(file, artifact);
  assert.deepEqual(await policy.verifyLocalArtifact(file, manifest().file), { bytes: artifact.length, sha256 });
  fs.writeFileSync(file, Buffer.alloc(artifact.length, 1));
  await assert.rejects(policy.verifyLocalArtifact(file, manifest().file), /hash-mismatch/);
  fs.appendFileSync(file, 'x');
  await assert.rejects(policy.verifyLocalArtifact(file, manifest().file), /size-mismatch/);
});
test('numeric prerelease ordering and stable transition are not lexicographic', () => {
  assert.equal(policy.compareVersions('0.1.0-beta.10', '0.1.0-beta.9'), 1);
  assert.equal(policy.compareVersions('0.1.0', '0.1.0-beta.9'), 1);
  assert.equal(policy.compareVersions('0.1.0-beta.9', '0.1.0-beta.10'), -1);
  assert.throws(() => policy.compareVersions('0.1.0-beta.09', '0.1.0'), /invalid-version/);
});
for (const status of ['submitting', 'uncertain', 'invented']) test(`transition rejects ${status} without mutating the journal`, () => {
  const d = devices(); d.journal = [{ status }]; const before = JSON.stringify(d);
  assert.throws(() => policy.planTransition(manifest(), state(), d), /print-|device-state/);
  assert.equal(JSON.stringify(d), before);
});
test('store format changes and unsupported OS are blocked, never downgraded or cleared', () => {
  const m = manifest(); m.compatibility.writesStoreVersion = 2;
  assert.throws(() => policy.planTransition(m, state(), devices()), /store-migration/);
  assert.throws(() => policy.planTransition(manifest(), state({ osVersion: '6.1.0' }), devices()), /unsupported-os/);
  assert.throws(() => policy.planTransition(manifest(), state({ version: '0.1.0-beta.10' }), devices()), /downgrade/);
});
test('rollback needs fresh privileged signature, exact source and retained artifact with same store schema', () => {
  const m = manifest({ operation: 'rollback', rollbackFrom: '0.1.0-beta.10' });
  const local = state({ version: '0.1.0-beta.10', retained: [{ version: m.version, bytes: m.file.bytes, sha256, storeVersion: 1 }] });
  const p = trust(); p.trustedKeys[0].operations = ['update'];
  assert.throws(() => policy.verifyManifest(envelope(m), p, context()), /scope/);
  policy.verifyManifest(envelope(m), trust(), context());
  assert.equal(policy.planTransition(m, local, devices()).operation, 'rollback');
  assert.throws(() => policy.planTransition(m, { ...local, retained: [] }, devices()), /not-retained/);
  assert.throws(() => policy.planTransition(m, { ...local, version: '0.1.0-beta.11' }, devices()), /rollback-target/);
  assert.throws(() => policy.planTransition(m, { ...local, highestSequence: 11 }, devices()), /installation-state/);
});
test('Mac requires Developer ID/notarization contract but never infers actual OS verification', () => {
  for (const platform of ['macos-x64', 'macos-arm64']) {
    const m = manifest({ platform, osSigning: { kind: 'developer-id', identity: 'TEAMID1234', notarized: true } });
    m.file.name = policy.artifactName(platform, m.version); m.file.url = `https://downloads.example/macos/${m.version}/${m.file.name}`;
    m.compatibility.minimumOS = '13.0.0';
    policy.verifyManifest(envelope(m), trust(), { ...context(), platform });
    assert.equal(policy.planTransition(m, state({ platform, osVersion: '13.0.0' }), devices()).installAuthorized, false);
    m.osSigning.notarized = false;
    assert.throws(() => policy.validateManifest(m), /notarization/);
  }
});
test('production anchors remain empty and preflight cannot replace them via arguments', () => {
  const p = JSON.parse(fs.readFileSync(path.join(__dirname, '../release-trust.json'), 'utf8'));
  assert.equal(p.activation, 'disabled'); assert.deepEqual(p.trustedKeys, []);
  const script = path.join(__dirname, '../scripts/release-preflight.mjs');
  const result = spawnSync(process.execPath, [script, '--trust', 'attacker.json'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 1); assert.match(result.stderr, /usage/);
});
test('offline signer signs only the validated payload and refuses overwriting a signed envelope', t => {
  const dir = temp(t);
  const payloadFile = path.join(dir, 'payload.json'); const keyFile = path.join(dir, 'test-only-key.pem');
  const output = path.join(dir, 'envelope.json');
  fs.writeFileSync(payloadFile, JSON.stringify(manifest()));
  fs.writeFileSync(keyFile, keys.privateKey.export({ format: 'pem', type: 'pkcs8' }));
  const script = path.join(__dirname, '../scripts/sign-release-manifest.mjs');
  const options = { encoding: 'utf8', windowsHide: true, env: { ...process.env, MAWALL_RELEASE_PRIVATE_KEY_FILE: keyFile } };
  const run = spawnSync(process.execPath, [script, payloadFile, 'test-only', output], options);
  assert.equal(run.status, 0, run.stderr);
  policy.verifyManifest(JSON.parse(fs.readFileSync(output, 'utf8')), trust(), context());
  const before = fs.readFileSync(output);
  const again = spawnSync(process.execPath, [script, payloadFile, 'test-only', output], options);
  assert.equal(again.status, 1); assert.deepEqual(fs.readFileSync(output), before);
  assert.doesNotMatch(run.stdout + run.stderr + again.stdout + again.stderr, /BEGIN PRIVATE KEY/);
});
test('receipt template cannot mistake mocked build/tests for hardware certification', () => {
  for (const platform of ['windows-x64', 'macos-x64', 'macos-arm64', 'ios-pwa', 'android-pwa']) {
    const r = receiptTemplate(platform, '0.1.0-beta.8');
    r.sourceCommit = 'd'.repeat(40); r.operator = 'Fixture'; r.recordedAt = '2026-10-13T12:00:00.000Z';
    assert.equal(summarizeReceipt(r).complete, false);
    const first = r.stages.installation.checks[0]; first.status = 'pass'; first.note = 'claimed';
    assert.throws(() => summarizeReceipt(r), /evidence/);
    first.status = 'not-applicable'; assert.throws(() => summarizeReceipt(r), /unsupported-not-applicable/);
  }
});
test('receipt requires complete set, physical model and per-check evidence', () => {
  const r = receiptTemplate('windows-x64', '0.1.0-beta.8');
  Object.assign(r, { sourceCommit: 'd'.repeat(40), operator: 'Fixture', recordedAt: '2026-10-13T12:00:00.000Z' });
  for (const stage of Object.values(r.stages)) for (const check of stage.checks) {
    check.status = 'pass'; check.note = 'Fixture only'; check.evidence = { path: 'fixture.txt', sha256 };
  }
  assert.throws(() => summarizeReceipt(r), /hardware/);
  Object.assign(r.hardware, { model: 'fixture', osVersion: '10', printerModel: 'fixture', driver: 'fixture', connection: 'USB' });
  assert.equal(summarizeReceipt(r).complete, true);
  r.stages.printing.checks.pop(); assert.throws(() => summarizeReceipt(r), /checks-mismatch/);
});
test('README version block is generated from package; stale manual versions fail', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, '../scripts/distribution-inventory.mjs'), '--check-readme'], { encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, result.stderr);
});

for (const [label, newline] of [['LF', '\n'], ['CRLF', '\r\n']]) {
  test(`README inventory accepts ${label} checkouts and preserves line endings when updating`, t => {
    const root = temp(t);
    const desktop = path.join(root, 'desktop');
    const source = path.join(__dirname, '..');
    for (const relative of ['package.json', 'scripts/distribution-inventory.mjs',
      'scripts/lib/release-policy.cjs', 'scripts/lib/distribution-receipt.cjs',
      'src/update-readiness.cjs', 'src/store.cjs', 'src/security.cjs']) {
      const target = path.join(desktop, relative);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(source, relative), target);
    }
    fs.mkdirSync(path.join(root, 'web'));
    fs.copyFileSync(path.join(source, '../web/package.json'), path.join(root, 'web/package.json'));
    const pattern = /<!-- distribution-version:start -->[\s\S]*?<!-- distribution-version:end -->/;
    const block = fs.readFileSync(path.join(source, 'README.md'), 'utf8').match(pattern)[0].replace(/\r\n/g, '\n');
    const before = `# Fixture${newline}${newline}`;
    const after = `${newline}${newline}Untouched footer.${newline}`;
    const initial = before + block.replace(/\n/g, newline) + after;
    const readme = path.join(desktop, 'README.md');
    fs.writeFileSync(readme, initial);
    const run = argument => spawnSync(process.execPath,
      [path.join(desktop, 'scripts/distribution-inventory.mjs'), argument],
      { encoding: 'utf8', windowsHide: true });

    const check = run('--check-readme');
    assert.equal(check.status, 0, check.stderr);
    assert.equal(fs.readFileSync(readme, 'utf8'), initial, 'check must be read-only');

    const packageFile = path.join(desktop, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(packageFile, 'utf8'));
    pkg.version = '0.0.0-fixture.1';
    fs.writeFileSync(packageFile, JSON.stringify(pkg));
    const stale = run('--check-readme');
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /inventory is stale/);
    assert.equal(fs.readFileSync(readme, 'utf8'), initial, 'failed check must be read-only');

    const update = run('--write-readme');
    assert.equal(update.status, 0, update.stderr);
    const written = fs.readFileSync(readme, 'utf8');
    assert.ok(written.startsWith(before));
    assert.ok(written.endsWith(after));
    assert.match(written, /MaWall-0\.0\.0-fixture\.1-windows-x64-setup\.exe/);
    assert.deepEqual([...new Set(written.match(/\r?\n/g))], [newline]);
    const verified = run('--check-readme');
    assert.equal(verified.status, 0, verified.stderr);
  });
}

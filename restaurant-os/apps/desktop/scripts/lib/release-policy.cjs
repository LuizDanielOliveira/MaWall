'use strict';

// Offline verification only: never fetches, executes an installer, changes the channel or
// touches device state. Trust anchors are local, reviewed configuration, never feed content.
const { createPublicKey, verify, createHash } = require('node:crypto');
const { createReadStream, statSync, readFileSync } = require('node:fs');
const { updateReadiness } = require('../../src/update-readiness.cjs');
const { validateAttempt } = require('../../src/store.cjs');
const { validateRoutes } = require('../../src/security.cjs');

const MAX_JSON_BYTES = 64 * 1024;
const PLATFORMS = ['windows-x64', 'macos-x64', 'macos-arm64'];
const CHANNELS = ['canario', 'piloto', 'estavel'];
const HEX = /^[a-f0-9]{64}$/;
function requireFact(condition, code) { if (!condition) throw new Error(code); }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value); }
function exactKeys(value, required, optional = []) {
  requireFact(object(value) && required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => [...required, ...optional].includes(key)), 'invalid-fields');
}
function semver(value) {
  requireFact(typeof value === 'string' && value.length < 80, 'invalid-version');
  const match = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/.exec(value);
  requireFact(match, 'invalid-version');
  const parts = match.slice(1, 4).map(Number);
  requireFact(parts.every(Number.isSafeInteger), 'invalid-version');
  const pre = match[4]?.split('.') ?? [];
  requireFact(pre.every((part) => !/^\d+$/.test(part) || /^(0|[1-9]\d*)$/.test(part)), 'invalid-version');
  return { parts, pre };
}
function compareVersions(left, right) {
  const a = semver(left); const b = semver(right);
  for (let i = 0; i < 3; i++) if (a.parts[i] !== b.parts[i]) return Math.sign(a.parts[i] - b.parts[i]);
  if (!a.pre.length || !b.pre.length) return a.pre.length === b.pre.length ? 0 : a.pre.length ? -1 : 1;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    if (a.pre[i] === b.pre[i]) continue;
    if (a.pre[i] === undefined || b.pre[i] === undefined) return a.pre[i] === undefined ? -1 : 1;
    const an = /^\d+$/.test(a.pre[i]); const bn = /^\d+$/.test(b.pre[i]);
    if (an && bn) return BigInt(a.pre[i]) < BigInt(b.pre[i]) ? -1 : 1;
    if (an !== bn) return an ? -1 : 1;
    return a.pre[i] < b.pre[i] ? -1 : 1;
  }
  return 0;
}
function parseJsonFile(file, maxBytes = MAX_JSON_BYTES) {
  const stat = statSync(file);
  requireFact(stat.isFile() && stat.size > 0 && stat.size <= maxBytes, 'invalid-json-size');
  return JSON.parse(readFileSync(file, 'utf8'));
}
function decodeBase64(value, maxBytes) {
  requireFact(typeof value === 'string' && value.length <= Math.ceil(maxBytes / 3) * 4 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(value), 'invalid-base64');
  const bytes = Buffer.from(value, 'base64');
  requireFact(bytes.length <= maxBytes && bytes.toString('base64') === value, 'invalid-base64');
  return bytes;
}
function artifactName(platform, version) {
  return platform === 'windows-x64' ? `MaWall-${version}-windows-x64-setup.exe` : `MaWall-${version}-${platform}.zip`;
}
function validateManifest(value) {
  exactKeys(value, ['schema', 'product', 'sequence', 'channel', 'platform', 'version', 'publishedAt', 'expiresAt',
    'operation', 'file', 'compatibility', 'osSigning'], ['rollbackFrom']);
  requireFact(value.schema === 2 && value.product === 'com.mawall.desktop', 'unsupported-manifest');
  requireFact(Number.isSafeInteger(value.sequence) && value.sequence > 0, 'invalid-sequence');
  requireFact(PLATFORMS.includes(value.platform) && CHANNELS.includes(value.channel), 'invalid-target');
  semver(value.version);
  requireFact(value.channel !== 'estavel' || !value.version.includes('-'), 'prerelease-in-stable');
  requireFact(['update', 'rollback'].includes(value.operation), 'invalid-operation');
  if (value.operation === 'rollback') semver(value.rollbackFrom);
  else requireFact(!Object.hasOwn(value, 'rollbackFrom'), 'invalid-rollback');
  for (const field of ['publishedAt', 'expiresAt']) {
    requireFact(typeof value[field] === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value[field]) &&
      Number.isFinite(Date.parse(value[field])) && new Date(value[field]).toISOString() === value[field], 'invalid-time');
  }
  requireFact(Date.parse(value.expiresAt) > Date.parse(value.publishedAt), 'invalid-validity');
  exactKeys(value.file, ['name', 'url', 'bytes', 'sha256']);
  requireFact(value.file.name === artifactName(value.platform, value.version) &&
    Number.isSafeInteger(value.file.bytes) && value.file.bytes > 0 && value.file.bytes <= 2 * 1024 ** 3 &&
    HEX.test(value.file.sha256), 'invalid-artifact');
  const url = new URL(value.file.url);
  requireFact(url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash &&
    !url.pathname.includes('%') && url.href === value.file.url, 'invalid-artifact-url');
  const folder = value.platform === 'windows-x64' ? 'windows' : 'macos';
  requireFact(url.pathname === `/${folder}/${value.version}/${value.file.name}`, 'unversioned-artifact');
  exactKeys(value.compatibility, ['minimumOS', 'readStoreVersions', 'writesStoreVersion']);
  semver(value.compatibility.minimumOS);
  requireFact(!value.compatibility.minimumOS.includes('-'), 'invalid-minimum-os');
  requireFact(Array.isArray(value.compatibility.readStoreVersions) && value.compatibility.readStoreVersions.length > 0 &&
    value.compatibility.readStoreVersions.length <= 10 && value.compatibility.readStoreVersions.every((v) => Number.isSafeInteger(v) && v > 0) &&
    Number.isSafeInteger(value.compatibility.writesStoreVersion) && value.compatibility.writesStoreVersion > 0, 'invalid-store-contract');
  exactKeys(value.osSigning, ['kind', 'identity', 'notarized']);
  requireFact(value.osSigning.kind === (folder === 'windows' ? 'authenticode' : 'developer-id') &&
    typeof value.osSigning.identity === 'string' && value.osSigning.identity.length >= 3 && value.osSigning.identity.length <= 250 &&
    !/[\x00-\x1f]/.test(value.osSigning.identity) && typeof value.osSigning.notarized === 'boolean', 'invalid-os-signing');
  requireFact(folder === 'windows' || value.osSigning.notarized, 'notarization-required');
  return value;
}

function verifyManifest(envelope, policy, { now = Date.now(), channel, platform, highestSequence = 0 } = {}) {
  exactKeys(envelope, ['schema', 'algorithm', 'keyId', 'payload', 'signature']);
  requireFact(envelope.schema === 1 && envelope.algorithm === 'Ed25519', 'unsigned-or-unsupported-envelope');
  requireFact(object(policy) && policy.schema === 1 && Array.isArray(policy.trustedKeys) &&
    Array.isArray(policy.allowedOrigins), 'invalid-trust-policy');
  requireFact(Number.isSafeInteger(highestSequence) && highestSequence >= 0 && Number.isFinite(now), 'invalid-local-state');
  requireFact(typeof envelope.keyId === 'string' && /^[a-z0-9-]{1,64}$/.test(envelope.keyId), 'invalid-key-id');
  const keys = policy.trustedKeys.filter((key) => key.id === envelope.keyId);
  requireFact(keys.length === 1 && keys[0].revoked !== true, 'untrusted-signing-key');
  const key = keys[0];
  requireFact(Number.isFinite(Date.parse(key.notBefore)) && Number.isFinite(Date.parse(key.notAfter)) &&
    now >= Date.parse(key.notBefore) && now < Date.parse(key.notAfter), 'signing-key-expired');
  const publicKey = createPublicKey(key.publicKey);
  requireFact(publicKey.asymmetricKeyType === 'ed25519', 'invalid-key-algorithm');
  const payload = decodeBase64(envelope.payload, MAX_JSON_BYTES);
  const signature = decodeBase64(envelope.signature, 64);
  requireFact(signature.length === 64 && verify(null, payload, publicKey, signature), 'invalid-signature');
  const manifest = validateManifest(JSON.parse(payload.toString('utf8')));
  requireFact(Array.isArray(key.platforms) && key.platforms.includes(manifest.platform) &&
    Array.isArray(key.channels) && key.channels.includes(manifest.channel) &&
    Array.isArray(key.operations) && key.operations.includes(manifest.operation), 'signing-key-scope');
  requireFact(manifest.channel === channel && manifest.platform === platform, 'channel-or-platform-mismatch');
  requireFact(policy.allowedOrigins.includes(new URL(manifest.file.url).origin), 'artifact-origin-not-trusted');
  requireFact(manifest.sequence > highestSequence, 'manifest-replay');
  requireFact(Date.parse(manifest.publishedAt) <= now && now < Date.parse(manifest.expiresAt) &&
    Date.parse(manifest.expiresAt) - Date.parse(manifest.publishedAt) <= 7 * 86400_000, 'manifest-expired-or-future');
  return { manifest, payloadSha256: createHash('sha256').update(payload).digest('hex'), keyId: envelope.keyId };
}

async function verifyLocalArtifact(file, expected) {
  const stat = statSync(file);
  requireFact(stat.isFile() && stat.size === expected.bytes, 'artifact-size-mismatch');
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file)) {
    bytes += chunk.length;
    requireFact(bytes <= expected.bytes, 'artifact-size-mismatch');
    hash.update(chunk);
  }
  const sha256 = hash.digest('hex');
  requireFact(bytes === expected.bytes && sha256 === expected.sha256, 'artifact-hash-mismatch');
  return { bytes, sha256 };
}

function planTransition(manifest, state, deviceState) {
  // State is a local installation receipt, never read from the remote manifest.
  exactKeys(state, ['schema', 'platform', 'channel', 'version', 'osVersion', 'highestSequence', 'storeVersion', 'retained']);
  requireFact(state.schema === 1 && state.platform === manifest.platform && state.channel === manifest.channel &&
    Number.isSafeInteger(state.highestSequence) && state.highestSequence >= 0 && manifest.sequence > state.highestSequence &&
    Number.isSafeInteger(state.storeVersion) && state.storeVersion > 0, 'invalid-installation-state');
  semver(state.version);
  requireFact(compareVersions(state.osVersion, manifest.compatibility.minimumOS) >= 0, 'unsupported-os');
  requireFact(object(deviceState) && deviceState.version === state.storeVersion && object(deviceState.routes) &&
    Array.isArray(deviceState.journal) && deviceState.journal.length <= 100, 'invalid-device-state');
  const readiness = updateReadiness({ journal: deviceState.journal });
  requireFact(readiness.ready, readiness.reason);
  validateRoutes(deviceState.routes);
  deviceState.journal.forEach(validateAttempt);
  requireFact(manifest.compatibility.readStoreVersions.includes(state.storeVersion) &&
    manifest.compatibility.writesStoreVersion === state.storeVersion, 'store-migration-requires-separate-proof');
  requireFact(Array.isArray(state.retained), 'missing-rollback-inventory');
  if (manifest.operation === 'rollback') {
    requireFact(manifest.rollbackFrom === state.version && compareVersions(manifest.version, state.version) < 0, 'invalid-rollback-target');
    requireFact(state.retained.some((entry) => entry.version === manifest.version && entry.sha256 === manifest.file.sha256 &&
      entry.bytes === manifest.file.bytes && entry.storeVersion === state.storeVersion), 'rollback-artifact-not-retained');
  } else requireFact(compareVersions(manifest.version, state.version) > 0, 'downgrade-or-same-version');
  return {
    schema: 1, operation: manifest.operation, from: state.version, to: manifest.version, platform: state.platform,
    channel: state.channel, manifestSequence: manifest.sequence, preserve: ['devices/devices-v1.json', 'session', 'window-state.json'],
    deviceSnapshotSha256: createHash('sha256').update(JSON.stringify(deviceState)).digest('hex'),
    automaticInstall: false, installAuthorized: false,
    pending: ['verify-os-signature-on-target', 'verify-running-app-closed-and-recheck-device-state',
      'backup-profile-after-graceful-exit', 'physical-canary-and-install-receipt', 'persist-highest-sequence-only-after-success'],
  };
}

module.exports = { MAX_JSON_BYTES, PLATFORMS, CHANNELS, compareVersions, parseJsonFile, artifactName,
  validateManifest, verifyManifest, verifyLocalArtifact, planTransition };

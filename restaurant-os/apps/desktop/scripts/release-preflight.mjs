#!/usr/bin/env node
// Offline only; all input files are explicitly selected. Does not fetch, install or publish.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import policy from './lib/release-policy.cjs';

try {
  const args = process.argv.slice(2);
  const options = {};
  for (let i = 0; i < args.length; i += 2) {
    if (!['--manifest', '--artifact', '--state', '--devices'].includes(args[i]) || !args[i + 1] || options[args[i]]) throw new Error('usage: --manifest FILE --artifact FILE --state FILE --devices FILE');
    options[args[i]] = args[i + 1];
  }
  if (Object.keys(options).length !== 4) throw new Error('usage: --manifest FILE --artifact FILE --state FILE --devices FILE');
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
  // No --trust override: a feed or downloaded envelope cannot provide its own trust anchor.
  const trust = JSON.parse(readFileSync(path.join(root, 'release-trust.json'), 'utf8'));
  const state = policy.parseJsonFile(options['--state']);
  const envelope = policy.parseJsonFile(options['--manifest'], 96 * 1024);
  const verified = policy.verifyManifest(envelope, trust, state);
  const artifact = await policy.verifyLocalArtifact(options['--artifact'], verified.manifest.file);
  const plan = policy.planTransition(verified.manifest, state, policy.parseJsonFile(options['--devices'], 256 * 1024));
  console.log(JSON.stringify({ status: 'local-preflight-pass', scope: 'offline-review-only', artifact,
    manifestSignature: { keyId: verified.keyId, payloadSha256: verified.payloadSha256 }, plan }, null, 2));
} catch (error) {
  console.error(JSON.stringify({ status: 'blocked', reason: error.message, installAuthorized: false }));
  process.exitCode = 1;
}

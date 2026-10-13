#!/usr/bin/env node
// Deliberate offline signing step. No key generation, download, upload or channel activation.
import { readFileSync, writeFileSync } from 'node:fs';
import { createPrivateKey, sign } from 'node:crypto';
import policy from './lib/release-policy.cjs';

try {
  const [payloadFile, keyId, outputFile, extra] = process.argv.slice(2);
  if (!payloadFile || !/^[a-z0-9-]{1,64}$/.test(keyId) || !outputFile || extra || !process.env.MAWALL_RELEASE_PRIVATE_KEY_FILE) {
    throw new Error('usage: sign-release-manifest.mjs PAYLOAD KEY_ID OUTPUT; key path via MAWALL_RELEASE_PRIVATE_KEY_FILE');
  }
  const payload = policy.validateManifest(policy.parseJsonFile(payloadFile));
  const key = createPrivateKey(readFileSync(process.env.MAWALL_RELEASE_PRIVATE_KEY_FILE));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Ed25519 key required');
  const bytes = Buffer.from(JSON.stringify(payload));
  const envelope = { schema: 1, algorithm: 'Ed25519', keyId, payload: bytes.toString('base64'),
    signature: sign(null, bytes, key).toString('base64') };
  writeFileSync(outputFile, `${JSON.stringify(envelope, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
  console.log('Manifesto assinado localmente; não publicado e não ativado.');
} catch {
  // Never echo key material or OpenSSL diagnostics that may include input contents.
  console.error('Falha ao assinar: confira payload, chave Ed25519, key ID e destino novo. Nada foi publicado.');
  process.exitCode = 1;
}

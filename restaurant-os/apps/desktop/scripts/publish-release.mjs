#!/usr/bin/env node
// Publishes the Windows installer to the owner's Cloudflare R2 bucket and writes the manifest.
//
//   node scripts/publish-release.mjs [--dry-run]
//
// Needs, in the environment (never in the chat or the repository):
//   CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
// Optional: R2_BUCKET (default mawall-downloads), R2_PUBLIC_URL (default the bucket's r2.dev URL).
//
// Order, so a shared link never points at a broken file:
//   1. the versioned file (immutable: refuses to overwrite a version already published);
//   2. download it back through the public URL and compare size and SHA-256;
//   3. only then windows/latest.json, the one object that moves.
// Nothing here talks to R2 in the tests; test/release.test.cjs checks the signing and this order.

import { createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { signRequest, sha256Hex } from './lib/sigv4.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const dryRun = process.argv.includes('--dry-run');
const version = pkg.version;
const name = `MaWall-${version}-windows-x64-setup.exe`;
const file = path.join(root, 'dist', name);
const bucket = process.env.R2_BUCKET || 'mawall-downloads';
const publicBase = (process.env.R2_PUBLIC_URL || 'https://pub-0c5e4704556345429a9c6120e9983b1b.r2.dev').replace(/\/+$/, '');
const key = `windows/${version}/${name}`;
const manifestKey = 'windows/latest.json';

function fail(message) {
  console.error(`publish-release: ${message}`);
  process.exit(1);
}

async function fileSha256(target) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(target)) hash.update(chunk);
  return hash.digest('hex');
}

function r2() {
  const account = process.env.CLOUDFLARE_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const missing = [['CLOUDFLARE_ACCOUNT_ID', account], ['R2_ACCESS_KEY_ID', accessKeyId],
    ['R2_SECRET_ACCESS_KEY', secretAccessKey]].filter(([, value]) => !value).map(([label]) => label);
  if (missing.length) fail(`faltam variáveis de ambiente: ${missing.join(', ')}. Configure-as no ambiente, nunca no chat.`);
  if (!/^[0-9a-f]{32}$/.test(account)) fail('CLOUDFLARE_ACCOUNT_ID deve ter 32 caracteres hexadecimais.');
  const host = `${account}.r2.cloudflarestorage.com`;
  return async (method, objectKey, { body = '', payloadHash = sha256Hex(body), headers = {} } = {}) => {
    const objectPath = `/${bucket}/${objectKey}`;
    const signed = signRequest({ method, host, path: objectPath, headers, payloadHash, accessKeyId, secretAccessKey });
    return fetch(`https://${host}${objectPath}`, { method, headers: signed, body: method === 'PUT' ? body : undefined });
  };
}

async function verifyPublic(url, bytes, sha256) {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) fail(`o arquivo público respondeu ${response.status} em ${url}.`);
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of response.body) { hash.update(chunk); size += chunk.length; }
  const digest = hash.digest('hex');
  if (size !== bytes || digest !== sha256) fail(`o arquivo público não confere (${size} bytes, ${digest}).`);
}

const stat = (() => { try { return statSync(file); } catch { return null; } })();
if (!stat) fail(`instalador não encontrado em ${path.relative(process.cwd(), file)}. Gere antes com package:win.`);
const bytes = stat.size;
const sha256 = await fileSha256(file);
const url = `${publicBase}/${key}`;
const manifest = { schema: 1, platform: 'windows-x64', channel: /-/.test(version) ? 'piloto' : 'estavel', version,
  publishedAt: new Date().toISOString(), signed: false, file: { name, url, bytes, sha256 } };

if (dryRun) {
  console.log(JSON.stringify({ bucket, key, manifestKey, manifest }, null, 2));
  process.exit(0);
}

const request = r2();
const existing = await request('HEAD', key);
if (existing.status === 200) fail(`a versão ${version} já está publicada em ${key}; arquivos publicados não mudam.`);
if (existing.status !== 404) fail(`o R2 respondeu ${existing.status} ao conferir ${key}.`);

console.log(`Enviando ${name} (${bytes} bytes, SHA-256 ${sha256})…`);
const put = await request('PUT', key, { body: readFileSync(file), payloadHash: sha256, headers: {
  'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"`,
  'cache-control': 'public, max-age=31536000, immutable' } });
if (!put.ok) fail(`o envio respondeu ${put.status}: ${(await put.text()).slice(0, 300)}`);

await verifyPublic(url, bytes, sha256);
console.log(`Conferido pelo link público: ${url}`);

const body = `${JSON.stringify(manifest, null, 2)}\n`;
const latest = await request('PUT', manifestKey, { body, headers: {
  'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' } });
if (!latest.ok) fail(`o manifesto respondeu ${latest.status}.`);
writeFileSync(path.join(root, 'dist', 'release-manifest.json'), body);
console.log(`Manifesto publicado: ${publicBase}/${manifestKey}`);
console.log(body);

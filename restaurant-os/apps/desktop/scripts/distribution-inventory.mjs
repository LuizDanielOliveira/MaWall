#!/usr/bin/env node
import { readFileSync, existsSync, writeFileSync, createReadStream, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import policy from './lib/release-policy.cjs';
import receipts from './lib/distribution-receipt.cjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const webRoot = path.join(root, '..', 'web');
const webPkg = JSON.parse(readFileSync(path.join(webRoot, 'package.json'), 'utf8'));
const { artifactName } = policy;
const versionTable = `<!-- distribution-version:start -->
Versão do código desktop: **${pkg.version}** (derivada de \`package.json\`). Isto não informa a versão publicada.

| Plataforma | Artefato esperado | Operação |
| --- | --- | --- |
| Windows x64 | \`${artifactName('windows-x64', pkg.version)}\` | Cliente online; ESC/POS Windows |
| Mac Intel | \`${artifactName('macos-x64', pkg.version)}\` | Cliente online; CUPS local em piloto |
| Mac Apple Silicon | \`${artifactName('macos-arm64', pkg.version)}\` | Cliente online; CUPS local em piloto |
| iOS / Android | PWA do build web, identificada por \`version.json\` | Sem instalador Electron nem ponte de impressão desktop |

Confira \`pnpm distribution:inventory\` para comparar os manifestos/artefatos **locais**; a publicação e os aparelhos exigem recibos próprios. Atualize este bloco com \`pnpm distribution:readme\`.
<!-- distribution-version:end -->`;

async function digest(file) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
async function inventory() {
  const rows = [];
  for (const platform of receipts.PLATFORMS) {
    const mobile = platform.endsWith('-pwa');
    const name = mobile ? null : artifactName(platform, pkg.version);
    const file = name && path.join(root, 'dist', name);
    rows.push({ platform, version: mobile ? webPkg.version : pkg.version,
      versionMeaning: mobile ? 'web-package; release identity requires version.json' : 'source-package',
      expectedArtifact: name, localArtifact: file && existsSync(file) ? { bytes: statSync(file).size, sha256: await digest(file) } : null,
      stages: Object.fromEntries(Object.keys(receipts.STAGES).map((stage) => [stage, 'pending'])),
      limitation: mobile ? 'real browser/OS receipt required' : 'artifact presence/hash does not prove build provenance, OS signature or hardware' });
  }
  const manifests = [];
  for (const name of ['release-manifest.json', 'macos-release.json']) {
    const file = path.join(root, 'dist', name);
    if (!existsSync(file)) { manifests.push({ file: name, status: 'absent' }); continue; }
    try {
      const value = policy.parseJsonFile(file);
      manifests.push({ file: name, schema: value.schema, version: value.version ?? null,
        status: value.version === pkg.version ? 'version-matches-source; not independently published' : 'version-mismatch',
        osSignatureClaim: value.signed === true, manifestSignatureVerified: false });
    } catch { manifests.push({ file: name, status: 'invalid' }); }
  }
  const webVersion = path.join(webRoot, 'dist', 'version.json');
  const webManifest = path.join(webRoot, 'dist', 'manifest.webmanifest');
  return { schema: 1, source: { packageVersion: pkg.version, electron: pkg.devDependencies.electron,
    electronBuilder: pkg.devDependencies['electron-builder'], minimumMacOS: pkg.build.mac.extendInfo.LSMinimumSystemVersion },
    automaticUpdates: false, surfaces: rows, localManifests: manifests,
    pwa: { buildIdentity: existsSync(webVersion) ? policy.parseJsonFile(webVersion) : null,
      manifest: existsSync(webManifest) ? policy.parseJsonFile(webManifest) : null,
      deviceValidation: 'pending' } };
}

try {
  const args = process.argv.slice(2);
  if (args.length === 0) console.log(JSON.stringify(await inventory(), null, 2));
  else if (args.length === 1 && ['--write-readme', '--check-readme'].includes(args[0])) {
    const file = path.join(root, 'README.md');
    const text = readFileSync(file, 'utf8');
    const pattern = /<!-- distribution-version:start -->[\s\S]*?<!-- distribution-version:end -->/;
    if (!pattern.test(text)) throw new Error('README version markers absent');
    // JavaScript template literals normalize CRLF to LF. A Windows checkout
    // can keep CRLF in the README: compare and write using its existing EOL.
    const newline = text.match(/\r?\n/)?.[0] ?? '\n';
    const next = text.replace(pattern, versionTable.replace(/\n/g, newline));
    if (args[0] === '--check-readme' && next !== text) throw new Error('README version inventory is stale: run distribution:readme');
    if (args[0] === '--write-readme') writeFileSync(file, next);
    console.log('README version inventory OK');
  } else if (args.length === 2 && args[0] === '--template') {
    console.log(JSON.stringify(receipts.receiptTemplate(args[1], args[1].endsWith('-pwa') ? webPkg.version : pkg.version), null, 2));
  } else if (args.length === 2 && args[0] === '--receipt') {
    const receiptFile = path.resolve(args[1]);
    const receipt = policy.parseJsonFile(receiptFile);
    const summary = receipts.summarizeReceipt(receipt);
    // Evidence references are local files relative to the receipt, never fetched URLs.
    for (const stage of Object.values(receipt.stages)) for (const check of stage.checks) {
      if (!['pass', 'fail'].includes(check.status)) continue;
      if (/^[a-z]+:\/\//i.test(check.evidence.path)) throw new Error('evidence must be a local file');
      const file = path.resolve(path.dirname(receiptFile), check.evidence.path);
      if (await digest(file) !== check.evidence.sha256) throw new Error(`evidence hash mismatch: ${check.id}`);
    }
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.complete) process.exitCode = 1;
  } else throw new Error('usage: [--write-readme | --check-readme | --template PLATFORM | --receipt FILE]');
} catch (error) { console.error(error.message); process.exitCode = 1; }

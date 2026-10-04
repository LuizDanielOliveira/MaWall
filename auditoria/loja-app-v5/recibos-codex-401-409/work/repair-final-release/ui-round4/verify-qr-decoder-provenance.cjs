'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const assert = require('node:assert/strict');
(async () => {
  const response = await fetch('https://registry.npmjs.org/jsqr/1.4.0');
  if (!response.ok) throw Error('REGISTRY_METADATA_UNAVAILABLE');
  const metadata = await response.json();
  assert.equal(metadata.name, 'jsqr'); assert.equal(metadata.version, '1.4.0');
  assert.equal(new URL(metadata.dist.tarball).hostname, 'registry.npmjs.org');
  const tarResponse = await fetch(metadata.dist.tarball);
  if (!tarResponse.ok) throw Error('REGISTRY_TARBALL_UNAVAILABLE');
  const compressed = Buffer.from(await tarResponse.arrayBuffer());
  assert.equal('sha512-' + crypto.createHash('sha512').update(compressed).digest('base64'), metadata.dist.integrity);
  const tar = zlib.gunzipSync(compressed);
  let registeredMain;
  for (let offset = 0; offset + 512 <= tar.length;) {
    const name = tar.subarray(offset, offset + 100).toString('utf8').replace(/\0.*$/, '');
    if (!name) break;
    const size = parseInt(tar.subarray(offset + 124, offset + 136).toString('ascii').replace(/\0.*$/, '').trim(), 8) || 0;
    if (name === 'package/dist/jsQR.js') registeredMain = tar.subarray(offset + 512, offset + 512 + size);
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  if (!registeredMain) throw Error('REGISTRY_MAIN_ABSENT');
  const installedMain = fs.readFileSync(path.join(__dirname, 'qr-decoder-deps/node_modules/jsqr/dist/jsQR.js'));
  const sha = value => crypto.createHash('sha256').update(value).digest('hex');
  assert.equal(sha(installedMain), sha(registeredMain));
  const receipt = { status:'PASS_PUBLIC_REGISTRY_INTEGRITY_AND_INSTALLED_MAIN', package:'jsqr', version:'1.4.0', registry:'https://registry.npmjs.org', repository:metadata.repository?.url, npmIntegrity:metadata.dist.integrity, installedMainSha256:sha(installedMain), installScripts:false, productionInputs:0, productionMutations:0, repositorySourceOrLockfileMutation:false, atUtc:new Date().toISOString() };
  fs.writeFileSync(path.join(__dirname,'qr-decoder-provenance.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));
})().catch(error=>{ console.error(error instanceof Error ? error.message : 'QR_PACKAGE_PROVENANCE_FAILED'); process.exitCode=1; });

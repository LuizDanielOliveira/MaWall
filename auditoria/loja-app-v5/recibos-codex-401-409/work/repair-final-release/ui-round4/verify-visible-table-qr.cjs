'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const make = require('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/apps/web/node_modules/qrcode-generator');
const sharp = require('C:/Users/Luiz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const { decodeTableQrPixels, tableQrSummary } = require('./decode-visible-table-qr.cjs');
const cases = [];
(async () => {
  // Never-issued synthetic credential, never a production input.
  const synthetic = `https://pedir.mawall.com.br/pedir/design#mesa=${'X'.repeat(43)}`;
  const qr = make(0, 'M'); qr.addData(synthetic); qr.make();
  const gif = qr.createDataURL(8, 4);
  assert.equal(await decodeTableQrPixels(gif), synthetic);
  cases.push({ input: 'official-qrcode-generator-clean-GIF-in-RAM', passed: true });
  const encoded = Buffer.from(gif.split(',')[1], 'base64');
  for (const width of [320, 200, 160]) {
    const png = await sharp(encoded).resize(width, width, { kernel: 'nearest' }).png().toBuffer();
    assert.equal(await decodeTableQrPixels(png), synthetic);
    cases.push({ input: `synthetic-PNG-${width}px`, passed: true });
  }
  assert.deepEqual(Object.keys(tableQrSummary(synthetic)).sort(), ['origin','path','tokenHashPrefix','tokenShapeValid']);
  const foreign = make(0, 'M'); foreign.addData('https://example.com/pedir/design#mesa=' + 'X'.repeat(43)); foreign.make();
  await assert.rejects(decodeTableQrPixels(foreign.createDataURL(8,4)), /QR_STORE_CONTEXT_MISMATCH/);
  cases.push({ input:'foreign-origin-rejected', passed:true });
  assert.equal(tableQrSummary(synthetic).tokenShapeValid, true);
  const moduleBytes = fs.readFileSync(path.join(__dirname,'qr-decoder-deps/node_modules/jsqr/dist/jsQR.js'));
  const receipt = { status:'PASS_LOCAL_SYNTHETIC_VISUAL_DECODER', package:'jsqr', version:'1.4.0', packageMainSha256:crypto.createHash('sha256').update(moduleBytes).digest('hex'), cases, productionInputs:0, productionWrites:0, tokenOutputOrPersistence:false, primaryDocumentation:'https://github.com/cozmo/jsQR', node:process.version, atUtc:new Date().toISOString() };
  fs.writeFileSync(path.join(__dirname,'qr-decoder-local-receipt.json'),JSON.stringify(receipt,null,2)+'\n');
  console.log(JSON.stringify(receipt));
})().catch(error=>{ console.error(error instanceof Error ? error.message : 'QR_DECODER_TEST_FAILED'); process.exitCode=1; });

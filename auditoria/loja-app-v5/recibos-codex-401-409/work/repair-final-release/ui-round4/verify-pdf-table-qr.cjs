'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const sharp = require('C:/Users/Luiz/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const { decodeTableQrPixels, tableQrSummary } = require('./decode-visible-table-qr.cjs');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const expected = ['f804e8309a8a', '1f7460b3833b', '768874640093', '6a3e57ab83ec', 'fa2f4386f27f', 'b34dcace77e9'];
const pdf = path.join(__dirname, 'output/pdf/design-qr-mesas-1-a-6.pdf');
const pdfBytes = fs.readFileSync(pdf);
const receipt = {
  checkedAt: new Date().toISOString(),
  scope: 'Decode six QR from the existing three 150 dpi rendered PDF pages; compare only token hashes. No network, browser, source, Git or PDF mutation.',
  pdf: { path: 'output/pdf/design-qr-mesas-1-a-6.pdf', bytes: pdfBytes.length, sha256: sha256(pdfBytes) },
  decoder: { package: 'jsqr', version: '1.4.0', sharp: sharp.versions.sharp, helperSha256: sha256(fs.readFileSync(path.join(__dirname, 'decode-visible-table-qr.cjs'))) },
  pages: [],
  cells: [],
  credentialHandling: 'URL strings and token-bearing image buffers remain in RAM only; receipt/stdout contain labels, hashes and geometric metadata only.',
  limitations: 'Decoded print pixels prove payload correspondence and readability at 150 dpi. No physical scanner, production admission or session/order mutation is asserted.',
};
pdfBytes.fill(0);
(async () => {
  const pixelsPerMm = 150 / 25.4;
  for (let page = 1; page <= 3; page++) {
    const imagePath = path.join(__dirname, `tmp/pdfs/design-qr-page-${page}.png`);
    const pageBytes = fs.readFileSync(imagePath);
    try {
      const metadata = await sharp(pageBytes).metadata();
      if (metadata.width !== 1241 || metadata.height !== 1754) throw Error('UNEXPECTED_RENDER_DIMENSIONS');
      receipt.pages.push({ page, pngSha256: sha256(pageBytes), width: metadata.width, height: metadata.height });
      for (let position = 0; position < 2; position++) {
        const table = (page - 1) * 2 + position + 1;
        const crop = { left: Math.floor(65 * pixelsPerMm) - 4, top: Math.floor((position === 0 ? 44 : 174) * pixelsPerMm) - 4, width: Math.ceil(80 * pixelsPerMm) + 8, height: Math.ceil(80 * pixelsPerMm) + 8 };
        const cropBytes = await sharp(pageBytes).extract(crop).png().toBuffer();
        let url;
        try {
          url = await decodeTableQrPixels(cropBytes);
          const summary = tableQrSummary(url);
          const match = summary.tokenHashPrefix === expected[table - 1];
          receipt.cells.push({ label: `Mesa ${table}`, page, position: position === 0 ? 'top' : 'bottom', crop, expectedHashPrefix: expected[table - 1], decodedHashPrefix: summary.tokenHashPrefix, match });
          if (!match) throw Error('PDF_QR_HASH_MISMATCH');
        } finally {
          url = undefined;
          cropBytes.fill(0);
        }
      }
    } finally { pageBytes.fill(0); }
  }
  receipt.passed = receipt.cells.length === 6 && receipt.cells.every(cell => cell.match) && new Set(receipt.cells.map(cell => cell.decodedHashPrefix)).size === 6;
  if (!receipt.passed) throw Error('PDF_QR_SET_INVALID');
  fs.writeFileSync(path.join(__dirname, 'pdf-qr-verification-receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  console.log(JSON.stringify({ passed: receipt.passed, cells: receipt.cells.map(({ label, decodedHashPrefix, match }) => ({ label, hashPrefix: decodedHashPrefix, match })) }));
})().catch(() => {
  console.error('PDF_QR_VERIFICATION_FAILED_NO_CREDENTIAL_OUTPUT');
  process.exitCode = 1;
});

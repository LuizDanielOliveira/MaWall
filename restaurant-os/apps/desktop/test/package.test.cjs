'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function bmp(file) {
  const bytes = fs.readFileSync(path.join(root, file));
  return { magic: bytes.toString('latin1', 0, 2), size: bytes.readUInt32LE(2), width: bytes.readInt32LE(18),
    height: bytes.readInt32LE(22), bits: bytes.readUInt16LE(28), compression: bytes.readUInt32LE(30), length: bytes.length };
}

function png(file) {
  const bytes = fs.readFileSync(path.join(root, file));
  return { magic: bytes.readUInt32BE(0), width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] };
}

test('installer branding uses the NSIS image slots with the required BMP formats', () => {
  const nsis = pkg.build.nsis;
  assert.equal(nsis.oneClick, false);
  assert.equal(nsis.installerIcon, 'assets/icon.ico');
  assert.equal(nsis.uninstallerIcon, 'assets/icon.ico');
  // installerHeaderIcon only applies to one-click installers; this one is assisted.
  assert.equal(nsis.installerHeaderIcon, undefined);
  const expected = { installerSidebar: [164, 314], uninstallerSidebar: [164, 314], installerHeader: [150, 57] };
  for (const [key, [width, height]] of Object.entries(expected)) {
    const image = bmp(nsis[key]);
    assert.deepEqual({ magic: image.magic, width: image.width, height: image.height, bits: image.bits, compression: image.compression },
      { magic: 'BM', width, height, bits: 24, compression: 0 }, key);
    assert.equal(image.size, image.length, key);
  }
  assert.ok(pkg.build.files.includes('!assets/installer-*.bmp'), 'installer art stays out of the app package');
});

test('taskbar attention badge exists at 16 px with high-DPI variants', () => {
  for (const [file, size] of [['overlay-uncertain.png', 16], ['overlay-uncertain@1.25x.png', 20],
    ['overlay-uncertain@1.5x.png', 24], ['overlay-uncertain@2x.png', 32]]) {
    assert.deepEqual(png(`assets/${file}`), { magic: 0x89504e47, width: size, height: size, colorType: 6 }, file);
  }
});

test('bundled fonts ship with their licenses', () => {
  for (const name of ['hanken-grotesk', 'space-grotesk']) {
    assert.equal(fs.readFileSync(path.join(root, `src/ui/fonts/${name}-latin-wght-normal.woff2`)).toString('latin1', 0, 4), 'wOF2');
    assert.match(fs.readFileSync(path.join(root, `src/ui/fonts/${name}-OFL.txt`), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
  }
});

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

test('installer window: one screen per theme and DPI, drawn from committed assets', () => {
  const nsis = pkg.build.nsis;
  // The assisted engine stays; installer.nsh reshapes it into one window (no folder page).
  assert.equal(nsis.oneClick, false);
  assert.equal(nsis.perMachine, false);
  assert.equal(nsis.allowToChangeInstallationDirectory, false);
  assert.equal(nsis.allowElevation, false);
  assert.equal(nsis.runAfterFinish, false, 'installer.nsh opens MaWall itself, after the files are in place');
  assert.equal(nsis.deleteAppDataOnUninstall, false);
  assert.equal(pkg.description, 'MaWall para Windows', "the installer's FileDescription");
  // installer.nsh relies on this template's hooks (customPageAfterChangeDir, customCheckAppRunning…).
  assert.equal(pkg.devDependencies['electron-builder'], '26.16.1');
  for (const excluded of ['!assets/installer-*.bmp', '!assets/installer-*.ttf', '!assets/x86-unicode{,/**/*}', '!assets/installer.nsh']) {
    assert.ok(pkg.build.files.includes(excluded), `${excluded} stays out of the app package`);
  }
  for (const theme of ['dark', 'light']) {
    for (const [scale, size] of [[100, 64], [125, 80], [150, 96], [175, 112], [200, 128], [250, 160], [300, 192]]) {
      const image = bmp(`assets/installer-mark-${theme}-${scale}.bmp`);
      assert.deepEqual([image.magic, image.width, image.height, image.bits, image.compression, image.size === image.length],
        ['BM', size, size, 24, 0, true], `${theme} ${scale}`);
    }
    for (const swatch of ['canvas', 'edge']) {
      const image = bmp(`assets/installer-${swatch}-${theme}.bmp`);
      assert.deepEqual([image.width, image.height, image.bits], [8, 8, 24], `${swatch} ${theme}`);
    }
  }
  const script = fs.readFileSync(path.join(root, 'assets/installer.nsh'), 'utf8');
  assert.match(script, /^ManifestDPIAware true$/m);
  assert.match(script, /!macro customInstallMode\s+StrCpy \$isForceCurrentInstall "1"/);
  // The SHOW hook is defined right before the instfiles page, never earlier (the skipped page would take it).
  assert.match(script, /!macro customPageAfterChangeDir\s+!define MUI_PAGE_CUSTOMFUNCTION_SHOW mawallInstFilesShow\s+!macroend/);
  assert.equal((script.match(/MUI_PAGE_CUSTOMFUNCTION_SHOW/g) ?? []).length, 1);
  // A running MaWall is never killed; newer versions get the app's own quit argument.
  assert.doesNotMatch(script, /_CHECK_APP_RUNNING|KILL_PROCESS|Stop-Process|taskkill/);
  const { QUIT_ARGUMENT } = require('../src/tray.cjs');
  assert.ok(script.includes(`!define MAWALL_QUIT_ARGUMENT "${QUIT_ARGUMENT}"`));
  // The bar is monochrome: the text color (#f5f1eb / #201c18) on the edge color. Progress is not a state.
  assert.match(script, /StrCpy \$mawallFillRef 0x00EBF1F5/);
  assert.match(script, /StrCpy \$mawallFillRef 0x00181C20/);
  assert.doesNotMatch(script, /InfoRef|SuccessRef|0x00D8A06E|0x009AD355/);
  assert.doesNotMatch(script, /0x004A6BFF|0x001738C6|FF6B4A|C63817/i);
  assert.doesNotMatch(script, /(?:repeating-)?(?:linear|radial|conic)-gradient|BgImage|BGGradient/i);
});

test('installer headline font and progress plugin are rebuilt from committed sources', () => {
  const font = fs.readFileSync(path.join(root, 'assets/installer-space-grotesk-semibold.ttf'));
  assert.equal(font.readUInt32BE(0), 0x00010000, 'static TrueType, not a variable WOFF2');
  assert.ok(font.includes(Buffer.from('Space Grotesk SemiBold', 'utf16le').swap16()), 'GDI family name');
  assert.ok(font.includes(Buffer.from('SIL Open Font License, Version 1.1', 'utf16le').swap16()), 'license in the font');
  assert.match(fs.readFileSync(path.join(root, 'src/ui/fonts/space-grotesk-OFL.txt'), 'utf8'), /SIL OPEN FONT LICENSE Version 1\.1/);
  assert.match(fs.readFileSync(path.join(root, 'scripts/make-installer-font.py'), 'utf8'), /recalcTimestamp = False/);
  const plugin = fs.readFileSync(path.join(root, 'assets/x86-unicode/MawallProgress.dll'));
  assert.equal(plugin.toString('latin1', 0, 2), 'MZ');
  assert.equal(plugin.readUInt16LE(plugin.readUInt32LE(0x3c) + 4), 0x14c, 'i386, like the NSIS x86-unicode plugins');
  assert.ok(plugin.includes(Buffer.from('Attach\0', 'latin1')));
  const source = fs.readFileSync(path.join(root, 'installer/mawall-progress.c'), 'utf8');
  assert.match(source, /__declspec\(dllexport\) void Attach\(/);
  assert.match(fs.readFileSync(path.join(root, 'scripts/build-installer-plugin.sh'), 'utf8'), /--no-insert-timestamp/);
});

test('title bar icons ship with the Lucide license', () => {
  assert.match(fs.readFileSync(path.join(root, 'src/ui/lucide-LICENSE.txt'), 'utf8'), /^ISC License/);
  assert.match(fs.readFileSync(path.join(root, 'src/ui/titlebar.html'), 'utf8'), /Lucide \(ISC, see lucide-LICENSE\.txt\)/);
});

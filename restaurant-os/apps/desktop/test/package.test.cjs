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
  // The installer's FileDescription. Desde a 0.1.0-beta.4 o mesmo pacote também gera o app do Mac.
  assert.equal(pkg.description, 'MaWall para Windows e Mac', "the installer's FileDescription");
  // installer.nsh relies on this template's hooks (customPageAfterChangeDir, customCheckAppRunning…).
  assert.equal(pkg.devDependencies['electron-builder'], '26.16.1');
  for (const excluded of ['!assets/installer-*.bmp', '!assets/installer-*.ttf', '!assets/x86-unicode{,/**/*}', '!assets/installer.nsh', '!assets/installer-process-check.ps1']) {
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

function pngPixels(file) {
  const { inflateSync } = require('node:zlib');
  const bytes = fs.readFileSync(path.join(root, file));
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const data = [];
  for (let offset = 8; offset < bytes.length;) {
    const length = bytes.readUInt32BE(offset);
    if (bytes.toString('latin1', offset + 4, offset + 8) === 'IDAT') data.push(bytes.subarray(offset + 8, offset + 8 + length));
    offset += length + 12;
  }
  const rows = inflateSync(Buffer.concat(data));
  const pixels = [];
  for (let y = 0; y < height; y++) {
    assert.equal(rows[y * (width * 4 + 1)], 0, `${file}: renderer writes unfiltered rows`);
    for (let x = 0; x < width; x++) pixels.push(rows.subarray(y * (width * 4 + 1) + 1 + x * 4, y * (width * 4 + 1) + 5 + x * 4));
  }
  return pixels;
}

test('Mac build: unsigned app folders for Apple Silicon and Intel, macOS 13+, zip named per arch', () => {
  assert.equal(pkg.version, '0.1.0-beta.9');
  assert.equal(pkg.scripts['package:mac:dir'], 'electron-builder --mac dir --arm64 --x64 --publish never');
  // Windows commands unchanged.
  assert.equal(pkg.scripts['package:win'], 'electron-builder --win nsis --x64 --publish never');
  assert.equal(pkg.scripts['package:dir'], 'electron-builder --win --x64 --dir --publish never');
  const mac = pkg.build.mac;
  // The zip is made later, after the ad-hoc signature (rcodesign); electron-builder only lays out the .app.
  assert.deepEqual(mac.target, [{ target: 'dir', arch: ['arm64', 'x64'] }]);
  assert.equal(mac.category, 'public.app-category.business');
  assert.equal(mac.identity, null, 'no Apple Developer certificate: no signing by electron-builder');
  assert.equal(mac.hardenedRuntime, false);
  assert.equal(mac.gatekeeperAssess, false);
  assert.equal(mac.artifactName, 'MaWall-${version}-macos-${arch}.${ext}');
  // Electron 44 needs macOS 13 Ventura or newer.
  assert.deepEqual(mac.extendInfo, { LSMinimumSystemVersion: '13.0' });
  assert.equal(mac.icon, 'assets/icon-mac.png');
  assert.deepEqual(png(mac.icon), { magic: 0x89504e47, width: 1024, height: 1024, colorType: 6 });
  assert.ok(pkg.build.files.includes('!assets/icon-mac.png'), 'the 1024 px source stays out of app.asar (the .icns is built from it)');
  // electronFuses never ask for codesign: the build runs on Linux; rcodesign signs afterwards.
  assert.equal(pkg.build.electronFuses.resetAdHocDarwinSignature, undefined);
  // Windows packaging untouched.
  assert.equal(pkg.build.win.artifactName, 'MaWall-${version}-windows-x64-setup.${ext}');
  assert.equal(pkg.build.win.icon, 'assets/icon.ico');
});

test('Mac build tools come from the committed lockfile, pinned to the versions the app declares', () => {
  // Por que: sem lockfile, cada build do Mac resolvia de novo ~280 pacotes do electron-builder,
  // e dois zips da mesma versão podiam sair de ferramentas diferentes. O package-mac.mjs agora
  // roda `npm ci` a partir de build/mac-builder; este teste segura o par manifesto/lockfile
  // junto das devDependencies do app (quem sobe o Electron precisa gerar o lockfile de novo).
  const dir = path.join(root, 'build/mac-builder');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
  const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
  const pins = { electron: pkg.devDependencies.electron, 'electron-builder': pkg.devDependencies['electron-builder'] };
  for (const pin of Object.values(pins)) assert.match(pin, /^\d+\.\d+\.\d+$/, 'exact versions only');
  assert.equal(manifest.private, true);
  assert.deepEqual(manifest.devDependencies, pins);
  assert.equal(manifest.dependencies, undefined);
  assert.equal(manifest.scripts, undefined, 'the tools manifest runs nothing of its own');
  assert.equal(lock.lockfileVersion, 3);
  assert.equal(lock.name, manifest.name);
  assert.deepEqual(lock.packages[''].devDependencies, pins);
  for (const [name, pin] of Object.entries(pins)) assert.equal(lock.packages[`node_modules/${name}`].version, pin, name);
  // Cada pacote vem do registro público com integridade sha512: o `npm ci` confere o
  // tarball contra ela e recusa qualquer troca.
  const entries = Object.entries(lock.packages).filter(([key]) => key);
  assert.ok(entries.length > 200, `${entries.length} packages: the whole electron-builder tree is locked`);
  for (const [key, entry] of entries) {
    assert.equal(entry.link, undefined, `${key}: no local links`);
    assert.match(entry.resolved, /^https:\/\/registry\.npmjs\.org\//, key);
    assert.match(entry.integrity, /^sha512-/, key);
  }
  // O script instala com `npm ci` daquela pasta e confere o par antes de subir o Docker.
  const script = fs.readFileSync(path.join(root, 'scripts/package-mac.mjs'), 'utf8');
  // The build runtime must track the workspace security patch without dropping
  // the tools supplied by the full bookworm image. Keep its registry digest pinned.
  const workspace = JSON.parse(fs.readFileSync(path.join(root, '../../package.json'), 'utf8'));
  const image = script.match(/const IMAGE = process\.env\.MAWALL_MAC_IMAGE\s*\|\| '(node:[^']+)';/);
  assert.ok(image, 'Mac builder default image must remain explicit');
  assert.equal(image[1], `node:${workspace.engines.node}-bookworm@sha256:63538dfe497cc29dfafdda25ada09b46db68a3f4cc205abf1f5d6bf0913f3384`);
  assert.match(script, /const BUILDER_DIR = 'build\/mac-builder';/);
  assert.match(script, /run\('npm', \['ci', '--include=dev', '--no-audit', '--no-fund'\]/);
  assert.doesNotMatch(script, /\['install'/, 'no unlocked npm install left');
  assert.match(script, /async function host\(\) \{[\s\S]*?checkBuilderTools\(root, toolPins\(pkg\)\);[\s\S]*?spawnSync\('docker'/);
});

test('Mac menu bar icon is a template image: black with transparency only, 16 px plus @2x', () => {
  for (const [file, size] of [['assets/trayTemplate.png', 16], ['assets/trayTemplate@2x.png', 32]]) {
    assert.deepEqual(png(file), { magic: 0x89504e47, width: size, height: size, colorType: 6 }, file);
    const pixels = pngPixels(file);
    assert.ok(pixels.every((pixel) => pixel[0] === 0 && pixel[1] === 0 && pixel[2] === 0), `${file}: only black`);
    const opaque = pixels.filter((pixel) => pixel[3] === 255).length;
    assert.ok(opaque > size * size * 0.15 && opaque < size * size * 0.7, `${file}: a mark, not a blank or a full square`);
    assert.equal(pixels[0][3], 0, `${file}: transparent corner`);
  }
  // Shipped inside the app (the tray reads it at runtime), unlike the installer art.
  assert.ok(!pkg.build.files.some((pattern) => pattern.startsWith('!') && /trayTemplate/.test(pattern)));
  assert.match(fs.readFileSync(path.join(root, 'scripts/render-mac-assets.mjs'), 'utf8'), /M7 19V13a6 6 0 0 1 6-6h7v8h-4\.5a\.5\.5 0 0 0-\.5\.5V19H7Z/);
});

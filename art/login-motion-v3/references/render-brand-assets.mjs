#!/usr/bin/env node
// Renders the MaWall installer images and the taskbar attention badge.
//
//   node scripts/render-brand-assets.mjs [--chromium <path>] [--preview-dir <dir>]
//
// Chromium (headless) draws one HTML sheet with every asset at a fixed position;
// this script decodes the screenshot and writes 24-bit BMP (NSIS) and RGBA PNG
// files with a minimal encoder. No dependency beyond Node and a Chromium binary.
// Flat colors only. Not part of the test suite: run it by hand and commit the output.

import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const assets = path.join(root, 'assets');
const fonts = path.join(root, 'src', 'ui', 'fonts');

const option = (name) => {
  const index = process.argv.indexOf(name);
  return index > 0 ? process.argv[index + 1] : undefined;
};
const chromium = option('--chromium') || process.env.MAWALL_CHROMIUM || '/opt/pw-browsers/chromium';
const previewDir = option('--preview-dir');

const CANVAS = '#171719';
const BRAND = '#ff6b4a';
const TEXT = '#f5f1eb';
const TEXT_MUTED = 'rgba(245,241,235,.66)';
const ATTENTION = '#e9b750';

const MARK = `<svg viewBox="0 0 48 48" fill="none" aria-hidden="true">
  <path d="M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z" fill="currentColor"/>
  <path d="M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z" fill="currentColor" opacity=".72"/>
  <path d="M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z" fill="currentColor"/>
  <path d="M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z" fill="currentColor" opacity=".72"/>
  <circle cx="24" cy="24" r="5.5" fill="currentColor"/>
  <circle cx="24" cy="24" r="11.5" stroke="currentColor" stroke-width="1.5" opacity=".25"/>
</svg>`;

// Amber disc with a dark "!" drawn as shapes (crisp at 16 px, no font hinting involved).
const BADGE = `<svg viewBox="0 0 16 16" aria-hidden="true">
  <circle cx="8" cy="8" r="7.5" fill="${CANVAS}"/>
  <circle cx="8" cy="8" r="6.5" fill="${ATTENTION}"/>
  <rect x="6.9" y="3.4" width="2.2" height="6" rx="1.1" fill="${CANVAS}"/>
  <circle cx="8" cy="11.9" r="1.2" fill="${CANVAS}"/>
</svg>`;

// Installer window mark: 64 DIP at every Windows scale, drawn onto each theme's canvas.
const MARK_SCALES = [100, 125, 150, 175, 200, 250, 300];
const MARK_THEMES = {
  dark: { brand: BRAND, canvas: [0x17, 0x17, 0x19], edge: [0x3c, 0x3c, 0x3e] },
  light: { brand: '#c63817', canvas: [0xf3, 0xef, 0xe7], edge: [0xca, 0xc6, 0xbe] },
};

// Asset name → position on the sheet and output size (device pixels, scale factor 1).
const LAYOUT = {
  sidebar: { x: 0, y: 0, width: 164, height: 314 },
  header: { x: 200, y: 0, width: 150, height: 57 },
  badge16: { x: 200, y: 100, width: 16, height: 16 },
  badge20: { x: 240, y: 100, width: 20, height: 20 },
  badge24: { x: 280, y: 100, width: 24, height: 24 },
  badge32: { x: 320, y: 100, width: 32, height: 32 },
};
Object.keys(MARK_THEMES).forEach((theme, row) => {
  let x = 0;
  for (const scale of MARK_SCALES) {
    const size = Math.round((64 * scale) / 100);
    LAYOUT[`mark-${theme}-${scale}`] = { x, y: 360 + row * 220, width: size, height: size };
    x += size + 16;
  }
});

function sheet() {
  const font = (file) => pathToFileURL(path.join(fonts, file)).href;
  const box = ({ x, y, width, height }) => `left:${x}px;top:${y}px;width:${width}px;height:${height}px`;
  const badge = (key) => `<div class="badge" style="${box(LAYOUT[key])}">${BADGE}</div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face { font-family: 'Hanken'; src: url(${font('hanken-grotesk-latin-wght-normal.woff2')}) format('woff2'); font-weight: 100 900; font-display: block; }
@font-face { font-family: 'SpaceG'; src: url(${font('space-grotesk-latin-wght-normal.woff2')}) format('woff2'); font-weight: 300 700; font-display: block; }
html, body { margin: 0; background: transparent; }
div { position: absolute; box-sizing: border-box; }
.panel { background: ${CANVAS}; color: ${TEXT}; overflow: hidden; }
.mark { color: ${BRAND}; }
.mark svg, .badge svg { display: block; width: 100%; height: 100%; }
.sidebar .mark { position: absolute; left: 50px; top: 92px; width: 64px; height: 64px; }
.sidebar .name { position: absolute; left: 0; right: 0; top: 172px; text-align: center; font: 600 27px/1 'SpaceG'; letter-spacing: -0.02em; }
.sidebar .sub { position: absolute; left: 0; right: 0; top: 208px; text-align: center; font: 500 13px/1 'Hanken'; color: ${TEXT_MUTED}; letter-spacing: .02em; }
.sidebar .rule { position: absolute; left: 66px; width: 32px; top: 240px; height: 2px; border-radius: 1px; background: ${BRAND}; opacity: .9; }
.header .mark { position: absolute; left: 16px; top: 14px; width: 29px; height: 29px; }
.header .name { position: absolute; left: 53px; top: 16px; font: 600 19px/1 'SpaceG'; letter-spacing: -0.02em; }
.header .sub { position: absolute; left: 54px; top: 37px; font: 500 9.5px/1 'Hanken'; color: ${TEXT_MUTED}; letter-spacing: .03em; }
</style></head><body>
<div class="panel sidebar" style="${box(LAYOUT.sidebar)}"><div class="mark">${MARK}</div><div class="name">MaWall</div><div class="sub">para Windows</div><div class="rule"></div></div>
<div class="panel header" style="${box(LAYOUT.header)}"><div class="mark">${MARK}</div><div class="name">MaWall</div><div class="sub">para Windows</div></div>
${badge('badge16')}${badge('badge20')}${badge('badge24')}${badge('badge32')}
${Object.keys(MARK_THEMES).flatMap((theme) => MARK_SCALES.map((scale) =>
    `<div class="mark" style="${box(LAYOUT[`mark-${theme}-${scale}`])};color:${MARK_THEMES[theme].brand}">${MARK}</div>`)).join('')}
</body></html>`;
}

// ---- Minimal PNG decoder (8-bit RGB/RGBA, non-interlaced) --------------------------------

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

function decodePng(buffer) {
  if (buffer.readUInt32BE(0) !== 0x89504e47) throw new Error('Not a PNG file.');
  let offset = 8; let width; let height; let colorType; const data = [];
  while (offset < buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString('latin1', offset + 4, offset + 8);
    const body = buffer.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4); colorType = body[9];
      if (body[8] !== 8 || body[12] !== 0 || ![2, 6].includes(colorType)) throw new Error('Unsupported PNG layout.');
    }
    if (type === 'IDAT') data.push(body);
    offset += 12 + length;
  }
  const channels = colorType === 6 ? 4 : 3;
  const raw = inflateSync(Buffer.concat(data));
  const stride = width * channels;
  const pixels = Buffer.alloc(width * height * 4);
  let previous = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? line[i - channels] : 0;
      const up = previous[i];
      const upLeft = i >= channels ? previous[i - channels] : 0;
      const add = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter];
      if (add === undefined) throw new Error('Unsupported PNG filter.');
      line[i] = (line[i] + add) & 0xff;
    }
    for (let x = 0; x < width; x++) {
      const target = (y * width + x) * 4;
      pixels[target] = line[x * channels];
      pixels[target + 1] = line[x * channels + 1];
      pixels[target + 2] = line[x * channels + 2];
      pixels[target + 3] = channels === 4 ? line[x * channels + 3] : 255;
    }
    previous = line;
  }
  return { width, height, pixels };
}

// ---- Minimal encoders -----------------------------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, body) {
  const length = Buffer.alloc(4); length.writeUInt32BE(body.length);
  const name = Buffer.from(type, 'latin1');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([name, body])));
  return Buffer.concat([length, name, body, crc]);
}

function encodePng({ width, height, pixels }) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6; header[10] = 0; header[11] = 0; header[12] = 0;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** 24-bit bottom-up BMP (BITMAPINFOHEADER), composited over the opaque canvas color. */
function encodeBmp({ width, height, pixels }, background = [0x17, 0x17, 0x19]) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const imageSize = rowSize * height;
  const file = Buffer.alloc(54 + imageSize);
  file.write('BM', 0, 'latin1');
  file.writeUInt32LE(54 + imageSize, 2);
  file.writeUInt32LE(54, 10);
  file.writeUInt32LE(40, 14);
  file.writeInt32LE(width, 18);
  file.writeInt32LE(height, 22);
  file.writeUInt16LE(1, 26);
  file.writeUInt16LE(24, 28);
  file.writeUInt32LE(0, 30);
  file.writeUInt32LE(imageSize, 34);
  file.writeInt32LE(2835, 38);
  file.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const row = 54 + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const source = (y * width + x) * 4;
      const alpha = pixels[source + 3] / 255;
      const blend = (channel) => Math.round(pixels[source + channel] * alpha + background[channel] * (1 - alpha));
      file[row + x * 3] = blend(2);
      file[row + x * 3 + 1] = blend(1);
      file[row + x * 3 + 2] = blend(0);
    }
  }
  return file;
}

/** 8×8 opaque swatch of one color. */
function solid([r, g, b]) {
  const pixels = Buffer.alloc(8 * 8 * 4);
  for (let i = 0; i < 64; i++) pixels.set([r, g, b, 255], i * 4);
  return { width: 8, height: 8, pixels };
}

function crop(image, { x, y, width, height }) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    image.pixels.copy(pixels, row * width * 4, ((y + row) * image.width + x) * 4, ((y + row) * image.width + x + width) * 4);
  }
  return { width, height, pixels };
}

// ---- Render -----------------------------------------------------------------------------------

const work = mkdtempSync(path.join(tmpdir(), 'mawall-brand-'));
try {
  const html = path.join(work, 'sheet.html');
  const shot = path.join(work, 'sheet.png');
  writeFileSync(html, sheet());
  const args = ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
    '--default-background-color=00000000', '--virtual-time-budget=4000', '--window-size=1100,800',
    `--screenshot=${shot}`, pathToFileURL(html).href];
  if (process.getuid?.() === 0) args.unshift('--no-sandbox'); // Chromium refuses to start as root otherwise (CI containers).
  const run = spawnSync(chromium, args, { encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`Chromium failed (${run.status}): ${run.stderr}`);
  const image = decodePng(readFileSync(shot));
  const outputs = [
    ['installer-sidebar.bmp', encodeBmp(crop(image, LAYOUT.sidebar))],
    ['installer-header.bmp', encodeBmp(crop(image, LAYOUT.header))],
    ['overlay-uncertain.png', encodePng(crop(image, LAYOUT.badge16))],
    ['overlay-uncertain@1.25x.png', encodePng(crop(image, LAYOUT.badge20))],
    ['overlay-uncertain@1.5x.png', encodePng(crop(image, LAYOUT.badge24))],
    ['overlay-uncertain@2x.png', encodePng(crop(image, LAYOUT.badge32))],
    ...Object.entries(MARK_THEMES).flatMap(([theme, { canvas }]) => MARK_SCALES.map((scale) =>
      [`installer-mark-${theme}-${scale}.bmp`, encodeBmp(crop(image, LAYOUT[`mark-${theme}-${scale}`]), canvas)])),
    // Solid swatches the installer stretches over its background and 1 px edges
    // (Windows paints an empty static control in the system face color).
    ...Object.entries(MARK_THEMES).flatMap(([theme, { canvas, edge }]) => [
      [`installer-canvas-${theme}.bmp`, encodeBmp(solid(canvas))],
      [`installer-edge-${theme}.bmp`, encodeBmp(solid(edge))],
    ]),
  ];
  for (const [name, bytes] of outputs) {
    writeFileSync(path.join(assets, name), bytes);
    console.log(`assets/${name} ${bytes.length} bytes`);
  }
  if (previewDir) {
    mkdirSync(previewDir, { recursive: true });
    writeFileSync(path.join(previewDir, 'installer-sidebar.png'), encodePng(crop(image, LAYOUT.sidebar)));
    writeFileSync(path.join(previewDir, 'installer-header.png'), encodePng(crop(image, LAYOUT.header)));
    writeFileSync(path.join(previewDir, 'overlay-uncertain@2x.png'), encodePng(crop(image, LAYOUT.badge32)));
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

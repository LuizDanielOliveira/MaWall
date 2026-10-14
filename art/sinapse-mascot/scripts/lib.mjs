// Shared helpers for the layer-preparation scripts (sharp is resolved from the monorepo's pnpm store).
import { createRequire } from 'node:module';
const require = createRequire('C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/node_modules/.pnpm/sharp@0.35.5_@types+node@24.13.0/node_modules/sharp/package.json');
export const sharp = require('sharp');

export async function loadRGBA(path) {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data), width: info.width, height: info.height };
}
export function saveRGBA(img, path) {
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.width, height: img.height, channels: 4 } }).png({ compressionLevel: 9 }).toFile(path);
}
export function rgbaSharp(img) {
  return sharp(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { raw: { width: img.width, height: img.height, channels: 4 } });
}
// Debug view: crop [x,y,w,h] of an image over a flat background, optional zoom + labelled grid.
export async function debugView(srcPath, out, { x = 0, y = 0, w, h, zoom = 1, bg = '#808080', grid = 100, overlaySvg = '' } = {}) {
  const meta = await sharp(srcPath).metadata();
  w ??= meta.width - x; h ??= meta.height - y;
  const W = Math.round(w * zoom), H = Math.round(h * zoom);
  let lines = '';
  if (grid) {
    for (let gx = Math.ceil(x / grid) * grid; gx < x + w; gx += grid) {
      const px = (gx - x) * zoom;
      lines += `<line x1="${px}" y1="0" x2="${px}" y2="${H}" stroke="#fff" stroke-opacity=".45" stroke-width="1"/><text x="${px + 3}" y="14" font-size="13" fill="#ff0" font-family="Arial" stroke="#000" stroke-width=".4">${gx}</text>`;
    }
    for (let gy = Math.ceil(y / grid) * grid; gy < y + h; gy += grid) {
      const py = (gy - y) * zoom;
      lines += `<line x1="0" y1="${py}" x2="${W}" y2="${py}" stroke="#fff" stroke-opacity=".45" stroke-width="1"/><text x="3" y="${py - 3}" font-size="13" fill="#ff0" font-family="Arial" stroke="#000" stroke-width=".4">${gy}</text>`;
    }
  }
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${lines}<g transform="scale(${zoom}) translate(${-x} ${-y})">${overlaySvg}</g></svg>`);
  const crop = await sharp(srcPath).extract({ left: x, top: y, width: w, height: h }).resize(W, H, { kernel: zoom > 1 ? 'nearest' : 'lanczos3' }).png().toBuffer();
  await sharp({ create: { width: W, height: H, channels: 4, background: bg } }).composite([{ input: crop }, { input: svg }]).png().toFile(out);
}

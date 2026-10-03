#!/usr/bin/env node
// Desenha as imagens do Mac a partir da geometria da marca (a mesma de assets/icon.svg e da
// barra do MaWall), só com Node: sem Chromium, sem dependência nova.
//
//   node scripts/render-mac-assets.mjs
//
// - assets/trayTemplate.png e trayTemplate@2x.png (16 e 32 px): imagem modelo da barra de
//   menus. Só preto e transparência: o macOS pinta no tema do sistema (claro, escuro, ativo).
//   Mesmo desenho da marca da barra (sem o anel, que a 16 px vira ruído).
// - assets/icon-mac.png (1024 px): ícone do app. A arte de icon.svg (quadrado de cantos
//   arredondados com a marca) vai para a grade de ícones do macOS: corpo de 824 px com 100 px
//   de margem, porque o Dock e o Finder esperam essa folga. O electron-builder gera o .icns.
//
// Cobertura por supersampling em grade fixa e PNG RGBA com zlib do Node: rodar de novo com o
// mesmo Node gera arquivos idênticos byte a byte. Não roda nos testes; os testes conferem o
// formato dos arquivos versionados.

import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const assets = path.join(here, '..', 'assets');

// Geometria da marca (viewBox 0 0 48 48), copiada de assets/icon.svg.
const STATIONS = [
  { d: 'M7 19V13a6 6 0 0 1 6-6h7v8h-4.5a.5.5 0 0 0-.5.5V19H7Z', opacity: 1 },
  { d: 'M28 7h7a6 6 0 0 1 6 6v7h-8v-4.5a.5.5 0 0 0-.5-.5H28V7Z', opacity: 0.72 },
  { d: 'M41 29v6a6 6 0 0 1-6 6h-7v-8h4.5a.5.5 0 0 0 .5-.5V29h8Z', opacity: 1 },
  { d: 'M20 41h-7a6 6 0 0 1-6-6v-7h8v4.5a.5.5 0 0 0 .5.5H20v8Z', opacity: 0.72 },
];
const CORE = { cx: 24, cy: 24, r: 5.5 };
const RING = { cx: 24, cy: 24, r: 11.5, width: 1.5, opacity: 0.25 };
// Cores de icon.svg.
const ICON_BODY = [0x14, 0x14, 0x16];
const ICON_BRAND = [0xff, 0x64, 0x3c];

// ---- Caminhos SVG -> polígonos ----------------------------------------------------------

function tokenize(d) {
  return d.match(/[MmLlHhVvAaZz]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g);
}

/** Arco SVG (ponto final) em pontos, pela conversão para centro da especificação SVG (F.6.5). */
function arcPoints(x1, y1, rx, ry, phiDeg, largeArc, sweep, x2, y2, steps = 24) {
  const phi = (phiDeg * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (x1 - x2) / 2;
  const dy = (y1 - y2) / 2;
  const xp = cos * dx + sin * dy;
  const yp = -sin * dx + cos * dy;
  let rxs = rx * rx;
  let rys = ry * ry;
  const lambda = (xp * xp) / rxs + (yp * yp) / rys;
  if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); rxs = rx * rx; rys = ry * ry; }
  const sign = largeArc === sweep ? -1 : 1;
  const num = Math.max(0, rxs * rys - rxs * yp * yp - rys * xp * xp);
  const coef = sign * Math.sqrt(num / (rxs * yp * yp + rys * xp * xp));
  const cxp = (coef * rx * yp) / ry;
  const cyp = (-coef * ry * xp) / rx;
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2;
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2;
  const angle = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  const theta = angle(1, 0, (xp - cxp) / rx, (yp - cyp) / ry);
  let delta = angle((xp - cxp) / rx, (yp - cyp) / ry, (-xp - cxp) / rx, (-yp - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const points = [];
  for (let i = 1; i <= steps; i++) {
    const t = theta + (delta * i) / steps;
    points.push([cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin, cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos]);
  }
  return points;
}

function pathPolygon(d) {
  const tokens = tokenize(d);
  const points = [];
  let x = 0;
  let y = 0;
  let i = 0;
  let command = null;
  const number = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/[A-Za-z]/.test(tokens[i])) command = tokens[i++];
    switch (command) {
      case 'M': x = number(); y = number(); points.push([x, y]); command = 'L'; break;
      case 'm': x += number(); y += number(); points.push([x, y]); command = 'l'; break;
      case 'L': x = number(); y = number(); points.push([x, y]); break;
      case 'l': x += number(); y += number(); points.push([x, y]); break;
      case 'H': x = number(); points.push([x, y]); break;
      case 'h': x += number(); points.push([x, y]); break;
      case 'V': y = number(); points.push([x, y]); break;
      case 'v': y += number(); points.push([x, y]); break;
      case 'A': case 'a': {
        const [rx, ry, rotation, large, sweep, ex, ey] = [number(), number(), number(), number(), number(), number(), number()];
        const tx = command === 'a' ? x + ex : ex;
        const ty = command === 'a' ? y + ey : ey;
        points.push(...arcPoints(x, y, rx, ry, rotation, large === 1, sweep === 1, tx, ty));
        x = tx; y = ty;
        break;
      }
      case 'Z': case 'z': break;
      default: throw new Error(`Comando de caminho não suportado: ${command}`);
    }
  }
  return points;
}

function bounds(points) {
  const xs = points.map(([px]) => px);
  const ys = points.map(([, py]) => py);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) };
}

/** Par-ou-ímpar por raio horizontal: os desenhos da marca são polígonos simples. */
function insidePolygon(points, px, py) {
  let inside = false;
  for (let a = 0, b = points.length - 1; a < points.length; b = a++) {
    const [xa, ya] = points[a];
    const [xb, yb] = points[b];
    if ((ya > py) !== (yb > py) && px < ((xb - xa) * (py - ya)) / (yb - ya) + xa) inside = !inside;
  }
  return inside;
}

// ---- Formas com teste de ponto e caixa ----------------------------------------------------

function polygonShape(d, transform) {
  const points = pathPolygon(d).map(([px, py]) => transform(px, py));
  return { box: bounds(points), contains: (px, py) => insidePolygon(points, px, py) };
}

function circleShape(cx, cy, r) {
  return { box: { minX: cx - r, maxX: cx + r, minY: cy - r, maxY: cy + r },
    contains: (px, py) => (px - cx) ** 2 + (py - cy) ** 2 <= r * r };
}

function ringShape(cx, cy, r, width) {
  const inner = r - width / 2;
  const outer = r + width / 2;
  return { box: { minX: cx - outer, maxX: cx + outer, minY: cy - outer, maxY: cy + outer },
    contains: (px, py) => { const q = (px - cx) ** 2 + (py - cy) ** 2; return q >= inner * inner && q <= outer * outer; } };
}

function roundedRectShape(x, y, width, height, radius) {
  return { box: { minX: x, maxX: x + width, minY: y, maxY: y + height },
    contains: (px, py) => {
      if (px < x || px > x + width || py < y || py > y + height) return false;
      const qx = Math.max(x + radius - px, 0, px - (x + width - radius));
      const qy = Math.max(y + radius - py, 0, py - (y + height - radius));
      return qx * qx + qy * qy <= radius * radius;
    } };
}

// ---- Rasterização e composição ------------------------------------------------------------

/** Camadas { shape, color [r,g,b], opacity } em pixels; devolve RGBA (alfa reto) por cima do transparente. */
function rasterize(size, layers, samples) {
  const premultiplied = new Float64Array(size * size * 4);
  for (const { shape, color, opacity } of layers) {
    const x0 = Math.max(0, Math.floor(shape.box.minX));
    const x1 = Math.min(size - 1, Math.ceil(shape.box.maxX));
    const y0 = Math.max(0, Math.floor(shape.box.minY));
    const y1 = Math.min(size - 1, Math.ceil(shape.box.maxY));
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        let hits = 0;
        for (let sy = 0; sy < samples; sy++) {
          for (let sx = 0; sx < samples; sx++) {
            if (shape.contains(px + (sx + 0.5) / samples, py + (sy + 0.5) / samples)) hits++;
          }
        }
        if (!hits) continue;
        const alpha = (hits / (samples * samples)) * opacity;
        const index = (py * size + px) * 4;
        for (let c = 0; c < 3; c++) premultiplied[index + c] = (color[c] / 255) * alpha + premultiplied[index + c] * (1 - alpha);
        premultiplied[index + 3] = alpha + premultiplied[index + 3] * (1 - alpha);
      }
    }
  }
  const rgba = Buffer.alloc(size * size * 4);
  for (let index = 0; index < size * size * 4; index += 4) {
    const alpha = premultiplied[index + 3];
    if (alpha <= 0) continue;
    for (let c = 0; c < 3; c++) rgba[index + c] = Math.round(Math.min(1, premultiplied[index + c] / alpha) * 255);
    rgba[index + 3] = Math.round(Math.min(1, alpha) * 255);
  }
  return rgba;
}

// ---- PNG mínimo (RGBA 8 bits, sem filtro) -------------------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function encodePng(size, rgba) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bits por canal
  header[9] = 6; // RGBA
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) rgba.copy(rows, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header),
    chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---- Saídas -------------------------------------------------------------------------------

/** Barra de menus: recorte 5–43 da marca (38 unidades) no quadrado inteiro, preto puro. */
function trayTemplate(size) {
  const scale = size / 38;
  const at = (x, y) => [(x - 5) * scale, (y - 5) * scale];
  const black = [0, 0, 0];
  const layers = STATIONS.map(({ d, opacity }) => ({ shape: polygonShape(d, at), color: black, opacity }));
  const [cx, cy] = at(CORE.cx, CORE.cy);
  layers.push({ shape: circleShape(cx, cy, CORE.r * scale), color: black, opacity: 1 });
  return encodePng(size, rasterize(size, layers, 16));
}

/** Ícone do app: a arte de icon.svg (64 unidades) no corpo de 824 px da grade do macOS. */
function macIcon() {
  const size = 1024;
  const scale = 824 / 64;
  const offset = 100;
  // icon.svg: marca em translate(8 8) dentro do quadrado de 64 com rx 15.
  const at = (x, y) => [offset + (x + 8) * scale, offset + (y + 8) * scale];
  const layers = [{ shape: roundedRectShape(offset, offset, 64 * scale, 64 * scale, 15 * scale), color: ICON_BODY, opacity: 1 }];
  for (const { d, opacity } of STATIONS) layers.push({ shape: polygonShape(d, at), color: ICON_BRAND, opacity });
  const [cx, cy] = at(CORE.cx, CORE.cy);
  layers.push({ shape: circleShape(cx, cy, CORE.r * scale), color: ICON_BRAND, opacity: 1 });
  layers.push({ shape: ringShape(cx, cy, RING.r * scale, RING.width * scale), color: ICON_BRAND, opacity: RING.opacity });
  return encodePng(size, rasterize(size, layers, 4));
}

const outputs = [
  ['trayTemplate.png', trayTemplate(16)],
  ['trayTemplate@2x.png', trayTemplate(32)],
  ['icon-mac.png', macIcon()],
];
for (const [name, bytes] of outputs) {
  writeFileSync(path.join(assets, name), bytes);
  console.log(`${name}: ${bytes.length} bytes`);
}

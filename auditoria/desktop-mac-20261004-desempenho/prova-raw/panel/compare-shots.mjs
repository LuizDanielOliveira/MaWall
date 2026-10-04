// Compara as capturas antes x depois pixel a pixel (prova do integrador, 04/10/2026).
// Uso: node compare-shots.mjs <pasta> <bracoA> <bracoB> [saida.json]
// Conta pixels com qualquer canal diferente e o maior desvio; grava a imagem de diferenca
// (pixel diferente em magenta) so quando ha diferenca.
import { createRequire } from "node:module";
import { readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const require = createRequire("C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/node_modules/.pnpm/sharp@0.35.4_@types+node@24.13.0/node_modules/sharp/package.json");
const sharp = require("sharp");
const [dir, armA, armB, outFile] = process.argv.slice(2);
const rows = [];
for (const name of readdirSync(dir).filter((n) => n.startsWith(`${armA}-`) && n.endsWith(".png")).sort()) {
  const key = name.slice(armA.length + 1, -4);
  const other = join(dir, `${armB}-${key}.png`);
  const [a, b] = await Promise.all([join(dir, name), other].map((file) =>
    sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true })));
  if (a.info.width !== b.info.width || a.info.height !== b.info.height) {
    rows.push({ key, error: `tamanhos diferentes ${a.info.width}x${a.info.height} x ${b.info.width}x${b.info.height}` });
    continue;
  }
  let diff = 0;
  let maxDelta = 0;
  const mask = Buffer.alloc(a.data.length);
  let box = null;
  for (let i = 0; i < a.data.length; i += 4) {
    const d = Math.max(Math.abs(a.data[i] - b.data[i]), Math.abs(a.data[i + 1] - b.data[i + 1]), Math.abs(a.data[i + 2] - b.data[i + 2]));
    const px = i / 4;
    if (d > 0) {
      diff += 1;
      maxDelta = Math.max(maxDelta, d);
      mask[i] = 255; mask[i + 1] = 0; mask[i + 2] = 255; mask[i + 3] = 255;
      const x = px % a.info.width;
      const y = Math.floor(px / a.info.width);
      box = box ? { x0: Math.min(box.x0, x), y0: Math.min(box.y0, y), x1: Math.max(box.x1, x), y1: Math.max(box.y1, y) } : { x0: x, y0: y, x1: x, y1: y };
    } else {
      mask[i] = a.data[i] >> 2; mask[i + 1] = a.data[i + 1] >> 2; mask[i + 2] = a.data[i + 2] >> 2; mask[i + 3] = 255;
    }
  }
  if (diff > 0) {
    await sharp(mask, { raw: { width: a.info.width, height: a.info.height, channels: 4 } }).png().toFile(join(dir, `diff-${key}.png`));
  }
  rows.push({ key, pixels: a.info.width * a.info.height, diffPixels: diff, maxDelta, box });
  console.log(`${key.padEnd(20)} diferentes=${diff} maior desvio=${maxDelta}${box ? ` caixa=${JSON.stringify(box)}` : ""}`);
}
if (outFile) writeFileSync(outFile, JSON.stringify(rows, null, 2));

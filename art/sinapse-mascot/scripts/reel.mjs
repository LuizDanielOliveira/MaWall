// Turns a contact sheet rendered by demo/film.html (labels: false) into an animated WebP.
//   node scripts/reel.mjs <sheet name> <cell width> <cell height> <cols> <frames> <fps> <out.webp> [caption json]
// captions: [[firstFrameIndex, "text"], ...]
import { statSync } from 'node:fs';
import { sharp } from './lib.mjs';
const [name, cw, ch, cols, n, fps, out, captionsJson = '[]'] = process.argv.slice(2);
const W = +cw, H = +ch, C = +cols, N = +n; const captions = JSON.parse(captionsJson);
const sheet = sharp(`qa/film/${name}.png`); const frames = [];
for (let i = 0; i < N; i++) {
  const caption = captions.findLast((c) => c[0] <= i)?.[1] ?? '';
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><text x="12" y="${H - 12}" font-family="Arial, sans-serif" font-size="14" fill="#d5dbe5">${caption}</text></svg>`);
  const cell = await sheet.clone().extract({ left: (i % C) * W, top: Math.floor(i / C) * H, width: W, height: H }).png().toBuffer();
  frames.push(await sharp(cell).composite([{ input: svg }]).png().toBuffer());
}
await sharp(frames, { join: { animated: true } }).webp({ quality: 80, effort: 5, delay: frames.map(() => Math.round(1000 / +fps)), loop: 0 }).toFile(out);
console.log(out, N, 'frames', (statSync(out).size / 1024).toFixed(0) + ' KB');

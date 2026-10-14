// node scripts/diff.mjs a.png b.png out.png  -> premultiplied abs diff stats + heat map (x6)
import { loadRGBA, saveRGBA } from './lib.mjs';
const [a, b, out] = process.argv.slice(2);
const A = await loadRGBA(a), B = await loadRGBA(b);
if (A.width !== B.width || A.height !== B.height) throw new Error(`size mismatch ${A.width}x${A.height} vs ${B.width}x${B.height}`);
const n = A.width * A.height; const D = { data: new Uint8ClampedArray(n * 4), width: A.width, height: A.height };
let sum = 0, max = 0, cnt = 0, o8 = 0, o24 = 0;
for (let o = 0; o < n * 4; o += 4) {
  const a1 = A.data[o + 3] / 255, a2 = B.data[o + 3] / 255; let d = Math.abs(A.data[o + 3] - B.data[o + 3]);
  for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(A.data[o + c] * a1 - B.data[o + c] * a2));
  if (a1 > 0 || a2 > 0) { cnt++; sum += d; if (d > max) max = d; if (d > 8) o8++; if (d > 24) o24++; }
  const v = Math.min(255, d * 6); D.data[o] = v; D.data[o + 1] = d > 24 ? 0 : v; D.data[o + 2] = d > 24 ? 0 : v; D.data[o + 3] = 255;
}
if (out) await saveRGBA(D, out);
console.log(JSON.stringify({ compared: cnt, mean: +(sum / cnt).toFixed(3), max: Math.round(max), over8: o8, over24: o24 }));

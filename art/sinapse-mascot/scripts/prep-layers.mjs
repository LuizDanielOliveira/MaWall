// Splits the original mascot render into animatable layers:
//   lobe-small (back) < body < lobe-big < eye-left / eye-right (front)
// Hidden regions are reconstructed only where motion can reveal them:
//   - fur under both eyes (body layer)
//   - the strip of the small lobe that sits behind the body and the big lobe's stem
// Edges that are fur-over-fur are matted and un-mixed so the neutral recomposition
// reproduces the original. Run: node scripts/prep-layers.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { loadRGBA, saveRGBA, rgbaSharp, sharp } from './lib.mjs';

const SRC = 'original/sinapse-original.png';
const SCALE = 0.5; // resolution shipped inside the .riv
const img = await loadRGBA(SRC);
const { data: D, width: W, height: H } = img;
const NPX = W * H;

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const lumAt = (i) => 0.2126 * D[i] + 0.7152 * D[i + 1] + 0.0722 * D[i + 2];

// ---------- raster helpers ----------
async function rasterPoly(points, blurSigma = 0) {
  const pts = points.map((p) => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}"><rect width="100%" height="100%" fill="#000"/><polygon points="${pts}" fill="#fff"/></svg>`;
  let s = sharp(Buffer.from(svg)).extractChannel(0);
  if (blurSigma > 0) s = s.blur(blurSigma);
  const buf = await s.raw().toBuffer();
  const out = new Float32Array(NPX);
  for (let i = 0; i < NPX; i++) out[i] = buf[i] / 255;
  return out;
}
function gaussKernel(sigma) {
  const r = Math.ceil(sigma * 3); const k = new Float32Array(2 * r + 1); let s = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= s;
  return { k, r };
}
// separable gaussian on a w*h float plane (edge clamp)
function blurPlane(src, w, h, sigma) {
  const { k, r } = gaussKernel(sigma); const tmp = new Float32Array(w * h); const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = -r; j <= r; j++) { const xx = x + j < 0 ? 0 : x + j >= w ? w - 1 : x + j; s += src[y * w + xx] * k[j + r]; } tmp[y * w + x] = s; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let j = -r; j <= r; j++) { const yy = y + j < 0 ? 0 : y + j >= h ? h - 1 : y + j; s += tmp[yy * w + x] * k[j + r]; } out[y * w + x] = s; }
  return out;
}
class Roi {
  constructor(x0, y0, x1, y1) { this.x0 = x0; this.y0 = y0; this.w = x1 - x0; this.h = y1 - y0; this.n = this.w * this.h; }
  plane() { return new Float32Array(this.n); }
  gi(i) { const x = i % this.w, y = (i / this.w) | 0; return ((y + this.y0) * W + x + this.x0); }
  rgb(source = D) { const p = [this.plane(), this.plane(), this.plane()]; for (let i = 0; i < this.n; i++) { const g = this.gi(i) * 4; p[0][i] = source[g]; p[1][i] = source[g + 1]; p[2][i] = source[g + 2]; } return p; }
}
// distance from a point to a polyline + arc-length position of the closest point
function polyDist(px, py, pts, cum) {
  let best = Infinity, bt = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
    const dx = bx - ax, dy = by - ay; const l2 = dx * dx + dy * dy;
    let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0; t = clamp01(t);
    const qx = ax + t * dx, qy = ay + t * dy; const d = Math.hypot(px - qx, py - qy);
    if (d < best) { best = d; bt = cum ? cum[i] + t * Math.sqrt(l2) : 0; }
  }
  return [best, bt];
}
function cumLen(pts) { const c = [0]; for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])); return c; }
function resample(pts, step) {
  const c = cumLen(pts); const total = c[c.length - 1]; const out = []; let j = 0;
  for (let s = 0; s <= total; s += step) { while (j < pts.length - 2 && c[j + 1] < s) j++; const t = (s - c[j]) / (c[j + 1] - c[j] || 1); out.push([pts[j][0] + t * (pts[j + 1][0] - pts[j][0]), pts[j][1] + t * (pts[j + 1][1] - pts[j][1])]); }
  out.push(pts[pts.length - 1]); return out;
}

// ---------- landmarks measured on the original (see scripts/probe.mjs) ----------
const N = [765, 316];   // tip of the V notch between the two lobes
const E = [921, 545];   // tip of the notch between small lobe and body
const WT = [559, 443];  // tip of the transparent wedge under the big lobe
// S = visible edge where the small lobe disappears behind the big lobe's stem and the body.
const S_GUESS = [N, [767, 340], [764, 380], [762, 420], [766, 448], [776, 468], [800, 488], [840, 504], [880, 522], [905, 532], E];
const EDGE_LUM = 105;   // lobe side is in shadow (<~95), stem/body side is lit (>~125)

function refineS() {
  const pts = resample(S_GUESS, 3);
  const lum = (x, y) => { let s = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += lumAt(((Math.round(y) + j) * W + Math.round(x) + i) * 4); return s / 9; };
  const off = new Float32Array(pts.length);
  for (let i = 1; i < pts.length - 1; i++) {
    const tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1]; const tl = Math.hypot(tx, ty); const nx = -ty / tl, ny = tx / tl;
    let best = null;
    for (let s = -9; s < 9; s += 0.5) {
      const a = lum(pts[i][0] + nx * s, pts[i][1] + ny * s) - EDGE_LUM, b = lum(pts[i][0] + nx * (s + 0.5), pts[i][1] + ny * (s + 0.5)) - EDGE_LUM;
      if (a === 0 || a * b < 0) { const c = s + 0.5 * (a / (a - b || 1)); if (best === null || Math.abs(c) < Math.abs(best)) best = c; }
    }
    off[i] = best ?? 0; pts[i].n = [nx, ny];
  }
  const out = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) { let s = 0, n = 0; for (let j = -2; j <= 2; j++) { const q = i + j; if (q > 0 && q < pts.length - 1) { s += off[q]; n++; } } const o = s / n; out.push([pts[i][0] + pts[i].n[0] * o, pts[i][1] + pts[i].n[1] * o]); }
  out.push(pts[pts.length - 1]);
  return out;
}
const S = refineS();
const Scum = cumLen(S); const Slen = Scum[Scum.length - 1];
const idxAtY = (y) => S.findIndex((p) => p[1] >= y);
const iStubTop = idxAtY(386), iBase = idxAtY(452), iBig = idxAtY(468);

const WEDGE = [[0, 500], [400, 464], [450, 455], [500, 447], [540, 443.5], WT]; // runs through the transparent gap
const BASE = [WT, [615, 446], [700, 446], S[iBase]];                             // where the big lobe's stem joins the body
const BASE_SHIFT = [[566, 459], [615, 462], [700, 462], S[iBig]];                // BASE moved 16px down: start of the big lobe's feather
const EXIT = [E, [960, 558], [1020, 581], [1080, 600], [W, 640]];                // through the gap right of E
const V_UP = [N, [770, 300], [785, 280], [820, 240], [820, 0]];                  // through the V gap above N

const smallPoly = await rasterPoly([...V_UP.slice(1).reverse(), ...S, ...EXIT.slice(1), [W, 0]]);
const bigPoly = await rasterPoly([...V_UP, [0, 0], ...WEDGE, ...BASE_SHIFT.slice(0, -1), ...S.slice(1, iBig + 1).reverse()]);
const bodyMain = await rasterPoly([...WEDGE.slice().reverse(), [0, H], [W, H], ...EXIT.slice().reverse(), ...S.slice(iBase, -1).reverse(), ...BASE.slice(0, -1).reverse()]);
// the stub overlaps bodyMain by ~30px so its blurred edge never thins the join
const iStubLow = idxAtY(482);
const stub = await rasterPoly([WT, [566, 482], [700, 482], ...S.slice(iStubTop, iStubLow + 1).reverse(), [700, 378], [640, 385], [600, 405]], 5);

// ---------- small lobe: reconstruct the strip hidden behind stem + body ----------
const R = new Roi(680, 286, 980, 640);
const dS = R.plane(), tS = R.plane();           // signed distance to S (negative = lobe side) and arc position
for (let i = 0; i < R.n; i++) { const g = R.gi(i); const x = g % W, y = (g / W) | 0; const [d, t] = polyDist(x, y, S, Scum); dS[i] = smallPoly[g] >= 0.5 ? -d : d; tS[i] = t; }
const extW = (t) => 12 + 33 * smooth(0, 50, Math.min(t, Slen - t));
const origRoi = R.rgb();
// seeds: clean lobe pixels (well inside, opaque), lightly smoothed
const seedW = R.plane(); for (let i = 0; i < R.n; i++) seedW[i] = dS[i] <= -8 && D[R.gi(i) * 4 + 3] > 200 ? 1 : 0;
const seedWb = blurPlane(seedW, R.w, R.h, 3);
const fill = [0, 1, 2].map((c) => { const p = R.plane(); for (let i = 0; i < R.n; i++) p[i] = origRoi[c][i] * seedW[i]; const b = blurPlane(p, R.w, R.h, 3); for (let i = 0; i < R.n; i++) b[i] = seedWb[i] > 1e-3 ? b[i] / seedWb[i] : 0; return b; });
const filled = new Uint8Array(R.n); const target = new Uint8Array(R.n);
for (let i = 0; i < R.n; i++) { filled[i] = seedW[i]; target[i] = !seedW[i] && dS[i] > -8 && dS[i] <= extW(tS[i]) + 2 ? 1 : 0; }
for (let pass = 0; pass < 80; pass++) {
  const add = [];
  for (let y = 1; y < R.h - 1; y++) for (let x = 1; x < R.w - 1; x++) { const i = y * R.w + x; if (!target[i] || filled[i]) continue; let n = 0, r = 0, g = 0, b = 0; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const q = i + j * R.w + k; if (filled[q]) { n++; r += fill[0][q]; g += fill[1][q]; b += fill[2][q]; } } if (n >= 2) add.push([i, r / n, g / n, b / n]); }
  if (!add.length) break;
  for (const [i, r, g, b] of add) { fill[0][i] = r; fill[1][i] = g; fill[2][i] = b; filled[i] = 1; }
}
{ // de-streak the extrapolation
  const fw = R.plane(); for (let i = 0; i < R.n; i++) fw[i] = filled[i]; const fwb = blurPlane(fw, R.w, R.h, 3.5);
  for (let c = 0; c < 3; c++) { const p = R.plane(); for (let i = 0; i < R.n; i++) p[i] = fill[c][i] * fw[i]; const b = blurPlane(p, R.w, R.h, 3.5); for (let i = 0; i < R.n; i++) if (target[i] && fwb[i] > 1e-3) fill[c][i] = b[i] / fwb[i]; }
}
{ // fur detail borrowed from the lobe interior
  const SH = [50, -38]; const inner = blurPlane(seedW, R.w, R.h, 4);
  for (let c = 0; c < 3; c++) { const lo = blurPlane(origRoi[c], R.w, R.h, 4); for (let i = 0; i < R.n; i++) { if (!target[i]) continue; const x = (i % R.w) + SH[0], y = ((i / R.w) | 0) + SH[1]; if (x < 0 || y < 0 || x >= R.w || y >= R.h) continue; const q = y * R.w + x; const w = smooth(0.85, 0.99, inner[q]); fill[c][i] += 0.9 * w * (origRoi[c][q] - lo[q]); } }
}

// ---------- compose small lobe + matte the layers in front of it ----------
const mk = () => ({ data: new Uint8ClampedArray(NPX * 4), width: W, height: H });
const Lsmall = mk(), Lbody = mk(), Lbig = mk();
const aFront = new Float32Array(NPX); for (let g = 0; g < NPX; g++) aFront[g] = 1 - smallPoly[g];
const bandBody = new Float32Array(NPX), bandBig = new Float32Array(NPX);
for (let g = 0; g < NPX; g++) if (smallPoly[g] > 0) { const o = g * 4; Lsmall.data[o] = D[o]; Lsmall.data[o + 1] = D[o + 1]; Lsmall.data[o + 2] = D[o + 2]; Lsmall.data[o + 3] = D[o + 3] * smallPoly[g]; }
for (let i = 0; i < R.n; i++) {
  const g = R.gi(i), o = g * 4, d = dS[i], t = tS[i]; if (D[o + 3] === 0) continue;
  if (d > -8.5 && d <= extW(t) + 1) {
    const wB = smooth(-8, -3, d); const ew = extW(t); const fade = Math.min(14, ew * 0.5);
    for (let c = 0; c < 3; c++) Lsmall.data[o + c] = (1 - wB) * D[o + c] + wB * fill[c][i];
    Lsmall.data[o + 3] = D[o + 3] * (d <= 0 ? 1 : 1 - smooth(ew - fade, ew, d));
  } else if (d > 0) Lsmall.data[o + 3] = 0;
  if (d > -9.5 && d < 3.5) {
    const lb = 0.2126 * Lsmall.data[o] + 0.7152 * Lsmall.data[o + 1] + 0.0722 * Lsmall.data[o + 2];
    const matte = smooth(lb + 15, Math.max(lb + 40, 135), lumAt(o));
    aFront[g] = d >= 3 ? 1 : Math.max(smooth(-1, 3, d), matte * smooth(-9, -5, d));
    const end = smooth(0, 6, Math.min(t, Slen - t)); // no fringe past the notch tips
    bandBody[g] = (d < 1.5 ? 1 : 0) * smooth(Scum[iStubTop] - 6, Scum[iStubTop] + 8, t) * end;
    bandBig[g] = (d < 1.5 ? 1 : 0) * (t <= Scum[iBig] ? 1 : 0) * end;
  } else if (d <= -9.5) aFront[g] = 0; else aFront[g] = 1;
}
// front layers: body and big lobe
const baseCum = cumLen(BASE_SHIFT);
for (let g = 0; g < NPX; g++) {
  const o = g * 4; const a0 = D[o + 3]; if (!a0) continue;
  const x = g % W, y = (g / W) | 0;
  const mBody = Math.max(bodyMain[g], stub[g], bandBody[g]);
  let mBig = Math.max(bigPoly[g], bandBig[g]);
  if (mBig > 0 && y > 380 && x > 500 && x < 800) mBig *= smooth(0, 28, polyDist(x, y, BASE_SHIFT, baseCum)[0]);
  const af = aFront[g];
  const put = (L, m) => {
    const a = m * af; if (a <= 0.004) return;
    let r = D[o], gg = D[o + 1], b = D[o + 2];
    if (af < 0.995 && af > 0.04 && Lsmall.data[o + 3] > 250) { // un-mix against the lobe behind
      r = (r - (1 - af) * Lsmall.data[o]) / af; gg = (gg - (1 - af) * Lsmall.data[o + 1]) / af; b = (b - (1 - af) * Lsmall.data[o + 2]) / af;
    }
    L.data[o] = r; L.data[o + 1] = gg; L.data[o + 2] = b; L.data[o + 3] = a0 * a;
  };
  put(Lbody, mBody); put(Lbig, mBig);
}

// ---------- eyes: lift them off and regrow the fur underneath ----------
const EYES = [
  { name: 'eye-left', box: [476, 718, 574, 857], src: [0, -150] },
  { name: 'eye-right', box: [753, 767, 841, 903], src: [0, -160] },
];
const eyeLayers = [];
for (const eye of EYES) {
  const P = 34; const Rr = new Roi(eye.box[0] - P, eye.box[1] - P, eye.box[2] + P, eye.box[3] + P);
  // dark blob, then fill the highlights by flooding the outside
  const dark = new Uint8Array(Rr.n); for (let i = 0; i < Rr.n; i++) { const o = Rr.gi(i) * 4; dark[i] = lumAt(o) < 78 && D[o + 2] < 115 ? 1 : 0; }
  const outside = new Uint8Array(Rr.n); const stack = [];
  for (let x = 0; x < Rr.w; x++) stack.push(x, (Rr.h - 1) * Rr.w + x); for (let y = 0; y < Rr.h; y++) stack.push(y * Rr.w, y * Rr.w + Rr.w - 1);
  while (stack.length) { const i = stack.pop(); if (outside[i] || dark[i]) continue; outside[i] = 1; const x = i % Rr.w, y = (i / Rr.w) | 0; if (x > 0) stack.push(i - 1); if (x < Rr.w - 1) stack.push(i + 1); if (y > 0) stack.push(i - Rr.w); if (y < Rr.h - 1) stack.push(i + Rr.w); }
  const eyeMask = new Uint8Array(Rr.n); for (let i = 0; i < Rr.n; i++) eyeMask[i] = outside[i] ? 0 : 1;
  // distance outside the eye
  const border = []; for (let y = 1; y < Rr.h - 1; y++) for (let x = 1; x < Rr.w - 1; x++) { const i = y * Rr.w + x; if (eyeMask[i] && (!eyeMask[i - 1] || !eyeMask[i + 1] || !eyeMask[i - Rr.w] || !eyeMask[i + Rr.w])) border.push(x, y); }
  const dist = Rr.plane(); for (let y = 0; y < Rr.h; y++) for (let x = 0; x < Rr.w; x++) { const i = y * Rr.w + x; if (eyeMask[i]) { dist[i] = 0; continue; } let b = 1e9; for (let k = 0; k < border.length; k += 2) { const dx = x - border[k], dy = y - border[k + 1]; const d2 = dx * dx + dy * dy; if (d2 < b) b = d2; } dist[i] = Math.sqrt(b); }
  const HOLE = 15; // eye + its dark socket ring
  const orig = Rr.rgb(); const valid = Rr.plane(); for (let i = 0; i < Rr.n; i++) valid[i] = dist[i] > HOLE ? 1 : 0;
  const vb = blurPlane(valid, Rr.w, Rr.h, 8);
  const low = orig.map((ch) => { const p = Rr.plane(); for (let i = 0; i < Rr.n; i++) p[i] = ch[i] * valid[i]; const b = blurPlane(p, Rr.w, Rr.h, 8); for (let i = 0; i < Rr.n; i++) b[i] = vb[i] > 1e-3 ? b[i] / vb[i] : 0; return b; });
  // membrane interpolation of the low frequencies across the hole
  for (let c = 0; c < 3; c++) { const u = low[c]; for (let it = 0; it < 2500; it++) for (let y = 1; y < Rr.h - 1; y++) for (let x = 1; x < Rr.w - 1; x++) { const i = y * Rr.w + x; if (valid[i]) continue; const avg = 0.25 * (u[i - 1] + u[i + 1] + u[i - Rr.w] + u[i + Rr.w]); u[i] += 1.9 * (avg - u[i]); } }
  // fur detail from clean fur above the eye
  const Rs = new Roi(Rr.x0 + eye.src[0], Rr.y0 + eye.src[1], Rr.x0 + eye.src[0] + Rr.w, Rr.y0 + eye.src[1] + Rr.h);
  const srcRgb = Rs.rgb(); const srcLow = srcRgb.map((ch) => blurPlane(ch, Rs.w, Rs.h, 8));
  // eye layer + patched body
  const L = mk(); let bx0 = W, by0 = H, bx1 = 0, by1 = 0;
  for (let i = 0; i < Rr.n; i++) {
    const g = Rr.gi(i), o = g * 4; const wf = 1 - smooth(10, HOLE, dist[i]); if (wf <= 0) continue;
    const f = [0, 1, 2].map((c) => low[c][i] + (srcRgb[c][i] - srcLow[c][i]));
    const c0 = [D[o], D[o + 1], D[o + 2]];
    const body = [0, 1, 2].map((c) => Math.max(0, Math.min(255, wf * f[c] + (1 - wf) * c0[c])));
    const ae = 1 - smooth(2.5, 12, dist[i]);
    if (ae > 0.004) {
      for (let c = 0; c < 3; c++) L.data[o + c] = ae > 0.15 && ae < 0.999 ? (c0[c] - (1 - ae) * body[c]) / ae : c0[c];
      L.data[o + 3] = 255 * ae; const x = g % W, y = (g / W) | 0; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
    }
    for (let c = 0; c < 3; c++) Lbody.data[o + c] = body[c];
  }
  eyeLayers.push({ name: eye.name, L, bbox: [bx0, by0, bx1 + 1, by1 + 1], core: eye.box });
}

// ---------- write layers, manifest, recomposition ----------
function bboxOf(L) { let x0 = W, y0 = H, x1 = 0, y1 = 0; for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (L.data[(y * W + x) * 4 + 3] > 2) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1 + 1, y1 + 1]; }
const layers = [
  { name: 'lobe-small', L: Lsmall }, { name: 'body', L: Lbody }, { name: 'lobe-big', L: Lbig },
  ...eyeLayers.map((e) => ({ name: e.name, L: e.L })),
];
mkdirSync('layers/full', { recursive: true }); mkdirSync('layers/riv', { recursive: true });
const manifest = { source: SRC, sourceSize: [W, H], scale: SCALE, order: layers.map((l) => l.name), landmarks: { N, E, WT, stemBase: BASE, S: S.filter((_, i) => i % 6 === 0).map((p) => p.map((v) => +v.toFixed(1))) }, layers: {} };
for (const l of layers) {
  let [x0, y0, x1, y1] = bboxOf(l.L);
  // pad + snap to even pixels so the half-res crop lands on whole pixels
  x0 = Math.max(0, (x0 - 4) & ~1); y0 = Math.max(0, (y0 - 4) & ~1); x1 = Math.min(W, (x1 + 5) & ~1); y1 = Math.min(H, (y1 + 5) & ~1);
  const full = rgbaSharp(l.L).extract({ left: x0, top: y0, width: x1 - x0, height: y1 - y0 });
  await full.clone().png({ compressionLevel: 9 }).toFile(`layers/full/${l.name}.png`);
  const w = Math.round((x1 - x0) * SCALE), h = Math.round((y1 - y0) * SCALE);
  const small = full.clone().resize(w, h, { kernel: 'lanczos3' });
  await small.clone().png({ compressionLevel: 9 }).toFile(`layers/riv/${l.name}.png`);
  await small.clone().webp({ quality: 92, alphaQuality: 100, effort: 6, smartSubsample: true }).toFile(`layers/riv/${l.name}.webp`);
  manifest.layers[l.name] = { full: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, riv: { x: x0 * SCALE, y: y0 * SCALE, w, h } };
}
writeFileSync('layers/manifest.json', JSON.stringify(manifest, null, 2));

// neutral-pose recomposition vs original
const comp = mk(); const C = comp.data;
for (const l of layers) { const s = l.L.data; for (let o = 0; o < NPX * 4; o += 4) { const a = s[o + 3] / 255; if (!a) continue; const b = C[o + 3] / 255; const out = a + b * (1 - a); for (let c = 0; c < 3; c++) C[o + c] = (s[o + c] * a + C[o + c] * b * (1 - a)) / out; C[o + 3] = out * 255; } }
await saveRGBA(comp, 'qa/recomposed.png');
const diff = mk(); let sum = 0, max = 0, n = 0, over8 = 0, over24 = 0;
for (let o = 0; o < NPX * 4; o += 4) {
  const a1 = D[o + 3] / 255, a2 = C[o + 3] / 255; let d = Math.abs(D[o + 3] - C[o + 3]);
  for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(D[o + c] * a1 - C[o + c] * a2));
  if (a1 > 0 || a2 > 0) { sum += d; n++; if (d > max) max = d; if (d > 8) over8++; if (d > 24) over24++; }
  const v = Math.min(255, d * 6); diff.data[o] = v; diff.data[o + 1] = d > 24 ? 0 : v; diff.data[o + 2] = d > 24 ? 0 : v; diff.data[o + 3] = 255;
}
await saveRGBA(diff, 'qa/recomposed-diff.png');
const stats = { pixelsCompared: n, meanAbsDiff: +(sum / n).toFixed(4), maxAbsDiff: Math.round(max), pixelsOver8: over8, pixelsOver24: over24 };
writeFileSync('qa/recomposition-stats.json', JSON.stringify(stats, null, 2));
console.log('S points', S.length, 'arc', Slen.toFixed(1), 'iStubTop', iStubTop, 'iBase', iBase, 'iBig', iBig);
console.log(JSON.stringify(manifest.layers, null, 1));
console.log('recomposition', stats);

// Contact sheet of an animation, posed straight from its channel functions in the editor (then restored).
//   node scripts/preview.mjs <name[+name2]> <frames: "0,10,20" | "0-100:10"> [cell=260] [cols=6]
import { ANIMATIONS } from './animations.mjs';
import { ids, OBJ, LAYER_CHANNELS, restOf } from './anim-lib.mjs';
import { call, capture } from './rive-client.mjs';
import { sharp } from './lib.mjs';
const [names, frameSpec, cell = '260', cols = '6'] = process.argv.slice(2);
const frames = frameSpec.includes('-') ? (() => { const [range, step] = frameSpec.split(':'); const [a, b] = range.split('-').map(Number); const out = []; for (let f = a; f <= b; f += +step) out.push(f); return out; })() : frameSpec.split(',').map(Number);
const defs = names.split('+').map((n) => { const [layer, def] = ANIMATIONS[n]; return { layer, ...def() }; });
const key = (kind, p) => ({ r: 15, sx: 16, sy: 17, x: kind === 'bone' ? 90 : 13, y: kind === 'bone' ? 91 : 14 })[p];
const pose = (f) => { const v = {};
  for (const d of defs) for (const ch of LAYER_CHANNELS[d.layer]) { const [s, p] = ch.split('.'); const R = ids.rest[OBJ[s]]; const spec = d.channels[ch]; const t = d.loop === 'loop' ? f % d.frames : Math.min(f, d.frames);
    const val = spec === undefined ? restOf(ch) : typeof spec === 'number' ? spec : spec(t); (v[R.id] ??= {})[key(R.kind, p)] = (p === 'sx' || p === 'sy' ? 0 : R[p]) + val; }
  return v; };
const rest = pose(0); for (const id of Object.keys(rest)) for (const k of Object.keys(rest[id])) { const R = Object.values(ids.rest).find((r) => r.id === id); const p = { 15: 'r', 16: 'sx', 17: 'sy', 13: 'x', 14: 'y', 90: 'x', 91: 'y' }[k]; rest[id][k] = p === 'sx' || p === 'sy' ? 100 : R[p]; }
const C = +cell, N = +cols; const tiles = [];
try {
  for (const f of frames) {
    await call('set_property_values', { propertyValues: pose(f) });
    await new Promise((r) => setTimeout(r, 350));
    const p = `qa/_pv_${f}.png`; await capture(p, { longEdge: C });
    const label = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${C}" height="${C}"><line x1="0" y1="${(745 / 800) * C}" x2="${C}" y2="${(745 / 800) * C}" stroke="#fff" stroke-opacity=".35"/><text x="6" y="16" font-family="Arial" font-size="13" fill="#fff">f${f} (${(f / 60).toFixed(2)}s)</text></svg>`);
    tiles.push({ input: await sharp(p).resize(C, C).composite([{ input: label }]).png().toBuffer(), left: (tiles.length % N) * C, top: Math.floor(tiles.length / N) * C });
  }
} finally { await call('set_property_values', { propertyValues: rest }); }
const out = `qa/pv-${names.replace(/\+/g, '_')}.png`;
await sharp({ create: { width: Math.min(frames.length, N) * C, height: Math.ceil(frames.length / N) * C, channels: 4, background: '#5b6470' } }).composite(tiles).png().toFile(out);
const { rmSync } = await import('node:fs'); for (const f of frames) rmSync(`qa/_pv_${f}.png`, { force: true });
console.log(out);

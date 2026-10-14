// Stage 3: write every local transform explicitly from a world-space table.
// (The editor's reparent keeps "world" from a cached transform, so stage 2's placements cannot be trusted.)
import { readFileSync, writeFileSync } from 'node:fs';
import { call, capture } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const P = ids.points; const K = { x: 13, y: 14, r: 15, sx: 16, sy: 17, boneX: 90, boneY: 91, len: 89 };
const rad = (d) => (d * Math.PI) / 180, deg = (r) => (r * 180) / Math.PI;
const ang = (a, b) => deg(Math.atan2(b[1] - a[1], b[0] - a[0])), dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const manifest = JSON.parse(readFileSync('layers/manifest.json', 'utf8')); const OFF = [80, 132];
const imgCenter = (n) => { const r = manifest.layers[n].riv; return [r.x + r.w / 2 + OFF[0], r.y + r.h / 2 + OFF[1]]; };
// name: [kind, parent, worldPos, worldRot, length?]
const T = {
  root: ['node', null, P.GROUND, 0], react: ['node', 'root', P.GROUND, 0], pose: ['node', 'react', P.GROUND, 0], lean: ['node', 'pose', P.GROUND, 0],
  spine_base: ['bone', 'lean', P.GROUND, ang(P.GROUND, P.P1), dist(P.GROUND, P.P1)],
  spine_mid: ['bone', 'spine_base', P.P1, ang(P.P1, P.P2), dist(P.P1, P.P2)],
  spine_top: ['bone', 'spine_mid', P.P2, ang(P.P2, P.P3), dist(P.P2, P.P3)],
  lobeBig_mount: ['node', 'spine_top', P.BIG0, 0], lobeBig_look: ['node', 'lobeBig_mount', P.BIG0, 0], lobeBig_attn: ['node', 'lobeBig_look', P.BIG0, 0], lobeBig_react: ['node', 'lobeBig_attn', P.BIG0, 0],
  lobeBig_a: ['bone', 'lobeBig_react', P.BIG0, ang(P.BIG0, P.BIG1), dist(P.BIG0, P.BIG1)],
  lobeBig_tip: ['node', 'lobeBig_a', P.BIG1, ang(P.BIG0, P.BIG1)],
  lobeBig_b: ['bone', 'lobeBig_tip', P.BIG1, ang(P.BIG1, P.BIG2), dist(P.BIG1, P.BIG2)],
  lobeSmall_mount: ['node', 'spine_top', P.SM0, 0], lobeSmall_look: ['node', 'lobeSmall_mount', P.SM0, 0], lobeSmall_attn: ['node', 'lobeSmall_look', P.SM0, 0], lobeSmall_react: ['node', 'lobeSmall_attn', P.SM0, 0],
  lobeSmall_a: ['bone', 'lobeSmall_react', P.SM0, ang(P.SM0, P.SM1), dist(P.SM0, P.SM1)],
  lobeSmall_tip: ['node', 'lobeSmall_a', P.SM1, ang(P.SM0, P.SM1)],
  lobeSmall_b: ['bone', 'lobeSmall_tip', P.SM1, ang(P.SM1, P.SM2), dist(P.SM1, P.SM2)],
  face_mount: ['node', 'spine_mid', P.FACE, 0], face_look: ['node', 'face_mount', P.FACE, 0], face_attn: ['node', 'face_look', P.FACE, 0], face_state: ['node', 'face_attn', P.FACE, 0], face_react: ['node', 'face_state', P.FACE, 0],
  eyeL_look: ['node', 'face_react', P.EL, 0], eyeL_state: ['node', 'eyeL_look', P.EL, 0], eyeL_blink: ['node', 'eyeL_state', P.EL, 0],
  eyeR_look: ['node', 'face_react', P.ER, 0], eyeR_state: ['node', 'eyeR_look', P.ER, 0], eyeR_blink: ['node', 'eyeR_state', P.ER, 0],
  'lobe-small': ['image', 'lean', imgCenter('lobe-small'), 0], body: ['image', 'lean', imgCenter('body'), 0], 'lobe-big': ['image', 'lean', imgCenter('lobe-big'), 0],
  'eye-left': ['image', 'eyeL_blink', P.EL, 0], 'eye-right': ['image', 'eyeR_blink', P.ER, 0],
};
const idOf = (n) => ids.nodes[n] ?? ids.bones[n] ?? ids.images[n];
const BOUND = new Set(['lean', 'face_look', 'lobeBig_look', 'lobeSmall_look']); // rotation/position owned by a data bind
const values = {}; const rest = {};
for (const [name, [kind, parent, wp, wr, len]] of Object.entries(T)) {
  let lx = wp[0], ly = wp[1], lr = wr;
  if (parent) { const [, , pp, pr] = T[parent]; const dx = wp[0] - pp[0], dy = wp[1] - pp[1]; const c = Math.cos(rad(-pr)), s = Math.sin(rad(-pr)); lx = dx * c - dy * s; ly = dx * s + dy * c; lr = wr - pr; }
  const v = kind === 'bone' ? { [K.boneX]: lx, [K.boneY]: ly, [K.r]: lr, [K.len]: len, [K.sx]: 100, [K.sy]: 100 } : { [K.x]: lx, [K.y]: ly, [K.r]: lr, [K.sx]: 100, [K.sy]: 100 };
  values[idOf(name)] = v; rest[name] = { id: idOf(name), kind, parent, x: +lx.toFixed(4), y: +ly.toFixed(4), r: +lr.toFixed(4), ...(len ? { length: +len.toFixed(4) } : {}) };
}
// The artboard is 960 x 960: 80 units wider on each side and 160 taller than the original 800 x 800 frame the
// rig was laid out in. Every coordinate in this table is in the original frame; only `root` carries the shift.
values[idOf('root')][K.x] += ids.artboard?.shiftX ?? 0;
values[idOf('root')][K.y] += ids.artboard?.shiftY ?? 0;
const r = await call('set_property_values', { propertyValues: values });
console.log('set', JSON.stringify(r).slice(0, 400));
// the props (scripts/b30-props.mjs) keep their own entries: this table only knows the rig
ids.rest = { ...Object.fromEntries(Object.entries(ids.rest ?? {}).filter(([n]) => ids.props && n in ids.props)), ...rest }; writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
await new Promise((res) => setTimeout(res, 1500));
const w = await call('query_property_values', { propertyKeys: Object.fromEntries(Object.keys(T).filter((n) => T[n][0] !== 'bone').map((n) => [idOf(n), [808, 809]])) });
let bad = 0; for (const n of Object.keys(T)) { if (T[n][0] === 'bone') continue; const v = w.values[idOf(n)]; const ex = Math.abs(v[808] - (T[n][2][0] + (ids.artboard?.shiftX ?? 0))), ey = Math.abs(v[809] - (T[n][2][1] + (ids.artboard?.shiftY ?? 0))); if (ex > 0.05 || ey > 0.05) { bad++; console.log('MISMATCH', n, v, T[n][2]); } }
console.log('world mismatches:', bad);
await capture('qa/cap-rig.png', { longEdge: 800 });

// Pose test: node scripts/pose.mjs out.png "name.prop=delta,..."  (r/x/y are offsets from rest; sx/sy absolute %). Always restores rest.
import { readFileSync } from 'node:fs';
import { call, capture } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const [out, spec = '', edge = '800', bg] = process.argv.slice(2);
const key = (kind, p) => ({ r: 15, sx: 16, sy: 17, x: kind === 'bone' ? 90 : 13, y: kind === 'bone' ? 91 : 14 })[p];
const pose = {}, back = {};
for (const item of spec.split(',').filter(Boolean)) {
  const [lhs, v] = item.split('='); const [name, p] = lhs.split('.'); const R = ids.rest[name]; if (!R) throw new Error('unknown ' + name);
  const base = p === 'sx' || p === 'sy' ? 0 : R[p]; const k = key(R.kind, p);
  (pose[R.id] ??= {})[k] = base + +v; (back[R.id] ??= {})[k] = p === 'sx' || p === 'sy' ? 100 : R[p];
}
try {
  if (Object.keys(pose).length) await call('set_property_values', { propertyValues: pose });
  await new Promise((r) => setTimeout(r, 700));
  await capture(out, { longEdge: +edge, ...(bg ? { backgroundColor: bg } : {}) });
} finally {
  if (Object.keys(back).length) await call('set_property_values', { propertyValues: back });
}
console.log('ok', out);

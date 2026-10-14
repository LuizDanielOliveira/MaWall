// Stage 31: the rest table of the props, read back from the file itself (ids.rest is what the animation
// library uses as the base of every x / y / r channel). Safe to run at any time. It also sets the size of
// the radar arcs, which no animation touches.
import { readFileSync, writeFileSync } from 'node:fs';
import { call } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const K = { x: 13, y: 14, r: 15, sx: 16, sy: 17 };
const ARCS = { arc1: 104, arc2: 134, arc3: 164 }, ARC_SCALE = 175;
await call('set_property_values', { propertyValues: Object.fromEntries(Object.entries(ARCS).map(([n, x]) => [ids.props[n], { [K.x]: x, [K.sx]: ARC_SCALE, [K.sy]: ARC_SCALE }])) });
const names = Object.keys(ids.props).filter((n) => !n.startsWith('__'));
const q = await call('query_property_values', { propertyKeys: Object.fromEntries(names.map((n) => [ids.props[n], [K.x, K.y, K.r]])) });
for (const n of names) { const v = q.values[ids.props[n]]; ids.rest[n] = { id: ids.props[n], kind: 'node', x: +(+v[K.x]).toFixed(4), y: +(+v[K.y]).toFixed(4), r: +(+v[K.r]).toFixed(4) }; }
writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
console.log('props rest', names.length, JSON.stringify({ hi: ids.rest.hi, glass: ids.rest.glass, arc3: ids.rest.arc3, C1: ids.rest.C1 }));

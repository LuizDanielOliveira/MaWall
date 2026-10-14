// Stage 32: the editor closes every path it creates. The strokes that are meant to be open lines (zzz, the
// attention ticks, the landing puffs, the radar arcs, the wave marks) are opened here. Safe to run again.
import { call } from './rive-client.mjs';
const all = (await call('find_objects', { name: 'fx_' })).objects.filter((o) => o.type === 'Shape' && /^fx_(z\d|tick\d|puff[LR]_\d|arc\d|hi\d)$/.test(o.name));
const paths = (await call('query_objects', { objectIds: all.map((o) => o.id), depth: 1 })).objects.filter((o) => (o.types ?? []).includes('PointsPath'));
const r = await call('set_property_values', { propertyValues: Object.fromEntries(paths.map((p) => [p.id, { 32: false }])) });
console.log('shapes', all.length, 'paths opened', paths.length, r.success);

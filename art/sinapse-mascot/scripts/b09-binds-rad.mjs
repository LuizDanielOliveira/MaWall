// Stage 9: pointer binds, second pass. Rotation properties are RADIANS at runtime (the editor only converts
// to degrees for binds without a custom converter), so the formulas output radians, on nodes that rest at 0.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
const MI = '{{SinapseMascot/motionIntensity}}'; const rad = (deg) => +((deg * Math.PI) / 180).toFixed(5);
// 1. drop the binds that drove the lobe mounts in degrees
const scan = []; for (let i = 204860; i <= 204900; i++) scan.push('0-' + i);
const objs = (await call('query_objects', { objectIds: scan, depth: 0 })).objects.filter((o) => (o.types ?? []).includes('DataBindContext'));
const vals = (await call('query_property_values', { propertyKeys: Object.fromEntries(objs.map((o) => [o.id, [585, 586]])) })).values;
const mounts = [ids.rest.lobeBig_mount.id, ids.rest.lobeSmall_mount.id];
const stale = objs.filter((o) => mounts.includes(vals[o.id][585])).map((o) => o.id);
console.log('stale mount binds', stale);
if (stale.length) console.log(JSON.stringify(await call('delete_objects', { objectIds: stale })));
// 2. new binds
const BINDS = [
  ['lean', 15, 'lookX', `{Input} * ${rad(4)} * ${MI}`, 0.36],
  ['face_look', 13, 'lookX', `{Input} * 9 * ${MI}`, 0.16],
  ['face_look', 14, 'lookY', `{Input} * 6 * ${MI}`, 0.16],
  ['lobeBig_look', 15, 'lookX', `{Input} * ${rad(6)} * ${MI}`, 0.7],
  ['lobeSmall_look', 15, 'lookX', `{Input} * ${rad(8)} * ${MI}`, 0.45],
];
ids.binds2 = {};
for (const [obj, key, src, formula, lag] of BINDS) {
  const tag = `${obj}.${key === 15 ? 'rotation' : key === 13 ? 'x' : 'y'}`;
  const c = await cmd('viewmodel_editor', 'createConverters', { converters: [{ converterType: 'group', name: `look ${tag}`, children: [{ converterType: 'formula', name: `${tag} scale`, formula }, { converterType: 'interpolator', name: `${tag} lag` }] }] });
  const conv = c.converters[0];
  await call('set_property_values', { propertyValues: { [conv.children[1].converterId]: { 756: lag } } });
  const b = await cmd('viewmodel_editor', 'databind', { viewModelId: ids.vm.id, bindings: [{ objectId: ids.rest[obj].id, propertyKey: key, viewModelPropertyId: ids.vm.props[src], converterId: conv.id }] });
  ids.binds2[tag] = { source: src, formula, lagSeconds: lag, converterId: conv.id }; save();
  console.log(tag, JSON.stringify(b.bound?.[0] ?? b).slice(0, 160));
}
delete ids.binds; ids.binds = ids.binds2; delete ids.binds2; save();

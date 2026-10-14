// Stage 8b: a "pose" node owned by the status layer (between react and lean), so the continuous loops can
// hop, shift and tilt the whole body without touching the nodes of the one-shot reactions. Run once.
import { readFileSync, writeFileSync } from 'node:fs';
import { call } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
if (ids.nodes.pose) throw new Error('pose node already exists');
const g = await call('group_editor', { name: 'pose' }); const id = g.group.id; ids.nodes.pose = id;
const rp = (o, p) => call('reparent_objects', { operations: [{ objectId: o, newParentId: p, position: 'start' }] });
await rp(id, ids.nodes.react);
await call('set_property_values', { propertyValues: { [id]: { 13: 0, 14: 0, 15: 0, 16: 100, 17: 100 } } });
await rp(ids.nodes.lean, id);
await call('set_property_values', { propertyValues: { [ids.nodes.lean]: { 13: 0, 14: 0 } } });
ids.rest.pose = { id, kind: 'node', parent: 'react', x: 0, y: 0, r: 0 }; ids.rest.lean = { ...ids.rest.lean, parent: 'pose' };
writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2)); console.log('pose', id);

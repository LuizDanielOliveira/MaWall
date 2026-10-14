// Stage 8 (second pass): more control nodes so every source of motion owns its own transform, and
// the pointer binds rebuilt in RADIANS on nodes whose rest rotation is zero.
//   lobe*:  mount (static) > look (pointer bind) > attn (hover) > react (one-shots) > a > tip (one-shot whip) > b
//   face:   mount > look (pointer bind) > attn (hover) > state > react > eyes
// Creates objects: run once per document.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
if (ids.nodes.lobeBig_look) throw new Error('second-pass nodes already exist');
const K = { x: 13, y: 14, r: 15, sx: 16, sy: 17, boneX: 90, boneY: 91 };
const set = (id, vals) => call('set_property_values', { propertyValues: { [id]: vals } });
const reparent = (id, parent) => call('reparent_objects', { operations: [{ objectId: id, newParentId: parent, position: 'start' }] });
const idOf = (n) => ids.nodes[n] ?? ids.bones[n];
// insert an identity node between `parent` and `child`; `at` = local position of the new node inside parent
async function insert(name, parent, child, at = [0, 0]) {
  const g = await call('group_editor', { name }); const id = g.group.id; ids.nodes[name] = id; save();
  await reparent(id, idOf(parent));
  await set(id, { [K.x]: at[0], [K.y]: at[1], [K.r]: 0, [K.sx]: 100, [K.sy]: 100 });
  const c = idOf(child); const R = ids.rest[child];
  await reparent(c, id);
  // the child keeps its own rotation; its position becomes relative to the new node
  const pos = [R.x - at[0], R.y - at[1]];
  await set(c, R.kind === 'bone' ? { [K.boneX]: pos[0], [K.boneY]: pos[1], [K.r]: R.r } : { [K.x]: pos[0], [K.y]: pos[1], [K.r]: R.r });
  ids.rest[name] = { id, kind: 'node', parent, x: at[0], y: at[1], r: 0 };
  ids.rest[child] = { ...R, parent: name, x: pos[0], y: pos[1] }; save();
  console.log('inserted', name, id, 'between', parent, 'and', child);
}
for (const lobe of ['lobeBig', 'lobeSmall']) {
  await insert(`${lobe}_look`, `${lobe}_mount`, `${lobe}_react`);
  await insert(`${lobe}_attn`, `${lobe}_look`, `${lobe}_react`);
  await insert(`${lobe}_tip`, `${lobe}_a`, `${lobe}_b`, [ids.rest[`${lobe}_b`].x, ids.rest[`${lobe}_b`].y]);
}
await insert('face_attn', 'face_look', 'face_state');
console.log('done');

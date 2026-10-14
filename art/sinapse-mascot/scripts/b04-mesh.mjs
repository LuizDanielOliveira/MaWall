// Stage 4: deformable grid meshes + skinning.
// Grid (trace:false) instead of a traced outline: the trace sits just inside the soft fur edge and clips it.
// generateMesh on an image that already has a mesh subdivides the existing one, so this refuses to run twice.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
ids.meshes ??= {};
if (Object.keys(ids.meshes).length) throw new Error('meshes already exist; run b04d-reset-mesh.mjs first');
const blend = +(process.argv[2] ?? 0.75);
const SPEC = {
  body: { subdivisions: 4, bones: ['spine_base', 'spine_mid', 'spine_top'] },           // 17x17
  'lobe-big': { subdivisions: 3, bones: ['spine_top', 'lobeBig_a', 'lobeBig_b'] },       // 9x9
  'lobe-small': { subdivisions: 3, bones: ['spine_top', 'lobeSmall_a', 'lobeSmall_b'] }, // 9x9
};
for (const [name, s] of Object.entries(SPEC)) {
  const g = await cmd('mesh_rigging_tool', 'generateMesh', { imageId: ids.images[name], trace: false, subdivisions: s.subdivisions });
  ids.meshes[name] = g.meshId; writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
  const b = await cmd('mesh_rigging_tool', 'bindBones', { targetId: g.meshId, boneIds: s.bones.map((n) => ids.bones[n]) });
  console.log(name, 'vertices', g.vertexCount, 'bound', b.boundBones?.join(','));
}
console.log('autoWeight', JSON.stringify(await cmd('mesh_rigging_tool', 'autoWeight', { targetIds: Object.values(ids.meshes), blend, maxInfluences: 4, smooth: true })));
for (const name of Object.keys(SPEC)) { const q = await cmd('mesh_rigging_tool', 'querySkin', { targetId: ids.meshes[name] }); console.log(name, q.vertexCount, q.bones.map((b) => `${b.name}:${b.weightedVertexCount}/avg${b.averageWeight}/max${b.maxWeight}`).join(' ')); }

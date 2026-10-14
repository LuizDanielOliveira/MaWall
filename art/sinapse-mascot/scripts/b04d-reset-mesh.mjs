// Delete the meshes (subdivision is cumulative on an existing mesh) and report what a fresh one looks like.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const t0 = Date.now();
for (const [name, id] of Object.entries(ids.meshes)) { const r = await call('delete_objects', { objectIds: [id] }, { allowError: true }); console.log('delete', name, JSON.stringify(r).slice(0, 200), ((Date.now() - t0) / 1000).toFixed(1) + 's'); }
ids.meshes = {}; writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
console.log(JSON.stringify(await call('find_objects', { type: 'mesh' })).slice(0, 300));

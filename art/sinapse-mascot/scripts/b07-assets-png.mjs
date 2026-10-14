// Swap the image sources to lossless PNG uploads so the only lossy step is Rive's own export encode,
// and raise that encode's quality (default 0.75 visibly softens the fur).
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
const QUALITY = +(process.argv[2] ?? 0.92);
ids.assetsPng ??= {};
for (const n of ['lobe-small', 'body', 'lobe-big', 'eye-left', 'eye-right']) {
  if (!ids.assetsPng[n]) {
    const r = await call('upload_asset', { file: resolve(`layers/riv/${n}.png`), name: `${n}` });
    ids.assetsPng[n] = r.asset.id; save(); console.log('uploaded', n, r.asset.id, r.asset.format);
  }
}
await new Promise((r) => setTimeout(r, 2000));
const listed = new Set((await cmd('assets_tool', 'listAssets')).assets.map((a) => a.id));
for (const [n, id] of Object.entries(ids.assetsPng)) if (!listed.has(id)) { console.log('MISSING after upload:', n, id); delete ids.assetsPng[n]; save(); process.exitCode = 1; }
if (process.exitCode) process.exit();
const vals = {};
for (const [n, id] of Object.entries(ids.assetsPng)) { vals[id] = { 242: QUALITY }; vals[ids.images[n]] = { 206: id }; }
console.log(JSON.stringify(await call('set_property_values', { propertyValues: vals })).slice(0, 900));
console.log(JSON.stringify(await call('query_property_values', { propertyKeys: Object.fromEntries(Object.values(ids.assetsPng).map((id) => [id, [241, 242, 358, 801]])) })));

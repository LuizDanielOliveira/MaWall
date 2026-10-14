// Stage 1: upload the prepared layers and record their asset ids.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { call, cmd } from './rive-client.mjs';
mkdirSync('rive', { recursive: true });
const idsPath = 'rive/ids.json';
const ids = existsSync(idsPath) ? JSON.parse(readFileSync(idsPath, 'utf8')) : {};
ids.assets ??= {};
for (const n of ['lobe-small', 'body', 'lobe-big', 'eye-left', 'eye-right']) {
  if (ids.assets[n]) continue;
  const r = await call('upload_asset', { file: resolve(`layers/riv/${n}.webp`), name: n });
  console.log(n, JSON.stringify(r));
  ids.assets[n] = r.assetId ?? r.id ?? r.asset?.id;
  writeFileSync(idsPath, JSON.stringify(ids, null, 2));
}
console.log(JSON.stringify(await cmd('assets_tool', 'listAssets'), null, 1));

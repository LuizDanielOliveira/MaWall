// Stage 10: write the animations into the Rive file. `node scripts/b10-animations.mjs [name ...]` rebuilds only those; `--dry` just counts keys.
import { writeFileSync } from 'node:fs';
import { ANIMATIONS } from './animations.mjs';
import { writeAnimation, buildKeys, ids } from './anim-lib.mjs';
const args = process.argv.slice(2); const dry = args.includes('--dry'); const only = args.filter((a) => !a.startsWith('--'));
ids.animations ??= {}; let total = 0;
for (const [name, [layer, def]] of Object.entries(ANIMATIONS)) {
  if (only.length && !only.includes(name)) continue;
  const d = def();
  if (dry) { const { keys } = buildKeys(layer, d.frames, d.channels); total += keys.length; console.log(name.padEnd(16), layer.padEnd(10), String(d.frames).padStart(5) + 'f', d.loop.padEnd(8), 'keys', keys.length); continue; }
  const r = await writeAnimation(name, layer, d.frames, d.loop, d.channels);
  ids.animations[name] = { id: r.id, layer, frames: d.frames, loop: d.loop }; total += r.keys;
  writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
  console.log(name.padEnd(16), r.id.padEnd(10), 'keys', r.keys, r.removed ? `(replaced ${r.removed})` : '');
}
console.log('total keys', total);

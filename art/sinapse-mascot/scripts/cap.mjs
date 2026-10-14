import { capture, call } from './rive-client.mjs';
import { readFileSync } from 'node:fs';
const [out = 'qa/cap.png', edge = '800', bg] = process.argv.slice(2);
await capture(out, { longEdge: +edge, ...(bg ? { backgroundColor: bg } : {}) });
if (process.argv.includes('--world')) {
  const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
  const all = { ...ids.nodes, ...ids.bones, ...ids.images };
  const w = await call('query_property_values', { propertyKeys: Object.fromEntries(Object.values(all).map((id) => [id, [808, 809, 864, 865, 13, 14, 90, 91, 15, 89]])) });
  for (const [n, id] of Object.entries(all)) console.log(n.padEnd(18), id.padEnd(6), JSON.stringify(w.values[id]));
}

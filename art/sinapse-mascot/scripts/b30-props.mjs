// Stage 30: the props — vector "stickers" around the mascot (thought bubble, magnifier, speech bubble,
// zzz, sparkles, sweat drop, attention ticks, "!", landing puffs, radar arcs, wave marks, confetti).
// One visual language: white fill, blue outline, round caps; warm yellow for sparkles; brand colours for confetti.
// Every prop rests at opacity 0, so the neutral pose and the still image stay clean. Run once.
// Coordinates are in the 960 x 960 artboard.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
if (ids.props) throw new Error('props already built');
ids.props = {};
const BLUE = '#ff2f7fe8', WHITE = '#ffffffff', YELLOW = '#ffffd23f', AMBER = '#fff59e0b', DROP = '#ffcfebff', CORAL = '#ffff6b4a';
const K = { x: 13, y: 14, r: 15, sx: 16, sy: 17, o: 18, cap: 48, join: 49 };
const fill = (color) => ({ paintType: 'fill', color }), stroke = (color, width) => ({ paintType: 'stroke', color, width });
const set = (id, vals) => call('set_property_values', { propertyValues: { [id]: vals } });
const reparent = (id, parent, position = 'start') => call('reparent_objects', { operations: [{ objectId: id, newParentId: parent, position }] });
const remember = (name, id, x, y, r = 0) => { ids.props[name] = id; ids.rest[name] = { id, kind: 'node', x, y, r }; save(); };

async function group(name, x, y, parent, position) {
  const g = await call('group_editor', { name }); const id = g.group.id;
  if (parent) await reparent(id, parent, position);
  await set(id, { [K.x]: x, [K.y]: y });
  return id;
}
async function param(spec) { return (await cmd('path_editor', 'createParametricShapes', { shapes: [spec] })).shapes[0].id; }
async function free(name, parentId, x, y, paints, commands) {
  await cmd('path_editor', 'createShapes', { shapes: [{ name, parentId, x, y, paints, paths: [{ commands }] }] });
  const hit = (await call('find_objects', { name })).objects.filter((o) => o.name === name && o.type === 'Shape');
  if (hit.length !== 1) throw new Error(`shape ${name}: found ${hit.length}`);
  return hit[0].id;
}
const M = (x, y) => ({ commandType: 'moveTo', x, y }), L = (x, y) => ({ commandType: 'lineTo', x, y }), C = (a, b, c, d, e, f) => ({ commandType: 'cubicTo', control1X: a, control1Y: b, control2X: c, control2Y: d, endX: e, endY: f }), Z = { commandType: 'close' };
const ray = (deg, r0, r1) => { const a = (deg * Math.PI) / 180; return [M(Math.cos(a) * r0, -Math.sin(a) * r0), L(Math.cos(a) * r1, -Math.sin(a) * r1)]; };
const paren = (r) => [M(0, -r), C(r * 0.55, -r * 0.5, r * 0.55, r * 0.5, 0, r)]; // an arc that bulges toward +x

const front = await group('fx_front', 0, 0, null);
await call('reorder_objects', { operations: [{ objectId: front, order: 'sendToFront' }] }, { allowError: true });
const back = await group('fx_back', 0, 0, null);
await call('reorder_objects', { operations: [{ objectId: back, order: 'sendToBack' }] }, { allowError: true });
ids.props.__front = front; ids.props.__back = back; save();

// ---- thought bubble ----
for (const [name, x, y, d] of [['tb1', 640, 452, 22], ['tb2', 688, 404, 36]]) remember(name, await param({ primitive: 'ellipse', name: `fx_${name}`, parentId: front, x, y, width: d, height: d, paints: [fill(WHITE), stroke(BLUE, 5)] }), x, y);
{ const g = await group('fx_thought', 770, 318, front); remember('thought', g, 770, 318);
  await param({ primitive: 'ellipse', name: 'fx_thought_bubble', parentId: g, x: 0, y: 0, width: 156, height: 112, paints: [fill(WHITE), stroke(BLUE, 6)] });
  for (const [i, x] of [[1, -36], [2, 0], [3, 36]]) remember(`dot${i}`, await param({ primitive: 'ellipse', name: `fx_dot${i}`, parentId: g, x, y: 0, width: 18, height: 18, paints: [fill(BLUE)] }), x, 0); }

// ---- speech bubble ----
{ const g = await group('fx_speech', 780, 350, front); remember('speech', g, 780, 350);
  const w = 160, h = 104, r = 28, k = r * 0.45;
  await free('fx_speech_bubble', g, 0, 0, [fill(WHITE), stroke(BLUE, 6)], [
    M(-w / 2 + r, -h / 2), L(w / 2 - r, -h / 2), C(w / 2 - k, -h / 2, w / 2, -h / 2 + k, w / 2, -h / 2 + r), L(w / 2, h / 2 - r), C(w / 2, h / 2 - k, w / 2 - k, h / 2, w / 2 - r, h / 2),
    L(-18, h / 2), L(-62, h / 2 + 36), L(-46, h / 2), L(-w / 2 + r, h / 2), C(-w / 2 + k, h / 2, -w / 2, h / 2 - k, -w / 2, h / 2 - r), L(-w / 2, -h / 2 + r), C(-w / 2, -h / 2 + k, -w / 2 + k, -h / 2, -w / 2 + r, -h / 2), Z]);
  for (const [i, y, lw] of [[1, -24, 98], [2, 0, 74], [3, 24, 50]]) { const lg = await group(`fx_ln${i}`, -50, y, g); remember(`ln${i}`, lg, -50, y);
    await param({ primitive: 'rectangle', name: `fx_ln${i}_bar`, parentId: lg, x: lw / 2, y: 0, width: lw, height: 13, cornerRadius: 6.5, paints: [fill(BLUE)] }); } }

// ---- magnifier ----
{ const g = await group('fx_glass', 480, 300, front); remember('glass', g, 480, 300);
  const handle = await param({ primitive: 'rectangle', name: 'fx_glass_handle', parentId: g, x: 47, y: 47, width: 17, height: 52, cornerRadius: 8.5, paints: [fill(BLUE)] });
  await set(handle, { [K.r]: -45 });
  await param({ primitive: 'ellipse', name: 'fx_glass_ring', parentId: g, x: 0, y: 0, width: 86, height: 86, paints: [fill('#66d9f0ff'), stroke(BLUE, 9)] });
  await param({ primitive: 'ellipse', name: 'fx_glass_glint', parentId: g, x: -15, y: -17, width: 18, height: 11, paints: [fill('#e6ffffff')] }); }

// ---- zzz ----
for (const [i, x, y] of [[1, 628, 468], [2, 668, 420], [3, 712, 366]]) remember(`z${i}`, await free(`fx_z${i}`, front, x, y, [stroke(BLUE, 7)], [M(-13, -13), L(13, -13), L(-13, 13), L(13, 13)]), x, y);

// ---- sparkles: status-owned (S) and reaction-owned (R) ----
for (const [name, x, y, d] of [['S1', 226, 470, 46], ['S2', 748, 430, 46], ['S3', 300, 300, 38], ['S4', 706, 648, 34], ['R1', 232, 372, 62], ['R2', 744, 344, 62], ['R3', 806, 566, 46]])
  remember(name, await param({ primitive: 'star', name: `fx_${name}`, parentId: front, x, y, width: d, height: d, points: 4, innerRadius: 36, paints: [fill(YELLOW), stroke(AMBER, 3)] }), x, y);

// ---- sweat drop, attention ticks, "!" ----
remember('sweat', await free('fx_sweat', front, 668, 560, [fill(DROP), stroke(BLUE, 4)], [M(0, -18), C(11, -4, 13, 5, 9, 11), C(5, 18, -5, 18, -9, 11), C(-13, 5, -11, -4, 0, -18), Z]), 668, 560);
{ const g = await group('fx_ticks', 668, 392, front); remember('ticks', g, 668, 392);
  for (const [i, deg] of [[1, 72], [2, 42], [3, 12]]) await free(`fx_tick${i}`, g, 0, 0, [stroke(BLUE, 7)], ray(deg, 16, 42)); }
{ const g = await group('fx_bang', 590, 330, front); remember('bang', g, 590, 330);
  await param({ primitive: 'rectangle', name: 'fx_bang_bar', parentId: g, x: 0, y: -14, width: 19, height: 48, cornerRadius: 9.5, paints: [fill(CORAL), stroke(WHITE, 4)] });
  await param({ primitive: 'ellipse', name: 'fx_bang_dot', parentId: g, x: 0, y: 30, width: 20, height: 20, paints: [fill(CORAL), stroke(WHITE, 4)] }); }

// ---- landing puffs ----
for (const [name, x, angles] of [['puffL', 196, [176, 150, 124]], ['puffR', 764, [4, 30, 56]]]) { const g = await group(`fx_${name}`, x, 896, front); remember(name, g, x, 896);
  for (const [i, deg] of angles.entries()) await free(`fx_${name}_${i}`, g, 0, 0, [stroke(BLUE, 6)], ray(deg, 12, 36)); }

// ---- radar arcs ride the small lobe; wave marks ride the big one ----
for (const [i, x, r] of [[1, 96, 12], [2, 114, 18], [3, 132, 24]]) remember(`arc${i}`, await free(`fx_arc${i}`, ids.bones.lobeSmall_b, x, 0, [stroke(BLUE, 6)], paren(r)), x, 0);
{ const g = await group('fx_hi', 124, 0, ids.bones.lobeBig_b); remember('hi', g, 124, 0);
  for (const [i, x, r] of [[1, 0, 14], [2, 16, 22]]) await free(`fx_hi${i}`, g, x, 0, [stroke(BLUE, 6)], paren(r)); }

// ---- confetti, behind him ----
const COLORS = ['#ffe4532c', YELLOW, '#ff5b8fd6', '#fff2708a', '#ff57c785', '#ffffa47a'];
for (let i = 1; i <= 12; i++) remember(`C${i}`, await param({ primitive: 'rectangle', name: `fx_C${i}`, parentId: back, x: 480, y: 640, width: 20, height: 11, cornerRadius: 3, paints: [fill(COLORS[(i - 1) % COLORS.length])] }), 480, 640);

// round every stroke, hide every prop at rest
const all = (await call('find_objects', { name: 'fx_' })).objects;
const shapes = all.filter((o) => o.type === 'Shape').map((o) => o.id);
const tree = (await call('query_objects', { objectIds: shapes, depth: 1 })).objects.filter((o) => (o.types ?? []).includes('Stroke'));
await call('set_property_values', { propertyValues: Object.fromEntries(tree.map((s) => [s.id, { [K.cap]: 1, [K.join]: 1 }])) });
const hide = Object.entries(ids.props).filter(([n]) => !n.startsWith('__') && !/^dot|^ln/.test(n)).map(([, id]) => id);
await call('set_property_values', { propertyValues: Object.fromEntries(hide.map((id) => [id, { [K.o]: 0 }])) });
console.log('props', Object.keys(ids.props).length, 'strokes rounded', tree.length);

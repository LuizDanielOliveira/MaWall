// Refreshes the parts of rive/contract.json that come from the build scripts: the artboard frame, the list
// of animations with their lengths, and the props. Everything else in the file is kept as it is.
import { readFileSync, writeFileSync } from 'node:fs';
import { ANIMATIONS } from './animations.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const c = JSON.parse(readFileSync('rive/contract.json', 'utf8'));
const A = ids.artboard;
c.artboard = { name: 'Mascot', width: A.width, height: A.height, body: { width: A.bodyWidth, centerX: A.bodyCenterX, ground: A.ground } };
c.animations = Object.fromEntries(Object.entries(ANIMATIONS).map(([name, [layer, def]]) => { const d = def(); return [name, { layer, frames: d.frames, seconds: +(d.frames / 60).toFixed(2), loop: d.loop }]; }));
c.props = {
  note: 'Vector stickers around the character. All rest at opacity 0; only the animation that owns one shows it. The sidebar loops never show them.',
  count: Object.keys(ids.props).filter((n) => !n.startsWith('__')).length,
  byAnimation: {
    idle: ['z1', 'z2', 'z3', 'S1', 'S2', 'ticks'], focused: ['ticks'], thinking: ['tb1', 'tb2', 'thought', 'dot1', 'dot2', 'dot3', 'S2'],
    searching: ['glass', 'arc1', 'arc2', 'arc3'], responding: ['speech', 'ln1', 'ln2', 'ln3'], success: ['S1', 'S2', 'S3', 'S4'], error: ['sweat'],
    greet: ['hi', 'puffL', 'puffR', 'R2'], tap: ['puffL', 'puffR'], press_in: ['puffL', 'puffR'],
    celebrate: ['C1..C12', 'R1', 'R2', 'R3', 'puffL', 'puffR'], err_gesture: ['bang'],
  },
};
writeFileSync('rive/contract.json', JSON.stringify(c, null, 2) + '\n');
console.log('contract', JSON.stringify(c.artboard), Object.keys(c.animations).length, 'animations', c.props.count, 'props');

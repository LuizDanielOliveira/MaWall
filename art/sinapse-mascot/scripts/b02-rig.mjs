// Stage 2: control groups, images in the neutral pose, skeleton. Idempotent per named object (ids kept in rive/ids.json).
import { writeFileSync, readFileSync } from 'node:fs';
import { call, cmd, capture } from './rive-client.mjs';
const idsPath = 'rive/ids.json';
const ids = JSON.parse(readFileSync(idsPath, 'utf8'));
ids.nodes ??= {}; ids.bones ??= {}; ids.images ??= {};
const save = () => writeFileSync(idsPath, JSON.stringify(ids, null, 2));
const manifest = JSON.parse(readFileSync('layers/manifest.json', 'utf8'));
const OFF = [80, 132];                        // half-res layer space -> artboard space
const K = { x: 13, y: 14, r: 15, sx: 16, sy: 17, boneX: 90, boneY: 91, len: 89 };
const SEED_BONE = '0-14';
const set = (id, vals) => call('set_property_values', { propertyValues: { [id]: vals } });
const reparent = (id, parent, position = 'end') => call('reparent_objects', { operations: [{ objectId: id, newParentId: parent, position }] });

async function node(name, x, y, parent) {
  if (!ids.nodes[name]) {
    const g = await call('group_editor', { name });
    ids.nodes[name] = g.group.id; save();
    await set(ids.nodes[name], { [K.x]: x, [K.y]: y });
    if (parent) await reparent(ids.nodes[name], parent);
  }
  return ids.nodes[name];
}
async function bone(name, from, to, parent) {
  if (!ids.bones[name]) {
    let id;
    if (!Object.keys(ids.bones).length) id = SEED_BONE;
    else {
      if (!ids.bones.__seed) throw new Error('template bone missing');
      const before = new Set((await call('find_objects', { type: 'rootbone' })).objects.map((o) => o.id));
      await call('duplicate_objects', { objectIds: [ids.bones.__seed] });
      const after = (await call('find_objects', { type: 'rootbone' })).objects.map((o) => o.id).filter((i) => !before.has(i));
      if (after.length !== 1) throw new Error('could not identify duplicated bone: ' + JSON.stringify(after));
      id = after[0];
    }
    ids.bones[name] = id; save();
    await call('rename_objects', { renames: [{ id, name }] }, { allowError: true }).then((r) => r.isError && console.log('rename?', r.text));
    // put it back on the artboard root first so world == local while we position it
    await reparent(id, '0-2');
    const dx = to[0] - from[0], dy = to[1] - from[1];
    await set(id, { [K.boneX]: from[0], [K.boneY]: from[1], [K.r]: (Math.atan2(dy, dx) * 180) / Math.PI, [K.len]: Math.hypot(dx, dy), [K.sx]: 100, [K.sy]: 100 });
    if (parent) await reparent(id, parent);
  }
  return ids.bones[name];
}
async function image(name, parent, position) {
  if (!ids.images[name]) {
    const r = manifest.layers[name].riv;
    const im = await cmd('assets_tool', 'addImageInstance', { assetId: ids.assets[name], name, x: r.x + r.w / 2 + OFF[0], y: r.y + r.h / 2 + OFF[1] });
    ids.images[name] = im.imageId; save();
    if (parent) await reparent(im.imageId, parent, position);
  }
  return ids.images[name];
}

const GROUND = [400, 745];
const root = await node('root', ...GROUND, null);
const react = await node('react', ...GROUND, root);
const lean = await node('lean', ...GROUND, react);

// spine: planted at the ground, ends where the lobes sprout
const P1 = [400, 610], P2 = [406, 480], P3 = [428, 362];
const B1 = await bone('spine_base', GROUND, P1, lean);
if (!ids.bones.__seed) {
  const before = new Set((await call('find_objects', { type: 'rootbone' })).objects.map((o) => o.id));
  const leaf = ids.bones.spine_mid ?? ids.bones.spine_base; // whichever is still childless
  await call('duplicate_objects', { objectIds: [leaf] });
  const fresh = (await call('find_objects', { type: 'rootbone' })).objects.map((o) => o.id).filter((i) => !before.has(i));
  if (fresh.length !== 1) throw new Error('template duplicate ambiguous: ' + JSON.stringify(fresh));
  ids.bones.__seed = fresh[0]; save();
  await reparent(fresh[0], '0-2');
  await call('rename_objects', { renames: [{ id: fresh[0], name: '__template_bone' }] });
}
const B2 = await bone('spine_mid', P1, P2, B1);
const B3 = await bone('spine_top', P2, P3, B2);

// big lobe: mount (data-bound lag) > react (one-shots) > two bones
const BIG0 = [428, 358], BIG1 = [398, 298], BIG2 = [300, 268];
const bigMount = await node('lobeBig_mount', ...BIG0, B3);
const bigReact = await node('lobeBig_react', ...BIG0, bigMount);
const bigA = await bone('lobeBig_a', BIG0, BIG1, bigReact);
const bigB = await bone('lobeBig_b', BIG1, BIG2, bigA);

const SM0 = [472, 368], SM1 = [515, 345], SM2 = [590, 322];
const smMount = await node('lobeSmall_mount', ...SM0, B3);
const smReact = await node('lobeSmall_react', ...SM0, smMount);
const smA = await bone('lobeSmall_a', SM0, SM1, smReact);
const smB = await bone('lobeSmall_b', SM1, SM2, smA);

// images, back to front (each new one is inserted in front)
await image('lobe-small', lean, 'start');
await image('body', lean, 'start');
await image('lobe-big', lean, 'start');

// face rides the middle of the spine
const eyeL = manifest.layers['eye-left'].riv, eyeR = manifest.layers['eye-right'].riv;
const EL = [eyeL.x + eyeL.w / 2 + OFF[0], eyeL.y + eyeL.h / 2 + OFF[1]], ER = [eyeR.x + eyeR.w / 2 + OFF[0], eyeR.y + eyeR.h / 2 + OFF[1]];
const FACE = [(EL[0] + ER[0]) / 2, (EL[1] + ER[1]) / 2];
const faceMount = await node('face_mount', ...FACE, B2);
const faceLook = await node('face_look', ...FACE, faceMount);
const faceState = await node('face_state', ...FACE, faceLook);
const faceReact = await node('face_react', ...FACE, faceState);
for (const [side, P, layer] of [['L', EL, 'eye-left'], ['R', ER, 'eye-right']]) {
  const look = await node(`eye${side}_look`, ...P, faceReact);
  const state = await node(`eye${side}_state`, ...P, look);
  const blink = await node(`eye${side}_blink`, ...P, state);
  await image(layer, blink, 'start');
}
// the skeleton (with the face inside it) must draw above the fur
await reparent(B1, lean, 'start');
ids.points = { GROUND, P1, P2, P3, BIG0, BIG1, BIG2, SM0, SM1, SM2, EL, ER, FACE }; save();

const all = { ...ids.nodes, ...ids.bones, ...ids.images }; delete all.__seed;
const w = await call('query_property_values', { propertyKeys: Object.fromEntries(Object.values(all).map((id) => [id, [808, 809]])) }, { allowError: true });
console.log(JSON.stringify(Object.fromEntries(Object.entries(all).map(([n, id]) => [n, w.values?.[id]]))));
console.log(JSON.stringify(await call('get_artboard_hierarchy', { depth: 12 })).slice(0, 3000));
await capture('qa/cap-rig.png', { longEdge: 800, backgroundColor: '#ff707070' });

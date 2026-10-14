// Stage 21: the "searching" status (the answer is being fetched from outside): enum value, the two loops
// (hero and sidebar) and their transitions. Run once.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
const L = ids.stateMachine.layers; const P = ids.vm.props;
if (L.status.states.searching) throw new Error('searching already wired');
console.log(JSON.stringify(await cmd('viewmodel_editor', 'addDataEnumValues', { dataEnumId: ids.vm.enums.SinapseStatus, values: ['searching'] })).slice(0, 300));
const C = (prop, op, value) => ({ leftComparator: { viewModelPropertyId: P[prop] }, comparationOperation: op, rightComparator: { valueType: 'constantValueType', value } });
const is = (p, v) => C(p, 'equal', v), not = (p, v) => C(p, 'notEqual', v);
const layerOf = async (id) => { const q = await cmd('animation_editor', 'queryStateMachineLayer', { layerId: id }); return q.layer ?? q; };
async function addState(layer, name, animation, x, y) {
  const before = new Set((await layerOf(L[layer].id)).states.map((s) => s.id));
  await cmd('animation_editor', 'createStates', { layerId: L[layer].id, states: [{ name, linearAnimationName: animation, x, y }] });
  const st = (await layerOf(L[layer].id)).states.find((s) => !before.has(s.id));
  await call('set_property_values', { propertyValues: { [st.id]: { 149: ids.animations[animation].id, 944: name } } });
  L[layer].states[name] = st.id; save(); return st.id;
}
async function addTransition(layer, from, to, conditions, ms, flags = 0, exit = 0) {
  const lq = await layerOf(L[layer].id); const known = new Set(lq.transitions.map((t) => t.id));
  const fromId = from === '*' ? lq.anyStateId : L[layer].states[from];
  await cmd('animation_editor', 'createTransitions', { states: [{ id: fromId, transitions: [{ to: L[layer].states[to] }] }] });
  const t = (await layerOf(L[layer].id)).transitions.find((x) => !known.has(x.id));
  await call('set_property_values', { propertyValues: { [t.id]: { 158: ms, 152: flags, 160: exit } } });
  if (conditions.length) await cmd('animation_editor', 'createConditions', { transitions: [{ id: t.id, conditions }] });
  L[layer].transitions.push({ id: t.id, from, to }); save(); return t.id;
}
const HERO = is('variant', 'hero'), SIDEBAR = is('variant', 'sidebar'), MOVING = is('reducedMotion', false);
await addState('status', 'searching', 'searching', 480, 300);
await addState('status', 'sb_searching', 'sb_searching', 700, 300);
await addTransition('status', '*', 'searching', [is('status', 'searching'), HERO, MOVING], 380);
await addTransition('status', '*', 'sb_searching', [is('status', 'searching'), SIDEBAR, MOVING], 350);
// the sidebar's resting loop must not claim "searching" (it would fight sb_searching every frame)
const sbIdle = L.status.transitions.find((t) => t.from === '*' && t.to === 'sb_idle');
await cmd('animation_editor', 'createConditions', { transitions: [{ id: sbIdle.id, conditions: [not('status', 'searching')] }] });
// decoration yields to the app here too: no hover perk while he is searching
const perk = L.attention.transitions.find((t) => t.from === 'attn_rest' && t.to === 'attn_hover');
await cmd('animation_editor', 'createConditions', { transitions: [{ id: perk.id, conditions: [not('status', 'searching')] }] });
await addTransition('attention', 'attn_hover', 'attn_rest', [is('status', 'searching')], 240);
console.log('searching wired');

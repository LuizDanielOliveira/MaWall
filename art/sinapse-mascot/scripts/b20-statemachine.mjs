// Stage 20: the state machine. Four layers that never key the same property:
//   status     continuous body loops, picked by status / variant / reducedMotion
//   attention  hover perk
//   reactions  one-shots (greet, tap, press, celebrate, error gesture)
//   blink      autonomous blink pattern + triggered blinks
// Run once on the default (empty) state machine; `--reset-check` only prints the current machine.
import { readFileSync, writeFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';
const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));
const save = () => writeFileSync('rive/ids.json', JSON.stringify(ids, null, 2));
const P = ids.vm.props;
const SM = (await cmd('animation_editor', 'queryStateMachine')).stateMachineId;

// ---- conditions ----
const C = (prop, op, value) => ({ leftComparator: { viewModelPropertyId: P[prop] }, comparationOperation: op, rightComparator: { valueType: 'constantValueType', value } });
const is = (prop, value) => C(prop, 'equal', value), not = (prop, value) => C(prop, 'notEqual', value);
const fired = (trigger) => ({ leftComparator: { viewModelPropertyId: P[trigger] } });
const HERO = is('variant', 'hero'), SIDEBAR = is('variant', 'sidebar'), MOVING = is('reducedMotion', false), CALM = is('reducedMotion', true);

// ---- transition options ----
const EXIT = { flags: 4 | 8, exit: 100 };            // leave when the animation has played through
const mix = (ms, extra = {}) => ({ ms, ...extra });

// layer: { states: {stateName: animationName}, entry, transitions: [[from, to, [conditions], opts]] }  ('*' = Any State)
const LAYERS = {
  status: {
    states: { idle: 'idle', focused: 'focused', thinking: 'thinking', responding: 'responding', success: 'success', error: 'error', still: 'still', sb_idle: 'sb_idle', sb_thinking: 'sb_thinking', sb_responding: 'sb_responding' },
    entry: 'idle',
    transitions: [
      ['*', 'still', [CALM], mix(250)],
      ['*', 'thinking', [is('status', 'thinking'), HERO, MOVING], mix(380)],
      ['*', 'responding', [is('status', 'responding'), HERO, MOVING], mix(320)],
      ['*', 'focused', [is('status', 'focused'), HERO, MOVING], mix(380)],
      ['*', 'success', [is('status', 'success'), HERO, MOVING], mix(300)],
      ['*', 'error', [is('status', 'error'), HERO, MOVING], mix(380)],
      ['*', 'idle', [is('status', 'idle'), HERO, MOVING], mix(450)],
      ['*', 'sb_thinking', [is('status', 'thinking'), SIDEBAR, MOVING], mix(350)],
      ['*', 'sb_responding', [is('status', 'responding'), SIDEBAR, MOVING], mix(300)],
      ['*', 'sb_idle', [not('status', 'thinking'), not('status', 'responding'), SIDEBAR, MOVING], mix(400)],
    ],
  },
  attention: {
    states: { attn_rest: 'attn_rest', attn_hover: 'attn_hover' },
    entry: 'attn_rest',
    transitions: [
      // the application state outranks decoration: no hover perk while thinking or responding
      ['attn_rest', 'attn_hover', [is('hovered', true), MOVING, not('status', 'thinking'), not('status', 'responding')], mix(60)],
      ['attn_hover', 'attn_rest', [is('hovered', false)], mix(240)],
      ['attn_hover', 'attn_rest', [is('status', 'thinking')], mix(240)],
      ['attn_hover', 'attn_rest', [is('status', 'responding')], mix(240)],
      ['attn_hover', 'attn_rest', [CALM], mix(120)],
    ],
  },
  reactions: {
    states: { react_rest: 'react_rest', greet: 'greet', tap: 'tap', press_in: 'press_in', press_out: 'press_out', celebrate: 'celebrate', sb_celebrate: 'sb_celebrate', err_gesture: 'err_gesture', ok_wait: 'react_rest', err_wait: 'react_rest' },
    entry: 'react_rest',
    transitions: [
      // order = priority. A failure never celebrates; a click never celebrates.
      ['react_rest', 'err_gesture', [is('status', 'error'), MOVING], mix(80)],
      ['react_rest', 'celebrate', [is('status', 'success'), HERO, MOVING], mix(60)],
      ['react_rest', 'sb_celebrate', [is('status', 'success'), SIDEBAR, MOVING], mix(60)],
      ['react_rest', 'greet', [fired('greet'), HERO, MOVING], mix(40)],
      ['react_rest', 'celebrate', [fired('celebrate'), not('status', 'error'), HERO, MOVING], mix(60)],
      ['react_rest', 'sb_celebrate', [fired('celebrate'), not('status', 'error'), SIDEBAR, MOVING], mix(60)],
      ['react_rest', 'press_in', [is('pressed', true), MOVING], mix(30)],
      ['react_rest', 'tap', [fired('tap'), MOVING], mix(30)],
      // one-shots return on their own; a second click while one plays is ignored instead of queued
      ['greet', 'react_rest', [], mix(120, EXIT)],
      ['tap', 'react_rest', [], mix(100, EXIT)],
      ['press_in', 'press_out', [is('pressed', false)], mix(40)],
      ['press_out', 'react_rest', [], mix(100, EXIT)],
      ['celebrate', 'ok_wait', [], mix(120, EXIT)],
      ['sb_celebrate', 'ok_wait', [], mix(120, EXIT)],
      ['err_gesture', 'err_wait', [], mix(120, EXIT)],
      // the result of the request may interrupt a decorative reaction
      ['greet', 'err_gesture', [is('status', 'error')], mix(140)], ['tap', 'err_gesture', [is('status', 'error')], mix(120)], ['press_out', 'err_gesture', [is('status', 'error')], mix(120)],
      ['greet', 'celebrate', [is('status', 'success'), HERO], mix(140)], ['tap', 'celebrate', [is('status', 'success'), HERO], mix(120)], ['press_out', 'celebrate', [is('status', 'success'), HERO], mix(120)],
      ['tap', 'sb_celebrate', [is('status', 'success'), SIDEBAR], mix(120)], ['press_out', 'sb_celebrate', [is('status', 'success'), SIDEBAR], mix(120)],
      // a celebration stops at once if the request turns out to have failed, and vice versa
      ['celebrate', 'err_gesture', [is('status', 'error')], mix(160)], ['sb_celebrate', 'err_gesture', [is('status', 'error')], mix(160)],
      // hold until the application leaves success / error, so the one-shot never replays by itself
      ['ok_wait', 'react_rest', [not('status', 'success')], mix(0)],
      ['ok_wait', 'err_gesture', [is('status', 'error'), MOVING], mix(80)],
      ['err_wait', 'react_rest', [not('status', 'error')], mix(0)],
      ['*', 'react_rest', [CALM], mix(150)],
    ],
  },
  blink: {
    states: { blink_auto: 'blink_auto', sb_blink_auto: 'sb_blink_auto', blink_once: 'blink_once', blink_slow: 'blink_slow', blink_err: 'blink_auto', blink_rest: 'blink_rest' },
    entry: 'blink_auto',
    transitions: [
      ['*', 'blink_rest', [CALM], mix(80)],
      ['blink_rest', 'blink_auto', [MOVING], mix(0)],
      ['blink_auto', 'sb_blink_auto', [SIDEBAR], mix(0)],
      ['sb_blink_auto', 'blink_auto', [HERO], mix(0)],
      ['blink_auto', 'blink_slow', [is('status', 'error')], mix(60)], ['sb_blink_auto', 'blink_slow', [is('status', 'error')], mix(60)],
      ['blink_slow', 'blink_err', [], mix(60, EXIT)],
      ['blink_err', 'blink_auto', [not('status', 'error')], mix(0)],
      ['blink_auto', 'blink_once', [fired('blink')], mix(20)], ['blink_auto', 'blink_once', [fired('tap')], mix(20)],
      ['sb_blink_auto', 'blink_once', [fired('blink')], mix(20)], ['sb_blink_auto', 'blink_once', [fired('tap')], mix(20)],
      ['blink_err', 'blink_once', [fired('blink')], mix(20)],
      ['blink_once', 'blink_auto', [], mix(40, EXIT)],
    ],
  },
};

if (process.argv.includes('--print')) { console.log(JSON.stringify(await cmd('animation_editor', 'queryStateMachine'), null, 1).slice(0, 6000)); process.exit(0); }
if (ids.stateMachine?.built) throw new Error('state machine already built (rive/ids.json). Delete its layers in the editor before rebuilding.');

const q0 = await cmd('animation_editor', 'queryStateMachine');
await call('rename_objects', { renames: [{ id: SM, name: 'Mascot' }] }, { allowError: true });
await call('set_property_values', { propertyValues: { [SM]: { 55: 'Mascot' } } }, { allowError: true });
ids.stateMachine = { id: SM, name: 'Mascot', layers: {} }; save();

const layerOf = async (layerId) => await cmd('animation_editor', 'queryStateMachineLayer', { layerId });
let first = true;
for (const [layerName, L] of Object.entries(LAYERS)) {
  let layerId;
  if (first) { layerId = q0.layers[0].layerId; await call('set_property_values', { propertyValues: { [layerId]: { 138: layerName } } }); first = false; }
  else {
    const before = new Set((await cmd('animation_editor', 'queryStateMachine')).layers.map((l) => l.layerId));
    await cmd('animation_editor', 'createStateMachineLayers', { stateMachineId: SM, layers: [{ name: layerName, states: [] }] });
    layerId = (await cmd('animation_editor', 'queryStateMachine')).layers.map((l) => l.layerId).find((i) => !before.has(i));
  }
  if (!layerId) throw new Error('no layer for ' + layerName);
  let lq = await layerOf(layerId); lq = lq.layer ?? lq;
  // states: reuse the default animation state for the first one of the default layer, create the rest
  const stateIds = {}; const names = Object.keys(L.states);
  const existing = (lq.states ?? []).filter((s) => s.type === 'animation');
  const toCreate = [];
  names.forEach((n, i) => { if (existing[i]) stateIds[n] = existing[i].id; else toCreate.push(n); });
  if (toCreate.length) {
    const had = new Set((lq.states ?? []).map((s) => s.id));
    await cmd('animation_editor', 'createStates', { layerId, states: toCreate.map((n, i) => ({ name: n, linearAnimationName: L.states[n], x: 260 + (i % 4) * 220, y: 80 + Math.floor(i / 4) * 110 })) });
    let l2 = await layerOf(layerId); l2 = l2.layer ?? l2;
    const fresh = l2.states.filter((s) => !had.has(s.id) && s.type === 'animation');
    if (fresh.length !== toCreate.length) throw new Error(`state count mismatch in ${layerName}: ${fresh.length} vs ${toCreate.length}`);
    // match by animation name first, then by creation order for states sharing an animation
    const pool = [...fresh];
    for (const n of toCreate) { const k = pool.findIndex((s) => s.animationName === L.states[n]); if (k < 0) throw new Error('state not found for ' + n); stateIds[n] = pool[k].id; pool.splice(k, 1); }
    lq = l2;
  }
  // every state gets its animation and a readable name
  const sv = {}; for (const n of names) sv[stateIds[n]] = { 149: ids.animations[L.states[n]].id, 944: n };
  await call('set_property_values', { propertyValues: sv });
  const special = { '*': lq.anyStateId, __entry: lq.entryStateId };
  const idFor = (n) => special[n] ?? stateIds[n];
  // entry transition
  const known = new Set((lq.transitions ?? []).map((t) => t.id));
  const entryExisting = (lq.transitions ?? []).find((t) => t.fromStateId === lq.entryStateId);
  if (entryExisting) await call('set_property_values', { propertyValues: { [entryExisting.id]: { 151: stateIds[L.entry] } } });
  else { await cmd('animation_editor', 'createTransitions', { states: [{ id: lq.entryStateId, transitions: [{ to: stateIds[L.entry] }] }] }); for (const t of ((await layerOf(layerId)).layer ?? (await layerOf(layerId))).transitions) known.add(t.id); }
  // transitions, one at a time so each id is known
  const made = [];
  for (const [from, to, conditions, opts] of L.transitions) {
    await cmd('animation_editor', 'createTransitions', { states: [{ id: idFor(from), transitions: [{ to: idFor(to) }] }] });
    let l3 = await layerOf(layerId); l3 = l3.layer ?? l3;
    const t = l3.transitions.find((x) => !known.has(x.id));
    if (!t) throw new Error(`transition not created: ${layerName} ${from}->${to}`);
    known.add(t.id);
    await call('set_property_values', { propertyValues: { [t.id]: { 158: opts.ms ?? 0, 152: opts.flags ?? 0, 160: opts.exit ?? 0 } } });
    if (conditions.length) { const r = await cmd('animation_editor', 'createConditions', { transitions: [{ id: t.id, conditions }] }, { allowError: true }); if (r.isError || r.success === false) throw new Error(`conditions failed ${layerName} ${from}->${to}: ${JSON.stringify(r).slice(0, 400)}`); }
    made.push({ id: t.id, from, to });
  }
  ids.stateMachine.layers[layerName] = { id: layerId, states: stateIds, transitions: made }; save();
  console.log(layerName, 'states', names.length, 'transitions', made.length);
}
ids.stateMachine.built = true; save();
console.log('done');

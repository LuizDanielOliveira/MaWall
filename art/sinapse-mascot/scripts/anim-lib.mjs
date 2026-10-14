// Animation authoring helpers: channels are plain functions of the frame number (60 fps),
// fitted to as few cubic keyframes as the tolerance allows, then written through the Rive editor MCP.
// The lobes are not hand-keyed: they are simulated as damped springs driven by what the body does
// (see `withLobes`), so follow-through and overlap come out of the motion itself.
import { readFileSync } from 'node:fs';
import { call, cmd } from './rive-client.mjs';

export const FPS = 60;
export const TAU = Math.PI * 2;
export const ids = JSON.parse(readFileSync('rive/ids.json', 'utf8'));

// short channel names -> rig objects
export const OBJ = {
  pose: 'pose', sb: 'spine_base', sm: 'spine_mid', st: 'spine_top',
  bigA: 'lobeBig_a', bigB: 'lobeBig_b', smA: 'lobeSmall_a', smB: 'lobeSmall_b',
  face: 'face_state', eyeL: 'eyeL_state', eyeR: 'eyeR_state',
  react: 'react', bigR: 'lobeBig_react', bigW: 'lobeBig_tip', smR: 'lobeSmall_react', smW: 'lobeSmall_tip',
  faceR: 'face_react', eyeLr: 'eyeL_look', eyeRr: 'eyeR_look',
  root: 'root', bigT: 'lobeBig_attn', smT: 'lobeSmall_attn', faceT: 'face_attn',
  blinkL: 'eyeL_blink', blinkR: 'eyeR_blink',
};
const PROP_KEY = (kind, p) => ({ r: 15, sx: 16, sy: 17, o: 18, x: kind === 'bone' ? 90 : 13, y: kind === 'bone' ? 91 : 14 })[p];
// Fit tolerance. At the hero size one artboard unit is ~0.23 px, so these stay well under a quarter pixel.
const TOL = { r: 0.22, sx: 0.14, sy: 0.14, x: 0.28, y: 0.28, o: 1.2 };
const eye = (n) => ['x', 'y', 'r', 'sx', 'sy'].map((p) => `${n}.${p}`);
const each = (names, props) => names.flatMap((n) => props.map((p) => `${n}.${p}`));
// props: the vector stickers around him (scripts/b30-props.mjs). Channel names are the prop names themselves.
const STATUS_PROPS = [
  ...each(['thought', 'speech'], ['o', 'x', 'y', 'sx', 'sy']), ...each(['tb1', 'tb2'], ['o', 'x', 'y', 'sx', 'sy']), ...each(['dot1', 'dot2', 'dot3'], ['y']), ...each(['ln1', 'ln2', 'ln3'], ['sx']),
  ...each(['glass'], ['o', 'x', 'y', 'r', 'sx', 'sy']), ...each(['arc1', 'arc2', 'arc3'], ['o']), ...each(['z1', 'z2', 'z3'], ['o', 'x', 'y', 'sx', 'sy']),
  ...each(['S1', 'S2', 'S3', 'S4'], ['o', 'r', 'sx', 'sy']), ...each(['sweat'], ['o', 'y', 'sx', 'sy']), ...each(['ticks'], ['o', 'sx', 'sy']),
];
const REACTION_PROPS = [
  ...each(Array.from({ length: 12 }, (_, i) => `C${i + 1}`), ['o', 'x', 'y', 'r']), ...each(['R1', 'R2', 'R3'], ['o', 'r', 'sx', 'sy']),
  ...each(['bang'], ['o', 'y', 'r', 'sx', 'sy']), ...each(['puffL', 'puffR', 'hi'], ['o', 'sx', 'sy']),
];

// every animation of a layer keys the whole set, so a state change never leaves a stale value behind
export const LAYER_CHANNELS = {
  status: ['pose.x', 'pose.y', 'pose.r', 'pose.sx', 'pose.sy', 'sb.r', 'sb.sx', 'sb.sy', 'sm.r', 'sm.sx', 'sm.sy', 'st.r', 'st.sx', 'st.sy',
    'bigA.r', 'bigB.r', 'smA.r', 'smB.r', 'face.x', 'face.y', 'face.r', ...eye('eyeL'), ...eye('eyeR'), ...STATUS_PROPS],
  attention: ['root.sx', 'root.sy', 'bigT.r', 'smT.r', 'faceT.y', 'faceT.sx', 'faceT.sy'],
  reactions: ['react.x', 'react.y', 'react.r', 'react.sx', 'react.sy', 'bigR.r', 'bigW.r', 'smR.r', 'smW.r', 'faceR.x', 'faceR.y', 'faceR.r', ...eye('eyeLr'), ...eye('eyeRr'), ...REACTION_PROPS],
  blink: ['blinkL.sx', 'blinkL.sy', 'blinkR.sx', 'blinkR.sy'],
};
export const restOf = (ch) => (ch.endsWith('.sx') || ch.endsWith('.sy') ? 100 : 0); // props rest hidden: opacity 0

// ---------- shaping functions ----------
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const ss = (a, b, t) => { const u = clamp01((t - a) / (b - a)); return u * u * (3 - 2 * u); };
export const sin = (t, period, phase = 0) => Math.sin((TAU * (t - phase)) / period);
/** 0 -> 1 -> 0 plateau: rises over `rise` frames from t0, falls over `fall` frames ending at t1 */
export const bump = (t, t0, t1, rise, fall = rise) => ss(t0, t0 + rise, t) * (1 - ss(t1 - fall, t1, t));
const EASE = {
  lin: (u) => u, io: (u) => u * u * (3 - 2 * u), in: (u) => u * u, out: (u) => 1 - (1 - u) * (1 - u),
  in3: (u) => u * u * u, out3: (u) => 1 - (1 - u) ** 3, hold: () => 0,
  // passes the target and comes back: the snap of something alive
  back: (u) => { const c = 1.9; return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2; },
};
/** piecewise curve from [frame, value, easeToNext] points; holds the first/last value outside */
export const kf = (pts) => (t) => {
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 0; i < pts.length - 1; i++) {
    const [a, va, e = 'io'] = pts[i], [b, vb] = pts[i + 1];
    if (t <= b) return va + (vb - va) * EASE[e]((t - a) / (b - a));
  }
  return pts[pts.length - 1][1];
};
/** damped wobble starting at t0 (0 before it): amp * e^(-dt/decay) * sin(2pi dt/period) */
export const wobble = (t, t0, amp, period, decay) => (t < t0 ? 0 : amp * Math.exp(-(t - t0) / decay) * Math.sin((TAU * (t - t0)) / period));
/** same, starting at its peak (cosine): what a body does right after an impact */
export const ring = (t, t0, amp, period, decay) => (t < t0 ? 0 : amp * Math.exp(-(t - t0) / decay) * Math.cos((TAU * (t - t0)) / period));
/** periodic accent: quick rise (attack frames) then a soft fall for the rest of the period */
export const beat = (t, period, attack, phase = 0) => { const u = (((t - phase) % period) + period) % period; return u < attack ? EASE.out(u / attack) : 0.5 * (1 + Math.cos((Math.PI * (u - attack)) / (period - attack))); };
/** eyes do not glide, they jump: [[frame, value]...] reached in `dur` frames each, held in between */
export const dart = (pts, dur = 5) => kf(pts.flatMap(([t, v], i) => (i === 0 ? [[t, v, 'hold']] : [[t - dur, pts[i - 1][1], 'out3'], [t, v, 'hold']])));
/** a blink written into a state loop: 0 open .. 1 closed, ~170 ms */
export const lid = (t, t0) => kf([[t0, 0, 'in'], [t0 + 3, 1, 'lin'], [t0 + 5, 1, 'out'], [t0 + 10, 0]])(t);
export const lids = (t, ...at) => at.reduce((m, t0) => Math.max(m, lid(t, t0)), 0);

// ---------- lobe physics ----------
const P = ids.points;
const G = P.GROUND;
const deg = Math.PI / 180;
const mat = (a, b, c, d, e, f) => [a, b, c, d, e, f]; // x' = a x + c y + e ; y' = b x + d y + f
const mul = (m, n) => mat(m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]);
const T = (x, y) => mat(1, 0, 0, 1, x, y), R = (d) => mat(Math.cos(d * deg), Math.sin(d * deg), -Math.sin(d * deg), Math.cos(d * deg), 0, 0), S = (x, y) => mat(x / 100, 0, 0, y / 100, 0, 0);
const REST = { sb: ids.rest.spine_base, sm: ids.rest.spine_mid, st: ids.rest.spine_top };
const STEM_REST = [P.P3[0] - G[0], P.P3[1] - G[1]];
/** where the stem (the root of both lobes) is, and how the body is turned, for one layer's channels */
function stemOf(layer, get, t) {
  if (layer === 'status') {
    let m = mul(T(G[0] + get('pose.x', t), G[1] + get('pose.y', t)), mul(R(get('pose.r', t)), S(get('pose.sx', t), get('pose.sy', t))));
    m = mul(m, mul(R(REST.sb.r + get('sb.r', t)), S(get('sb.sx', t), get('sb.sy', t))));
    m = mul(m, mul(T(REST.sm.x, 0), mul(R(REST.sm.r + get('sm.r', t)), S(get('sm.sx', t), get('sm.sy', t)))));
    m = mul(m, mul(T(REST.st.x, 0), mul(R(REST.st.r + get('st.r', t)), S(get('st.sx', t), get('st.sy', t)))));
    m = mul(m, T(REST.st.length, 0));
    return { x: m[4], y: m[5], phi: get('pose.r', t) + get('sb.r', t) + get('sm.r', t) + get('st.r', t) };
  }
  const m = mul(T(G[0] + get('react.x', t), G[1] + get('react.y', t)), mul(R(get('react.r', t)), S(get('react.sx', t), get('react.sy', t))));
  return { x: m[0] * STEM_REST[0] + m[2] * STEM_REST[1] + m[4], y: m[1] * STEM_REST[0] + m[3] * STEM_REST[1] + m[5], phi: get('react.r', t) };
}
/** How far the top of the body has moved from rest, for props that float next to the head. */
export function headDrift(layer, def) {
  const { frames, loop, channels } = def; const looped = loop === 'loop';
  const get = (ch, t) => { const s = channels[ch]; return s === undefined ? restOf(ch) : typeof s === 'number' ? s : s(t); };
  const at = (t) => stemOf(layer, get, looped ? ((t % frames) + frames) % frames : Math.max(0, Math.min(frames, t)));
  const rest = { x: P.P3[0], y: P.P3[1] };
  return { x: (t) => at(t).x - rest.x, y: (t) => at(t).y - rest.y };
}
const hz = (f) => (TAU * f) / FPS;
const soft = (v, lim) => lim * Math.tanh(v / lim); // bends more and more reluctantly instead of hitting a wall
// `up`: +1 when a clockwise turn lifts the tip (big lobe, pointing left), -1 otherwise (small lobe, pointing right)
const LOBE = {
  big: { u: [-0.86, -0.5], up: 1, wa: hz(2.3), za: 0.36, wb: hz(1.8), zb: 0.3, lin: 0.26, rot: 0.7, tip: 1.2, couple: 0.5 },   // heavy, slow, long ring
  small: { u: [0.93, -0.37], up: -1, wa: hz(3.5), za: 0.36, wb: hz(2.9), zb: 0.3, lin: 0.46, rot: 0.65, tip: 1.25, couple: 0.55 }, // light, quick
};
const LOBE_CHANNELS = { status: { big: ['bigA.r', 'bigB.r'], small: ['smA.r', 'smB.r'] }, reactions: { big: ['bigR.r', 'bigW.r'], small: ['smR.r', 'smW.r'] } };

/**
 * Adds the lobe channels to a definition. `acting` holds what the lobes do on purpose, in degrees with
 * "tip up" positive for both: { big, bigTip, small, smallTip } (functions of the frame). Everything else
 * (lag, whip, ringing after a stop) is simulated from the body channels already in `channels`.
 */
export function withLobes(layer, def, acting = {}, tune = {}) {
  const { frames, loop, channels } = def;
  const get = (ch, t) => { const s = channels[ch]; return s === undefined ? restOf(ch) : typeof s === 'number' ? s : s(t); };
  const looped = loop === 'loop';
  const wrap = (t) => (looped ? ((t % frames) + frames) % frames : t);
  const stem = (t) => stemOf(layer, get, looped ? wrap(t) : Math.max(0, Math.min(frames, t)));
  const SUB = 4; const gain = tune.gain ?? 1;
  const out = {};
  for (const [name, L] of Object.entries(LOBE)) {
    const fn = (v) => (typeof v === 'function' ? v : () => v ?? 0);
    const actA = fn(acting[name]), actB = fn(acting[`${name}Tip`]);
    const act = (f, t) => f(looped ? wrap(t) : Math.max(0, Math.min(frames, t)));
    let a = 0, va = 0, b = 0, vb = 0; const A = new Float64Array(frames + 1), B = new Float64Array(frames + 1);
    const passes = looped ? 3 : 1; const lead = looped ? 0 : 0;
    for (let pass = 0; pass < passes; pass++) for (let f = lead; f <= frames; f++) {
      for (let s = 0; s < SUB; s++) {
        const t = f + s / SUB; const h = 0.5;
        const p0 = stem(t - h), p1 = stem(t), p2 = stem(t + h);
        const ax = (p2.x - 2 * p1.x + p0.x) / (h * h), ay = (p2.y - 2 * p1.y + p0.y) / (h * h), alpha = (p2.phi - 2 * p1.phi + p0.phi) / (h * h);
        // inertia: the lobe wants to stay where it was while its root is pushed around
        const torque = L.u[0] * -ay - L.u[1] * -ax;
        const force = gain * (L.lin * torque * L.up - L.rot * alpha * L.up);
        const accA = -L.wa * L.wa * a - 2 * L.za * L.wa * va + force;
        const baseAcc = accA + (act(actA, t + h) - 2 * act(actA, t) + act(actA, t - h)) / (h * h);
        const accB = -L.wb * L.wb * b - 2 * L.zb * L.wb * vb + force * L.tip - L.couple * baseAcc;
        va += accA / SUB; a += va / SUB; vb += accB / SUB; b += vb / SUB;
      }
      A[f] = soft(a, 24); B[f] = soft(b, 20);
    }
    if (!looped) { // a one-shot hands the lobes back at rest
      for (let f = 0; f <= frames; f++) { const k = 1 - ss(frames - 14, frames, f); A[f] *= k; B[f] *= k; }
    } else { A[frames] = A[0]; B[frames] = B[0]; }
    const sample = (arr) => (t) => { const tt = looped ? wrap(t) : Math.max(0, Math.min(frames, t)); const i = Math.min(frames - 1, Math.floor(tt)); return arr[i] + (arr[i + 1] - arr[i]) * (tt - i); };
    const [chA, chB] = LOBE_CHANNELS[layer][name]; const sA = sample(A), sB = sample(B);
    out[chA] = (t) => L.up * (sA(t) + act(actA, t));
    out[chB] = (t) => L.up * (sB(t) + act(actB, t));
  }
  return { ...def, channels: { ...channels, ...out } };
}

// ---------- curve fitting ----------
function fitChannel(f, T_, tol) {
  const v = new Float64Array(T_ + 1); for (let t = 0; t <= T_; t++) v[t] = f(t);
  // one-sided slopes: piecewise curves have corners exactly on their keys
  const H = 1e-4; const dR = (t) => (f(t + H) - f(t)) / H, dL = (t) => (f(t) - f(t - H)) / H;
  const knots = new Set([0, T_]);
  for (let t = 1; t < T_; t++) { const a = v[t] - v[t - 1], b = v[t + 1] - v[t]; if ((a > 0 && b <= 0) || (a < 0 && b >= 0) || (a === 0 && b !== 0) || (a !== 0 && b === 0)) knots.add(t); }
  let K = [...knots].sort((x, y) => x - y);
  if (K.length === 2 && Math.abs(v[T_] - v[0]) < 1e-9) return [{ frame: 0, value: v[0], interpolationType: 'linear' }]; // constant: one key holds it
  const seg = (a, b) => {
    const dv = v[b] - v[a]; const n = b - a;
    if (Math.abs(dv) < 1e-9) { let err = 0, at = a; for (let t = a + 1; t < b; t++) { const e = Math.abs(v[t] - v[a]); if (e > err) { err = e; at = t; } } return { lin: true, err, at }; }
    const y1 = Math.min(1, Math.max(0, (dR(a) * n) / dv / 3)), y2 = Math.min(1, Math.max(0, 1 - (dL(b) * n) / dv / 3));
    let err = 0, at = a;
    for (let t = a + 1; t < b; t++) { const s = (t - a) / n; const y = 3 * (1 - s) * (1 - s) * s * y1 + 3 * (1 - s) * s * s * y2 + s * s * s; const e = Math.abs(v[a] + dv * y - v[t]); if (e > err) { err = e; at = t; } }
    return { y1, y2, err, at };
  };
  for (let guard = 0; guard < 6000; guard++) {
    let worst = null;
    for (let i = 0; i < K.length - 1; i++) { if (K[i + 1] - K[i] < 2) continue; const s = seg(K[i], K[i + 1]); if (s.err > tol && (!worst || s.err > worst.err)) worst = s; }
    if (!worst) break;
    K.push(worst.at); K.sort((x, y) => x - y);
  }
  // drop keys that sit on a straight run between their neighbours (noise-level extrema)
  K = K.filter((t, i) => i === 0 || i === K.length - 1 || Math.abs(v[t] - v[K[i - 1]]) > tol * 0.25 || Math.abs(v[K[i + 1]] - v[t]) > tol * 0.25);
  return K.map((t, i) => {
    if (i === K.length - 1) return { frame: t, value: v[t], interpolationType: 'linear' };
    const s = seg(t, K[i + 1]);
    return s.lin ? { frame: t, value: v[t], interpolationType: 'linear' } : { frame: t, value: v[t], interpolationType: 'cubic', cubicParams: { x1: 1 / 3, y1: +s.y1.toFixed(3), x2: 2 / 3, y2: +s.y2.toFixed(3) } };
  });
}

/** Builds the keyframe list of one animation from {channel: fn | number}. */
export function buildKeys(layer, frames, channels) {
  const out = []; const stats = {};
  for (const ch of LAYER_CHANNELS[layer]) {
    const [short, prop] = ch.split('.'); const Robj = ids.rest[OBJ[short] ?? short]; if (!Robj) throw new Error('no rig object for ' + ch);
    const spec = channels[ch]; const base = prop === 'sx' || prop === 'sy' || prop === 'o' ? 0 : Robj[prop];
    const f = spec === undefined ? () => restOf(ch) : typeof spec === 'number' ? () => spec : spec;
    const keys = fitChannel(f, frames, TOL[prop]);
    stats[ch] = keys.length;
    for (const k of keys) out.push({ objectId: Robj.id, propertyKey: PROP_KEY(Robj.kind, prop), frame: k.frame, value: +(base + k.value).toFixed(3), interpolationType: k.interpolationType, ...(k.cubicParams ? { cubicParams: k.cubicParams } : {}) });
  }
  for (const ch of Object.keys(channels)) if (!LAYER_CHANNELS[layer].includes(ch)) throw new Error(`${ch} is not a channel of layer ${layer}`);
  return { keys: out, stats };
}

// ---------- editor I/O ----------
export async function listAnimations() { return (await cmd('animation_editor', 'listLinearAnimations')).linearAnimations; }
export async function ensureAnimation(name, frames, loop) {
  let a = (await listAnimations()).find((x) => x.name === name);
  if (!a) { await cmd('animation_editor', 'createLinearAnimations', { linearAnimations: [{ name, duration: frames / FPS }] }); a = (await listAnimations()).find((x) => x.name === name); }
  if (!a) throw new Error('animation not created: ' + name);
  await call('set_property_values', { propertyValues: { [a.id]: { 56: FPS, 57: frames, 59: { oneShot: 0, loop: 1, pingPong: 2 }[loop] } } });
  return a.id;
}
export async function clearKeys(animationId) {
  const q = await cmd('animation_editor', 'queryKeyFrames', { animationIds: [animationId] }, { allowError: true });
  const found = (q.keyframes?.[animationId] ?? []).map((k) => k.keyframeId);
  for (let i = 0; i < found.length; i += 400) await cmd('animation_editor', 'modifyKeyFrames', { animationId, delete: found.slice(i, i + 400) });
  return found.length;
}
export async function writeAnimation(name, layer, frames, loop, channels) {
  const id = await ensureAnimation(name, frames, loop);
  const removed = await clearKeys(id);
  const { keys, stats } = buildKeys(layer, frames, channels);
  for (let i = 0; i < keys.length; i += 300) await cmd('animation_editor', 'modifyKeyFrames', { animationId: id, add: keys.slice(i, i + 300) });
  return { id, keys: keys.length, removed, stats };
}

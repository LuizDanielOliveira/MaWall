// O ROTEIRO DO MASCOTE DA SINAPSE — every animation, as functions of the frame number (60 fps).
//
// Who he is: curious, quick, warm. A plush blob with two lobes on top. The big lobe is his hand and his
// mood (waves, points, droops, perks); the small one is an antenna (twitches when an idea lands, sweeps
// when he searches). No mouth: the eyes do the talking — they dart instead of gliding, squint when he is
// happy, lean together when he worries, widen when something catches him.
//
// Units: r/x/y are offsets from the rest pose (degrees / artboard units), sx/sy are absolute percent.
// Rotation > 0 is clockwise. Lobe *acting* is written "tip up positive" for both lobes; lag, whip and the
// ringing after a stop are simulated from the body motion (anim-lib `withLobes`), never keyed by hand.
import { kf, sin, ss, bump, wobble, ring, beat, dart, lid, lids, clamp01, withLobes, headDrift, TAU } from './anim-lib.mjs';

// ------------------------------------------------------------------ building blocks
const breath = (t, period = 225) => sin(t, period, period / 4);
const twitch = (t, t0, period = 22, decay = 11) => wobble(t, t0, 1, period, decay);
const volume = (dsy, k = 0.75) => (t) => 100 - dsy(t) * k; // squash wide, stretch thin

/** A hop with weight: crouch, push off, hang, land hard, wobble like a plush. Returns vertical offset and squash delta. */
function jump({ t0, ant = 9, air = 26, h = 70, squash = 14, stretch = 9, wob = 22, decay = 9 }) {
  const tOff = t0 + ant + 3, tLand = tOff + air, tHit = tLand + 4;
  const y = (t) => (t <= tOff || t >= tLand ? 0 : -4 * h * ((t - tOff) / air) * (1 - (t - tOff) / air));
  const pre = kf([[t0, 0, 'out'], [t0 + ant, -squash, 'in'], [tOff + 2, stretch, 'io'], [tOff + air * 0.5, stretch * 0.2, 'io'], [tLand - 2, stretch * 0.75, 'in'], [tHit, -squash * 1.15]]);
  const dsy = (t) => (t <= tHit ? pre(t) : ring(t, tHit, -squash * 1.15, wob, decay));
  return { y, dsy, tOff, tLand, tHit };
}

/** Both eyes from one description. `worry` > 0 leans the tops together (worried), < 0 apart (determined). */
function eyesOf(L, R, e) {
  const f = (k, d) => (typeof e[k] === 'function' ? e[k] : () => e[k] ?? d);
  const gx = f('gx', 0), gy = f('gy', 0), open = f('open', 100), wide = f('wide', 100), worry = f('worry', 0), closed = f('closed', 0), oL = f('openL', 100), oR = f('openR', 100);
  const sy = (o) => (t) => Math.max(7, (open(t) * o(t)) / 100) * (1 - 0.92 * clamp01(closed(t))) * (1 + 0.05 * Math.max(0, -closed(t)));
  const sx = (t) => wide(t) * (1 + 0.06 * clamp01(closed(t)));
  return {
    [`${L}.x`]: gx, [`${L}.y`]: gy, [`${L}.r`]: (t) => worry(t), [`${L}.sx`]: sx, [`${L}.sy`]: sy(oL),
    [`${R}.x`]: gx, [`${R}.y`]: gy, [`${R}.r`]: (t) => -worry(t), [`${R}.sx`]: sx, [`${R}.sy`]: sy(oR),
  };
}
const stateEyes = (e) => eyesOf('eyeL', 'eyeR', e);
const reactEyes = (e) => eyesOf('eyeLr', 'eyeRr', e);
const breathing = (amp = 1) => ({
  'sm.sx': (t) => 100 + 1.6 * amp * breath(t), 'sm.sy': (t) => 100 + 1.2 * amp * breath(t),
  'sb.sy': (t) => 100 + 0.8 * amp * breath(t - 8), 'st.sx': (t) => 100 + 0.6 * amp * breath(t - 16), 'st.sy': (t) => 100 + 0.5 * amp * breath(t - 16),
});

// ================================================================== STATUS (continuous)
// Amplitudes are sized for the real thing: at the hero size one artboard unit is about a quarter of a pixel,
// so a glance is 11 units, a tilt is 8 or 9 degrees and a squint takes a third off the eye. Anything smaller
// simply does not read.

// REPOUSO — 30 s. He breathes and shifts his weight; between the calm stretches, five small scenes:
// looks left and right, two happy little hops, checks his own big lobe, dozes off and shakes awake,
// leans in for a curious peek.
const WAKE = 1296; // the frame he startles awake in the idle loop
function idle() {
  const F = 1800;
  const sway = (t) => sin(t, 600);
  // 1. glance left, blink, glance right — the body turns a little after the eyes
  const gx1 = dart([[140, 0], [156, -11], [214, 11], [274, 0]]);
  const turn = kf([[150, 0, 'io'], [172, -1, 'io'], [208, -1, 'io'], [232, 1, 'io'], [268, 1, 'io'], [296, 0]]);
  // 2. two happy hops
  const h1 = jump({ t0: 470, ant: 7, air: 20, h: 36, squash: 11, stretch: 8, wob: 20, decay: 8 });
  const h2 = jump({ t0: 504, ant: 5, air: 16, h: 22, squash: 8, stretch: 6, wob: 20, decay: 8 });
  const smile = (t) => bump(t, 466, 570, 8, 22);
  // 3. checks his own big lobe
  const gx3 = dart([[750, 0], [766, -8], [884, 0]]), gy3 = dart([[750, 0], [766, -9], [884, 0]]);
  const flick = (t) => wobble(t, 792, 17, 18, 9) + wobble(t, 826, 13, 18, 9);
  const lookUp = (t) => bump(t, 756, 890, 12, 12);
  // 4. dozes off, nods, sleeps for a moment (slow breaths, zzz), shakes awake at WAKE
  const doze = (t) => ss(1020, 1160, t) * (1 - ss(WAKE, WAKE + 6, t));
  const asleep = (t) => ss(1140, 1176, t) * (1 - ss(WAKE - 2, WAKE + 2, t));
  const nod = (t) => bump(t, 1130, 1178, 30, 14) + 0.6 * asleep(t) * (0.5 + 0.5 * sin(t, 96, 1176));
  const pop = kf([[WAKE, 0, 'out'], [WAKE + 8, 1, 'io'], [WAKE + 28, 0]]);
  const shake = (t) => wobble(t, WAKE + 14, 8, 9, 14);
  const startled = (t) => bump(t, WAKE, WAKE + 46, 4, 28);
  // 5. curious peek
  const peek = (t) => bump(t, 1440, 1620, 22, 30);
  // posture adjustment before the loop closes
  const adjust = kf([[1700, 0, 'out'], [1710, -3.5, 'io'], [1724, 1.8, 'io'], [1740, -0.6, 'io'], [1756, 0]]);

  const dsy = (t) => h1.dsy(t) + h2.dsy(t) - 9 * doze(t) - 3.5 * nod(t) + 3.2 * asleep(t) * sin(t, 96, 1176) + 12 * pop(t) + 6 * peek(t) + 1.2 * sin(t, 40) * peek(t) + 2.5 * lookUp(t) + adjust(t);
  const gx = (t) => gx1(t) + gx3(t) + 8 * peek(t - 4);
  const gy = (t) => gy3(t) + 4 * doze(t) - 1.5 * peek(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.x': (t) => 6 * sway(t) + 8 * turn(t) + 16 * peek(t),
    'pose.y': (t) => h1.y(t) + h2.y(t) - 16 * pop(t),
    'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy),
    'pose.r': (t) => 1.5 * sway(t) + 3 * turn(t) + 9 * peek(t) + shake(t),
    'sb.r': (t) => 0.5 * sway(t - 10),
    'sm.r': (t) => 0.8 * sway(t - 22) + 2 * peek(t - 3) + 1.2 * turn(t - 4),
    'st.r': (t) => 1.2 * sway(t - 40) + 3 * peek(t - 6) + 2 * turn(t - 8) + 4 * nod(t) - 2 * lookUp(t),
    ...breathing(1.4),
    'face.x': (t) => 0.45 * gx(t - 3), 'face.y': (t) => 0.45 * gy(t - 3) + 0.6 * breath(t) - 1.5 * smile(t),
    ...stateEyes({ gx, gy,
      open: (t) => 100 - 60 * doze(t) - 12 * nod(t) + 24 * startled(t) + 16 * peek(t) - 22 * smile(t) + 8 * lookUp(t),
      wide: (t) => 100 + 8 * peek(t) + 10 * smile(t) + 10 * startled(t),
      closed: (t) => Math.max(lids(t, 206, 268, 886, WAKE + 84, 1544, 1766), asleep(t)) }),
  } }, {
    big: (t) => 2 * sin(t, 450, 60) + flick(t) - 20 * doze(t) + 8 * peek(t - 14) + 10 * smile(t),
    small: (t) => 2.5 * sin(t, 300, 40) + 13 * twitch(t, 154) + 13 * twitch(t, 212) - 18 * doze(t) + 18 * peek(t - 8) + 10 * smile(t),
  });
}

// FOCO — the person is typing. He leans over the field and reads along: the eyes run left to right on a
// line, jump back, blink, next line. Lobes up and attentive; big moves are held back.
function focused() {
  const F = 420;
  const line = (t) => { const u = ((t % 210) + 210) % 210; return kf([[0, -10, 'io'], [168, 10, 'out3'], [178, -10, 'hold'], [210, -10]])(u); };
  const nod = (t) => bump(t, 96, 128, 10) + bump(t, 306, 338, 10);
  const dsy = (t) => -6 - 2.5 * nod(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.x': 6, 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy), 'pose.r': (t) => 4 + 0.8 * sin(t, 210, 40),
    'sm.r': 1.5, 'st.r': (t) => 3 + 0.6 * sin(t, 420),
    ...breathing(0.8),
    'face.x': (t) => 0.4 * line(t - 3), 'face.y': 4,
    ...stateEyes({ gx: line, gy: (t) => 9 + 1.5 * ss(200, 214, t) * (1 - ss(410, 420, t)), open: 108, wide: 104, closed: (t) => lids(t, 170, 380) }),
  } }, {
    big: (t) => 12 + 1.2 * sin(t, 420), small: (t) => 14 + 12 * twitch(t, 178) + 12 * twitch(t, 388),
  }, { gain: 0.7 });
}

// PENSANDO — 15 s, three thoughts. "Hmm": leans, looks up, one eye narrows, the antenna searches.
// "Working it out": the eyes jump between points while the lobes see-saw and the body ticks.
// "Wait...": he goes still and narrows his eyes — the antenna fires twice, he pops up... no. A small shake
// of the head, and back to it.
function thinking() {
  const F = 900;
  const A = (t) => bump(t, 24, 306, 30, 26), B = (t) => bump(t, 316, 606, 26, 26), C = (t) => bump(t, 616, 770, 26, 6);
  const spark = (t) => bump(t, 764, 808, 5, 28);
  const nah = kf([[812, 0, 'io'], [822, -5, 'io'], [834, 5, 'io'], [846, -3, 'io'], [858, 0]]);
  const gxA = dart([[30, 0], [40, -10], [300, 0]]), gyA = dart([[30, 0], [40, -10], [300, 0]]);
  const gxB = dart([[316, 0], [326, -7], [370, 0], [414, 9], [458, 3], [502, -6], [546, 8], [604, 0]]);
  const gyB = dart([[316, 0], [326, -8], [370, -10], [414, -7], [458, -2], [502, -8], [546, -9], [604, 0]]);
  // the body ticks over with each new point he looks at
  const tick = kf([[316, 0, 'io'], [330, -1, 'hold'], [366, -1, 'back'], [376, -0.4, 'hold'], [410, -0.4, 'back'], [420, -1.1, 'hold'], [454, -1.1, 'back'], [464, -0.5, 'hold'], [498, -0.5, 'back'], [508, -1, 'hold'], [542, -1, 'back'], [552, -0.6, 'hold'], [596, -0.6, 'io'], [612, 0]]);
  const seesaw = (t) => sin(t, 100, 316);
  const dsy = (t) => 3 * A(t) - 7 * C(t) + 2.5 * sin(t, 30) * B(t) + 9 * kf([[764, 0, 'out3'], [772, 1, 'io'], [802, 0]])(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.x': (t) => 10 * A(t) + 14 * tick(t), 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy),
    'pose.r': (t) => 9 * A(t) + 12 * tick(t),
    'sm.r': (t) => 2 * A(t) + 1.5 * tick(t) + 1.5 * sin(t, 150) * A(t),
    'st.r': (t) => 4 * A(t - 8) + 3.5 * tick(t - 6) + 1.5 * C(t),
    ...breathing(0.8),
    'face.x': (t) => 0.45 * (gxA(t - 3) + gxB(t - 3)) + nah(t), 'face.y': (t) => 0.45 * (gyA(t - 3) + gyB(t - 3)) + 2.5 * C(t),
    ...stateEyes({ gx: (t) => gxA(t) + gxB(t), gy: (t) => gyA(t) + gyB(t) + 4 * C(t),
      open: (t) => 100 + 8 * A(t) - 50 * C(t) + 24 * spark(t), openR: (t) => 100 - 40 * A(t), wide: (t) => 100 + 10 * spark(t) + 6 * C(t),
      closed: (t) => lids(t, 310, 456, 610, 866) }),
  } }, {
    big: (t) => 18 * A(t) + 20 * seesaw(t) * B(t) - 12 * C(t) + 14 * bump(t, 776, 872, 12, 30),
    bigTip: (t) => 10 * A(t),
    small: (t) => 16 * sin(t, 70) * A(t) - 20 * seesaw(t) * B(t) - 12 * C(t) + 24 * twitch(t, 760) + 18 * twitch(t, 778),
    smallTip: (t) => 20 * sin(t, 70, 12) * A(t),
  });
}

// PESQUISANDO — 12 s. Looking outside for the answer: he stretches up like a periscope and sweeps the
// horizon, leaning into the look; the antenna turns like a radar, the big lobe points where he looks.
// A double take, a hop to see farther.
function searching() {
  const F = 720;
  const scan = (t) => sin(t, 240);
  const take = kf([[146, 0, 'out3'], [151, -7, 'hold'], [166, -7, 'out3'], [172, 0]]);
  const hop = jump({ t0: 468, ant: 7, air: 20, h: 36, squash: 10, stretch: 9, wob: 20, decay: 8 });
  const far = (t) => bump(t, 474, 512, 6, 10);
  const dsy = (t) => 8 + 1.5 * sin(t, 60) + hop.dsy(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.x': (t) => 20 * scan(t - 6), 'pose.y': hop.y, 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy),
    'pose.r': (t) => 9 * scan(t - 14), 'sm.r': (t) => 2 * scan(t - 8), 'st.r': (t) => 4 * scan(t - 22),
    ...breathing(0.5),
    'face.x': (t) => 5 * scan(t - 4), 'face.y': -2.5, 'face.r': (t) => 2 * scan(t - 5),
    ...stateEyes({ gx: (t) => 11 * scan(t) + take(t), gy: -2, open: (t) => 112 - 34 * bump(t, 150, 174, 4, 6) + 12 * far(t), wide: (t) => 106 + 6 * far(t), closed: (t) => lids(t, 58, 300, 538) }),
  } }, {
    big: (t) => 6 + 12 * scan(t - 10), bigTip: (t) => 6 * scan(t - 18), small: (t) => 24 * sin(t, 80), smallTip: (t) => 18 * sin(t, 80, 10),
  });
}

// RESPONDENDO — 8 s on a half-second beat, strong-weak-medium-weak. He talks with his whole body: bobs on
// the beat, steps from side to side, the big lobe gestures on the strong beats and the small one nods.
// Twice he narrows his eyes for emphasis; once he leans in.
function responding() {
  const F = 480; const AMP = [1, 0.45, 0.7, 0.45];
  const acc = (t, shift = 0) => { const u = (((t - shift) % F) + F) % F; return AMP[Math.floor(u / 30) % 4] * beat(u, 30, 7) - 0.3; };
  const strong = (t, shift = 0) => { const u = (((t - shift) % F) + F) % F; return (Math.floor(u / 30) % 4 === 0 ? 1 : 0) * beat(u, 30, 7); };
  const weak = (t, shift = 0) => { const u = (((t - shift) % F) + F) % F; return (Math.floor(u / 30) % 2 === 1 ? 1 : 0) * beat(u, 30, 7); };
  const leanIn = (t) => bump(t, 236, 318, 14, 20);
  const emph = (t) => bump(t, 90, 108, 3, 8) + bump(t, 330, 348, 3, 8);
  const dsy = (t) => 4.5 * acc(t) + 6 * leanIn(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.x': (t) => 10 * sin(t, 240, 6), 'pose.y': (t) => -9 * strong(t, 2), 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy),
    'pose.r': (t) => 6 * sin(t, 240), 'sm.r': (t) => 1.5 * sin(t, 240, 10), 'st.r': (t) => 2.5 * sin(t, 240, 20) + 2 * acc(t, 3),
    ...breathing(0.4),
    'face.x': (t) => 3 * sin(t, 240, 8), 'face.y': (t) => -2 * acc(t, 2) - 2.5 * leanIn(t),
    ...stateEyes({ gx: (t) => 3 * sin(t, 240, 6), open: (t) => 106 + 6 * acc(t, 1) - 40 * emph(t) + 16 * leanIn(t), wide: (t) => 102 + 8 * leanIn(t) + 8 * emph(t), closed: (t) => lids(t, 200, 430) }),
  } }, {
    big: (t) => 16 * strong(t, 2) + 5 * sin(t, 240, 30), bigTip: (t) => 10 * strong(t, 6), small: (t) => 12 * weak(t, 2) + 4 * sin(t, 240, 50),
  });
}

// SUCESSO (what he rests in while the app stays on "success") — a little victory dance: bouncing on the
// beat, swaying, lobes up; the eyes squeeze shut for an instant on every landing and halfway through he
// opens them wide, delighted.
function success() {
  const F = 480;
  const up = (t) => Math.abs(Math.sin((Math.PI * t) / 40));
  const sparkle = (t) => bump(t, 232, 280, 6, 8);
  const dsy = (t) => 4 * up(t) - 9 * (1 - up(t)) ** 4;
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.x': (t) => 8 * sin(t, 160, 6), 'pose.y': (t) => -16 * up(t) ** 0.9, 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy),
    'pose.r': (t) => 7 * sin(t, 160), 'st.r': (t) => 2.5 * sin(t, 160, 12),
    ...breathing(0.3),
    'face.y': -2, 'face.x': (t) => 2 * sin(t, 160, 8),
    ...stateEyes({ gy: -2, open: (t) => 104 - 40 * (1 - up(t)) ** 3 + 12 * sparkle(t), wide: (t) => 104 + 6 * (1 - up(t)) ** 3, closed: (t) => lids(t, 282) }),
  } }, { big: 12, small: 13 }, { gain: 0.8 });
}

// ERRO (what he rests in while the app stays on "error") — not panic: a tilt, soft worried eyes on the
// person, lobes low like ears. Every few seconds an encouraging nod, and for a moment the worry leaves
// his eyes and the lobes come up.
function error() {
  const F = 600;
  const nod = kf([[270, 0, 'io'], [282, -4, 'io'], [296, 4.5, 'io'], [316, 0]]);
  const brave = (t) => bump(t, 284, 380, 12, 36);
  const dsy = (t) => -5 + nod(t) + 2.5 * brave(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy), 'pose.r': (t) => -5 + 0.8 * sin(t, 600) + 3 * brave(t), 'pose.x': -4,
    'st.r': (t) => -2 + 1.5 * nod(t), ...breathing(1.1),
    'face.y': 2,
    ...stateEyes({ gy: 2, worry: (t) => 14 - 12 * brave(t), open: (t) => 86 + 12 * brave(t), closed: (t) => lids(t, 150, 420) }),
  } }, {
    big: (t) => -16 + 3 * sin(t, 300) + 14 * brave(t), small: (t) => -15 + 3 * sin(t, 300, 40) + 15 * brave(t),
  });
}
const still = () => ({ frames: 2, loop: 'loop', channels: {} }); // reduced motion: the neutral pose, nothing moves

// The sidebar icon is ~26 px: one pixel is ~27 artboard units, so everything here is exaggerated on
// purpose. Nothing leaves the icon box.
function sbIdle() {
  const F = 720;
  const hop = jump({ t0: 596, ant: 7, air: 18, h: 40, squash: 14, stretch: 9, wob: 20, decay: 8 });
  const gx = dart([[410, 0], [426, -8], [470, 8], [520, 0]]);
  const dsy = (t) => 4.5 * sin(t, 180, 45) + hop.dsy(t);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.y': hop.y, 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy, 0.7),
    ...stateEyes({ gx, closed: (t) => lids(t, 130, 474) }),
  } }, { big: (t) => 20 * wobble(t, 300, 1, 20, 12), small: (t) => 24 * twitch(t, 296) });
}
function sbThinking() {
  const F = 360;
  const dsy = (t) => 3 * sin(t, 90);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.r': (t) => 7 * sin(t, 360), 'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy),
    ...stateEyes({ gx: (t) => 6 * sin(t, 360, 20), gy: -7, closed: (t) => lids(t, 200) }),
  } }, { big: (t) => 20 * sin(t, 180), small: (t) => -20 * sin(t, 180) }, { gain: 0.6 });
}
function sbSearching() {
  const F = 360;
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.r': (t) => 9 * sin(t, 180), 'pose.sy': 104, 'pose.sx': 97,
    ...stateEyes({ gx: (t) => 9 * sin(t, 180), open: 108, closed: (t) => lids(t, 92, 272) }),
  } }, { big: (t) => 10 * sin(t, 180, 10), small: (t) => 26 * sin(t, 90) }, { gain: 0.6 });
}
function sbResponding() {
  const F = 240;
  const bt = (t, s = 0) => beat((((t - s) % F) + F) % F, 30, 7);
  const dsy = (t) => 7 * (bt(t) - 0.4);
  return withLobes('status', { frames: F, loop: 'loop', channels: {
    'pose.y': (t) => -14 * bt(t, 2) * (Math.floor(((((t - 2) % F) + F) % F) / 30) % 2 === 0 ? 1 : 0.4),
    'pose.sy': (t) => 100 + dsy(t), 'pose.sx': volume(dsy), 'pose.r': (t) => 6 * sin(t, 120),
    ...stateEyes({ closed: (t) => lids(t, 150) }),
  } }, { big: (t) => 16 * bt(t, 3), small: (t) => 14 * bt(t, 18) });
}

// ================================================================== REACTIONS (one-shots on their own nodes)
const reactRest = () => ({ frames: 2, loop: 'loop', channels: {} });

// SAUDAÇÃO — he notices the person ("oh!"), crouches, jumps for joy, lands like a plush, then waves hello
// with the big lobe, three times, smiling. Settles last.
function greet() {
  const F = 168;
  const notice = (t) => bump(t, 0, 12, 4, 5);
  const j = jump({ t0: 10, ant: 12, air: 32, h: 105, squash: 20, stretch: 12, wob: 24, decay: 9 });
  const wave = (t) => bump(t, 74, 142, 10, 16);
  const osc = (t, lag = 0) => sin(t, 22, 74 + lag);
  const dsy = (t) => 3 * notice(t) + j.dsy(t) + 3 * wave(t) * osc(t, 5);
  return withLobes('reactions', { frames: F, loop: 'oneShot', channels: {
    'react.y': j.y, 'react.sy': (t) => 100 + dsy(t), 'react.sx': volume(dsy),
    'react.r': (t) => 5 * bump(t, 27, 58, 10, 8) + 8 * wave(t), 'react.x': (t) => 10 * wave(t),
    'faceR.y': (t) => -3 * bump(t, 10, 24, 6, 4), 'faceR.x': (t) => 2 * wave(t),
    ...reactEyes({
      open: (t) => 100 + 16 * notice(t) + 9 * bump(t, 28, 58, 8, 6) - 30 * bump(t, 57, 74, 3, 11) - 12 * wave(t),
      wide: (t) => 100 + 8 * notice(t) + 8 * wave(t), closed: (t) => lid(t, 106) }),
  } }, {
    big: (t) => 10 * notice(t) + wave(t) * (16 + 22 * osc(t)), bigTip: (t) => 14 * wave(t) * osc(t, 6),
    small: (t) => 8 * notice(t) + wave(t) * (6 + 5 * osc(t, 11)),
  });
}

// TOQUE — squeezed like a plush: flattens, eyes shut tight, then springs back with a tiny hop and wobbles.
const tapDsy = kf([[0, 0, 'out3'], [5, -30, 'lin'], [9, -28, 'in'], [15, 13, 'io'], [21, 3, 'in'], [27, -7, 'out'], [34, 4, 'io'], [41, -2, 'io'], [48, 0.8, 'io'], [54, 0]]);
const tapY = (t) => (t <= 13 || t >= 25 ? 0 : -40 * ((t - 13) / 12) * (1 - (t - 13) / 12));
const tapR = kf([[0, 0, 'out'], [6, 2.5, 'io'], [16, -3, 'io'], [28, 1.5, 'io'], [42, 0]]);
function tap() {
  return withLobes('reactions', { frames: 54, loop: 'oneShot', channels: {
    'react.y': tapY, 'react.sy': (t) => 100 + tapDsy(t), 'react.sx': volume(tapDsy, 0.78), 'react.r': tapR,
    'faceR.y': (t) => 3 * bump(t, 0, 12, 4, 3),
    ...reactEyes({ open: (t) => 100 - 80 * bump(t, 0, 12, 4, 3) + 14 * bump(t, 13, 30, 3, 10), wide: (t) => 100 + 10 * bump(t, 0, 12, 4, 3) }),
  } });
}
function pressIn() { // held down: stays squeezed, eyes shut
  const dsy = kf([[0, 0, 'out3'], [6, -29, 'io'], [14, -28]]);
  return withLobes('reactions', { frames: 14, loop: 'oneShot', channels: {
    'react.sy': (t) => 100 + dsy(t), 'react.sx': volume(dsy, 0.78), 'react.r': kf([[0, 0, 'out'], [7, 2.5]]), 'faceR.y': kf([[0, 0, 'out'], [6, 3]]),
    ...reactEyes({ open: (t) => 100 - 80 * ss(0, 6, t), wide: (t) => 100 + 10 * ss(0, 6, t) }),
  } });
}
function pressOut() { // released: the second half of the tap
  const dsy = (t) => tapDsy(t + 9);
  return withLobes('reactions', { frames: 46, loop: 'oneShot', channels: {
    'react.y': (t) => tapY(t + 9), 'react.sy': (t) => 100 + dsy(t), 'react.sx': volume(dsy, 0.78), 'react.r': (t) => tapR(t + 9),
    'faceR.y': kf([[0, 3, 'io'], [6, 0]]),
    ...reactEyes({ open: (t) => 100 - 80 * (1 - ss(0, 5, t)) + 14 * bump(t, 4, 21, 3, 10), wide: (t) => 100 + 10 * (1 - ss(0, 5, t)) }),
  } });
}

// COMEMORAÇÃO — a deep crouch with a determined look, the biggest jump he has (lobes spread like a star,
// eyes smiling), a heavy plush landing, a hop to one side, a hop to the other, one last small one, and a
// proud puff before he settles.
function celebrate() {
  const F = 190;
  const j1 = jump({ t0: 0, ant: 14, air: 40, h: 150, squash: 24, stretch: 14, wob: 22, decay: 8 });
  const j2 = jump({ t0: 66, ant: 6, air: 20, h: 38, squash: 12, stretch: 8, wob: 20, decay: 7 });
  const j3 = jump({ t0: 98, ant: 5, air: 20, h: 34, squash: 12, stretch: 8, wob: 20, decay: 7 });
  const j4 = jump({ t0: 129, ant: 5, air: 16, h: 18, squash: 9, stretch: 6, wob: 20, decay: 7 });
  const puff = (t) => bump(t, 158, 186, 8, 14);
  const grit = (t) => bump(t, 0, 17, 5, 3), joy = (t) => bump(t, 20, 178, 8, 14), star = (t) => bump(t, 24, 55, 10, 8);
  const dsy = (t) => j1.dsy(t) + j2.dsy(t) + j3.dsy(t) + j4.dsy(t) + 6 * puff(t);
  return withLobes('reactions', { frames: F, loop: 'oneShot', channels: {
    'react.y': (t) => j1.y(t) + j2.y(t) + j3.y(t) + j4.y(t),
    'react.x': kf([[75, 0, 'io'], [95, 26, 'hold'], [106, 26, 'io'], [126, -24, 'hold'], [137, -24, 'io'], [153, 0]]),
    'react.sy': (t) => 100 + dsy(t), 'react.sx': volume(dsy),
    'react.r': kf([[17, 0, 'io'], [30, -7, 'io'], [46, 7, 'io'], [58, 0, 'io'], [75, 0, 'io'], [85, 8, 'io'], [96, 2, 'io'], [106, 0, 'io'], [116, -8, 'io'], [127, -2, 'io'], [137, 0, 'io'], [145, 4, 'io'], [154, 0]]),
    'faceR.y': (t) => -3 * bump(t, 2, 15, 5, 3),
    ...reactEyes({ gy: (t) => -2 * joy(t), worry: (t) => -12 * grit(t),
      open: (t) => 100 - 18 * grit(t) + 12 * star(t) - 32 * (bump(t, j1.tLand, j1.tHit + 12, 4, 10) + bump(t, j2.tLand, j2.tHit + 9, 4, 8) + bump(t, j3.tLand, j3.tHit + 9, 4, 8) + bump(t, j4.tLand, j4.tHit + 9, 4, 8)) - 22 * puff(t),
      wide: (t) => 100 + 7 * joy(t), closed: (t) => lid(t, 168) }),
  } }, {
    big: (t) => 20 * star(t) + 8 * bump(t, 70, 152, 8, 10) + 12 * puff(t), small: (t) => 22 * star(t) + 8 * bump(t, 70, 152, 8, 10) + 12 * puff(t),
  });
}
function sbCelebrate() { // sidebar: a hop that stays inside the icon, lobes spread, a wiggle
  const j = jump({ t0: 0, ant: 10, air: 22, h: 55, squash: 26, stretch: 14, wob: 20, decay: 8 });
  const joy = (t) => bump(t, 10, 72, 6, 12);
  return withLobes('reactions', { frames: 84, loop: 'oneShot', channels: {
    'react.y': j.y, 'react.sy': (t) => 100 + j.dsy(t), 'react.sx': volume(j.dsy), 'react.r': (t) => wobble(t, 40, 9, 16, 14),
    ...reactEyes({ open: (t) => 100 + 10 * bump(t, 12, 36, 6, 6) - 34 * bump(t, j.tLand, j.tHit + 12, 4, 10), wide: (t) => 100 + 8 * joy(t) }),
  } }, { big: (t) => 26 * bump(t, 12, 42, 6, 8), small: (t) => 26 * bump(t, 12, 42, 6, 8) });
}

// ERRO (the moment it happens) — a flinch: eyes wide, lobes flat like ears. Then a slow, small "no" with
// worried eyes, a breath out with the eyes almost shut, and he pulls himself together: a little lift, a
// steadier look, the lobes coming back up. "We'll sort it out."
function errGesture() {
  const F = 150;
  const dsy = kf([[0, 0, 'out3'], [5, -15, 'io'], [14, 3, 'io'], [26, -3, 'io'], [86, -5, 'io'], [106, -7.5, 'io'], [122, 3, 'io'], [136, -1, 'io'], [150, 0]]);
  const no = kf([[18, 0, 'io'], [28, -7.5, 'io'], [42, 7.5, 'io'], [56, -6, 'io'], [69, 4.5, 'io'], [80, -2, 'io'], [90, 0]]);
  const flat = kf([[0, 0, 'out3'], [5, -24, 'io'], [20, -15, 'io'], [100, -14, 'io'], [124, 5, 'io'], [150, 0]]);
  const fear = (t) => bump(t, 0, 17, 3, 9), worry = (t) => bump(t, 14, 114, 8, 14), steady = (t) => bump(t, 116, 150, 8, 18);
  return withLobes('reactions', { frames: F, loop: 'oneShot', channels: {
    'react.x': kf([[0, 0, 'out3'], [5, -6, 'io'], [20, 0]]),
    'react.sy': (t) => 100 + dsy(t), 'react.sx': volume(dsy, 0.7),
    'react.r': (t) => -0.32 * no(t - 2) + kf([[0, 0, 'io'], [10, -2.5, 'io'], [100, -2.5, 'io'], [124, 1.5, 'io'], [150, 0]])(t),
    'faceR.x': no, 'faceR.y': (t) => 1.5 * worry(t),
    ...reactEyes({ gy: (t) => 1.5 * worry(t), worry: (t) => 13 * worry(t) - 5 * steady(t), open: (t) => 100 + 20 * fear(t) - 12 * worry(t), wide: (t) => 100 + 10 * fear(t),
    }),
  } }, {
    big: flat, bigTip: (t) => -8 * bump(t, 0, 100, 5, 20), small: (t) => 1.1 * flat(t), smallTip: (t) => -8 * bump(t, 0, 100, 5, 20),
  });
}

// ================================================================== ATTENTION (hover)
const attnRest = () => ({ frames: 2, loop: 'loop', channels: {} });
function attnHover() { // the pointer comes close: he straightens up, lobes perk, eyes widen
  return { frames: 30, loop: 'oneShot', channels: {
    'root.sy': kf([[0, 100, 'out'], [9, 106.5, 'io'], [17, 103.4, 'io'], [30, 104.2]]),
    'root.sx': kf([[0, 100, 'out'], [9, 96.4, 'io'], [17, 98.2, 'io'], [30, 97.8]]),
    'bigT.r': kf([[0, 0, 'out'], [10, 11, 'io'], [20, 7, 'io'], [30, 8]]),
    'smT.r': kf([[0, 0, 'out'], [8, -14, 'io'], [17, -9, 'io'], [30, -10.5]]),
    'faceT.y': kf([[0, 0, 'out'], [9, -4, 'io'], [30, -3]]),
    'faceT.sx': kf([[0, 100, 'out'], [8, 109, 'io'], [18, 105.5, 'io'], [30, 106]]),
    'faceT.sy': kf([[0, 100, 'out'], [8, 109, 'io'], [18, 105.5, 'io'], [30, 106]]),
  } };
}

// ================================================================== BLINK
const blinkShape = (t0) => kf([[t0, 0, 'in'], [t0 + 3, 1, 'lin'], [t0 + 5, 1, 'out'], [t0 + 9, -0.9, 'io'], [t0 + 13, 0]]); // closes fast, opens a hair too far
const lidsOf = (closed) => ({
  'blinkL.sy': (t) => 100 - 92 * clamp01(closed(t)) + 5 * Math.max(0, -closed(t)), 'blinkL.sx': (t) => 100 + 6 * clamp01(closed(t)),
  'blinkR.sy': (t) => 100 - 92 * clamp01(closed(t - 1)) + 5 * Math.max(0, -closed(t - 1)), 'blinkR.sx': (t) => 100 + 6 * clamp01(closed(t - 1)),
});
const blinks = (...at) => { const fs = at.map(blinkShape); return (t) => fs.reduce((s, f) => s + f(t), 0); };
// gaps of 4.5 s, 4.7 s (double blink), 3.8 s and 6 s; the 19 s loop never lines up with the body loops
const blinkAuto = () => ({ frames: 1140, loop: 'loop', channels: lidsOf(blinks(150, 420, 700, 718, 930)) });
const sbBlinkAuto = () => ({ frames: 1500, loop: 'loop', channels: lidsOf(blinks(260, 790, 1210)) });
const blinkOnce = () => ({ frames: 16, loop: 'oneShot', channels: lidsOf(blinkShape(0)) });
const blinkSlow = () => ({ frames: 130, loop: 'oneShot', channels: lidsOf(kf([[0, 0, 'hold'], [92, 0, 'io'], [103, 1, 'lin'], [110, 1, 'io'], [128, 0]])) });
const blinkRest = () => ({ frames: 2, loop: 'loop', channels: {} });

// ================================================================== PROPS
// The stickers around him (scripts/b30-props.mjs). They say out loud what the body is already saying:
// a thought bubble while he thinks, a magnifier and radar waves while he searches, a speech bubble while
// he answers, zzz when he dozes, sparkles and confetti when it works, a "!" and a sweat drop when it
// does not. All of them rest at opacity 0; a state only switches on its own. In a loop a prop is simply
// "on" — the state transition fades it in and out.
const every = (t, period, phase = 0) => (((t - phase) % period) + period) % period;
const tw = (t, t0, dur = 44) => { const u = (t - t0) / dur; return u <= 0 || u >= 1 ? 0 : Math.sin(Math.PI * u); };
const sparkle = (name, env, spin = 70) => ({
  [`${name}.o`]: (t) => 100 * Math.min(1, 1.8 * env(t)), [`${name}.sx`]: (t) => 20 + 100 * env(t), [`${name}.sy`]: (t) => 20 + 100 * env(t), [`${name}.r`]: (t) => spin * env(t),
});
const puffs = (...at) => { // short lines kicked out at ground level on an impact
  const env = (t) => at.reduce((m, t0) => Math.max(m, t >= t0 && t <= t0 + 16 ? 1 - (t - t0) / 16 : 0), 0);
  const o = (t) => 100 * env(t) ** 0.7, s = (t) => (env(t) > 0 ? 110 + 130 * (1 - env(t)) : 110);
  return { 'puffL.o': o, 'puffL.sx': s, 'puffL.sy': s, 'puffR.o': o, 'puffR.sx': s, 'puffR.sy': s };
};
const rand = (i) => { const v = Math.sin(i * 12.9898) * 43758.5453; return v - Math.floor(v); };
/** Twelve pieces thrown up from behind him at frame t0, falling under gravity, spinning, fading. */
function confetti(t0) {
  const out = {};
  for (let i = 1; i <= 12; i++) {
    const a = ((205 + (i - 1) * (130 / 11) + 10 * (rand(i) - 0.5)) * Math.PI) / 180, v = 15 + 7 * rand(i + 20);
    const vx = v * Math.cos(a), vy = v * Math.sin(a), spin = (8 + 10 * rand(i + 40)) * (i % 2 ? 1 : -1);
    const tau = (t) => Math.max(0, t - t0);
    out[`C${i}.x`] = (t) => vx * tau(t) * (1 - 0.0035 * Math.min(tau(t), 120));
    out[`C${i}.y`] = (t) => vy * tau(t) + 0.21 * tau(t) * tau(t);
    out[`C${i}.r`] = (t) => spin * tau(t);
    out[`C${i}.o`] = (t) => (t < t0 ? 0 : 100 * ss(0, 4, tau(t)) * (1 - ss(58, 84, tau(t))));
  }
  return out;
}
const PROPS = {
  idle: () => { // zzz while he dozes, a twinkle on each happy landing, a start when he wakes or peeks
    const awake = (t) => 1 - ss(WAKE - 6, WAKE, t);
    const z = (name, starts) => {
      const u = (t) => { const s = starts.findLast((x) => x <= t); return s === undefined ? 2 : (t - s) / 74; };
      const live = (t) => (u(t) >= 1 ? 0 : Math.sin(Math.PI * u(t)) ** 0.7 * awake(t));
      return { [`${name}.o`]: (t) => 100 * live(t), [`${name}.y`]: (t) => -64 * Math.min(1, u(t)), [`${name}.x`]: (t) => 22 * Math.min(1, u(t)) + 6 * Math.sin(Math.PI * 3 * Math.min(1, u(t))),
        [`${name}.sx`]: (t) => 95 + 105 * Math.min(1, u(t)), [`${name}.sy`]: (t) => 95 + 105 * Math.min(1, u(t)) };
    };
    const start = (t) => tw(t, WAKE + 2, 30) + tw(t, 1458, 34);
    return { ...z('z1', [1168, 1264]), ...z('z2', [1200]), ...z('z3', [1232]),
      ...sparkle('S1', (t) => tw(t, 500, 40)), ...sparkle('S2', (t) => tw(t, 526, 40)),
      'ticks.o': (t) => 100 * Math.min(1, 2 * start(t)), 'ticks.sx': (t) => 90 + 90 * start(t), 'ticks.sy': (t) => 90 + 90 * start(t) };
  },
  focused: () => { const mark = (t) => tw(t, 176, 30) + tw(t, 386, 30); // a tick of attention at the end of each line he reads
    return { 'ticks.o': (t) => 100 * Math.min(1, 2 * mark(t)), 'ticks.sx': (t) => 90 + 80 * mark(t), 'ticks.sy': (t) => 90 + 80 * mark(t) }; },
  thinking: (d) => { // the thought bubble: two small ones lead up to it, the dots bounce; it shrinks on "wait...", swells on the spark, pops on "no"
    const size = kf([[58, 0, 'back'], [72, 128, 'hold'], [616, 128, 'io'], [640, 104, 'hold'], [764, 104, 'back'], [776, 150, 'io'], [800, 128, 'hold'], [824, 128, 'in'], [838, 0]]);
    const lead = (t0, end) => kf([[t0, 0, 'back'], [t0 + 10, 100, 'hold'], [end, 100, 'in'], [end + 10, 0]]);
    const still_ = (t) => bump(t, 616, 770, 26, 6);
    const dot = (i) => (t) => -9 * Math.max(0, Math.sin((2 * Math.PI * (t - 8 * i)) / 45)) ** 2 * (1 - still_(t));
    return { 'thought.o': (t) => 100 * bump(t, 58, 838, 6, 8), 'thought.sx': size, 'thought.sy': size, 'thought.x': (t) => 0.5 * d.x(t), 'thought.y': (t) => 0.5 * d.y(t) + 4 * sin(t, 90),
      'tb1.x': (t) => 0.5 * d.x(t), 'tb1.y': (t) => 0.5 * d.y(t) + 3 * sin(t, 90, 20), 'tb2.x': (t) => 0.5 * d.x(t), 'tb2.y': (t) => 0.5 * d.y(t) + 3.5 * sin(t, 90, 10),
      'tb1.o': (t) => 100 * bump(t, 36, 832, 5, 6), 'tb1.sx': lead(36, 818), 'tb1.sy': lead(36, 818), 'tb2.o': (t) => 100 * bump(t, 46, 836, 5, 6), 'tb2.sx': lead(46, 822), 'tb2.sy': lead(46, 822),
      'dot1.y': dot(0), 'dot2.y': dot(1), 'dot3.y': dot(2), ...sparkle('S2', (t) => tw(t, 762, 44)) };
  },
  searching: (d) => { // the magnifier goes where he looks, up and over his head; radar waves leave the antenna
    const s = (t) => sin(t - 8, 240), far = (t) => bump(t, 474, 512, 6, 10);
    const wave = (i) => (t) => 100 * tw(every(t, 40, 6 * i), 0, 26);
    // the arc clears the lobes at the top (y -110 over the head) and comes down beside him at the ends of the sweep
    return { 'glass.o': 100, 'glass.x': (t) => 352 * s(t), 'glass.y': (t) => -110 + 300 * s(t) ** 2 + 0.3 * d.y(t) - 14 * far(t), 'glass.r': (t) => 20 * s(t),
      'glass.sx': (t) => 150 + 6 * sin(t, 60), 'glass.sy': (t) => 150 + 6 * sin(t, 60), 'arc1.o': wave(0), 'arc2.o': wave(1), 'arc3.o': wave(2) };
  },
  responding: (d) => { // the speech bubble: three lines write themselves every bar, the bubble nods on the beat
    const bar = (a, b) => (t) => { const u = every(t, 120); return 100 * ss(a, b, u) * (1 - ss(108, 118, u)); };
    const nod = (t) => beat(every(t, 30), 30, 7), hit = (t) => beat(every(t, 120, 2), 120, 7);
    return { 'speech.o': 100, 'speech.x': (t) => 0.5 * d.x(t), 'speech.y': (t) => 0.5 * d.y(t) - 5 * nod(t), 'speech.sx': (t) => 126 + 5 * hit(t), 'speech.sy': (t) => 126 + 5 * hit(t),
      'ln1.sx': bar(4, 26), 'ln2.sx': bar(32, 54), 'ln3.sx': bar(60, 82) };
  },
  success: () => ({ ...sparkle('S1', (t) => tw(every(t, 120), 0, 56)), ...sparkle('S2', (t) => tw(every(t, 120, 30), 0, 56)), ...sparkle('S3', (t) => tw(every(t, 120, 60), 0, 56)), ...sparkle('S4', (t) => tw(every(t, 120, 90), 0, 56)) }),
  error: () => { // a sweat drop slides down his temple now and then
    const u = (t) => { const s = [70, 370].findLast((x) => x <= t); return s === undefined ? 2 : (t - s) / 70; };
    return { 'sweat.o': (t) => (u(t) >= 1 ? 0 : 100 * Math.sin(Math.PI * u(t)) ** 0.6), 'sweat.y': (t) => 60 * Math.min(1, u(t)) ** 1.4, 'sweat.sx': 185, 'sweat.sy': (t) => 185 + 30 * Math.min(1, u(t)) };
  },
  greet: () => { const wave = (t) => bump(t, 74, 142, 10, 16), osc = (t, lag = 0) => sin(t, 22, 74 + lag); // marks off the waving lobe, a puff where he lands
    return { 'hi.o': (t) => 100 * wave(t) * (0.35 + 0.65 * Math.abs(osc(t))), 'hi.sx': (t) => 185 + 30 * osc(t, 3), 'hi.sy': (t) => 185 + 30 * osc(t, 3), ...puffs(61), ...sparkle('R2', (t) => tw(t, 3, 26)) }; },
  tap: () => puffs(5),
  press_in: () => puffs(5),
  celebrate: () => ({ ...confetti(18), ...puffs(61, 99, 130, 157), ...sparkle('R1', (t) => tw(t, 28, 40) + tw(t, 100, 36)), ...sparkle('R2', (t) => tw(t, 38, 40) + tw(t, 128, 36)), ...sparkle('R3', (t) => tw(t, 46, 40)) }),
  err_gesture: () => { const pop = kf([[2, 0, 'back'], [11, 1, 'hold'], [44, 1, 'in'], [56, 0]]); // a "!" jumps out over his head
    return { 'bang.o': (t) => 100 * Math.min(1, 3 * pop(t)), 'bang.sx': (t) => 175 * pop(t), 'bang.sy': (t) => 175 * pop(t), 'bang.r': (t) => -12 + wobble(t, 4, 9, 12, 10), 'bang.y': (t) => -12 * bump(t, 2, 22, 6, 12) }; },
};
const dress = (name, layer, def) => () => { const base = def(); const p = PROPS[name]; return p ? { ...base, channels: { ...base.channels, ...p(headDrift(layer, base)) } } : base; };

const BODIES = {
  // name: [layer, definition]
  idle: ['status', idle], focused: ['status', focused], thinking: ['status', thinking], searching: ['status', searching], responding: ['status', responding],
  success: ['status', success], error: ['status', error], still: ['status', still],
  sb_idle: ['status', sbIdle], sb_thinking: ['status', sbThinking], sb_searching: ['status', sbSearching], sb_responding: ['status', sbResponding],
  attn_rest: ['attention', attnRest], attn_hover: ['attention', attnHover],
  react_rest: ['reactions', reactRest], greet: ['reactions', greet], tap: ['reactions', tap], press_in: ['reactions', pressIn], press_out: ['reactions', pressOut],
  celebrate: ['reactions', celebrate], err_gesture: ['reactions', errGesture], sb_celebrate: ['reactions', sbCelebrate],
  blink_auto: ['blink', blinkAuto], sb_blink_auto: ['blink', sbBlinkAuto], blink_once: ['blink', blinkOnce], blink_slow: ['blink', blinkSlow], blink_rest: ['blink', blinkRest],
};
export const ANIMATIONS = Object.fromEntries(Object.entries(BODIES).map(([name, [layer, def]]) => [name, [layer, dress(name, layer, def)]]));

import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { React, act, loadComponent, mount } from './test-support/component-harness.mjs';

const require = createRequire(import.meta.url), THREE = require('three');
const { createFiniteFrameDemand } = loadComponent('lib/finite-frame-demand.ts');
const pass = ({ children }) => children, noop = () => null;
function shared(sequence = 0) {
  return { flash: new Map(), coreFlash: { v: 0 }, demand: createFiniteFrameDemand(sequence),
    time: 0, delta: 0, gestureDelta: 0, generation: 0, visible: true, skipThroughSeq: sequence };
}
function universe(fiber, policy = () => ({ dpr: 1, isDocumentVisible: true, prefersReducedMotion: false })) {
  return loadComponent('pages/PlatformUniverse.tsx', {
    '@react-three/fiber': fiber,
    '@react-three/drei': { Grid: noop, Html: pass, Line: noop, Stars: noop },
    'lucide-react': { Brain: noop, Orbit: noop, Sparkles: noop, X: noop },
    'react-i18next': { useTranslation: () => ({ t: key => key }) },
    '../lib/immersive-performance': { useImmersiveRenderPolicy: policy },
  });
}
function frameRegistry() {
  const entries = new Set();
  return {
    useFrame(fn, priority = 0) {
      React.useEffect(() => { const entry = { fn, priority }; entries.add(entry); return () => entries.delete(entry); }, [fn, priority]);
    },
    tick: () => [...entries].sort((a, b) => a.priority - b.priority).forEach(entry => entry.fn({}, 0.016)),
  };
}
function dispatch(target, type, fields = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
  target.dispatchEvent(event);
}

test('req/s HUD ticks and fresh exit callbacks preserve the exact Canvas subtree; real seq updates it', async () => {
  let sceneRenders = 0, lastCanvas;
  const { default: Universe } = universe({ Canvas: props => { sceneRenders++; lastCanvas = props; return null; }, useFrame: noop, useThree: noop });
  const props = { tenants: [{ id: 'one', name: 'One' }], activityRef: { current: new Map() }, countRef: { current: new Map() },
    pulseBufRef: { current: [] }, pulse: 0, live: true, onExit: noop };
  const screen = await mount(Universe, props);
  try {
    assert.equal(lastCanvas.frameloop, 'demand');
    const initialRenders = sceneRenders, camera = lastCanvas.camera;
    for (const pulse of [2, 2, 0, 0]) await screen.render({ ...props, pulse, onExit: () => {} });
    assert.equal(sceneRenders, initialRenders);
    props.pulseBufRef.current.push({ seq: 1, tenantId: 'one', status: 200 });
    props.countRef.current.set('one', 1);
    await screen.render({ ...props, pulse: 1 });
    assert.equal(sceneRenders, initialRenders + 1);
    assert.equal(lastCanvas.camera, camera);
  } finally { await screen.unmount(); }
});

test('flight input survives callback changes, then releases movement and pointer capture on blur/cancel', async () => {
  const frames = frameRegistry(), state = shared(), canvas = document.createElement('canvas');
  document.body.append(canvas);
  const captures = new Set();
  canvas.setPointerCapture = id => captures.add(id);
  canvas.hasPointerCapture = id => captures.has(id);
  canvas.releasePointerCapture = id => captures.delete(id);
  const camera = new THREE.PerspectiveCamera(); camera.position.set(0, 14, 36);
  const nativeLookAt = camera.lookAt.bind(camera); let lookAtCalls = 0, invalidations = 0;
  camera.lookAt = (...args) => { lookAtCalls++; return nativeLookAt(...args); };
  // useThree returns the same renderer identity across React renders, as R3F does.
  const stableGl = { domElement: canvas };
  const stableInvalidate = () => invalidations++;
  const { FlyControls: Controls } = universe({ Canvas: noop, useFrame: frames.useFrame, useThree: () => ({ camera, gl: stableGl, invalidate: stableInvalidate }) });
  const screen = await mount(Controls, { shared: state, onExit: noop });
  try {
    state.gestureDelta = 0.016;
    dispatch(window, 'keydown', { code: 'KeyW' }); frames.tick();
    const moved = camera.position.clone();
    assert.notEqual(moved.z, 36);
    await screen.render({ shared: state, onExit: () => {} });
    assert.equal(lookAtCalls, 1);
    assert.deepEqual(camera.position, moved);
    dispatch(canvas, 'pointerdown', { pointerId: 7, clientX: 10, clientY: 10 });
    assert.ok(captures.has(7));
    dispatch(window, 'blur'); frames.tick();
    assert.equal(captures.size, 0);
    assert.deepEqual(camera.position, moved);
    assert.equal(state.demand.frame(100).continue, false);
    dispatch(window, 'keydown', { code: 'KeyD' });
    dispatch(canvas, 'pointerdown', { pointerId: 8, clientX: 10, clientY: 10 });
    dispatch(window, 'pointercancel', { pointerId: 8 }); frames.tick();
    assert.equal(captures.size, 0);
    assert.deepEqual(camera.position, moved);
    const before = invalidations;
    const input = document.createElement('input'); document.body.append(input);
    dispatch(input, 'keydown', { code: 'Space' }); input.remove();
    assert.equal(invalidations, before);
  } finally { await screen.unmount(); canvas.remove(); }
});

test('the frame driver settles, skips hidden news, and never replays it after visibility returns', async () => {
  const frames = frameRegistry(), state = shared(), canvas = document.createElement('canvas');
  let now = 0, observer, invalidations = 0, stops = 0;
  state.stopControls = () => stops++;
  const performanceDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'performance');
  const nativePerformance = globalThis.performance;
  const observerDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver');
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: new Proxy(nativePerformance, {
    get(target, key) {
      if (key === 'now') return () => now;
      const value = Reflect.get(target, key, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) });
  Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, value: class {
    constructor(fn) { observer = fn; } observe() {} disconnect() {}
  } });
  const gl = { domElement: canvas }, invalidate = () => invalidations++;
  const { UniverseFrameDriver } = universe({ Canvas: noop, useFrame: frames.useFrame, useThree: () => ({ gl, invalidate }) });
  const props = { shared: state, sequence: 0, documentVisible: true, reducedMotion: false };
  let screen;
  try {
    screen = await mount(UniverseFrameDriver, props);
    await act(() => observer([{ target: canvas, isIntersecting: true }]));
    now = 100; await screen.render({ ...props, sequence: 1 }); frames.tick();
    now = 116; frames.tick();
    assert.ok(state.delta > 0);
    now = 3100; const before = invalidations; frames.tick();
    assert.equal(invalidations, before);
    const stoppedTime = state.time;
    now = 13600; frames.tick(); assert.equal(state.time, stoppedTime);
    await act(() => observer([{ target: canvas, isIntersecting: false }]));
    assert.ok(stops > 0);
    await screen.render({ ...props, sequence: 2 });
    assert.equal(state.skipThroughSeq, 2);
    await act(() => observer([{ target: canvas, isIntersecting: true }]));
    frames.tick();
    assert.equal(state.time, stoppedTime);
    assert.equal(state.demand.frame(now).continue, false);
  } finally {
    if (screen) await screen.unmount();
    Object.defineProperty(globalThis, 'performance', performanceDescriptor);
    if (observerDescriptor) Object.defineProperty(globalThis, 'IntersectionObserver', observerDescriptor); else delete globalThis.IntersectionObserver;
  }
});

test('the real immersive policy observes Modo leve DPR changes without remounting its owner', async () => {
  const originalMatchMedia = window.matchMedia, dprDescriptor = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, value: 2 });
  document.documentElement.removeAttribute('data-ros-power');
  const { useImmersiveRenderPolicy } = loadComponent('lib/immersive-performance.ts');
  let mounts = 0;
  function Policy() {
    const policy = useImmersiveRenderPolicy();
    React.useEffect(() => { mounts++; }, []);
    return React.createElement('output', null, policy.dpr);
  }
  const screen = await mount(Policy);
  try {
    assert.equal(screen.element.textContent, '1.75');
    await act(async () => { document.documentElement.setAttribute('data-ros-power', 'lite'); await Promise.resolve(); });
    assert.equal(screen.element.textContent, '1');
    await act(async () => { document.documentElement.setAttribute('data-ros-power', 'full'); await Promise.resolve(); });
    assert.equal(screen.element.textContent, '1.75');
    assert.equal(mounts, 1);
  } finally {
    await screen.unmount(); window.matchMedia = originalMatchMedia;
    Object.defineProperty(window, 'devicePixelRatio', dprDescriptor);
    document.documentElement.removeAttribute('data-ros-power');
  }
});

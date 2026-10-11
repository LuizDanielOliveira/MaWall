import assert from 'node:assert/strict';
import test from 'node:test';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';


const here = dirname(fileURLToPath(import.meta.url));
const currentRoot = process.env.MAWALL_CV_BASE_ROOT || resolve(here, '..');
const sourceRoot = process.env.MAWALL_CV_SOURCE_ROOT || currentRoot;
const { React, act, deferred, flush, loadComponent, mount, waitFor } = await import(pathToFileURL(join(currentRoot, 'lib/test-support/component-harness.mjs')).href);
const helper = loadComponent(join(sourceRoot, 'lib/section-kept-root-observer.ts'));
// Each provider module receives the hooks module it pairs with: one context.
const resourceOwner = loadComponent(join(currentRoot, 'lib/section-resource-owner.tsx'));
const portals = loadComponent(join(currentRoot, 'lib/section-portals.tsx'));
const dependencies = {
  '../../lib/section-resource-owner': resourceOwner,
  '../../lib/section-resource-scope': loadComponent(join(currentRoot, 'lib/section-resource-scope.tsx'), { './section-resource-owner': resourceOwner }),
  '../../lib/section-portals': portals,
  '../../lib/section-portal-scope': loadComponent(join(currentRoot, 'lib/section-portal-scope.tsx'), { './section-portals': portals }),
  '../../lib/section-keep-alive': loadComponent(join(currentRoot, 'lib/section-keep-alive.js')),
};
function loadSwap(supported = true) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
  Object.defineProperty(globalThis, 'CSS', { configurable: true, value: { supports: () => supported } });
  try {
    return loadComponent(process.env.MAWALL_CV_SWAP_SOURCE || join(sourceRoot, 'components/layout/SectionSwap.tsx'), dependencies).SectionSwap;
  } finally {
    if (previous) Object.defineProperty(globalThis, 'CSS', previous); else delete globalThis.CSS;
  }
}
function guardedFrame() {
  const frame = document.createElement('div');
  frame.dataset.sectionKept = 'hidden'; frame.setAttribute('inert', ''); frame.setAttribute('aria-hidden', 'true');
  const root = document.createElement('section'); frame.append(root); document.body.append(frame);
  return { frame, root };
}
const hiddenMarker = node => node.style.setProperty('display', 'none', 'important');
function observeConstructor() {
  const Original = window.MutationObserver, instances = [];
  class TrackingObserver extends Original {
    constructor(callback) {
      super(records => { this.calls++; callback(records, this); });
      this.calls = 0; this.targets = new Map(); instances.push(this);
    }
    observe(target, options) { this.targets.set(target, options); return super.observe(target, options); }
    disconnect() { this.targets.clear(); return super.disconnect(); }
  }
  window.MutationObserver = TrackingObserver;
  return { instances, restore: () => { window.MutationObserver = Original; } };
}

test('only a connected frame carrying all three hidden guards permits root retention', async () => {
  for (const change of [x => x.frame.remove(), x => delete x.frame.dataset.sectionKept, x => x.frame.removeAttribute('inert'), x => x.frame.setAttribute('aria-hidden', 'false')]) {
    const x = guardedFrame(); const spy = observeConstructor(); let stop;
    try {
      hiddenMarker(x.root); change(x); helper.retainKeptSectionRoots(x.frame);
      stop = helper.observeKeptSectionRoots(x.frame); await flush();
      assert.equal(x.root.style.getPropertyPriority('display'), 'important');
      assert.equal(spy.instances.length, 0);
    } finally { stop?.(); x.frame.remove(); spy.restore(); }
  }
});

test('the native observer watches only direct child styles and preserves author/descendant/SVG styles', async () => {
  const { frame, root } = guardedFrame(); const spy = observeConstructor();
  const nested = document.createElement('p'), svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  root.append(nested); frame.append(svg); hiddenMarker(root); hiddenMarker(nested); hiddenMarker(svg);
  root.style.color = 'red';
  const stop = helper.observeKeptSectionRoots(frame);
  try {
    assert.equal(root.style.display, ''); assert.equal(root.style.color, 'red');
    assert.equal(nested.style.getPropertyPriority('display'), 'important');
    assert.equal(svg.style.getPropertyPriority('display'), 'important');
    assert.equal(spy.instances.length, 1);
    assert.deepEqual([...spy.instances[0].targets], [[frame, { childList: true }], [root, { attributes: true, attributeFilter: ['style'] }]]);
    root.style.display = 'none'; await flush(); assert.equal(root.style.display, 'none');
    root.style.display = 'grid'; await flush(); assert.equal(root.style.display, 'grid');
    hiddenMarker(root); await flush(); assert.equal(root.style.display, '');
    const delivered = spy.instances[0].calls; await flush(); await flush();
    assert.equal(spy.instances[0].calls, delivered, 'Our removal must settle, never create an observer loop');
  } finally { stop(); frame.remove(); spy.restore(); }
});

test('new direct roots are registered and a detached or moved old root is never mutated', async () => {
  const { frame, root } = guardedFrame(), other = document.createElement('aside'); document.body.append(other);
  const spy = observeConstructor(), stop = helper.observeKeptSectionRoots(frame);
  try {
    const next = document.createElement('article'); hiddenMarker(next);
    hiddenMarker(root); other.append(root); frame.append(next);
    await flush();
    assert.equal(next.style.display, ''); assert.equal(root.style.getPropertyPriority('display'), 'important');
    assert.deepEqual([...spy.instances[0].targets.keys()], [frame, next]);
    hiddenMarker(root); await flush(); assert.equal(root.style.getPropertyPriority('display'), 'important');
    hiddenMarker(next); await flush(); assert.equal(next.style.display, '');
  } finally { stop(); frame.remove(); other.remove(); spy.restore(); }
});

test('queued callbacks cannot touch a revealed frame, removed frame or stopped lifetime', async () => {
  for (const end of [(frame, stop) => frame.removeAttribute('inert'), (frame, stop) => frame.remove(), (frame, stop) => stop()]) {
    const { frame, root } = guardedFrame(); const stop = helper.observeKeptSectionRoots(frame);
    try {
      hiddenMarker(root); end(frame, stop); await flush();
      assert.equal(root.style.getPropertyPriority('display'), 'important');
    } finally { stop(); frame.remove(); }
  }
});

async function lazyActivityCase(supported) {
  const SectionSwap = loadSwap(supported), gate = deferred();
  let open, navigate, hostCommits = 0, effectSetups = 0, effectCleanups = 0;
  const handle = { current: null };
  const Lazy = React.lazy(() => gate.promise.then(() => ({ default: () => React.createElement('span', { 'data-late-leaf': true }, 'resolved') })));
  function Orders() {
    const [opened, setOpened] = React.useState(false); open = () => setOpened(true);
    React.useEffect(() => { effectSetups++; return () => { effectCleanups++; }; }, []);
    return React.createElement('section', { 'data-cv-root': 'orders', style: { display: 'grid' } },
      opened && React.createElement(React.Suspense, { fallback: React.createElement('b', null, 'loading') }, React.createElement(Lazy)));
  }
  function Host() {
    const [active, setActive] = React.useState('orders'); navigate = setActive;
    React.useLayoutEffect(() => { hostCommits++; });
    return React.createElement(SectionSwap, { activeKey: active, handleRef: handle, sections: [
      { key: 'orders', node: active === 'orders' ? React.createElement(Orders) : null },
      { key: 'kitchen', node: active === 'kitchen' ? React.createElement('p', null, 'kitchen') : null },
    ] });
  }
  const view = await mount(Host);
  try {
    const root = view.element.querySelector('[data-cv-root]'), frame = root.closest('.app-section-swap');
    await act(async () => open()); await act(async () => handle.current(() => navigate('kitchen'))); await flush();
    assert.equal(frame.dataset.sectionKept, 'hidden'); assert.equal(frame.hasAttribute('inert'), true); assert.equal(frame.getAttribute('aria-hidden'), 'true');
    const commits = hostCommits, setups = effectSetups;
    await act(async () => { gate.resolve(); await gate.promise; });
    await waitFor(() => root.querySelector('[data-late-leaf]'), 'Real hidden lazy content must commit, never accept an empty observation');
    await flush();
    assert.equal(hostCommits, commits, 'Only the hidden Suspense descendant retried');
    assert.equal(effectSetups, setups, 'Effects remain disconnected while the hidden child commits');
    assert.ok(effectCleanups >= 1);
    assert.equal(root.style.getPropertyPriority('display'), supported ? '' : 'important');
    assert.equal(root.style.display, supported ? '' : 'none');
    await act(async () => handle.current(() => navigate('orders'))); await flush();
    assert.equal(view.element.querySelector('[data-cv-root]'), root);
    assert.equal(root.style.display, 'grid'); assert.equal(root.style.getPropertyPriority('display'), '');
    assert.equal(frame.hasAttribute('inert'), false); assert.equal(frame.getAttribute('aria-hidden'), null);
    assert.ok(effectSetups > setups);
  } finally { await view.unmount(); }
}
test('real hidden Activity lazy commit retains its root without another parent commit, then reveals the same node', () => lazyActivityCase(true));
test('without CSS support, the same hidden lazy retry retains React display:none and no observer is installed', async () => {
  const spy = observeConstructor();
  try { await lazyActivityCase(false); assert.equal(spy.instances.length, 0); } finally { spy.restore(); }
});

test('StrictMode, reveal, authorization removal and identity replacement disconnect each old observer', async () => {
  const SectionSwap = loadSwap(), spy = observeConstructor(), handle = { current: null };
  function Host({ active = 'a', allowA = true, identity = 1 }) {
    return React.createElement(SectionSwap, { key: identity, activeKey: active, handleRef: handle,
      sections: [ ...(allowA ? [{ key: 'a', node: React.createElement('section', { 'data-cv-a': true }, 'A') }] : []),
        { key: 'b', node: React.createElement('section', { 'data-cv-b': true }, 'B') } ] });
  }
  const view = await mount(Host, {}, child => React.createElement(React.StrictMode, null, child));
  try {
    assert.equal(spy.instances.filter(x => x.targets.size > 0).length, 1);
    await view.render({ active: 'b' });
    assert.equal(spy.instances.filter(x => x.targets.size > 0).length, 1);
    const old = view.element.querySelector('[data-cv-a]'), oldObserver = spy.instances.find(x => x.targets.has(old));
    assert.ok(oldObserver);
    await view.render({ active: 'b', allowA: false }); assert.equal(oldObserver.targets.size, 0);
    hiddenMarker(old); await flush(); assert.equal(old.style.getPropertyPriority('display'), 'important');
    await view.render({ active: 'b', allowA: true, identity: 2 });
    const current = spy.instances.filter(x => x.targets.size > 0); assert.equal(current.length, 1);
    assert.notEqual(view.element.querySelector('[data-cv-a]'), old);
  } finally { await view.unmount(); assert.ok(spy.instances.every(x => x.targets.size === 0)); spy.restore(); }
});

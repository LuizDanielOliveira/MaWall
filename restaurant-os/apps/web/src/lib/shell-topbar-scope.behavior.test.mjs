// Real React proof; geometry values come from the declared header seam.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire, registerHooks } from 'node:module';
import { createHash } from 'node:crypto';
const here = dirname(fileURLToPath(import.meta.url)), web = resolve(here, '../..');
const require = createRequire(join(web, 'package.json'));
const sourceRoot = process.env.MAWALL_TOPBAR_SCOPE_SOURCE_ROOT || resolve(here, '..');
const sourcePath = join(sourceRoot, 'lib/use-shell-topbar-height.ts');
const originalModule = pathToFileURL(join(web, 'src/lib/use-shell-topbar-height.ts')).href;
const esbuild = createRequire(require.resolve('vite/package.json'))('esbuild');
registerHooks({
  resolve(specifier, context, next) { return specifier === originalModule ? { url: originalModule, shortCircuit: true } : next(specifier, context); },
  load(url, context, next) { return url === originalModule ? { format: 'module', shortCircuit: true, source: esbuild.transformSync(readFileSync(sourcePath, 'utf8'), { loader: 'ts', format: 'esm', sourcefile: sourcePath }).code } : next(url, context); },
});

test('scoped header measurement preserves responsive geometry and paused lifetime', async t => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div class="app-shell" style="--ros-shell-banner-h:64px;--ros-shell-topbar-min:76px;--ros-shell-topbar-h:var(--ros-shell-topbar-min)"><main><header class="app-topbar"></header><div id="mount"></div></main></div><div id="outside"></div></body></html>', { pretendToBeVisual: true });
  const w = dom.window, doc = w.document, shell = doc.querySelector('.app-shell'), topbar = doc.querySelector('.app-topbar');
  let height = 78.2, reads = 0;
  topbar.getBoundingClientRect = () => { reads++; return new w.DOMRect(0, 0, 1280, height); };
  const observers = [];
  class Observer {
    constructor(callback) { this.callback = callback; this.active = false; observers.push(this); }
    observe(target) { assert.equal(target, topbar); this.active = true; }
    disconnect() { this.active = false; }
  }
  const globals = { window: w, document: doc, navigator: w.navigator, HTMLElement: w.HTMLElement, Element: w.Element, Node: w.Node, ResizeObserver: Observer, IS_REACT_ACT_ENVIRONMENT: true };
  const previous = new Map(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  const React = require('react'), { createRoot } = require('react-dom/client');
  const { useShellTopbarHeight } = await import(originalModule);
  t.after(() => { dom.window.close(); for (const [key, descriptor] of previous) descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]; });
  const value = node => node.style.getPropertyValue('--ros-shell-topbar-h');
  const initialShellStyle = shell.getAttribute('style');

  async function fixture({ strict = false, enabled = true, outside = false } = {}) {
    const mount = doc.getElementById(outside ? 'outside' : 'mount'), root = createRoot(mount), layouts = [];
    let state = { hidden: false, present: true, enabled };
    function Page({ enabled }) {
      const rootRef = React.useRef(null);
      useShellTopbarHeight(rootRef, enabled);
      // Same ordering required by Routes: the subsequent layout reader must
      // see the current published value, including Activity reconnect.
      React.useLayoutEffect(() => { layouts.push({ node: rootRef.current, value: value(rootRef.current), height }); });
      return React.createElement('section', { ref: rootRef, 'data-consumer': true }, React.createElement('div', null, 'Owned content'));
    }
    async function update(delta = {}) {
      state = { ...state, ...delta };
      let child = state.present ? React.createElement(React.Activity, { mode: state.hidden ? 'hidden' : 'visible' }, React.createElement(Page, { enabled: state.enabled })) : React.createElement('article', null, 'Overview without height consumers');
      if (strict) child = React.createElement(React.StrictMode, null, child);
      await React.act(async () => root.render(child));
    }
    await update();
    return { layouts, update, node: () => mount.querySelector('[data-consumer]'), close: () => React.act(async () => root.unmount()) };
  }

  await t.test('initial layout and fractional resize publish only on the consumer root', async () => {
    height = 78.2; const f = await fixture();
    try {
      const node = f.node(), observer = observers.findLast(row => row.active);
      assert.equal(value(node), '79px'); assert.equal(f.layouts.at(-1).value, '79px');
      assert.equal(shell.getAttribute('style'), initialShellStyle);
      assert.equal(value(doc.querySelector('#outside')), '');
      height = 127.1; await React.act(async () => observer.callback([]));
      assert.equal(value(node), '128px');
      shell.style.setProperty('--ros-shell-banner-h', '82px');
      height = 64.1; await React.act(async () => observer.callback([]));
      assert.equal(value(node), '65px');
      assert.equal(node.style.getPropertyValue('--ros-shell-banner-h'), '', 'banner remains inherited');
      assert.equal(shell.style.getPropertyValue('--ros-shell-banner-h'), '82px');
      shell.style.setProperty('--ros-shell-banner-h', '64px');
      let writes = 0; const set = node.style.setProperty.bind(node.style);
      node.style.setProperty = (...args) => { writes++; return set(...args); };
      observer.callback([]); observer.callback([]); assert.equal(writes, 0, 'unchanged ceil height causes no style write');
    } finally { await f.close(); }
  });

  await t.test('hide disconnects, stale callbacks cannot publish, and reveal publishes before the next layout reader', async () => {
    height = 79; const f = await fixture();
    try {
      const node = f.node(), stale = observers.findLast(row => row.active);
      await f.update({ hidden: true }); assert.equal(stale.active, false); assert.equal(node.isConnected, true);
      const before = reads; height = 106.2; stale.callback([]);
      assert.equal(reads, before); assert.equal(value(node), '79px', 'retained root keeps its last hidden geometry');
      await f.update({ hidden: false }); assert.equal(f.node(), node);
      assert.equal(value(node), '107px'); assert.equal(f.layouts.at(-1).value, '107px');
      const current = observers.findLast(row => row.active); assert.notEqual(current, stale);
      height = 112.1; const afterRevealReads = reads; stale.callback([]);
      assert.equal(reads, afterRevealReads); assert.equal(value(node), '107px');
      current.callback([]); assert.equal(value(node), '113px');
    } finally { await f.close(); }
  });

  await t.test('StrictMode replay and permanent unmount release all observers without late writes', async () => {
    height = 76.3; const count = observers.length, f = await fixture({ strict: true });
    const node = f.node();
    try {
      assert.ok(observers.length >= count + 2, 'effect really replayed');
      assert.equal(observers.filter(row => row.active).length, 1);
      const before = reads; for (const observer of observers.filter(row => !row.active)) observer.callback([]);
      assert.equal(reads, before); assert.equal(value(node), '77px');
    } finally { await f.close(); }
    assert.equal(node.isConnected, false); assert.equal(observers.filter(row => row.active).length, 0);
    const before = reads; height = 200; for (const observer of observers) observer.callback([]); assert.equal(reads, before);
  });

  await t.test('enabled transitions and absent consumers, shells or headers never leave a publisher connected', async () => {
    const beforeDisabled = reads, disabled = await fixture({ enabled: false });
    try {
      assert.equal(reads, beforeDisabled); assert.equal(value(disabled.node()), ''); assert.equal(observers.filter(row => row.active).length, 0);
      height = 83.2; await disabled.update({ enabled: true });
      assert.equal(value(disabled.node()), '84px'); assert.equal(observers.filter(row => row.active).length, 1);
      const stale = observers.findLast(row => row.active);
      await disabled.update({ enabled: false }); assert.equal(stale.active, false);
      const before = reads; height = 99.2; stale.callback([]);
      assert.equal(reads, before); assert.equal(value(disabled.node()), '84px');
      await disabled.update({ present: false });
      for (const observer of observers) observer.callback([]);
      assert.equal(reads, before); assert.equal(shell.style.getPropertyValue('--ros-shell-topbar-h'), 'var(--ros-shell-topbar-min)');
    } finally { await disabled.close(); }
    const before = reads, outside = await fixture({ outside: true });
    try { assert.equal(value(outside.node()), ''); assert.equal(reads, before); assert.equal(observers.filter(row => row.active).length, 0); }
    finally { await outside.close(); }
    const parent = topbar.parentElement, next = topbar.nextSibling;
    topbar.remove(); let noHeader;
    try {
      noHeader = await fixture(); assert.equal(value(noHeader.node()), ''); assert.equal(reads, before);
      assert.equal(observers.filter(row => row.active).length, 0);
    } finally { if (noHeader) await noHeader.close(); parent.insertBefore(topbar, next); }
  });

  await t.test('without ResizeObserver the existing CSS fallback remains untouched', async () => {
    const observer = globalThis.ResizeObserver; globalThis.ResizeObserver = undefined;
    let f;
    try { const before = reads; f = await fixture(); assert.equal(value(f.node()), ''); assert.equal(reads, before); }
    finally { if (f) await f.close(); globalThis.ResizeObserver = observer; }
  });

  t.diagnostic(JSON.stringify({ sourcePath, sha256: createHash('sha256').update(readFileSync(sourcePath)).digest('hex'), limitation: 'React lifecycle and write scope only. Header BCR is controlled, not native geometry, pixel or latency proof.' }));
});

test('real consumer wiring publishes after the gutter and before useMapFrame; global publication is absent', () => {
  const read = path => readFileSync(join(sourceRoot, path), 'utf8');
  const routes = read('components/delivery/RoutesDeliveries.tsx');
  const gutter = routes.indexOf('root.dataset.rdPage = ""'), publisher = routes.indexOf('useShellTopbarHeight(pageRef, hasToken)'), mapFrame = routes.indexOf('const mapFrame = useMapFrame(');
  assert.ok([gutter, publisher, mapFrame].every(index => index >= 0), 'all three actual wiring points must exist');
  assert.ok(gutter < publisher && publisher < mapFrame);
  assert.match(routes, /ref=\{pageRef\}\s+className="rd-page"/);
  const brain = read('components/brain/BrainCenter.tsx');
  assert.match(brain, /useShellTopbarHeight\(workspaceRef\)/); assert.match(brain, /ref=\{workspaceRef\}\s+className=\{`cmd-workspace/);
  const shell = read('components/layout/AppShell.tsx'); assert.doesNotMatch(shell, /--ros-shell-topbar-h/);
});

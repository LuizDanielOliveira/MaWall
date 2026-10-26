import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { test } from 'node:test';
const shell = fs.readFileSync(new URL('../components/layout/AppShell.tsx', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const css = fs.readFileSync(new URL('../features/shell/operations-shell-v2.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

// Small element tree supplies closest/relatedTarget semantics to the actual
// React event bodies; this is a unit contract, not browser or assistive-tech QA.
class Element {
  constructor(classes = [], parent = null) { this.classes = classes; this.parent = parent; }
  closest(selector) { const names = selector.split(',').map(value => value.trim().slice(1)); return names.some(name => this.classes.includes(name)) ? this : this.parent?.closest(selector) ?? null; }
}
function handlers() {
  let dismissed = false;
  const context = vm.createContext({ Element, setRailTipsDismissed: value => { dismissed = value; } });
  const escape = shell.match(/const dismissRailTips = \(event: KeyboardEvent\) => \{([\s\S]*?)\n    \};/);
  const pointer = shell.match(/onPointerOver=\{\(event\) => \{([\s\S]*?)\n          \}\}/);
  assert.ok(escape); assert.ok(pointer);
  vm.runInContext(stripTypeScriptTypes(`globalThis.escape = (event: KeyboardEvent) => {${escape[1]}}; globalThis.pointer = (event) => {${pointer[1]}};`), context);
  return { ...context, isDismissed: () => dismissed };
}

test('rail tooltip preserves its placement and gains a hoverable bridge across the existing gap', () => {
  const base = css.match(/\.ros-nav-v3 \.ros-rail-tip \{([^}]+)\}/)[1];
  assert.match(base, /left:\s*calc\(100% \+ 10px\)/); assert.match(base, /top:\s*50%/);
  assert.match(base, /pointer-events:\s*none/);
  const bridge = css.match(/\.ros-nav-v3 \.ros-rail-tip::before \{([^}]+)\}/)[1];
  assert.match(bridge, /content:\s*""/); assert.match(bridge, /right:\s*100%/); assert.match(bridge, /width:\s*10px/);
  assert.match(bridge, /top:\s*0/); assert.match(bridge, /bottom:\s*0/);
  const opened = css.match(/:is\(\.ros-rail-link, \.ros-rail-btn\):is\(:hover, :focus-visible\)\s+\.ros-rail-tip \{([^}]+)\}/)[1];
  assert.match(opened, /pointer-events:\s*auto/);
  assert.match(css, /\[data-tips-dismissed="true"\] \.ros-rail-tip \{\s*opacity:\s*0;\s*pointer-events:\s*none;/);
});

test('Escape dismisses without moving focus or trapping Tab; reentry and keyboard focus can reopen', () => {
  const h = handlers(); const trigger = new Element(['ros-rail-link']); const icon = new Element([], trigger); const tip = new Element(['ros-rail-tip'], trigger); const text = new Element([], tip); const other = new Element(['ros-rail-btn']);
  const event = key => ({ key, preventDefault() { assert.fail('Tooltip must not trap keyboard navigation'); }, focus() { assert.fail('Tooltip must not move focus'); } });
  h.escape(event('Tab')); assert.equal(h.isDismissed(), false);
  h.escape(event('Escape')); assert.equal(h.isDismissed(), true);
  h.pointer({ target: text, relatedTarget: icon }); assert.equal(h.isDismissed(), true);
  h.pointer({ target: icon, relatedTarget: text }); assert.equal(h.isDismissed(), true);
  h.pointer({ target: other, relatedTarget: icon }); assert.equal(h.isDismissed(), false);
  h.escape(event('Escape')); h.pointer({ target: icon, relatedTarget: null }); assert.equal(h.isDismissed(), false);
  assert.match(shell, /onFocusCapture=\{\(\) => setRailTipsDismissed\(false\)\}/);
  assert.match(shell, /removeEventListener\("keydown", dismissRailTips\)/);
});

test('account and theme triggers announce the existing dialog keyboard model', () => {
  const account = shell.slice(shell.indexOf('className="ros-rail-avatar"'), shell.indexOf('className="ros-rail-avatar"') + 800);
  assert.match(account, /aria-haspopup="dialog"/); assert.match(account, /aria-expanded=\{userMenuOpen\}/);
  const theme = shell.slice(shell.indexOf('aria-expanded={themeMenuOpen}') - 200, shell.indexOf('aria-expanded={themeMenuOpen}') + 500);
  assert.match(theme, /aria-haspopup="dialog"/); assert.match(theme, /role="dialog"/); assert.match(theme, /onKeyDown=\{trapTabKey\}/);
  assert.doesNotMatch(shell, /aria-haspopup="menu"/);
});

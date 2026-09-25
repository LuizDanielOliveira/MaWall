'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CHROME_HEIGHT, PALETTES, THEME_CSS, themeFromColor, themeCss, overlayFor, cleanTitle, layout, nextZoomLevel,
  zoomPercent, shortcutFor, printerSummary, menuAnchor } = require('../src/chrome.cjs');

// Color blends of any kind are forbidden in the desktop visuals (CSS functions, SVG elements, masks).
const BLENDS = /(?:repeating-)?(?:linear|radial|conic)-[a-z]+\s*\(|<(?:linear|radial)[A-Z]|mask-image|-webkit-mask|-webkit-gr/i;

test('theme-color accepts only #rrggbb and decides dark or light by luminance', () => {
  assert.equal(themeFromColor('#171719'), 'dark');
  assert.equal(themeFromColor('#211b1c'), 'dark');
  assert.equal(themeFromColor('#f3efe7'), 'light');
  assert.equal(themeFromColor('#F3EFE7'), 'light');
  // Boundary where black and white text have equal contrast (relative luminance ~0.179).
  assert.equal(themeFromColor('#757575'), 'dark');
  assert.equal(themeFromColor('#767676'), 'light');
  for (const value of ['#fff', '#ffff', '#f3efe7ff', '#f3efe', '#gggggg', 'f3efe7', ' #f3efe7', '#f3efe7 ', 'white',
    'rgb(255,255,255)', 'url(javascript:alert(1))', '#f3efe7;background:red', '', null, undefined, 0xffffff, {}, []]) {
    assert.equal(themeFromColor(value), null, String(value));
  }
});

test('theme.css is one of two fixed stylesheets and never echoes page input', () => {
  assert.equal(themeCss('dark'), THEME_CSS.dark);
  assert.equal(themeCss('light'), THEME_CSS.light);
  for (const value of ['#123456', 'light;}body{background:url(x)}', undefined, null, 'DARK']) assert.equal(themeCss(value), THEME_CSS.dark);
  assert.match(THEME_CSS.dark, /:root \{[^}]*color-scheme: dark;[^}]*--ml-canvas: #171719;/);
  assert.match(THEME_CSS.light, /:root \{[^}]*color-scheme: light;[^}]*--ml-canvas: #f3efe7;/);
  for (const css of Object.values(THEME_CSS)) {
    assert.match(css, /:root\[data-theme="dark"\] \{[^}]*--ml-brand: #ff6b4a;/);
    assert.match(css, /:root\[data-theme="light"\] \{[^}]*--ml-brand: #c63817;/);
    // Focus follows the panel: --ros-focus-color is #ff6b4a in the dark theme, #c63817 in the light one.
    assert.match(css, /:root\[data-theme="dark"\] \{[^}]*--ml-focus: #ff6b4a;/);
    assert.match(css, /:root\[data-theme="light"\] \{[^}]*--ml-focus: #c63817;/);
    assert.doesNotMatch(css, BLENDS);
    assert.doesNotMatch(css, /@import|url\((?!\/fonts\/)/i);
  }
  // Hover and press backgrounds for the bar's neutral controls, per theme.
  assert.match(THEME_CSS.dark, /:root\[data-theme="dark"\] \{[^}]*--ml-hover: rgba\(255,255,255,\.06\);[^}]*--ml-press: rgba\(255,255,255,\.1\);/);
  assert.match(THEME_CSS.dark, /:root\[data-theme="light"\] \{[^}]*--ml-hover: rgba\(40,32,24,\.06\);[^}]*--ml-press: rgba\(40,32,24,\.1\);/);
  assert.deepEqual(overlayFor('light'), { color: '#f3efe7', symbolColor: '#201c18', height: 40 });
  assert.deepEqual(overlayFor('dark'), { color: '#171719', symbolColor: '#f5f1eb', height: 40 });
  assert.deepEqual(overlayFor('#fff'), overlayFor('dark'));
  assert.equal(Object.isFrozen(PALETTES.dark), true);
});

test('layout: bar 0–40 across the width, panel below, opening screen over the panel; full screen gives all to the panel', () => {
  assert.equal(CHROME_HEIGHT, 40);
  assert.deepEqual(layout({ width: 1440, height: 960, fullScreen: false }), {
    chrome: { x: 0, y: 0, width: 1440, height: 40 },
    app: { x: 0, y: 40, width: 1440, height: 920 },
    boot: { x: 0, y: 40, width: 1440, height: 920 },
  });
  assert.deepEqual(layout({ width: 1920, height: 1080, fullScreen: true }), {
    chrome: { x: 0, y: 0, width: 1920, height: 0 },
    app: { x: 0, y: 0, width: 1920, height: 1080 },
    boot: { x: 0, y: 0, width: 1920, height: 1080 },
  });
  assert.deepEqual(layout({ width: 959.7, height: 639.4 }).app, { x: 0, y: 40, width: 959, height: 599 });
  assert.deepEqual(layout({ width: 100, height: 20 }).app, { x: 0, y: 20, width: 100, height: 0 });
  assert.deepEqual(layout({ width: Number.NaN, height: -5 }).app, { x: 0, y: 0, width: 0, height: 0 });
});

test('title is plain text without the brand suffix and at most 80 characters', () => {
  assert.equal(cleanTitle('Pedidos · Restaurant OS'), 'Pedidos');
  assert.equal(cleanTitle('Caixa — MaWall'), 'Caixa');
  assert.equal(cleanTitle('Caixa | MaWall'), 'Caixa');
  assert.equal(cleanTitle('Caixa - MaWall'), 'Caixa');
  assert.equal(cleanTitle('MaWall'), '');
  assert.equal(cleanTitle('Restaurant OS'), '');
  assert.equal(cleanTitle('(3) PEDIDO NOVO'), '(3) PEDIDO NOVO');
  assert.equal(cleanTitle('Mesa\n4‮\tA'), 'Mesa 4 A');
  const long = cleanTitle(`${'Relatório diário '.repeat(10)}· Restaurant OS`);
  assert.equal(Array.from(long).length <= 80, true);
  assert.ok(long.endsWith('…'));
  assert.equal(Array.from(cleanTitle('🍕'.repeat(100))).length, 80);
  for (const value of [null, undefined, 42, {}]) assert.equal(cleanTitle(value), '');
});

test('zoom moves in 0.5 steps between -3 and +3 and reports honest percentages', () => {
  assert.equal(nextZoomLevel(0, 'in'), 0.5);
  assert.equal(nextZoomLevel(3, 'in'), 3);
  assert.equal(nextZoomLevel(-3, 'out'), -3);
  assert.equal(nextZoomLevel(7, 'out'), 2.5);
  assert.equal(nextZoomLevel(0.3, 'in'), 1);
  assert.equal(nextZoomLevel(2, 'reset'), 0);
  assert.equal(nextZoomLevel(Number.NaN, 'in'), 0.5);
  assert.deepEqual([0, 0.5, 1, 3, -0.5, -3].map(zoomPercent), [100, 110, 120, 173, 91, 58]);
});

test('shortcuts: F5/Ctrl+R reload, F11 full screen, F10 menu, Ctrl+=/+/-/0 zoom; anything else passes through', () => {
  const key = (input) => shortcutFor({ type: 'keyDown', ...input });
  assert.equal(key({ key: 'F5' }), 'reload');
  assert.equal(key({ key: 'R', control: true, shift: true }), 'reload');
  assert.equal(key({ key: 'F11' }), 'fullscreen');
  assert.equal(key({ key: '=', control: true }), 'zoom-in');
  assert.equal(key({ key: '+', control: true, shift: true }), 'zoom-in');
  assert.equal(key({ key: '-', control: true }), 'zoom-out');
  assert.equal(key({ key: '0', control: true }), 'zoom-reset');
  // Bare F10 opens the MaWall menu; Shift+F10 stays the panel's context-menu key.
  assert.equal(key({ key: 'F10' }), 'menu');
  for (const input of [{ key: '=' }, { key: '0' }, { key: 'c', control: true }, { key: 'v', control: true }, { key: '=', control: true, alt: true },
    { key: 'F11', control: true }, { key: 'F12' }, { key: 'I', control: true, shift: true },
    { key: 'F10', shift: true }, { key: 'F10', control: true }, { key: 'F10', alt: true }, { key: 'F10', meta: true }]) {
    assert.equal(key(input), null, JSON.stringify(input));
  }
  assert.equal(shortcutFor({ type: 'keyUp', key: 'F5' }), null);
  assert.equal(shortcutFor(null), null);
});

test('printer summary carries only counts', () => {
  const none = { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 };
  assert.deepEqual(printerSummary({}, []), { configured: 0, total: 3, uncertain: 0, pending: none });
  assert.deepEqual(printerSummary({ kitchen: 'A', cashier: 'B', admin: 'C' }, [{ status: 'uncertain', printerName: 'A' },
    { status: 'submitted' }, { status: 'uncertain' }, { status: 'acknowledged' }, { status: 'submitting' }]),
  { configured: 2, total: 3, uncertain: 2, pending: none });
  assert.deepEqual(printerSummary(null, null), { configured: 0, total: 3, uncertain: 0, pending: none });
  // Split by where the operator checks it: a function's receipts, the drawer, a test page.
  const journal = [
    { status: 'uncertain', kind: 'receipt', role: 'kitchen', printerName: 'Cozinha EPSON' },
    { status: 'uncertain', kind: 'receipt', role: 'kitchen' }, { status: 'uncertain', kind: 'receipt', role: 'cashier' },
    { status: 'uncertain', kind: 'drawer', role: 'cashier' }, { status: 'uncertain', kind: 'printer-test', role: 'bar' },
    { status: 'uncertain', kind: 'receipt', role: 'admin' }, { status: 'submitted', kind: 'receipt', role: 'bar' },
    { status: 'acknowledged', kind: 'drawer', role: 'cashier' }];
  const summary = printerSummary({ kitchen: 'Cozinha EPSON' }, journal);
  assert.deepEqual(summary, { configured: 1, total: 3, uncertain: 6,
    pending: { kitchen: 2, bar: 0, cashier: 1, drawer: 1, test: 1 } });
  assert.ok(!JSON.stringify(summary).includes('EPSON'), 'no printer names');
});

test('the MaWall menu opens under its button, or from the top edge in full screen', () => {
  assert.deepEqual(menuAnchor({ fullScreen: false }), { x: 8, y: 40 });
  assert.deepEqual(menuAnchor({ fullScreen: true }), { x: 8, y: 0 });
  assert.deepEqual(menuAnchor(), { x: 8, y: 40 });
});

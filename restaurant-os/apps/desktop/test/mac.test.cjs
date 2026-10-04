'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MAC_CLOSE_NOTICE, ROSETTA_NOTICE, ACCELERATORS, isMac, systemName, acceleratorsFor, macAppMenuTemplate,
  dockMenuTemplate } = require('../src/mac.cjs');
const { CHROME_HEIGHT, THEME_CSS, TRAFFIC_LIGHTS, TRAFFIC_RESERVE, MAC_CSS, themeCss, windowChrome, menuAnchor,
  overlayFor } = require('../src/chrome.cjs');
const { TRAY_NOTICE, notifyStillRunning, createTray } = require('../src/tray.cjs');

const labels = (items) => items.map((item) => item.label ?? '—');

function menu(handlers = {}) {
  const calls = [];
  const record = (name) => (...args) => calls.push([name, ...args]);
  const template = macAppMenuTemplate({ onAbout: record('about'), onDevices: record('devices'), onReload: record('reload'),
    onZoom: record('zoom'), onQuit: record('quit'), onDiagnostics: record('diagnostics'), ...handlers });
  const submenu = (label) => template.find((item) => item.label === label).submenu;
  const item = (menuLabel, label) => submenu(menuLabel).find((entry) => entry.label === label && entry.visible !== false);
  return { template, submenu, item, calls };
}

test('platform helpers: only darwin is the Mac; the system name fits the same Portuguese articles', () => {
  assert.equal(isMac('darwin'), true);
  for (const platform of ['win32', 'linux', 'Darwin', '', undefined]) assert.equal(isMac(platform), false, String(platform));
  assert.equal(systemName('darwin'), 'Mac');
  assert.equal(systemName('win32'), 'Windows');
  assert.equal(acceleratorsFor('win32'), ACCELERATORS.win32);
  assert.equal(acceleratorsFor('darwin'), ACCELERATORS.darwin);
  // Windows keeps exactly the accelerators it always showed in the MaWall menu.
  assert.deepEqual({ ...ACCELERATORS.win32 }, { reload: 'Ctrl+R', zoomIn: 'Ctrl+=', zoomOut: 'Ctrl+-', zoomReset: 'Ctrl+0', fullScreen: 'F11' });
});

test('Mac app menu: MaWall, Editar, Visualizar, Janela in pt-BR; Editar uses the native roles so ⌘C/⌘V work', () => {
  const { template, submenu, item, calls } = menu();
  assert.deepEqual(labels(template), ['MaWall', 'Editar', 'Visualizar', 'Janela']);
  assert.deepEqual(labels(submenu('MaWall')), ['Sobre o MaWall', 'Diagnóstico de desempenho', '—', 'Dispositivos…', 'Recarregar tela…', '—',
    'Ocultar o MaWall', 'Ocultar os outros', 'Mostrar tudo', '—', 'Sair do MaWall']);
  assert.deepEqual(submenu('Editar').map((entry) => entry.role ?? entry.type),
    ['undo', 'redo', 'separator', 'cut', 'copy', 'paste', 'selectAll']);
  assert.deepEqual(labels(submenu('Editar')), ['Desfazer', 'Refazer', '—', 'Recortar', 'Copiar', 'Colar', 'Selecionar tudo']);
  // Edit roles carry no click and no accelerator of ours: macOS sends them to the focused view.
  for (const entry of submenu('Editar')) { assert.equal(entry.click, undefined); assert.equal(entry.accelerator, undefined); }
  assert.deepEqual(submenu('MaWall').filter((entry) => entry.role).map((entry) => entry.role), ['hide', 'hideOthers', 'unhide']);
  const window = template.find((entry) => entry.label === 'Janela');
  assert.equal(window.role, 'window', 'macOS lists the open windows here');
  assert.deepEqual(window.submenu.map((entry) => entry.role ?? entry.type), ['minimize', 'zoom', 'separator', 'close', 'separator', 'front']);
  assert.deepEqual(labels(window.submenu), ['Minimizar', 'Zoom', '—', 'Fechar janela', '—', 'Trazer tudo para a frente']);
  assert.equal(item('Visualizar', 'Tela cheia').role, 'togglefullscreen');
  // Accelerators.
  assert.equal(item('MaWall', 'Sair do MaWall').accelerator, 'Cmd+Q');
  assert.equal(item('MaWall', 'Dispositivos…').accelerator, 'Cmd+,');
  assert.equal(item('MaWall', 'Recarregar tela…').accelerator, 'Cmd+R');
  assert.deepEqual(submenu('Visualizar').filter((entry) => entry.accelerator).map((entry) => [entry.label, entry.accelerator, entry.visible !== false]),
    [['Tamanho original', 'Cmd+0', true], ['Ampliar', 'Cmd+=', true], ['Ampliar', 'Cmd+Plus', false], ['Reduzir', 'Cmd+-', true]]);
  // Clicks go to MaWall's own handlers: ⌘Q is "Sair do MaWall", zoom is MaWall's limited zoom.
  item('MaWall', 'Sair do MaWall').click();
  item('MaWall', 'Sobre o MaWall').click();
  item('MaWall', 'Dispositivos…').click();
  item('MaWall', 'Recarregar tela…').click();
  for (const entry of submenu('Visualizar').filter((candidate) => candidate.click)) entry.click();
  assert.deepEqual(calls, [['quit'], ['about'], ['devices'], ['reload'], ['zoom', 'reset'], ['zoom', 'in'], ['zoom', 'in'], ['zoom', 'out']]);
  // No zoom roles: they would act on whichever view has focus (the bar is locked at 100%) and skip the bar's percentage.
  // Diagnóstico de desempenho: measured by MaWall itself, no accelerator, no role.
  const diagnostics = item('MaWall', 'Diagnóstico de desempenho');
  assert.equal(diagnostics.accelerator, undefined);
  diagnostics.click();
  assert.deepEqual(calls.at(-1), ['diagnostics']);
  const roles = template.flatMap((entry) => entry.submenu).map((entry) => entry.role).filter(Boolean);
  for (const role of ['zoomIn', 'zoomOut', 'resetZoom', 'quit', 'reload', 'forceReload', 'toggleDevTools']) assert.ok(!roles.includes(role), role);
});

test('Dock menu offers Dispositivos, like the Windows jump list', () => {
  let opened = 0;
  const template = dockMenuTemplate({ onDevices: () => { opened++; } });
  assert.deepEqual(labels(template), ['Dispositivos…']);
  template[0].click();
  assert.equal(opened, 1);
});

test('the Rosetta notice names the fix in at most two short lines and points to the Mac downloads', () => {
  assert.equal(ROSETTA_NOTICE.message, 'Este Mac tem chip Apple: baixe a versão para chip Apple');
  // About 50 characters per line at 360–390 px: two lines; buttons on one line each.
  assert.ok(ROSETTA_NOTICE.message.length <= 100);
  for (const button of ROSETTA_NOTICE.buttons) assert.ok(button.length <= 32, button);
  assert.equal(ROSETTA_NOTICE.url, 'https://www.mawall.com.br/baixar#mac');
  assert.equal(Object.isFrozen(ROSETTA_NOTICE), true);
  assert.equal(Object.isFrozen(ROSETTA_NOTICE.buttons), true);
});

test('first-close notice on the Mac speaks of the Dock and ⌘Q, in at most two short lines', () => {
  assert.equal(MAC_CLOSE_NOTICE.title, 'O MaWall continua aberto');
  assert.match(MAC_CLOSE_NOTICE.body, /Dock/);
  assert.match(MAC_CLOSE_NOTICE.body, /⌘Q/);
  assert.doesNotMatch(MAC_CLOSE_NOTICE.body, /Windows|bandeja/);
  // About 50 characters per line at 360–390 px: two lines.
  assert.ok(MAC_CLOSE_NOTICE.body.length <= 100, `${MAC_CLOSE_NOTICE.body.length} characters`);
  const shown = [];
  class Notification { static isSupported() { return true; } constructor(options) { this.options = options; } on() {} show() { shown.push(this.options); } }
  notifyStillRunning({ Notification, notice: MAC_CLOSE_NOTICE });
  notifyStillRunning({ Notification });
  assert.deepEqual(shown.map((options) => options.body), [MAC_CLOSE_NOTICE.body, TRAY_NOTICE.body], 'Windows keeps its own text');
});

test('menu bar icon on the Mac only opens its menu; the Windows tray still opens the window on click', () => {
  class Tray { constructor() { this.events = []; } setToolTip() {} setContextMenu() {} on(name) { this.events.push(name); } }
  const Menu = { buildFromTemplate: (template) => ({ template }) };
  const handlers = { onOpen() {}, onDevices() {}, onQuit() {} };
  assert.deepEqual(createTray({ Tray, Menu, image: {}, ...handlers, openOnClick: false }).events, []);
  assert.deepEqual(createTray({ Tray, Menu, image: {}, ...handlers }).events, ['click', 'double-click']);
});

test('Mac window chrome: traffic lights on the left, centered on the 40 px bar; Windows keeps its overlay', () => {
  assert.deepEqual(windowChrome('dark', 'darwin'), { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 14, y: 13 } });
  assert.deepEqual(windowChrome('light', 'win32'), { titleBarStyle: 'hidden', titleBarOverlay: overlayFor('light') });
  // 13 px above and below 14 px buttons = the 40 px bar.
  assert.equal(TRAFFIC_LIGHTS.y * 2 + 14, CHROME_HEIGHT);
  // Three buttons (14 px, 20 px apart) end at x + 54; the reserve leaves 8 px before the MaWall hit box.
  assert.equal(TRAFFIC_LIGHTS.x + 54 + 8, TRAFFIC_RESERVE);
  assert.deepEqual(menuAnchor({ fullScreen: false, platform: 'darwin' }), { x: 8 + TRAFFIC_RESERVE, y: 40 });
  assert.deepEqual(menuAnchor({ fullScreen: true, platform: 'darwin' }), { x: 8, y: 0 }, 'no bar and no buttons in full screen');
  assert.deepEqual(menuAnchor({ fullScreen: false, platform: 'win32' }), { x: 8, y: 40 });
});

test('theme.css on the Mac is the Windows stylesheet plus the Mac block; Windows gets the same bytes as before', () => {
  for (const theme of ['dark', 'light']) {
    assert.equal(themeCss(theme), THEME_CSS[theme]);
    assert.equal(themeCss(theme, 'win32'), THEME_CSS[theme]);
    assert.equal(themeCss(theme, 'linux'), THEME_CSS[theme]);
    assert.equal(themeCss(theme, 'darwin'), THEME_CSS[theme] + MAC_CSS);
  }
  assert.equal(themeCss('#fff', 'darwin'), THEME_CSS.dark + MAC_CSS);
  assert.match(MAC_CSS, /:root \{ --ml-os: mac; --ml-caption-reserve: 0px; --ml-traffic-reserve: 76px; \}/);
  assert.match(MAC_CSS, /:root \.os-win \{ display: none; \}/);
  assert.match(MAC_CSS, /:root \.os-mac\[hidden\] \{ display: inline; \}/);
  assert.doesNotMatch(MAC_CSS, /@import|url\(/);
  for (const css of Object.values(THEME_CSS)) assert.doesNotMatch(css, /--ml-os|--ml-traffic-reserve|os-mac/);
});

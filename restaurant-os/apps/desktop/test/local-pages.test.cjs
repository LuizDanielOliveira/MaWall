'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

// Minimal DOM: the local page scripts only read and write these element properties.
function element(id) {
  const listeners = {};
  const attributes = {};
  return { id, textContent: '', title: '', hidden: false, disabled: false, dataset: {}, listeners,
    setAttribute: (name, value) => { attributes[name] = String(value); },
    getAttribute: (name) => attributes[name] ?? null,
    addEventListener: (type, listener) => { (listeners[type] ??= []).push(listener); },
    getBoundingClientRect: () => ({ left: 8.4, bottom: 34 }),
    click: () => Promise.all((listeners.click ?? []).map((listener) => listener({}))),
    // Enough of a container for the Dispositivos script (rows, options, journal).
    children: [], options: [], value: '', classList: { toggle() {}, add() {}, remove() {} },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = [...nodes]; this.textContent = ''; },
    add(option) { this.options.push(option); } };
}

function run(file, globals) {
  const elements = new Map();
  const windowListeners = {};
  const window = { innerWidth: 1440, innerHeight: 40, ...globals.window,
    addEventListener: (type, listener) => { (windowListeners[type] ??= []).push(listener); } };
  const document = { documentElement: { dataset: {} },
    getElementById: (id) => { if (!elements.has(id)) elements.set(id, element(id)); return elements.get(id); },
    createElement: (tag) => element(tag), querySelectorAll: () => [] };
  class Option { constructor(text, value) { this.text = text; this.value = value; } }
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/ui', file), 'utf8'),
    { window, document, navigator: globals.navigator, Date, Number, Object, Math, Promise, Option });
  return { el: (id) => document.getElementById(id), document,
    fire: (type) => Promise.all((windowListeners[type] ?? []).map((listener) => listener({}))) };
}

async function settle() { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); }

test('title bar never shows connection or the page title; printers and zoom appear only as exceptions', async () => {
  let push;
  const navigator = { onLine: true };
  const actions = [];
  const page = run('titlebar.js', { navigator, window: { mawallChrome: {
    getState: () => new Promise(() => {}), onState: (callback) => { push = callback; },
    action: async (...args) => { actions.push(args); } } } });
  const base = { theme: 'dark', title: 'Pedidos', printers: { configured: 3, total: 3, uncertain: 0 }, zoomPercent: 100, focused: true };
  const shown = () => ['menu', 'printers', 'printers-label', 'zoom', 'zoom-label', 'live', 'title']
    .map((id) => `${page.el(id).textContent} ${page.el(id).title} ${page.el(id).getAttribute('aria-label') ?? ''}`).join(' ');
  // Every connection state the main process knows, with and without Windows network.
  for (const onLine of [true, false]) {
    navigator.onLine = onLine;
    for (const connection of ['ready', 'loading', 'reopening', 'unavailable', 'crashed', 'offline', '<img src=x>', 'no-such-state']) {
      push({ ...base, connection });
      assert.doesNotMatch(shown(), /Rede|rede|Conectando|Painel|Sem rede|Online|Sem conexão|Reabrindo|<img/, `${connection} online=${onLine}`);
      assert.equal(page.el('title').textContent, '', 'the page title is the panel H1, never the bar');
      assert.deepEqual([page.el('printers').hidden, page.el('printers').dataset.kind], [false, 'icon'], connection);
      assert.equal(page.el('zoom').hidden, true, connection);
    }
  }
  assert.doesNotMatch(shown(), /Pedidos/);
  for (const id of ['printers', 'zoom']) await page.el(id).click();
  assert.deepEqual(JSON.parse(JSON.stringify(actions)), [['devices'], ['zoom-reset']], 'no retry anywhere in the bar');
  await page.el('menu').click();
  // Anchors are built inside the page's realm; compare their data.
  assert.deepEqual(JSON.parse(JSON.stringify(actions.at(-1))), ['menu', { x: 8, y: 40 }], 'the menu drops from the button face');
});

test('title bar: the printer control says where to check, invites setup at zero, and zoom shows only off 100%', () => {
  let push;
  const page = run('titlebar.js', { navigator: { onLine: true }, window: { mawallChrome: {
    getState: () => new Promise(() => {}), onState: (callback) => { push = callback; }, action: async () => {} } } });
  const base = { theme: 'dark', connection: 'ready', zoomPercent: 100, focused: true };
  const none = { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 };
  const control = () => ({ hidden: page.el('printers').hidden, kind: page.el('printers').dataset.kind,
    text: page.el('printers-label').textContent });
  push({ ...base, printers: { configured: 2, total: 3, uncertain: 0, pending: none } });
  assert.deepEqual(control(), { hidden: false, kind: 'icon', text: '' });
  assert.equal(page.el('printers').getAttribute('aria-label'), 'Dispositivos: 2 de 3 funções com impressora');
  assert.equal(page.el('printers').title,
    'Dispositivos: impressoras e gaveta. 2 de 3 funções com impressora. A entrega à fila do Windows não confirma o papel.');
  assert.equal(page.el('live').textContent, '', 'nothing to announce at start while all is fine');
  push({ ...base, printers: { configured: 0, total: 3, uncertain: 0, pending: none } });
  assert.deepEqual(control(), { hidden: false, kind: 'setup', text: 'Configurar impressoras' });
  assert.equal(page.el('printers').getAttribute('aria-label'), 'Configurar impressoras em Dispositivos');
  assert.equal(page.el('printers').title, 'Nenhuma função tem impressora neste computador. Clique para abrir Dispositivos.');
  assert.equal(page.el('live').textContent, '');
  const receipt = /não confirmou o papel\. Até a conferência em Dispositivos, essa impressora não recebe novas impressões do painel\.$/;
  const cases = [
    [{ kitchen: 1 }, 1, 'Cozinha: conferir impressão', receipt], [{ kitchen: 2 }, 2, 'Cozinha: conferir 2 impressões', receipt],
    [{ bar: 1 }, 1, 'Bar: conferir impressão', receipt], [{ cashier: 3 }, 3, 'Caixa: conferir 3 impressões', receipt],
    [{ drawer: 1 }, 1, 'Gaveta: conferir abertura', /^A gaveta pode ter aberto ou não\. Até a conferência em Dispositivos, o MaWall não envia outra abertura\.$/],
    [{ drawer: 2 }, 2, 'Gaveta: conferir 2 aberturas', /gaveta pode ter aberto/],
    [{ test: 1 }, 1, 'Teste: conferir impressão', /^A folha de teste pode não ter saído\. Confira em Dispositivos; isso não bloqueia outras impressões\.$/],
    [{ kitchen: 1, bar: 2 }, 3, 'Conferir 3 impressões', /^Há envios que podem não ter saído\. Confira cada um em Dispositivos\.$/],
    [{ cashier: 1, drawer: 1 }, 2, 'Conferir 2 envios', /Há envios/],
    [{ kitchen: 1 }, 2, 'Conferir 2 impressões', /Há envios/], // a kind the summary doesn't recognize
    [null, 1, 'Conferir 1 impressão', /Há envios/], [null, 4, 'Conferir 4 impressões', /Há envios/],
  ];
  for (const [pending, uncertain, text, hint] of cases) {
    push({ ...base, printers: { configured: 1, total: 3, uncertain, pending: pending && { ...none, ...pending } } });
    assert.deepEqual(control(), { hidden: false, kind: 'uncertain', text }, text);
    assert.equal(page.el('printers').getAttribute('aria-label'), `${text}. Abrir Dispositivos para conferir.`);
    assert.match(page.el('printers').title, hint, text);
    assert.equal(page.el('live').textContent, `Atenção: ${text}. Confira em Dispositivos.`);
  }
  push({ ...base, printers: { configured: 1, total: 3, uncertain: 0, pending: none } });
  assert.equal(control().kind, 'icon');
  assert.equal(page.el('live').textContent, 'Nenhuma impressão a conferir.');
  for (const [percent, plus] of [[110, 'visible'], [173, 'visible'], [91, 'hidden'], [58, 'hidden']]) {
    push({ ...base, printers: { configured: 1, total: 3, uncertain: 0, pending: none }, zoomPercent: percent });
    assert.deepEqual([page.el('zoom').hidden, page.el('zoom').dataset.kind], [false, 'mode']);
    assert.equal(page.el('zoom-label').textContent, `${percent}%`);
    assert.equal(page.el('zoom-plus').getAttribute('visibility'), plus);
    assert.equal(page.el('zoom').getAttribute('aria-label'), `Zoom da tela em ${percent}%. Voltar para 100%`);
    assert.equal(page.el('zoom').title, `Zoom da tela: ${percent}%. Clique para voltar a 100% (Ctrl+0).`);
  }
  push({ ...base, printers: { configured: 1, total: 3, uncertain: 0, pending: none }, zoomPercent: 100, focused: false, theme: 'light' });
  assert.equal(page.el('zoom').hidden, true);
  assert.equal(page.el('bar').dataset.focused, 'false');
  assert.equal(page.document.documentElement.dataset.theme, 'light');
  assert.equal('switching' in page.document.documentElement.dataset, false, 'the theme switch ends at once');
});

test('unavailable page shows when the last attempt failed, or that the panel stopped, from the main process facts', async () => {
  const at = new Date(2026, 8, 24, 15, 12, 3).getTime();
  const open = async (facts) => {
    const page = run('unavailable.js', { navigator: { onLine: true }, window: { mawallUnavailable: {
      status: async () => facts, retry: () => new Promise(() => {}), openSettings: async () => {} } } });
    await settle();
    return page;
  };
  let page = await open({ reason: 'load-failed', failedAttempts: 1, lastFailedAt: at, crashedAt: null });
  assert.equal(page.el('notice').textContent, `A tentativa das ${new Date(at).toLocaleTimeString('pt-BR')} não abriu o painel.`);
  assert.equal(page.el('notice').dataset.tone, 'attention');
  page = await open({ reason: 'load-failed', failedAttempts: 3, lastFailedAt: at, crashedAt: null });
  assert.match(page.el('notice').textContent, /Foram 3 tentativas sem sucesso\.$/);
  // The network line says what Windows reports, now that the title bar doesn't.
  assert.deepEqual([page.el('network').hidden, page.el('network').textContent, page.el('network').dataset.tone],
    [false, 'O Windows informa rede, mas o painel não abriu.', 'attention']);
  const navigator = { onLine: false };
  const offline = run('unavailable.js', { navigator, window: { mawallUnavailable: {
    status: async () => null, retry: () => new Promise(() => {}), openSettings: async () => {} } } });
  assert.deepEqual([offline.el('network').textContent, offline.el('network').dataset.tone],
    ['O Windows informa que este computador está sem rede.', 'danger']);
  navigator.onLine = true;
  void offline.fire('online');
  assert.equal(offline.el('network').textContent, 'O Windows informa rede, mas o painel não abriu.');
  navigator.onLine = false;
  void offline.fire('offline');
  assert.equal(offline.el('network').dataset.tone, 'danger');
  page = await open({ reason: 'crashed', failedAttempts: 0, lastFailedAt: null, crashedAt: at });
  assert.match(page.el('notice').textContent, /^O painel parou neste computador às .+ Use Tentar novamente para reabrir/);
  // A stopped panel is not a network problem: its own headline, intro and taskbar title.
  assert.equal(page.el('headline').textContent, 'O painel do MaWall parou');
  assert.equal(page.el('intro').textContent,
    'Não é um problema de internet: o processo do painel parou neste computador. Use Tentar novamente para reabrir.');
  assert.equal(page.document.title, 'O painel parou — MaWall');
  assert.equal(page.el('network').hidden, true);
  page = await open({ reason: 'load-failed', failedAttempts: 0, lastFailedAt: null, crashedAt: null });
  assert.equal(page.el('notice').textContent, '');
  // One attempt per "online" event, none while another runs, button disabled meanwhile.
  let retries = 0;
  page = run('unavailable.js', { navigator: { onLine: true }, window: { mawallUnavailable: {
    status: async () => null, retry: () => { retries++; return new Promise(() => {}); }, openSettings: async () => {} } } });
  void page.fire('online');
  void page.fire('online');
  void page.el('retry').click();
  assert.equal(retries, 1);
  assert.equal(page.el('retry').disabled, true);
  assert.equal(page.el('notice').textContent, 'Conexão de rede voltou. Tentando abrir o MaWall…');
});

// ---- Mac: the main process marks the Mac in theme.css (--ml-os: mac); the pages read it, and
// without the mark (Windows, or this harness by default) every text stays the Windows one.

const onMac = { getComputedStyle: () => ({ getPropertyValue: (name) => (name === '--ml-os' ? ' mac' : '') }) };

function texts(node) {
  return [node.textContent ?? '', ...(node.children ?? []).flatMap(texts)].join(' ');
}

test('Mac: the title bar names the Mac queue and the ⌘0 shortcut; F10 is not promised', () => {
  let push;
  const bridge = { getState: () => new Promise(() => {}), onState: (callback) => { push = callback; }, action: async () => {} };
  const mac = run('titlebar.js', { navigator: { onLine: true }, window: { ...onMac, mawallChrome: bridge } });
  const none = { kitchen: 0, bar: 0, cashier: 0, drawer: 0, test: 0 };
  push({ theme: 'dark', zoomPercent: 110, focused: true, printers: { configured: 2, total: 3, uncertain: 0, pending: none } });
  assert.equal(mac.el('printers').title,
    'Dispositivos: impressoras e gaveta. 2 de 3 funções com impressora. A entrega à fila do Mac não confirma o papel.');
  assert.equal(mac.el('zoom').title, 'Zoom da tela: 110%. Clique para voltar a 100% (⌘0).');
  assert.equal(mac.el('menu').title, 'Menu do MaWall');
  push({ theme: 'dark', zoomPercent: 100, focused: true, printers: { configured: 1, total: 3, uncertain: 1, pending: { ...none, kitchen: 1 } } });
  assert.match(mac.el('printers').title, /^A entrega à fila do Mac não confirmou o papel\./);
  // Windows (no mark): the title bar keeps its exact texts.
  const windows = run('titlebar.js', { navigator: { onLine: true }, window: { mawallChrome: bridge } });
  push({ theme: 'dark', zoomPercent: 110, focused: true, printers: { configured: 2, total: 3, uncertain: 0, pending: none } });
  assert.equal(windows.el('zoom').title, 'Zoom da tela: 110%. Clique para voltar a 100% (Ctrl+0).');
  assert.equal(windows.el('menu').title, '', 'the HTML title (with F10) stays');
  // A page that cannot read styles falls back to Windows instead of breaking.
  const broken = run('titlebar.js', { navigator: { onLine: true }, window: { getComputedStyle: () => { throw new Error('x'); }, mawallChrome: bridge } });
  push({ theme: 'dark', zoomPercent: 100, focused: true, printers: { configured: 2, total: 3, uncertain: 0, pending: none } });
  assert.match(broken.el('printers').title, /fila do Windows/);
});

test('Mac: the unavailable page says what the Mac reports', () => {
  const status = { status: async () => null, retry: () => new Promise(() => {}), openSettings: async () => {} };
  const online = run('unavailable.js', { navigator: { onLine: true }, window: { ...onMac, mawallUnavailable: status } });
  assert.equal(online.el('network').textContent, 'O Mac informa rede, mas o painel não abriu.');
  const offline = run('unavailable.js', { navigator: { onLine: false }, window: { ...onMac, mawallUnavailable: status } });
  assert.equal(offline.el('network').textContent, 'O Mac informa que este computador está sem rede.');
});

test('Mac: Dispositivos speaks of the Mac queue in every status and message', async () => {
  const devices = (printers) => ({
    listPrinters: async () => printers, getRoutes: async () => ({ cashier: 'Caixa_B' }),
    getJournal: async () => [{ attemptId: '0123abcd-0000-4000-8000-00000000abcd', kind: 'receipt', role: 'cashier',
      printerName: 'Caixa_B', status: 'submitted', createdAt: 0 }],
  });
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
  const empty = run('settings.js', { navigator: {}, window: { ...onMac, mawallDevices: devices([]) } });
  await settle();
  assert.equal(empty.el('notice').textContent, 'Nenhuma impressora instalada no Mac. Instale o driver da térmica e atualize esta lista.');
  assert.match(texts(empty.el('journal')), /Enviado ao Mac/);
  const windows = run('settings.js', { navigator: {}, window: { mawallDevices: devices([]) } });
  await settle();
  assert.equal(windows.el('notice').textContent, 'Nenhuma impressora instalada no Windows. Instale o driver da térmica e atualize esta lista.');
  assert.match(texts(windows.el('journal')), /Enviado ao Windows/);
});

test('local pages name the system only through the Mac mark: no stray "Windows" left for a Mac user', () => {
  const ui = path.join(__dirname, '../src/ui');
  const pair = '<span class="os-win">Windows</span><span class="os-mac" hidden>Mac</span>';
  for (const file of ['settings.html', 'unavailable.html']) {
    const html = fs.readFileSync(path.join(ui, file), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const paired = html.split(pair).length - 1;
    assert.ok(paired >= 3, `${file}: ${paired} pairs`);
    assert.doesNotMatch(html.split(pair).join(''), /Windows/, `${file}: every "Windows" has its Mac pair`);
  }
  for (const file of ['settings.js', 'unavailable.js', 'titlebar.js']) {
    const code = fs.readFileSync(path.join(ui, file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    // Only the fallback name itself; every message uses ${SYSTEM}.
    assert.deepEqual(code.match(/Windows/g), ['Windows', 'Windows'], file);
  }
});

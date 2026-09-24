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
    getBoundingClientRect: () => ({ left: 1290.4, bottom: 36 }),
    click: () => Promise.all((listeners.click ?? []).map((listener) => listener({}))) };
}

function run(file, globals) {
  const elements = new Map();
  const windowListeners = {};
  const window = { innerWidth: 1440, innerHeight: 40, ...globals.window,
    addEventListener: (type, listener) => { (windowListeners[type] ??= []).push(listener); } };
  const document = { documentElement: { dataset: {} },
    getElementById: (id) => { if (!elements.has(id)) elements.set(id, element(id)); return elements.get(id); } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/ui', file), 'utf8'),
    { window, document, navigator: globals.navigator, Date, Number, Object, Math, Promise });
  return { el: (id) => document.getElementById(id), document,
    fire: (type) => Promise.all((windowListeners[type] ?? []).map((listener) => listener({}))) };
}

async function settle() { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); }

test('title bar connection chip says only what this computer knows, with a matching hint', async () => {
  let push;
  const navigator = { onLine: true };
  const actions = [];
  const page = run('titlebar.js', { navigator, window: { mawallChrome: {
    getState: () => new Promise(() => {}), onState: (callback) => { push = callback; },
    action: async (...args) => { actions.push(args); } } } });
  const base = { theme: 'dark', title: 'Pedidos', printers: { configured: 3, total: 3, uncertain: 0 }, zoomPercent: 100, focused: true };
  const chip = () => ({ text: page.el('connection-label').textContent, tone: page.el('connection').dataset.tone,
    hint: page.el('connection').title, actionable: page.el('connection').getAttribute('aria-disabled') === 'false' });
  const expected = {
    ready: ['Rede ok', 'success', /informa rede e o painel abriu/, false],
    loading: ['Conectando…', 'attention', /Abrindo o painel/, false],
    reopening: ['Reabrindo o painel', 'attention', /está sendo aberto de novo/, false],
    unavailable: ['Painel não abriu', 'danger', /não abriu.*Clique para tentar de novo/, true],
    crashed: ['Painel parou', 'danger', /parou neste computador.*Clique para reabrir/, true],
  };
  for (const [connection, [text, tone, hint, actionable]] of Object.entries(expected)) {
    push({ ...base, connection });
    const shown = chip();
    assert.equal(shown.text, text, connection); assert.equal(shown.tone, tone, connection);
    assert.match(shown.hint, hint, connection); assert.equal(shown.actionable, actionable, connection);
    assert.doesNotMatch(`${shown.text} ${shown.hint}`, /Online|Sem conexão/);
  }
  navigator.onLine = false;
  push({ ...base, connection: 'ready' });
  assert.deepEqual([chip().text, chip().tone, chip().actionable], ['Sem rede', 'danger', false]);
  assert.match(chip().hint, /sem rede/);
  push({ ...base, connection: 'unavailable' });
  assert.deepEqual([chip().text, chip().actionable], ['Sem rede', true]);
  push({ ...base, connection: 'crashed' });
  assert.equal(chip().text, 'Painel parou', 'a stopped panel is a local fact, with or without network');
  push({ ...base, connection: '<img src=x>' });
  assert.equal(chip().text, 'Sem rede');
  navigator.onLine = true;
  push({ ...base, connection: 'no-such-state' });
  assert.equal(chip().text, 'Conectando…');
  push({ ...base, connection: 'unavailable' });
  await page.el('connection').click();
  push({ ...base, connection: 'ready' });
  await page.el('connection').click();
  assert.deepEqual(actions, [['retry']], 'retry only from a state that offers it');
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
  page = await open({ reason: 'crashed', failedAttempts: 0, lastFailedAt: null, crashedAt: at });
  assert.match(page.el('notice').textContent, /^O painel parou neste computador às .+ Use Tentar novamente para reabrir/);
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

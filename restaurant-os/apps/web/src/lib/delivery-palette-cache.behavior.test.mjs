import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const { deliveryPalette } = await loadCompiledFixture(new URL('../components/delivery/geo-sim.ts', import.meta.url), {
  overrides: { '../../ui/formatters': { formatCurrency: () => '' } },
});

function fixture(t, { host = true } = {}) {
  const dom = new JSDOM(`<html data-theme="light"><head></head><body>${host ? '<div data-ui-version="2"></div>' : ''}</body></html>`);
  const saved = Object.fromEntries(['document', 'getComputedStyle'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  let reads = 0, revision = 0;
  globalThis.document = dom.window.document;
  globalThis.getComputedStyle = element => {
    reads++;
    const root = element.ownerDocument.documentElement;
    return { getPropertyValue: token => token === '--ros-info'
      ? root.style.getPropertyValue(token) || `${root.dataset.theme}-info-${revision}` : '' };
  };
  t.after(() => {
    dom.window.close();
    for (const [key, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { document: dom.window.document, reads: () => reads, changeTokens: () => revision++ };
}

test('alternancias quentes reutilizam as cores corretas dos dois temas', t => {
  const f = fixture(t), root = f.document.documentElement;
  const light = deliveryPalette();
  assert.equal(light.routeSelected, 'light-info-0');
  root.dataset.theme = 'dark'; const dark = deliveryPalette();
  assert.equal(dark.routeSelected, 'dark-info-0');
  for (const theme of ['light', 'dark', 'light', 'dark']) {
    root.dataset.theme = theme; root.style.colorScheme = theme;
    root.classList.add('ros-theme-transition');
    assert.equal(deliveryPalette(), theme === 'light' ? light : dark);
    root.classList.remove('ros-theme-transition');
    assert.equal(deliveryPalette(), theme === 'light' ? light : dark);
  }
  assert.equal(f.reads(), 2, 'nao resolve estilo durante as alternancias quentes');
});

test('fallback da raiz tambem ignora somente a classe temporaria de snapshot', t => {
  const f = fixture(t, { host: false }), root = f.document.documentElement;
  const light = deliveryPalette();
  root.classList.add('ros-theme-transition');
  assert.equal(deliveryPalette(), light);
  root.classList.remove('ros-theme-transition'); root.classList.add('palette-custom');
  assert.notEqual(deliveryPalette(), light);
  assert.equal(f.reads(), 2);
});

test('freeze temporario preserva os caches dos dois temas e classes reais ainda invalidam', t => {
  const f = fixture(t), root = f.document.documentElement;
  const light = deliveryPalette();
  root.dataset.theme = 'dark'; const dark = deliveryPalette();
  root.classList.add('ros-theme-transition', 'ros-theme-freeze');
  assert.equal(deliveryPalette(), dark);
  root.dataset.theme = 'light';
  assert.equal(deliveryPalette(), light);
  root.classList.remove('ros-theme-transition', 'ros-theme-freeze');
  assert.equal(deliveryPalette(), light);
  root.dataset.theme = 'dark';
  assert.equal(deliveryPalette(), dark);
  assert.equal(f.reads(), 2, 'entrada e limpeza do freeze nao resolvem os tokens novamente');
  root.classList.add('ros-theme-freeze-custom');
  assert.notEqual(deliveryPalette(), dark, 'a exclusao da assinatura exige o nome temporario exato');
  assert.equal(f.reads(), 3);
});

test('tokens inline e folhas novas invalidam os dois temas sem usar cores antigas', t => {
  const f = fixture(t), root = f.document.documentElement;
  const original = deliveryPalette();
  root.style.setProperty('--ros-info', '#123456');
  assert.equal(deliveryPalette().routeSelected, '#123456');
  root.style.removeProperty('--ros-info'); f.changeTokens();
  const style = f.document.createElement('style'); style.textContent = 'body { color: red }';
  f.document.head.append(style);
  const changed = deliveryPalette();
  assert.equal(changed.routeSelected, 'light-info-1');
  assert.notEqual(changed, original);
  f.changeTokens(); style.textContent = 'body { color: blue }';
  assert.equal(deliveryPalette().routeSelected, 'light-info-2', 'troca de folha existente muda sua identidade');
  assert.equal(f.reads(), 4);
});

test('substituir o host nao reutiliza a paleta de um host antigo', t => {
  const f = fixture(t), previous = deliveryPalette();
  const host = f.document.querySelector('[data-ui-version="2"]');
  host.replaceWith(host.cloneNode()); f.changeTokens();
  assert.equal(deliveryPalette().routeSelected, 'light-info-1');
  assert.notEqual(deliveryPalette(), previous);
  assert.equal(f.reads(), 2);
});

test('a prioridade de um estilo inline tambem invalida a paleta', t => {
  const f = fixture(t), root = f.document.documentElement;
  // O CSSOM do jsdom nao conserva !important em custom properties. Uma
  // propriedade padrao exercita a mesma assinatura com prioridade real.
  root.style.setProperty('color', 'red');
  const normal = deliveryPalette();
  root.style.setProperty('color', 'red', 'important');
  assert.equal(root.style.getPropertyPriority('color'), 'important');
  assert.notEqual(deliveryPalette(), normal);
  assert.equal(deliveryPalette().routeSelected, 'light-info-0');
  assert.equal(f.reads(), 2);
});

test('documentos e fallback sem DOM nao compartilham paleta', t => {
  const f = fixture(t);
  const first = deliveryPalette();
  delete globalThis.document;
  assert.equal(deliveryPalette().routeSelected, '#2458b8');
  const other = new JSDOM('<html data-theme="light"><body><div data-ui-version="2"></div></body></html>');
  t.after(() => other.window.close());
  globalThis.document = other.window.document;
  assert.notEqual(deliveryPalette(), first);
  globalThis.document = f.document;
  assert.equal(deliveryPalette(), first);
  assert.equal(f.reads(), 2);
});

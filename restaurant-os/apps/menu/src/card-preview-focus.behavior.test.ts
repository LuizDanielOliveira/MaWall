import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { React, act, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const { useCardPreviewFocus } = loadComponent(fileURLToPath(new URL('./state/card-preview-focus.ts', import.meta.url)));
function Preview({ enabled = true }: { enabled?: boolean }) {
  const root = React.useRef(null);
  const [field, setField] = React.useState(null);
  const back = useCardPreviewFocus(root, { cardNumber: 'safe-number', expirationDate: 'safe-expiry', securityCode: 'safe-cvc' }, enabled, setField);
  return React.createElement('section', { ref: root },
    React.createElement('output', { 'data-back': String(back), 'data-field': String(field) }),
    React.createElement('div', { id: 'safe-number', className: 'shop-cardpay__secure-field' }, React.createElement('iframe')),
    React.createElement('div', { id: 'safe-cvc', className: 'shop-cardpay__secure-field' }, React.createElement('iframe')),
    React.createElement('div', { id: 'safe-expiry', className: 'shop-cardpay__secure-field' }, React.createElement('iframe')),
    React.createElement('input', { autoComplete: 'cc-name' }),
    React.createElement('div', { className: 'shop-cardpay__preview' }, React.createElement('button', { type: 'button' }, 'Virar')),
  );
}
const settle = (ms = 130) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });

test('a silent direct secure-iframe focus switch updates the preview without entering either frame', async () => {
  const original = Object.getOwnPropertyDescriptor(document, 'activeElement');
  let active: Element | null = document.body;
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => active });
  const screen = await mount(Preview, {});
  let parentEvents = 0;
  const count = () => { parentEvents += 1; };
  window.addEventListener('blur', count); window.addEventListener('focus', count); document.addEventListener('focusin', count);
  try {
    const number = screen.element.querySelector('#safe-number iframe')!;
    const cvc = screen.element.querySelector('#safe-cvc iframe')!;
    for (const frame of [number, cvc]) {
      for (const property of ['contentDocument', 'contentWindow']) Object.defineProperty(frame, property, { get() { throw Error('Preview entered a secure frame'); } });
    }
    active = number;
    await act(async () => { window.dispatchEvent(new window.Event('blur')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-back'), 'false');
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'number');
    const eventsBefore = parentEvents;
    // Chromium can change this outer DOM property with no parent focus event.
    active = cvc;
    await settle();
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-back'), 'true');
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'cvc');
    active = number;
    await settle();
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-back'), 'false');
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'number');
    assert.equal(parentEvents, eventsBefore);
    active = screen.element.querySelector('#safe-expiry iframe')!;
    await settle();
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'expiry');
    active = screen.element.querySelector('input')!;
    await act(async () => { document.dispatchEvent(new window.Event('focusin')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'holder');
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-back'), 'false');
    active = screen.element.querySelector('.shop-cardpay__preview button')!;
    await act(async () => { document.dispatchEvent(new window.Event('focusin')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'null');
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-back'), 'null', 'manual preview owns its face again');
  } finally {
    await screen.unmount();
    window.removeEventListener('blur', count); window.removeEventListener('focus', count); document.removeEventListener('focusin', count);
    if (original) Object.defineProperty(document, 'activeElement', original); else delete (document as unknown as Record<string, unknown>).activeElement;
  }
});

test('secure-frame watching stops outside the field, while hidden, when disabled and on unmount', async () => {
  const activeDescriptor = Object.getOwnPropertyDescriptor(document, 'activeElement');
  const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');
  let active: Element | null = document.body;
  let visibility = 'visible';
  Object.defineProperty(document, 'activeElement', { configurable: true, get: () => active });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  const nativeSet = window.setTimeout.bind(window), nativeClear = window.clearTimeout.bind(window);
  const pending = new Set<number>();
  window.setTimeout = ((handler: () => void, delay?: number) => {
    const id = nativeSet(() => { pending.delete(id); handler(); }, delay);
    if (delay === 100) pending.add(id);
    return id;
  }) as typeof window.setTimeout;
  window.clearTimeout = (id?: number) => { if (id !== undefined) pending.delete(id); nativeClear(id); };
  const screen = await mount(Preview, { enabled: false });
  try {
    active = screen.element.querySelector('#safe-cvc iframe')!;
    await act(async () => { window.dispatchEvent(new window.Event('blur')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(pending.size, 0);
    await screen.render({ enabled: true });
    assert.equal(pending.size, 1);
    visibility = 'hidden';
    await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')); });
    assert.equal(pending.size, 0);
    visibility = 'visible';
    await act(async () => { document.dispatchEvent(new window.Event('visibilitychange')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(pending.size, 1);
    active = document.body;
    await settle();
    assert.equal(pending.size, 0);
    active = screen.element.querySelector('#safe-cvc iframe')!;
    await act(async () => { window.dispatchEvent(new window.Event('blur')); await new Promise(resolve => setTimeout(resolve, 10)); });
    assert.equal(pending.size, 1);
    await screen.render({ enabled: false });
    assert.equal(pending.size, 0);
    assert.equal(screen.element.querySelector('output')!.getAttribute('data-field'), 'null');
    await screen.render({ enabled: true });
    assert.equal(pending.size, 1);
    await screen.unmount();
    assert.equal(pending.size, 0);
    await settle();
    assert.equal(pending.size, 0);
  } finally {
    await screen.unmount();
    window.setTimeout = nativeSet; window.clearTimeout = nativeClear;
    if (activeDescriptor) Object.defineProperty(document, 'activeElement', activeDescriptor); else delete (document as unknown as Record<string, unknown>).activeElement;
    if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor); else delete (document as unknown as Record<string, unknown>).visibilityState;
  }
});

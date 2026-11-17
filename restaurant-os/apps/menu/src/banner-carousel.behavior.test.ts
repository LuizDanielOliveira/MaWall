import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { act, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

function fixture(reducedMotion = false) {
  // Loja publica 2.0 (17/11/2026): banner sem destino no cardapio some (liveHomeTargets),
  // entao o carrossel medido aqui aponta para um produto que EXISTE.
  const shell = { store: { banners: [0, 1, 2].map(index => ({ id: `b${index}`, title: `Destaque ${index}`, targetKind: 'PRODUCT', targetRef: 'p' })) },
    categories: [{ id: 'c', name: 'C', items: [{ id: 'p' }] }], openProduct() {}, reducedMotion, wideViewport: false, paymentOpen: false, modal: null };
  const { BannerCarousel } = loadComponent(fileURLToPath(new URL('./components/BannerCarousel.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell },
  });
  return { shell, BannerCarousel };
}

test('banner autoplay moves back and forth, pauses during reading and dragging, and has no visible pause action', async () => {
  const previousRequest = window.requestAnimationFrame, previousCancel = window.cancelAnimationFrame;
  const previousNow = performance.now;
  let key = 0, now = performance.now();
  performance.now = () => now;
  const frames = new Map<number, FrameRequestCallback>();
  const positions: number[] = [];
  window.requestAnimationFrame = callback => { frames.set(++key, callback); return key; };
  window.cancelAnimationFrame = id => { frames.delete(id); };
  const state = fixture();
  const screen = await mount(state.BannerCarousel);
  const rail = screen.element.querySelector<HTMLDivElement>('.shop-banners__rail')!;
  [...rail.children].forEach((child, index) => Object.defineProperty(child, 'offsetLeft', { value: 16 + index * 236 }));
  rail.scrollTo = ({ left }: ScrollToOptions) => { positions.push(left!); rail.scrollLeft = left!; rail.dispatchEvent(new Event('scroll')); };
  const tick = async (delta = 4300) => act(async () => {
    now += delta;
    const pending = [...frames.values()]; frames.clear();
    pending.forEach(callback => callback(now));
  });
  const dispatch = async (type: string) => act(async () => rail.dispatchEvent(new window.MouseEvent(type, { bubbles: true })));
  try {
    assert.equal(screen.element.querySelector('.shop-banners__pause'), null);
    await tick(); await tick(); await tick(); await tick();
    assert.deepEqual(positions, [236, 472, 236, 0]);
    await act(async () => rail.focus());
    await tick(20000);
    assert.equal(positions.length, 4, 'focused content stays still while it is read');
    await act(async () => rail.blur());
    await dispatch('pointerdown');
    await tick(20000);
    assert.equal(positions.length, 4, 'a long press never scrolls under the finger');
    await dispatch('pointerup');
    await tick(8500);
    await tick();
    assert.equal(positions.at(-1), 236);
    await act(async () => rail.dispatchEvent(new window.KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true })));
    const pausedCount = positions.length;
    await tick(20000);
    assert.equal(positions.length, pausedCount);
    assert.match(document.getElementById(rail.getAttribute('aria-describedby')!)!.textContent!, /pausados/);
  } finally {
    await screen.unmount();
    assert.equal(frames.size, 0);
    window.requestAnimationFrame = previousRequest;
    window.cancelAnimationFrame = previousCancel;
    performance.now = previousNow;
  }
});

test('reduced motion and desktop layouts do not schedule autoplay', async () => {
  const previousRequest = window.requestAnimationFrame;
  let requested = 0;
  window.requestAnimationFrame = () => { requested++; return 1; };
  const state = fixture(true);
  const screen = await mount(state.BannerCarousel);
  try {
    assert.equal(requested, 0);
    state.shell.reducedMotion = false;
    state.shell.wideViewport = true;
    await screen.render({});
    assert.equal(requested, 0);
    assert.equal(screen.element.querySelector('.shop-banners__pause'), null);
  } finally { await screen.unmount(); window.requestAnimationFrame = previousRequest; }
});

test('banner cujo alvo nao existe no cardapio carregado some, em vez de virar cartao morto', async () => {
  const state = fixture(true);
  state.shell.store.banners = [
    { id: 'vivo', title: 'Vivo', targetKind: 'PRODUCT', targetRef: 'p' },
    { id: 'morto', title: 'Morto', targetKind: 'PRODUCT', targetRef: 'retirado' },
    { id: 'nada', title: 'Nada', targetKind: 'NONE', targetRef: null },
  ] as never;
  const screen = await mount(state.BannerCarousel);
  try {
    const cards = [...screen.element.querySelectorAll('.shop-banner')];
    assert.deepEqual(cards.map(card => card.querySelector('strong')?.textContent), ['Vivo']);
    assert.equal(cards[0].tagName, 'BUTTON');
  } finally { await screen.unmount(); }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { act, click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

const store = {
  slug: 'design', name: 'Design', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo',
  prepMinutes: { min: 20, max: 40 }, delivery: { extraMinutes: 15, freeAboveCents: null },
  fulfillment: { pickup: true, delivery: true }, capabilities: { reviews: true },
  rating: { average: 4.7, count: 20 },
};
/*
 * A PROXIMA ABERTURA E SEMPRE FUTURA (integracao R1/R2, 02/10/2026). A tela so
 * escreve "Abre hoje/amanha as 11:00" para um horario que ainda nao passou
 * (`nextOpenView(nextOpenAt, Date.now(), ...)`), entao a data fixa
 * '2026-10-02T14:00:00Z' que estava aqui virou bomba-relogio: o teste ficou
 * vermelho sozinho as 11:00 de Sao Paulo do proprio dia 02/10, sem nenhuma
 * mudanca de codigo. Agora: o proximo 11:00 de Sao Paulo (UTC-3, sem horario
 * de verao) a partir do relogio real — a mesma frase, hoje ou amanha.
 */
const nextElevenInSaoPaulo = (() => {
  const now = Date.now();
  const today = new Date(now);
  const at = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate(), 14);
  return new Date(at > now ? at : at + 86_400_000).toISOString();
})();
const closed = { state: 'closed', reason: 'CLOSED_BY_SCHEDULE', nextOpenAt: nextElevenInSaoPaulo, serverNow: new Date().toISOString(), staleAt: null };
const { StoreHero, StoreStatusChips } = loadComponent(fileURLToPath(new URL('./components/StoreIdentity.tsx', import.meta.url)));

test('the home cover stays still inside its hero while the page scrolls', async () => {
  const previousRequest = window.requestAnimationFrame;
  const previousCancel = window.cancelAnimationFrame;
  const previousMatchMedia = window.matchMedia;
  const scrollDescriptor = Object.getOwnPropertyDescriptor(window, 'scrollY');
  const frames = new Map<number, FrameRequestCallback>();
  let nextFrame = 0;
  window.requestAnimationFrame = (callback) => { frames.set(++nextFrame, callback); return nextFrame; };
  window.cancelAnimationFrame = (key) => { frames.delete(key); };
  window.matchMedia = (query) => ({ matches: false, media: query } as MediaQueryList);
  const screen = await mount(StoreHero, { store: { ...store, coverUrl: 'https://example.test/cover.jpg' }, availability: closed, onOpenInfo: () => {} });
  try {
    const art = screen.element.querySelector<HTMLElement>('.shop-homehero__art')!;
    const cover = art.querySelector('img')!;
    for (const scrollY of [80, 320, 960, 0]) {
      await act(async () => {
        Object.defineProperty(window, 'scrollY', { configurable: true, value: scrollY });
        window.dispatchEvent(new Event('scroll'));
        const pending = [...frames.values()];
        frames.clear();
        for (const callback of pending) callback(performance.now());
      });
      assert.equal(art.style.transform, '', `cover must not translate at scrollY=${scrollY}`);
      assert.equal(art.querySelector('img'), cover);
      assert.equal(screen.element.querySelector('h1')?.textContent, store.name);
    }
    assert.equal(nextFrame, 0, 'the decorative cover schedules no scroll animation');
  } finally {
    await screen.unmount();
    window.requestAnimationFrame = previousRequest;
    window.cancelAnimationFrame = previousCancel;
    window.matchMedia = previousMatchMedia;
    if (scrollDescriptor) Object.defineProperty(window, 'scrollY', scrollDescriptor);
  }
});

test('compact home pickup hint keeps its full accessible text and leaves default checkout hints unchanged', async () => {
  const { FulfillmentPicker } = loadComponent(fileURLToPath(new URL('./screens/FulfillmentPicker.tsx', import.meta.url)));
  const note = 'Rua Francisco Furlan 111, Sorocaba - São Paulo';
  const props = { value: 'PICKUP', available: { pickup: true, delivery: true }, onChange: () => {}, note };
  const screen = await mount(FulfillmentPicker, props);
  try {
    assert.equal(screen.element.querySelector('.shop-fulfillment__note--compact'), null);
    assert.equal(screen.element.querySelector('[role="status"]')?.textContent, note);
    await screen.render({ ...props, noteCompact: true });
    const text = screen.element.querySelector('.shop-fulfillment__note-text')!;
    assert.equal(text.textContent, note);
    assert.equal(text.getAttribute('title'), note);
    assert.equal(screen.element.querySelector<HTMLInputElement>('input[value="PICKUP"]')?.checked, true);
    await screen.render({ ...props, available: { pickup: true, delivery: false }, noteCompact: true });
    assert.equal(screen.element.querySelector('.shop-fulfillment__solo .shop-fulfillment__note-text')?.textContent, note);
  } finally { await screen.unmount(); }
});

test('home status distinguishes confirmed closure from unknown/stale and keeps branch ETA and real rating', async () => {
  const screen = await mount(StoreStatusChips, { store, availability: closed, fulfillment: 'DELIVERY' });
  try {
    assert.equal(screen.element.querySelector('.shop-homechip.is-closed')?.textContent, 'Fechado');
    assert.match(screen.element.querySelector('.shop-homechip--time')!.textContent!, /35–55 min/);
    assert.equal(screen.element.querySelector('.shop-homechip--rating')?.textContent, '4,7');
    await screen.render({ store, availability: { ...closed, state: 'open' }, fulfillment: 'PICKUP', promo: true });
    assert.equal(screen.element.querySelector('.shop-homechip.is-open')?.textContent, 'Aberto agora');
    assert.match(screen.element.querySelector('.shop-homechip--time')!.textContent!, /20–40 min/);
    await screen.render({ store, availability: { ...closed, state: 'unknown' }, fulfillment: 'PICKUP' });
    assert.equal(screen.element.querySelector('.is-open, .is-closed'), null);
    assert.ok(screen.element.querySelector('.shop-homechip--pending'));
    await screen.render({ store: { ...store, capabilities: { reviews: false } }, availability: { ...closed, state: 'stale' }, fulfillment: 'PICKUP' });
    assert.ok(screen.element.querySelector('.shop-homechip.is-stale'));
    assert.equal(screen.element.querySelector('.shop-homechip--rating'), null);
  } finally { await screen.unmount(); }
});

test('closed home separates the real next opening from the heading and schedules only when permitted', async () => {
  let checkout = 0;
  const shell = { store, availability: closed, fulfillment: 'PICKUP', table: { state: 'none' }, canScheduleWhenClosed: true, enterCheckout: () => { checkout++; } };
  const { HomeContent } = loadComponent(fileURLToPath(new URL('./components/HomeContent.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell },
    './StoriesRail': { StoriesRail: () => null },
    './BannerCarousel': { BannerCarousel: () => null },
  });
  const screen = await mount(HomeContent);
  try {
    const notice = screen.element.querySelector('.shop-home-aviso')!;
    assert.ok(notice.querySelector('strong')?.textContent?.includes('fechada'));
    assert.ok(!notice.querySelector('strong')?.textContent?.includes('11:00'));
    assert.match(notice.querySelector('.shop-home-aviso__opening')!.textContent!, /11:00/);
    await click(notice.querySelector('button'));
    assert.equal(checkout, 1);
    shell.store = { ...store, schedule: { enabled: false } } as typeof store;
    await screen.render({});
    assert.equal(screen.element.querySelector('.shop-home-aviso button'), null, 'published scheduling false overrides any stale shell CTA permission');
    assert.doesNotMatch(screen.element.querySelector('.shop-home-aviso')!.textContent!, /agende|Agendar/);
    assert.match(screen.element.querySelector('.shop-home-aviso__opening')!.textContent!, /11:00/);
    shell.canScheduleWhenClosed = false;
    await screen.render({});
    assert.equal(screen.element.querySelector('.shop-home-aviso button'), null);
    assert.equal(checkout, 1);
  } finally { await screen.unmount(); }
});

test('c3: a capa recorta pelo ponto focal que o dono marcou; sem ponto, o centro de sempre', async () => {
  const focal = await mount(StoreHero, { store: { ...store, coverUrl: 'https://example.test/cover.jpg', coverFocal: { x: 22, y: 81 } }, availability: closed, onOpenInfo: () => {} });
  try {
    assert.equal(focal.element.querySelector<HTMLImageElement>('.shop-cover img')!.style.objectPosition, '22% 81%');
  } finally { await focal.unmount(); }
  const plain = await mount(StoreHero, { store: { ...store, coverUrl: 'https://example.test/cover.jpg' }, availability: closed, onOpenInfo: () => {} });
  try {
    assert.equal(plain.element.querySelector<HTMLImageElement>('.shop-cover img')!.style.objectPosition, '');
  } finally { await plain.unmount(); }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { act, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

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

/*
 * A MESA NAO ACHADA NAO REPETE "LEIA O QR" (revisao de UX da R3, m4): a nota
 * do seletor e para quem ainda nao leu o QR; quem leu e falhou ja tem o aviso
 * "Nao achamos esta mesa." com a saida, logo abaixo.
 */
test('table picked but not found hides the "read the QR" note; a table still loading keeps it', async () => {
  const { FulfillmentPicker } = loadComponent(fileURLToPath(new URL('./screens/FulfillmentPicker.tsx', import.meta.url)));
  const props = { value: 'PICKUP', available: { pickup: true, delivery: true }, onChange: () => {}, onTable: () => {},
    table: { available: true, selected: true, label: null, failed: true } };
  const screen = await mount(FulfillmentPicker, props);
  try {
    assert.equal(screen.element.querySelector<HTMLInputElement>('input[value="TABLE"]')?.checked, true);
    assert.equal(screen.element.querySelector('[role="status"]'), null);
    assert.doesNotMatch(screen.element.textContent ?? '', /Leia o QR/);
    await screen.render({ ...props, table: { ...props.table, failed: false } });
    assert.match(screen.element.querySelector('[role="status"]')?.textContent ?? '', /Leia o QR code da mesa para pedir\./);
  } finally { await screen.unmount(); }
});

test('home status distinguishes confirmed closure from unknown/stale and keeps branch ETA and real rating', async () => {
  const screen = await mount(StoreStatusChips, { store, availability: closed, fulfillment: 'DELIVERY' });
  try {
    // v7 (19/11/2026): fechada HOJE, a etiqueta diz quando abre ("Fechado · abre 11h"); a proxima
    // abertura do fixture e as 11:00 de hoje ou de amanha, conforme a hora em que o teste roda.
    assert.match(screen.element.querySelector('.shop-homechip.is-closed')?.textContent ?? '', /^Fechado(?: · abre 11h)?$/);
    await screen.render({ store, availability: { ...closed, nextOpenAt: null }, fulfillment: 'DELIVERY' });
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

/*
 * A LOJA FECHADA NAO OFERECE AGENDAR (decisao do dono de 02/10/2026, D-R3-2)
 * e o aviso cabe em DUAS LINHAS (pedido do dono de 03/10/2026): a manchete
 * leva a proxima abertura real ("Fechado · abre hoje às 11:00", no masculino
 * do selo "Fechado" e da lei — revisao de UX da R3, m3) e a frase de
 * baixo diz a saida. Nenhum botao, mesmo com a filial publicando agendamento
 * ligado (o padrao do cadastro) ou com uma permissao velha na casca. Cada
 * variante (outro dia, pausa, sem horario, status velho, pedidos desligados)
 * tem a sua frase curta — o gate de navegador mede as duas linhas.
 */
test('closed home fits in two lines: the next opening rides in the heading and nothing offers scheduling', async () => {
  let checkout = 0;
  const shell = { store: { ...store, schedule: { enabled: true } } as typeof store, availability: closed, fulfillment: 'PICKUP', table: { state: 'none' }, canScheduleWhenClosed: true, enterCheckout: () => { checkout++; } };
  const { HomeContent } = loadComponent(fileURLToPath(new URL('./components/HomeContent.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell },
    './StoriesRail': { StoriesRail: () => null },
    './BannerCarousel': { BannerCarousel: () => null },
  });
  const screen = await mount(HomeContent);
  const heading = () => screen.element.querySelector('.shop-home-aviso strong')?.textContent ?? '';
  const hint = () => screen.element.querySelector('.shop-home-aviso > p:not(.shop-home-aviso__heading)')?.textContent ?? '';
  try {
    const notice = screen.element.querySelector('.shop-home-aviso')!;
    // Duas frases e so: a manchete (com a hora) e a saida.
    assert.equal(notice.querySelectorAll(':scope > p').length, 2);
    assert.match(heading(), /^Fechado · abre (hoje|amanhã) às 11:00$/);
    assert.equal(hint(), 'Veja o cardápio e peça quando abrir.');
    assert.equal(notice.querySelector('button'), null);
    assert.doesNotMatch(notice.textContent!, /agende|Agendar/);
    assert.equal(checkout, 0);
    // Outro dia da semana: "sexta", nunca "sexta-feira" (a manchete cabe numa linha).
    const later = new Date(Date.parse(closed.nextOpenAt) + 3 * 86_400_000).toISOString();
    shell.availability = { ...closed, nextOpenAt: later };
    await screen.render({});
    assert.match(heading(), /^Fechado · abre [a-zçáé]+ às 11:00$/);
    assert.doesNotMatch(heading(), /-feira/);
    // Pausa sem hora de volta: nao promete "quando abrir".
    shell.availability = { ...closed, reason: 'CLOSED_BY_PAUSE', nextOpenAt: null };
    await screen.render({});
    assert.equal(heading(), 'Pedidos pausados agora');
    assert.equal(hint(), 'Veja o cardápio e tente mais tarde.');
    // Fechada sem horario publicado.
    shell.availability = { ...closed, reason: 'NO_SHIFT', nextOpenAt: null };
    await screen.render({});
    assert.equal(heading(), 'Fechado agora');
    // Status velho: confere, sem acusar fechada.
    shell.availability = { ...closed, state: 'stale', nextOpenAt: null };
    await screen.render({});
    assert.equal(heading(), 'Conferindo o horário da loja');
    assert.equal(hint(), 'Veja o cardápio enquanto isso.');
    // Retirada e entrega desligadas com a loja aberta: a frase de baixo e a
    // dela (antes caia na do status velho, que falava de "status voltar").
    shell.availability = { ...closed, state: 'open', nextOpenAt: null };
    shell.store = { ...shell.store, fulfillment: { pickup: false, delivery: false } };
    await screen.render({});
    assert.equal(heading(), 'Sem pedidos pelo site agora');
    assert.equal(hint(), 'Veja o cardápio ou fale com a loja.');
  } finally { await screen.unmount(); }
});

/*
 * A MESA QUE NAO FOI ACHADA (captura do dono, 03/10/2026): manchete curta, a
 * saida na mesma frase e o "Tentar novamente" em linha propria (`.is-action`),
 * nunca espremido ao lado do texto. Sem a capacidade, so a frase, sem botao.
 */
test('table notice: short headline plus way out, retry on its own row only when the table capability is on', async () => {
  let retried = 0;
  const shell = { store: { ...store, capabilities: { ...store.capabilities, table: true }, fulfillment: { pickup: true, delivery: true, table: true } } as typeof store, availability: { ...closed, state: 'open' }, fulfillment: 'PICKUP', table: { state: 'unavailable' }, retryTable: () => { retried++; } };
  const { HomeContent } = loadComponent(fileURLToPath(new URL('./components/HomeContent.tsx', import.meta.url)), {
    '../state/shop-shell': { useShopShell: () => shell },
    './StoriesRail': { StoriesRail: () => null },
    './BannerCarousel': { BannerCarousel: () => null },
  });
  const screen = await mount(HomeContent);
  try {
    const notice = screen.element.querySelector('.shop-home-aviso')!;
    assert.ok(notice.classList.contains('is-action'));
    assert.equal(notice.querySelector('strong')?.textContent, 'Não achamos esta mesa.');
    assert.equal(notice.querySelector('p')?.textContent, 'Não achamos esta mesa. Leia o QR de novo ou chame a equipe.');
    const button = notice.querySelector('button')!;
    assert.equal(button.textContent, 'Tentar novamente');
    button.click();
    assert.equal(retried, 1);
    shell.store = { ...shell.store, capabilities: { ...shell.store.capabilities, table: false } };
    await screen.render({});
    const off = screen.element.querySelector('.shop-home-aviso')!;
    assert.ok(!off.classList.contains('is-action'));
    assert.equal(off.querySelector('button'), null);
    assert.equal(off.textContent, 'Esta filial não aceita pedido na mesa.');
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

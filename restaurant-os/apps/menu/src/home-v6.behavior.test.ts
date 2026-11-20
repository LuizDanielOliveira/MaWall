import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { click, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

/*
 * O INICIO DA LOJA PUBLICA 2.0 (grupo A, 17/11/2026), montado de verdade:
 * faixa "Presente da casa", trilho de sabores, "Oi de novo", busca por
 * ingrediente, folha "N cardapios" e o cardapio com o trilho no lugar dos
 * cartoes da pizza montavel.
 */
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const store = {
  slug: 'dom', name: 'Dom Vitório', currency: 'BRL', locale: 'pt-BR', timezone: 'America/Sao_Paulo', logoUrl: null,
  prepMinutes: { min: 20, max: 40 }, minOrderCents: 0, fulfillment: { pickup: true, delivery: true },
  capabilities: { coupon: true, addressMap: false },
  welcomeCoupon: { code: 'BEMVINDO10', headline: 'Presente', percentOff: 10, amountOffCents: null, minSubtotalCents: 6000, endsAt: null, firstOrderOnly: true },
};
const option = (id: string, name: string, priceCents: number, extra: Record<string, unknown> = {}) => ({ id, name, priceCents, available: true, imageUrl: `https://img.test/${id}.jpg`, description: null, ...extra });
const group = (id: string, max: number, options: unknown[]) => ({ id, name: 'Sabores', description: null, minSelected: 1, maxSelected: max, required: true, rule: '', options });
const grande = { id: 'g', name: 'Pizza Salgada Grande (até 2 sabores)', description: 'Pizza com até 2 sabores e 8 fatias', priceCents: 0, imageUrl: null, available: true, builderKind: 'HALF_AND_HALF', modifierGroups: [
  group('gs', 2, [option('cal', 'Calabresa', 5490, { description: 'Molho, calabresa e cebola.' }), option('fra', 'Frango', 6290, { description: 'Frango com catupiry.' }), option('esg', 'Atum', 6990, { available: false })]),
] };
const broto = { id: 'b', name: 'Pizza Salgada Broto', description: null, priceCents: 0, imageUrl: null, available: true, modifierGroups: [group('bs', 1, [option('bcal', 'Calabresa', 3290), option('bfra', 'Frango', 3790), option('besg', 'Atum', 3990)])] };
const coca = { id: 'coca', name: 'Coca-Cola 2 L', description: 'Gelada', priceCents: 2000, imageUrl: null, available: true, modifierGroups: [] };
const categories = [{ id: 'pz', name: 'Pizzas salgadas', items: [broto, grande] }, { id: 'beb', name: 'Bebidas', items: [coca] }];

test('Presente da casa: o cupom real, Pegar guarda o codigo, e os dois rotulos moram no botao o tempo todo', async () => {
  const taken: string[] = []; let told = 0;
  const shell = { store, couponCode: '', setCouponCode: (code: string) => { taken.push(code); shell.couponCode = code; } };
  const { GiftStrip } = loadComponent(here('./components/GiftStrip.tsx'), { '../state/shop-shell': { useShopShell: () => shell } });
  const screen = await mount(GiftStrip, { visible: true, onTake: () => { told++; } });
  try {
    const strip = screen.element.querySelector('.shop-gift')!;
    assert.match(strip.textContent!, /^10%OFFPresente da casa1º\u00a0pedido · mín\.\u00a0R\$\u00a060(?!,)/);
    const button = strip.querySelector('button')!;
    // O botao nunca troca de filho: "Pegar" e "Pego" estao la nos dois
    // estados, um escondido — a largura (fixa no CSS) nao depende do rotulo.
    assert.equal(button.querySelectorAll('.shop-gift__label').length, 2);
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    await click(button);
    assert.deepEqual(taken, ['BEMVINDO10']); assert.equal(told, 1);
    await screen.render({ visible: true });
    const on = screen.element.querySelector('.shop-gift')!;
    assert.ok(on.classList.contains('is-on'));
    assert.equal(on.querySelector('button')!.getAttribute('aria-pressed'), 'true');
    assert.equal(on.querySelectorAll('.shop-gift__label').length, 2);
    assert.match(on.querySelector('[role="status"]')!.textContent!, /Cupom guardado/);
    await click(on.querySelector('button'));
    assert.deepEqual(taken, ['BEMVINDO10'], 'tocar de novo nao repete nem desfaz');
    await screen.render({ visible: false });
    assert.equal(screen.element.querySelector('.shop-gift'), null, 'sem o aval do App, nada aparece');
  } finally { await screen.unmount(); }
});

test('trilho de sabores: so os a venda, a partir do preco da broto, e o toque abre a ficha ou o montador', async () => {
  const { FlavorRail } = loadComponent(here('./components/FlavorRail.tsx'));
  const { pizzaRailsOf } = await import('./state/menu-view.ts');
  const rail = pizzaRailsOf(categories[0] as never)[0];
  const opened: unknown[] = [];
  const screen = await mount(FlavorRail, { rail, currency: 'BRL', locale: 'pt-BR', onOpenFlavor: (id: string, name: string) => opened.push([id, name]), onOpenBuilder: (item: { id: string }) => opened.push(item.id) });
  try {
    const cards = [...screen.element.querySelectorAll('.shop-flc')];
    assert.deepEqual(cards.map((card) => card.querySelector('strong')!.textContent), ['Calabresa', 'Frango', 'Ver todos · 2 sabores']);
    assert.match(cards[0].textContent!, /a partir de\s*R\$\s32,90/);
    await click(cards[1]);
    await click(cards[2]);
    assert.deepEqual(opened, [['g', 'Frango'], 'g']);
    await screen.render({ rail, currency: 'BRL', locale: 'pt-BR', onOpenBuilder: (item: { id: string }) => opened.push(item.id) });
    await click(screen.element.querySelector('.shop-flc'));
    assert.equal(opened.at(-1), 'g', 'sem a ficha ligada, o sabor abre o montador — nunca toque morto');
  } finally { await screen.unmount(); }
});

test('Oi de novo: o nome do aparelho, os sabores do ultimo pedido e Repetir com o mesmo onReorder', async () => {
  const { ReorderCard } = loadComponent(here('./components/ReorderCard.tsx'));
  const order = { slug: 'dom', token: 't', placedAt: Date.now() - 86_400_000, totalCents: 6090, lines: [
    { productId: 'g', name: 'Pizza Salgada Grande', quantity: 1, note: null, modifiers: [{ modifierId: 'cal', quantity: 1 }, { modifierId: 'fra', quantity: 1 }] },
    { productId: 'coca', name: 'Coca-Cola 2 L', quantity: 2, note: null, modifiers: [] },
  ] };
  const repeated: unknown[] = [];
  const screen = await mount(ReorderCard, { order, store, categories, name: 'Mariana Souza', onReorder: (value: unknown) => repeated.push(value) });
  try {
    const card = screen.element.querySelector('.shop-again')!;
    assert.equal(card.querySelector('small')!.textContent, 'Oi de novo, Mariana');
    assert.equal(card.querySelector('strong')!.textContent, 'Calabresa + Frango + 2 itens');
    assert.match(card.querySelector('.shop-again__text > span')!.textContent!, /^Seu pedido de [a-zçáéíóú]+$/);
    assert.equal(card.querySelectorAll('.shop-again__av img').length, 2);
    await click(card.querySelector('button'));
    assert.deepEqual(repeated, [order]);
    await screen.render({ order, store, categories, name: '', onReorder() {} });
    assert.equal(screen.element.querySelector('.shop-again small')!.textContent, 'Seu último pedido');
  } finally { await screen.unmount(); }
});

test('busca: acha o sabor pelo ingrediente, com o trecho em destaque, e agrupa sabores e produtos', async () => {
  const { SearchScreen } = loadComponent(here('./screens/SearchScreen.tsx'));
  const opened: unknown[] = []; let cleared = 0;
  const props = { term: 'catupiry', sections: [], categories, currency: 'BRL', locale: 'pt-BR', onOpenProduct: (item: { id: string }) => opened.push(item.id), onOpenFlavor: (id: string, name: string) => opened.push([id, name]), onClear: () => { cleared++; } };
  const screen = await mount(SearchScreen, props);
  try {
    const band = screen.element.querySelector('.shop-band')!;
    assert.match(band.querySelector('h2')!.textContent!, /^Sabores · Pizzas salgadas1$/);
    assert.equal(band.querySelector('mark')!.textContent, 'catupiry');
    await click(band.querySelector('.shop-fr'));
    assert.deepEqual(opened, [['g', 'Frango']]);
    await screen.render({ ...props, term: 'coca', sections: [{ id: 'beb', name: 'Bebidas', items: [coca], total: 1, featured: false }] });
    const products = screen.element.querySelector('.shop-band')!;
    assert.match(products.querySelector('h2')!.textContent!, /^Bebidas1$/);
    assert.equal(products.querySelector('mark')!.textContent, 'Coca');
    await click(products.querySelector('.shop-fr'));
    assert.equal(opened.at(-1), 'coca');
    await screen.render({ ...props, term: 'lagosta' });
    assert.match(screen.element.textContent!, /Nada com “lagosta”/);
    await click(screen.element.querySelector('button'));
    assert.equal(cleared, 1);
  } finally { await screen.unmount(); }
});

test('capa: "3 cardápios" so com marcas irmas, e a folha mostra a marca de agora primeiro', async () => {
  const { StoreHero } = loadComponent(here('./components/StoreIdentity.tsx'));
  const availability = { state: 'open', reason: null, nextOpenAt: null, serverNow: null, staleAt: null };
  const siblingBrands = [
    { name: 'Caserita', slug: 'caserita', logoUrl: null, tagline: 'Pizzas gourmet', open: true },
    { name: 'Sabor que Vicia', slug: 'sabor', logoUrl: null, tagline: null, open: false },
  ];
  let searched = 0;
  const plain = await mount(StoreHero, { store, availability, onOpenInfo() {} });
  try {
    assert.equal(plain.element.querySelector('.shop-hero-swap'), null, 'sem o campo, nem o botao');
    assert.equal(plain.element.querySelector('.shop-hero-glass'), null, 'sem onSearch, a lupa nao vira botao morto');
  } finally { await plain.unmount(); }
  const screen = await mount(StoreHero, { store: { ...store, siblingBrands: [...siblingBrands, { name: 'Eu', slug: 'dom', logoUrl: null, tagline: null, open: true }] }, availability, onOpenInfo() {}, onSearch: () => { searched++; } });
  try {
    const swap = screen.element.querySelector('.shop-hero-swap')!;
    assert.equal(swap.textContent, '3 cardápios');
    await click(screen.element.querySelector('.shop-hero-glass'));
    assert.equal(searched, 1);
    await click(swap);
    const sheet = document.querySelector('[role="dialog"]')!;
    assert.match(sheet.textContent!, /Mesma cozinha, 3 cardápios/);
    const brands = [...sheet.querySelectorAll('.shop-brandc')];
    assert.deepEqual(brands.map((brand) => brand.querySelector('strong')!.textContent), ['Dom Vitório', 'Caserita', 'Sabor que Vicia']);
    assert.match(brands[0].textContent!, /Você está aqui/);
    assert.match(brands[2].textContent!, /Fechado agora/);
  } finally { await screen.unmount(); }
});

test('cardapio: o trilho toma o lugar dos cartoes da pizza montavel, e o cartao de receber diz a verdade', async () => {
  const nothing = () => null;
  const { MenuScreen } = loadComponent(here('./screens/MenuScreen.tsx'), {
    '../state/viewport': { useMediaQuery: () => false },
    '../state/lazy-screens': { OrderPanel: nothing, PartySuggest: nothing, RankRail: nothing, MakeYours: nothing, KitchenBrands: nothing, SearchScreen: nothing },
    './FulfillmentPicker': { FulfillmentPicker: nothing },
    '../components/useMenuFavorites': { useMenuFavorites: () => ({ favorites: new Set(), toggle() {}, notice: null }) },
  });
  const flavors: unknown[] = [];
  const screen = await mount(MenuScreen, {
    store, categories, skeletonVisible: false, availability: 'open', orderingEnabled: true, orderOpen: true, fulfillment: 'PICKUP',
    cart: { lines: [], count: 0, subtotalCents: 0, stepQuantity() {} }, searchRef: { current: null },
    onFulfillmentChange() {}, onPick() {}, onQuickAdd: () => true, onCheckout() {}, onOpenOrder() {}, onEditLine() {}, onRemoveLine() {},
    onOpenFlavor: (id: string, name: string) => flavors.push([id, name]),
  });
  try {
    // Pedido do dono (19/11/2026): sem pedido minimo configurado, a linha de confianca nao existe.
    assert.ok(screen.element.querySelector('.shop-trust') === null);
    const pizzas = screen.element.querySelector('#sec-pz')!.closest('section')!;
    assert.equal(pizzas.querySelectorAll('.shop-card').length, 0, 'grande e broto viram o trilho, nao cartoes');
    assert.equal(pizzas.querySelectorAll('.shop-flc').length, 3);
    assert.match(pizzas.querySelector('h2')!.textContent!, /2 sabores/);
    await click(pizzas.querySelector('.shop-flc'));
    assert.deepEqual(flavors, [['g', 'Calabresa']]);
    assert.equal(screen.element.querySelector('#sec-beb')!.closest('section')!.querySelectorAll('.shop-card').length, 1);
  } finally { await screen.unmount(); }
});

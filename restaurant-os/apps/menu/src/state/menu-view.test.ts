import { matchRange, searchFlavors } from "./menu-search.ts";
import assert from 'node:assert/strict';
import test from 'node:test';
import type { MenuCategory, MenuItem } from '../api.ts';
import {
  activeSectionId,
  countItems,
  filterMenu,
  gapFillers,
  initialsOf,
  POPULAR_SECTION_ID,
  popularSection,
  priceFloorOf,
  maximumOrderState,
  minimumOrderState,
  supportsQuickAdd,
  newBadgeAllowed,
  offerOf,
  pizzaRailsOf,
  shownDescription,
  wasCentsInText,
} from './menu-view.ts';

/**
 * O nucleo da vitrine.
 *
 * Sem runner de framework: `node --test` roda o TypeScript direto. Uma
 * dependencia a menos numa pagina cujo orcamento de bytes disputa espaco com a
 * foto do prato.
 */

function item(overrides: Partial<MenuItem> = {}): MenuItem {
  return {
    id: 'p1',
    name: 'Burger da Casa',
    description: 'Blend 180g com queijo',
    priceCents: 3200,
    imageUrl: null,
    available: true,
    modifierGroups: [],
    ...overrides,
  };
}

const MENU: MenuCategory[] = [
  {
    id: 'c1',
    name: 'Lanches',
    items: [
      item({ id: 'p1', name: 'Burger da Casa' }),
      item({ id: 'p2', name: 'Sanduiche Vegetariano', description: 'Grao-de-bico' }),
    ],
  },
  {
    id: 'c2',
    name: 'Bebidas',
    items: [item({ id: 'p3', name: 'Suco de Acai', description: null })],
  },
];

test('sem termo, devolve o cardapio inteiro', () => {
  const sections = filterMenu(MENU, '');
  assert.equal(sections.length, 2);
  assert.equal(countItems(sections), 3);
});

test('busca sem acento acha item acentuado', () => {
  // Quem digita no celular com pressa nao poe acento, e um cardapio que exige
  // acento parece um cardapio sem o produto.
  const sections = filterMenu(MENU, 'acai');
  assert.equal(countItems(sections), 1);
  assert.equal(sections[0].items[0].name, 'Suco de Acai');
});

test('busca pelo nome da CATEGORIA traz a secao inteira', () => {
  const sections = filterMenu(MENU, 'bebidas');
  assert.equal(countItems(sections), 1);
});

test('todas as palavras precisam aparecer', () => {
  // "burger vegetariano" nao pode devolver todo burger e todo vegetariano.
  assert.equal(countItems(filterMenu(MENU, 'burger vegetariano')), 0);
  assert.equal(countItems(filterMenu(MENU, 'sanduiche grao')), 1);
});

test('busca sem resultado devolve lista vazia, nao o cardapio', () => {
  assert.deepEqual(filterMenu(MENU, 'pizza'), []);
});

test('featured atravessa o filtro — e so a bandeira booleana verdadeira', () => {
  // O servidor entrega as destacadas primeiro no array; a bandeira existe para
  // a tela dar OUTRA APARENCIA a secao, nunca outra posicao. Antes desta frente
  // `filterMenu` descartava o campo e o destaque morria aqui em silencio.
  const destacado: MenuCategory[] = [
    { id: 'c0', name: 'Combos', featured: true, items: [item({ id: 'p9', name: 'Combo Duplo' })] },
    ...MENU,
  ];
  const sections = filterMenu(destacado, '');
  assert.deepEqual(sections.map((section) => section.featured), [true, false, false]);
  // Com busca, a secao que sobrevive mantem a bandeira.
  assert.equal(filterMenu(destacado, 'combo')[0]?.featured, true);
  // API antiga (sem o campo) e valores nao-booleanos nunca viram destaque.
  assert.equal(filterMenu(MENU, '')[0]?.featured, false);
});

test('pedido minimo: quanto falta e a proporcao', () => {
  const state = minimumOrderState(1200, 2000);
  assert.equal(state.required, true);
  assert.equal(state.reached, false);
  assert.equal(state.missingCents, 800);
  assert.equal(state.ratio, 0.6);
});

test('pedido minimo atingido nao fica negativo nem passa de 1', () => {
  const state = minimumOrderState(5000, 2000);
  assert.equal(state.reached, true);
  assert.equal(state.missingCents, 0);
  assert.equal(state.ratio, 1);
});

test('loja sem pedido minimo nunca bloqueia', () => {
  const state = minimumOrderState(0, 0);
  assert.equal(state.required, false);
  assert.equal(state.reached, true);
});

test('adicao rapida so para produto sem NENHUMA escolha', () => {
  assert.equal(supportsQuickAdd(item()), true);
  assert.equal(supportsQuickAdd(item({ available: false })), false);
  // Grupo opcional tambem tira o "+": quem quer bacon nunca teria como pedir.
  assert.equal(
    supportsQuickAdd(
      item({
        modifierGroups: [
          {
            id: 'g1',
            name: 'Adicionais',
            description: null,
            minSelected: 0,
            maxSelected: 3,
            required: false,
            rule: 'Escolha até 3',
            options: [],
          },
        ],
      }),
    ),
    false,
  );
});

test('secao ativa e a ultima cujo topo passou da linha de leitura', () => {
  const positions = [
    { id: 'a', top: 0 },
    { id: 'b', top: 500 },
    { id: 'c', top: 1000 },
  ];
  assert.equal(activeSectionId(positions, 0, 140), 'a');
  assert.equal(activeSectionId(positions, 400, 140), 'b');
  assert.equal(activeSectionId(positions, 900, 140), 'c');
  // Rolagem alem do fim continua na ultima, nao volta para a primeira.
  assert.equal(activeSectionId(positions, 5000, 140), 'c');
});

test('iniciais do placeholder sobrevivem a nome de uma palavra', () => {
  assert.equal(initialsOf('Burger da Casa'), 'BD');
  assert.equal(initialsOf('Brownie'), 'BR');
  assert.equal(initialsOf(''), '?');
});

/**
 * Teto do link.
 *
 * O gemeo invertido do pedido minimo, e existe pelo mesmo motivo: o cliente
 * precisa saber ANTES. Sem isto ele monta R$ 600 de sacola, digita nome,
 * telefone e endereco, confirma o pino, e so entao le "O pedido passou do
 * limite aceito pelo link" — todo o trabalho descartado por uma regra que o
 * servidor conhecia desde o primeiro toque.
 *
 * O caso que mais importa aqui e o da AUSENCIA: a loja pode estar apontando
 * para uma API que ainda nao publica os tetos, e um bloqueio inventado por um
 * limite que ninguem configurou seria pior que o defeito original — o cliente
 * nao conseguiria pedir de jeito nenhum, e nada na tela explicaria por que.
 */
test('sem teto publicado, nada bloqueia', () => {
  for (const [teto, itens] of [
    [undefined, undefined],
    [null, null],
    [0, 0],
  ] as const) {
    const state = maximumOrderState(9_999_999, 999, teto, itens);
    assert.equal(state.blocked, false, `teto ${String(teto)} nao pode bloquear`);
    assert.equal(state.reason, null);
    assert.equal(state.overCents, 0);
    assert.equal(state.overItems, 0);
  }
});

test('abaixo e EM CIMA do teto ainda passam', () => {
  // O limite e o ultimo valor aceito, nao o primeiro recusado: e assim que o
  // servidor compara (`> publicOrderMaxItems`), e divergir de um centavo faria
  // a tela recusar um pedido que a API aceitaria.
  assert.equal(maximumOrderState(49_999, 29, 50_000, 30).blocked, false);
  assert.equal(maximumOrderState(50_000, 30, 50_000, 30).blocked, false);
});

test('acima do teto de valor diz QUANTO tirar', () => {
  const state = maximumOrderState(54_200, 3, 50_000, 30);
  assert.equal(state.blocked, true);
  assert.equal(state.reason, 'total');
  // O numero e o que o cliente tira da sacola. "Pedido muito grande" nao e
  // acionavel; "tire R$ 42,00" e.
  assert.equal(state.overCents, 4_200);
  assert.equal(state.overItems, 0);
  assert.equal(state.maxTotalCents, 50_000);
});

test('acima do teto de itens conta UNIDADES, como o servidor', () => {
  // O servidor soma `quantity` (`totalQuantity > publicOrderMaxItems`), e nao
  // o numero de linhas: 31 refrigerantes numa linha so estouram o teto.
  const state = maximumOrderState(1_000, 31, 50_000, 30);
  assert.equal(state.blocked, true);
  assert.equal(state.reason, 'items');
  assert.equal(state.overItems, 1);
  assert.equal(state.overCents, 0);
});

test('estourando os dois, o VALOR e o que a tela cobra primeiro', () => {
  const state = maximumOrderState(60_000, 40, 50_000, 30);
  assert.equal(state.reason, 'total');
  // Os dois numeros continuam disponiveis: quem exibe decide, mas ninguem
  // precisa recalcular.
  assert.equal(state.overCents, 10_000);
  assert.equal(state.overItems, 10);
});

test('um teto configurado e o outro nao ainda bloqueia pelo que existe', () => {
  const soItens = maximumOrderState(9_999_999, 31, 0, 30);
  assert.equal(soItens.reason, 'items');
  const soValor = maximumOrderState(60_000, 999, 50_000, undefined);
  assert.equal(soValor.reason, 'total');
});

// ── Coleção "Mais pedidos" e preço mínimo ───────────────────────────────────

const produto = (over: Partial<MenuItem> & { id: string }): MenuItem => ({
  name: 'Item ' + over.id,
  description: null,
  priceCents: 1000,
  imageUrl: null,
  available: true,
  modifierGroups: [],
  ...over,
});

const categoria = (id: string, items: MenuItem[]): MenuCategory => ({
  id,
  name: 'Cat ' + id,
  items,
});

test('a coleção ordena por POSIÇÃO crescente, não por contagem', () => {
  const secao = popularSection([
    categoria('a', [
      produto({ id: '1', popularity: 3 }),
      produto({ id: '2', popularity: 1 }),
    ]),
    categoria('b', [produto({ id: '3', popularity: 2 })]),
  ]);
  assert.equal(secao?.items.map((i) => i.id).join(','), '2,3,1');
  assert.equal(secao?.id, POPULAR_SECTION_ID);
});

test('sem ranking suficiente a coleção NAO existe', () => {
  // Titulo "Mais pedidos" sobre dois itens e uma vitrine vazia com nome pomposo,
  // e ainda empurra o cardapio de verdade para baixo.
  assert.equal(popularSection([categoria('a', [produto({ id: '1' })])]), null);
  assert.equal(
    popularSection([
      categoria('a', [
        produto({ id: '1', popularity: 1 }),
        produto({ id: '2', popularity: 2 }),
      ]),
    ]),
    null,
  );
});

test('item esgotado nao entra na colecao', () => {
  // Abrir a loja com "Mais pedidos" cheio de esgotado e pior que nao ter secao.
  const secao = popularSection([
    categoria('a', [
      produto({ id: '1', popularity: 1, available: false }),
      produto({ id: '2', popularity: 2 }),
      produto({ id: '3', popularity: 3 }),
      produto({ id: '4', popularity: 4 }),
    ]),
  ]);
  assert.equal(secao?.items.map((i) => i.id).join(','), '2,3,4');
});

test('a colecao respeita o teto de itens', () => {
  const muitos = Array.from({ length: 12 }, (_, i) =>
    produto({ id: String(i), popularity: i + 1 }),
  );
  assert.equal(popularSection([categoria('a', muitos), ], 6)?.items.length, 6);
});

test('"a partir de" so aparece quando o preco REALMENTE sobe', () => {
  // O caso comum: grupo obrigatorio que nao cobra nada (ponto da carne). Dizer
  // "a partir de" ali e ruido sobre um preco exato.
  assert.deepEqual(priceFloorOf(produto({ id: '1', priceCents: 4200 })), {
    cents: 4200,
    approximate: false,
  });
  assert.deepEqual(
    priceFloorOf(produto({ id: '2', priceCents: 4200, priceFromCents: 4200 })),
    { cents: 4200, approximate: false },
  );
  // Pizza com tamanho obrigatorio pago: aqui a frase e obrigatoria, senao o card
  // anuncia um preco que o cliente nao consegue pagar.
  assert.deepEqual(
    priceFloorOf(produto({ id: '3', priceCents: 3000, priceFromCents: 5000 })),
    { cents: 5000, approximate: true },
  );
});

test('API antiga sem o campo cai no preco base, sem inventar nada', () => {
  assert.deepEqual(
    priceFloorOf(produto({ id: '1', priceCents: 900, priceFromCents: null })),
    { cents: 900, approximate: false },
  );
});

test('sugere o mais barato que RESOLVE o minimo sozinho', () => {
  const cat = categoria('a', [
    produto({ id: 'caro', priceCents: 4000 }),
    produto({ id: 'exato', priceCents: 1200 }),
    produto({ id: 'pouco', priceCents: 500 }),
  ]);
  // Falta R$ 12,00: "exato" resolve e e o mais barato que resolve. Empurrar o de
  // R$ 40 trocaria um problema de UX por uma venda cancelada no checkout.
  const s = gapFillers([cat], new Set(), 1200);
  assert.equal(s[0].id, 'exato');
  assert.equal(s[1].id, 'caro');
});

test('nao sugere o que ja esta na sacola nem o esgotado', () => {
  const cat = categoria('a', [
    produto({ id: 'nasacola', priceCents: 1500 }),
    produto({ id: 'esgotado', priceCents: 1500, available: false }),
    produto({ id: 'bom', priceCents: 1500 }),
  ]);
  assert.deepEqual(
    gapFillers([cat], new Set(['nasacola']), 1200).map((i) => i.id),
    ['bom'],
  );
});

test('sem ninguem que resolva, oferece os mais caros (chega mais perto)', () => {
  const cat = categoria('a', [
    produto({ id: 'a', priceCents: 200 }),
    produto({ id: 'b', priceCents: 900 }),
    produto({ id: 'c', priceCents: 600 }),
  ]);
  assert.deepEqual(
    gapFillers([cat], new Set(), 5000).map((i) => i.id),
    ['b', 'c', 'a'],
  );
});

test('minimo ja atingido nao sugere nada', () => {
  const cat = categoria('a', [produto({ id: 'x' })]);
  assert.deepEqual(gapFillers([cat], new Set(), 0), []);
});

test('a sugestao usa o preco REAL, nao o base', () => {
  // Sugerir uma pizza "de R$ 30" que sai por R$ 50 faria a sugestao mentir
  // justamente no numero que ela existe para consertar.
  const cat = categoria('a', [
    produto({ id: 'pizza', priceCents: 3000, priceFromCents: 5000 }),
    produto({ id: 'suco', priceCents: 3500 }),
  ]);
  // Falta R$ 32: o suco (3500) resolve e e mais barato que a pizza real (5000).
  assert.equal(gapFillers([cat], new Set(), 3200)[0].id, 'suco');
});

/* ── Loja publica 2.0: o Inicio (grupo A, 17/11/2026) ─────────────────── */

const card = (overrides: Partial<MenuItem> & Record<string, unknown> = {}): MenuItem => ({
  id: 'combo', name: 'Combo', description: null, priceCents: 6990, imageUrl: null,
  available: true, modifierGroups: [], ...overrides,
}) as MenuItem;

test('preco de antes: o cadastro manda, a descricao e reserva, e nunca inventa desconto', () => {
  assert.deepEqual(offerOf(card({ compareAtCents: 7990 }), 6990), { wasCents: 7990, saveCents: 1000, percent: 13 });
  assert.deepEqual(offerOf(card({ description: 'Duas pizzas. De R$ 89,90 por R$ 69,90!' }), 6990), { wasCents: 8990, saveCents: 2000, percent: 22 });
  assert.equal(offerOf(card({ description: 'De R$1.069,90 por R$ 999,00' }), 99900)?.wasCents, 106990);
  // Ponto decimal: "59.90" é R$ 59,90, não R$ 5.990,00.
  assert.equal(offerOf(card({ description: 'De R$ 59.90 por R$ 49,90' }), 4990)?.wasCents, 5990);
  assert.equal(wasCentsInText('De R$ 59,90'), 5990);
  assert.equal(wasCentsInText('De R$ 59.90.'), 5990);
  assert.equal(wasCentsInText('De R$ 1.059,90'), 105990);
  assert.equal(wasCentsInText('De R$ 1.059'), 105900);
  assert.equal(wasCentsInText('De R$ 59'), 5900);
  assert.equal(wasCentsInText('Sem promoção'), null);
  // Menor ou igual ao preco do cartao: sem risco, sem "Economize".
  assert.equal(offerOf(card({ compareAtCents: 6990 }), 6990), null);
  assert.equal(offerOf(card({ description: 'De R$ 50,00 por R$ 69,90' }), 6990), null);
  assert.equal(offerOf(card({ compareAtCents: null, description: 'Sem promoção' }), 6990), null);
  // O campo do cadastro vence a frase (mesmo quando a frase diria outra coisa).
  assert.equal(offerOf(card({ compareAtCents: 7490, description: 'De R$ 99,90 por R$ 69,90' }), 6990)?.wasCents, 7490);
});

test('a descricao exibida perde o "De R$ X por R$ Y" e guarda o resto', () => {
  assert.equal(shownDescription('Duas pizzas grandes. De R$ 89,90 por R$ 69,90! Escolha até 4 sabores.'), 'Duas pizzas grandes. Escolha até 4 sabores.');
  assert.equal(shownDescription('De R$79,90 por apenas R$69,90'), null);
  assert.equal(shownDescription('Molho, muçarela e calabresa.'), 'Molho, muçarela e calabresa.');
  assert.equal(shownDescription(null), null);
});

test('o selo NOVO so aparece quando menos da metade do que esta na tela e novo', () => {
  const section = (items: MenuItem[]) => ({ id: 's', name: 'S', items, total: items.length, featured: false });
  const fresh = (id: string) => card({ id, isNew: true });
  const old = (id: string) => card({ id });
  assert.equal(newBadgeAllowed([section([fresh('a'), old('b'), old('c')])]), true);
  assert.equal(newBadgeAllowed([section([fresh('a'), old('b')])]), false, 'metade nao e minoria');
  // O mesmo produto em duas secoes conta uma vez so.
  assert.equal(newBadgeAllowed([section([fresh('a')]), section([fresh('a'), old('b'), old('c')])]), true);
  assert.equal(newBadgeAllowed([]), false);
});

test('o destaque da busca cai nas letras certas, sem acento e sem caixa', () => {
  assert.deepEqual(matchRange('Frango com Catupiry', 'catupiry'), [11, 19]);
  assert.deepEqual(matchRange('Açaí na tigela', 'acai'), [0, 4]);
  assert.deepEqual(matchRange('Molho de tomate, muçarela', 'MUCA'), [17, 21]);
  assert.equal(matchRange('Calabresa', 'bacon'), null);
  assert.equal(matchRange('Calabresa', '  '), null);
});

const flavor = (name: string, priceCents: number, extra: Record<string, unknown> = {}) => ({ id: `${name}-${priceCents}`, name, priceCents, available: true, imageUrl: `https://img.test/${name}.jpg`, description: null, ...extra });
const flavorsGroup = (id: string, max: number, options: ReturnType<typeof flavor>[]) => ({ id, name: 'Sabores', description: null, minSelected: 1, maxSelected: max, required: true, rule: '', options });
const borda = { id: 'borda', name: 'Borda', description: null, minSelected: 1, maxSelected: 1, required: true, rule: '', options: [flavor('Sem borda', 0)] };

test('o trilho de sabores junta a pizza do montador e o par broto da mesma categoria', () => {
  const grande = card({ id: 'g', name: 'Pizza Salgada Grande (até 2 sabores)', priceCents: 0, builderKind: 'HALF_AND_HALF', modifierGroups: [flavorsGroup('gs', 2, [flavor('Calabresa', 5490, { description: 'Molho, calabresa e cebola.' }), flavor('Frango Catupiry', 6290, { description: 'Frango e catupiry.', available: false })]), borda] as never });
  const broto = card({ id: 'b', name: 'Pizza Salgada Broto', priceCents: 0, modifierGroups: [flavorsGroup('bs', 1, [flavor('Calabresa', 3290), flavor('Frango Catupiry', 3790)]), borda] as never });
  const bebida = card({ id: 'coca', name: 'Coca-Cola 2 L', priceCents: 2000 });
  const category = { id: 'pz', name: 'Pizzas salgadas', items: [broto, bebida, grande] };
  const [rail, ...rest] = pizzaRailsOf(category);
  assert.equal(rest.length, 0);
  assert.equal(rail.builder.id, 'g');
  assert.equal(rail.broto?.id, 'b');
  assert.equal(rail.halves, true);
  assert.deepEqual(rail.flavors.map((item) => [item.name, item.fromCents, item.available]), [['Calabresa', 3290, true], ['Frango Catupiry', 3790, false]]);
  // Sem broto, o "a partir de" e o da propria pizza do montador.
  assert.deepEqual(pizzaRailsOf({ ...category, items: [grande] })[0].flavors.map((item) => item.fromCents), [5490, 6290]);
  // Categoria sem montador: sem trilho.
  assert.deepEqual(pizzaRailsOf({ ...category, items: [broto, bebida] }), []);
  // O papel HALVES publicado e o tamanho com multiplicador decidem o "a partir de".
  const sized = card({ id: 's', name: 'Pizza', priceCents: 0, builderKind: 'HALF_AND_HALF', modifierGroups: [
    { ...flavorsGroup('size', 1, [flavor('Grande', 0, { priceMultiplierBps: 10000 }), flavor('Broto', 0, { priceMultiplierBps: 6000 })]), builderRole: 'SIZE' },
    { ...flavorsGroup('h', 2, [flavor('Calabresa', 5000)]), builderRole: 'HALVES' },
  ] as never });
  assert.equal(pizzaRailsOf({ ...category, items: [sized] })[0].flavors[0].fromCents, 3000);

  const hits = searchFlavors([category], 'catupiry');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].label, 'Pizzas salgadas');
  assert.deepEqual(hits[0].flavors.map((item) => item.name), ['Frango Catupiry']);
  // Ingrediente acha o sabor que nao tem o termo no nome.
  assert.deepEqual(searchFlavors([category], 'cebola')[0].flavors.map((item) => item.name), ['Calabresa']);
  assert.deepEqual(searchFlavors([category], ''), []);
});

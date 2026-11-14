import {
  buildNinetyNineFoodMenu,
  type NinetyNineFoodMenuSource,
} from './ninetynine-food-menu.service';

type Product = NinetyNineFoodMenuSource['products'][number];

const product = (over: Partial<Product>): Product => ({
  id: 'p1',
  name: 'Pizza Calabresa',
  description: null,
  categoryId: 'c1',
  priceCents: 5900,
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  builderKind: 'NONE',
  channelPriceCents: null,
  groups: [],
  ...over,
});

const categories: NinetyNineFoodMenuSource['categories'] = [
  { id: 'c2', name: 'Bebidas', sortOrder: 2, isActive: true },
  { id: 'c1', name: 'Pizzas', sortOrder: 1, isActive: true },
  { id: 'c3', name: 'Inativa', sortOrder: 0, isActive: false },
];

describe('buildNinetyNineFoodMenu', () => {
  it('usa o id do produto como app_item_id, o preco do canal e a ordem das categorias', () => {
    const menu = buildNinetyNineFoodMenu({
      categories,
      products: [
        product({ id: 'p2', name: 'Refri', categoryId: 'c2', priceCents: 800 }),
        product({ channelPriceCents: 6500 }),
      ],
    });
    expect(menu.menus).toEqual([
      {
        app_menu_id: 'mawall',
        menu_name: 'Cardapio',
        app_category_ids: ['c1', 'c2'],
      },
    ]);
    expect(menu.categories).toEqual([
      { app_category_id: 'c1', category_name: 'Pizzas', app_item_ids: ['p1'] },
      { app_category_id: 'c2', category_name: 'Bebidas', app_item_ids: ['p2'] },
    ]);
    expect(menu.items.find((item) => item.app_item_id === 'p1')).toEqual({
      app_item_id: 'p1',
      item_name: 'Pizza Calabresa',
      item_type: 0,
      price: '6500',
    });
  });

  it('leva os grupos de complemento ativos e corta textos no limite da 99Food', () => {
    const menu = buildNinetyNineFoodMenu({
      categories,
      products: [
        product({
          name: 'X'.repeat(80),
          groups: [
            {
              id: 'g1',
              name: 'Borda',
              minSelected: 0,
              maxSelected: 1,
              isRequired: false,
              isActive: true,
              modifiers: [
                {
                  id: 'm1',
                  name: 'Catupiry',
                  description: null,
                  priceCents: 1000,
                  isActive: true,
                },
                {
                  id: 'm2',
                  name: 'Velha',
                  description: null,
                  priceCents: 0,
                  isActive: false,
                },
              ],
            },
            {
              id: 'g2',
              name: 'Inativo',
              minSelected: 1,
              maxSelected: 1,
              isRequired: true,
              isActive: false,
              modifiers: [],
            },
          ],
        }),
      ],
    });
    const item = menu.items[0];
    expect(String(item.item_name)).toHaveLength(50);
    expect(item.content_with_sub_item).toEqual([
      {
        content: {
          app_content_id: 'g1',
          content_name: 'Borda',
          is_required: 2,
          quantity_min_permitted: 0,
          quantity_max_permitted: 1,
          buy_mode: 0,
        },
        sub_item_list: [
          {
            app_sub_item_id: 'm1',
            sub_item_name: 'Catupiry',
            item_type: 1,
            status: 1,
            price: '1000',
          },
        ],
      },
    ]);
  });

  it('deixa de fora com motivo: indisponivel, montador, sem preco; sem categoria vai para Outros', () => {
    const menu = buildNinetyNineFoodMenu({
      categories,
      products: [
        product({ id: 'a', isAvailable: false }),
        product({ id: 'b', builderKind: 'PIZZA' }),
        product({ id: 'c', priceCents: 0 }),
        product({ id: 'd', isActive: false }),
        product({ id: 'e', categoryId: 'c3' }),
      ],
    });
    expect(
      menu.skipped.map((entry) => [entry.productId, entry.reason]),
    ).toEqual([
      ['a', 'Indisponivel agora'],
      ['b', 'Montador de pizza ainda nao vai para a 99Food'],
      ['c', 'Sem preco'],
    ]);
    expect(menu.categories).toEqual([
      {
        app_category_id: 'mawall-sem-categoria',
        category_name: 'Outros',
        app_item_ids: ['e'],
      },
    ]);
  });
});

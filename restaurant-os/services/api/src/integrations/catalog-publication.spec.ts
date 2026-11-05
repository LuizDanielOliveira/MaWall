import {
  buildItemUpsertPayload,
  needsCatalogStructurePut,
  collectPartnerSharedIds,
  planCatalogPublication,
  planItemOptionGroups,
  type ItemOptionGroupPlan,
  type LocalMenuProduct,
  type LocalModifierGroup,
  type LocalModifierOption,
  type PartnerCatalogSnapshot,
  type PartnerOptionGroup,
} from './catalog-publication';
import {
  describeProviderError,
  monetaryToCents,
} from './adapters/ifood.adapter';

function product(over: Partial<LocalMenuProduct> = {}): LocalMenuProduct {
  return {
    id: 'prod-1',
    name: 'Batata Frita',
    description: 'Porcao',
    priceCents: 2500,
    isActive: true,
    isAvailable: true,
    categoryId: 'cat-1',
    categoryName: 'Porcoes',
    ...over,
  };
}

const EMPTY: PartnerCatalogSnapshot = { categories: [], items: [] };

describe('publication preserves current partner commercial fields', () => {
  it('uses fresh item/option prices and paused states in metadata PUT, retaining partner product identities', () => {
    const item = run([product({ modifierGroups: [modifierGroup()] })]).items[0];
    item.partnerItemId = 'remote-item';
    item.action = 'UPDATE';
    const fresh: PartnerCatalogSnapshot = {
      categories: [],
      items: [
        {
          id: 'remote-item',
          productId: 'remote-product',
          externalCode: item.externalCode,
          name: 'Old name',
          priceCents: 9900,
          status: 'UNAVAILABLE',
          categoryId: 'remote-category',
          imagePath: 'merchant/old-item.png',
          optionGroups: [
            {
              ...partnerGroupOf(item.optionGroups[0]),
              status: 'UNAVAILABLE',
              options: [
                {
                  id: 'opt-1',
                  productId: 'remote-option-product',
                  name: 'Old option',
                  priceCents: 700,
                  status: 'UNAVAILABLE',
                  imagePath: 'merchant/old-option.png',
                },
              ],
            },
          ],
        },
      ],
    };
    const payload = buildItemUpsertPayload(
      item,
      'remote-category',
      null,
      collectPartnerSharedIds(fresh),
      new Map(),
      fresh,
    );
    expect(payload.item).toMatchObject({
      productId: 'remote-product',
      price: { value: 99 },
      status: 'UNAVAILABLE',
    });
    expect(payload.products[0]).toMatchObject({
      id: 'remote-product',
      imagePath: 'merchant/old-item.png',
    });
    expect(payload.optionGroups[0].status).toBe('UNAVAILABLE');
    expect(payload.options[0]).toMatchObject({
      productId: 'remote-option-product',
      price: { value: 7 },
      status: 'UNAVAILABLE',
    });
    expect(payload.products[1]).toMatchObject({
      id: 'remote-option-product',
      imagePath: 'merchant/old-option.png',
    });
  });

  it('a price or pause change alone does not require the structural PUT', () => {
    const item = run().items[0];
    item.partnerItemId = 'remote-item';
    const fresh: PartnerCatalogSnapshot = {
      categories: [],
      items: [
        {
          id: 'remote-item',
          externalCode: item.externalCode,
          name: item.name,
          description: item.description,
          categoryId: 'remote-category',
          priceCents: 100,
          status: 'UNAVAILABLE',
          optionGroups: [],
        },
      ],
    };
    expect(
      needsCatalogStructurePut(item, 'remote-category', fresh, null, new Map()),
    ).toBe(false);
    expect(
      needsCatalogStructurePut(
        { ...item, name: 'New name' },
        'remote-category',
        fresh,
        null,
        new Map(),
      ),
    ).toBe(true);
  });
});

function run(
  products: LocalMenuProduct[] = [product()],
  partner: PartnerCatalogSnapshot = EMPTY,
) {
  return planCatalogPublication({ products, partner });
}

function option(over: Partial<LocalModifierOption> = {}): LocalModifierOption {
  return {
    id: 'opt-1',
    name: 'Bacon',
    priceCents: 500,
    isActive: true,
    sortOrder: 0,
    ...over,
  };
}

function modifierGroup(
  over: Partial<LocalModifierGroup> = {},
): LocalModifierGroup {
  return {
    id: 'group-1',
    name: 'Adicionais',
    isRequired: false,
    minSelected: 0,
    maxSelected: 3,
    isActive: true,
    sortOrder: 0,
    options: [option()],
    ...over,
  };
}

/** Espelho no parceiro do grupo planejado, como a listagem do iFood devolve. */
function partnerGroupOf(planned: ItemOptionGroupPlan) {
  return {
    id: planned.localGroupId,
    name: planned.name,
    min: planned.min,
    max: planned.max,
    status: 'AVAILABLE' as const,
    options: planned.options.map((entry) => ({
      id: entry.localModifierId,
      name: entry.name,
      priceCents: entry.priceCents,
      status: 'AVAILABLE' as const,
    })),
  };
}

/**
 * O MESMO grupo do parceiro, sem a chave `options` — o caso "parceiro que
 * informa o grupo sem as opcoes".
 *
 * Escrito como funcao com nome em vez de `const { options: _x, ...resto }` no
 * meio do teste: o descarte anonimo era uma variavel que ninguem le (o que
 * `no-unused-vars` acusa) e escondia a intencao atras de um underscore.
 */
function partnerGroupSemOpcoes(planned: ItemOptionGroupPlan) {
  const { id, name, min, max, status } = partnerGroupOf(planned);
  return { id, name, min, max, status };
}

describe('planCatalogPublication', () => {
  describe('externalCode', () => {
    it('grava o NOSSO id como externalCode', () => {
      // E isto que faz o pedido voltar ja mapeado e encerra o problema de
      // codigo instavel do parceiro.
      const plan = run([product({ id: 'nosso-id-123' })]);
      expect(plan.items[0].externalCode).toBe('nosso-id-123');
    });

    it('casa com o item do parceiro pelo externalCode, nao pelo nome', () => {
      const plan = run(
        [product({ id: 'prod-1', name: 'Batata Frita Grande' })],
        {
          categories: [{ id: 'pc-1', name: 'Porcoes' }],
          items: [
            {
              id: 'pi-1',
              externalCode: 'prod-1',
              name: 'Batata Frita',
              priceCents: 2500,
              status: 'AVAILABLE',
              categoryId: 'pc-1',
            },
          ],
        },
      );
      expect(plan.items[0].action).toBe('UPDATE');
      expect(plan.items[0].partnerItemId).toBe('pi-1');
    });

    it('copia de marca separada herda o vinculo da publicacao: UPDATE pelo codigo antigo, sem orfao', () => {
      // Separar a marca copia o produto e passa o vinculo para a copia; o
      // `externalId` continua sendo o id ANTIGO, carimbado la como externalCode.
      const plan = planCatalogPublication({
        products: [product({ id: 'copia-1', name: 'Calabresa' })],
        partner: {
          categories: [{ id: 'pc-1', name: 'Pizzas' }],
          items: [
            {
              id: 'pi-1',
              externalCode: 'antiga-1',
              name: 'Calabresa',
              priceCents: 4500,
              status: 'AVAILABLE',
              categoryId: 'pc-1',
            },
          ],
        },
        mappedPartnerItemByLocalProduct: new Map([['copia-1', 'antiga-1']]),
      });
      expect(plan.items[0].action).toBe('UPDATE');
      expect(plan.items[0].partnerItemId).toBe('pi-1');
      expect(plan.items[0].externalCode).toBe('copia-1');
      expect(plan.orphans).toEqual([]);
    });
  });

  describe('preco por canal', () => {
    it('usa o preco do canal quando existe', () => {
      const plan = run([
        product({ priceCents: 2500, channelPriceCents: 2990 }),
      ]);
      expect(plan.items[0].priceCents).toBe(2990);
      expect(plan.items[0].priceSource).toBe('CHANNEL');
    });

    it('cai no preco da casa quando nao ha preco de canal', () => {
      const plan = run([product({ priceCents: 2500 })]);
      expect(plan.items[0].priceCents).toBe(2500);
      expect(plan.items[0].priceSource).toBe('HOUSE');
    });

    it('preco de canal ZERO e lido como zero e vira impedimento ZERO_PRICE, nunca o preco da casa', () => {
      // Brinde ou item de campanha. Testar por veracidade transformaria zero em
      // "sem preco de canal" e publicaria o preco do salao (2500) por cima de
      // uma decisao. O parceiro exige preco positivo, entao o zero nao sobe:
      // vira impedimento com o nome do produto, em vez de um 400 depois.
      const plan = run([product({ priceCents: 2500, channelPriceCents: 0 })]);
      expect(plan.items).toHaveLength(0);
      expect(plan.blockers).toEqual([
        { code: 'ZERO_PRICE', name: 'Batata Frita', priceCents: 0 },
      ]);
    });

    it('NUNCA altera o preco da casa', () => {
      const local = product({ priceCents: 2500, channelPriceCents: 2990 });
      run([local]);
      expect(local.priceCents).toBe(2500);
    });

    it('bloqueia preco negativo em vez de publicar', () => {
      const plan = run([product({ channelPriceCents: -1 })]);
      expect(plan.blockers).toHaveLength(1);
      expect(plan.items).toHaveLength(0);
    });

    it('bloqueia preco nao inteiro, com codigo de maquina e nao frase pronta', () => {
      // O blocker atravessa a API ate a tela, que o traduz por `code`. Uma
      // frase montada aqui chegaria crua (e num idioma so) na unica faixa que
      // explica como destravar a publicacao.
      const plan = run([product({ channelPriceCents: 12.5 })]);
      expect(plan.blockers[0]).toEqual({
        code: 'INVALID_PRICE',
        name: 'Batata Frita',
        priceCents: 12.5,
      });
    });
  });

  describe('limites de texto do parceiro (A-13)', () => {
    // O parceiro recusa nome > 100 e descricao > 500 com um 400 por item. O
    // impedimento carrega `length` e `limit` para a tela dizer quanto cortar
    // — e o item NAO entra no plano (um PUT fadado gastaria o orcamento).
    it('nome com 101 caracteres e NAME_TOO_LONG com length/limit', () => {
      const name = 'N'.repeat(101);
      const plan = run([product({ name })]);
      expect(plan.items).toHaveLength(0);
      expect(plan.blockers).toEqual([
        { code: 'NAME_TOO_LONG', name, length: 101, limit: 100 },
      ]);
    });

    it('descricao com 501 caracteres e DESCRIPTION_TOO_LONG com length/limit', () => {
      const plan = run([product({ description: 'D'.repeat(501) })]);
      expect(plan.items).toHaveLength(0);
      expect(plan.blockers).toEqual([
        {
          code: 'DESCRIPTION_TOO_LONG',
          name: 'Batata Frita',
          length: 501,
          limit: 500,
        },
      ]);
    });

    it('exatamente no teto (100/500) publica; os dois estouros aparecem JUNTOS', () => {
      const ok = run([
        product({ name: 'N'.repeat(100), description: 'D'.repeat(500) }),
      ]);
      expect(ok.blockers).toEqual([]);
      expect(ok.items).toHaveLength(1);

      const both = run([
        product({ name: 'N'.repeat(101), description: 'D'.repeat(501) }),
      ]);
      expect(both.blockers.map((blocker) => blocker.code)).toEqual([
        'NAME_TOO_LONG',
        'DESCRIPTION_TOO_LONG',
      ]);
    });
  });

  describe('disponibilidade', () => {
    it('produto indisponivel aqui sobe PAUSADO, nao e omitido', () => {
      // Omitir deixaria o item visivel no parceiro com o estado antigo, e o
      // cliente pediria algo que acabou.
      const plan = run([product({ isAvailable: false })]);
      expect(plan.items).toHaveLength(1);
      expect(plan.items[0].status).toBe('UNAVAILABLE');
      expect(plan.preview.itemsPublishedPaused).toBe(1);
    });

    it('produto INATIVO nao vai para o canal', () => {
      // Cardapio arquivado: publicar ressuscitaria item que o restaurante tirou.
      const plan = run([product({ isActive: false })]);
      expect(plan.items).toHaveLength(0);
      expect(plan.categories).toHaveLength(0);
    });

    it('mudanca de status sozinha ja e UPDATE', () => {
      const plan = run([product({ isAvailable: false })], {
        categories: [{ id: 'pc-1', name: 'Porcoes' }],
        items: [
          {
            id: 'pi-1',
            externalCode: 'prod-1',
            name: 'Batata Frita',
            priceCents: 2500,
            status: 'AVAILABLE',
            categoryId: 'pc-1',
          },
        ],
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });
  });

  describe('o que UNCHANGED nao pode esconder', () => {
    const partnerBase = {
      id: 'pi-1',
      externalCode: 'prod-1',
      name: 'Batata Frita',
      priceCents: 2500,
      status: 'AVAILABLE' as const,
      categoryId: 'pc-1',
    };

    it('mudanca so de descricao ja e UPDATE', () => {
      // A descricao faz parte do payload publicado. UNCHANGED aqui deixaria o
      // texto velho ("contem gluten" removido) na loja para sempre, com o
      // preview dizendo "nada a publicar".
      const plan = run([product({ description: 'Nova porcao dupla' })], {
        categories: [{ id: 'pc-1', name: 'Porcoes' }],
        items: [{ ...partnerBase, description: 'Porcao' }],
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });

    it('parceiro que NAO informa descricao nao condena o item a UPDATE eterno', () => {
      // Campo ausente = "o parceiro nao contou"; null inventado marcaria
      // UPDATE em todo item com descricao local e o "sem mudanca" sumiria.
      const plan = run([product({ description: 'Porcao' })], {
        categories: [{ id: 'pc-1', name: 'Porcoes' }],
        items: [{ ...partnerBase }],
      });
      expect(plan.items[0].action).toBe('UNCHANGED');
    });

    it('mover o produto para uma secao NOVA e UPDATE, nao UNCHANGED', () => {
      // Sem isto a publicacao criaria a secao nova VAZIA no parceiro e
      // deixaria o item preso na secao antiga, com relatorio limpo.
      const plan = run(
        [product({ categoryId: 'cat-9', categoryName: 'Petiscos' })],
        {
          categories: [{ id: 'pc-1', name: 'Porcoes' }],
          items: [{ ...partnerBase, description: 'Porcao' }],
        },
      );
      expect(plan.categories[0].action).toBe('CREATE');
      expect(plan.items[0].action).toBe('UPDATE');
    });

    it('mover o produto para uma secao que ja existe la tambem e UPDATE', () => {
      const plan = run(
        [product({ categoryId: 'cat-9', categoryName: 'Petiscos' })],
        {
          categories: [
            { id: 'pc-1', name: 'Porcoes' },
            { id: 'pc-2', name: 'Petiscos' },
          ],
          items: [{ ...partnerBase, description: 'Porcao' }],
        },
      );
      expect(plan.categories[0]).toMatchObject({
        action: 'REUSE',
        partnerCategoryId: 'pc-2',
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });
  });

  describe('complementos (option groups)', () => {
    const partnerBase = {
      id: 'pi-1',
      externalCode: 'prod-1',
      name: 'Batata Frita',
      priceCents: 2500,
      status: 'AVAILABLE' as const,
      categoryId: 'pc-1',
    };
    const partnerCategories = [{ id: 'pc-1', name: 'Porcoes' }];

    it('opcao INATIVA nao sobe', () => {
      // Ela foi tirada do cardapio aqui; publicada, o cliente pagaria por um
      // adicional que a cozinha nao faz mais.
      const plan = run([
        product({
          modifierGroups: [
            modifierGroup({
              options: [
                option({ id: 'opt-1', name: 'Bacon' }),
                option({
                  id: 'opt-2',
                  name: 'Costela desfiada',
                  isActive: false,
                }),
              ],
            }),
          ],
        }),
      ]);
      const groups = plan.items[0].optionGroups;
      expect(groups).toHaveLength(1);
      expect(groups[0].options.map((entry) => entry.localModifierId)).toEqual([
        'opt-1',
      ]);
    });

    it('grupo obrigatorio sem opcao ativa e impedimento, nao item publicado', () => {
      // Publicado, o app exigiria uma escolha que nao existe e o cliente nunca
      // fecharia o pedido.
      const plan = run([
        product({
          modifierGroups: [
            modifierGroup({
              name: 'Ponto da carne',
              isRequired: true,
              options: [option({ isActive: false })],
            }),
          ],
        }),
      ]);
      expect(plan.items).toHaveLength(0);
      expect(plan.blockers).toEqual([
        {
          code: 'REQUIRED_GROUP_WITHOUT_OPTIONS',
          name: 'Batata Frita',
          groupName: 'Ponto da carne',
        },
      ]);
    });

    it('grupo OPCIONAL sem opcao ativa fica de fora sem travar', () => {
      const plan = run([
        product({
          modifierGroups: [
            modifierGroup({ options: [option({ isActive: false })] }),
          ],
        }),
      ]);
      expect(plan.blockers).toEqual([]);
      expect(plan.items[0].optionGroups).toEqual([]);
    });

    it('grupo INATIVO nao sobe nem trava, mesmo sendo obrigatorio', () => {
      // Grupo desativado e cardapio arquivado: travar por ele congelaria a
      // publicacao por uma decisao que o restaurante ja tomou.
      const plan = run([
        product({
          modifierGroups: [
            modifierGroup({ isRequired: true, isActive: false }),
          ],
        }),
      ]);
      expect(plan.blockers).toEqual([]);
      expect(plan.items[0].optionGroups).toEqual([]);
    });

    it('min de grupo obrigatorio e max(1, minSelected); opcional preserva o minSelected', () => {
      // `isRequired` com `minSelected: 0` existe no nosso modelo, mas `min: 0`
      // no parceiro significa opcional — publicaria a obrigatoriedade calada.
      const { groups } = planItemOptionGroups([
        modifierGroup({ id: 'g-req', isRequired: true, minSelected: 0 }),
        modifierGroup({
          id: 'g-min2',
          isRequired: true,
          minSelected: 2,
          maxSelected: 2,
          sortOrder: 1,
        }),
        modifierGroup({ id: 'g-opt', minSelected: 0, sortOrder: 2 }),
      ]);
      expect(groups.map((entry) => [entry.localGroupId, entry.min])).toEqual([
        ['g-req', 1],
        ['g-min2', 2],
        ['g-opt', 0],
      ]);
    });

    it('max nunca fica abaixo do min', () => {
      // "Escolha no minimo 1, no maximo 0" e um grupo impossivel de completar.
      const { groups } = planItemOptionGroups([
        modifierGroup({ isRequired: true, minSelected: 0, maxSelected: 0 }),
      ]);
      expect(groups[0]).toMatchObject({ min: 1, max: 1 });
    });

    it('ordena grupos e opcoes por sortOrder e numera sequence do zero', () => {
      // `sequence` entra no payload e no fingerprint: ordem dependente do banco
      // faria preview e publish assinarem planos diferentes.
      const { groups } = planItemOptionGroups([
        modifierGroup({ id: 'g-2', name: 'Zeta', sortOrder: 5 }),
        modifierGroup({
          id: 'g-1',
          name: 'Alfa',
          sortOrder: 1,
          options: [
            option({ id: 'o-b', name: 'B', sortOrder: 9 }),
            option({ id: 'o-a', name: 'A', sortOrder: 2 }),
          ],
        }),
      ]);
      expect(
        groups.map((entry) => [entry.localGroupId, entry.sequence]),
      ).toEqual([
        ['g-1', 0],
        ['g-2', 1],
      ]);
      expect(
        groups[0].options.map((entry) => [
          entry.localModifierId,
          entry.sequence,
        ]),
      ).toEqual([
        ['o-a', 0],
        ['o-b', 1],
      ]);
    });

    it('grupos identicos no parceiro mantem o item UNCHANGED', () => {
      const local = product({
        modifierGroups: [
          modifierGroup({ isRequired: true, minSelected: 1, maxSelected: 1 }),
        ],
      });
      const planned = planItemOptionGroups(local.modifierGroups!).groups;
      const plan = run([local], {
        categories: partnerCategories,
        items: [{ ...partnerBase, optionGroups: planned.map(partnerGroupOf) }],
      });
      expect(plan.items[0].action).toBe('UNCHANGED');
    });

    it('publicacao geral preserva pausa de grupo e opcao sem prometer reativacao', () => {
      const local = product({ modifierGroups: [modifierGroup()] });
      const planned = planItemOptionGroups(local.modifierGroups!).groups;
      const partner: PartnerCatalogSnapshot = {
        categories: partnerCategories,
        items: [
          {
            ...partnerBase,
            optionGroups: planned.map((group) => ({
              ...partnerGroupOf(group),
              status: 'UNAVAILABLE',
              options: partnerGroupOf(group).options.map((option) => ({
                ...option,
                status: 'UNAVAILABLE',
              })),
            })),
          },
        ],
      };
      expect(run([local], partner).items[0].action).toBe('UNCHANGED');
      const changed = run([{ ...local, name: 'Novo nome' }], partner).items[0];
      expect(changed.action).toBe('UPDATE');
      const payload = buildItemUpsertPayload(
        changed,
        'pc-1',
        null,
        collectPartnerSharedIds(partner),
        new Map(),
        partner,
      );
      expect(payload.optionGroups[0].status).toBe('UNAVAILABLE');
      expect(payload.options[0].status).toBe('UNAVAILABLE');
    });

    it('sequence divergente NAO forca UPDATE', () => {
      // Provado contra a API real: a listagem reindexa sequence numa ordem
      // propria, diferente da do GET do item. Compara-la condenaria itens
      // intactos a UPDATE eterno.
      const local = product({
        modifierGroups: [
          modifierGroup({ id: 'g-1', name: 'Alfa', sortOrder: 0 }),
          modifierGroup({
            id: 'g-2',
            name: 'Beta',
            sortOrder: 1,
            options: [option({ id: 'opt-9', name: 'Ovo', priceCents: 300 })],
          }),
        ],
      });
      const planned = planItemOptionGroups(local.modifierGroups!).groups;
      const plan = run([local], {
        categories: partnerCategories,
        items: [
          {
            ...partnerBase,
            // Ordem invertida, como a listagem faz.
            optionGroups: [...planned].reverse().map(partnerGroupOf),
          },
        ],
      });
      expect(plan.items[0].action).toBe('UNCHANGED');
    });

    it.each([
      [
        'preco de opcao diferente',
        (group: ReturnType<typeof partnerGroupOf>) => ({
          ...group,
          options: group.options.map((entry) => ({
            ...entry,
            priceCents: 999,
          })),
        }),
      ],
      [
        'nome de grupo diferente',
        (group: ReturnType<typeof partnerGroupOf>) => ({
          ...group,
          name: 'Outro',
        }),
      ],
      [
        'min diferente',
        (group: ReturnType<typeof partnerGroupOf>) => ({ ...group, min: 2 }),
      ],
      [
        'opcao a mais no parceiro',
        (group: ReturnType<typeof partnerGroupOf>) => ({
          ...group,
          options: [
            ...group.options,
            {
              id: 'fantasma',
              name: 'Fantasma',
              priceCents: 100,
              status: 'AVAILABLE' as const,
            },
          ],
        }),
      ],
    ])('%s vira UPDATE', (_label, mutate) => {
      const local = product({ modifierGroups: [modifierGroup()] });
      const planned = planItemOptionGroups(local.modifierGroups!).groups;
      const plan = run([local], {
        categories: partnerCategories,
        items: [
          {
            ...partnerBase,
            optionGroups: planned.map(partnerGroupOf).map(mutate),
          },
        ],
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });

    it('parceiro com grupo que nao publicamos vira UPDATE', () => {
      const plan = run([product()], {
        categories: partnerCategories,
        items: [
          {
            ...partnerBase,
            optionGroups: [
              partnerGroupOf(planItemOptionGroups([modifierGroup()]).groups[0]),
            ],
          },
        ],
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });

    it('parceiro que NAO informa grupos: sem grupos locais passa, com grupos vira UPDATE conservador', () => {
      // Sem o campo nao ha como afirmar "igual" sobre grupos que fazem parte
      // do payload — e UPDATE e idempotente porque os ids publicados sao os
      // nossos. Item sem grupos locais segue o precedente da descricao
      // ausente: nada a publicar, nada a comparar.
      const semGrupos = run([product()], {
        categories: partnerCategories,
        items: [{ ...partnerBase }],
      });
      expect(semGrupos.items[0].action).toBe('UNCHANGED');

      const comGrupos = run([product({ modifierGroups: [modifierGroup()] })], {
        categories: partnerCategories,
        items: [{ ...partnerBase }],
      });
      expect(comGrupos.items[0].action).toBe('UPDATE');
    });

    it('parceiro que informa o grupo sem as opcoes vira UPDATE conservador', () => {
      const local = product({ modifierGroups: [modifierGroup()] });
      const planned = planItemOptionGroups(local.modifierGroups!).groups;
      const plan = run([local], {
        categories: partnerCategories,
        items: [
          {
            ...partnerBase,
            optionGroups: planned.map((entry) => partnerGroupSemOpcoes(entry)),
          },
        ],
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });
  });

  describe('foto do produto', () => {
    const partnerBase = {
      id: 'pi-1',
      externalCode: 'prod-1',
      name: 'Batata Frita',
      priceCents: 2500,
      status: 'AVAILABLE' as const,
      categoryId: 'pc-1',
    };
    const partnerCategories = [{ id: 'pc-1', name: 'Porcoes' }];
    const CACHE = {
      sourceUrl: 'https://fotos.local/batata.png',
      sha256: 'a'.repeat(64),
      partnerPath: 'merchant-1/batata.png',
    };

    it('foto local sem foto no parceiro e UPDATE', () => {
      const plan = run([product({ imageUrl: CACHE.sourceUrl })], {
        categories: partnerCategories,
        items: [{ ...partnerBase, imagePath: null }],
      });
      expect(plan.items[0].action).toBe('UPDATE');
    });

    it('foto provada pelo cache mantem UNCHANGED', () => {
      // A URL de CDN da leitura termina com o caminho relativo que o upload
      // devolveu — e o unico elo verificavel entre "la" e "aqui".
      const plan = run(
        [product({ imageUrl: CACHE.sourceUrl, imageCache: CACHE })],
        {
          categories: partnerCategories,
          items: [
            {
              ...partnerBase,
              imagePath: `https://static-images.ifood.com.br/pratos/${CACHE.partnerPath}`,
            },
          ],
        },
      );
      expect(plan.items[0].action).toBe('UNCHANGED');
    });

    it('cache de OUTRA origem nao prova nada e vira UPDATE', () => {
      const plan = run(
        [
          product({
            imageUrl: 'https://fotos.local/nova.png',
            imageCache: CACHE,
          }),
        ],
        {
          categories: partnerCategories,
          items: [
            {
              ...partnerBase,
              imagePath: `https://static-images.ifood.com.br/pratos/${CACHE.partnerPath}`,
            },
          ],
        },
      );
      expect(plan.items[0].action).toBe('UPDATE');
    });

    it('sem foto local, a foto do parceiro nao pesa na comparacao', () => {
      // Nao removemos uma foto posta pelo portal: ausencia aqui nao prova
      // erro la, o mesmo principio dos orfaos.
      const plan = run([product()], {
        categories: partnerCategories,
        items: [
          {
            ...partnerBase,
            imagePath: 'https://static-images.ifood.com.br/pratos/x/y.png',
          },
        ],
      });
      expect(plan.items[0].action).toBe('UNCHANGED');
    });

    it('parceiro que NAO informa foto + foto local = UPDATE conservador', () => {
      const plan = run(
        [product({ imageUrl: CACHE.sourceUrl, imageCache: CACHE })],
        {
          categories: partnerCategories,
          items: [{ ...partnerBase }],
        },
      );
      expect(plan.items[0].action).toBe('UPDATE');
    });
  });

  describe('externalCode duplicado no parceiro', () => {
    it('a copia sombra aparece nos orfaos em vez de sumir das duas listas', () => {
      // `new Map(pares)` colapsaria a duplicata em silencio: o plano
      // atualizaria uma copia e a outra continuaria vendendo no preco velho
      // sem aparecer em lista nenhuma da revisao.
      const plan = run([product({ priceCents: 900 })], {
        categories: [{ id: 'pc-1', name: 'Porcoes' }],
        items: [
          {
            id: 'pi-1',
            externalCode: 'prod-1',
            name: 'Batata Frita',
            priceCents: 600,
            status: 'AVAILABLE',
            categoryId: 'pc-1',
          },
          {
            id: 'pi-2',
            externalCode: 'prod-1',
            name: 'Batata Frita',
            priceCents: 600,
            status: 'AVAILABLE',
            categoryId: 'pc-1',
          },
        ],
      });
      // Uma linha por produto, apontando para a copia escolhida…
      expect(plan.items).toHaveLength(1);
      expect(plan.items[0].partnerItemId).toBe('pi-1');
      // …e a sombra apontada para revisao humana.
      expect(plan.orphans.map((o) => o.partnerItemId)).toEqual(['pi-2']);
      expect(plan.preview.orphans).toBe(1);
    });
  });

  describe('secao pausada no parceiro', () => {
    it('reusar secao pausada gera aviso visivel na revisao', () => {
      // O PUT dentro de secao pausada responde 2xx e o item fica invisivel
      // para o cliente: sem o aviso, o relatorio diria sucesso sobre um
      // cardapio que ninguem ve.
      const plan = run([product()], {
        categories: [{ id: 'pc-1', name: 'Porcoes', status: 'UNAVAILABLE' }],
        items: [],
      });
      expect(plan.categories[0].action).toBe('REUSE');
      expect(plan.warnings).toEqual([
        { code: 'PARTNER_CATEGORY_PAUSED', name: 'Porcoes' },
      ]);
    });

    it('status ausente significa "nao sei", nunca aviso', () => {
      const plan = run([product()], {
        categories: [{ id: 'pc-1', name: 'Porcoes' }],
        items: [],
      });
      expect(plan.warnings).toEqual([]);
    });
  });

  describe('categorias', () => {
    it('cria a categoria quando o parceiro nao tem', () => {
      const plan = run();
      expect(plan.categories).toEqual([
        {
          action: 'CREATE',
          name: 'Porcoes',
          partnerCategoryId: null,
          localCategoryId: 'cat-1',
        },
      ]);
    });

    it('reusa a categoria existente ignorando caixa e acento', () => {
      // Criar uma segunda "Porções" ao lado de "PORCOES" duplicaria a secao na
      // loja do cliente.
      const plan = run([product({ categoryName: 'PORÇÕES' })], {
        categories: [{ id: 'pc-9', name: 'porcoes' }],
        items: [],
      });
      expect(plan.categories[0]).toMatchObject({
        action: 'REUSE',
        partnerCategoryId: 'pc-9',
      });
      expect(plan.preview.categoriesToCreate).toBe(0);
    });

    it('nao repete a categoria quando varios produtos a compartilham', () => {
      const plan = run([
        product({ id: 'p1' }),
        product({ id: 'p2', name: 'Onion Rings' }),
      ]);
      expect(plan.categories).toHaveLength(1);
      expect(plan.items).toHaveLength(2);
    });
  });

  describe('orfaos', () => {
    it('aponta item do parceiro que nao existe aqui, sem remover', () => {
      // Apagar por ausencia faria um produto legitimo desaparecer da loja no
      // primeiro erro de mapeamento.
      const plan = run([product()], {
        categories: [],
        items: [
          {
            id: 'pi-99',
            externalCode: 'sumiu',
            name: 'Item antigo',
            priceCents: 900,
            status: 'AVAILABLE',
            categoryId: null,
          },
        ],
      });
      expect(plan.orphans).toEqual([
        {
          partnerItemId: 'pi-99',
          name: 'Item antigo',
          externalCode: 'sumiu',
          priceCents: 900,
        },
      ]);
      expect(plan.preview.orphans).toBe(1);
    });

    it('item do parceiro SEM externalCode tambem e orfao', () => {
      // Foi criado a mao no painel do iFood: nao tem par local por definicao.
      const plan = run([product()], {
        categories: [],
        items: [
          {
            id: 'pi-98',
            externalCode: null,
            name: 'Criado no painel',
            priceCents: 500,
            status: 'AVAILABLE',
            categoryId: null,
          },
        ],
      });
      expect(plan.orphans).toHaveLength(1);
    });

    it('produto inativo aqui torna seu item publicado um orfao', () => {
      // Aponta para revisao humana em vez de despublicar sozinho.
      const plan = run([product({ isActive: false })], {
        categories: [],
        items: [
          {
            id: 'pi-1',
            externalCode: 'prod-1',
            name: 'Batata Frita',
            priceCents: 2500,
            status: 'AVAILABLE',
            categoryId: null,
          },
        ],
      });
      expect(plan.orphans.map((o) => o.partnerItemId)).toEqual(['pi-1']);
    });
  });

  describe('pre-visualizacao do impacto', () => {
    const partner: PartnerCatalogSnapshot = {
      categories: [{ id: 'pc-1', name: 'Porcoes' }],
      items: [
        {
          id: 'pi-1',
          externalCode: 'sobe',
          name: 'Sobe',
          priceCents: 1000,
          status: 'AVAILABLE',
          categoryId: 'pc-1',
        },
        {
          id: 'pi-2',
          externalCode: 'desce',
          name: 'Desce',
          priceCents: 5000,
          status: 'AVAILABLE',
          categoryId: 'pc-1',
        },
        {
          id: 'pi-3',
          externalCode: 'igual',
          name: 'Igual',
          priceCents: 3000,
          status: 'AVAILABLE',
          categoryId: 'pc-1',
        },
      ],
    };

    it('conta criacao, alteracao e o que nao muda', () => {
      const plan = run(
        [
          product({ id: 'sobe', name: 'Sobe', priceCents: 1200 }),
          product({ id: 'desce', name: 'Desce', priceCents: 4000 }),
          product({ id: 'igual', name: 'Igual', priceCents: 3000 }),
          product({ id: 'novo', name: 'Novo', priceCents: 800 }),
        ],
        partner,
      );
      expect(plan.preview).toMatchObject({
        itemsToCreate: 1,
        itemsToUpdate: 2,
        itemsUnchanged: 1,
        priceIncreases: 1,
        priceDecreases: 1,
      });
    });

    it('expoe a MAIOR variacao de preco para ancorar a revisao', () => {
      const plan = run(
        [
          product({ id: 'sobe', name: 'Sobe', priceCents: 1200 }),
          product({ id: 'desce', name: 'Desce', priceCents: 4000 }),
          product({ id: 'igual', name: 'Igual', priceCents: 3000 }),
        ],
        partner,
      );
      // 5000 -> 4000 e a maior, em modulo.
      expect(plan.preview.largestPriceSwingCents).toBe(1000);
    });

    it('cardapio vazio nao gera plano nem trava', () => {
      const plan = run([], EMPTY);
      expect(plan.items).toEqual([]);
      expect(plan.blockers).toEqual([]);
      expect(plan.preview.largestPriceSwingCents).toBe(0);
    });
  });
});

describe('buildItemUpsertPayload', () => {
  const base = {
    action: 'CREATE' as const,
    localProductId: 'prod-1',
    externalCode: 'prod-1',
    partnerItemId: null,
    name: 'Batata Frita',
    description: 'Porcao',
    priceCents: 2500,
    priceSource: 'HOUSE' as const,
    status: 'AVAILABLE' as const,
    localCategoryId: 'cat-1',
    categoryName: 'Porcoes',
    priceDeltaCents: null,
    optionGroups: [],
    imageUrl: null,
  };

  it('converte centavos para a unidade monetaria da API', () => {
    const payload = buildItemUpsertPayload(base, 'pc-1');
    expect(payload.item.price).toEqual({ value: 25 });
  });

  it('leva o externalCode no item E no produto', () => {
    // O pedido de volta traz o codigo do item; e por ele que o materializador
    // casa. O produto carrega o mesmo para o catalogo ficar coerente.
    const payload = buildItemUpsertPayload(base, 'pc-1');
    expect(payload.item.externalCode).toBe('prod-1');
    expect(payload.products[0].externalCode).toBe('prod-1');
  });

  it('omite o id quando o item e novo', () => {
    const payload = buildItemUpsertPayload(base, 'pc-1');
    expect('id' in payload.item).toBe(false);
  });

  it('envia o id quando o item ja existe no parceiro', () => {
    const payload = buildItemUpsertPayload(
      { ...base, action: 'UPDATE', partnerItemId: 'pi-1' },
      'pc-1',
    );
    expect(payload.item.id).toBe('pi-1');
  });

  it('omite descricao vazia em vez de enviar string vazia', () => {
    const payload = buildItemUpsertPayload(
      { ...base, description: null },
      'pc-1',
    );
    expect('description' in payload.products[0]).toBe(false);
  });

  it('leva o status pausado para o parceiro', () => {
    const payload = buildItemUpsertPayload(
      { ...base, status: 'UNAVAILABLE' },
      'pc-1',
    );
    expect(payload.item.status).toBe('UNAVAILABLE');
  });

  it('centavos que nao dividem redondo nao perdem precisao no plano', () => {
    const payload = buildItemUpsertPayload(
      { ...base, priceCents: 999 },
      'pc-1',
    );
    expect(payload.item.price.value).toBe(9.99);
  });

  describe('complementos no payload', () => {
    const groups: ItemOptionGroupPlan[] = [
      {
        localGroupId: 'group-1',
        name: 'Ponto da carne',
        min: 1,
        max: 1,
        sequence: 0,
        options: [
          {
            localModifierId: 'opt-1',
            name: 'Ao ponto',
            priceCents: 0,
            sequence: 0,
          },
          {
            localModifierId: 'opt-2',
            name: 'Bem passado',
            priceCents: 0,
            sequence: 1,
          },
        ],
      },
      {
        localGroupId: 'group-2',
        name: 'Adicionais',
        min: 0,
        max: 3,
        sequence: 1,
        options: [
          {
            localModifierId: 'opt-3',
            name: 'Bacon',
            priceCents: 599,
            sequence: 0,
          },
        ],
      },
    ];
    const withGroups = { ...base, optionGroups: groups };

    it('cada grupo leva optionIds — sem eles a API recusa o payload', () => {
      // Provado contra a API real: "Options provided in payload but no
      // optionGroups have optionIds".
      const payload = buildItemUpsertPayload(withGroups, 'pc-1');
      expect(payload.optionGroups.map((group) => group.optionIds)).toEqual([
        ['opt-1', 'opt-2'],
        ['opt-3'],
      ]);
      expect(payload.optionGroups[0]).toMatchObject({
        id: 'group-1',
        externalCode: 'group-1',
        name: 'Ponto da carne',
        status: 'AVAILABLE',
        min: 1,
        max: 1,
        sequence: 0,
      });
    });

    it('cada OPCAO vira uma entrada propria em products', () => {
      // A opcao e um produto no modelo do iFood; sem a entrada, o PUT recusa.
      const payload = buildItemUpsertPayload(withGroups, 'pc-1');
      expect(payload.products.slice(1)).toEqual([
        { id: 'opt-1', externalCode: 'opt-1', name: 'Ao ponto' },
        { id: 'opt-2', externalCode: 'opt-2', name: 'Bem passado' },
        { id: 'opt-3', externalCode: 'opt-3', name: 'Bacon' },
      ]);
    });

    it('o produto principal referencia os grupos por id/min/max/sequence', () => {
      const payload = buildItemUpsertPayload(withGroups, 'pc-1');
      expect(payload.products[0].optionGroups).toEqual([
        { id: 'group-1', min: 1, max: 1, sequence: 0 },
        { id: 'group-2', min: 0, max: 3, sequence: 1 },
      ]);
    });

    it('opcao converte centavos para unidade monetaria e aponta para o grupo', () => {
      const payload = buildItemUpsertPayload(withGroups, 'pc-1');
      const bacon = payload.options.find((entry) => entry.id === 'opt-3');
      expect(bacon).toEqual({
        id: 'opt-3',
        groupId: 'group-2',
        status: 'AVAILABLE',
        sequence: 0,
        price: { value: 5.99 },
        externalCode: 'opt-3',
        productId: 'opt-3',
      });
    });

    it('item sem grupos nao ganha optionGroups no produto principal', () => {
      // O formato sem grupos ja esta provado com 200; inventar a chave vazia
      // seria mudar um payload que funciona.
      const payload = buildItemUpsertPayload(base, 'pc-1');
      expect('optionGroups' in payload.products[0]).toBe(false);
      expect(payload.optionGroups).toEqual([]);
      expect(payload.options).toEqual([]);
    });
  });

  describe('grupo compartilhado que ja existe no parceiro', () => {
    // Provado na loja de teste em 11/09/2026: o PUT de item NOVO insere tudo
    // que vem em products/optionGroups/options e o lote inteiro e recusado
    // quando um id ja existe ("a product with the id '...' already exists").
    // "Ponto da carne" em todo lanche e o caso normal — o segundo lanche so
    // sobe se o grupo entrar como referencia, nao como criacao.
    const groups: ItemOptionGroupPlan[] = [
      {
        localGroupId: 'group-1',
        name: 'Ponto da carne',
        min: 1,
        max: 1,
        sequence: 0,
        options: [
          {
            localModifierId: 'opt-1',
            name: 'Ao ponto',
            priceCents: 0,
            sequence: 0,
          },
          {
            localModifierId: 'opt-2',
            name: 'Bem passado',
            priceCents: 0,
            sequence: 1,
          },
        ],
      },
      {
        localGroupId: 'group-2',
        name: 'Adicionais',
        min: 0,
        max: 3,
        sequence: 1,
        options: [
          {
            localModifierId: 'opt-3',
            name: 'Bacon',
            priceCents: 599,
            sequence: 0,
          },
        ],
      },
    ];
    const withGroups = { ...base, optionGroups: groups };
    const existing = {
      groupIds: new Set(['group-1']),
      optionIds: new Set(['opt-1', 'opt-2']),
    };

    it('item novo referencia o grupo existente sem recria-lo nem as opcoes', () => {
      const payload = buildItemUpsertPayload(
        withGroups,
        'pc-1',
        null,
        existing,
      );
      // A referencia no produto principal fica INTEIRA: e ela que liga o
      // item ao grupo que ja vive la.
      expect(payload.products[0].optionGroups).toEqual([
        { id: 'group-1', min: 1, max: 1, sequence: 0 },
        { id: 'group-2', min: 0, max: 3, sequence: 1 },
      ]);
      expect(payload.optionGroups.map((group) => group.id)).toEqual([
        'group-2',
      ]);
      expect(payload.options.map((option) => option.id)).toEqual(['opt-3']);
      expect(payload.products.map((product) => product.id)).toEqual([
        'prod-1',
        'opt-3',
      ]);
    });

    it('opcao cujo produto ja existe nao ganha entrada em products nem em grupo novo', () => {
      const payload = buildItemUpsertPayload(withGroups, 'pc-1', null, {
        groupIds: new Set<string>(),
        optionIds: new Set(['opt-3']),
      });
      expect(payload.optionGroups.map((group) => group.id)).toEqual([
        'group-1',
        'group-2',
      ]);
      // O grupo novo continua listando a opcao (e por `optionIds` que ela
      // entra no grupo); so a entrada de PRODUTO dela e omitida.
      expect(payload.optionGroups[1].optionIds).toEqual(['opt-3']);
      expect(payload.options.map((option) => option.id)).toEqual([
        'opt-1',
        'opt-2',
        'opt-3',
      ]);
      expect(payload.products.map((product) => product.id)).toEqual([
        'prod-1',
        'opt-1',
        'opt-2',
      ]);
    });

    it('item que ja existe (UPDATE) segue com o payload inteiro', () => {
      // Em modo de atualizacao o parceiro atualiza em vez de inserir; e por
      // aqui que uma opcao nova entra num grupo compartilhado.
      const payload = buildItemUpsertPayload(
        { ...withGroups, action: 'UPDATE', partnerItemId: 'pi-1' },
        'pc-1',
        null,
        existing,
      );
      expect(payload.optionGroups.map((group) => group.id)).toEqual([
        'group-1',
        'group-2',
      ]);
      expect(payload.options.map((option) => option.id)).toEqual([
        'opt-1',
        'opt-2',
        'opt-3',
      ]);
      expect(payload.products.map((product) => product.id)).toEqual([
        'prod-1',
        'opt-1',
        'opt-2',
        'opt-3',
      ]);
    });

    it('sem lista do parceiro, o payload e o de sempre', () => {
      expect(buildItemUpsertPayload(withGroups, 'pc-1')).toEqual(
        buildItemUpsertPayload(withGroups, 'pc-1', null, {
          groupIds: new Set<string>(),
          optionIds: new Set<string>(),
        }),
      );
    });
  });

  describe('collectPartnerSharedIds', () => {
    const partnerItem = (
      id: string,
      optionGroups?: PartnerOptionGroup[],
    ): PartnerCatalogSnapshot['items'][number] => ({
      id,
      externalCode: null,
      name: id,
      priceCents: 100,
      status: 'AVAILABLE',
      categoryId: 'pc-1',
      ...(optionGroups ? { optionGroups } : {}),
    });

    it('junta grupos e opcoes de TODOS os itens, pelos nossos ids, sem repetir', () => {
      const shared = collectPartnerSharedIds({
        items: [
          partnerItem('a', [
            {
              id: 'group-1',
              name: 'Ponto da carne',
              min: 1,
              max: 1,
              options: [{ id: 'opt-1', name: 'Ao ponto', priceCents: 0 }],
            },
          ]),
          partnerItem('b', [
            {
              id: 'group-1',
              name: 'Ponto da carne',
              min: 1,
              max: 1,
              options: [{ id: 'opt-1', name: 'Ao ponto', priceCents: 0 }],
            },
            // Grupo sem `options` (adapter que nao leu): o id do grupo conta
            // mesmo assim — e ele que o lote recusaria.
            { id: 'group-2', name: 'Adicionais', min: 0, max: 3 },
          ]),
          partnerItem('c'),
        ],
      });
      expect([...shared.groupIds]).toEqual(['group-1', 'group-2']);
      expect([...shared.optionIds]).toEqual(['opt-1']);
    });

    it('parceiro sem itens devolve conjuntos vazios', () => {
      const shared = collectPartnerSharedIds({ items: [] });
      expect(shared.groupIds.size).toBe(0);
      expect(shared.optionIds.size).toBe(0);
    });
  });

  describe('foto no payload', () => {
    it('imagePath resolvido entra no produto principal', () => {
      const payload = buildItemUpsertPayload(
        base,
        'pc-1',
        'merchant-1/foto.png',
      );
      expect(payload.products[0].imagePath).toBe('merchant-1/foto.png');
    });

    it('sem imagePath a chave fica FORA — nunca string vazia', () => {
      // `imagePath: ""` poderia apagar uma foto posta pelo portal.
      const payload = buildItemUpsertPayload(base, 'pc-1', null);
      expect('imagePath' in payload.products[0]).toBe(false);
    });
  });
});

describe('monetaryToCents (fronteira de dinheiro com o parceiro)', () => {
  it('arredonda em vez de truncar', () => {
    // `19.99 * 100` da 1998.9999... em ponto flutuante. Truncar produziria
    // R$ 19,98 num item de R$ 19,99 — um centavo por item que so aparece no
    // fechamento do caixa.
    expect(monetaryToCents({ value: 19.99 })).toBe(1999);
    expect(monetaryToCents({ value: 0.07 })).toBe(7);
  });

  it('aceita numero cru e objeto com value', () => {
    expect(monetaryToCents(25)).toBe(2500);
    expect(monetaryToCents({ value: 25 })).toBe(2500);
  });

  it('formato ausente devolve zero, nunca NaN', () => {
    // NaN contaminaria toda comparacao de preco do plano silenciosamente.
    expect(monetaryToCents(undefined)).toBe(0);
    expect(monetaryToCents(null)).toBe(0);
    expect(monetaryToCents({ value: 'abc' })).toBe(0);
    expect(monetaryToCents({})).toBe(0);
  });
});

describe('buildItemUpsertPayload — identidade do produto no parceiro', () => {
  const base = {
    action: 'CREATE' as const,
    localProductId: 'eeb82ecd-28b2-4715-8a40-a1f2542f14d1',
    externalCode: 'eeb82ecd-28b2-4715-8a40-a1f2542f14d1',
    partnerItemId: null,
    name: 'Batata Frita',
    description: null,
    priceCents: 1800,
    priceSource: 'HOUSE' as const,
    status: 'AVAILABLE' as const,
    localCategoryId: 'cat-1',
    categoryName: 'Porcoes',
    priceDeltaCents: null,
    optionGroups: [],
    imageUrl: null,
  };

  it('envia productId no item e id no produto', () => {
    // A API recusa com 400 "must be a UUID" sem os dois: item e a oferta,
    // product e a coisa, e o item aponta para o produto.
    const payload = buildItemUpsertPayload(base, 'pc-1');
    expect(payload.item.productId).toBe(base.localProductId);
    expect(payload.products[0].id).toBe(base.localProductId);
  });

  it('usa o MESMO id nos dois, tornando a republicacao idempotente', () => {
    // Republicar atualiza o mesmo produto em vez de criar duplicado, sem
    // precisar guardar um segundo identificador.
    const primeira = buildItemUpsertPayload(base, 'pc-1');
    const segunda = buildItemUpsertPayload(base, 'pc-1');
    expect(primeira.item.productId).toBe(segunda.products[0].id);
    expect(primeira.products[0].id).toBe(segunda.item.productId);
  });
});

describe('describeProviderError', () => {
  it('extrai o campo recusado, que e o que resolve o problema', () => {
    const body = {
      error: {
        code: 'BadRequest',
        message: 'FullItemDto is not valid',
        details: [
          {
            field: 'ItemDto.productId',
            message: 'item.productId must be a UUID',
          },
        ],
      },
    };
    expect(describeProviderError(body)).toBe(
      'FullItemDto is not valid (ItemDto.productId item.productId must be a UUID)',
    );
  });

  it('sobrevive a corpo sem a forma esperada', () => {
    // Provedor devolvendo HTML de proxy nao pode derrubar o relato do erro.
    expect(describeProviderError('<html>502</html>')).toContain('502');
    expect(describeProviderError(null)).toBe('sem corpo');
    expect(describeProviderError({})).toBe('erro sem mensagem');
  });

  it('limita o tamanho para nao entupir o diario', () => {
    const body = { error: { message: 'x'.repeat(2000) } };
    expect(describeProviderError(body).length).toBeLessThanOrEqual(400);
  });
});

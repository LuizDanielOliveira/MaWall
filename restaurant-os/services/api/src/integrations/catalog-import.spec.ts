import { planCatalogImport, type LocalImportMenu } from './catalog-import';
import type { PartnerCatalogSnapshot } from './catalog-publication';

/**
 * Espelho INVERSO do cardapio — o planejador puro.
 *
 * O que estes testes protegem nao e "a funcao devolve o objeto certo": e o
 * conjunto de promessas que fazem esta operacao ser segura de rodar sobre um
 * cardapio que ja esta vendendo.
 *
 * 1. nada que foi decidido AQUI e sobrescrito (nome, preco da casa, preco de
 *    canal, descricao escrita, produto arquivado);
 * 2. item que ja e nosso vira VINCULO, nunca copia — duas copias do mesmo
 *    produto no cardapio e o estrago que nao aparece ate alguem vender;
 * 3. vinculo FORTE (o da publicacao) nunca e trocado por um fraco.
 */

const EMPTY_LOCAL: LocalImportMenu = {
  categories: [],
  products: [],
  modifierGroups: [],
};

function partner(
  overrides: Partial<PartnerCatalogSnapshot> = {},
): PartnerCatalogSnapshot {
  return {
    categories: [{ id: 'cat-bebidas', name: 'Bebidas', status: 'AVAILABLE' }],
    items: [],
    ...overrides,
  };
}

function partnerItem(
  overrides: Partial<PartnerCatalogSnapshot['items'][number]> = {},
): PartnerCatalogSnapshot['items'][number] {
  return {
    id: 'if-item-1',
    externalCode: null,
    name: 'Cerveja Brahma',
    priceCents: 600,
    status: 'AVAILABLE',
    categoryId: 'cat-bebidas',
    ...overrides,
  };
}

function plan(input: {
  partner: PartnerCatalogSnapshot;
  local?: LocalImportMenu;
  mapped?: Map<string, string>;
}) {
  return planCatalogImport({
    partner: input.partner,
    local: input.local ?? EMPTY_LOCAL,
    mappedProductByPartnerItem: input.mapped ?? new Map(),
  });
}

describe('planCatalogImport — item novo', () => {
  it('item sem par local vira CREATE com preco de casa E de canal do parceiro', () => {
    const result = plan({ partner: partner({ items: [partnerItem()] }) });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({
      action: 'CREATE',
      name: 'Cerveja Brahma',
      matchedBy: null,
      localProductId: null,
      housePriceCents: 600,
      // O preco de canal NASCE junto e igual: sem ele, baixar o preco do salao
      // amanha baixaria o preco no iFood na proxima publicacao.
      channelPriceCents: 600,
      linkMapping: true,
    });
    expect(result.preview.itemsToCreate).toBe(1);
  });

  it('avisa que o preco da casa vem do parceiro — o erro que cobra do cliente', () => {
    const result = plan({ partner: partner({ items: [partnerItem()] }) });

    expect(result.items[0].notes).toContainEqual({
      code: 'HOUSE_PRICE_FROM_PARTNER',
      partnerCents: 600,
    });
    expect(result.preview.housePricesFromPartner).toBe(1);
  });

  it('item pausado no parceiro nasce indisponivel, nao ausente', () => {
    const result = plan({
      partner: partner({ items: [partnerItem({ status: 'UNAVAILABLE' })] }),
    });

    expect(result.items[0]).toMatchObject({
      action: 'CREATE',
      isAvailable: false,
    });
    expect(result.items[0].notes).toContainEqual({
      code: 'PARTNER_ITEM_PAUSED',
    });
    expect(result.preview.itemsPaused).toBe(1);
  });

  it('secao do parceiro sem item importavel NAO nasce aqui', () => {
    const result = plan({
      partner: partner({
        categories: [
          { id: 'cat-bebidas', name: 'Bebidas', status: 'AVAILABLE' },
          { id: 'cat-vazia', name: 'Sobremesas', status: 'AVAILABLE' },
        ],
        items: [partnerItem()],
      }),
    });

    expect(result.categories.map((category) => category.name)).toEqual([
      'Bebidas',
    ]);
    expect(result.preview.categoriesToCreate).toBe(1);
  });
});

describe('planCatalogImport — item que ja e nosso', () => {
  const localCerveja = {
    id: 'prod-1',
    name: 'Cerveja Brahma',
    description: null,
    imageUrl: null,
    priceCents: 500,
    isActive: true,
    categoryId: null,
    channelPriceCents: null,
    modifierGroupIds: [],
  };

  it('casa por NOME e completa so o que esta vazio — nunca o preco da casa', () => {
    const result = plan({
      partner: partner({
        items: [partnerItem({ description: 'Long neck 355ml' })],
      }),
      local: { ...EMPTY_LOCAL, products: [localCerveja] },
    });

    expect(result.items[0]).toMatchObject({
      action: 'COMPLETE',
      matchedBy: 'NAME',
      localProductId: 'prod-1',
      // O preco da casa NAO e proposto: quem decidiu R$ 5,00 foi alguem daqui.
      housePriceCents: null,
      channelPriceCents: 600,
    });
    expect(result.items[0].fills.sort()).toEqual([
      'CATEGORY',
      'CHANNEL_PRICE',
      'DESCRIPTION',
    ]);
    expect(result.items[0].notes).toContainEqual({
      code: 'HOUSE_PRICE_DIFFERS',
      localCents: 500,
      partnerCents: 600,
    });
  });

  it('descricao ja escrita aqui nao e substituida pela do parceiro', () => {
    const result = plan({
      partner: partner({
        items: [partnerItem({ description: 'Texto do parceiro' })],
      }),
      local: {
        ...EMPTY_LOCAL,
        products: [
          {
            ...localCerveja,
            description: 'Texto que alguem escreveu aqui',
            categoryId: 'cat-local',
          },
        ],
        categories: [{ id: 'cat-local', name: 'Bebidas', sortOrder: 0 }],
      },
    });

    expect(result.items[0].fills).not.toContain('DESCRIPTION');
    expect(result.items[0].fills).not.toContain('CATEGORY');
  });

  it('preco de canal ja decidido NAO e sobrescrito — vira divergencia', () => {
    const result = plan({
      partner: partner({ items: [partnerItem()] }),
      local: {
        ...EMPTY_LOCAL,
        products: [{ ...localCerveja, channelPriceCents: 550 }],
      },
    });

    expect(result.items[0].channelPriceCents).toBeNull();
    expect(result.items[0].fills).not.toContain('CHANNEL_PRICE');
    expect(result.items[0].notes).toContainEqual({
      code: 'CHANNEL_PRICE_DIVERGES',
      localCents: 550,
      partnerCents: 600,
    });
    expect(result.preview.channelPriceDivergences).toBe(1);
  });

  it('preco de canal ZERO e decisao valida, nao ausencia de decisao', () => {
    // `||` no lugar de `??` transformaria brinde em "sem preco de canal" e a
    // importacao gravaria o preco do parceiro por cima de uma cortesia.
    const result = plan({
      partner: partner({ items: [partnerItem()] }),
      local: {
        ...EMPTY_LOCAL,
        products: [{ ...localCerveja, channelPriceCents: 0 }],
      },
    });

    expect(result.items[0].channelPriceCents).toBeNull();
    expect(result.items[0].notes).toContainEqual({
      code: 'CHANNEL_PRICE_DIVERGES',
      localCents: 0,
      partnerCents: 600,
    });
  });

  it('produto arquivado aqui e apontado, nunca reativado', () => {
    const result = plan({
      partner: partner({ items: [partnerItem()] }),
      local: {
        ...EMPTY_LOCAL,
        products: [{ ...localCerveja, isActive: false }],
      },
    });

    expect(result.items[0].notes).toContainEqual({
      code: 'LOCAL_PRODUCT_INACTIVE',
    });
    // Nenhum campo do plano liga o produto de volta.
    expect(result.items[0].action).not.toBe('CREATE');
  });

  describe('conexao de uma marca, em filial com outras lojas', () => {
    const fora = {
      id: 'cat-fora',
      name: 'Porcoes',
      sortOrder: 0,
      inScope: false,
    };
    const dentro = {
      id: 'cat-dentro',
      name: 'Burgers',
      sortOrder: 1,
      inScope: true,
    };

    it('casa por nome fora do recorte, sem duplicar, e diz que a categoria vem junto', () => {
      const result = plan({
        partner: partner({
          items: [partnerItem({ name: 'Cerveja Brahma', externalCode: null })],
        }),
        local: {
          ...EMPTY_LOCAL,
          categories: [fora, dentro],
          products: [
            { ...localCerveja, categoryId: fora.id, inScope: false },
            {
              ...localCerveja,
              id: 'prod-2',
              name: 'Outro',
              categoryId: fora.id,
              inScope: false,
            },
            {
              ...localCerveja,
              id: 'prod-3',
              name: 'Longe',
              categoryId: 'cat-z',
              inScope: false,
            },
            {
              ...localCerveja,
              id: 'prod-4',
              name: 'Daqui',
              categoryId: dentro.id,
              inScope: true,
            },
          ],
        },
      });

      expect(result.items[0].action).not.toBe('CREATE');
      expect(result.items[0].localProductId).toBe('prod-1');
      expect(result.sharedCategories).toEqual([
        { localCategoryId: fora.id, name: 'Porcoes' },
      ]);
      // "So aqui" e o que fica na loja depois: inclui o que veio com a categoria,
      // nunca o que continua em outra loja.
      expect(
        result.localOnly.map((item) => item.localProductId).sort(),
      ).toEqual(['prod-2', 'prod-4']);
    });

    it('produto de outra loja nao recebe complemento deste iFood', () => {
      const result = plan({
        partner: partner({
          items: [
            partnerItem({
              name: 'Cerveja Brahma',
              externalCode: null,
              optionGroups: [
                {
                  id: 'g1',
                  name: 'Gelo',
                  minSelected: 1,
                  maxSelected: 1,
                  options: [{ id: 'o1', name: 'Com', priceCents: 0 }],
                },
              ],
            } as never),
          ],
        }),
        local: {
          ...EMPTY_LOCAL,
          categories: [fora],
          products: [{ ...localCerveja, categoryId: fora.id, inScope: false }],
        },
      });
      expect(result.items[0].groups).toEqual([]);
    });

    it('sem marca nada muda: nada e compartilhado', () => {
      const result = plan({
        partner: partner({
          items: [partnerItem({ name: 'Cerveja Brahma', externalCode: null })],
        }),
        local: { ...EMPTY_LOCAL, products: [localCerveja] },
      });
      expect(result.sharedCategories).toEqual([]);
    });
  });

  it('produto local sem par no parceiro entra em localOnly, nao some', () => {
    const result = plan({
      partner: partner({ items: [] }),
      local: { ...EMPTY_LOCAL, products: [localCerveja] },
    });

    expect(result.localOnly).toEqual([
      {
        localProductId: 'prod-1',
        name: 'Cerveja Brahma',
        priceCents: 500,
        isActive: true,
      },
    ]);
  });
});

describe('planCatalogImport — identidade do vinculo', () => {
  const localProduct = {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Cerveja Brahma',
    description: 'ja escrita',
    imageUrl: 'https://cdn/foto.jpg',
    priceCents: 600,
    isActive: true,
    categoryId: 'cat-local',
    channelPriceCents: 600,
    modifierGroupIds: [],
  };
  const localWithCategory: LocalImportMenu = {
    categories: [{ id: 'cat-local', name: 'Bebidas', sortOrder: 0 }],
    products: [localProduct],
    modifierGroups: [],
  };

  it('item que NOS publicamos nao tem o vinculo reescrito', () => {
    // Este e o teste que impede uma regressao cara: a publicacao grava
    // `externalId` = o NOSSO id de produto, que e a chave que o pedido carrega
    // quando chega. Trocar isso pelo id do item do parceiro degradaria o
    // mapeamento para casamento por nome — e renomear o produto o quebraria.
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            externalCode: localProduct.id,
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: localWithCategory,
    });

    expect(result.items[0]).toMatchObject({
      matchedBy: 'EXTERNAL_CODE',
      linkMapping: false,
      action: 'UNCHANGED',
    });
  });

  it('vinculo ja existente e reconhecido e nao vira trabalho de novo', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: localWithCategory,
      mapped: new Map([['if-item-1', localProduct.id]]),
    });

    expect(result.items[0]).toMatchObject({
      matchedBy: 'MAPPING',
      linkMapping: false,
      action: 'UNCHANGED',
    });
    expect(result.preview.itemsUnchanged).toBe(1);
  });

  it('casamento por nome e o UNICO que grava vinculo novo', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: localWithCategory,
    });

    expect(result.items[0]).toMatchObject({
      matchedBy: 'NAME',
      linkMapping: true,
      action: 'LINK',
    });
    expect(result.preview.itemsToLink).toBe(1);
  });

  it('o vinculo VENCE o nome quando os dois discordam', () => {
    // Vinculo e decisao registrada; nome e semelhanca. Deixar o nome vencer
    // desfaria em silencio um mapeamento que alguem conferiu.
    const outro = { ...localProduct, id: 'outro-id', name: 'Outro nome' };
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: { ...localWithCategory, products: [localProduct, outro] },
      mapped: new Map([['if-item-1', 'outro-id']]),
    });

    expect(result.items[0]).toMatchObject({
      matchedBy: 'MAPPING',
      localProductId: 'outro-id',
    });
  });
});

describe('planCatalogImport — venda que nao move estoque', () => {
  /**
   * O erro mais caro desta importacao e o SILENCIOSO: o produto entra, vende no
   * canal, a cozinha produz e nenhum insumo e descontado. So aparece no
   * inventario do fim do mes. Estes testes garantem que o plano SEMPRE conta os
   * dois caminhos que levam ate ele.
   */
  const semFicha = {
    id: 'prod-1',
    name: 'Cerveja Brahma',
    description: 'ja escrita',
    imageUrl: 'https://cdn/foto.jpg',
    priceCents: 600,
    isActive: true,
    categoryId: 'cat-local',
    channelPriceCents: 600,
    modifierGroupIds: [],
    hasRecipe: false,
  };
  const comCategoria: LocalImportMenu = {
    categories: [{ id: 'cat-local', name: 'Bebidas', sortOrder: 0 }],
    products: [semFicha],
    modifierGroups: [],
  };

  it('produto que NASCE da importacao sempre avisa: nao ha ficha de onde tirar', () => {
    const result = plan({ partner: partner({ items: [partnerItem()] }) });

    expect(result.items[0].notes).toContainEqual({
      code: 'SELLS_WITHOUT_STOCK',
    });
    expect(result.preview.productsWithoutRecipe).toBe(1);
  });

  it('produto que JA existia sem ficha tambem avisa', () => {
    // A importacao nao piora nada aqui — mas passa a vender o produto no canal,
    // e este e o ultimo momento em que da para cadastrar a ficha antes do
    // primeiro pedido.
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: comCategoria,
    });

    expect(result.items[0].notes).toContainEqual({
      code: 'SELLS_WITHOUT_STOCK',
    });
    expect(result.preview.productsWithoutRecipe).toBe(1);
  });

  it('produto COM ficha nao entra na conta', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: {
        ...comCategoria,
        products: [{ ...semFicha, hasRecipe: true }],
      },
    });

    expect(result.items[0].notes).not.toContainEqual({
      code: 'SELLS_WITHOUT_STOCK',
    });
    expect(result.preview.productsWithoutRecipe).toBe(0);
  });

  it('item UNCHANGED tambem conta — ele vende sem baixar do mesmo jeito', () => {
    // Contar so o que MUDA esconderia metade do problema: o item ja espelhado e
    // sem ficha continua vendendo calado.
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      local: comCategoria,
      mapped: new Map([['if-item-1', 'prod-1']]),
    });

    expect(result.items[0].action).toBe('UNCHANGED');
    expect(result.preview.productsWithoutRecipe).toBe(1);
  });
});

describe('planCatalogImport — impedimentos', () => {
  it('item sem nome e pulado, nao criado', () => {
    const result = plan({
      partner: partner({ items: [partnerItem({ name: '   ' })] }),
    });

    expect(result.items).toHaveLength(0);
    expect(result.blockers).toEqual([
      {
        code: 'PARTNER_ITEM_WITHOUT_NAME',
        partnerItemId: 'if-item-1',
        name: '(sem nome)',
      },
    ]);
  });

  it('preco invalido no parceiro nao vira produto', () => {
    const result = plan({
      partner: partner({ items: [partnerItem({ priceCents: Number.NaN })] }),
    });

    expect(result.items).toHaveLength(0);
    expect(result.blockers[0].code).toBe('PARTNER_ITEM_INVALID_PRICE');
  });

  it('dois itens do parceiro com o mesmo nome: o segundo e pulado', () => {
    // O cardapio daqui recusa nome duplicado. Criar os dois quebraria no meio
    // da importacao, deixando o operador com metade do cardapio dentro.
    const result = plan({
      partner: partner({
        items: [
          partnerItem({ id: 'if-1', name: 'Cerveja Brahma' }),
          partnerItem({ id: 'if-2', name: 'CERVEJA  BRAHMA' }),
        ],
      }),
    });

    expect(result.items.map((item) => item.partnerItemId)).toEqual(['if-1']);
    expect(result.blockers).toEqual([
      {
        code: 'DUPLICATE_PARTNER_NAME',
        partnerItemId: 'if-2',
        name: 'CERVEJA  BRAHMA',
      },
    ]);
  });

  it('dois itens do parceiro apontando para o MESMO produto nosso: o segundo e pulado', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({ id: 'if-1', name: 'Cerveja Brahma' }),
          partnerItem({ id: 'if-2', name: 'Cerveja Brahmá' }),
        ],
      }),
      local: {
        ...EMPTY_LOCAL,
        products: [
          {
            id: 'prod-1',
            name: 'Cerveja Brahma',
            description: null,
            imageUrl: null,
            priceCents: 500,
            isActive: true,
            categoryId: null,
            channelPriceCents: null,
            modifierGroupIds: [],
          },
        ],
      },
    });

    expect(result.items).toHaveLength(1);
    expect(result.blockers[0]).toMatchObject({
      code: 'DUPLICATE_PARTNER_NAME',
      partnerItemId: 'if-2',
    });
  });
});

describe('planCatalogImport — complementos', () => {
  const grupo = {
    id: 'if-grp-1',
    name: 'Ponto da carne',
    min: 1,
    max: 1,
    status: 'AVAILABLE' as const,
    options: [
      {
        id: 'if-opt-1',
        name: 'Mal passado',
        priceCents: 0,
        status: 'AVAILABLE' as const,
      },
      {
        id: 'if-opt-2',
        name: 'Ao ponto',
        priceCents: 200,
        status: 'AVAILABLE' as const,
      },
    ],
  };

  it('grupo do parceiro vira grupo local, contado UMA vez para varios itens', () => {
    // No parceiro o grupo pertence ao ITEM; aqui ele e da FILIAL. Contar por
    // ocorrencia criaria "Ponto da carne" uma vez por item.
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            id: 'if-1',
            name: 'Burger da Casa',
            optionGroups: [grupo],
          }),
          partnerItem({
            id: 'if-2',
            name: 'Burger Duplo',
            optionGroups: [grupo],
          }),
        ],
      }),
    });

    expect(result.preview.groupsToCreate).toBe(1);
    expect(result.preview.optionsToCreate).toBe(2);
  });

  it('min >= 1 no parceiro vira grupo OBRIGATORIO aqui', () => {
    // O parceiro nao tem campo de obrigatoriedade: `min` E a obrigatoriedade.
    // Gravar `isRequired: false` com `minSelected: 1` criaria um grupo que a
    // tela chama de opcional e o pedido exige.
    const result = plan({
      partner: partner({ items: [partnerItem({ optionGroups: [grupo] })] }),
    });

    expect(result.items[0].groups[0]).toMatchObject({
      name: 'Ponto da carne',
      min: 1,
      max: 1,
      isRequired: true,
    });
  });

  it('grupo pausado no parceiro nao entra no cardapio', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            optionGroups: [{ ...grupo, status: 'UNAVAILABLE' as const }],
          }),
        ],
      }),
    });

    expect(result.items[0].groups).toHaveLength(0);
  });

  it('min/max ilegiveis nao viram NaN gravado', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            optionGroups: [{ ...grupo, min: Number.NaN, max: Number.NaN }],
          }),
        ],
      }),
    });

    expect(result.items[0].groups[0]).toMatchObject({
      min: 0,
      max: 1,
      isRequired: false,
    });
  });

  it('campo optionGroups AUSENTE nao vira "item sem complementos"', () => {
    const result = plan({
      partner: partner({ items: [partnerItem()] }),
    });

    expect(result.items[0].groups).toEqual([]);
    expect(result.preview.groupsToCreate).toBe(0);
  });

  it('grupo que ja existe aqui e reusado, e so o vinculo nasce', () => {
    const result = plan({
      partner: partner({ items: [partnerItem({ optionGroups: [grupo] })] }),
      local: {
        categories: [],
        products: [
          {
            id: 'prod-1',
            name: 'Cerveja Brahma',
            description: 'ja escrita',
            imageUrl: 'https://cdn/foto.jpg',
            priceCents: 600,
            isActive: true,
            categoryId: 'cat-local',
            channelPriceCents: 600,
            modifierGroupIds: [],
          },
        ],
        modifierGroups: [
          {
            id: 'grp-local',
            name: 'PONTO DA CARNE',
            minSelected: 1,
            maxSelected: 1,
            isRequired: true,
            isActive: true,
            options: [
              {
                id: 'opt-a',
                name: 'Mal passado',
                priceCents: 0,
                isActive: true,
              },
              {
                id: 'opt-b',
                name: 'Ao ponto',
                priceCents: 200,
                isActive: true,
              },
            ],
          },
        ],
      },
    });

    expect(result.items[0].groups[0]).toMatchObject({
      action: 'REUSE',
      localGroupId: 'grp-local',
      linkToProduct: true,
    });
    expect(result.preview.groupsToCreate).toBe(0);
    expect(result.preview.optionsToCreate).toBe(0);
  });
});

describe('planCatalogImport — complementos de uma marca, em filial com outras lojas', () => {
  /**
   * O grupo de complemento e da FILIAL e se liga ao produto por vinculo. Com
   * marca, o servico marca `inScope: false` no grupo que tem algum produto de
   * OUTRA loja preso a ele: reaproveita-lo escreveria a opcao nova do iFood da
   * marca A dentro do "Molhos" que so a marca B vende — e B passaria a
   * oferecer algo que nunca cadastrou.
   */
  const molhosDoParceiro = {
    id: 'if-grp-molhos',
    name: 'Molhos',
    min: 0,
    max: 1,
    status: 'AVAILABLE' as const,
    options: [
      {
        id: 'if-opt-maionese',
        name: 'Maionese verde',
        priceCents: 200,
        status: 'AVAILABLE' as const,
      },
    ],
  };
  const molhosLocal = {
    id: 'grp-molhos',
    name: 'Molhos',
    minSelected: 0,
    maxSelected: 1,
    isRequired: false,
    isActive: true,
    options: [
      { id: 'opt-ketchup', name: 'Ketchup', priceCents: 0, isActive: true },
    ],
  };

  it('grupo preso a produto de outra loja nao e reaproveitado: o plano cria outro com o mesmo nome', () => {
    const result = plan({
      partner: partner({
        items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
      }),
      local: {
        ...EMPTY_LOCAL,
        modifierGroups: [{ ...molhosLocal, inScope: false }],
      },
    });

    expect(result.items[0].groups).toEqual([
      expect.objectContaining({
        action: 'CREATE',
        name: 'Molhos',
        localGroupId: null,
        linkToProduct: true,
      }),
    ]);
    // A opcao nova nasce no grupo novo, nunca dentro do grupo da outra loja.
    expect(result.items[0].groups[0].options).toEqual([
      expect.objectContaining({
        action: 'CREATE',
        name: 'Maionese verde',
        localModifierId: null,
      }),
    ]);
    expect(result.preview.groupsToCreate).toBe(1);
    expect(result.preview.optionsToCreate).toBe(1);
    // O grupo da outra loja nao aparece como reutilizado em lugar nenhum.
    const reused = result.items
      .flatMap((item) => item.groups)
      .map((group) => group.localGroupId);
    expect(reused).not.toContain('grp-molhos');
  });

  it('nem por id: o parceiro carregando o NOSSO id de um grupo fora do recorte tambem cria outro', () => {
    const result = plan({
      partner: partner({
        items: [
          partnerItem({
            optionGroups: [{ ...molhosDoParceiro, id: 'grp-molhos' }],
          }),
        ],
      }),
      local: {
        ...EMPTY_LOCAL,
        modifierGroups: [{ ...molhosLocal, inScope: false }],
      },
    });

    expect(result.items[0].groups[0]).toMatchObject({
      action: 'CREATE',
      localGroupId: null,
    });
  });

  it('sem marca nada muda: o grupo homonimo continua sendo reaproveitado', () => {
    const result = plan({
      partner: partner({
        items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
      }),
      local: { ...EMPTY_LOCAL, modifierGroups: [molhosLocal] },
    });

    expect(result.items[0].groups[0]).toMatchObject({
      action: 'REUSE',
      localGroupId: 'grp-molhos',
    });
    expect(result.preview.groupsToCreate).toBe(0);
  });

  it('grupo sem vinculo nenhum e reaproveitado mesmo com marca', () => {
    // O servico marca `inScope: true` no grupo que nao esta preso a produto
    // algum: nada do que ele carrega aparece em outra loja.
    const result = plan({
      partner: partner({
        items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
      }),
      local: {
        ...EMPTY_LOCAL,
        modifierGroups: [{ ...molhosLocal, inScope: true }],
      },
    });

    expect(result.items[0].groups[0]).toMatchObject({
      action: 'REUSE',
      localGroupId: 'grp-molhos',
    });
    expect(result.preview.groupsToCreate).toBe(0);
  });

  describe('produto que ja carrega um grupo de mesmo nome', () => {
    const produto = {
      id: 'prod-p',
      name: 'Cerveja Brahma',
      description: null,
      imageUrl: null,
      priceCents: 600,
      isActive: true,
      categoryId: 'cat-a',
      inScope: true,
      channelPriceCents: 600,
      modifierGroupIds: ['grp-molhos'],
      hasRecipe: false,
    };
    const ketchupDoParceiro = {
      id: 'if-opt-ketchup',
      name: 'KETCHUP',
      priceCents: 0,
      status: 'AVAILABLE' as const,
    };

    it('compartilhado: REUSE do vinculado, sem vinculo novo, e a opcao nova fica de fora', () => {
      // Criar "Maionese verde" nele a mostraria na outra loja. A opcao que ja
      // existe continua casando: nada do que o produto oferece se perde.
      const result = plan({
        partner: partner({
          items: [
            partnerItem({
              optionGroups: [
                {
                  ...molhosDoParceiro,
                  options: [ketchupDoParceiro, ...molhosDoParceiro.options],
                },
              ],
            }),
          ],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [produto],
          modifierGroups: [{ ...molhosLocal, inScope: false }],
        },
      });

      expect(result.items[0].groups).toEqual([
        expect.objectContaining({
          action: 'REUSE',
          localGroupId: 'grp-molhos',
          linkToProduct: false,
          options: [
            expect.objectContaining({
              action: 'REUSE',
              name: 'KETCHUP',
              localModifierId: 'opt-ketchup',
            }),
          ],
        }),
      ]);
      expect(result.skippedSharedOptions).toEqual([
        {
          groupName: 'Molhos',
          optionName: 'Maionese verde',
          itemName: 'Cerveja Brahma',
        },
      ]);
      // Grupo vinculado, sem opcao nova: nao ha trabalho de complemento.
      expect(result.items[0].action).toBe('LINK');
      expect(result.preview.groupsToCreate).toBe(0);
      expect(result.preview.optionsToCreate).toBe(0);
    });

    it('no recorte: continua criando a opcao nova, e nada fica de fora', () => {
      const result = plan({
        partner: partner({
          items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [produto],
          modifierGroups: [{ ...molhosLocal, inScope: true }],
        },
      });

      expect(result.items[0].groups[0]).toMatchObject({
        action: 'REUSE',
        localGroupId: 'grp-molhos',
        linkToProduct: false,
        options: [{ action: 'CREATE', name: 'Maionese verde' }],
      });
      expect(result.skippedSharedOptions).toEqual([]);
      expect(result.preview.optionsToCreate).toBe(1);
    });

    it('o vinculado vence o homonimo que vem primeiro na lista da filial', () => {
      // Sem marca tambem: ligar o primeiro por nome daria dois "Molhos" a ele.
      const result = plan({
        partner: partner({
          items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [{ ...produto, modifierGroupIds: ['grp-segundo'] }],
          modifierGroups: [
            { ...molhosLocal, id: 'grp-primeiro' },
            { ...molhosLocal, id: 'grp-segundo' },
          ],
        },
      });

      expect(result.items[0].groups[0]).toMatchObject({
        action: 'REUSE',
        localGroupId: 'grp-segundo',
        linkToProduct: false,
      });
    });

    it('dois homonimos no mesmo produto: o do recorte recebe a opcao', () => {
      const result = plan({
        partner: partner({
          items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [
            {
              ...produto,
              modifierGroupIds: ['grp-compartilhado', 'grp-dentro'],
            },
          ],
          modifierGroups: [
            { ...molhosLocal, id: 'grp-compartilhado', inScope: false },
            { ...molhosLocal, id: 'grp-dentro', inScope: true },
          ],
        },
      });

      expect(result.items[0].groups[0]).toMatchObject({
        localGroupId: 'grp-dentro',
        options: [{ action: 'CREATE' }],
      });
      expect(result.skippedSharedOptions).toEqual([]);
    });

    it('o parceiro carregando o NOSSO id do grupo vinculado casa mesmo com outro nome', () => {
      const result = plan({
        partner: partner({
          items: [
            partnerItem({
              optionGroups: [
                { ...molhosDoParceiro, id: 'grp-molhos', name: 'Salsas' },
              ],
            }),
          ],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [produto],
          modifierGroups: [{ ...molhosLocal, inScope: false }],
        },
      });

      expect(result.items[0].groups[0]).toMatchObject({
        action: 'REUSE',
        localGroupId: 'grp-molhos',
        linkToProduct: false,
      });
      // O aviso usa o nome daqui: e esse grupo que o dono reconhece.
      expect(result.skippedSharedOptions[0].groupName).toBe('Molhos');
    });

    it('a lista do que fica de fora vem ordenada e sem repeticao', () => {
      const opcao = (id: string, name: string) => ({
        id,
        name,
        priceCents: 100,
        status: 'AVAILABLE' as const,
      });
      const result = plan({
        partner: partner({
          items: [
            partnerItem({
              id: 'if-z',
              name: 'Zebra',
              optionGroups: [
                {
                  ...molhosDoParceiro,
                  options: [
                    opcao('o1', 'Maionese verde'),
                    opcao('o2', 'MAIONESE  VERDE'),
                    opcao('o3', 'Barbecue'),
                  ],
                },
              ],
            }),
            partnerItem({
              id: 'if-a',
              name: 'Abacaxi',
              optionGroups: [
                {
                  ...molhosDoParceiro,
                  options: [opcao('o1', 'Maionese verde')],
                },
              ],
            }),
          ],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [
            { ...produto, id: 'prod-z', name: 'Zebra' },
            { ...produto, id: 'prod-a', name: 'Abacaxi' },
          ],
          modifierGroups: [{ ...molhosLocal, inScope: false }],
        },
      });

      expect(result.skippedSharedOptions).toEqual([
        { groupName: 'Molhos', optionName: 'Barbecue', itemName: 'Zebra' },
        {
          groupName: 'Molhos',
          optionName: 'Maionese verde',
          itemName: 'Abacaxi',
        },
        {
          groupName: 'Molhos',
          optionName: 'Maionese verde',
          itemName: 'Zebra',
        },
      ]);
    });
  });

  describe('item sem grupo de mesmo nome vinculado', () => {
    const semGrupo = {
      id: 'prod-s',
      name: 'Cerveja Brahma',
      description: null,
      imageUrl: null,
      priceCents: 600,
      isActive: true,
      categoryId: 'cat-a',
      inScope: true,
      channelPriceCents: 600,
      modifierGroupIds: [],
      hasRecipe: false,
    };

    it('so existe o compartilhado: CREATE de outro grupo, com a opcao nova nele', () => {
      const result = plan({
        partner: partner({
          items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [semGrupo],
          modifierGroups: [{ ...molhosLocal, inScope: false }],
        },
      });

      expect(result.items[0].groups[0]).toMatchObject({
        action: 'CREATE',
        localGroupId: null,
        linkToProduct: true,
        options: [{ action: 'CREATE', name: 'Maionese verde' }],
      });
      expect(result.skippedSharedOptions).toEqual([]);
    });

    it('existe homonimo no recorte: reaproveita esse, nunca o compartilhado', () => {
      const result = plan({
        partner: partner({
          items: [partnerItem({ optionGroups: [molhosDoParceiro] })],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [semGrupo],
          modifierGroups: [
            { ...molhosLocal, id: 'grp-compartilhado', inScope: false },
            { ...molhosLocal, id: 'grp-dentro', inScope: true },
          ],
        },
      });

      expect(result.items[0].groups[0]).toMatchObject({
        action: 'REUSE',
        localGroupId: 'grp-dentro',
        linkToProduct: true,
      });
    });

    it('a mesma opcao em dois homonimos conta duas vezes: sao dois grupos', () => {
      // A previa precisa dizer o que o servico vai escrever: uma "Maionese verde"
      // em cada grupo, e nao uma so porque os dois se chamam "Molhos".
      const result = plan({
        partner: partner({
          items: [
            partnerItem({
              id: 'if-a',
              name: 'Com o grupo A',
              optionGroups: [molhosDoParceiro],
            }),
            partnerItem({
              id: 'if-b',
              name: 'Com o grupo B',
              optionGroups: [molhosDoParceiro],
            }),
          ],
        }),
        local: {
          ...EMPTY_LOCAL,
          products: [
            {
              ...semGrupo,
              id: 'prod-a',
              name: 'Com o grupo A',
              modifierGroupIds: ['grp-a'],
            },
            {
              ...semGrupo,
              id: 'prod-b',
              name: 'Com o grupo B',
              modifierGroupIds: ['grp-b'],
            },
          ],
          modifierGroups: [
            { ...molhosLocal, id: 'grp-a', inScope: true },
            { ...molhosLocal, id: 'grp-b', inScope: true },
          ],
        },
      });

      expect(result.items.map((item) => item.groups[0].localGroupId)).toEqual([
        'grp-a',
        'grp-b',
      ]);
      expect(result.preview.optionsToCreate).toBe(2);
    });
  });
});

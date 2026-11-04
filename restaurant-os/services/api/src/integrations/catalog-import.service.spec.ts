import { IntegrationConnectionStatus } from '@prisma/client';
import { CatalogImportService } from './catalog-import.service';
import type { PartnerCatalogSnapshot } from './catalog-publication';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

/**
 * Aplicacao do espelho inverso — o que o planejador decide, escrito no banco.
 *
 * O planejador ja e coberto por `catalog-import.spec.ts`. O que se prova AQUI e
 * a traducao dele para escritas, que tem tres armadilhas proprias e caras:
 *
 * 1. o mesmo grupo de complemento aparece em varios itens do parceiro e precisa
 *    nascer UMA vez — no modelo de la o grupo pertence ao item, no daqui ele e
 *    da filial;
 * 2. o vinculo so pode ser gravado onde o plano mandou (`linkMapping`), porque
 *    sobrescrever o vinculo da publicacao degrada a chave que o pedido usa;
 * 3. o teto por rodada corta itens, e item cortado em silencio viraria
 *    "importei tudo" sobre um cardapio pela metade.
 */

/**
 * `unknown` e nao `any` nas linhas do dublê, e isso nao e purismo: o gate de
 * lint desta API trabalha com um ORCAMENTO DE DIVIDA CONGELADO
 * (`scripts/lint-budget.mjs`) e a regra e nunca subir um teto para fazer o CI
 * passar. Um dublê tipado com `any` acrescenta `no-unsafe-return` e
 * `require-await` por mock — e um arquivo novo nao pode gastar orcamento que
 * outra pessoa vai ter que pagar.
 */
type AnyRecord = Record<string, unknown>;

/** Argumento de um `create`/`upsert` do Prisma, como o dublê o recebe. */
type WriteArgs = { data: AnyRecord; create?: AnyRecord };

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@casa.com',
} as any;

const PUBLIC_ID = 'conn-public-1';
const REASON = 'Trazendo o cardapio que ja estava no parceiro';
const STATION_ID = '99999999-9999-4999-8999-999999999999';

function partnerItem(overrides: AnyRecord = {}) {
  return {
    id: 'if-item-1',
    externalCode: null,
    name: 'Cerveja Brahma',
    priceCents: 600,
    status: 'AVAILABLE',
    categoryId: 'if-cat-1',
    ...overrides,
  };
}

function partnerCatalog(
  overrides: Partial<PartnerCatalogSnapshot> = {},
): PartnerCatalogSnapshot & { catalogId: string } {
  return {
    catalogId: 'catalog-1',
    categories: [{ id: 'if-cat-1', name: 'Bebidas', status: 'AVAILABLE' }],
    items: [partnerItem()],
    ...overrides,
  } as PartnerCatalogSnapshot & { catalogId: string };
}

/**
 * Dublê de Prisma que GRAVA o que recebeu.
 *
 * As assercoes olham as listas (`created.products`, `created.mappings`...) e
 * nao as chamadas: o que importa e o cardapio que sobrou, nao quantas vezes o
 * servico chamou o cliente.
 */
function buildHarness(
  options: {
    partner?: PartnerCatalogSnapshot & { catalogId: string };
    localProducts?: AnyRecord[];
    localCategories?: AnyRecord[];
    localGroups?: AnyRecord[];
    localModifiers?: AnyRecord[];
    channelPrices?: AnyRecord[];
    /** Linhas de `Recipe` com pelo menos um insumo: `[{ productId }]`. */
    recipes?: AnyRecord[];
    mappings?: AnyRecord[];
    stations?: AnyRecord[];
  } = {},
) {
  const created = {
    categories: [] as AnyRecord[],
    products: [] as AnyRecord[],
    groups: [] as AnyRecord[],
    modifiers: [] as AnyRecord[],
    links: [] as AnyRecord[],
    channelPrices: [] as AnyRecord[],
    mappings: [] as AnyRecord[],
  };
  const updated = { products: [] as AnyRecord[], mappings: [] as AnyRecord[] };
  const audits: AnyRecord[] = [];
  let sequence = 0;
  const nextId = (prefix: string) => `${prefix}-${++sequence}`;

  const connection = {
    brandId: (options as AnyRecord).connectionBrandId ?? null,
    id: 'conn-1',
    publicId: PUBLIC_ID,
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: 'ifood',
    displayName: 'iFood Centro',
    adapterVersion: 1,
    executionRevision: 3,
    status: IntegrationConnectionStatus.ACTIVE,
    secretRef: null,
    config: {},
  };

  /** Grava a linha na lista certa e devolve o que o Prisma devolveria. */
  const record = (bucket: AnyRecord[], prefix: string) =>
    jest.fn(({ data }: WriteArgs) => {
      const row = { id: nextId(prefix), ...data };
      bucket.push(row);
      return Promise.resolve(row);
    });

  const categoryBrandCreateMany = jest.fn(() => Promise.resolve({ count: 1 }));
  const tx = {
    $queryRaw: jest.fn(() =>
      Promise.resolve([{ executionRevision: connection.executionRevision }]),
    ),
    category: { create: record(created.categories, 'cat') },
    categoryBrand: {
      create: jest.fn(() => Promise.resolve({})),
      createMany: categoryBrandCreateMany,
    },
    product: {
      create: record(created.products, 'prod'),
      updateMany: jest.fn((args: { data: AnyRecord }) => {
        updated.products.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    modifierGroup: { create: record(created.groups, 'grp') },
    modifier: { create: record(created.modifiers, 'mod') },
    productModifierGroup: {
      upsert: jest.fn((args: WriteArgs) => {
        created.links.push(args.create ?? {});
        return Promise.resolve(args.create ?? {});
      }),
    },
    productChannelPrice: {
      upsert: jest.fn((args: WriteArgs) => {
        created.channelPrices.push(args.create ?? {});
        return Promise.resolve(args.create ?? {});
      }),
    },
    integrationMapping: {
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(
          (options.mappings ?? []).find(
            (row) =>
              row.localEntityId === where.localEntityId &&
              row.archivedAt === null,
          ) ?? null,
        ),
      ),
      create: jest.fn(({ data }: WriteArgs) => {
        created.mappings.push(data);
        return Promise.resolve(data);
      }),
      updateMany: jest.fn((args: { data: AnyRecord }) => {
        updated.mappings.push(args.data);
        return Promise.resolve({ count: 1 });
      }),
    },
  };

  const rows = (list: AnyRecord[] | undefined) =>
    jest.fn(() => Promise.resolve(list ?? []));

  const prisma = {
    categoryBrand: {
      findMany: rows((options as AnyRecord).categoryBrands as never),
    },
    category: { findMany: rows(options.localCategories) },
    product: { findMany: rows(options.localProducts) },
    productModifierGroup: { findMany: rows([]) },
    modifierGroup: { findMany: rows(options.localGroups) },
    modifier: { findMany: rows(options.localModifiers) },
    productChannelPrice: { findMany: rows(options.channelPrices) },
    // Quem tem ficha tecnica. Sem este dublê o servico nao consegue distinguir
    // produto que baixa estoque de produto que vende calado.
    recipe: { findMany: rows(options.recipes) },
    integrationMapping: { findMany: rows(options.mappings) },
    kitchenStation: {
      findFirst: jest.fn(({ where }: { where: AnyRecord }) =>
        Promise.resolve(
          (options.stations ?? [{ id: STATION_ID }]).find(
            (row) => row.id === where.id,
          ) ?? null,
        ),
      ),
    },
    auditLog: {
      create: jest.fn(({ data }: WriteArgs) => {
        audits.push(data);
        return Promise.resolve(data);
      }),
    },
    $transaction: jest.fn((fn: (client: typeof tx) => Promise<unknown>) =>
      fn(tx),
    ),
  };

  const adapter = {
    fetchPartnerCatalog: jest.fn(() =>
      Promise.resolve(options.partner ?? partnerCatalog()),
    ),
  };
  const connections = {
    findScoped: jest.fn(() => Promise.resolve(connection)),
    context: jest.fn(() => ({
      tenantId: connection.tenantId,
      branchId: connection.branchId,
      connectionId: connection.id,
      secretRef: null,
      config: {},
    })),
  };
  const registry = { get: jest.fn(() => adapter) };
  const lease = {
    runExclusive: jest.fn(
      async (_name: string, operation: () => Promise<unknown>) => ({
        acquired: true,
        value: await operation(),
      }),
    ),
  };
  const realtime = { emitToBranch: jest.fn() };

  const service = new CatalogImportService(
    prisma as never,
    connections as never,
    registry as never,
    lease as never,
    realtime as never,
  );

  return {
    service,
    prisma,
    adapter,
    created,
    updated,
    audits,
    realtime,
    categoryBrandCreateMany,
  };
}

function importInput(planFingerprint: string, overrides: AnyRecord = {}) {
  return {
    confirm: PUBLIC_ID,
    reason: REASON,
    planFingerprint,
    kitchenStationId: STATION_ID,
    ...overrides,
  };
}

describe('CatalogImportService — o cardapio que sobra', () => {
  it('conexao de marca liga a categoria que a previa avisou, e so ela', async () => {
    const h = buildHarness({
      connectionBrandId: 'marca-1',
      categoryBrands: [],
      localCategories: [{ id: 'cat-1', name: 'Bebidas', sortOrder: 0 }],
    } as never);
    const preview = await h.service.preview(USER, PUBLIC_ID);
    expect(preview.plan.sharedCategories).toEqual([
      { localCategoryId: 'cat-1', name: 'Bebidas' },
    ]);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );
    expect(h.created.categories).toHaveLength(0);
    expect(h.categoryBrandCreateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: [
          expect.objectContaining({ categoryId: 'cat-1', brandId: 'marca-1' }),
        ],
      }),
    );
  });

  it('conexao sem marca nao escreve em CategoryBrand', async () => {
    const h = buildHarness({
      localCategories: [{ id: 'cat-1', name: 'Bebidas', sortOrder: 0 }],
    });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    expect(preview.plan.sharedCategories).toEqual([]);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );
    expect(h.categoryBrandCreateMany).not.toHaveBeenCalled();
  });

  it('item novo vira secao, produto, preco de canal e vinculo', async () => {
    const h = buildHarness();
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(h.created.categories).toHaveLength(1);
    expect(h.created.categories[0]).toMatchObject({ name: 'Bebidas' });
    expect(h.created.products).toHaveLength(1);
    expect(h.created.products[0]).toMatchObject({
      name: 'Cerveja Brahma',
      priceCents: 600,
      isActive: true,
      isAvailable: true,
      // Ver `ImportCatalogInput.kitchenStationId`: sem praca o pedido do canal
      // materializa e a cozinha nunca fica sabendo.
      kitchenStationId: STATION_ID,
    });
    expect(h.created.channelPrices[0]).toMatchObject({ priceCents: 600 });
    expect(h.created.mappings[0]).toMatchObject({
      // O id do item NO PARCEIRO, nao o nosso: e por ele que a publicacao
      // seguinte encontra o item que ja existe la.
      externalId: 'if-item-1',
      externalNameKey: 'nome:cerveja brahma',
    });
    expect(result.summary).toMatchObject({
      created: 1,
      categoriesCreated: 1,
      channelPricesWritten: 1,
      mappingsWritten: 1,
    });
    // O carimbo ainda nao existe no parceiro: publicar e o passo que falta.
    expect(result.claimPending).toBe(1);
  });

  it('avisa a tela que o cardapio mudou — depois de a transacao fechar', async () => {
    const h = buildHarness();
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(h.realtime.emitToBranch).toHaveBeenCalledWith(
      'tenant-1',
      'branch-1',
      'menu.updated',
      expect.objectContaining({ entity: 'product' }),
    );
  });

  it('o mesmo grupo em dois itens nasce UMA vez, com dois vinculos', async () => {
    // No parceiro o grupo pertence ao ITEM; aqui ele e da FILIAL. Criar por
    // ocorrencia encheria o cardapio de "Ponto da carne" homonimos.
    const grupo = {
      id: 'if-grp-1',
      name: 'Ponto da carne',
      min: 1,
      max: 1,
      status: 'AVAILABLE',
      options: [
        {
          id: 'if-opt-1',
          name: 'Ao ponto',
          priceCents: 0,
          status: 'AVAILABLE',
        },
      ],
    };
    const h = buildHarness({
      partner: partnerCatalog({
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
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(h.created.groups).toHaveLength(1);
    expect(h.created.modifiers).toHaveLength(1);
    expect(h.created.links).toHaveLength(2);
    expect(result.summary).toMatchObject({
      created: 2,
      groupsCreated: 1,
      optionsCreated: 1,
    });
  });

  it('grupo obrigatorio no parceiro nasce obrigatorio aqui', async () => {
    const h = buildHarness({
      partner: partnerCatalog({
        items: [
          partnerItem({
            optionGroups: [
              {
                id: 'if-grp-1',
                name: 'Ponto',
                min: 1,
                max: 2,
                status: 'AVAILABLE',
                options: [
                  {
                    id: 'o1',
                    name: 'Ao ponto',
                    priceCents: 0,
                    status: 'AVAILABLE',
                  },
                ],
              },
            ],
          }),
        ],
      }),
    });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(h.created.groups[0]).toMatchObject({
      name: 'Ponto',
      minSelected: 1,
      maxSelected: 2,
      isRequired: true,
    });
  });

  it('produto que ja existe recebe SO os campos vazios — nunca o preco', async () => {
    const h = buildHarness({
      partner: partnerCatalog({
        items: [partnerItem({ description: 'Long neck 355ml' })],
      }),
      localProducts: [
        {
          id: 'prod-existente',
          name: 'Cerveja Brahma',
          description: null,
          imageUrl: null,
          priceCents: 500,
          isActive: true,
          categoryId: null,
        },
      ],
    });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(h.created.products).toHaveLength(0);
    const patch = h.updated.products[0].data;
    expect(patch).toHaveProperty('description', 'Long neck 355ml');
    expect(patch).toHaveProperty('categoryId');
    // O preco da casa e o nome sao decisao de quem cadastrou aqui.
    expect(patch).not.toHaveProperty('priceCents');
    expect(patch).not.toHaveProperty('name');
    expect(result.summary.completed).toBe(1);
  });

  it('item que NOS publicamos nao tem o vinculo reescrito', async () => {
    // A regressao mais cara possivel: a publicacao grava `externalId` = o nosso
    // id de produto, que e a chave que o pedido carrega quando chega. Troca-la
    // pelo id do item do parceiro rebaixaria o mapeamento para o nome.
    const localId = '11111111-1111-4111-8111-111111111111';
    const h = buildHarness({
      partner: partnerCatalog({
        items: [
          partnerItem({
            externalCode: localId,
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
          }),
        ],
      }),
      localCategories: [{ id: 'cat-local', name: 'Bebidas', sortOrder: 0 }],
      localProducts: [
        {
          id: localId,
          name: 'Cerveja Brahma',
          description: 'ja escrita',
          imageUrl: 'https://cdn/foto.jpg',
          priceCents: 600,
          isActive: true,
          categoryId: 'cat-local',
        },
      ],
      channelPrices: [{ productId: localId, priceCents: 600 }],
    });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint, { kitchenStationId: undefined }),
    );

    expect(h.created.mappings).toHaveLength(0);
    expect(h.updated.mappings).toHaveLength(0);
    expect(result.summary.unchanged).toBe(1);
    expect(result.claimPending).toBe(0);
  });

  it('teto por rodada corta com resultado explicito, nunca em silencio', async () => {
    const many = Array.from({ length: 302 }, (_value, index) =>
      partnerItem({ id: `if-${index}`, name: `Item ${index}` }),
    );
    const h = buildHarness({ partner: partnerCatalog({ items: many }) });
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const result = await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(preview.itemsOverCap).toBe(2);
    expect(result.summary.created).toBe(300);
    expect(result.summary.skipped).toBe(2);
    // Cada item cortado tem uma linha propria com o motivo: sem ela a tela
    // teria que inferir por ausencia, e inferir errado aqui e dizer "importei"
    // sobre o que ficou de fora.
    const cortados = result.items.filter((item) => item.outcome === 'SKIPPED');
    expect(cortados).toHaveLength(2);
    expect(cortados[0].skipReason).toBe('CAP');
  });
});

describe('CatalogImportService — o que recusa antes de escrever', () => {
  it('confirmacao errada nem chega na rede', async () => {
    const h = buildHarness();
    await expect(
      h.service.import(
        USER,
        PUBLIC_ID,
        importInput('a'.repeat(64), {
          confirm: 'outra-coisa',
        }),
      ),
    ).rejects.toThrow();
    expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
  });

  it('justificativa curta nem chega na rede', async () => {
    const h = buildHarness();
    await expect(
      h.service.import(
        USER,
        PUBLIC_ID,
        importInput('a'.repeat(64), {
          reason: 'curta',
        }),
      ),
    ).rejects.toThrow();
    expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
  });

  it('plano vencido devolve 409 sem escrever nada', async () => {
    const h = buildHarness();
    await h.service.preview(USER, PUBLIC_ID);
    await expect(
      h.service.import(USER, PUBLIC_ID, importInput('b'.repeat(64))),
    ).rejects.toMatchObject({
      response: { code: 'CATALOG_IMPORT_PLAN_STALE' },
    });
    expect(h.created.products).toHaveLength(0);
  });

  it('praca de outra filial ou inativa e recusada antes da leitura', async () => {
    // A praca e conferida no banco e nao no DTO: uma praca de outra filial
    // vazaria roteamento de producao entre lojas, e uma inativa faria o pedido
    // ser recusado la na frente por uma escolha feita aqui.
    const h = buildHarness({ stations: [] });
    await expect(
      h.service.import(USER, PUBLIC_ID, importInput('a'.repeat(64))),
    ).rejects.toMatchObject({
      response: { code: 'CATALOG_IMPORT_STATION_INVALID' },
    });
    expect(h.adapter.fetchPartnerCatalog).not.toHaveBeenCalled();
  });

  it('a importacao inteira roda numa transacao — meia importacao nao existe', async () => {
    const h = buildHarness();
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
  });
});

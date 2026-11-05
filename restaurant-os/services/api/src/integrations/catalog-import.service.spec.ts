import { IntegrationConnectionStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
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

// `as unknown as JwtPayload`, e nao `as any`: cada chamada com um `any` conta
// como site de `no-unsafe-argument` no orcamento congelado de lint, e um teste
// novo neste arquivo nao pode gastar o que o gate nao tem.
const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@casa.com',
} as unknown as JwtPayload;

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
    /** Vinculos produto<->grupo ja gravados: `[{ productId, modifierGroupId }]`. */
    localLinks?: AnyRecord[];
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
  /**
   * A importacao so CRIA categoria, grupo e opcao, e so cria vinculo. Todo outro
   * verbo nesses modelos cai aqui, e os testes de grupo compartilhado exigem que
   * isto nunca seja chamado: e o que prova que `pricingMode`, `builderRole` e o
   * vinculo de quem ja vende ficaram como estavam.
   */
  const neverWrites = jest.fn(() => Promise.resolve({ count: 0 }));
  const noOtherWrite = {
    update: neverWrites,
    updateMany: neverWrites,
    delete: neverWrites,
    deleteMany: neverWrites,
  };
  const tx = {
    $queryRaw: jest.fn(() =>
      Promise.resolve([{ executionRevision: connection.executionRevision }]),
    ),
    category: { create: record(created.categories, 'cat'), ...noOtherWrite },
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
    modifierGroup: {
      create: record(created.groups, 'grp'),
      upsert: neverWrites,
      ...noOtherWrite,
    },
    modifier: {
      create: record(created.modifiers, 'mod'),
      upsert: neverWrites,
      ...noOtherWrite,
    },
    productModifierGroup: {
      upsert: jest.fn((args: WriteArgs) => {
        created.links.push(args.create ?? {});
        return Promise.resolve(args.create ?? {});
      }),
      ...noOtherWrite,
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
      // A leitura passou a trazer os vinculos da filial inteira, com a marca de
      // cada um: o dublê declara so os da conexao, e a marca vem dela.
      findMany: rows(
        (((options as AnyRecord).categoryBrands ?? []) as AnyRecord[]).map(
          (row) => ({
            brandId: (options as AnyRecord).connectionBrandId ?? null,
            ...row,
          }),
        ),
      ),
    },
    category: { findMany: rows(options.localCategories) },
    product: { findMany: rows(options.localProducts) },
    productModifierGroup: { findMany: rows(options.localLinks) },
    modifierGroup: { findMany: rows(options.localGroups) },
    brand: {
      findMany: rows(((options as AnyRecord).separatedBrands ?? []) as never),
    },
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
    neverWrites,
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

  it('grupo preso a produto de outra marca nao recebe a opcao nova: nasce outro, uma vez', async () => {
    // "Molhos" so existe no produto da marca B. Importar o iFood da marca A
    // precisa criar OUTRO "Molhos" e por "Maionese verde" nele — senao B
    // passaria a oferecer um molho que nunca cadastrou. "Ponto da carne" nao
    // esta preso a produto nenhum: esse continua reaproveitado.
    const h = buildHarness({
      connectionBrandId: 'marca-a',
      categoryBrands: [{ categoryId: 'cat-a' }],
      localCategories: [
        { id: 'cat-a', name: 'Lanches', sortOrder: 0 },
        { id: 'cat-b', name: 'Porcoes', sortOrder: 1 },
      ],
      localProducts: [
        {
          id: 'prod-b',
          name: 'Batata da B',
          description: null,
          imageUrl: null,
          priceCents: 1_000,
          isActive: true,
          categoryId: 'cat-b',
        },
      ],
      localGroups: [
        {
          id: 'grp-molhos',
          name: 'Molhos',
          minSelected: 0,
          maxSelected: 1,
          isRequired: false,
          isActive: true,
        },
        {
          id: 'grp-ponto',
          name: 'Ponto da carne',
          minSelected: 1,
          maxSelected: 1,
          isRequired: true,
          isActive: true,
        },
      ],
      localModifiers: [
        {
          id: 'mod-ketchup',
          modifierGroupId: 'grp-molhos',
          name: 'Ketchup',
          priceCents: 0,
          isActive: true,
        },
      ],
      localLinks: [{ productId: 'prod-b', modifierGroupId: 'grp-molhos' }],
      partner: partnerCatalog({
        categories: [{ id: 'if-cat-1', name: 'Lanches', status: 'AVAILABLE' }],
        items: [
          partnerItem({
            optionGroups: [
              {
                id: 'if-g-molhos',
                name: 'Molhos',
                min: 0,
                max: 1,
                status: 'AVAILABLE',
                options: [
                  {
                    id: 'if-o-maionese',
                    name: 'Maionese verde',
                    priceCents: 200,
                    status: 'AVAILABLE',
                  },
                ],
              },
              {
                id: 'if-g-ponto',
                name: 'Ponto da carne',
                min: 1,
                max: 1,
                status: 'AVAILABLE',
                options: [
                  {
                    id: 'if-o-mal',
                    name: 'Mal passado',
                    priceCents: 0,
                    status: 'AVAILABLE',
                  },
                ],
              },
            ],
          }),
        ],
      }),
    } as never);
    const preview = await h.service.preview(USER, PUBLIC_ID);
    const groups = preview.plan.items[0].groups;
    expect(groups.find((group) => group.name === 'Molhos')).toMatchObject({
      action: 'CREATE',
      localGroupId: null,
    });
    expect(
      groups.find((group) => group.name === 'Ponto da carne'),
    ).toMatchObject({ action: 'REUSE', localGroupId: 'grp-ponto' });

    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );
    expect(h.created.groups.map((group) => group.name)).toEqual(['Molhos']);
    const molhosNovo = h.created.groups[0];
    // A opcao nova mora no grupo novo; "Mal passado" entra no grupo solto.
    expect(h.created.modifiers).toEqual([
      expect.objectContaining({
        name: 'Maionese verde',
        modifierGroupId: molhosNovo.id,
      }),
      expect.objectContaining({
        name: 'Mal passado',
        modifierGroupId: 'grp-ponto',
      }),
    ]);
    expect(
      h.created.modifiers.some(
        (modifier) => modifier.modifierGroupId === 'grp-molhos',
      ),
    ).toBe(false);
  });

  it('secao nova de uma conexao de marca nasce fora da loja principal; da principal, nao', async () => {
    // Os outros dois caminhos (formulario e Sinapse) ja criam a categoria da
    // marca escondida da principal; a importacao nao pode ser a excecao que
    // poe a secao da Dom Vitorio na vitrine da Caserita.
    const daMarca = buildHarness({
      connectionBrandId: 'marca-1',
      categoryBrands: [],
    } as never);
    const previaDaMarca = await daMarca.service.preview(USER, PUBLIC_ID);
    await daMarca.service.import(
      USER,
      PUBLIC_ID,
      importInput(previaDaMarca.planFingerprint),
    );
    expect(daMarca.created.categories).toEqual([
      expect.objectContaining({ name: 'Bebidas', mainStoreHidden: true }),
    ]);

    const daPrincipal = buildHarness();
    const previaDaPrincipal = await daPrincipal.service.preview(
      USER,
      PUBLIC_ID,
    );
    await daPrincipal.service.import(
      USER,
      PUBLIC_ID,
      importInput(previaDaPrincipal.planFingerprint),
    );
    expect(daPrincipal.created.categories).toEqual([
      expect.objectContaining({ name: 'Bebidas', mainStoreHidden: false }),
    ]);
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

describe('CatalogImportService — grupo de complemento que outra loja tambem usa', () => {
  /**
   * "Molhos" e do produto P, desta marca, e do Q, da outra. A regra do dono e nao
   * perder nada: nem mover o vinculo de P, nem copiar o grupo (a copia perderia o
   * modo de preco do meio a meio), nem escrever nele (Q passaria a oferecer o que
   * nunca cadastrou). O pedido do iFood nao depende disto: complemento vira nota.
   *
   * `pricingMode`/`builderRole` estao nas linhas de proposito: `expectSharedIntact`
   * roda em todos os casos e prova que nenhum verbo alem de criar tocou nada.
   */
  const MOLHOS = {
    id: 'grp-molhos',
    name: 'Molhos',
    minSelected: 0,
    maxSelected: 1,
    isRequired: false,
    isActive: true,
    pricingMode: 'MAX_OF_SELECTED',
    builderRole: 'HALVES',
  };
  const KETCHUP = {
    id: 'mod-ketchup',
    modifierGroupId: 'grp-molhos',
    name: 'Ketchup',
    priceCents: 0,
    isActive: true,
  };
  const P = {
    id: 'prod-p',
    name: 'Cerveja Brahma',
    description: 'ja escrita',
    imageUrl: 'https://cdn/foto.jpg',
    priceCents: 600,
    isActive: true,
    categoryId: 'cat-a',
  };
  const Q = {
    id: 'prod-q',
    name: 'Batata da B',
    description: null,
    imageUrl: null,
    priceCents: 1_000,
    isActive: true,
    categoryId: 'cat-b',
  };
  const LINKS = [
    { productId: 'prod-p', modifierGroupId: 'grp-molhos' },
    { productId: 'prod-q', modifierGroupId: 'grp-molhos' },
  ];
  const COMPARTILHADA = {
    groupName: 'Molhos',
    optionName: 'Maionese verde',
    itemName: 'Cerveja Brahma',
  };

  function molhos(options: string[]) {
    return {
      id: 'if-g-molhos',
      name: 'Molhos',
      min: 0,
      max: 1,
      status: 'AVAILABLE',
      options: options.map((name) => ({
        id: `if-o-${name}`,
        name,
        priceCents: 200,
        status: 'AVAILABLE',
      })),
    };
  }

  /** O item do parceiro que casa com P sem nada a preencher. */
  const itemP = (options: string[]) =>
    partnerItem({
      description: 'ja escrita',
      imagePath: 'https://cdn/foto.jpg',
      optionGroups: [molhos(options)],
    });
  const itemNovo = (options: string[]) =>
    partnerItem({
      id: 'if-novo',
      name: 'X-Salada',
      optionGroups: [molhos(options)],
    });

  function harness(items: AnyRecord[], overrides: AnyRecord = {}) {
    return buildHarness({
      connectionBrandId: 'marca-a',
      categoryBrands: [{ categoryId: 'cat-a' }],
      localCategories: [
        { id: 'cat-a', name: 'Bebidas', sortOrder: 0 },
        { id: 'cat-b', name: 'Porcoes', sortOrder: 1 },
      ],
      localProducts: [P, Q],
      localGroups: [MOLHOS],
      localModifiers: [KETCHUP],
      localLinks: LINKS,
      channelPrices: [{ productId: 'prod-p', priceCents: 600 }],
      partner: partnerCatalog({
        items: items as unknown as PartnerCatalogSnapshot['items'],
      }),
      ...overrides,
    } as never);
  }

  async function importar(h: ReturnType<typeof harness>) {
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );
    return preview;
  }

  function expectSharedIntact(h: ReturnType<typeof harness>) {
    expect(h.neverWrites).not.toHaveBeenCalled();
    expect(
      h.created.modifiers.filter((row) => row.modifierGroupId === 'grp-molhos'),
    ).toEqual([]);
    expect(
      h.created.links.filter((row) => row.modifierGroupId === 'grp-molhos'),
    ).toEqual([]);
  }

  it.each([
    ['so grava o vinculo do item', P, 'LINK'],
    ['preenche a descricao', { ...P, description: null }, 'COMPLETE'],
  ])(
    'produto com o grupo compartilhado (%s): reaproveita, sem a opcao nova e sem escrever nele',
    async (_caso, produto, acao) => {
      const h = harness([itemP(['Ketchup', 'Maionese verde'])], {
        localProducts: [produto, Q],
      });
      const preview = await importar(h);

      expect(preview.plan.items[0].action).toBe(acao);
      expect(preview.plan.items[0].groups).toEqual([
        expect.objectContaining({
          action: 'REUSE',
          localGroupId: 'grp-molhos',
          linkToProduct: false,
          options: [
            expect.objectContaining({
              action: 'REUSE',
              name: 'Ketchup',
              localModifierId: 'mod-ketchup',
            }),
          ],
        }),
      ]);
      expect(preview.plan.skippedSharedOptions).toEqual([COMPARTILHADA]);
      expect(preview.plan.preview).toMatchObject({
        groupsToCreate: 0,
        optionsToCreate: 0,
      });

      expect(h.created.groups).toEqual([]);
      expect(h.created.modifiers).toEqual([]);
      expect(h.created.links).toEqual([]);
      expectSharedIntact(h);
    },
  );

  it.each([
    ['o item novo vem primeiro', true],
    ['o item que reaproveita vem primeiro', false],
  ])(
    'item novo e item com o compartilhado na mesma importacao (%s): o novo fica no grupo novo, inteiro',
    async (_caso, novoPrimeiro) => {
      const options = ['Ketchup', 'Maionese verde'];
      const items = novoPrimeiro
        ? [itemNovo(options), itemP(options)]
        : [itemP(options), itemNovo(options)];
      const h = harness(items);
      const preview = await importar(h);

      expect(preview.plan.skippedSharedOptions).toEqual([COMPARTILHADA]);
      expect(preview.plan.preview).toMatchObject({
        groupsToCreate: 1,
        optionsToCreate: 2,
      });

      expect(h.created.groups.map((row) => row.name)).toEqual(['Molhos']);
      const novo = h.created.groups[0].id;
      // "Ketchup" tambem nasce no grupo novo: achar a opcao do compartilhado pelo
      // nome do grupo deixaria o item novo sem ela.
      expect(h.created.modifiers).toEqual([
        expect.objectContaining({ name: 'Ketchup', modifierGroupId: novo }),
        expect.objectContaining({
          name: 'Maionese verde',
          modifierGroupId: novo,
        }),
      ]);
      expect(h.created.links).toEqual([
        expect.objectContaining({
          productId: h.created.products[0].id,
          modifierGroupId: novo,
        }),
      ]);
      expectSharedIntact(h);
    },
  );

  it.each([
    ['P vem primeiro', true],
    ['R vem primeiro', false],
  ])(
    'homonimo no recorte e compartilhado, cada um vinculado ao seu produto (%s): cada um fica com o seu',
    async (_caso, pPrimeiro) => {
      const R = {
        ...P,
        id: 'prod-r',
        name: 'X-Salada',
        description: 'do r',
      };
      const itemR = partnerItem({
        id: 'if-r',
        name: 'X-Salada',
        description: 'do r',
        imagePath: 'https://cdn/foto.jpg',
        optionGroups: [molhos(['Maionese verde'])],
      });
      const paraP = itemP(['Maionese verde']);
      const h = harness(pPrimeiro ? [paraP, itemR] : [itemR, paraP], {
        localProducts: [P, Q, R],
        // O do recorte vem DEPOIS na lista da filial: o primeiro por nome nao
        // pode decidir por nenhum dos dois produtos.
        localGroups: [MOLHOS, { ...MOLHOS, id: 'grp-z-dentro' }],
        localLinks: [
          ...LINKS,
          { productId: 'prod-r', modifierGroupId: 'grp-z-dentro' },
        ],
        channelPrices: [
          { productId: 'prod-p', priceCents: 600 },
          { productId: 'prod-r', priceCents: 600 },
        ],
      });
      const preview = await importar(h);

      const destino = (itemId: string) =>
        preview.plan.items.find((item) => item.partnerItemId === itemId)
          ?.groups[0].localGroupId;
      expect(destino('if-item-1')).toBe('grp-molhos');
      expect(destino('if-r')).toBe('grp-z-dentro');
      expect(preview.plan.skippedSharedOptions).toEqual([COMPARTILHADA]);

      expect(h.created.groups).toEqual([]);
      expect(h.created.links).toEqual([]);
      expect(h.created.modifiers).toEqual([
        expect.objectContaining({
          name: 'Maionese verde',
          modifierGroupId: 'grp-z-dentro',
        }),
      ]);
      expectSharedIntact(h);
    },
  );

  it('a segunda importacao nao cria grupo de novo, nem opcao, nem vinculo', async () => {
    const options = ['Ketchup', 'Maionese verde'];
    const items = [itemNovo(options), itemP(options)];
    const primeira = harness(items);
    await importar(primeira);
    expect(primeira.created.groups).toHaveLength(1);

    // O estado de partida e o que a primeira GRAVOU, nao um retrato escrito a mao.
    const segunda = harness(items, {
      localProducts: [P, Q, ...primeira.created.products],
      localGroups: [MOLHOS, ...primeira.created.groups],
      localModifiers: [KETCHUP, ...primeira.created.modifiers],
      localLinks: [...LINKS, ...primeira.created.links],
      channelPrices: [
        { productId: 'prod-p', priceCents: 600 },
        ...primeira.created.channelPrices,
      ],
    });
    const preview = await importar(segunda);

    expect(preview.plan.preview).toMatchObject({
      groupsToCreate: 0,
      optionsToCreate: 0,
    });
    expect(preview.plan.skippedSharedOptions).toEqual([COMPARTILHADA]);
    expect(segunda.created.groups).toEqual([]);
    expect(segunda.created.modifiers).toEqual([]);
    expect(segunda.created.links).toEqual([]);
    expectSharedIntact(segunda);
  });

  it('grupo novo nasce so com o que o parceiro informa: nada vem do homonimo', async () => {
    const h = harness([itemNovo(['Maionese verde'])]);
    await importar(h);

    expect(Object.keys(h.created.groups[0]).sort()).toEqual([
      'branchId',
      'id',
      'isActive',
      'isRequired',
      'maxSelected',
      'minSelected',
      'name',
      'sortOrder',
      'tenantId',
    ]);
    expectSharedIntact(h);
  });

  it('o que fica de fora esta na assinatura: so ele mudando, o plano ja e outro', async () => {
    const antes = await harness([
      itemP(['Ketchup', 'Maionese verde']),
    ]).service.preview(USER, PUBLIC_ID);
    const depois = await harness([
      itemP(['Ketchup', 'Barbecue']),
    ]).service.preview(USER, PUBLIC_ID);

    // Os itens saem identicos: a diferenca e so a lista do que nao entra.
    expect(antes.plan.items).toEqual(depois.plan.items);
    expect(antes.planFingerprint).not.toBe(depois.planFingerprint);
  });

  it('a assinatura nao depende da ordem em que o parceiro lista os itens', async () => {
    const R = { ...P, id: 'prod-r', name: 'X-Salada', description: 'do r' };
    const itemR = partnerItem({
      id: 'if-r',
      name: 'X-Salada',
      description: 'do r',
      imagePath: 'https://cdn/foto.jpg',
      optionGroups: [molhos(['Barbecue'])],
    });
    const paraP = itemP(['Maionese verde']);
    const local = {
      localProducts: [P, Q, R],
      localLinks: [
        ...LINKS,
        { productId: 'prod-r', modifierGroupId: 'grp-molhos' },
      ],
    };
    const umaOrdem = await harness([paraP, itemR], local).service.preview(
      USER,
      PUBLIC_ID,
    );
    const outraOrdem = await harness([itemR, paraP], local).service.preview(
      USER,
      PUBLIC_ID,
    );

    expect(umaOrdem.plan.skippedSharedOptions).toHaveLength(2);
    expect(umaOrdem.planFingerprint).toBe(outraOrdem.planFingerprint);
  });
});

describe('CatalogImportService — loja principal e a categoria que o dono escondeu dela', () => {
  /**
   * Decisao do dono nao se desfaz sozinha. A categoria escondida nao entra em
   * `sharedCategories` nem recebe escrita, mesmo reimportando; e o produto dela
   * fica fora do recorte, entao os grupos dele continuam como estao.
   */
  const CATEGORIAS = [
    { id: 'cat-oculta', name: 'Bebidas', sortOrder: 0, mainStoreHidden: true },
    { id: 'cat-vis', name: 'Lanches', sortOrder: 1, mainStoreHidden: false },
  ];
  const OCULTO = {
    id: 'prod-oculto',
    name: 'Cerveja Brahma',
    description: 'ja escrita',
    imageUrl: 'https://cdn/foto.jpg',
    priceCents: 600,
    isActive: true,
    categoryId: 'cat-oculta',
  };
  const VISIVEL = {
    ...OCULTO,
    id: 'prod-vis',
    name: 'X-Salada',
    categoryId: 'cat-vis',
  };
  const PRODUTOS = [
    OCULTO,
    VISIVEL,
    { ...OCULTO, id: 'prod-oculto-2', name: 'Refrigerante' },
    { ...OCULTO, id: 'prod-solto', name: 'Agua', categoryId: null },
  ];
  const GELO = {
    id: 'grp-gelo',
    name: 'Gelo',
    minSelected: 0,
    maxSelected: 1,
    isRequired: false,
    isActive: true,
    pricingMode: 'MAX_OF_SELECTED',
    builderRole: 'HALVES',
  };
  const geloDoParceiro = {
    id: 'if-g-gelo',
    name: 'Gelo',
    min: 0,
    max: 1,
    status: 'AVAILABLE',
    options: [
      {
        id: 'if-o-com',
        name: 'Com gelo',
        priceCents: 0,
        status: 'AVAILABLE',
      },
    ],
  };

  function harness(partner: PartnerCatalogSnapshot & { catalogId: string }) {
    return buildHarness({
      localCategories: CATEGORIAS,
      localProducts: PRODUTOS,
      localGroups: [GELO],
      localLinks: [{ productId: 'prod-oculto', modifierGroupId: 'grp-gelo' }],
      channelPrices: [
        { productId: 'prod-oculto', priceCents: 600 },
        { productId: 'prod-vis', priceCents: 600 },
      ],
      // Ja importado antes: e a reimportacao que reexibia o que o dono escondeu.
      mappings: [
        {
          localEntityId: 'prod-oculto',
          externalId: 'if-item-1',
          archivedAt: null,
        },
      ],
      partner,
    });
  }

  it('reimportar o item da categoria escondida nao a traz de volta nem mexe nos grupos dele', async () => {
    const h = harness(
      partnerCatalog({
        items: [
          partnerItem({
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
            optionGroups: [geloDoParceiro],
          }),
        ] as unknown as PartnerCatalogSnapshot['items'],
      }),
    );
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(preview.plan.items[0]).toMatchObject({
      action: 'UNCHANGED',
      groups: [],
    });
    expect(preview.plan.sharedCategories).toEqual([]);
    expect(preview.plan.skippedSharedOptions).toEqual([]);
    // O que esta na principal, com ou sem categoria, e "so aqui"; o da categoria
    // escondida nao esta na principal.
    expect(
      preview.plan.localOnly.map((row) => row.localProductId).sort(),
    ).toEqual(['prod-solto', 'prod-vis']);

    expect(h.created.categories).toEqual([]);
    expect(h.categoryBrandCreateMany).not.toHaveBeenCalled();
    expect(h.created.groups).toEqual([]);
    expect(h.created.modifiers).toEqual([]);
    expect(h.created.links).toEqual([]);
    expect(h.neverWrites).not.toHaveBeenCalled();
  });

  it('grupo so ligado a produto de categoria escondida fica fora do recorte: o visivel ganha outro', async () => {
    const h = harness(
      partnerCatalog({
        categories: [
          { id: 'if-cat-lanches', name: 'Lanches', status: 'AVAILABLE' },
        ],
        items: [
          partnerItem({
            id: 'if-vis',
            name: 'X-Salada',
            categoryId: 'if-cat-lanches',
            description: 'ja escrita',
            imagePath: 'https://cdn/foto.jpg',
            optionGroups: [geloDoParceiro],
          }),
        ] as unknown as PartnerCatalogSnapshot['items'],
      }),
    );
    const preview = await h.service.preview(USER, PUBLIC_ID);
    await h.service.import(
      USER,
      PUBLIC_ID,
      importInput(preview.planFingerprint),
    );

    expect(preview.plan.sharedCategories).toEqual([]);
    expect(preview.plan.items[0].groups[0]).toMatchObject({
      action: 'CREATE',
      localGroupId: null,
    });
    expect(h.created.groups.map((row) => row.name)).toEqual(['Gelo']);
    const novo = h.created.groups[0].id;
    expect(h.created.modifiers).toEqual([
      expect.objectContaining({ name: 'Com gelo', modifierGroupId: novo }),
    ]);
    expect(h.created.links).toEqual([
      expect.objectContaining({
        productId: 'prod-vis',
        modifierGroupId: novo,
      }),
    ]);
    expect(h.neverWrites).not.toHaveBeenCalled();
  });
});

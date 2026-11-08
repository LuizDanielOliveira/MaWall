import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { productNameKey } from './channel-order-materializer';
import { IntegrationProductLinksService } from './integration-product-links.service';

type Row = Record<string, unknown>;
type Where = Record<string, unknown>;
type Query = { where?: Where; select?: Row; take?: number };
type Write = { where?: Where; data: Row; select?: Row };
type SqlFragment = { strings?: readonly string[]; values?: readonly unknown[] };

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
};

const REASON = 'Cardapio do iFood conferido com o dono da loja.';

function isRecord(value: unknown): value is Row {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

/** O subconjunto de `where` do Prisma que o servico usa. */
function matches(row: Row, where: Where = {}): boolean {
  return Object.entries(where).every(([key, expected]) => {
    if (key === 'OR') {
      return (expected as Where[]).some((clause) => matches(row, clause));
    }
    // `connectionCategoryScope(brandId)`: categoria da marca pela tabela de
    // ligacao, que o banco falso guarda como `brandIds` na propria linha.
    if (key === 'brands' && isRecord(expected) && isRecord(expected.some)) {
      return ((row.brandIds as string[] | undefined) ?? []).includes(
        String(expected.some.brandId),
      );
    }
    if (isRecord(expected) && Array.isArray(expected.in)) {
      return (expected.in as unknown[]).includes(row[key]);
    }
    if (isRecord(expected) && typeof expected.contains === 'string') {
      const value = row[key];
      return (typeof value === 'string' ? value : '')
        .toLowerCase()
        .includes(expected.contains.toLowerCase());
    }
    return row[key] === expected;
  });
}

function pick(row: Row, select?: Row): Row {
  return select
    ? Object.fromEntries(
        Object.keys(select).map((key) => [key, row[key] ?? null]),
      )
    : { ...row };
}

function updateWhere(rows: Row[], { where, data }: Write) {
  let count = 0;
  for (const row of rows) {
    if (matches(row, where)) {
      Object.assign(row, data);
      count += 1;
    }
  }
  return Promise.resolve({ count });
}

/**
 * Banco falso so com o que o servico usa. `$transaction` tira uma copia do
 * estado e a devolve quando o callback lanca: e isso que deixa os casos de
 * erro afirmarem "nada foi gravado", como o Postgres faria.
 */
function buildHarness(
  options: {
    provider?: string;
    status?: string;
    executionRevision?: number;
    products?: Row[];
    mappings?: Row[];
    issues?: Row[];
    brandId?: string | null;
    categories?: Row[];
    /** `false` constroi o servico sem `ProductsService`, como os specs antigos. */
    withProducts?: boolean;
  } = {},
) {
  const connection = {
    id: 'conn-1',
    publicId: 'pub-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    provider: options.provider ?? 'ifood',
    status: options.status ?? 'DRAFT',
    executionRevision: options.executionRevision ?? 3,
    brandId: options.brandId === undefined ? 'brand-sabor' : options.brandId,
  };
  const categories = (
    options.categories ?? [
      category('cat-bebidas', 'Bebidas', ['brand-sabor'], { sortOrder: 2 }),
      category('cat-lanches', 'Lanches', ['brand-sabor'], { sortOrder: 1 }),
      category('cat-pizzas', 'Pizzas', ['brand-dom'], { sortOrder: 0 }),
      category('cat-velha', 'Antiga', ['brand-sabor'], { isActive: false }),
    ]
  ).map((row): Row => ({ tenantId: 'tenant-1', branchId: 'branch-1', ...row }));
  const state = {
    products: (
      options.products ?? [
        product('p-coca', 'Coca-Cola Lata'),
        product('p-xburger', 'X-Burger', { kitchenStationId: 'station-1' }),
        product('p-batata', 'Batata frita', { isActive: false }),
      ]
    ).map((row): Row => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      ...row,
    })),
    mappings: (options.mappings ?? []).map((row, index): Row => ({
      id: `map-${index + 1}`,
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      executionRevision: 1,
      externalEntityType: 'PRODUCT',
      localEntityType: 'Product',
      externalNameKey: null,
      metadata: null,
      archivedAt: null,
      archivedBy: null,
      archiveReason: null,
      createdAt: new Date('2026-09-20T12:00:00.000Z'),
      ...row,
    })),
    issues: (options.issues ?? []).map((row): Row => ({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      connectionId: 'conn-1',
      executionRevision: connection.executionRevision,
      issueType: 'MAPPING_MISSING',
      entityType: 'PRODUCT',
      status: 'OPEN',
      createdAt: new Date('2026-09-25T12:00:00.000Z'),
      lastSeenAt: new Date('2026-09-25T12:01:00.000Z'),
      ...row,
    })),
    audits: [] as Row[],
    locks: [] as string[],
  };
  let nextId = 100;

  const tx = {
    $queryRaw: jest.fn((sql: SqlFragment) => {
      const text = (sql.strings ?? []).join('?');
      if (text.includes('pg_advisory_xact_lock')) {
        state.locks.push(String(sql.values?.[0]));
        return Promise.resolve([{ locked: true }]);
      }
      return Promise.resolve([
        {
          id: connection.id,
          provider: connection.provider,
          status: connection.status,
          executionRevision: connection.executionRevision,
        },
      ]);
    }),
    product: {
      findMany: jest.fn(({ where, select, take }: Query) =>
        Promise.resolve(
          state.products
            .filter((row) => matches(row, where))
            .sort(
              (a, b) =>
                Number(b.isActive) - Number(a.isActive) ||
                String(a.name).localeCompare(String(b.name)),
            )
            .slice(0, take ?? Infinity)
            .map((row) => pick(row, select)),
        ),
      ),
      findFirst: jest.fn(({ where, select }: Query) => {
        const row = state.products.find((item) => matches(item, where));
        return Promise.resolve(row ? pick(row, select) : null);
      }),
    },
    integrationMapping: {
      findMany: jest.fn(({ where, select }: Query) =>
        Promise.resolve(
          state.mappings
            .filter((row) => matches(row, where))
            .map((row) => pick(row, select)),
        ),
      ),
      updateMany: jest.fn((args: Write) => updateWhere(state.mappings, args)),
      create: jest.fn(({ data, select }: Write) => {
        const live = state.mappings.filter(
          (row) =>
            row.archivedAt === null &&
            row.connectionId === data.connectionId &&
            row.executionRevision === data.executionRevision,
        );
        // Os dois indices unicos parciais de IntegrationMapping.
        if (
          live.some(
            (row) =>
              row.externalId === data.externalId ||
              row.localEntityId === data.localEntityId,
          )
        ) {
          return Promise.reject(
            Object.assign(new Error('unique'), { code: 'P2002' }),
          );
        }
        const row: Row = {
          id: `map-${nextId++}`,
          archivedAt: null,
          archivedBy: null,
          archiveReason: null,
          createdAt: new Date('2026-09-25T13:00:00.000Z'),
          ...data,
        };
        state.mappings.push(row);
        return Promise.resolve(pick(row, select));
      }),
    },
    integrationReconciliationIssue: {
      findMany: jest.fn(({ where, select, take }: Query) =>
        Promise.resolve(
          state.issues
            .filter((row) => matches(row, where))
            .slice(0, take ?? Infinity)
            .map((row) => pick(row, select)),
        ),
      ),
      findFirst: jest.fn(({ where, select }: Query) => {
        const row = state.issues.find((item) => matches(item, where));
        return Promise.resolve(row ? pick(row, select) : null);
      }),
      updateMany: jest.fn((args: Write) => updateWhere(state.issues, args)),
    },
    auditLog: {
      create: jest.fn(({ data }: { data: Row }) => {
        state.audits.push(data);
        return Promise.resolve(data);
      }),
    },
    category: {
      findMany: jest.fn(({ where, select }: Query) =>
        Promise.resolve(
          categories
            .filter((row) => matches(row, where))
            .sort(
              (a, b) =>
                Number(a.sortOrder) - Number(b.sortOrder) ||
                String(a.name).localeCompare(String(b.name)),
            )
            .map((row) => pick(row, select)),
        ),
      ),
      findFirst: jest.fn(({ where, select }: Query) => {
        const row = categories.find((item) => matches(item, where));
        return Promise.resolve(row ? pick(row, select) : null);
      }),
    },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn(
      async (callback: (client: typeof tx) => Promise<unknown>) => {
        const snapshot = structuredClone({
          mappings: state.mappings,
          issues: state.issues,
          audits: state.audits,
        });
        try {
          return await callback(tx);
        } catch (error) {
          state.mappings = snapshot.mappings;
          state.issues = snapshot.issues;
          state.audits = snapshot.audits;
          throw error;
        }
      },
    ),
  };
  const connections = {
    findScoped: jest.fn((tenantId: string, branchId: string, id: string) =>
      tenantId !== connection.tenantId ||
      branchId !== connection.branchId ||
      id !== connection.publicId
        ? Promise.reject(new BadRequestException('Integracao nao encontrada.'))
        : Promise.resolve({ ...connection }),
    ),
  };
  // `ProductsService.create` falso: grava na mesma lista que o `save` le e
  // recusa nome repetido, como o real (`overlappingProductName`).
  const products = {
    create: jest.fn(
      (
        user: { tenantId: string; branchId: string },
        dto: { name: string; categoryId: string; priceCents: number },
      ) => {
        if (state.products.some((row) => row.name === dto.name)) {
          return Promise.reject(
            new ConflictException('Já existe um produto com esse nome'),
          );
        }
        const row: Row = {
          ...product(`p-new-${nextId++}`, dto.name),
          tenantId: user.tenantId,
          branchId: user.branchId,
          categoryId: dto.categoryId,
          priceCents: dto.priceCents,
        };
        state.products.push(row);
        return Promise.resolve({ ...row });
      },
    ),
  };
  const service =
    options.withProducts === false
      ? new IntegrationProductLinksService(
          prisma as never,
          connections as never,
        )
      : new IntegrationProductLinksService(
          prisma as never,
          connections as never,
          products as never,
        );
  const live = () => state.mappings.filter((row) => row.archivedAt === null);
  return { service, state, live, connection, products };
}

function category(
  id: string,
  name: string,
  brandIds: string[],
  extra: Row = {},
): Row {
  return {
    id,
    name,
    brandIds,
    isActive: true,
    mainStoreHidden: false,
    sortOrder: 0,
    ...extra,
  };
}

function product(id: string, name: string, extra: Row = {}): Row {
  return {
    id,
    name,
    sku: null,
    isActive: true,
    kitchenStationId: null,
    ...extra,
  };
}

describe('IntegrationProductLinksService.list', () => {
  it('mostra cada produto com o vinculo vivo, os retidos e os vinculos fora da lista', async () => {
    const { service } = buildHarness({
      mappings: [
        {
          externalId: productNameKey('Coca Cola Lata 350ml'),
          externalNameKey: productNameKey('Coca Cola Lata 350ml'),
          localEntityId: 'p-coca',
          metadata: { partnerName: 'Coca Cola Lata 350ml', partnerCode: null },
        },
        {
          externalId: 'PDV-77',
          externalNameKey: productNameKey('Produto removido'),
          localEntityId: 'p-sumiu',
        },
        {
          externalId: 'PDV-OLD',
          localEntityId: 'p-xburger',
          archivedAt: new Date('2026-09-21T00:00:00.000Z'),
        },
      ],
      issues: [
        {
          id: 'issue-1',
          externalId: '9981',
          expected: { productName: 'X-Salada' },
          actual: { externalOrderId: 'order-1', quantity: 2 },
        },
        {
          id: 'issue-old-revision',
          externalId: '1',
          executionRevision: 2,
          expected: { productName: 'Velho' },
        },
      ],
    });

    const view = await service.list(USER as never, 'pub-1');

    expect(view.connection).toEqual({
      publicId: 'pub-1',
      status: 'DRAFT',
      executionRevision: 3,
    });
    expect(view.products.map(({ id }) => id)).toEqual([
      'p-coca',
      'p-xburger',
      'p-batata',
    ]);
    expect(view.products[0].link).toEqual({
      id: 'map-1',
      partnerName: 'Coca Cola Lata 350ml',
      partnerCode: null,
      linkedAt: '2026-09-20T12:00:00.000Z',
    });
    // Vinculo arquivado nao aparece: foi desfeito de proposito.
    expect(view.products[1].link).toBeNull();
    expect(view.products[1].hasKitchenStation).toBe(true);
    expect(view.products[0].hasKitchenStation).toBe(false);
    expect(view.otherLinks).toEqual([
      {
        id: 'map-2',
        productId: 'p-sumiu',
        partnerName: 'produto removido',
        partnerCode: 'PDV-77',
        linkedAt: '2026-09-20T12:00:00.000Z',
      },
    ]);
    // So a revisao atual: pendencia de revisao velha nao e retido de hoje.
    expect(view.held).toEqual([
      {
        issueId: 'issue-1',
        partnerName: 'X-Salada',
        partnerCode: '9981',
        externalOrderId: 'order-1',
        quantity: 2,
        firstSeenAt: '2026-09-25T12:00:00.000Z',
        lastSeenAt: '2026-09-25T12:01:00.000Z',
      },
    ]);
    expect(view.summary).toEqual({ linked: 2, held: 1 });
    expect(view.truncated).toBe(false);
  });

  it('nao existe para conexao que nao e do iFood', async () => {
    const { service } = buildHarness({ provider: 'fixture-br-pos' });
    await expect(service.list(USER as never, 'pub-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('item retido sem codigo nao mostra a chave interna como codigo PDV', async () => {
    const { service } = buildHarness({
      issues: [
        {
          id: 'issue-1',
          externalId: 'sem-referencia:X-Salada',
          expected: { productName: 'X-Salada' },
        },
      ],
    });
    const view = await service.list(USER as never, 'pub-1');
    expect(view.held[0].partnerCode).toBeNull();
  });
});

describe('IntegrationProductLinksService.save', () => {
  it('vincula pelo nome do iFood quando nao ha codigo PDV', async () => {
    const { service, live, state } = buildHarness();

    const result = await service.save(USER as never, 'pub-1', {
      links: [{ productId: 'p-coca', partnerName: '  Coca-Cola   Lata ' }],
      reason: REASON,
    });

    expect(result).toEqual({
      saved: 1,
      unchanged: 0,
      archived: 0,
      resolvedIssues: 0,
    });
    expect(live()).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        connectionId: 'conn-1',
        executionRevision: 3,
        externalEntityType: 'PRODUCT',
        externalId: 'nome:coca-cola lata',
        externalNameKey: 'nome:coca-cola lata',
        localEntityType: 'Product',
        localEntityId: 'p-coca',
        createdBy: 'user-1',
        metadata: {
          source: 'product-links',
          partnerName: 'Coca-Cola Lata',
          partnerCode: null,
        },
      }),
    ]);
    expect(state.locks).toEqual(['integration-product-links:conn-1']);
    expect(state.audits).toEqual([
      expect.objectContaining({
        action: 'integration.product_links.saved',
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
        after: [
          {
            productId: 'p-coca',
            externalId: 'nome:coca-cola lata',
            externalNameKey: 'nome:coca-cola lata',
          },
        ],
      }),
    ]);
  });

  it('com codigo PDV, o codigo vira a identidade e o nome continua achavel', async () => {
    const { service, live } = buildHarness();
    await service.save(USER as never, 'pub-1', {
      links: [
        {
          productId: 'p-xburger',
          partnerName: 'X Burger da Casa',
          partnerCode: ' 1042 ',
        },
      ],
      reason: REASON,
    });
    expect(live()).toEqual([
      expect.objectContaining({
        externalId: '1042',
        externalNameKey: productNameKey('X Burger da Casa'),
        localEntityId: 'p-xburger',
      }),
    ]);
  });

  it('trocar o item de um produto arquiva a linha antiga e registra os dois lados', async () => {
    const { service, state, live } = buildHarness({
      mappings: [
        {
          externalId: 'nome:coca lata',
          externalNameKey: 'nome:coca lata',
          localEntityId: 'p-coca',
        },
      ],
    });

    const result = await service.save(USER as never, 'pub-1', {
      links: [{ productId: 'p-coca', partnerName: 'Coca-Cola Lata 350ml' }],
      reason: REASON,
    });

    expect(result).toMatchObject({ saved: 1, archived: 1 });
    expect(state.mappings[0]).toMatchObject({
      archivedBy: 'user-1',
      archiveReason: REASON,
    });
    expect(state.mappings[0].archivedAt).toBeInstanceOf(Date);
    expect(live().map((row) => String(row.externalId))).toEqual([
      'nome:coca-cola lata 350ml',
    ]);
    expect(state.audits[0].before).toEqual([
      {
        productId: 'p-coca',
        externalId: 'nome:coca lata',
        externalNameKey: 'nome:coca lata',
      },
    ]);
  });

  it('vinculo identico ao atual nao escreve nem audita', async () => {
    const { service, state } = buildHarness({
      mappings: [
        {
          externalId: 'nome:coca-cola lata',
          externalNameKey: 'nome:coca-cola lata',
          localEntityId: 'p-coca',
        },
      ],
    });
    const result = await service.save(USER as never, 'pub-1', {
      links: [{ productId: 'p-coca', partnerName: 'COCA-COLA  LATA' }],
      reason: REASON,
    });
    expect(result).toEqual({
      saved: 0,
      unchanged: 1,
      archived: 0,
      resolvedIssues: 0,
    });
    expect(state.mappings).toHaveLength(1);
    expect(state.mappings[0].archivedAt).toBeNull();
    expect(state.audits).toEqual([]);
  });

  it.each([
    ['o mesmo nome', { partnerName: 'Coca-Cola Lata' }],
    ['o mesmo codigo', { partnerName: 'Outro nome', partnerCode: '555' }],
  ])(
    'recusa item do iFood que ja e de outro produto (%s) e nao grava nada',
    async (_label, entry) => {
      const { service, state } = buildHarness({
        mappings: [
          {
            externalId: '555',
            externalNameKey: 'nome:coca-cola lata',
            localEntityId: 'p-coca',
          },
        ],
      });
      const error = await service
        .save(USER as never, 'pub-1', {
          links: [{ productId: 'p-xburger', ...entry }],
          reason: REASON,
        })
        .catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(ConflictException);
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'INTEGRATION_PRODUCT_LINK_TAKEN',
        productId: 'p-coca',
        productName: 'Coca-Cola Lata',
      });
      expect(state.mappings).toHaveLength(1);
      expect(state.mappings[0].archivedAt).toBeNull();
      expect(state.audits).toEqual([]);
    },
  );

  it('troca dentro do mesmo lote: A fica com o nome de B enquanto B muda', async () => {
    const { service, live } = buildHarness({
      mappings: [
        {
          externalId: 'nome:refri',
          externalNameKey: 'nome:refri',
          localEntityId: 'p-coca',
        },
      ],
    });
    await service.save(USER as never, 'pub-1', {
      links: [
        { productId: 'p-xburger', partnerName: 'Refri' },
        { productId: 'p-coca', partnerName: 'Coca-Cola Lata' },
      ],
      reason: REASON,
    });
    expect(
      live()
        .map((row) => `${String(row.localEntityId)}=${String(row.externalId)}`)
        .sort(),
    ).toEqual(['p-coca=nome:coca-cola lata', 'p-xburger=nome:refri']);
  });

  it('resolve os itens retidos que o vinculo cobre, pelo codigo ou pelo nome', async () => {
    const { service, state } = buildHarness({
      issues: [
        {
          id: 'by-code',
          externalId: '1042',
          expected: { productName: 'Nome antigo' },
        },
        {
          id: 'by-name',
          externalId: 'sem-referencia:X Burger da Casa',
          expected: { productName: 'x  burger DA casa' },
        },
        {
          id: 'other',
          externalId: '9',
          expected: { productName: 'Suco' },
        },
        {
          id: 'old-revision',
          externalId: '1042',
          executionRevision: 1,
          expected: { productName: 'X Burger da Casa' },
        },
      ],
    });

    const result = await service.save(USER as never, 'pub-1', {
      links: [
        {
          productId: 'p-xburger',
          partnerName: 'X Burger da Casa',
          partnerCode: '1042',
        },
      ],
      reason: REASON,
      issueId: 'by-code',
    });

    expect(result.resolvedIssues).toBe(2);
    const status = Object.fromEntries(
      state.issues.map((row): [string, unknown] => [
        String(row.id),
        row.status,
      ]),
    );
    expect(status).toEqual({
      'by-code': 'RESOLVED',
      'by-name': 'RESOLVED',
      other: 'OPEN',
      'old-revision': 'OPEN',
    });
    expect(state.issues[0]).toMatchObject({
      resolvedBy: 'user-1',
      resolutionNote: REASON,
    });
    expect((state.audits[0].metadata as Row).resolvedIssueIds).toEqual([
      'by-code',
      'by-name',
    ]);
  });

  it('item retido que o vinculo nao cobre: recusa e desfaz tudo', async () => {
    const { service, state } = buildHarness({
      issues: [
        {
          id: 'issue-1',
          externalId: '777',
          expected: { productName: 'X-Salada' },
        },
      ],
    });
    await expect(
      service.save(USER as never, 'pub-1', {
        links: [{ productId: 'p-xburger', partnerName: 'X-Burger' }],
        reason: REASON,
        issueId: 'issue-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_DOES_NOT_COVER_ISSUE' },
    });
    expect(state.mappings).toEqual([]);
    expect(state.issues[0].status).toBe('OPEN');
    expect(state.audits).toEqual([]);
  });

  it('conexao desconectada nao aceita vinculo', async () => {
    const { service, state } = buildHarness({ status: 'DISCONNECTED' });
    await expect(
      service.save(USER as never, 'pub-1', {
        links: [{ productId: 'p-coca', partnerName: 'Coca' }],
        reason: REASON,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(state.mappings).toEqual([]);
  });

  it('produto de outra filial nao existe aqui', async () => {
    const { service, state } = buildHarness({
      products: [product('p-outra', 'Coca', { branchId: 'branch-2' })],
    });
    await expect(
      service.save(USER as never, 'pub-1', {
        links: [{ productId: 'p-outra', partnerName: 'Coca' }],
        reason: REASON,
      }),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_PRODUCT_NOT_FOUND' },
    });
    expect(state.mappings).toEqual([]);
  });

  it('corrida perdida no indice unico vira 409 legivel', async () => {
    const { service, state } = buildHarness({
      mappings: [
        {
          // Linha de outra revisao que a checagem nao ve como conflito de
          // nome, mas que o banco recusaria: simula a outra transacao.
          externalId: 'nome:coca-cola lata',
          externalNameKey: null,
          localEntityId: 'p-xburger',
          executionRevision: 3,
          archivedAt: null,
        },
      ],
    });
    // Tira a linha da checagem de conflito, mantendo-a no "indice".
    state.mappings[0].localEntityType = 'Outro';
    await expect(
      service.save(USER as never, 'pub-1', {
        links: [{ productId: 'p-coca', partnerName: 'Coca-Cola Lata' }],
        reason: REASON,
      }),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_TAKEN' },
    });
  });

  it.each([
    ['motivo curto', { reason: 'curto' }],
    ['lote vazio', { links: [] }],
    [
      'lote grande demais',
      {
        links: Array.from({ length: 201 }, (_, index) => ({
          productId: `p-${index}`,
          partnerName: `Item ${index}`,
        })),
      },
    ],
    [
      'produto repetido',
      {
        links: [
          { productId: 'p-coca', partnerName: 'A' },
          { productId: 'p-coca', partnerName: 'B' },
        ],
      },
    ],
    [
      'nome repetido',
      {
        links: [
          { productId: 'p-coca', partnerName: 'Refri' },
          { productId: 'p-xburger', partnerName: ' REFRI ' },
        ],
      },
    ],
    [
      'codigo repetido',
      {
        links: [
          { productId: 'p-coca', partnerName: 'A', partnerCode: '1' },
          { productId: 'p-xburger', partnerName: 'B', partnerCode: '1' },
        ],
      },
    ],
    ['nome vazio', { links: [{ productId: 'p-coca', partnerName: '   ' }] }],
    [
      'codigo com prefixo do sistema',
      {
        links: [
          { productId: 'p-coca', partnerName: 'A', partnerCode: 'Nome:coca' },
        ],
      },
    ],
    [
      'codigo com espaco',
      {
        links: [{ productId: 'p-coca', partnerName: 'A', partnerCode: '1 2' }],
      },
    ],
    [
      'item retido com dois vinculos',
      {
        issueId: 'issue-1',
        links: [
          { productId: 'p-coca', partnerName: 'A' },
          { productId: 'p-xburger', partnerName: 'B' },
        ],
      },
    ],
  ])('recusa %s antes de tocar no banco', async (_label, override) => {
    const { service, state } = buildHarness();
    await expect(
      service.save(USER as never, 'pub-1', {
        links: [{ productId: 'p-coca', partnerName: 'Coca' }],
        reason: REASON,
        ...override,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(state.locks).toEqual([]);
    expect(state.mappings).toEqual([]);
  });
});

describe('IntegrationProductLinksService.unlink', () => {
  it('arquiva o vinculo do produto com o motivo e audita', async () => {
    const { service, state, live } = buildHarness({
      mappings: [
        {
          externalId: 'nome:coca',
          externalNameKey: 'nome:coca',
          localEntityId: 'p-coca',
        },
      ],
    });
    await expect(
      service.unlink(USER as never, 'pub-1', 'p-coca', REASON),
    ).resolves.toEqual({ removed: 1 });
    expect(live()).toEqual([]);
    expect(state.mappings[0]).toMatchObject({
      archivedBy: 'user-1',
      archiveReason: REASON,
    });
    expect(state.audits).toEqual([
      expect.objectContaining({
        action: 'integration.product_links.removed',
        before: [
          {
            productId: 'p-coca',
            externalId: 'nome:coca',
            externalNameKey: 'nome:coca',
          },
        ],
      }),
    ]);
  });

  it('produto sem vinculo responde 404 e nao audita', async () => {
    const { service, state } = buildHarness();
    await expect(
      service.unlink(USER as never, 'pub-1', 'p-coca', REASON),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(state.audits).toEqual([]);
  });
});

describe('IntegrationProductLinksService.list (categorias da marca)', () => {
  it('devolve so as categorias ativas da marca da conexao, na ordem do cardapio', async () => {
    const { service } = buildHarness();
    const view = await service.list(USER as never, 'pub-1');
    expect(view.categories).toEqual([
      { id: 'cat-lanches', name: 'Lanches' },
      { id: 'cat-bebidas', name: 'Bebidas' },
    ]);
  });

  it('conexao sem marca usa as categorias visiveis da loja principal', async () => {
    const { service } = buildHarness({
      brandId: null,
      categories: [
        category('cat-principal', 'Principal', []),
        category('cat-escondida', 'So da marca', ['brand-dom'], {
          mainStoreHidden: true,
        }),
      ],
    });
    const view = await service.list(USER as never, 'pub-1');
    expect(view.categories).toEqual([
      { id: 'cat-principal', name: 'Principal' },
    ]);
  });
});

describe('IntegrationProductLinksService.createFromHeld', () => {
  const HELD = {
    id: 'issue-promo',
    externalId: '9981',
    expected: { productName: '  Combo   Promo X-Salada ' },
    actual: { externalOrderId: 'order-1', quantity: 1 },
  };

  type CreateInput = {
    issueId: string;
    categoryId: string;
    priceCents: number;
    reason: string;
  };
  const input = (extra: Partial<CreateInput> = {}): CreateInput => ({
    issueId: 'issue-promo',
    categoryId: 'cat-lanches',
    priceCents: 2590,
    reason: REASON,
    ...extra,
  });

  it('cria o produto com o nome do iFood na categoria da marca e ja vincula', async () => {
    const { service, state, live, products } = buildHarness({
      issues: [HELD],
    });

    const result = await service.createFromHeld(
      USER as never,
      'pub-1',
      input(),
    );

    // O nome vem da pendencia gravada pelo servidor, com espacos normalizados.
    expect(products.create).toHaveBeenCalledTimes(1);
    expect(products.create).toHaveBeenCalledWith(USER, {
      name: 'Combo Promo X-Salada',
      categoryId: 'cat-lanches',
      priceCents: 2590,
    });
    const created = state.products.find(
      (row) => row.name === 'Combo Promo X-Salada',
    );
    expect(created).toMatchObject({
      categoryId: 'cat-lanches',
      priceCents: 2590,
    });
    expect(result).toEqual({
      productId: created?.id,
      productName: 'Combo Promo X-Salada',
      saved: 1,
      unchanged: 0,
      archived: 0,
      resolvedIssues: 1,
    });
    expect(live()).toEqual([
      expect.objectContaining({
        localEntityId: created?.id,
        externalId: '9981',
        externalNameKey: productNameKey('Combo Promo X-Salada'),
        executionRevision: 3,
        metadata: {
          source: 'product-links',
          partnerName: 'Combo Promo X-Salada',
          partnerCode: '9981',
        },
      }),
    ]);
    expect(state.issues[0]).toMatchObject({
      status: 'RESOLVED',
      resolvedBy: 'user-1',
      resolutionNote: REASON,
    });
    expect(state.audits).toHaveLength(1);
    expect(state.audits[0]).toMatchObject({
      action: 'integration.product_links.saved',
      metadata: { resolvedIssueIds: ['issue-promo'] },
    });
  });

  it('item sem codigo PDV vincula pelo nome, sem a chave interna como codigo', async () => {
    const { service, live } = buildHarness({
      issues: [
        {
          ...HELD,
          externalId: 'sem-referencia:abc',
          expected: { productName: 'Guarana 2L' },
        },
      ],
    });
    await service.createFromHeld(
      USER as never,
      'pub-1',
      input({ categoryId: 'cat-bebidas', priceCents: 1200 }),
    );
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({
      externalId: productNameKey('Guarana 2L'),
      metadata: { partnerCode: null },
    });
  });

  it('categoria de outra marca e recusada antes de criar o produto', async () => {
    const { service, state, products } = buildHarness({ issues: [HELD] });
    await expect(
      service.createFromHeld(
        USER as never,
        'pub-1',
        input({ categoryId: 'cat-pizzas' }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_CATEGORY_INVALID' },
    });
    expect(products.create).not.toHaveBeenCalled();
    expect(state.mappings).toEqual([]);
    expect(state.issues[0].status).toBe('OPEN');
  });

  it('categoria inativa da marca tambem e recusada', async () => {
    const { service, products } = buildHarness({ issues: [HELD] });
    await expect(
      service.createFromHeld(
        USER as never,
        'pub-1',
        input({ categoryId: 'cat-velha' }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_CATEGORY_INVALID' },
    });
    expect(products.create).not.toHaveBeenCalled();
  });

  it('pendencia inexistente, ja resolvida ou de outra revisao responde 404', async () => {
    const { service, products } = buildHarness({
      issues: [
        { ...HELD, id: 'issue-resolvida', status: 'RESOLVED' },
        { ...HELD, id: 'issue-velha', executionRevision: 2 },
      ],
    });
    for (const issueId of [
      'issue-nao-existe',
      'issue-resolvida',
      'issue-velha',
    ]) {
      await expect(
        service.createFromHeld(USER as never, 'pub-1', input({ issueId })),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(products.create).not.toHaveBeenCalled();
  });

  it('sem ProductsService a acao fica indisponivel (400) e nada e gravado', async () => {
    const { service, state } = buildHarness({
      issues: [HELD],
      withProducts: false,
    });
    await expect(
      service.createFromHeld(USER as never, 'pub-1', input()),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(state.mappings).toEqual([]);
    expect(state.issues[0].status).toBe('OPEN');
  });

  it('preco fora de centavos inteiros e motivo curto sao recusados', async () => {
    const { service, products } = buildHarness({ issues: [HELD] });
    for (const priceCents of [-1, 25.9, Number.NaN, 100_000_000_000]) {
      await expect(
        service.createFromHeld(USER as never, 'pub-1', input({ priceCents })),
      ).rejects.toMatchObject({
        response: { code: 'INTEGRATION_PRODUCT_LINK_PRICE_INVALID' },
      });
    }
    await expect(
      service.createFromHeld(
        USER as never,
        'pub-1',
        input({ priceCents: 0, reason: 'curto' }),
      ),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_REASON_REQUIRED' },
    });
    expect(products.create).not.toHaveBeenCalled();
  });

  it('pendencia sem nome do iFood pede vinculo a produto existente', async () => {
    const { service, products } = buildHarness({
      issues: [{ ...HELD, expected: {} }],
    });
    await expect(
      service.createFromHeld(USER as never, 'pub-1', input()),
    ).rejects.toMatchObject({
      response: { code: 'INTEGRATION_PRODUCT_LINK_NAME_REQUIRED' },
    });
    expect(products.create).not.toHaveBeenCalled();
  });

  it('produto com o mesmo nome ja existe: 409 do cardapio e nenhum vinculo', async () => {
    const { service, state } = buildHarness({
      issues: [{ ...HELD, expected: { productName: 'Coca-Cola Lata' } }],
    });
    await expect(
      service.createFromHeld(
        USER as never,
        'pub-1',
        input({ categoryId: 'cat-bebidas', priceCents: 700 }),
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(state.mappings).toEqual([]);
    expect(state.issues[0].status).toBe('OPEN');
  });
});

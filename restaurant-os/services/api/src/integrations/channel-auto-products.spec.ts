import {
  AUTO_PRODUCTS_CATEGORY_NAME,
  autoCreateMissingProducts,
  autoCreateUnmappedProductsEnabled,
} from './channel-auto-products';
import {
  planChannelOrderMaterialization,
  type ChannelOrderPayload,
} from './channel-order-materializer';

/*
 * 08/11/2026: pedido do iFood com item sem vinculo nao fica mais retido. O
 * produto nasce com o nome e o preco do iFood, numa categoria escondida, o
 * vinculo e gravado e o pedido materializa inteiro. A prova de banco mora em
 * `ifood-polling-pilot.integration.spec.ts`; aqui, a regra sem banco.
 */

type Row = Record<string, unknown>;

function fakeTx(seed: {
  mappings?: Row[];
  categories?: Row[];
  issues?: Row[];
}) {
  const db = {
    mappings: [...(seed.mappings ?? [])],
    categories: [...(seed.categories ?? [])],
    products: [] as Row[],
    issues: [...(seed.issues ?? [])],
    audits: [] as Row[],
    locks: [] as string[],
  };
  let seq = 0;
  const tx = {
    $queryRaw: jest.fn(async (sql: { values?: unknown[] }) => {
      db.locks.push(String(sql.values?.[0]));
      return [{ locked: false }];
    }),
    integrationMapping: {
      findMany: jest.fn(async () => db.mappings),
      create: jest.fn(async ({ data }: { data: Row }) => {
        db.mappings.push(data);
        return data;
      }),
    },
    category: {
      findFirst: jest.fn(
        async ({ where }: { where: Row }) =>
          db.categories.find((c) => c.name === where.name) ?? null,
      ),
      create: jest.fn(async ({ data }: { data: Row }) => {
        const row = { id: `cat-${++seq}`, ...data };
        db.categories.push(row);
        return row;
      }),
    },
    product: {
      create: jest.fn(async ({ data }: { data: Row }) => {
        const row = { id: `prod-${++seq}`, ...data };
        db.products.push(row);
        return row;
      }),
    },
    integrationReconciliationIssue: {
      findMany: jest.fn(async () => db.issues),
      updateMany: jest.fn(
        async ({
          where,
          data,
        }: {
          where: { id: { in: string[] } };
          data: Row;
        }) => {
          for (const issue of db.issues) {
            if (where.id.in.includes(issue.id as string))
              Object.assign(issue, data);
          }
          return { count: where.id.in.length };
        },
      ),
    },
    auditLog: {
      create: jest.fn(async ({ data }: { data: Row }) => {
        db.audits.push(data);
        return data;
      }),
    },
  };
  return { tx: tx as never, db };
}

const connection = { id: 'conn-1', tenantId: 'tenant-1', branchId: 'branch-1' };

const payload: ChannelOrderPayload = {
  status: 'PLACED',
  totalCents: 4_890,
  items: [
    {
      externalRef: 'SKU-DOG',
      name: 'Hot Dog Duplo',
      quantity: 1,
      unitPriceCents: 2_990,
    },
    {
      externalRef: 'SKU-COCA',
      name: 'Coca-Cola  350ml',
      quantity: 2,
      unitPriceCents: 950,
    },
  ],
};

describe('produto criado sozinho para item do iFood sem vinculo', () => {
  it('cria os produtos, grava os vinculos e o pedido materializa inteiro', async () => {
    const mappings = new Map<string, string>([['SKU-DOG', 'prod-dog']]);
    const first = planChannelOrderMaterialization(payload, mappings);
    expect(first.kind).toBe('MAPPING_REQUIRED');
    if (first.kind !== 'MAPPING_REQUIRED') return;

    const { tx, db } = fakeTx({});
    const created = await autoCreateMissingProducts(tx, connection, {
      missing: first.missing,
      executionRevision: 3,
      externalOrderId: 'order-1',
      productMappings: mappings,
    });

    expect(created).toEqual([
      expect.objectContaining({
        name: 'Coca-Cola 350ml',
        priceCents: 950,
        externalId: 'SKU-COCA',
        externalNameKey: 'nome:coca-cola 350ml',
      }),
    ]);
    // Categoria escondida: inativa, sem marca e fora da loja principal.
    expect(db.categories).toEqual([
      expect.objectContaining({
        name: AUTO_PRODUCTS_CATEGORY_NAME,
        isActive: false,
        mainStoreHidden: true,
      }),
    ]);
    expect(db.products).toEqual([
      expect.objectContaining({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        categoryId: db.categories[0].id,
        name: 'Coca-Cola 350ml',
        priceCents: 950,
      }),
    ]);
    // O vinculo tem a forma da tela de vinculos: codigo + chave do nome.
    expect(db.mappings).toEqual([
      expect.objectContaining({
        connectionId: 'conn-1',
        executionRevision: 3,
        externalId: 'SKU-COCA',
        externalNameKey: 'nome:coca-cola 350ml',
        localEntityType: 'Product',
        localEntityId: db.products[0].id,
        createdBy: null,
      }),
    ]);
    // Mesma trava da tela de vinculos, e a da categoria.
    expect(db.locks).toEqual([
      'integration-product-links:conn-1',
      'ifood-auto-products-category:branch-1',
    ]);
    expect(db.audits).toEqual([
      expect.objectContaining({
        action: 'integration.product_links.auto_created',
        userId: null,
      }),
    ]);

    // O pedido agora fecha inteiro, com o valor do iFood em cada linha.
    const second = planChannelOrderMaterialization(payload, mappings);
    expect(second.kind).toBe('PLANNED');
    if (second.kind !== 'PLANNED') return;
    expect(second.plan.items).toEqual([
      expect.objectContaining({
        productId: 'prod-dog',
        quantity: 1,
        unitPriceCents: 2_990,
      }),
      expect.objectContaining({
        productId: db.products[0].id,
        quantity: 2,
        unitPriceCents: 950,
      }),
    ]);
  });

  it('reaproveita a categoria e nao recria item vinculado depois da trava', async () => {
    const { tx, db } = fakeTx({
      categories: [{ id: 'cat-auto', name: AUTO_PRODUCTS_CATEGORY_NAME }],
      // Vinculo gravado pela tela entre a leitura do ciclo e a trava.
      mappings: [
        {
          externalId: 'nome:hot dog duplo',
          externalNameKey: 'nome:hot dog duplo',
          localEntityId: 'prod-manual',
        },
      ],
    });
    const mappings = new Map<string, string>();
    const created = await autoCreateMissingProducts(tx, connection, {
      missing: [
        {
          externalRef: null,
          name: 'Hot Dog Duplo',
          quantity: 1,
          unitPriceCents: 2_990,
        },
        {
          externalRef: null,
          name: 'Batata',
          quantity: 1,
          unitPriceCents: 1_890,
        },
        // Mesmo item duas vezes no pedido: um produto so.
        {
          externalRef: null,
          name: 'batata',
          quantity: 2,
          unitPriceCents: 1_890,
        },
      ],
      executionRevision: 1,
      externalOrderId: 'order-2',
      productMappings: mappings,
    });
    expect(created.map((entry) => entry.name)).toEqual(['Batata']);
    expect(db.categories).toHaveLength(1);
    expect(db.products).toEqual([
      expect.objectContaining({ categoryId: 'cat-auto', name: 'Batata' }),
    ]);
    expect(mappings.get('nome:hot dog duplo')).toBe('prod-manual');
    expect(mappings.get('nome:batata')).toBe(db.products[0].id);
  });

  it('resolve a pendencia de item retido que o produto novo cobre', async () => {
    const { tx, db } = fakeTx({
      issues: [
        {
          id: 'issue-code',
          externalId: 'SKU-COCA',
          expected: { productName: 'Coca' },
        },
        {
          id: 'issue-name',
          externalId: 'sem-referencia:x',
          expected: { productName: 'Hot Dog Duplo' },
        },
        {
          id: 'issue-other',
          externalId: 'SKU-OUTRO',
          expected: { productName: 'Outro' },
        },
      ],
    });
    await autoCreateMissingProducts(tx, connection, {
      missing: [
        {
          externalRef: 'SKU-COCA',
          name: 'Coca',
          quantity: 1,
          unitPriceCents: 500,
        },
        {
          externalRef: null,
          name: 'Hot  Dog Duplo',
          quantity: 1,
          unitPriceCents: 2_990,
        },
      ],
      executionRevision: 1,
      externalOrderId: 'order-3',
      productMappings: new Map(),
    });
    expect(
      db.issues.map((issue) => [issue.id, issue.status ?? 'OPEN']),
    ).toEqual([
      ['issue-code', 'RESOLVED'],
      ['issue-name', 'RESOLVED'],
      ['issue-other', 'OPEN'],
    ]);
  });

  it('item sem nome nao ganha produto: o pedido segue retido como antes', async () => {
    const { tx, db } = fakeTx({});
    await expect(
      autoCreateMissingProducts(tx, connection, {
        missing: [
          {
            externalRef: 'SKU-X',
            name: '  ',
            quantity: 1,
            unitPriceCents: 100,
          },
        ],
        executionRevision: 1,
        externalOrderId: 'order-4',
        productMappings: new Map(),
      }),
    ).resolves.toEqual([]);
    expect(db.products).toEqual([]);
    expect(db.mappings).toEqual([]);
  });

  it('liga por padrao e desliga so com false explicito na conexao', () => {
    expect(autoCreateUnmappedProductsEnabled(undefined)).toBe(true);
    expect(autoCreateUnmappedProductsEnabled({})).toBe(true);
    expect(
      autoCreateUnmappedProductsEnabled({ autoCreateUnmappedProducts: true }),
    ).toBe(true);
    expect(
      autoCreateUnmappedProductsEnabled({ autoCreateUnmappedProducts: false }),
    ).toBe(false);
  });
});

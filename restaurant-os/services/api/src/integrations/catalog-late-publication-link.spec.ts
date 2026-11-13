import { linkLatePublication } from './catalog-late-publication-link';
import type { PrismaService } from '../database/prisma.service';

function fakePrisma(input: {
  revision?: number;
  existing?: { id: string; externalId: string; metadata: unknown } | null;
}) {
  const tx = {
    $queryRaw: jest.fn(() =>
      Promise.resolve(
        input.revision === undefined
          ? []
          : [{ executionRevision: input.revision }],
      ),
    ),
    integrationMapping: {
      findFirst: jest.fn(() => Promise.resolve(input.existing ?? null)),
      create: jest.fn(() => Promise.resolve({})),
      updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
    },
  };
  const prisma = {
    $transaction: (run: (client: typeof tx) => Promise<boolean>) => run(tx),
  } as unknown as PrismaService;
  return { prisma, tx };
}
const base = {
  tenantId: 'tenant',
  branchId: 'branch',
  connectionId: 'connection',
  productId: 'product',
  name: 'Produto Teste',
  actorId: 'actor',
};

describe('late publication link', () => {
  it('creates the product link at the CURRENT revision when the publication is proven later', async () => {
    const { prisma, tx } = fakePrisma({ revision: 7 });
    expect(await linkLatePublication(prisma, base)).toBe(true);
    const created = (
      tx.integrationMapping.create.mock.calls as unknown as Array<
        [{ data: Record<string, unknown> }]
      >
    )[0][0].data;
    expect(created).toMatchObject({
      tenantId: 'tenant',
      branchId: 'branch',
      connectionId: 'connection',
      executionRevision: 7,
      externalEntityType: 'PRODUCT',
      externalId: 'product',
      localEntityType: 'Product',
      localEntityId: 'product',
      createdBy: 'actor',
    });
    expect(created.metadata).toMatchObject({ strategy: 'CATALOG_PUBLICATION' });
  });

  it('rewrites a manual link without losing the stored photo cache', async () => {
    const { prisma, tx } = fakePrisma({
      revision: 2,
      existing: {
        id: 'mapping',
        externalId: 'partner-code',
        metadata: { image: { sha256: 'abc' }, optionImages: { o: {} } },
      },
    });
    expect(await linkLatePublication(prisma, base)).toBe(true);
    expect(tx.integrationMapping.create).not.toHaveBeenCalled();
    const updated = (
      tx.integrationMapping.updateMany.mock.calls as unknown as Array<
        [{ data: { externalId: string; metadata: Record<string, unknown> } }]
      >
    )[0][0].data;
    expect(updated.externalId).toBe('product');
    expect(updated.metadata).toMatchObject({
      image: { sha256: 'abc' },
      optionImages: { o: {} },
      previousExternalId: 'partner-code',
      strategy: 'CATALOG_PUBLICATION',
    });
  });

  it.each([
    ['a missing connection', { revision: undefined }, base],
    [
      'a command without the product name',
      { revision: 1 },
      { ...base, name: ' ' },
    ],
  ] as const)('writes nothing for %s', async (_label, state, params) => {
    const { prisma, tx } = fakePrisma(state);
    expect(await linkLatePublication(prisma, params)).toBe(false);
    expect(tx.integrationMapping.create).not.toHaveBeenCalled();
    expect(tx.integrationMapping.updateMany).not.toHaveBeenCalled();
  });
});

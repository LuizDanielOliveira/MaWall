import { readClosedProductSales } from './sales-read-model';

describe('canonical AI closed-sales read model', () => {
  const since = new Date('2026-08-01T00:00:00.000Z');
  const through = new Date('2026-08-31T23:59:59.999Z');

  function harness() {
    const prisma = {
      orderItem: { findMany: jest.fn<Promise<unknown[]>, [unknown]>() },
      product: { findMany: jest.fn<Promise<unknown[]>, [unknown]>() },
    };
    return { prisma };
  }

  it('queries only financially closed bills by closedAt in tenant/branch scope', async () => {
    const { prisma } = harness();
    prisma.orderItem.findMany.mockResolvedValue([]);
    prisma.product.findMany.mockResolvedValue([]);

    await readClosedProductSales(prisma as never, {
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      since,
      through,
      windowDays: 30,
    });

    const queryArgument: unknown = prisma.orderItem.findMany.mock.calls[0]?.[0];
    expect(queryArgument).toEqual({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        cancelledAt: null,
        order: {
          OR: [
            {
              bill: {
                status: 'CLOSED',
                closedAt: { gte: since, lte: through },
              },
            },
            {
              session: {
                bill: {
                  status: 'CLOSED',
                  closedAt: { gte: since, lte: through },
                },
              },
            },
          ],
        },
      },
      select: {
        productId: true,
        quantity: true,
        unitPriceCents: true,
        product: {
          select: {
            name: true,
            category: { select: { name: true } },
          },
        },
      },
    });
  });

  it('uses historical unit snapshots and retains sold inactive products', async () => {
    const { prisma } = harness();
    prisma.orderItem.findMany.mockResolvedValue([
      {
        productId: 'inactive-product',
        quantity: 2,
        unitPriceCents: 1_500,
        product: { name: 'Preco historico', category: { name: 'Pratos' } },
      },
      {
        productId: 'inactive-product',
        quantity: 1,
        // Simulates modifier-inclusive unit snapshot; current Product price is
        // deliberately absent from the read projection.
        unitPriceCents: 1_750,
        product: { name: 'Preco historico', category: { name: 'Pratos' } },
      },
    ]);
    prisma.product.findMany.mockResolvedValue([
      { id: 'active-never-sold', name: 'Ainda ativo' },
    ]);

    await expect(
      readClosedProductSales(prisma as never, {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        since,
        through,
        windowDays: 30,
      }),
    ).resolves.toEqual({
      windowDays: 30,
      totalUnits: 3,
      totalRevenueCents: 4_750,
      topSellers: [
        {
          name: 'Preco historico',
          category: 'Pratos',
          qty: 3,
          revenueCents: 4_750,
        },
      ],
      neverSold: ['Ainda ativo'],
      neverSoldCount: 1,
    });
  });
});

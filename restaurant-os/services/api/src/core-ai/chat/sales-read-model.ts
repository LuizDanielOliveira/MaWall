import {
  checkedAddCents,
  checkedMultiplyCents,
} from '@restaurant-os/money-core';
import type { PrismaService } from '../../database/prisma.service';

type SalesDb = Pick<PrismaService, 'orderItem' | 'product'>;

/**
 * Canonical realized-sales projection: a sale exists only when its Bill is
 * CLOSED inside the requested closedAt window. Revenue always comes from the
 * OrderItem snapshot, never from today's Product.priceCents.
 */
export async function readClosedProductSales(
  prisma: SalesDb,
  input: {
    tenantId: string;
    branchId: string;
    since: Date;
    through: Date;
    windowDays: number;
  },
) {
  const [items, activeProducts] = await Promise.all([
    prisma.orderItem.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        cancelledAt: null,
        order: {
          OR: [
            {
              bill: {
                status: 'CLOSED',
                closedAt: { gte: input.since, lte: input.through },
              },
            },
            {
              session: {
                bill: {
                  status: 'CLOSED',
                  closedAt: { gte: input.since, lte: input.through },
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
    }),
    prisma.product.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        isActive: true,
      },
      select: { id: true, name: true },
    }),
  ]);

  const soldByProduct = new Map<
    string,
    { name: string; category: string; qty: number; revenueCents: number }
  >();
  for (const item of items) {
    const row = soldByProduct.get(item.productId) ?? {
      name: item.product.name,
      category: item.product.category?.name ?? 'Sem categoria',
      qty: 0,
      revenueCents: 0,
    };
    row.qty += item.quantity;
    row.revenueCents = checkedAddCents([
      row.revenueCents,
      checkedMultiplyCents(item.unitPriceCents, item.quantity),
    ]);
    soldByProduct.set(item.productId, row);
  }

  const soldIds = new Set(soldByProduct.keys());
  const sold = [...soldByProduct.values()].sort(
    (left, right) =>
      right.qty - left.qty || left.name.localeCompare(right.name),
  );
  const neverSold = activeProducts
    .filter((product) => !soldIds.has(product.id))
    .map((product) => product.name)
    .sort((left, right) => left.localeCompare(right));

  return {
    windowDays: input.windowDays,
    totalUnits: sold.reduce((sum, item) => sum + item.qty, 0),
    totalRevenueCents: checkedAddCents(sold.map((item) => item.revenueCents)),
    topSellers: sold.slice(0, 25),
    neverSold: neverSold.slice(0, 40),
    neverSoldCount: neverSold.length,
  };
}

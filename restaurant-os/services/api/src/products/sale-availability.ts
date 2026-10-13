import { Prisma, ProductType } from '@prisma/client';

export type SaleAvailability = {
  isActive: boolean;
  isAvailable: boolean;
  type: ProductType;
  kitchenStationId: string | null;
  category: { isActive: boolean } | null;
  kitchenStation: { isActive: boolean } | null;
};

export function saleAvailabilityBlocker(
  product: SaleAvailability,
  streetSale: boolean,
) {
  if (!product.isActive) return 'inactive';
  if (!product.isAvailable) return 'unavailable';
  if (product.category && !product.category.isActive)
    return 'category_inactive';
  if (
    !streetSale &&
    product.type !== ProductType.SERVICE &&
    !product.kitchenStationId
  )
    return 'station_required';
  if (product.kitchenStation && !product.kitchenStation.isActive)
    return 'station_inactive';
  return null;
}

/** Database counterpart of the canonical direct-sale availability policy.
 * Price, modifiers, stock and payment are still revalidated by order creation.
 */
export function saleAvailabilityWhere(
  streetSale: boolean,
): Prisma.ProductWhereInput {
  return {
    isActive: true,
    isAvailable: true,
    AND: [
      { OR: [{ categoryId: null }, { category: { isActive: true } }] },
      {
        OR: [
          { kitchenStationId: null },
          { kitchenStation: { isActive: true } },
        ],
      },
      ...(streetSale
        ? []
        : [
            {
              OR: [
                { type: ProductType.SERVICE },
                { kitchenStationId: { not: null } },
              ],
            },
          ]),
    ],
  };
}

import { ProductType } from '@prisma/client';
import { ProductsService } from './products.service';

describe('ProductsService menu rules', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(prisma: Record<string, unknown>) {
    const realtime = {
      emitToBranch: jest.fn(),
    };
    const audit = {
      create: jest.fn(),
    };
    const service = new ProductsService(
      prisma as never,
      realtime as never,
      audit as never,
    );
    return { service, realtime };
  }

  it('applies menu filters and relational search', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { service } = createService({
      product: {
        findMany,
      },
    });

    await service.findAll(user as never, {
      categoryId: 'category-1',
      kitchenStationId: 'none',
      isActive: true,
      isAvailable: false,
      type: ProductType.SIMPLE,
      search: 'burger',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: user.tenantId,
          branchId: user.branchId,
          categoryId: 'category-1',
          kitchenStationId: null,
          isActive: true,
          isAvailable: false,
          type: ProductType.SIMPLE,
          OR: expect.arrayContaining([
            expect.objectContaining({
              name: {
                contains: 'burger',
                mode: 'insensitive',
              },
            }),
            expect.objectContaining({
              category: expect.any(Object) as unknown,
            }),
            expect.objectContaining({
              kitchenStation: expect.any(Object) as unknown,
            }),
          ]) as unknown,
        }) as unknown,
      }),
    );
  });

  it('rejects a duplicate SKU ignoring letter case', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'existing-product' });
    const create = jest.fn();
    const { service } = createService({
      product: {
        findFirst,
        create,
      },
    });

    await expect(
      service.create(user as never, {
        name: 'Suco de laranja',
        sku: 'BEB-001',
        priceCents: 1200,
      }),
    ).rejects.toThrow('Já existe um produto com este SKU');

    expect(create).not.toHaveBeenCalled();
    expect(findFirst).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          sku: {
            equals: 'BEB-001',
            mode: 'insensitive',
          },
        }) as unknown,
      }),
    );
  });

  it('does not make an inactive product available', async () => {
    const update = jest.fn();
    const { service } = createService({
      product: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'product-1',
          isActive: false,
          isAvailable: false,
        }),
        update,
      },
    });

    await expect(
      service.updateAvailability(user as never, 'product-1', {
        isAvailable: true,
      }),
    ).rejects.toThrow('Ative o produto');

    expect(update).not.toHaveBeenCalled();
  });
});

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
    const channelAvailability = { propagate: jest.fn() };
    const service = new ProductsService(
      prisma as never,
      realtime as never,
      audit as never,
      channelAvailability as never,
    );
    return { service, realtime, channelAvailability };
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

  /**
   * O 86 MANUAL atravessa a porta.
   *
   * `PATCH /products/:id/availability` e a rota que o salao usa quando acaba o
   * prato — e ate agora ela parava no cardapio local enquanto o marketplace
   * continuava vendendo.
   */
  describe('propagacao do 86 manual para os canais', () => {
    function availabilityHarness(isAvailable: boolean) {
      const tx = {
        product: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const prisma = {
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'product-1',
            isActive: true,
            isAvailable,
            tenantId: user.tenantId,
            branchId: user.branchId,
          }),
        },
        $transaction: jest.fn(
          async (callback: (client: typeof tx) => Promise<unknown>) =>
            callback(tx),
        ),
      };
      const harness = createService(prisma);
      // `findOne` recarrega o produto depois da escrita.
      jest
        .spyOn(harness.service, 'findOne')
        .mockResolvedValue({ id: 'product-1' } as never);
      return { ...harness, prisma, tx };
    }

    it('marcar indisponivel enfileira a pausa DENTRO da transacao', async () => {
      const h = availabilityHarness(true);

      await h.service.updateAvailability(user as never, 'product-1', {
        isAvailable: false,
      });

      expect(h.channelAvailability.propagate).toHaveBeenCalledTimes(1);
      const [db, scope, productIds, available] = h.channelAvailability.propagate
        .mock.calls[0] as unknown[];
      expect(db).toBe(h.tx);
      expect(scope).toEqual({ tenantId: 'tenant-1', branchId: 'branch-1' });
      expect(productIds).toEqual(['product-1']);
      expect(available).toBe(false);
    });

    it('voltar a disponibilizar pede a retomada no canal', async () => {
      const h = availabilityHarness(false);

      await h.service.updateAvailability(user as never, 'product-1', {
        isAvailable: true,
      });

      expect(h.channelAvailability.propagate.mock.calls[0][3]).toBe(true);
    });
  });
});

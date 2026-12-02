import { ProductType } from '@prisma/client';
import { ProductsService } from './products.service';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

describe('ProductsService menu rules', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(prisma: Record<string, unknown>) {
    prisma.$transaction ??= (run: (tx: unknown) => Promise<unknown>) =>
      run(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
    };
    const audit = {
      create: jest.fn(),
    };
    const channelAvailability = {
      propagate: jest.fn(() => Promise.resolve({ enqueued: 0, outcomes: [] })),
      propagatePrice: jest.fn(() =>
        Promise.resolve({ enqueued: 0, outcomes: [] }),
      ),
      drainNow: jest.fn(),
    };
    const service = new ProductsService(
      prisma as never,
      realtime as never,
      audit as never,
      channelAvailability as never,
    );
    return { service, realtime, channelAvailability };
  }

  it('price and availability use the same transaction and drain only after commit', async () => {
    const current = {
      id: 'p1',
      name: 'Produto',
      priceCents: 1000,
      isActive: true,
      isAvailable: true,
      updatedAt: new Date(),
    };
    let committed = false;
    const tx = {
      product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(current) },
      $transaction: async (run: (db: typeof tx) => Promise<void>) => {
        await run(tx);
        committed = true;
      },
    };
    const { service, channelAvailability } = createService(prisma);
    jest.spyOn(service, 'findOne').mockResolvedValue(current as never);
    channelAvailability.drainNow.mockImplementation(() => {
      expect(committed).toBe(true);
    });
    await service.update(user as never, 'p1', {
      priceCents: 1200,
      isAvailable: false,
    });
    expect(channelAvailability.propagate.mock.calls[0][0]).toBe(tx);
    expect(channelAvailability.propagatePrice.mock.calls[0][0]).toBe(tx);
    expect(tx.product.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: user.tenantId,
          branchId: user.branchId,
          priceCents: 1000,
          isAvailable: true,
          updatedAt: current.updatedAt,
        }) as unknown,
      }),
    );
    expect(channelAvailability.drainNow).toHaveBeenCalledTimes(2);
  });

  it('enqueue failure rejects the transaction and does not drain or emit success', async () => {
    const current = {
      id: 'p1',
      name: 'Produto',
      priceCents: 1000,
      isActive: true,
      isAvailable: true,
    };
    let committed = false;
    const tx = {
      product: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      product: { findFirst: jest.fn().mockResolvedValue(current) },
      $transaction: async (run: (db: typeof tx) => Promise<void>) => {
        await run(tx);
        committed = true;
      },
    };
    const { service, channelAvailability, realtime } = createService(prisma);
    channelAvailability.propagatePrice.mockRejectedValueOnce(
      new Error('enqueue failed'),
    );
    await expect(
      service.update(user as never, 'p1', { priceCents: 1200 }),
    ).rejects.toThrow('enqueue failed');
    expect(committed).toBe(false);
    expect(channelAvailability.drainNow).not.toHaveBeenCalled();
    expect(realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('concurrent edit fails before outbox instead of publishing an obsolete price', async () => {
    const current = {
      id: 'p1',
      name: 'Produto',
      priceCents: 1000,
      isActive: true,
      isAvailable: true,
    };
    const tx = {
      product: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
    };
    const { service, channelAvailability } = createService({
      product: { findFirst: jest.fn().mockResolvedValue(current) },
      $transaction: (run: (db: typeof tx) => Promise<void>) => run(tx),
    });
    await expect(
      service.update(user as never, 'p1', { priceCents: 1200 }),
    ).rejects.toThrow('produto mudou');
    expect(channelAvailability.propagatePrice).not.toHaveBeenCalled();
    expect(channelAvailability.drainNow).not.toHaveBeenCalled();
  });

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
              searchFolded: {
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
    // O nome e conferido por `findMany` (lojas que se cruzam); o SKU, por
    // `findFirst`.
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ id: 'existing-product' });
    const create = jest.fn();
    const { service } = createService({
      product: {
        findFirst,
        findMany: jest.fn().mockResolvedValue([]),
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

  describe('nome por loja', () => {
    // A copia de uma marca separada e homonima do original de proposito: o
    // nome so conflita quando as lojas se cruzam, como nas categorias.
    const homonimo = (category: unknown) => [{ id: 'outro', category }];
    const montar = (candidates: unknown[], mine: unknown) => {
      const create = jest.fn().mockResolvedValue({ id: 'product-1' });
      const { service } = createService({
        product: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue(candidates),
          create,
        },
        category: { findFirst: jest.fn().mockResolvedValue(mine) },
      });
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'product-1' } as never);
      return { service, create };
    };
    const dentroDaDom = { mainStoreHidden: true, brands: [{ brandId: 'dom' }] };
    const naOperacao = { mainStoreHidden: false, brands: [] };

    it('homonimo so na operacao nao barra o cadastro dentro da marca separada', async () => {
      const { service, create } = montar(homonimo(naOperacao), dentroDaDom);
      await service.create(user as never, {
        name: 'Brotinho',
        priceCents: 2_000,
        categoryId: 'cat-dom',
      });
      expect(create).toHaveBeenCalled();
    });

    it('homonimo na MESMA loja continua barrando', async () => {
      const { service, create } = montar(homonimo(dentroDaDom), dentroDaDom);
      await expect(
        service.create(user as never, {
          name: 'Brotinho',
          priceCents: 2_000,
          categoryId: 'cat-dom',
        }),
      ).rejects.toThrow('Já existe um produto com esse nome');
      expect(create).not.toHaveBeenCalled();
    });

    it('produto sem categoria vende na principal: conflita com quem tambem vende la', async () => {
      const { service, create } = montar(homonimo(naOperacao), null);
      await expect(
        service.create(user as never, { name: 'Brotinho', priceCents: 2_000 }),
      ).rejects.toThrow('Já existe um produto com esse nome');
      expect(create).not.toHaveBeenCalled();
    });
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
  it('a lista traz etiquetas e meio a meio: o editor devolve o que recebeu ao salvar', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const { service } = createService({ product: { findMany } });
    await service.findAll(user as never, {});
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ tags: true, builderKind: true }),
      }),
    );
  });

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

  /**
   * ORDEM DA VITRINE (PZ4).
   *
   * O produto não tinha `sortOrder`: a curadoria parava na categoria e o
   * carro-chefe ficava onde o alfabeto o pusesse.
   */
  describe('ordem da vitrine', () => {
    const scope = { tenantId: user.tenantId, branchId: user.branchId };

    it('lista o catálogo na MESMA ordem do cardápio público', async () => {
      const findMany = jest.fn().mockResolvedValue([]);
      const { service } = createService({ product: { findMany } });

      await service.findAll(user as never, {});

      // Seção (categoria) emoldura item; nome fecha como desempate, que é o
      // que mantém a base migrada parada no lugar.
      expect(findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          orderBy: [
            { category: { sortOrder: 'asc' } },
            { sortOrder: 'asc' },
            { name: 'asc' },
          ],
        }),
      );
    });

    it('grava a posição escolhida ao cadastrar o produto', async () => {
      const create = jest.fn().mockResolvedValue({ id: 'product-1' });
      const { service } = createService({
        product: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create,
        },
      });
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'product-1' } as never);

      await service.create(user as never, {
        name: 'Combo do chefe',
        priceCents: 3_990,
        sortOrder: 1,
      });

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sortOrder: 1 }) as unknown,
        }),
      );
    });

    it('cadastro sem posição nasce empatado em zero', async () => {
      const create = jest.fn().mockResolvedValue({ id: 'product-1' });
      const { service } = createService({
        product: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
          create,
        },
      });
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'product-1' } as never);

      await service.create(user as never, {
        name: 'Água com gás',
        priceCents: 500,
      });

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sortOrder: 0 }) as unknown,
        }),
      );
    });

    it('permite mover UM produto pela edição do produto', async () => {
      const update = jest.fn().mockResolvedValue({ count: 1 });
      const { service } = createService({
        product: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'product-1',
            name: 'Combo do chefe',
            sku: null,
            isActive: true,
            isAvailable: true,
          }),
          updateMany: update,
        },
      });
      jest
        .spyOn(service, 'findOne')
        .mockResolvedValue({ id: 'product-1' } as never);

      await service.update(user as never, 'product-1', { sortOrder: 3 });

      expect(update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ sortOrder: 3 }) as unknown,
        }),
      );
    });

    /**
     * A REORDENAÇÃO É UMA ESCRITA SÓ. O porquê está em `ProductsService.reorder`;
     * aqui prova-se o comportamento: transação única, escopo em todo `where`, e
     * recusa explícita de qualquer lista que não seja o conjunto exato — que é
     * a única forma de não deixar meia categoria renumerada no ar.
     */
    function reorderHarness(
      current: Array<{ id: string; name: string; sortOrder: number }>,
    ) {
      const updateMany = jest.fn().mockResolvedValue({ count: 1 });
      const categoryFindFirst = jest
        .fn()
        .mockResolvedValue({ id: 'category-1' });
      const prisma = {
        category: { findFirst: categoryFindFirst },
        product: {
          findMany: jest.fn().mockResolvedValue(current),
          updateMany,
        },
        // Como o proxy do PrismaService dentro da transacao ambiente da
        // idempotencia: so aceita a forma de callback. O lote
        // `$transaction([...])` era o 500 de PUT /products/reorder.
        $transaction: jest.fn(async (operations: unknown) => {
          if (typeof operations !== 'function') {
            throw new Error('IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK');
          }
          return (operations as (tx: unknown) => Promise<unknown>)({
            product: { updateMany },
          });
        }),
      };
      const harness = createService(prisma);
      jest.spyOn(harness.service, 'findAll').mockResolvedValue([] as never);
      return { ...harness, prisma, updateMany, categoryFindFirst };
    }

    const trioEmpatado = [
      { id: 'p-agua', name: 'Água', sortOrder: 0 },
      { id: 'p-burger', name: 'Hambúrguer', sortOrder: 0 },
      { id: 'p-refri', name: 'Refrigerante', sortOrder: 0 },
    ];

    it('transforma a posição no array em sortOrder, numa transação só', async () => {
      const h = reorderHarness(trioEmpatado);

      await h.service.reorder(user as never, {
        categoryId: 'category-1',
        productIds: ['p-burger', 'p-refri', 'p-agua'],
      });

      expect(h.prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(h.updateMany).toHaveBeenCalledTimes(3);
      expect(h.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'p-burger', ...scope, categoryId: 'category-1' },
        data: { sortOrder: 0 },
      });
      expect(h.updateMany).toHaveBeenNthCalledWith(2, {
        where: { id: 'p-refri', ...scope, categoryId: 'category-1' },
        data: { sortOrder: 1 },
      });
      expect(h.updateMany).toHaveBeenNthCalledWith(3, {
        where: { id: 'p-agua', ...scope, categoryId: 'category-1' },
        data: { sortOrder: 2 },
      });
    });

    it('recusa lista parcial — meia categoria renumerada é o estado que a rota existe para evitar', async () => {
      const h = reorderHarness(trioEmpatado);

      await expect(
        h.service.reorder(user as never, {
          categoryId: 'category-1',
          productIds: ['p-burger', 'p-refri'],
        }),
      ).rejects.toThrow('Recarregue o cardápio');

      expect(h.updateMany).not.toHaveBeenCalled();
    });

    it('recusa produto que não é daquela categoria naquela filial', async () => {
      const h = reorderHarness(trioEmpatado);

      await expect(
        h.service.reorder(user as never, {
          categoryId: 'category-1',
          productIds: ['p-burger', 'p-refri', 'p-de-outra-loja'],
        }),
      ).rejects.toThrow('não pertence a esta categoria');

      expect(h.updateMany).not.toHaveBeenCalled();
    });

    it('recusa o mesmo produto repetido', async () => {
      const h = reorderHarness(trioEmpatado);

      await expect(
        h.service.reorder(user as never, {
          categoryId: 'category-1',
          productIds: ['p-burger', 'p-burger', 'p-agua'],
        }),
      ).rejects.toThrow('repete o mesmo produto');

      expect(h.updateMany).not.toHaveBeenCalled();
    });

    it('ordena também a seção dos produtos SEM categoria', async () => {
      const h = reorderHarness([
        { id: 'p-solto-a', name: 'Brigadeiro', sortOrder: 0 },
        { id: 'p-solto-b', name: 'Abacaxi', sortOrder: 0 },
      ]);

      await h.service.reorder(user as never, {
        categoryId: null,
        productIds: ['p-solto-a', 'p-solto-b'],
      });

      // Não existe `/categories/null`: é por isso que a categoria viaja no
      // corpo. Sem id, não há categoria para validar.
      expect(h.categoryFindFirst).not.toHaveBeenCalled();
      expect(h.updateMany).toHaveBeenNthCalledWith(1, {
        where: { id: 'p-solto-a', ...scope, categoryId: null },
        data: { sortOrder: 0 },
      });
    });
  });
});

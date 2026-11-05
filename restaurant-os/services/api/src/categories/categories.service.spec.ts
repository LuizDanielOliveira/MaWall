import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { CategoriesService } from './categories.service';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

describe('CategoriesService menu rules', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  it('filters categories by status and search', async () => {
    const findMany = jest.fn().mockResolvedValue([]);
    const service = new CategoriesService(
      {
        category: {
          findMany,
        },
      } as never,
      {
        emitToBranch: jest.fn(),
      } as never,
    );

    await service.findAll(user as never, {
      isActive: false,
      search: 'beb',
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          isActive: false,
          name: {
            contains: 'beb',
            mode: 'insensitive',
          },
        },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      }),
    );
  });

  it('emits category and menu events after creation', async () => {
    const category = {
      id: 'category-1',
      name: 'Bebidas',
      sortOrder: 2,
      isActive: true,
    };
    const realtime = {
      emitToBranch: jest.fn(),
    };
    const tx = {
      category: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue(category),
      },
    };
    const service = new CategoriesService(
      {
        ...tx,
        $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
      } as never,
      realtime as never,
    );

    await service.create(user as never, {
      name: ' Bebidas ',
      sortOrder: 2,
    });

    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
      'category.created',
      { category },
    );
    expect(realtime.emitToBranch).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
      'menu.updated',
      expect.objectContaining({ entity: 'category' }),
    );
  });

  /**
   * A mesma lista, vista por outra rota, tem de sair na mesma ordem. Enquanto
   * esta consulta ordenava por nome e o cardápio público por `sortOrder`, a
   * mesma pergunta tinha duas respostas.
   */
  it('lista os produtos da categoria na ordem da vitrine, não por nome', async () => {
    const findFirst = jest
      .fn()
      .mockResolvedValue({ id: 'category-1', products: [] });
    const service = new CategoriesService(
      { category: { findFirst } } as never,
      { emitToBranch: jest.fn() } as never,
    );

    await service.findOne(user as never, 'category-1');

    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          products: expect.objectContaining({
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          }) as unknown,
        },
      }),
    );
  });
  /**
   * EM QUAIS LOJAS (05/11/2026). Mudar as lojas de uma categoria muda o que cada
   * loja vende: e decisao de quem gerencia a filial. Renomear nao e.
   */
  describe('em quais lojas', () => {
    function servicoComLojas(links: string[], mainStoreHidden = false) {
      const tx = {
        category: {
          update: jest.fn().mockResolvedValue({ id: 'category-1' }),
          create: jest.fn().mockResolvedValue({ id: 'category-1' }),
        },
        categoryBrand: {
          deleteMany: jest.fn().mockResolvedValue({ count: links.length }),
          createMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      };
      const prisma = {
        category: {
          ...tx.category,
          findMany: jest.fn().mockResolvedValue([]),
          findFirst: jest
            .fn()
            .mockImplementation(({ where }: { where: { id?: string } }) =>
              Promise.resolve(
                where.id === 'category-1'
                  ? {
                      id: 'category-1',
                      branchId: user.branchId,
                      name: 'Pizzas',
                      mainStoreHidden,
                    }
                  : null,
              ),
            ),
        },
        categoryBrand: {
          ...tx.categoryBrand,
          findMany: jest
            .fn()
            .mockResolvedValue(links.map((brandId) => ({ brandId }))),
          count: jest.fn().mockResolvedValue(0),
        },
        brand: {
          count: jest
            .fn()
            .mockImplementation(
              ({ where }: { where: { id: { in: string[] } } }) =>
                Promise.resolve(where.id.in.length),
            ),
        },
        $transaction: (run: (client: typeof tx) => Promise<unknown>) => run(tx),
      };
      const service = new CategoriesService(
        prisma as never,
        { emitToBranch: jest.fn() } as never,
      );
      return { service, tx, prisma };
    }

    it('criar dentro de uma marca sem gerenciar a filial e recusado', async () => {
      const { service, prisma } = servicoComLojas([]);
      // A filial tem duas marcas; mandar so uma e uma escolha de loja.
      prisma.brand.count.mockResolvedValue(2);
      await expect(
        service.create(user as never, { name: 'Doces', brandIds: ['marca-1'] }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('todas as marcas e a principal e o padrao antigo: passa sem a permissao', async () => {
      const { service, prisma, tx } = servicoComLojas([]);
      prisma.brand.count.mockResolvedValue(2);
      await service.create(user as never, {
        name: 'Doces',
        brandIds: ['marca-1', 'marca-2'],
      });
      expect(tx.categoryBrand.createMany).toHaveBeenCalledTimes(1);
    });

    it('tirar da principal sem nenhuma marca deixaria a categoria sem loja', async () => {
      const { service } = servicoComLojas([]);
      await expect(
        service.create(
          user as never,
          { name: 'Doces', brandIds: [], mainStoreHidden: true },
          { canChooseStores: true },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('renomear reenviando as mesmas lojas nao exige gerenciar a filial', async () => {
      const { service, tx } = servicoComLojas(['marca-1']);
      await service.update(user as never, 'category-1', {
        name: 'Pizzas salgadas',
        brandIds: ['marca-1'],
        mainStoreHidden: false,
      });
      expect(tx.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ name: 'Pizzas salgadas' }) as unknown,
        }),
      );
      expect(tx.categoryBrand.deleteMany).not.toHaveBeenCalled();
    });

    it('esconder da principal exige gerenciar a filial', async () => {
      const { service } = servicoComLojas(['marca-1']);
      await expect(
        service.update(user as never, 'category-1', {
          brandIds: ['marca-1'],
          mainStoreHidden: true,
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('com a permissao, trocar as marcas regrava os vinculos e a principal', async () => {
      const { service, tx } = servicoComLojas(['marca-1']);
      await service.update(
        user as never,
        'category-1',
        { brandIds: ['marca-2'], mainStoreHidden: true },
        { canChooseStores: true },
      );
      expect(tx.categoryBrand.deleteMany).toHaveBeenCalledTimes(1);
      expect(tx.categoryBrand.createMany).toHaveBeenCalledWith({
        data: [
          {
            tenantId: user.tenantId,
            branchId: user.branchId,
            categoryId: 'category-1',
            brandId: 'marca-2',
          },
        ],
      });
      expect(tx.category.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ mainStoreHidden: true }) as unknown,
        }),
      );
    });

    it('esconder da principal e tirar a ultima marca e recusado', async () => {
      const { service } = servicoComLojas(['marca-1']);
      await expect(
        service.update(
          user as never,
          'category-1',
          { brandIds: [], mainStoreHidden: true },
          { canChooseStores: true },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});

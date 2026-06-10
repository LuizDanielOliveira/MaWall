import { CategoriesService } from './categories.service';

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
    const service = new CategoriesService(
      {
        category: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue(category),
        },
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
});

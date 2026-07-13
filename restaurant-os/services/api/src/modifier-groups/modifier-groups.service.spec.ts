import { ModifierGroupsService } from './modifier-groups.service';

describe('ModifierGroupsService', () => {
  const user = {
    sub: 'user-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
  };

  function createService(prisma: Record<string, unknown>) {
    return new ModifierGroupsService(
      prisma as never,
      { create: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
    );
  }

  it('rejects a required group without a minimum selection', async () => {
    const service = createService({});

    await expect(
      service.create(user as never, {
        name: 'Ponto da carne',
        minSelected: 0,
        maxSelected: 1,
        isRequired: true,
      }),
    ).rejects.toThrow('Grupo obrigatório');
  });

  it('rejects a maximum lower than the minimum', async () => {
    const service = createService({});

    await expect(
      service.create(user as never, {
        name: 'Acompanhamentos',
        minSelected: 2,
        maxSelected: 1,
      }),
    ).rejects.toThrow('máximo de escolhas');
  });

  it('creates an active modifier group with audit metadata', async () => {
    const created = {
      id: 'group-1',
      tenantId: user.tenantId,
      branchId: user.branchId,
      name: 'Adicionais',
      description: null,
      minSelected: 0,
      maxSelected: 3,
      isRequired: false,
      isActive: true,
      sortOrder: 2,
    };
    const prisma = {
      modifierGroup: {
        findFirst: jest
          .fn()
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce({
            ...created,
            modifiers: [],
            products: [],
            _count: { modifiers: 0, products: 0 },
          }),
        create: jest.fn().mockResolvedValue(created),
      },
    };
    const service = createService(prisma);

    const result = await service.create(user as never, {
      name: ' Adicionais ',
      minSelected: 0,
      maxSelected: 3,
      sortOrder: 2,
    });

    expect(result.name).toBe('Adicionais');
    expect(prisma.modifierGroup.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          name: 'Adicionais',
          isActive: true,
        }) as unknown,
      }),
    );
  });
});

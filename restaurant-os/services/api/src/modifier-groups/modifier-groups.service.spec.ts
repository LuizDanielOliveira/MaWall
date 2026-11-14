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

  it('does not permit a size multiplier in an ordinary group', async () => {
    const create = jest.fn();
    const prisma = {
      modifierGroup: {
        findFirst: jest.fn().mockResolvedValue({ builderRole: 'STANDARD' }),
      },
      modifier: { create },
    };
    await expect(
      createService(prisma).createModifier(user as never, 'group-1', {
        name: 'G',
        priceMultiplierBps: 16000,
      }),
    ).rejects.toThrow('opções de tamanho');
    expect(create).not.toHaveBeenCalled();
    expect(prisma.modifierGroup.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'group-1',
          tenantId: user.tenantId,
          branchId: user.branchId,
        },
      }),
    );
  });

  it('rejects a multiplier update when the scoped group cannot be found', async () => {
    const update = jest.fn();
    const prisma = {
      modifier: {
        findFirst: jest.fn().mockResolvedValue({ id: 'option-1' }),
        update,
      },
      modifierGroup: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    await expect(
      createService(prisma).updateModifier(
        user as never,
        'group-1',
        'option-1',
        { priceMultiplierBps: 16000 },
      ),
    ).rejects.toThrow('não encontrado');
    expect(update).not.toHaveBeenCalled();
    expect(prisma.modifier.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'option-1',
        modifierGroupId: 'group-1',
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
    });
  });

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

  /**
   * O cardapio do anota.ai da Dom Vitorio (14/11/2026) repete "Deseja
   * Adicionar Borda?" em cada pizza de cada combo. A trava de nome unico
   * obrigava a inventar sufixos que vazaram para a comanda de outro combo.
   */
  it('aceita dois grupos com o mesmo nome, como no cardapio do parceiro', async () => {
    const created = {
      id: 'group-2',
      tenantId: user.tenantId,
      branchId: user.branchId,
      name: 'Deseja Adicionar Borda?',
      description: null,
      minSelected: 1,
      maxSelected: 1,
      isRequired: true,
      isActive: true,
      sortOrder: 0,
    };
    const prisma = {
      modifierGroup: {
        findFirst: jest.fn().mockResolvedValueOnce({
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
      name: 'Deseja Adicionar Borda?',
      minSelected: 1,
      maxSelected: 1,
      isRequired: true,
    });

    expect(result.name).toBe('Deseja Adicionar Borda?');
    expect(prisma.modifierGroup.findFirst).toHaveBeenCalledTimes(1);
    const [[lookup]] = prisma.modifierGroup.findFirst.mock.calls as Array<
      [{ where: Record<string, unknown> }]
    >;
    expect(lookup.where).not.toHaveProperty('name');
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
        findFirst: jest.fn().mockResolvedValueOnce({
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

/**
 * O "86" DO COMPLEMENTO ATRAVESSA A PORTA (03/09/2026).
 *
 * DEFEITO REAL: pausar "Adicionar bacon" na tela mudava so o cardapio daqui.
 * No iFood o complemento seguia vendavel dentro de todos os lanches que o
 * carregam — o pedido entrava com um adicional que a cozinha nao tem. A
 * homologacao do modulo Catalogo nomeia os dois criterios que fecham isto
 * (PATCH /options/status e /options/price); aqui prendemos o GATILHO: salvar a
 * opcao escreve o comando no diario e escoa depois.
 */
describe('ModifierGroupsService.updateModifier — propagacao ao canal', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
  const current = {
    id: 'mod-1',
    modifierGroupId: 'grupo-1',
    name: 'Adicionar bacon',
    description: null,
    priceCents: 350,
    isActive: true,
    sortOrder: 0,
  };

  function build() {
    let saved = { ...current };
    let committed = false;
    const tx = {
      modifier: {
        updateMany: jest.fn((args: { data: Partial<typeof current> }) => {
          saved = { ...saved, ...args.data };
          return Promise.resolve({ count: 1 });
        }),
        findFirstOrThrow: jest.fn(() => Promise.resolve(saved)),
      },
    };
    const prisma = {
      modifier: { findFirst: jest.fn().mockResolvedValue(current) },
      $transaction: async (run: (db: typeof tx) => Promise<unknown>) => {
        try {
          const result = await run(tx);
          committed = true;
          return result;
        } catch (error) {
          saved = { ...current };
          throw error;
        }
      },
    };
    const channelAvailability = {
      propagateOption: jest.fn().mockResolvedValue({
        enqueued: 1,
        outcomes: [{ connectionId: 'conn-1', decision: 'ENQUEUED' }],
      }),
      propagateOptionPrice: jest.fn().mockResolvedValue({
        enqueued: 1,
        outcomes: [{ connectionId: 'conn-1', decision: 'ENQUEUED' }],
      }),
      drainNow: jest.fn(),
    };
    const service = new ModifierGroupsService(
      prisma as never,
      { create: jest.fn(), createWithin: jest.fn() } as never,
      { emitToBranch: jest.fn() } as never,
      channelAvailability as never,
    );
    return {
      service,
      prisma,
      tx,
      channelAvailability,
      state: () => ({ saved, committed }),
    };
  }

  it('failure in option price enqueue rolls back state and does not drain status early', async () => {
    const h = build();
    h.channelAvailability.propagateOptionPrice.mockRejectedValueOnce(
      new Error('enqueue failed'),
    );
    await expect(
      h.service.updateModifier(user as never, 'grupo-1', 'mod-1', {
        priceCents: 450,
        isActive: false,
      }),
    ).rejects.toThrow('enqueue failed');
    expect(h.state()).toEqual({ saved: current, committed: false });
    expect(h.channelAvailability.drainNow).not.toHaveBeenCalled();
  });

  it('optimistic conflict stops option command creation', async () => {
    const h = build();
    h.tx.modifier.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(
      h.service.updateModifier(user as never, 'grupo-1', 'mod-1', {
        priceCents: 450,
      }),
    ).rejects.toThrow('complemento mudou');
    expect(h.channelAvailability.propagateOptionPrice).not.toHaveBeenCalled();
    expect(h.channelAvailability.drainNow).not.toHaveBeenCalled();
  });

  it('pausar a opcao propaga a indisponibilidade e escoa na hora', async () => {
    const h = build();

    await h.service.updateModifier(user as never, 'grupo-1', 'mod-1', {
      isActive: false,
    });

    expect(h.channelAvailability.propagateOption).toHaveBeenCalledWith(
      h.tx,
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      { optionId: 'mod-1', modifierGroupId: 'grupo-1' },
      false,
      expect.objectContaining({ actorId: 'user-1', requestedBy: 'cardapio' }),
    );
    // Sem o escoamento imediato a virada esperaria a varredura de 5 s — a
    // homologacao do catalogo cobra reflexo em ate 2 s.
    expect(h.channelAvailability.drainNow).toHaveBeenCalled();
    expect(h.state().committed).toBe(true);
  });

  it('preco novo do complemento propaga o preco', async () => {
    const h = build();

    await h.service.updateModifier(user as never, 'grupo-1', 'mod-1', {
      priceCents: 450,
    });

    expect(h.channelAvailability.propagateOptionPrice).toHaveBeenCalledWith(
      h.tx,
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      { optionId: 'mod-1', modifierGroupId: 'grupo-1' },
      450,
      expect.objectContaining({ requestedBy: 'cardapio' }),
    );
  });

  it('salvar SEM mudar disponibilidade nem preco nao gasta cota do parceiro', async () => {
    const h = build();

    await h.service.updateModifier(user as never, 'grupo-1', 'mod-1', {
      description: 'fatia dupla',
    });

    expect(h.channelAvailability.propagateOption).not.toHaveBeenCalled();
    expect(h.channelAvailability.propagateOptionPrice).not.toHaveBeenCalled();
    expect(h.channelAvailability.drainNow).not.toHaveBeenCalled();
  });

  it('reescrever o MESMO valor tambem nao propaga', async () => {
    const h = build();

    await h.service.updateModifier(user as never, 'grupo-1', 'mod-1', {
      isActive: true,
      priceCents: 350,
    });

    expect(h.channelAvailability.propagateOption).not.toHaveBeenCalled();
    expect(h.channelAvailability.propagateOptionPrice).not.toHaveBeenCalled();
  });
});

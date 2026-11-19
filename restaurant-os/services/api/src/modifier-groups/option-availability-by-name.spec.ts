import { ModifierGroupsService } from './modifier-groups.service';
import {
  foldOptionName,
  groupsInSameMenu,
} from './option-availability-by-name';

/**
 * "ESGOTAR EM TODO LUGAR" (Loja publica 2.0, 17/11/2026): toda opcao com o
 * mesmo nome, nos grupos do mesmo cardapio da filial, numa transacao, com
 * auditoria e comando ao canal por opcao que mudou.
 */

describe('foldOptionName', () => {
  it('ignora acento, caixa e espacos sobrando; nao confunde nomes diferentes', () => {
    expect(foldOptionName('  Muçarela ')).toBe(foldOptionName('MUCARELA'));
    expect(foldOptionName('Calabresa  Acebolada')).toBe(
      foldOptionName('calabresa acebolada'),
    );
    expect(foldOptionName('Calabresa')).not.toBe(
      foldOptionName('Calabresa acebolada'),
    );
  });
});

describe('groupsInSameMenu', () => {
  const groupIds = ['g-casa', 'g-casa-2', 'g-dom', 'g-solto'];
  const links = [
    { productId: 'p-casa', modifierGroupId: 'g-casa' },
    { productId: 'p-casa-2', modifierGroupId: 'g-casa-2' },
    { productId: 'p-dom', modifierGroupId: 'g-dom' },
  ];

  it('sem marca separada, todos os grupos da filial', () => {
    expect(
      groupsInSameMenu({
        originGroupId: 'g-dom',
        groupIds,
        links,
        separatedBrandsOfProduct: new Map(),
      }),
    ).toEqual(groupIds);
  });

  it('com marca separada, o gesto na marca so alcanca a marca', () => {
    const separatedBrandsOfProduct = new Map([['p-dom', ['dom']]]);
    expect(
      groupsInSameMenu({
        originGroupId: 'g-dom',
        groupIds,
        links,
        separatedBrandsOfProduct,
      }),
    ).toEqual(['g-dom']);
    // E o gesto no cardapio compartilhado nao toca a copia da marca; o grupo
    // sem produto e do compartilhado.
    expect(
      groupsInSameMenu({
        originGroupId: 'g-casa',
        groupIds,
        links,
        separatedBrandsOfProduct,
      }),
    ).toEqual(['g-casa', 'g-casa-2', 'g-solto']);
  });

  it('grupo usado pelos dois lados e alcancado de qualquer um', () => {
    expect(
      groupsInSameMenu({
        originGroupId: 'g-dom',
        groupIds: ['g-dom', 'g-misto', 'g-casa'],
        links: [
          { productId: 'p-dom', modifierGroupId: 'g-dom' },
          { productId: 'p-dom', modifierGroupId: 'g-misto' },
          { productId: 'p-casa', modifierGroupId: 'g-misto' },
          { productId: 'p-casa', modifierGroupId: 'g-casa' },
        ],
        separatedBrandsOfProduct: new Map([['p-dom', ['dom']]]),
      }),
    ).toEqual(['g-dom', 'g-misto']);
  });
});

describe('ModifierGroupsService.setAvailabilityByName', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };

  function montar(
    options: Array<{
      id: string;
      name: string;
      isActive: boolean;
      modifierGroupId: string;
    }>,
    claimedCount?: number,
  ) {
    const tx = {
      modifier: {
        updateMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
          Promise.resolve({ count: claimedCount ?? args.where.id.in.length }),
        ),
        findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
          Promise.resolve(
            args.where.id.in.map((id) => ({ id, isActive: false })),
          ),
        ),
      },
    };
    const prisma = {
      modifierGroup: {
        findFirst: jest.fn().mockResolvedValue({ id: 'g1' }),
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'g1' }, { id: 'g2' }, { id: 'g3' }]),
      },
      brand: { findMany: jest.fn().mockResolvedValue([]) },
      modifier: { findMany: jest.fn().mockResolvedValue(options) },
      $transaction: jest.fn((fn: (client: typeof tx) => unknown) => fn(tx)),
    };
    const audit = { createWithin: jest.fn().mockResolvedValue(undefined) };
    const realtime = { emitToBranch: jest.fn() };
    const channel = {
      propagateOption: jest.fn().mockResolvedValue({ enqueued: 1 }),
      drainNow: jest.fn(),
    };
    const service = new ModifierGroupsService(
      prisma as never,
      audit as never,
      realtime as never,
      channel as never,
    );
    return { service, prisma, tx, audit, realtime, channel };
  }

  const opcoes = [
    { id: 'o1', name: 'Calabresa', isActive: true, modifierGroupId: 'g1' },
    { id: 'o2', name: 'CALABRESA ', isActive: true, modifierGroupId: 'g2' },
    { id: 'o3', name: 'calabresa', isActive: false, modifierGroupId: 'g3' },
    { id: 'o4', name: 'Calabresa acebolada', isActive: true, modifierGroupId: 'g1' },
    { id: 'o5', name: 'Muçarela', isActive: true, modifierGroupId: 'g2' },
  ];

  it('esgota toda opcao com o nome, numa transacao, e conta so as que mudaram', async () => {
    const s = montar(opcoes);
    const result = await s.service.setAvailabilityByName(user as never, {
      name: 'calabresa',
      isActive: false,
      groupId: 'g1',
    });
    expect(result).toEqual({
      name: 'calabresa',
      isActive: false,
      matched: 3,
      changed: 2,
      groups: 3,
    });
    expect(s.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(s.tx.modifier.updateMany).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        id: { in: ['o1', 'o2'] },
        isActive: true,
      },
      data: { isActive: false },
    });
    // Uma linha de auditoria e um comando ao canal POR opcao que mudou.
    expect(s.audit.createWithin).toHaveBeenCalledTimes(2);
    expect(s.audit.createWithin).toHaveBeenCalledWith(
      s.tx,
      expect.objectContaining({
        action: 'modifier.availability_everywhere',
        entity: 'Modifier',
        entityId: 'o1',
        before: { isActive: true },
      }),
    );
    expect(s.channel.propagateOption).toHaveBeenCalledTimes(2);
    expect(s.channel.propagateOption).toHaveBeenCalledWith(
      s.tx,
      { tenantId: 'tenant-1', branchId: 'branch-1' },
      { optionId: 'o2', modifierGroupId: 'g2' },
      false,
      expect.objectContaining({ requestedBy: 'cardapio' }),
    );
    // O escoamento e depois da transacao.
    expect(s.channel.drainNow).toHaveBeenCalledTimes(2);
    // Toda consulta fica na filial.
    expect(s.prisma.modifier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          modifierGroupId: { in: ['g1', 'g2', 'g3'] },
        },
      }),
    );
  });

  it('acento e caixa nao importam: "mucarela" alcanca "Muçarela"', async () => {
    const s = montar(opcoes);
    const result = await s.service.setAvailabilityByName(user as never, {
      name: 'MUCARELA',
      isActive: false,
      groupId: 'g2',
    });
    expect(result.changed).toBe(1);
  });

  it('nada a mudar: nao escreve, nao audita, nao gasta cota do canal', async () => {
    const s = montar(opcoes);
    const result = await s.service.setAvailabilityByName(user as never, {
      name: 'Calabresa acebolada',
      isActive: true,
      groupId: 'g1',
    });
    expect(result.changed).toBe(0);
    expect(s.tx.modifier.updateMany).not.toHaveBeenCalled();
    expect(s.audit.createWithin).not.toHaveBeenCalled();
    expect(s.channel.propagateOption).not.toHaveBeenCalled();
  });

  it('corrida: se alguma opcao mudou no meio, a transacao inteira desiste', async () => {
    const s = montar(opcoes, 1);
    await expect(
      s.service.setAvailabilityByName(user as never, {
        name: 'Calabresa',
        isActive: false,
        groupId: 'g1',
      }),
    ).rejects.toThrow('mudou enquanto');
    expect(s.channel.drainNow).not.toHaveBeenCalled();
  });

  it('nome que nao existe no cardapio e grupo de outra filial sao 404', async () => {
    const s = montar(opcoes);
    await expect(
      s.service.setAvailabilityByName(user as never, {
        name: 'Portuguesa',
        isActive: false,
        groupId: 'g1',
      }),
    ).rejects.toThrow('Nenhuma opção');
    s.prisma.modifierGroup.findFirst.mockResolvedValueOnce(null);
    await expect(
      s.service.setAvailabilityByName(user as never, {
        name: 'Calabresa',
        isActive: false,
        groupId: 'de-outra-filial',
      }),
    ).rejects.toThrow('Grupo não encontrado');
    expect(s.prisma.modifierGroup.findFirst).toHaveBeenLastCalledWith({
      where: {
        id: 'de-outra-filial',
        tenantId: 'tenant-1',
        branchId: 'branch-1',
      },
      select: { id: true },
    });
  });

  it('com marca separada, so os grupos do cardapio de onde o gesto partiu', async () => {
    const s = montar(opcoes);
    s.prisma.brand.findMany.mockResolvedValueOnce([{ id: 'dom' }]);
    Object.assign(s.prisma, {
      categoryBrand: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ categoryId: 'cat-dom', brandId: 'dom' }]),
      },
      product: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'p-dom', categoryId: 'cat-dom' }]),
      },
      productModifierGroup: {
        findMany: jest.fn().mockResolvedValue([
          { productId: 'p-casa', modifierGroupId: 'g1' },
          { productId: 'p-casa', modifierGroupId: 'g2' },
          { productId: 'p-dom', modifierGroupId: 'g3' },
        ]),
      },
    });
    await s.service.setAvailabilityByName(user as never, {
      name: 'Calabresa',
      isActive: false,
      groupId: 'g1',
    });
    expect(s.prisma.modifier.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          modifierGroupId: { in: ['g1', 'g2'] },
        }) as unknown,
      }),
    );
  });
});

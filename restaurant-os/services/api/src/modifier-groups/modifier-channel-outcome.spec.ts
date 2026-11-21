import { BadRequestException, ConflictException } from '@nestjs/common';
import { ChannelAvailabilityService } from '../integrations/channel-availability.service';
import { ModifierGroupsService } from './modifier-groups.service';

/**
 * APP DO DONO, onda S3: o PATCH do sabor/complemento diz para onde foi a troca
 * e aceita o "Desfazer" seguro do preco.
 *
 * Propagacao REAL (`ChannelAvailabilityService`) sobre um banco de mentira,
 * pelo mesmo motivo do spec do produto: o desfecho tem de sair da regra, nao
 * de um duble que devolve a resposta esperada.
 */

const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
const GROUP_ID = 'grupo-sabores';
const OPTION_ID = 'sabor-calabresa';

type Connection = {
  id: string;
  provider: string;
  displayName: string;
  brandId: string | null;
};
const IFOOD: Connection = {
  id: 'conn-ifood-interno',
  provider: 'ifood',
  displayName: 'iFood Dom Vitório',
  brandId: 'brand-dom',
};
const NINETY_NINE: Connection = {
  id: 'conn-99-interno',
  provider: 'ninetynine-food',
  displayName: '99Food Dom Vitório',
  brandId: 'brand-dom',
};

const previousWrites = process.env.INTEGRATION_WRITES_ENABLED;
beforeEach(() => {
  process.env.INTEGRATION_WRITES_ENABLED = 'true';
});
afterAll(() => {
  if (previousWrites === undefined)
    delete process.env.INTEGRATION_WRITES_ENABLED;
  else process.env.INTEGRATION_WRITES_ENABLED = previousWrites;
});

function harness(
  options: {
    priceCents?: number;
    isActive?: boolean;
    connections?: Connection[];
    /** Conexoes cujo produto foi vinculado A MAO (nao publicado por nos). */
    manualMapping?: string[];
    claimCount?: number;
    freshPriceCents?: number;
  } = {},
) {
  const current = {
    id: OPTION_ID,
    modifierGroupId: GROUP_ID,
    tenantId: user.tenantId,
    branchId: user.branchId,
    name: 'Calabresa',
    description: null,
    priceCents: options.priceCents ?? 4000,
    isActive: options.isActive ?? true,
    sortOrder: 0,
    updatedAt: new Date('2026-11-20T12:00:00.000Z'),
  };
  let saved = { ...current };
  const connections = options.connections ?? [];
  const connectionFindMany = jest.fn(
    (args: { where: { id: { in: string[] } } }) =>
      Promise.resolve(
        connections.filter((row) => args.where.id.in.includes(row.id)),
      ),
  );
  const tx = {
    modifier: {
      updateMany: jest.fn((args: { data: Partial<typeof current> }) => {
        if ((options.claimCount ?? 1) === 1) saved = { ...saved, ...args.data };
        return Promise.resolve({ count: options.claimCount ?? 1 });
      }),
      findFirstOrThrow: jest.fn(() => Promise.resolve(saved)),
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.freshPriceCents === undefined
            ? null
            : { priceCents: options.freshPriceCents },
        ),
    },
    productModifierGroup: {
      findMany: jest.fn().mockResolvedValue([{ productId: 'pizza-1' }]),
    },
    $queryRaw: jest.fn(() =>
      Promise.resolve(connections.map((row) => ({ id: row.id }))),
    ),
    integrationMapping: {
      findMany: jest.fn(() =>
        Promise.resolve(
          connections.map((row) => ({
            connectionId: row.id,
            externalId: options.manualMapping?.includes(row.id)
              ? 'codigo-do-parceiro'
              : 'pizza-1',
            localEntityId: 'pizza-1',
            executionRevision: 1,
            connection: {
              config: {},
              provider: row.provider,
              adapterVersion: 1,
              executionRevision: 1,
            },
          })),
        ),
      ),
    },
    providerCommandJournal: {
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      upsert: jest.fn().mockResolvedValue({}),
    },
    integrationConnection: { findMany: connectionFindMany },
  };
  const prisma = {
    modifier: { findFirst: jest.fn().mockResolvedValue(current) },
    $transaction: (run: (db: typeof tx) => Promise<unknown>) => run(tx),
  };
  const service = new ModifierGroupsService(
    prisma as never,
    { create: jest.fn(), createWithin: jest.fn() } as never,
    { emitToBranch: jest.fn() } as never,
    new ChannelAvailabilityService(prisma as never),
  );
  return { service, prisma, tx, connectionFindMany };
}

describe('PATCH /modifier-groups/:id/modifiers/:modifierId devolve `channels`', () => {
  it('preco do sabor no iFood: PRICE / SENT, com nome e marca e sem o id interno', async () => {
    const h = harness({ connections: [IFOOD] });

    const result = await h.service.updateModifier(
      user as never,
      GROUP_ID,
      OPTION_ID,
      { priceCents: 4500 },
    );

    expect(result).toEqual(
      expect.objectContaining({ id: OPTION_ID, priceCents: 4500 }),
    );
    expect(result.channels).toEqual([
      {
        provider: 'ifood',
        displayName: 'iFood Dom Vitório',
        brandId: 'brand-dom',
        change: 'PRICE',
        decision: 'SENT',
      },
    ]);
    expect(h.tx.providerCommandJournal.upsert).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result.channels)).not.toContain(IFOOD.id);
  });

  it('pausar o sabor: AVAILABILITY / SENT no iFood e NOT_SUPPORTED na 99Food', async () => {
    const h = harness({ connections: [IFOOD, NINETY_NINE] });

    const result = await h.service.updateModifier(
      user as never,
      GROUP_ID,
      OPTION_ID,
      { isActive: false },
    );

    expect(
      result.channels.map((channel) => [
        channel.displayName,
        channel.change,
        channel.decision,
      ]),
    ).toEqual([
      ['iFood Dom Vitório', 'AVAILABILITY', 'SENT'],
      ['99Food Dom Vitório', 'AVAILABILITY', 'NOT_SUPPORTED'],
    ]);
  });

  it('produto do grupo vinculado a mao: a propagacao do complemento nao da desfecho, entao []', async () => {
    const h = harness({ connections: [IFOOD], manualMapping: [IFOOD.id] });

    const result = await h.service.updateModifier(
      user as never,
      GROUP_ID,
      OPTION_ID,
      { priceCents: 4500 },
    );

    expect(result.channels).toEqual([]);
    expect(h.connectionFindMany).not.toHaveBeenCalled();
  });

  it('sem conexao, escritas desligadas ou nada mudou: [] sem ler conexoes', async () => {
    const semConexao = harness({ connections: [] });
    await expect(
      semConexao.service.updateModifier(user as never, GROUP_ID, OPTION_ID, {
        priceCents: 4500,
      }),
    ).resolves.toEqual(expect.objectContaining({ channels: [] }));

    process.env.INTEGRATION_WRITES_ENABLED = 'false';
    const desligadas = harness({ connections: [IFOOD] });
    await expect(
      desligadas.service.updateModifier(user as never, GROUP_ID, OPTION_ID, {
        priceCents: 4500,
      }),
    ).resolves.toEqual(expect.objectContaining({ channels: [] }));
    process.env.INTEGRATION_WRITES_ENABLED = 'true';

    const nadaMudou = harness({ connections: [IFOOD] });
    await expect(
      nadaMudou.service.updateModifier(user as never, GROUP_ID, OPTION_ID, {
        priceCents: 4000,
        isActive: true,
      }),
    ).resolves.toEqual(expect.objectContaining({ channels: [] }));

    for (const h of [semConexao, desligadas, nadaMudou])
      expect(h.connectionFindMany).not.toHaveBeenCalled();
  });
});

describe('Desfazer seguro do sabor: `expectedPriceCents`', () => {
  it('preco atual igual ao esperado: grava', async () => {
    const h = harness({ priceCents: 4500 });

    const result = await h.service.updateModifier(
      user as never,
      GROUP_ID,
      OPTION_ID,
      { priceCents: 4000, expectedPriceCents: 4500 },
    );

    expect(result.priceCents).toBe(4000);
  });

  it('preco atual diferente: 409 PRICE_CHANGED com o preco de agora e nada gravado', async () => {
    const h = harness({ priceCents: 5000, connections: [IFOOD] });

    const error = await h.service
      .updateModifier(user as never, GROUP_ID, OPTION_ID, {
        priceCents: 4000,
        expectedPriceCents: 4500,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual(
      expect.objectContaining({
        code: 'PRICE_CHANGED',
        currentPriceCents: 5000,
      }),
    );
    expect(h.tx.modifier.updateMany).not.toHaveBeenCalled();
    expect(h.tx.providerCommandJournal.upsert).not.toHaveBeenCalled();
  });

  it('sozinho (sem priceCents): 400 com codigo', async () => {
    const h = harness();

    const error = await h.service
      .updateModifier(user as never, GROUP_ID, OPTION_ID, {
        isActive: false,
        expectedPriceCents: 4000,
      })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual(
      expect.objectContaining({ code: 'EXPECTED_PRICE_WITHOUT_PRICE' }),
    );
    expect(h.prisma.modifier.findFirst).not.toHaveBeenCalled();
  });

  it('corrida: o preco mudou entre a leitura e a gravacao -> 409 PRICE_CHANGED com o preco novo', async () => {
    const h = harness({
      priceCents: 4500,
      claimCount: 0,
      freshPriceCents: 5200,
    });

    const error = await h.service
      .updateModifier(user as never, GROUP_ID, OPTION_ID, {
        priceCents: 4000,
        expectedPriceCents: 4500,
      })
      .catch((caught: unknown) => caught);

    expect((error as ConflictException).getResponse()).toEqual(
      expect.objectContaining({
        code: 'PRICE_CHANGED',
        currentPriceCents: 5200,
      }),
    );
    expect(h.tx.modifier.findFirst).toHaveBeenCalledWith({
      where: {
        id: OPTION_ID,
        modifierGroupId: GROUP_ID,
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
      select: { priceCents: true },
    });
  });

  it('ausente: gravacao de sempre, sem releitura', async () => {
    const h = harness({ priceCents: 5000 });

    await h.service.updateModifier(user as never, GROUP_ID, OPTION_ID, {
      priceCents: 4000,
    });

    expect(h.tx.modifier.updateMany).toHaveBeenCalledTimes(1);
    expect(h.tx.modifier.findFirst).not.toHaveBeenCalled();
  });
});

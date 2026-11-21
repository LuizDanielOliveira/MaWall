import { BadRequestException, ConflictException } from '@nestjs/common';
import { ChannelAvailabilityService } from '../integrations/channel-availability.service';
import { ProductsService } from './products.service';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

/**
 * APP DO DONO, onda S3: o PATCH de produto diz para onde foi a troca e aceita
 * um "Desfazer" seguro.
 *
 * A propagacao aqui e a de VERDADE (`ChannelAvailabilityService`), sobre um
 * banco de mentira: o desfecho que a resposta mostra sai da regra real
 * (vinculo publicado por nos, preco proprio do canal, conexao travada), nao de
 * um duble que devolve o que o teste espera. So o "falta liberar producao",
 * que exige o ambiente de producao inteiro configurado, usa duble.
 */

const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };
const PRODUCT_ID = 'prod-1';

type Connection = {
  id: string;
  provider: string;
  displayName: string;
  brandId: string | null;
};

const IFOOD: Connection = {
  id: 'conn-ifood-interno',
  provider: 'ifood',
  displayName: 'iFood Caserita',
  brandId: 'brand-caserita',
};
const NINETY_NINE: Connection = {
  id: 'conn-99-interno',
  provider: 'ninetynine-food',
  displayName: '99Food Caserita',
  brandId: 'brand-caserita',
};

function mappingFor(connection: Connection, externalId = PRODUCT_ID) {
  return {
    connectionId: connection.id,
    externalId,
    localEntityId: PRODUCT_ID,
    executionRevision: 1,
    connection: {
      config: {},
      provider: connection.provider,
      adapterVersion: 1,
      executionRevision: 1,
    },
  };
}

function harness(
  options: {
    current?: Partial<{
      priceCents: number;
      isAvailable: boolean;
      isActive: boolean;
    }>;
    connections?: Connection[];
    mappings?: ReturnType<typeof mappingFor>[];
    priceOverrides?: string[];
    claimCount?: number;
    freshPriceCents?: number;
    /** Troca a propagacao real por um duble (so para o desfecho de producao). */
    channelAvailability?: unknown;
    withoutChannelAvailability?: boolean;
  } = {},
) {
  const current = {
    id: PRODUCT_ID,
    name: 'Calabresa',
    sku: null,
    categoryId: null,
    priceCents: 1000,
    isActive: true,
    isAvailable: true,
    updatedAt: new Date('2026-11-20T12:00:00.000Z'),
    ...options.current,
  };
  const connections = options.connections ?? [];
  const connectionFindMany = jest.fn(
    (args: { where: { id: { in: string[] } } }) =>
      Promise.resolve(
        connections.filter((row) => args.where.id.in.includes(row.id)),
      ),
  );
  const tx = {
    product: {
      updateMany: jest.fn().mockResolvedValue({
        count: options.claimCount ?? 1,
      }),
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.freshPriceCents === undefined
            ? null
            : { priceCents: options.freshPriceCents },
        ),
    },
    $queryRaw: jest.fn(() =>
      Promise.resolve(connections.map((row) => ({ id: row.id }))),
    ),
    integrationMapping: {
      findMany: jest.fn(() => Promise.resolve(options.mappings ?? [])),
    },
    productChannelPrice: {
      findMany: jest.fn(() =>
        Promise.resolve(
          (options.priceOverrides ?? []).map((connectionId) => ({
            connectionId,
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
    product: { findFirst: jest.fn().mockResolvedValue(current) },
    $transaction: (run: (db: typeof tx) => Promise<unknown>) => run(tx),
  };
  const channelAvailability = options.withoutChannelAvailability
    ? undefined
    : (options.channelAvailability ??
      new ChannelAvailabilityService(prisma as never));
  const service = new ProductsService(
    prisma as never,
    { emitToBranch: jest.fn() } as never,
    { create: jest.fn() } as never,
    channelAvailability as never,
  );
  // `findOne` relê o produto depois da escrita: o que a rota ja devolvia.
  jest
    .spyOn(service, 'findOne')
    .mockResolvedValue({ id: PRODUCT_ID, name: 'Calabresa' } as never);
  return { service, prisma, tx, connectionFindMany, current };
}

async function conflictOf(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

// Escritas de catalogo LIGADAS por padrao em todo o arquivo (sem config, a
// propagacao le o ambiente); o teste de "desligadas" muda so o seu caso.
const previousWrites = process.env.INTEGRATION_WRITES_ENABLED;
beforeEach(() => {
  process.env.INTEGRATION_WRITES_ENABLED = 'true';
});
afterAll(() => {
  if (previousWrites === undefined)
    delete process.env.INTEGRATION_WRITES_ENABLED;
  else process.env.INTEGRATION_WRITES_ENABLED = previousWrites;
});

describe('PATCH /products/:id devolve `channels` (para onde foi a troca)', () => {
  it('preco novo no iFood publicado por nos: SENT (comando enfileirado), com nome e marca', async () => {
    const h = harness({ connections: [IFOOD], mappings: [mappingFor(IFOOD)] });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result).toEqual({
      id: PRODUCT_ID,
      name: 'Calabresa',
      channels: [
        {
          provider: 'ifood',
          displayName: 'iFood Caserita',
          brandId: 'brand-caserita',
          change: 'PRICE',
          decision: 'SENT',
        },
      ],
    });
    // A propagacao real gravou o comando: SENT nao e decorativo.
    expect(h.tx.providerCommandJournal.upsert).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain(IFOOD.id);
  });

  it('vinculo manual (item nao publicado por nos): NOT_PUBLISHED_BY_US e nenhum comando', async () => {
    const h = harness({
      connections: [IFOOD],
      mappings: [mappingFor(IFOOD, 'codigo-do-parceiro')],
    });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result.channels.map((channel) => channel.decision)).toEqual([
      'NOT_PUBLISHED_BY_US',
    ]);
    expect(h.tx.providerCommandJournal.upsert).not.toHaveBeenCalled();
  });

  it('conexao com preco proprio: CHANNEL_PRICE_OVERRIDES (o iFood segue no preco dele)', async () => {
    const h = harness({
      connections: [IFOOD],
      mappings: [mappingFor(IFOOD)],
      priceOverrides: [IFOOD.id],
    });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result.channels.map((channel) => channel.decision)).toEqual([
      'CHANNEL_PRICE_OVERRIDES',
    ]);
  });

  it('99Food vinculada: NOT_SUPPORTED, para a tela dizer "a 99Food nao recebe"', async () => {
    const h = harness({
      connections: [IFOOD, NINETY_NINE],
      mappings: [mappingFor(IFOOD), mappingFor(NINETY_NINE)],
    });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(
      result.channels.map((channel) => [channel.displayName, channel.decision]),
    ).toEqual([
      ['iFood Caserita', 'SENT'],
      ['99Food Caserita', 'NOT_SUPPORTED'],
    ]);
  });

  it('falta liberar producao: PRODUCTION_GRANT_REQUIRED', async () => {
    const h = harness({
      connections: [IFOOD],
      channelAvailability: {
        propagate: jest.fn(),
        propagatePrice: jest.fn().mockResolvedValue({
          enqueued: 0,
          outcomes: [
            {
              productId: PRODUCT_ID,
              connectionId: IFOOD.id,
              decision: 'PRODUCTION_GRANT_REQUIRED',
              type: 'UPDATE_CATALOG_ITEM_PRICE',
            },
          ],
        }),
        drainNow: jest.fn(),
      },
    });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result.channels).toEqual([
      expect.objectContaining({
        displayName: 'iFood Caserita',
        decision: 'PRODUCTION_GRANT_REQUIRED',
      }),
    ]);
  });

  it('filial sem conexao: [] e nenhuma leitura de conexao', async () => {
    const h = harness({ connections: [] });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result.channels).toEqual([]);
    expect(h.connectionFindMany).not.toHaveBeenCalled();
  });

  it('escritas de catalogo desligadas: [] mesmo com o iFood vinculado', async () => {
    process.env.INTEGRATION_WRITES_ENABLED = 'false';
    const h = harness({ connections: [IFOOD], mappings: [mappingFor(IFOOD)] });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result.channels).toEqual([]);
    expect(h.tx.$queryRaw).not.toHaveBeenCalled();
    expect(h.connectionFindMany).not.toHaveBeenCalled();
  });

  it('nada mudou (mesmo preco, so a descricao): [] e a propagacao nem roda', async () => {
    const h = harness({ connections: [IFOOD], mappings: [mappingFor(IFOOD)] });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1000,
      description: 'Molho, mussarela e calabresa',
    });

    expect(result.channels).toEqual([]);
    expect(h.tx.integrationMapping.findMany).not.toHaveBeenCalled();
    expect(h.connectionFindMany).not.toHaveBeenCalled();
  });

  it('sem a propagacao injetada: [] e a troca local segue', async () => {
    const h = harness({ withoutChannelAvailability: true });

    const result = await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1200,
    });

    expect(result.channels).toEqual([]);
    expect(h.tx.product.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe('PATCH /products/:id/availability devolve `channels`', () => {
  it('pausar no iFood: AVAILABILITY / SENT', async () => {
    const h = harness({ connections: [IFOOD], mappings: [mappingFor(IFOOD)] });

    const result = await h.service.updateAvailability(
      user as never,
      PRODUCT_ID,
      { isAvailable: false },
    );

    expect(result.channels).toEqual([
      {
        provider: 'ifood',
        displayName: 'iFood Caserita',
        brandId: 'brand-caserita',
        change: 'AVAILABILITY',
        decision: 'SENT',
      },
    ]);
  });

  it('99Food nao recebe pausa de item: NOT_SUPPORTED', async () => {
    const h = harness({
      connections: [NINETY_NINE],
      mappings: [mappingFor(NINETY_NINE)],
    });

    const result = await h.service.updateAvailability(
      user as never,
      PRODUCT_ID,
      { isAvailable: false },
    );

    expect(result.channels.map((channel) => channel.decision)).toEqual([
      'NOT_SUPPORTED',
    ]);
  });

  it('pausar o que ja esta pausado: [] (a propagacao roda como antes, mas nada mudou)', async () => {
    const h = harness({
      current: { isAvailable: false },
      connections: [IFOOD],
      mappings: [mappingFor(IFOOD)],
    });

    const result = await h.service.updateAvailability(
      user as never,
      PRODUCT_ID,
      { isAvailable: false },
    );

    expect(result.channels).toEqual([]);
    expect(h.connectionFindMany).not.toHaveBeenCalled();
  });
});

describe('Desfazer seguro: `expectedPriceCents`', () => {
  it('preco atual igual ao esperado: grava o preco novo', async () => {
    const h = harness({ current: { priceCents: 1200 } });

    await h.service.update(user as never, PRODUCT_ID, {
      priceCents: 1000,
      expectedPriceCents: 1200,
    });

    expect(h.tx.product.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ priceCents: 1200 }) as unknown,
        data: expect.objectContaining({ priceCents: 1000 }) as unknown,
      }),
    );
  });

  it('preco atual diferente: 409 PRICE_CHANGED com o preco de agora, sem gravar nem enviar', async () => {
    const h = harness({
      current: { priceCents: 1500 },
      connections: [IFOOD],
      mappings: [mappingFor(IFOOD)],
    });

    const body = await conflictOf(
      h.service.update(user as never, PRODUCT_ID, {
        priceCents: 1000,
        expectedPriceCents: 1200,
      }),
    );

    expect(body).toEqual(
      expect.objectContaining({
        code: 'PRICE_CHANGED',
        currentPriceCents: 1500,
      }),
    );
    expect(h.tx.product.updateMany).not.toHaveBeenCalled();
    expect(h.tx.providerCommandJournal.upsert).not.toHaveBeenCalled();
  });

  it('sozinho (sem priceCents): 400 com codigo, antes de ler o produto', async () => {
    const h = harness();

    const error = await h.service
      .update(user as never, PRODUCT_ID, { expectedPriceCents: 1200 })
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toEqual(
      expect.objectContaining({ code: 'EXPECTED_PRICE_WITHOUT_PRICE' }),
    );
    expect(h.prisma.product.findFirst).not.toHaveBeenCalled();
  });

  it('ausente: a gravacao e a de sempre e nao ha releitura do preco', async () => {
    const h = harness({ current: { priceCents: 1500 } });

    await h.service.update(user as never, PRODUCT_ID, { priceCents: 1000 });

    expect(h.tx.product.updateMany).toHaveBeenCalledTimes(1);
    expect(h.tx.product.findFirst).not.toHaveBeenCalled();
  });

  it('corrida: o preco mudou entre a leitura e a gravacao -> 409 PRICE_CHANGED com o preco novo', async () => {
    const h = harness({
      current: { priceCents: 1200 },
      claimCount: 0,
      freshPriceCents: 1800,
    });

    const body = await conflictOf(
      h.service.update(user as never, PRODUCT_ID, {
        priceCents: 1000,
        expectedPriceCents: 1200,
      }),
    );

    expect(body).toEqual(
      expect.objectContaining({
        code: 'PRICE_CHANGED',
        currentPriceCents: 1800,
      }),
    );
    // A releitura fica no escopo da filial.
    expect(h.tx.product.findFirst).toHaveBeenCalledWith({
      where: {
        id: PRODUCT_ID,
        tenantId: user.tenantId,
        branchId: user.branchId,
      },
      select: { priceCents: true },
    });
  });

  it('corrida em outro campo (preco ainda o esperado): o 409 generico de sempre', async () => {
    const h = harness({
      current: { priceCents: 1200 },
      claimCount: 0,
      freshPriceCents: 1200,
    });

    const body = await conflictOf(
      h.service.update(user as never, PRODUCT_ID, {
        priceCents: 1000,
        expectedPriceCents: 1200,
      }),
    );

    expect(body).not.toEqual(
      expect.objectContaining({ code: 'PRICE_CHANGED' }),
    );
  });
});

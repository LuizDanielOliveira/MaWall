import { PublicOrderPaymentIntent } from '@prisma/client';
import type { CreatePublicOrderDto } from './dto/create-public-order.dto';
import {
  PublicOrderService,
  scheduledOrderRequiresStrictCaptcha,
} from './public-order.service';
import type { ResolvedStore } from './public-store-resolver.service';

/**
 * O AGENDAMENTO PASSOU A SER DA FILIAL (Loja App v5, §2.6 / S-16).
 *
 * Quatro coisas que eram constantes ou nao existiam: a filial pode DESLIGAR o
 * agendamento; o piso de antecedencia e o dela; o slot tem CAPACIDADE (409
 * quando lota); e o mesmo IP nao enche a agenda de dias a frente. Tudo sem
 * banco — o `$transaction` do falso entrega o proprio falso como `tx`.
 */

const STORE: ResolvedStore = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  slug: 'loja',
  name: 'Loja',
  logoUrl: null,
  addressLabel: null,
  contactPhone: null,
  coverUrl: null,
  description: null,
  timezone: 'America/Sao_Paulo',
  currency: 'BRL',
  locale: 'pt-BR',
};

// Segunda-feira 2026-08-10, 18:30 em Sao Paulo (UTC-3).
const SEGUNDA_18H30 = new Date('2026-08-10T21:30:00.000Z');
// A mesma segunda, 20:30 local: dentro da faixa 18:00–23:00.
const SEGUNDA_20H30 = '2026-08-10T23:30:00.000Z';
const JANELA_SEGUNDA = [{ weekday: 1, opensAt: '18:00', closesAt: '23:00' }];

const PRODUTO = {
  id: 'produto-1',
  name: 'Pizza',
  description: null,
  priceCents: 5_000,
  priceFromCents: 5_000,
  imageUrl: null,
  videoUrl: null,
  galleryImageUrls: [],
  available: true,
  prepMinutes: null,
  popularity: null,
  tags: [],
  isNew: false,
  builderKind: 'NONE',
  modifierGroups: [],
};

function pedido(
  patch: Partial<CreatePublicOrderDto> = {},
): CreatePublicOrderDto {
  return {
    clientRequestId: '253f1258-3b43-4a6d-924c-593c59542ea9',
    customerName: 'Cliente',
    customerPhone: '11988887777',
    fulfillment: 'PICKUP',
    paymentIntent: PublicOrderPaymentIntent.CARD_ON_DELIVERY,
    elapsedMs: 31_000,
    items: [{ productId: 'produto-1', quantity: 1 }],
    ...patch,
  };
}

function servico(
  opcoes: {
    schedule?: Record<string, unknown>;
    contagens?: number[];
  } = {},
) {
  const criados: Array<Record<string, unknown>> = [];
  const count = jest.fn<
    Promise<number>,
    [{ where: Record<string, unknown> }]
  >();
  for (const valor of opcoes.contagens ?? [])
    count.mockResolvedValueOnce(valor);
  count.mockResolvedValue(0);

  const prisma: Record<string, unknown> = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({ timezone: STORE.timezone }),
    },
    branchSettings: {
      findFirst: jest.fn().mockResolvedValue({
        publicOrderMaxItems: 30,
        publicOrderMinTotalCents: 0,
        publicOrderMaxTotalCents: 1_000_000,
        publicOrderAcceptsPickup: true,
        publicOrderAcceptsDelivery: false,
        publicOrderHourlyCap: 0,
        publicOrderMaxChangeCents: 10_000,
        publicOrderChangeHourlyCapCents: 0,
        publicOrderHourlyValueCapCents: 0,
        publicOrderOnlinePixMode: 'DISABLED',
        publicOrderPrepayAboveCents: 0,
        publicOrderPaymentFirst: false,
        publicOrderAcceptsCashOnDelivery: true,
        publicOrderAcceptsCardOnDelivery: true,
        publicOrderAcceptsPixOnDelivery: true,
        publicStorePausedUntil: null,
        publicScheduleEnabled: true,
        publicScheduleMinLeadMinutes: 30,
        publicScheduleMaxDays: 7,
        publicScheduleSlotMinutes: 30,
        publicScheduleSlotCapacity: 0,
        ...opcoes.schedule,
      }),
    },
    branchOpeningHours: {
      findMany: jest.fn().mockResolvedValue(JANELA_SEGUNDA),
    },
    branchOpeningException: { findMany: jest.fn().mockResolvedValue([]) },
    shift: { count: jest.fn().mockResolvedValue(0) },
    publicOrderTicket: {
      count,
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCents: 0 } }),
      create: jest
        .fn()
        .mockImplementation((args: { data: Record<string, unknown> }) => {
          criados.push(args.data);
          return {
            ...args.data,
            id: `ticket-${criados.length}`,
            status: 'PENDING_REVIEW',
          };
        }),
      findFirst: jest.fn().mockResolvedValue(null),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
  };
  prisma.$queryRaw = jest.fn().mockResolvedValue([{ locked: true }]);
  prisma.$transaction = jest
    .fn()
    .mockImplementation((cb: (tx: unknown) => unknown) => cb(prisma));

  const service = new PublicOrderService(
    prisma as never,
    {
      build: jest.fn().mockResolvedValue({
        etag: 'etag-1',
        categories: [
          {
            id: 'cat',
            name: 'Cat',
            featured: false,
            note: null,
            items: [PRODUTO],
          },
        ],
      }),
    } as never,
    { emitToBranch: jest.fn() } as never,
    {
      get: jest.fn((key: string) => {
        const values: Record<string, string> = {
          NODE_ENV: 'test',
          PUBLIC_STORE_ENABLED: 'true',
          PUBLIC_STOREFRONT: 'true',
          PUBLIC_PICKUP: 'true',
          DELIVERY_ENABLED: 'true',
          PUBLIC_DELIVERY: 'true',
        };
        return values[key] ?? 'segredo-de-teste';
      }),
    } as never,
    { verifyQuoteToken: jest.fn() } as never,
    { aceitarAutomaticamente: jest.fn().mockResolvedValue(undefined) } as never,
    {
      ticketCreated: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as never,
    {
      reserveTicketPixCharge: jest.fn(),
      issueTicketPixChargeQr: jest.fn(),
    } as never,
    { resolveForOrder: jest.fn() } as never,
  );
  return { service, criados, count, prisma };
}

describe('agendamento por filial (Loja App v5)', () => {
  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick'] });
    jest.setSystemTime(SEGUNDA_18H30);
  });
  afterEach(() => jest.useRealTimers());

  it('com a janela default, o agendamento para daqui a 2 h entra', async () => {
    const { service, criados } = servico();
    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: SEGUNDA_20H30 }),
        '203.0.113.9',
      ),
    ).resolves.toBeDefined();
    expect(criados[0].scheduledFor).toEqual(new Date(SEGUNDA_20H30));
  });

  it('a filial que DESLIGOU o agendamento recusa a data com 400', async () => {
    const { service, criados } = servico({
      schedule: { publicScheduleEnabled: false },
    });
    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: SEGUNDA_20H30 }),
        '203.0.113.9',
      ),
    ).rejects.toMatchObject({ status: 400 });
    expect(criados).toHaveLength(0);
    // Pedido "para agora" continua entrando normalmente.
    await expect(
      service.create(STORE, pedido(), '203.0.113.9'),
    ).resolves.toBeDefined();
  });

  it('o piso de antecedencia e o da filial, nao a constante antiga', async () => {
    // 120 min de antecedencia passam com 30, e nao com 180.
    const { service } = servico({
      schedule: { publicScheduleMinLeadMinutes: 180 },
    });
    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: SEGUNDA_20H30 }),
        '203.0.113.9',
      ),
    ).rejects.toMatchObject({
      status: 400,
      response: expect.objectContaining({
        message: expect.stringContaining('180 min') as unknown,
      }) as unknown,
    });
  });

  it('o slot lotado responde 409 (S-16)', async () => {
    // Ordem das contagens dentro da admissao: [slot ocupado]. Teto por hora e
    // por valor estao em 0 e nao consultam.
    const { service, criados, count } = servico({
      schedule: { publicScheduleSlotCapacity: 2 },
      contagens: [2],
    });
    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: SEGUNDA_20H30 }),
        '203.0.113.9',
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(criados).toHaveLength(0);
    const slotCall = count.mock.calls[0][0];
    expect(slotCall.where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      scheduledFor: {
        gte: new Date('2026-08-10T23:30:00.000Z'),
        lt: new Date('2026-08-11T00:00:00.000Z'),
      },
    });
  });

  it('o mesmo IP nao passa de 3 agendamentos em aberto', async () => {
    // Sem teto de slot a primeira contagem e a do IP.
    const { service, criados, count } = servico({ contagens: [3] });
    await expect(
      service.create(
        STORE,
        pedido({ scheduledFor: SEGUNDA_20H30 }),
        '203.0.113.9',
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(criados).toHaveLength(0);
    const ipCall = count.mock.calls[0][0];
    expect(ipCall.where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      scheduledFor: { not: null },
      sourceIpHash: expect.stringMatching(/^[0-9a-f]{64}$/) as unknown,
    });
  });

  it('pedido para agora nao consulta slot nem IP', async () => {
    const { service, count } = servico({
      schedule: { publicScheduleSlotCapacity: 2 },
    });
    await service.create(STORE, pedido(), '203.0.113.9');
    expect(count).not.toHaveBeenCalled();
  });

  it('o captcha estrito e exigido exatamente quando ha agendamento', () => {
    expect(
      scheduledOrderRequiresStrictCaptcha({ scheduledFor: SEGUNDA_20H30 }),
    ).toBe(true);
    expect(
      scheduledOrderRequiresStrictCaptcha({ scheduledFor: undefined }),
    ).toBe(false);
    expect(scheduledOrderRequiresStrictCaptcha({ scheduledFor: '' })).toBe(
      false,
    );
  });
});

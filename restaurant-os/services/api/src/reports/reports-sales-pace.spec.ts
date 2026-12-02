import 'reflect-metadata';
import {
  BadRequestException,
  RequestMethod,
  ValidationPipe,
} from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { OrderChannel, OrderOrigin, OrderStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import type { PrismaService } from '../database/prisma.service';
import { SalesPaceQueryDto } from './dto/sales-pace-query.dto';
import { ReportsController } from './reports.controller';
import { ReportsService } from './reports.service';

/**
 * O RITMO DA VENDA (`GET /reports/sales-pace`, app do dono, 20/11/2026).
 *
 * O dublê do Prisma aplica de verdade o `where` que o serviço monta (tenant,
 * filial, marca, status e as janelas de `createdAt`, inclusive o OR): um
 * filtro de janela ou de marca errado aparece no número, e não só na forma da
 * consulta. O relógio é fixo e o fuso é o da filial (São Paulo, UTC-3).
 */

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'owner@example.test',
};
const BRAND = '11111111-2222-4333-8444-555555555555';
const OTHER_BRAND = '99999999-2222-4333-8444-555555555555';

type ItemFixture = {
  quantity: number;
  unitPriceCents: number;
  productId: string;
  cancelledAt: Date | null;
  deliveredAt: Date | null;
  product: { name: string; costCents: number };
};

type OrderFixture = {
  tenantId: string;
  branchId: string;
  brandId: string | null;
  brand: { id: string; name: string } | null;
  id: string;
  origin: OrderOrigin;
  channel: OrderChannel;
  status: OrderStatus;
  totalCents: number;
  subtotalCents: number;
  createdAt: Date;
  sentAt: Date | null;
  channelLink: null;
  items: ItemFixture[];
};

type Range = { gte: Date; lt: Date };
type Where = {
  tenantId?: string;
  branchId?: string;
  brandId?: string | null;
  status?: { notIn: OrderStatus[] };
  createdAt?: Range;
  OR?: Where[];
};

/** Hora local de São Paulo (UTC-3, sem horário de verão desde 2019). */
const sp = (local: string) => new Date(`${local}:00.000-03:00`);

let sequence = 0;
function order(
  createdAt: Date,
  totalCents: number,
  overrides: Partial<OrderFixture> = {},
): OrderFixture {
  sequence += 1;
  return {
    tenantId: USER.tenantId,
    branchId: USER.branchId as string,
    brandId: null,
    brand: null,
    id: `o${sequence}`,
    origin: OrderOrigin.IFOOD,
    channel: OrderChannel.DELIVERY,
    status: OrderStatus.DELIVERED,
    totalCents,
    subtotalCents: totalCents,
    createdAt,
    sentAt: null,
    channelLink: null,
    items: [
      {
        quantity: 1,
        unitPriceCents: totalCents,
        productId: 'p1',
        cancelledAt: null,
        deliveredAt: null,
        product: { name: 'Pizza', costCents: 0 },
      },
    ],
    ...overrides,
  };
}

/** Pedido de mesa: o total gravado é zero e o valor está nos itens. */
function mesa(createdAt: Date, items: Array<[number, number, boolean?]>) {
  return order(createdAt, 0, {
    origin: OrderOrigin.INTERNAL,
    channel: OrderChannel.DINE_IN,
    items: items.map(([quantity, unitPriceCents, cancelled]) => ({
      quantity,
      unitPriceCents,
      productId: 'p1',
      cancelledAt: cancelled ? createdAt : null,
      deliveredAt: null,
      product: { name: 'Pizza', costCents: 0 },
    })),
  });
}

function ofBrand(brandId: string, fixture: OrderFixture): OrderFixture {
  return { ...fixture, brandId, brand: { id: brandId, name: brandId } };
}

function inRange(value: Date, range: Range) {
  return value >= range.gte && value < range.lt;
}

function matches(row: OrderFixture, where: Where): boolean {
  if (where.tenantId !== undefined && row.tenantId !== where.tenantId)
    return false;
  if (where.branchId !== undefined && row.branchId !== where.branchId)
    return false;
  if ('brandId' in where && row.brandId !== where.brandId) return false;
  if (where.status && where.status.notIn.includes(row.status)) return false;
  if (where.createdAt && !inRange(row.createdAt, where.createdAt)) return false;
  if (where.OR && !where.OR.some((branch) => matches(row, branch)))
    return false;
  return true;
}

function subject(orders: OrderFixture[], timezone = 'America/Sao_Paulo') {
  const findMany = jest.fn((args: { where: Where }) =>
    Promise.resolve(orders.filter((row) => matches(row, args.where))),
  );
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone,
      }),
    },
    order: { findMany },
  } as unknown as PrismaService;
  return { service: new ReportsService(prisma), findMany };
}

function hourOf(start: string, timeZone = 'America/Sao_Paulo') {
  return Number(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date(start)),
  );
}

const sumBuckets = (buckets: Array<{ revenueCents: number }>) =>
  buckets.reduce((total, bucket) => total + bucket.revenueCents, 0);

/** Sexta, 20/11/2026, 20:30 em São Paulo. O anterior é a sexta 13/11. */
const NOW = sp('2026-11-20T20:30');

function freezeAt(now: Date) {
  jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] });
}

afterEach(() => {
  jest.useRealTimers();
});

describe('ReportsService.salesPace — today', () => {
  const dia = () => [
    // Hoje (20/11).
    order(sp('2026-11-20T18:10'), 5000),
    // Mesa: 2 x 30,00 e um item cancelado que não pode entrar.
    mesa(sp('2026-11-20T19:05'), [
      [2, 3000],
      [1, 9999, true],
    ]),
    order(sp('2026-11-20T19:40'), 7000, { status: OrderStatus.CANCELLED }),
    order(sp('2026-11-20T20:00'), 4000, { status: OrderStatus.DRAFT }),
    order(sp('2026-11-20T20:29'), 1500, {
      origin: OrderOrigin.INTERNAL,
      channel: OrderChannel.TAKEAWAY,
    }),
    // Dia anterior equivalente (sexta 13/11).
    order(sp('2026-11-13T00:30'), 2000), // depois da meia-noite: é do dia 13
    order(sp('2026-11-13T18:20'), 3000),
    order(sp('2026-11-13T20:30'), 1000), // exatamente no corte: entra
    order(sp('2026-11-13T20:31'), 800), // 1 min depois do corte: fica fora
    order(sp('2026-11-13T22:00'), 4000),
    // Fora das duas janelas: 23:50 do dia 12 (02:50Z do dia 13) e a semana do
    // meio.
    order(sp('2026-11-12T23:50'), 99_999),
    order(sp('2026-11-17T12:00'), 99_999),
  ];

  it('soma a mesa pelos itens, tira cancelado e rascunho, e cada venda cai na hora local certa', async () => {
    freezeAt(NOW);
    const { service } = subject(dia());

    const pace = await service.salesPace(USER, { period: 'today' });

    expect(pace.asOf).toBe(NOW.toISOString());
    expect(pace.timeZone).toBe('America/Sao_Paulo');
    expect(pace.period).toBe('today');
    expect(pace.bucket).toBe('hour');
    // 5000 + 6000 (mesa pelos itens, sem o cancelado) + 1500.
    expect(pace.current.totalCents).toBe(12_500);
    expect(pace.current.orders).toBe(3);
    const hora = (h: number) =>
      pace.current.buckets.find((bucket) => hourOf(bucket.start) === h);
    expect(hora(18)).toMatchObject({ revenueCents: 5000, orders: 1 });
    expect(hora(19)).toMatchObject({ revenueCents: 6000, orders: 1 });
    expect(hora(20)).toMatchObject({ revenueCents: 1500, orders: 1 });
    // O balde começa na hora cheia LOCAL (18h em SP = 21h UTC).
    expect(hora(18)?.start).toBe('2026-11-20T21:00:00.000Z');
  });

  it('a curva de hoje vai da primeira venda dos dois dias até a hora de agora; o anterior é o dia inteiro', async () => {
    freezeAt(NOW);
    const { service } = subject(dia());

    const pace = await service.salesPace(USER, { period: 'today' });

    // A primeira venda dos dois dias foi 00:30 do dia 13: começa na 0h.
    expect(pace.current.buckets.map((b) => hourOf(b.start))).toEqual(
      Array.from({ length: 21 }, (_, h) => h),
    );
    expect(pace.current.buckets[0].start).toBe('2026-11-20T03:00:00.000Z');
    expect(pace.previous.buckets).toHaveLength(24);
    expect(pace.previous.buckets[0]).toEqual({
      start: '2026-11-13T03:00:00.000Z',
      revenueCents: 2000,
      orders: 1,
    });
    expect(pace.previous.totalCents).toBe(10_800);
    expect(pace.previous.orders).toBe(5);
  });

  it('o corte "até a mesma hora" é no instante: 20:30 entra, 20:31 fica fora do parcial e dentro do total', async () => {
    freezeAt(NOW);
    const { service } = subject(dia());

    const pace = await service.salesPace(USER, { period: 'today' });

    // 2000 (00:30) + 3000 (18:20) + 1000 (20:30). O de 20:31 está na MESMA
    // hora cheia do corte: um corte por hora cheia o deixaria entrar.
    expect(pace.previous.totalUntilSameTimeCents).toBe(6000);
    expect(pace.previous.ordersUntilSameTime).toBe(3);
    expect(
      pace.previous.totalCents - pace.previous.totalUntilSameTimeCents,
    ).toBe(800 + 4000);
  });

  it('a soma dos baldes é o total, nos dois lados', async () => {
    freezeAt(NOW);
    const { service } = subject(dia());

    const pace = await service.salesPace(USER, { period: 'today' });

    expect(sumBuckets(pace.current.buckets)).toBe(pace.current.totalCents);
    expect(sumBuckets(pace.previous.buckets)).toBe(pace.previous.totalCents);
  });

  it('lê os dois dias numa consulta só, sem a semana do meio, e só os campos da regra', async () => {
    freezeAt(NOW);
    const { service, findMany } = subject(dia());

    await service.salesPace(USER, { period: 'today' });

    expect(findMany).toHaveBeenCalledTimes(1);
    const [args] = findMany.mock.calls[0] as unknown as [
      { where: Where; select: Record<string, unknown> },
    ];
    expect(args.where).toMatchObject({
      tenantId: USER.tenantId,
      branchId: USER.branchId,
      status: { notIn: [OrderStatus.DRAFT, OrderStatus.CANCELLED] },
    });
    expect(args.where.OR).toEqual([
      {
        createdAt: {
          gte: new Date('2026-11-13T03:00:00.000Z'),
          lt: new Date('2026-11-14T03:00:00.000Z'),
        },
      },
      {
        createdAt: {
          gte: new Date('2026-11-20T03:00:00.000Z'),
          lt: new Date('2026-11-21T03:00:00.000Z'),
        },
      },
    ]);
    expect('brandId' in args.where).toBe(false);
    expect(Object.keys(args.select).sort()).toEqual(
      ['channel', 'createdAt', 'items', 'status', 'totalCents'].sort(),
    );
  });

  it('restaurante das 18h à 1h: a venda depois da meia-noite é do dia de calendário, não do dia UTC', async () => {
    // Sábado 21/11, 01:15 em SP (04:15Z). O anterior é o sábado 14/11.
    freezeAt(sp('2026-11-21T01:15'));
    const { service } = subject([
      // 23:50 de sexta = 02:50Z do dia 21: o MESMO dia UTC da venda abaixo,
      // e mesmo assim é de ontem.
      order(sp('2026-11-20T23:50'), 7700),
      order(sp('2026-11-21T00:40'), 2500),
      order(sp('2026-11-14T00:20'), 900),
      order(sp('2026-11-14T01:30'), 700),
      order(sp('2026-11-14T19:00'), 5000),
    ]);

    const pace = await service.salesPace(USER, { period: 'today' });

    expect(pace.current.totalCents).toBe(2500);
    expect(pace.current.buckets.map((b) => hourOf(b.start))).toEqual([0, 1]);
    expect(pace.current.buckets[0]).toEqual({
      start: '2026-11-21T03:00:00.000Z',
      revenueCents: 2500,
      orders: 1,
    });
    expect(pace.previous.totalCents).toBe(6600);
    // Até 01:15 de sábado 14: só o de 00:20.
    expect(pace.previous.totalUntilSameTimeCents).toBe(900);
  });

  it('a curva de quem abre às 18h começa às 18h, e sem venda nenhuma é só a hora de agora', async () => {
    freezeAt(NOW);
    const aberto = subject([
      order(sp('2026-11-20T18:10'), 1000),
      order(sp('2026-11-13T18:40'), 2000),
    ]);
    const pace = await aberto.service.salesPace(USER, { period: 'today' });
    expect(pace.current.buckets.map((b) => hourOf(b.start))).toEqual([
      18, 19, 20,
    ]);

    const vazio = subject([]);
    const nada = await vazio.service.salesPace(USER, { period: 'today' });
    expect(nada.current.buckets).toEqual([
      { start: '2026-11-20T23:00:00.000Z', revenueCents: 0, orders: 0 },
    ]);
    expect(nada.previous.buckets).toHaveLength(24);
    expect(nada.previous.totalUntilSameTimeCents).toBe(0);
  });

  it('brandId: uma marca, a loja principal (none) e a casa inteira (ausente)', async () => {
    freezeAt(NOW);
    const orders = [
      ofBrand(BRAND, order(sp('2026-11-20T18:00'), 1000)),
      ofBrand(OTHER_BRAND, order(sp('2026-11-20T18:30'), 2000)),
      order(sp('2026-11-20T19:00'), 4000),
      ofBrand(BRAND, order(sp('2026-11-13T18:00'), 300)),
    ];
    const { service, findMany } = subject(orders);

    const marca = await service.salesPace(USER, {
      period: 'today',
      brandId: BRAND,
    });
    expect(marca.current.totalCents).toBe(1000);
    expect(marca.previous.totalCents).toBe(300);
    expect(findMany.mock.calls[0][0].where.brandId).toBe(BRAND);

    const principal = await service.salesPace(USER, {
      period: 'today',
      brandId: 'none',
    });
    expect(principal.current.totalCents).toBe(4000);
    expect(principal.previous.totalCents).toBe(0);
    expect(findMany.mock.calls[1][0].where.brandId).toBeNull();

    const casa = await service.salesPace(USER, { period: 'today' });
    expect(casa.current.totalCents).toBe(7000);
    expect(casa.previous.totalCents).toBe(300);
  });
});

describe('ReportsService.salesPace — 7d e 30d', () => {
  it('7d: hoje e os 6 dias antes contra os 7 anteriores, com o último dia anterior cortado na mesma hora', async () => {
    freezeAt(NOW);
    const { service, findMany } = subject([
      order(sp('2026-11-14T12:00'), 1000), // primeiro dia do atual
      order(sp('2026-11-20T19:00'), 2000), // hoje
      order(sp('2026-11-07T10:00'), 500), // primeiro dia do anterior
      order(sp('2026-11-13T20:00'), 3000), // último dia do anterior, antes do corte
      order(sp('2026-11-13T21:00'), 4000), // depois do corte
      order(sp('2026-11-06T23:59'), 99_999), // fora
    ]);

    const pace = await service.salesPace(USER, { period: '7d' });

    expect(pace.bucket).toBe('day');
    expect(pace.current.buckets.map((b) => b.start)).toEqual(
      [14, 15, 16, 17, 18, 19, 20].map((d) => `2026-11-${d}T03:00:00.000Z`),
    );
    expect(pace.current.buckets[0]).toMatchObject({ revenueCents: 1000 });
    expect(pace.current.buckets[6]).toMatchObject({ revenueCents: 2000 });
    expect(pace.current.totalCents).toBe(3000);
    expect(pace.previous.buckets).toHaveLength(7);
    expect(pace.previous.buckets[0].start).toBe('2026-11-07T03:00:00.000Z');
    // Cada dia do anterior inteiro: o de 21h está no balde do dia 13.
    expect(pace.previous.buckets[6]).toMatchObject({
      revenueCents: 7000,
      orders: 2,
    });
    expect(pace.previous.totalCents).toBe(7500);
    expect(pace.previous.totalUntilSameTimeCents).toBe(3500);
    expect(pace.previous.ordersUntilSameTime).toBe(2);
    expect(sumBuckets(pace.current.buckets)).toBe(pace.current.totalCents);
    // Uma janela contígua, uma consulta.
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      {
        createdAt: {
          gte: new Date('2026-11-07T03:00:00.000Z'),
          lt: new Date('2026-11-21T03:00:00.000Z'),
        },
      },
    ]);
  });

  it('30d: 30 dias contra os 30 anteriores (60 dias numa consulta), último dia anterior cortado no minuto', async () => {
    freezeAt(NOW);
    const { service, findMany } = subject([
      order(sp('2026-10-22T12:00'), 1000), // primeiro dia do atual
      order(sp('2026-10-21T20:29'), 200), // último anterior, antes do corte
      order(sp('2026-10-21T20:31'), 400), // 1 min depois do corte
      order(sp('2026-09-22T09:00'), 800), // primeiro dia do anterior
      order(sp('2026-09-21T23:00'), 99_999), // fora
    ]);

    const pace = await service.salesPace(USER, { period: '30d' });

    expect(pace.current.buckets).toHaveLength(30);
    expect(pace.current.buckets[0].start).toBe('2026-10-22T03:00:00.000Z');
    expect(pace.current.buckets[29].start).toBe('2026-11-20T03:00:00.000Z');
    expect(pace.current.totalCents).toBe(1000);
    expect(pace.previous.buckets).toHaveLength(30);
    expect(pace.previous.buckets[0]).toMatchObject({
      start: '2026-09-22T03:00:00.000Z',
      revenueCents: 800,
    });
    expect(pace.previous.totalCents).toBe(1400);
    expect(pace.previous.totalUntilSameTimeCents).toBe(1000);
    expect(findMany.mock.calls[0][0].where.OR).toEqual([
      {
        createdAt: {
          gte: new Date('2026-09-22T03:00:00.000Z'),
          lt: new Date('2026-11-21T03:00:00.000Z'),
        },
      },
    ]);
  });
});

describe('ReportsService.salesPace — dia de 23 h e de 25 h', () => {
  // As zonas da casa hoje não têm horário de verão; Nova York prova que a
  // conta não supõe dia de 24 h.
  const NY = 'America/New_York';

  it('no dia em que o relógio volta (25 h) a hora repetida é um balde só; no que adianta (23 h), falta uma hora', async () => {
    // Domingo 08/11/2026 12:00 em NY; o anterior é domingo 01/11 (25 h).
    freezeAt(new Date('2026-11-08T17:00:00.000Z'));
    const outono = subject(
      [
        // 01:30 EDT e 01:30 EST: a mesma hora local, duas vezes.
        order(new Date('2026-11-01T05:30:00.000Z'), 100),
        order(new Date('2026-11-01T06:30:00.000Z'), 200),
      ],
      NY,
    );
    const pace = await outono.service.salesPace(USER, { period: 'today' });
    expect(pace.previous.buckets).toHaveLength(24);
    const uma = pace.previous.buckets.filter((b) => hourOf(b.start, NY) === 1);
    expect(uma).toEqual([
      { start: '2026-11-01T05:00:00.000Z', revenueCents: 300, orders: 2 },
    ]);

    // Domingo 15/03/2026 12:00 EDT; o anterior é domingo 08/03 (23 h).
    freezeAt(new Date('2026-03-15T16:00:00.000Z'));
    const primavera = subject([], NY);
    const curto = await primavera.service.salesPace(USER, { period: 'today' });
    expect(curto.previous.buckets).toHaveLength(23);
    expect(
      curto.previous.buckets.map((b) => hourOf(b.start, NY)),
    ).not.toContain(2);
  });
});

describe('sales-pace e channels: o mesmo dinheiro', () => {
  const pedidos = () => [
    order(sp('2026-11-20T11:00'), 3000),
    mesa(sp('2026-11-20T12:15'), [
      [3, 1500],
      [1, 800, true],
    ]),
    order(sp('2026-11-20T13:00'), 2500, { status: OrderStatus.CANCELLED }),
    order(sp('2026-11-20T14:00'), 1800, { status: OrderStatus.DRAFT }),
    ofBrand(BRAND, order(sp('2026-11-20T15:00'), 4200)),
    // Total zero fora da mesa é verdade (cupom de 100%): continua zero.
    order(sp('2026-11-20T16:00'), 0, { channel: OrderChannel.TAKEAWAY }),
    order(sp('2026-11-17T09:00'), 1100),
  ];

  it('today: a soma dos baldes de hoje é o channels.totals.revenueCents do dia', async () => {
    freezeAt(NOW);
    const { service } = subject(pedidos());

    const pace = await service.salesPace(USER, { period: 'today' });
    const channels = await service.channels(USER, {
      from: '2026-11-20',
      to: '2026-11-20',
    });

    // 3000 + 4500 + 4200 + 0.
    expect(channels.totals.revenueCents).toBe(11_700);
    expect(sumBuckets(pace.current.buckets)).toBe(channels.totals.revenueCents);
    expect(pace.current.orders).toBe(channels.totals.orders);
  });

  it('7d e com marca: a mesma igualdade', async () => {
    freezeAt(NOW);
    const { service } = subject(pedidos());

    const pace = await service.salesPace(USER, { period: '7d' });
    const channels = await service.channels(USER, {
      from: '2026-11-14',
      to: '2026-11-20',
    });
    expect(sumBuckets(pace.current.buckets)).toBe(channels.totals.revenueCents);
    expect(channels.totals.revenueCents).toBe(12_800);

    const paceMarca = await service.salesPace(USER, {
      period: 'today',
      brandId: BRAND,
    });
    const channelsMarca = await service.channels(USER, {
      from: '2026-11-20',
      to: '2026-11-20',
      brandId: BRAND,
    });
    expect(paceMarca.current.totalCents).toBe(
      channelsMarca.totals.revenueCents,
    );
    expect(paceMarca.current.totalCents).toBe(4200);
  });
});

describe('GET /reports/sales-pace — contrato HTTP', () => {
  // O mesmo pipe global de `api.bootstrap.ts`.
  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const validate = (value: Record<string, unknown>) =>
    pipe.transform(value, { type: 'query', metatype: SalesPaceQueryDto });

  it('aceita today, 7d e 30d, com e sem marca', async () => {
    for (const period of ['today', '7d', '30d']) {
      await expect(validate({ period })).resolves.toMatchObject({ period });
    }
    await expect(
      validate({ period: '7d', brandId: 'none' }),
    ).resolves.toMatchObject({ brandId: 'none' });
    await expect(
      validate({ period: '7d', brandId: BRAND }),
    ).resolves.toMatchObject({ brandId: BRAND });
  });

  it('recusa com 400 período inválido, ausente, marca malformada e from/to', async () => {
    for (const query of [
      { period: '90d' },
      { period: 'TODAY' },
      {},
      { period: 'today', brandId: 'marca' },
      { period: 'today', from: '2026-11-01' },
    ]) {
      await expect(validate(query)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('exige report.view, como as rotas vizinhas, num GET em sales-pace', () => {
    const handler = Object.getOwnPropertyDescriptor(
      ReportsController.prototype,
      'salesPace',
    )?.value as object;
    expect(handler).toBeDefined();
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'report.view',
    ]);
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe('sales-pace');
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.GET,
    );
  });
});

import { OrderStatus } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import { LIVE_ORDER_STATUSES, OwnerReadService } from './owner-read.service';
import type { StoresInput } from './owner-stores.model';

/** 19:00 em Sao Paulo, terca 24/11/2026. O dia da loja comeca 03:00 UTC. */
const NOW = Date.parse('2026-11-24T22:00:00.000Z');
const TODAY_START = new Date('2026-11-24T03:00:00.000Z');
const TODAY_END = new Date('2026-11-25T03:00:00.000Z');
const at = (iso: string) => new Date(iso);
const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'dono@x.com',
} as JwtPayload;
const EVERYTHING = [
  'report.view',
  'order.view',
  'product.view',
  'settings.view',
  'branch.manage',
  'alert.view',
];

function storesInput(): StoresInput {
  return {
    now: new Date(NOW),
    can: {} as never,
    onlineEnabled: false,
    schedule: 'open',
    branchId: 'branch-1',
    branchName: 'Caserita',
    branchPausedUntil: null,
    mainPausedUntil: null,
    brands: [],
    connections: [],
    audit: [],
    userNames: new Map(),
  };
}

function setup(
  options: { schedule?: 'open' | 'closed'; orders?: unknown[] } = {},
) {
  const prisma = {
    branch: {
      findUnique: jest.fn(() =>
        Promise.resolve().then(() => ({
          id: 'branch-1',
          tenantId: 'tenant-1',
          name: 'Caserita',
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
          locale: 'pt-BR',
        })),
      ),
    },
    brand: { findMany: jest.fn(() => Promise.resolve().then(() => [])) },
    order: {
      findMany: jest.fn((args: { where: { status: unknown } }) =>
        Promise.resolve().then(() => {
          const status = args.where.status as { in?: unknown };
          if (status && 'in' in status) {
            // Pedidos em andamento de hoje.
            return [{ id: 'o1' }, { id: 'o2' }, { id: 'o3' }];
          }
          return options.orders ?? [];
        }),
      ),
    },
    orderItem: {
      findMany: jest.fn(() =>
        Promise.resolve().then(() => [
          {
            orderId: 'mesa',
            quantity: 2,
            unitPriceCents: 1000,
            cancelledAt: null,
          },
          {
            orderId: 'mesa',
            quantity: 1,
            unitPriceCents: 9999,
            cancelledAt: at('2026-11-24T21:00:00Z'),
          },
        ]),
      ),
      groupBy: jest.fn(() =>
        Promise.resolve().then(() => [
          { productId: 'p1', _sum: { quantity: 5 } },
        ]),
      ),
    },
    product: {
      findMany: jest.fn(() =>
        Promise.resolve().then(() => [
          { id: 'p1', name: 'Pizza calabresa', imageUrl: null },
        ]),
      ),
    },
    operationalAlert: {
      findMany: jest.fn(() =>
        Promise.resolve().then(() => [
          { entity: 'Order', entityId: 'o1' },
          { entity: 'KitchenTicket', entityId: 't2' },
          // Aviso de um pedido de ONTEM: nao entra no "do dia".
          { entity: 'Order', entityId: 'velho' },
        ]),
      ),
    },
    kitchenTicket: {
      findMany: jest.fn(() =>
        Promise.resolve().then(() => [{ id: 't2', orderId: 'o2' }]),
      ),
    },
  };
  const reader = {
    scope: () => ({ tenantId: 'tenant-1', branchId: 'branch-1' }),
    schedule: jest.fn(() =>
      Promise.resolve().then(() => ({
        state: options.schedule ?? 'open',
        hasHours: true,
        opensAt:
          options.schedule === 'closed' ? at('2026-11-25T21:00:00Z') : null,
        closesAt:
          options.schedule === 'closed' ? null : at('2026-11-25T02:00:00Z'),
      })),
    ),
    read: jest.fn(() => Promise.resolve().then(() => storesInput())),
  };
  const alerts = { list: jest.fn(() => Promise.resolve().then(() => [])) };
  const config = {
    get: jest.fn((_key: string, fallback?: unknown) => fallback),
  };
  const service = new OwnerReadService(
    prisma as never,
    config as never,
    reader as never,
    alerts as never,
  );
  return { service, prisma, reader, alerts };
}

const SALES_ORDERS = [
  {
    id: 'a',
    createdAt: at('2026-11-24T20:10:00Z'),
    status: OrderStatus.DELIVERED,
    channel: 'DELIVERY',
    totalCents: 3000,
  },
  {
    // Mesa sem total: vale pelos itens nao cancelados (2 x 10,00).
    id: 'mesa',
    createdAt: at('2026-11-24T21:30:00Z'),
    status: OrderStatus.SENT,
    channel: 'DINE_IN',
    totalCents: 0,
  },
  {
    id: 'cancelado',
    createdAt: at('2026-11-24T21:40:00Z'),
    status: OrderStatus.CANCELLED,
    channel: 'DELIVERY',
    totalCents: 5000,
  },
  {
    // Terca passada, 18:00 local: entra no "ate agora".
    id: 'semana',
    createdAt: at('2026-11-17T21:00:00Z'),
    status: OrderStatus.DELIVERED,
    channel: 'COUNTER',
    totalCents: 1000,
  },
  {
    // Terca passada, 22:00 local: so no total do dia.
    id: 'semana-tarde',
    createdAt: at('2026-11-18T01:00:00Z'),
    status: OrderStatus.DELIVERED,
    channel: 'COUNTER',
    totalCents: 700,
  },
];

beforeEach(() => jest.useFakeTimers({ now: NOW }));
afterEach(() => jest.useRealTimers());

describe('inicio do app do dono', () => {
  it('devolve exatamente as chaves do contrato', async () => {
    const { service } = setup({ orders: SALES_ORDERS });
    const home = await service.home(USER, EVERYTHING);
    expect(Object.keys(home).sort()).toEqual(
      [
        'asOf',
        'day',
        'hot',
        'live',
        'need',
        'open',
        'sales',
        'stores',
        'yesterday',
      ].sort(),
    );
    expect(Object.keys(home.sales).sort()).toEqual(
      [
        'avgTicketCents',
        'cancelled',
        'compare',
        'hours',
        'orders',
        'revenueCents',
      ].sort(),
    );
    expect(Object.keys(home.open).sort()).toEqual([
      'closesAt',
      'opensAt',
      'state',
    ]);
    expect(home.day).toBe('2026-11-24');
  });

  it('soma a venda com a regra dos relatorios: mesa pelos itens, cancelado a parte, comparacao ate agora', async () => {
    const { service } = setup({ orders: SALES_ORDERS });
    const home = await service.home(USER, EVERYTHING);
    expect(home.sales).toMatchObject({
      revenueCents: 5000,
      orders: 2,
      avgTicketCents: 2500,
      cancelled: 1,
      compare: {
        label: 'terça passada',
        untilNowCents: 1000,
        totalCents: 1700,
      },
    });
    const total = home.sales.hours.reduce((sum, hour) => sum + hour.cents, 0);
    expect(total).toBe(5000);
    expect(home.hot).toEqual([
      { productId: 'p1', name: 'Pizza calabresa', thumbUrl: null, qty: 5 },
    ]);
  });

  it('consulta enxuta: o pedido vem sem itens e sem receita', async () => {
    const { service, prisma } = setup({ orders: SALES_ORDERS });
    await service.home(USER, EVERYTHING);
    const salesCall = prisma.order.findMany.mock.calls
      .map(([args]) => args as { where: { status: unknown }; select: object })
      .find((args) => !('in' in (args.where.status as object)));
    expect(Object.keys(salesCall?.select ?? {}).sort()).toEqual(
      ['channel', 'createdAt', 'id', 'status', 'totalCents'].sort(),
    );
    // Itens so da mesa sem total.
    expect(prisma.orderItem.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          orderId: { in: ['mesa'] },
        }) as unknown,
      }),
    );
  });

  it('`live` conta so pedidos em andamento DO DIA (filtro de data) e os atrasados entre eles', async () => {
    const { service, prisma } = setup();
    const home = await service.home(USER, EVERYTHING);
    const liveCall = prisma.order.findMany.mock.calls
      .map(([args]) => args as { where: Record<string, unknown> })
      .find((args) => 'in' in (args.where.status as object));
    expect(liveCall?.where).toMatchObject({
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      status: { in: [...LIVE_ORDER_STATUSES] },
      createdAt: { gte: TODAY_START, lt: TODAY_END },
    });
    expect(home.live).toEqual({ active: 3, late: 2 });
  });

  it('sem `report.view` nada de dinheiro sai, e nenhuma venda e lida', async () => {
    const { service, prisma } = setup({ orders: SALES_ORDERS });
    const home = await service.home(USER, ['order.view']);
    expect(home.sales).toEqual({
      revenueCents: 0,
      orders: 0,
      avgTicketCents: 0,
      cancelled: 0,
      compare: null,
      hours: [],
    });
    expect(home.hot).toEqual([]);
    expect(home.yesterday).toBeNull();
    expect(prisma.orderItem.groupBy).not.toHaveBeenCalled();
  });

  it('sem `order.view`, `alert.view` e `settings.view` os blocos vem vazios', async () => {
    const { service, alerts, reader } = setup();
    const home = await service.home(USER, ['report.view']);
    expect(home.live).toEqual({ active: 0, late: 0 });
    expect(home.need).toEqual({ open: 0, top: [] });
    expect(home.stores).toEqual({ selling: 0, total: 0, issues: [] });
    expect(alerts.list).not.toHaveBeenCalled();
    expect(reader.read).not.toHaveBeenCalled();
  });

  it('fora do expediente e sem venda hoje traz o "ontem"', async () => {
    const yesterdayOrders = [
      {
        id: 'ontem',
        createdAt: at('2026-11-24T00:30:00Z'),
        status: OrderStatus.DELIVERED,
        channel: 'COUNTER',
        totalCents: 4200,
      },
      {
        id: 'ontem-semana',
        createdAt: at('2026-11-17T00:30:00Z'),
        status: OrderStatus.DELIVERED,
        channel: 'COUNTER',
        totalCents: 3100,
      },
    ];
    const { service } = setup({ schedule: 'closed', orders: yesterdayOrders });
    const home = await service.home(USER, EVERYTHING);
    expect(home.open.state).toBe('closed');
    expect(home.yesterday).toEqual({
      revenueCents: 4200,
      orders: 1,
      compareCents: 3100,
    });
  });

  it('5 s em memoria por (conta, loja, marca, o que a pessoa ve)', async () => {
    const { service, prisma } = setup({ orders: SALES_ORDERS });
    await service.home(USER, EVERYTHING);
    const first = prisma.order.findMany.mock.calls.length;
    await service.home(USER, EVERYTHING);
    expect(prisma.order.findMany.mock.calls.length).toBe(first);
    // Outra mascara de permissao nao reaproveita a copia de quem ve dinheiro.
    await service.home(USER, ['order.view']);
    expect(prisma.order.findMany.mock.calls.length).toBeGreaterThan(first);
    // Passados 5 s, le de novo.
    const before = prisma.order.findMany.mock.calls.length;
    jest.setSystemTime(NOW + 5_001);
    await service.home(USER, EVERYTHING);
    expect(prisma.order.findMany.mock.calls.length).toBeGreaterThan(before);
  });

  it('esquecer a loja depois de uma escrita derruba a copia', async () => {
    const { service, prisma } = setup({ orders: SALES_ORDERS });
    await service.home(USER, EVERYTHING);
    const first = prisma.order.findMany.mock.calls.length;
    service.forgetHome('tenant-1', 'branch-1');
    await service.home(USER, EVERYTHING);
    expect(prisma.order.findMany.mock.calls.length).toBeGreaterThan(first);
  });
});

describe('bootstrap do app do dono', () => {
  it('devolve o contrato com `can` derivado das permissoes reais', async () => {
    const { service } = setup();
    const body = await service.bootstrap(
      USER,
      { id: 'user-1', name: 'Luiz', email: 'dono@x.com' },
      ['report.view', 'branch.manage', 'settings.view'],
    );
    expect(Object.keys(body).sort()).toEqual(
      [
        'appVersion',
        'branch',
        'brands',
        'can',
        'region',
        'serverTime',
        'user',
      ].sort(),
    );
    expect(body.region).toEqual({
      timeZone: 'America/Sao_Paulo',
      currency: 'BRL',
      locale: 'pt-BR',
    });
    expect(body.can).toEqual({
      sales: true,
      orders: false,
      menu: false,
      menuEdit: false,
      stores: true,
      storesPause: true,
      // Sem `settings.manage` e sem a capacidade do parceiro.
      partnerPause: false,
      alerts: false,
      alertsAct: false,
      settings: true,
    });
    expect(body.appVersion).toBe('dev');
    expect(body.branch).toEqual({ id: 'branch-1', name: 'Caserita' });
  });
});

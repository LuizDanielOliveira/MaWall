import {
  ArrivalDataService,
  COURIER_CAPACITY_UNITS_DEFAULT,
  COURIER_MAX_STOPS_DEFAULT,
} from './arrival-data.service';

const NOW = new Date('2026-09-26T12:00:30.000Z');
const TENANT = 'tenant-data';
const BRANCH = 'branch-data';

const at = (minutes: number): Date =>
  new Date(NOW.getTime() + minutes * 60_000);

interface Seed {
  branch?: {
    latitude: number | null;
    longitude: number | null;
    timezone?: string | null;
  } | null;
  stops?: unknown[];
  couriers?: Array<{ id: string; status: 'AVAILABLE' | 'ON_ROUTE' }>;
  runs?: Array<{ courierId: string; returnDueAt: Date | null }>;
  dispatched?: Array<{ courierId: string; returnDueAt: Date | null }>;
  stations?: Array<{ id: string }>;
  activeTickets?: Array<{
    orderId: string;
    kitchenStationId: string;
    createdAt: Date;
  }>;
  finishedTickets?: unknown[];
}

/**
 * Prisma falso: cada delegate devolve o que a semente diz e guarda o `where`
 * para o spec provar que tenantId e branchId estao em TODA consulta. As duas
 * consultas a `deliveryOrder` e a `kitchenTicket` sao distinguidas pelo
 * predicado de status, como o servico as escreve.
 */
function fakePrisma(seed: Seed) {
  const wheres: Array<Record<string, unknown>> = [];
  const remember =
    <T>(value: T) =>
    (args: { where: Record<string, unknown> }) => {
      wheres.push(args.where);
      return Promise.resolve(value);
    };
  const statusIn = (where: Record<string, unknown>): unknown[] =>
    (where.status as { in?: unknown[] } | undefined)?.in ?? [];
  return {
    wheres,
    prisma: {
      branch: {
        findFirst: jest.fn(
          remember(
            seed.branch === undefined
              ? { latitude: -23.55, longitude: -46.63 }
              : seed.branch,
          ),
        ),
      },
      deliveryOrder: {
        findMany: jest.fn((args: { where: Record<string, unknown> }) => {
          wheres.push(args.where);
          return Promise.resolve(
            statusIn(args.where).includes('PENDING')
              ? (seed.stops ?? [])
              : (seed.dispatched ?? []),
          );
        }),
      },
      courier: { findMany: jest.fn(remember(seed.couriers ?? [])) },
      deliveryRun: { findMany: jest.fn(remember(seed.runs ?? [])) },
      kitchenStation: { findMany: jest.fn(remember(seed.stations ?? [])) },
      kitchenTicket: {
        findMany: jest.fn((args: { where: Record<string, unknown> }) => {
          wheres.push(args.where);
          return Promise.resolve(
            statusIn(args.where).includes('OPEN')
              ? (seed.activeTickets ?? [])
              : (seed.finishedTickets ?? []),
          );
        }),
      },
    },
  };
}

function item(
  id: string,
  partial: {
    quantity?: number;
    stationId?: string | null;
    categoryId?: string | null;
    prepMinutes?: number | null;
  } = {},
) {
  return {
    id,
    quantity: partial.quantity ?? 1,
    kitchenStationId: partial.stationId ?? null,
    product: {
      categoryId:
        partial.categoryId === undefined ? 'cat-pizza' : partial.categoryId,
      kitchenStationId: partial.stationId ?? null,
      preparationTimeMinutes:
        partial.prepMinutes === undefined ? 10 : partial.prepMinutes,
    },
  };
}

function ticket(
  status: 'OPEN' | 'IN_PREPARATION' | 'READY' | 'DELIVERED',
  partial: {
    stationId?: string;
    createdAt?: Date;
    startedAt?: Date | null;
    readyAt?: Date | null;
    deliveredAt?: Date | null;
  } = {},
) {
  return {
    id: `t-${Math.random().toString(36).slice(2, 8)}`,
    status,
    kitchenStationId: partial.stationId ?? 'st-forno',
    createdAt: partial.createdAt ?? at(-10),
    startedAt: partial.startedAt ?? null,
    readyAt: partial.readyAt ?? null,
    deliveredAt: partial.deliveredAt ?? null,
  };
}

function deliveryRow(
  id: string,
  partial: Record<string, unknown> = {},
  order: { items?: unknown[]; kitchenTickets?: unknown[] } | null = {
    items: [item(`${id}-i1`)],
    kitchenTickets: [],
  },
) {
  return {
    id,
    orderId: order ? `order-${id}` : null,
    latitude: -23.551,
    longitude: -46.631,
    items: null,
    routeSeq: null,
    routeDurationSec: null,
    routeSource: null,
    plannedLegMeters: null,
    distanceMeters: null,
    promisedAt: null,
    promisedDeadlineAt: null,
    order,
    ...partial,
  };
}

async function load(seed: Seed) {
  const fake = fakePrisma(seed);
  const service = new ArrivalDataService(fake.prisma as never);
  const snapshot = await service.loadBranchSnapshot(TENANT, BRANCH, NOW);
  return { ...fake, snapshot };
}

describe('ArrivalDataService — prontidao da parada', () => {
  it('FATO: toda comanda pronta/entregue -> readyAt = maior readyAt, basis observed', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1')],
            kitchenTickets: [
              ticket('READY', { readyAt: at(-8) }),
              ticket('DELIVERED', { readyAt: at(-3), deliveredAt: at(-1) }),
            ],
          },
        ),
      ],
    });
    expect(snapshot.stops[0]).toMatchObject({
      id: 'a',
      readyAt: at(-3).toISOString(),
      readyBasis: 'observed',
    });
    expect(snapshot.missing).toEqual([]);
  });

  it('PREVISAO: comanda em preparo ha 4 min com regra de 10 min -> pronta em ~6 min, basis forecast, ao minuto', async () => {
    const { snapshot } = await load({
      stations: [{ id: 'st-forno' }],
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1', { stationId: 'st-forno', prepMinutes: 10 })],
            kitchenTickets: [
              ticket('IN_PREPARATION', {
                stationId: 'st-forno',
                startedAt: at(-4),
              }),
            ],
          },
        ),
      ],
    });
    const stop = snapshot.stops[0];
    expect(stop.readyBasis).toBe('forecast');
    // startedAt + 10 min = NOW + 6 min (12:06:30), arredondado para 12:07.
    expect(stop.readyAt).toBe('2026-09-26T12:07:00.000Z');
    expect(stop.notes.join(' ')).toContain('previsao de preparo: base rule');
    expect(snapshot.missing).toEqual([]);
  });

  it('PREVISAO vencida com comanda ainda em preparo nao vira passado: prontidao >= agora, com nota', async () => {
    const { snapshot } = await load({
      stations: [{ id: 'st-forno' }],
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1', { stationId: 'st-forno', prepMinutes: 10 })],
            kitchenTickets: [
              ticket('IN_PREPARATION', {
                stationId: 'st-forno',
                startedAt: at(-25),
              }),
            ],
          },
        ),
      ],
    });
    const stop = snapshot.stops[0];
    expect(Date.parse(stop.readyAt!)).toBeGreaterThanOrEqual(NOW.getTime());
    expect(stop.notes).toContain(
      'previsao de preparo vencida; comanda ainda em preparo',
    );
  });

  it('fila a frente: comandas abertas de OUTROS pedidos criadas antes contam; a propria nao', async () => {
    const { snapshot } = await load({
      stations: [{ id: 'st-forno' }],
      activeTickets: [
        {
          orderId: 'order-x',
          kitchenStationId: 'st-forno',
          createdAt: at(-15),
        },
        {
          orderId: 'order-y',
          kitchenStationId: 'st-forno',
          createdAt: at(-12),
        },
        {
          orderId: 'order-a',
          kitchenStationId: 'st-forno',
          createdAt: at(-10),
        },
        { orderId: 'order-z', kitchenStationId: 'st-forno', createdAt: at(-5) },
      ],
      finishedTickets: Array.from({ length: 3 }, () =>
        ticket('READY', {
          stationId: 'st-forno',
          startedAt: at(-60),
          readyAt: at(-52),
        }),
      ).map((t) => ({ ...t, items: [] })),
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1', { stationId: 'st-forno', prepMinutes: 10 })],
            kitchenTickets: [
              ticket('OPEN', { stationId: 'st-forno', createdAt: at(-10) }),
            ],
          },
        ),
      ],
    });
    // Duas comandas a frente x 8 min medidos / paralelismo 2 = 8 min de fila,
    // depois 10 min de regra: 12:00 (minuto) + 18 = 12:18.
    expect(snapshot.stops[0].readyAt).toBe('2026-09-26T12:18:00.000Z');
  });

  it('AUSENCIA: entrega sem pedido de cozinha -> readyAt null, basis unknown, missing nomeia a parada', async () => {
    const { snapshot } = await load({
      stops: [deliveryRow('a', { items: [{ name: 'Pizza', qty: 2 }] }, null)],
    });
    expect(snapshot.stops[0]).toMatchObject({
      readyAt: null,
      readyBasis: 'unknown',
      units: 2,
      orderId: null,
    });
    expect(snapshot.missing).toContain('stop:a:readyAt');
  });

  it('B8 (26/09/2026): comanda DELIVERED sem readyAt usa deliveredAt como prontidao observada, com a nota de que e teto inferido', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1')],
            kitchenTickets: [
              ticket('READY', { readyAt: at(-8) }),
              ticket('DELIVERED', { readyAt: null, deliveredAt: at(-2) }),
            ],
          },
        ),
      ],
    });
    const stop = snapshot.stops[0];
    expect(stop).toMatchObject({
      readyAt: at(-2).toISOString(),
      readyBasis: 'observed',
    });
    expect(stop.notes).toContain(
      'readyAt de comanda DELIVERED inferido de deliveredAt (teto, nao instante)',
    );
    expect(snapshot.missing).toEqual([]);
    // Com readyAt em toda comanda a nota nao aparece.
    const { snapshot: exata } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1')],
            kitchenTickets: [
              ticket('DELIVERED', { readyAt: at(-3), deliveredAt: at(-1) }),
            ],
          },
        ),
      ],
    });
    expect(exata.stops[0].notes.join(' ')).not.toContain('inferido');
  });

  it('comandas prontas sem hora registrada nao viram "agora": prontidao desconhecida', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1')],
            kitchenTickets: [ticket('READY')],
          },
        ),
      ],
    });
    expect(snapshot.stops[0].readyAt).toBeNull();
    expect(snapshot.stops[0].readyBasis).toBe('unknown');
    expect(snapshot.missing).toContain('stop:a:readyAt');
  });

  it('promessa: promisedDeadlineAt vence promisedAt; unidades = soma das quantidades', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          { promisedAt: at(30), promisedDeadlineAt: at(45) },
          {
            items: [
              item('a-i1', { quantity: 2 }),
              item('a-i2', { quantity: 3 }),
            ],
            kitchenTickets: [],
          },
        ),
      ],
    });
    expect(snapshot.stops[0]).toMatchObject({
      promisedAt: at(45).toISOString(),
      units: 5,
    });
  });
});

describe('ArrivalDataService — frota', () => {
  it('AVAILABLE -> agora; ON_ROUTE -> returnDueAt da corrida aberta; sem nada -> null e missing', async () => {
    const { snapshot } = await load({
      couriers: [
        { id: 'k-livre', status: 'AVAILABLE' },
        { id: 'k-rua', status: 'ON_ROUTE' },
        { id: 'k-parada', status: 'ON_ROUTE' },
        { id: 'k-sumido', status: 'ON_ROUTE' },
      ],
      runs: [
        { courierId: 'k-rua', returnDueAt: at(12) },
        { courierId: 'k-parada', returnDueAt: null },
      ],
      dispatched: [{ courierId: 'k-parada', returnDueAt: at(20) }],
    });
    const byId = new Map(snapshot.couriers.map((c) => [c.id, c]));
    expect(byId.get('k-livre')).toMatchObject({
      availableAt: NOW.toISOString(),
      availableBasis: 'now',
      capacityUnits: COURIER_CAPACITY_UNITS_DEFAULT,
      maxStops: COURIER_MAX_STOPS_DEFAULT,
    });
    expect(byId.get('k-rua')).toMatchObject({
      availableAt: at(12).toISOString(),
      availableBasis: 'run.returnDueAt',
    });
    expect(byId.get('k-parada')).toMatchObject({
      availableAt: at(20).toISOString(),
      availableBasis: 'stop.returnDueAt',
    });
    expect(byId.get('k-sumido')).toMatchObject({
      availableAt: null,
      availableBasis: null,
    });
    expect(snapshot.missing).toContain('courier:k-sumido:availableAt');
  });
});

describe('ArrivalDataService — matriz e recorte', () => {
  it('sem perna do provedor: estimativa geodesica; com perna loja->parada: mixed e a celula [0][j] vem do provedor', async () => {
    const estimateOnly = await load({ stops: [deliveryRow('a')] });
    expect(estimateOnly.snapshot.matrix?.source).toBe('estimate');

    const mixed = await load({
      stops: [
        deliveryRow('a', {
          routeDurationSec: 420,
          plannedLegMeters: 2100,
          routeSource: 'mapbox',
        }),
        deliveryRow('b', {
          routeDurationSec: 300,
          routeSeq: 2,
          routeSource: 'mapbox',
        }),
      ],
    });
    const matrix = mixed.snapshot.matrix!;
    expect(matrix.source).toBe('mixed');
    expect(matrix.durationsSec[0][1]).toBe(420);
    expect(matrix.metersByArc[0][1]).toBe(2100);
    // routeSeq 2: a perna guardada vem da parada anterior, nao da loja.
    expect(mixed.snapshot.stops[1].providerLeg).toBeNull();
    expect(matrix.durationsSec[0][2]).not.toBe(300);
    expect(matrix.quality.missingArcs).toBe(0);
  });

  it('M2 (26/09/2026): o fuso da filial entra no retrato; ausente ou nao reconhecido vira null com nota (horas em UTC)', async () => {
    const semFuso = await load({ stops: [deliveryRow('a')] });
    expect(semFuso.snapshot.timeZone).toBeNull();
    expect(semFuso.snapshot.notes).toContain(
      'fuso da filial ausente ou nao reconhecido: horas dos motivos em UTC',
    );
    const sp = await load({
      branch: {
        latitude: -23.55,
        longitude: -46.63,
        timezone: 'America/Sao_Paulo',
      },
      stops: [deliveryRow('a')],
    });
    expect(sp.snapshot.timeZone).toBe('America/Sao_Paulo');
    expect(sp.snapshot.notes.join(' ')).not.toContain('fuso da filial');
    const invalido = await load({
      branch: {
        latitude: -23.55,
        longitude: -46.63,
        timezone: 'Marte/Olympus',
      },
      stops: [deliveryRow('a')],
    });
    expect(invalido.snapshot.timeZone).toBeNull();
    expect(invalido.snapshot.notes).toContain(
      'fuso da filial ausente ou nao reconhecido: horas dos motivos em UTC',
    );
  });

  it('filial sem coordenadas: origin e matrix null, missing tem origin', async () => {
    const { snapshot } = await load({
      branch: { latitude: null, longitude: null },
      stops: [deliveryRow('a')],
    });
    expect(snapshot.origin).toBeNull();
    expect(snapshot.matrix).toBeNull();
    expect(snapshot.missing).toContain('origin');
  });

  it('toda consulta leva tenantId e branchId literais no where', async () => {
    const { wheres } = await load({
      couriers: [{ id: 'k-rua', status: 'ON_ROUTE' }],
      runs: [],
      stops: [deliveryRow('a')],
    });
    // branch, deliveryOrder (paradas), courier, deliveryRun, deliveryOrder
    // (fallback), kitchenStation, kitchenTicket x2.
    expect(wheres).toHaveLength(8);
    for (const where of wheres) {
      expect(where.tenantId).toBe(TENANT);
      expect(where.branchId ?? where.id).toBe(BRANCH);
    }
  });
});

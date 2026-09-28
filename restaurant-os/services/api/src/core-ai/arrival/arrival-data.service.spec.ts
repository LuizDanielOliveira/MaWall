import {
  ArrivalDataService,
  COURIER_CAPACITY_UNITS_DEFAULT,
  COURIER_MAX_STOPS_DEFAULT,
  MAX_CANDIDATE_STOPS,
  PREP_STATS_CACHE_TTL_MS,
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
    settings?: { publicStorePrepMinutesMax: number } | null;
  } | null;
  stops?: unknown[];
  couriers?: Array<{ id: string; status: 'AVAILABLE' | 'ON_ROUTE' }>;
  /**
   * As corridas SEM `closedAt` dos entregadores na rua, como o leitor do
   * estado fisico as devolve (Entregas V3, 5.1). Sem `stops`, a corrida tem
   * uma parada DISPATCHED — a forma do caso comum, "na rua".
   */
  runs?: Array<{
    id?: string;
    courierId: string;
    returnDueAt: Date | null;
    dispatchedAt?: Date;
    returnedAt?: Date | null;
    courierReportedReturnAt?: Date | null;
    collectedAt?: Date | null;
    stops?: Array<{
      id: string;
      status: 'DISPATCHED' | 'DELIVERED' | 'CANCELLED';
      returnedAt?: Date | null;
    }>;
  }>;
  dispatched?: Array<{ courierId: string; returnDueAt: Date | null }>;
  stations?: Array<{ id: string }>;
  activeTickets?: Array<{
    orderId: string;
    kitchenStationId: string;
    createdAt: Date;
  }>;
  finishedTickets?: unknown[];
  publicTickets?: Array<{ orderId: string; scheduledFor: Date | null }>;
}

/**
 * Prisma falso: cada delegate devolve o que a semente diz e guarda o `where`
 * para o spec provar que tenantId e branchId estao em TODA consulta. As duas
 * consultas a `deliveryOrder` e a `kitchenTicket` sao distinguidas pelo
 * predicado de status, como o servico as escreve. A leitura das paradas
 * respeita `take` e `id.in` (teto de candidatas, 27/09/2026).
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
        findMany: jest.fn(
          (args: { where: Record<string, unknown>; take?: number }) => {
            wheres.push(args.where);
            if (!statusIn(args.where).includes('PENDING')) {
              return Promise.resolve(seed.dispatched ?? []);
            }
            let rows = (seed.stops ?? []) as Array<{ id: string }>;
            const ids = (args.where.id as { in?: string[] } | undefined)?.in;
            if (ids) rows = rows.filter((row) => ids.includes(row.id));
            if (typeof args.take === 'number') rows = rows.slice(0, args.take);
            return Promise.resolve(rows);
          },
        ),
      },
      publicOrderTicket: {
        findMany: jest.fn((args: { where: Record<string, unknown> }) => {
          wheres.push(args.where);
          const ids =
            (args.where.orderId as { in?: string[] } | undefined)?.in ?? [];
          return Promise.resolve(
            (seed.publicTickets ?? []).filter(
              (t) => ids.includes(t.orderId) && t.scheduledFor !== null,
            ),
          );
        }),
      },
      courier: { findMany: jest.fn(remember(seed.couriers ?? [])) },
      deliveryRun: {
        findMany: jest.fn(remember(runRows(seed.runs ?? []))),
        groupBy: jest.fn(
          remember(
            [
              ...new Set(runRows(seed.runs ?? []).map((run) => run.courierId)),
            ].map((courierId) => ({
              courierId,
              _max: {
                dispatchedAt: new Date(
                  Math.max(
                    ...runRows(seed.runs ?? [])
                      .filter((run) => run.courierId === courierId)
                      .map((run) => run.dispatchedAt.getTime()),
                  ),
                ),
              },
            })),
          ),
        ),
      },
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

/** A semente vira a linha que `readCourierRunStates` le (Entregas V3, 5.1). */
function runRows(runs: NonNullable<Seed['runs']>) {
  return runs.map((run, index) => {
    const dispatchedAt = run.dispatchedAt ?? at(-30);
    return {
      id: run.id ?? `run-${index}`,
      courierId: run.courierId,
      dispatchedAt,
      closedAt: null,
      returnedAt: run.returnedAt ?? null,
      courierReportedReturnAt: run.courierReportedReturnAt ?? null,
      collectedAt: run.collectedAt ?? null,
      returnDueAt: run.returnDueAt,
      stops: (
        run.stops ?? [{ id: `stop-${index}`, status: 'DISPATCHED' as const }]
      ).map((stop) => ({
        id: stop.id,
        status: stop.status,
        routeSeq: null,
        dispatchedAt,
        returnedAt: stop.returnedAt ?? null,
        courierReportedReturnAt: null,
      })),
    };
  });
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
  order: {
    items?: unknown[];
    kitchenTickets?: unknown[];
    channelLink?: unknown;
  } | null = {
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

  it('A1 (Entregas V3, 5.1): a volta prevista e a da corrida FISICAMENTE ativa, nao a da aberta mais recente', async () => {
    const { snapshot } = await load({
      couriers: [
        { id: 'k-legado', status: 'ON_ROUTE' },
        { id: 'k-cancelou', status: 'ON_ROUTE' },
      ],
      runs: [
        // A mais recente ja voltou (recolhida com acerto pendente, sem
        // `closedAt`): a volta prevista dela e passado e nao diz nada.
        {
          id: 'na-loja',
          courierId: 'k-legado',
          returnDueAt: at(-20),
          dispatchedAt: at(-10),
          returnedAt: at(-5),
          collectedAt: at(-5),
          stops: [{ id: 'x', status: 'DELIVERED', returnedAt: at(-5) }],
        },
        // A que esta na rua (legado de duas saidas): e dela a volta.
        {
          id: 'na-rua',
          courierId: 'k-legado',
          returnDueAt: at(15),
          dispatchedAt: at(-40),
        },
        // Tudo cancelado na rua: VOLTANDO, sem previsao — nao "disponivel".
        {
          id: 'cancelada',
          courierId: 'k-cancelou',
          returnDueAt: null,
          stops: [{ id: 'y', status: 'CANCELLED' }],
        },
      ],
    });
    const byId = new Map(snapshot.couriers.map((c) => [c.id, c]));
    expect(byId.get('k-legado')).toMatchObject({
      status: 'ON_ROUTE',
      availableAt: at(15).toISOString(),
      availableBasis: 'run.returnDueAt',
    });
    expect(byId.get('k-cancelou')).toMatchObject({
      status: 'ON_ROUTE',
      availableAt: null,
      availableBasis: null,
    });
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
    // (fallback), kitchenStation, kitchenTicket x2 e, desde 27/09/2026
    // (C02), publicOrderTicket (agendamento do link publico).
    expect(wheres).toHaveLength(9);
    for (const where of wheres) {
      expect(where.tenantId).toBe(TENANT);
      expect(where.branchId ?? where.id).toBe(BRANCH);
    }
  });
});

describe('ArrivalDataService — R3-M7 custo por chamada (27/09/2026)', () => {
  const heavy = (fake: ReturnType<typeof fakePrisma>) =>
    fake.prisma.kitchenTicket.findMany.mock.calls.filter(([args]) =>
      (
        (args.where.status as { in?: unknown[] } | undefined)?.in ?? []
      ).includes('READY'),
    ).length;
  const active = (fake: ReturnType<typeof fakePrisma>) =>
    fake.prisma.kitchenTicket.findMany.mock.calls.filter(([args]) =>
      (
        (args.where.status as { in?: unknown[] } | undefined)?.in ?? []
      ).includes('OPEN'),
    ).length;
  const seed: Seed = {
    stations: [{ id: 'st-forno' }],
    stops: [deliveryRow('a')],
    finishedTickets: [],
  };

  it('amostras e medias por estacao em cache por filial por 60 s: a segunda leitura no TTL nao repete as consultas pesadas; a fila ativa e relida sempre', async () => {
    const fake = fakePrisma(seed);
    const service = new ArrivalDataService(fake.prisma as never);
    const first = await service.loadBranchSnapshot(TENANT, BRANCH, NOW);
    await service.loadBranchSnapshot(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 30_000),
    );
    expect(heavy(fake)).toBe(1);
    expect(fake.prisma.kitchenStation.findMany).toHaveBeenCalledTimes(1);
    expect(active(fake)).toBe(2);
    expect(first.notes).toContain(
      'preparo: amostras e medias por estacao em cache por filial por 60 s (regra configurada)',
    );
    // Vencido o TTL, rele.
    await service.loadBranchSnapshot(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + PREP_STATS_CACHE_TTL_MS),
    );
    expect(heavy(fake)).toBe(2);
    expect(fake.prisma.kitchenStation.findMany).toHaveBeenCalledTimes(2);
    // Outra filial nao le o cache desta.
    await service.loadBranchSnapshot(
      TENANT,
      'outra-filial',
      new Date(NOW.getTime() + PREP_STATS_CACHE_TTL_MS),
    );
    expect(heavy(fake)).toBe(3);
    // Um `now` um pouco anterior ao da leitura em cache (requisicoes
    // simultaneas chegam em qualquer ordem) usa o cache; um TTL para tras, nao.
    await service.loadBranchSnapshot(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + PREP_STATS_CACHE_TTL_MS - 5),
    );
    expect(heavy(fake)).toBe(3);
    await service.loadBranchSnapshot(TENANT, BRANCH, NOW);
    expect(heavy(fake)).toBe(4);
  });

  it('duas leituras simultaneas da mesma filial fazem UMA consulta pesada', async () => {
    const fake = fakePrisma(seed);
    const service = new ArrivalDataService(fake.prisma as never);
    await Promise.all([
      service.loadBranchSnapshot(TENANT, BRANCH, NOW),
      service.loadBranchSnapshot(TENANT, BRANCH, NOW),
    ]);
    expect(heavy(fake)).toBe(1);
    expect(active(fake)).toBe(2);
  });

  it('falha na leitura das amostras nao fica em cache: a proxima chamada tenta de novo', async () => {
    const fake = fakePrisma(seed);
    fake.prisma.kitchenStation.findMany.mockImplementationOnce(() =>
      Promise.reject(new Error('banco fora')),
    );
    const service = new ArrivalDataService(fake.prisma as never);
    await expect(
      service.loadBranchSnapshot(TENANT, BRANCH, NOW),
    ).rejects.toThrow('banco fora');
    const again = await service.loadBranchSnapshot(
      TENANT,
      BRANCH,
      new Date(NOW.getTime() + 1_000),
    );
    expect(again.stops).toHaveLength(1);
    expect(fake.prisma.kitchenStation.findMany).toHaveBeenCalledTimes(2);
  });

  it(`teto de ${MAX_CANDIDATE_STOPS} paradas: acima dele entram as de promessa mais antiga e o resto fica fora com missing stops:truncated:<n> e nota`, async () => {
    const total = MAX_CANDIDATE_STOPS + 2;
    // Ordem de chegada ao contrario da promessa: a primeira a chegar tem a
    // promessa mais tardia. Duas sem promessa vao para o fim.
    const stops = Array.from({ length: total }, (_, i) => {
      const id = `s${String(i).padStart(3, '0')}`;
      const semPromessa = i === 0 || i === 1;
      return deliveryRow(
        id,
        {
          placedAt: at(-500 + i),
          promisedDeadlineAt: semPromessa ? null : at(1_000 - i),
        },
        { items: [item(`${id}-i1`)], kitchenTickets: [] },
      );
    });
    const { snapshot, prisma } = await load({ stops });
    expect(snapshot.stops).toHaveLength(MAX_CANDIDATE_STOPS);
    const kept = new Set(snapshot.stops.map((s) => s.id));
    // As duas sem promessa ficaram fora; todas as com promessa entraram.
    expect(kept.has('s000')).toBe(false);
    expect(kept.has('s001')).toBe(false);
    expect(kept.has(`s${String(total - 1).padStart(3, '0')}`)).toBe(true);
    expect(snapshot.missing).toContain('stops:truncated:2');
    expect(snapshot.notes.join(' ')).toContain(
      `acima do teto de ${MAX_CANDIDATE_STOPS}`,
    );
    // Leitura cheia limitada (teto + 1), leitura leve e a releitura das
    // escolhidas: nunca a filial inteira com relacoes.
    const pending = prisma.deliveryOrder.findMany.mock.calls
      .map(([args]) => args)
      .filter((args) =>
        (
          (args.where.status as { in?: unknown[] } | undefined)?.in ?? []
        ).includes('PENDING'),
      );
    expect(pending).toHaveLength(3);
    expect(pending[0].take).toBe(MAX_CANDIDATE_STOPS + 1);
    expect((pending[2].where.id as { in: string[] }).in.length).toBe(
      MAX_CANDIDATE_STOPS,
    );
  });

  it('ate o teto nao ha releitura nem missing de truncamento', async () => {
    const { snapshot, prisma } = await load({
      stops: [deliveryRow('a'), deliveryRow('b')],
    });
    expect(snapshot.stops).toHaveLength(2);
    expect(snapshot.missing.join(' ')).not.toContain('truncated');
    const pending = prisma.deliveryOrder.findMany.mock.calls.filter(([args]) =>
      (
        (args.where.status as { in?: unknown[] } | undefined)?.in ?? []
      ).includes('PENDING'),
    );
    expect(pending).toHaveLength(1);
  });
});

describe('ArrivalDataService — C02 agendado futuro fora do plano de agora (27/09/2026)', () => {
  it('link publico: scheduledFor alem da janela de preparo (padrao 40 min) fica fora; dentro da janela entra', async () => {
    const { snapshot } = await load({
      stops: [deliveryRow('agora'), deliveryRow('amanha'), deliveryRow('ja')],
      publicTickets: [
        { orderId: 'order-amanha', scheduledFor: at(180) },
        // 30 min a frente, janela de 40: o preparo ja comecou.
        { orderId: 'order-ja', scheduledFor: at(30) },
      ],
    });
    expect(snapshot.stops.map((s) => s.id)).toEqual(['agora', 'ja']);
    expect(snapshot.missing).toContain('stops:scheduled:1');
    expect(snapshot.notes).toContain(
      'agendamento: 1 entrega(s) com pedido agendado cujo preparo ainda nao comecou fora do plano (link publico: janela de 40 min; canal: inicio do preparo do parceiro)',
    );
  });

  it('a janela e a da filial (publicStorePrepMinutesMax): com 20 min, 30 min a frente ainda e futuro', async () => {
    const { snapshot } = await load({
      branch: {
        latitude: -23.55,
        longitude: -46.63,
        settings: { publicStorePrepMinutesMax: 20 },
      },
      stops: [deliveryRow('ja')],
      publicTickets: [{ orderId: 'order-ja', scheduledFor: at(30) }],
    });
    expect(snapshot.stops).toEqual([]);
    expect(snapshot.missing).toContain('stops:scheduled:1');
  });

  it('canal (iFood): a regra da comanda (`resolveScheduledPreparationStart`) — preparationStartAt futuro fica fora; sem ela, SCHEDULED so sai a partir de scheduledTo', async () => {
    const withLink = (
      id: string,
      link: {
        orderTiming: string | null;
        scheduledTo: Date | null;
        preparationStartAt: Date | null;
      },
    ) =>
      deliveryRow(
        id,
        {},
        { items: [item(`${id}-i1`)], kitchenTickets: [], channelLink: link },
      );
    const { snapshot } = await load({
      stops: [
        withLink('preparo-depois', {
          orderTiming: 'SCHEDULED',
          scheduledTo: at(90),
          preparationStartAt: at(10),
        }),
        withLink('preparo-comecou', {
          orderTiming: 'SCHEDULED',
          scheduledTo: at(90),
          preparationStartAt: at(-1),
        }),
        // Sem o campo do parceiro, o inicio da janela: nada de preparo
        // inventado ("40 min antes") — a mesma barreira da comanda.
        withLink('so-janela-futura', {
          orderTiming: 'SCHEDULED',
          scheduledTo: at(35),
          preparationStartAt: null,
        }),
        withLink('janela-vencida', {
          orderTiming: 'SCHEDULED',
          scheduledTo: at(-5),
          preparationStartAt: null,
        }),
        withLink('imediato', {
          orderTiming: 'IMMEDIATE',
          scheduledTo: null,
          preparationStartAt: null,
        }),
      ],
    });
    expect(snapshot.stops.map((s) => s.id)).toEqual([
      'preparo-comecou',
      'janela-vencida',
      'imediato',
    ]);
    expect(snapshot.missing).toContain('stops:scheduled:2');
  });

  it('sem pedido agendado, nada muda: nem missing nem nota de agendamento', async () => {
    const { snapshot } = await load({ stops: [deliveryRow('a')] });
    expect(snapshot.missing.join(' ')).not.toContain('scheduled');
    expect(snapshot.notes.join(' ')).not.toContain('agendamento');
  });
});

describe('ArrivalDataService — C08 logistica do parceiro fora do plano (27/09/2026)', () => {
  const withDeliveredBy = (
    id: string,
    deliveredBy: string | null | undefined,
    extra: Record<string, unknown> = {},
  ) =>
    deliveryRow(
      id,
      {},
      {
        items: [item(`${id}-i1`)],
        kitchenTickets: [],
        channelLink:
          deliveredBy === undefined
            ? null
            : {
                orderTiming: 'IMMEDIATE',
                scheduledTo: null,
                preparationStartAt: null,
                deliveredBy,
                ...extra,
              },
      },
    );

  it("deliveredBy === 'IFOOD' fica fora com missing stops:partner-logistics:<n> e nota; MERCHANT, nulo e sem vinculo sao frota propria", async () => {
    const { snapshot, prisma } = await load({
      stops: [
        withDeliveredBy('parceiro', 'IFOOD'),
        withDeliveredBy('merchant', 'MERCHANT'),
        withDeliveredBy('campo-nulo', null),
        withDeliveredBy('sem-vinculo', undefined),
      ],
    });
    expect(snapshot.stops.map((s) => s.id)).toEqual([
      'merchant',
      'campo-nulo',
      'sem-vinculo',
    ]);
    expect(snapshot.missing).toContain('stops:partner-logistics:1');
    expect(snapshot.notes).toContain(
      'logistica do parceiro: 1 entrega(s) com entregador do parceiro (iFood) fora do plano; a frota da casa nao as leva',
    );
    // A parada do parceiro nem entra na consulta de agendamento do link.
    const ticketWhere = prisma.publicOrderTicket.findMany.mock.calls[0][0]
      .where as { orderId: { in: string[] } };
    expect(ticketWhere.orderId.in).not.toContain('order-parceiro');
  });

  it('do parceiro E agendada conta uma vez, como do parceiro', async () => {
    const { snapshot } = await load({
      stops: [
        withDeliveredBy('parceiro-agendado', 'IFOOD', {
          orderTiming: 'SCHEDULED',
          scheduledTo: at(180),
          preparationStartAt: at(120),
        }),
        withDeliveredBy('casa', 'MERCHANT'),
      ],
    });
    expect(snapshot.stops.map((s) => s.id)).toEqual(['casa']);
    expect(snapshot.missing).toContain('stops:partner-logistics:1');
    expect(snapshot.missing.join(' ')).not.toContain('scheduled');
  });

  it('sem entrega do parceiro nada muda: nem missing nem nota de logistica', async () => {
    const { snapshot } = await load({
      stops: [withDeliveredBy('casa', 'MERCHANT')],
    });
    expect(snapshot.missing.join(' ')).not.toContain('partner-logistics');
    expect(snapshot.notes.join(' ')).not.toContain('logistica do parceiro');
  });
});

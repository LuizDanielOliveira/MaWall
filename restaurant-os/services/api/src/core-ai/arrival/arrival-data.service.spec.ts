import {
  ArrivalDataService,
  PREP_SAMPLE_SOURCE,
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
  /** A corrida MAIS RECENTE de cada entregador (base `returned`, 8.2). */
  latestRuns?: Array<{ courierId: string; returnedAt: Date | null }>;
  dispatched?: Array<{ courierId: string; returnDueAt: Date | null }>;
  stations?: Array<{ id: string }>;
  activeTickets?: Array<{
    orderId: string;
    kitchenStationId: string;
    createdAt: Date;
  }>;
  finishedTickets?: unknown[];
  publicTickets?: Array<{ orderId: string; scheduledFor: Date | null }>;
  /** Regras e embalagens de qualidade ATIVAS da filial (8.5). */
  qualityRules?: unknown[];
  packaging?: unknown[];
  /** Produtos e categorias que existem na filial (alvo das regras). */
  products?: Array<{ id: string }>;
  categories?: Array<{ id: string }>;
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
        findFirst: jest.fn((args: { where: Record<string, unknown> }) => {
          wheres.push(args.where);
          return Promise.resolve(
            (seed.latestRuns ?? []).find(
              (run) => run.courierId === args.where.courierId,
            ) ?? null,
          );
        }),
      },
      kitchenStation: { findMany: jest.fn(remember(seed.stations ?? [])) },
      sinapseQualityRule: {
        findMany: jest.fn(remember(seed.qualityRules ?? [])),
      },
      sinapsePackagingProfile: {
        findMany: jest.fn(remember(seed.packaging ?? [])),
      },
      product: { findMany: jest.fn(remember(seed.products ?? [])) },
      category: { findMany: jest.fn(remember(seed.categories ?? [])) },
      kitchenTicket: {
        findMany: jest.fn((args: { where: Record<string, unknown> }) => {
          wheres.push(args.where);
          return Promise.resolve(
            statusIn(args.where).includes('OPEN')
              ? (seed.activeTickets ?? [])
              : (seed.finishedTickets ?? []).filter((row) =>
                  passaNoPronto(args.where, row),
                ),
          );
        }),
      },
    },
  };
}

/**
 * Pronto pelo tempo (15/11/2026): o filtro de `readyHow` como o Postgres o
 * aplica. `{ readyHow: null }` casa so o NULL; o valor literal casa so ele; e
 * `{ not: x }` / `{ in: [...] }` NUNCA casam o NULL (no SQL, `NULL <> x` nao
 * e verdadeiro). Linha sem o campo (as sementes de antes) e NULL, o legado.
 */
function passaNoPronto(where: Record<string, unknown>, row: unknown): boolean {
  const readyHow =
    (row as { readyHow?: string | null } | null)?.readyHow ?? null;
  const casa = (clausula: unknown): boolean => {
    if (clausula === null) return readyHow === null;
    if (typeof clausula === 'string') return readyHow === clausula;
    if (clausula && typeof clausula === 'object') {
      const filtro = clausula as { not?: unknown; in?: unknown[] };
      if ('not' in filtro) {
        return readyHow !== null && readyHow !== filtro.not;
      }
      if (Array.isArray(filtro.in)) {
        return readyHow !== null && filtro.in.includes(readyHow);
      }
    }
    return true;
  };
  if ('readyHow' in where && !casa(where.readyHow)) return false;
  const ou = where.OR as Array<Record<string, unknown>> | undefined;
  if (
    Array.isArray(ou) &&
    !ou.some((ramo) => !('readyHow' in ramo) || casa(ramo.readyHow))
  ) {
    return false;
  }
  return true;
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
    productId?: string;
  } = {},
) {
  return {
    id,
    quantity: partial.quantity ?? 1,
    productId: partial.productId ?? `prod-${id}`,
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
    /** `Order.status`; ausente = a leitura nao trouxe (leniencia do despacho). */
    status?: string;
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

  it('8.8: a faixa P80 da previsao viaja no retrato (sem o piso do minuto); pronto observado nao tem faixa', async () => {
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
        deliveryRow(
          'b',
          {},
          {
            items: [item('b-i1')],
            kitchenTickets: [ticket('READY', { readyAt: at(-8) })],
          },
        ),
      ],
    });
    // Base `rule`: sem amostra, o P80 repete a mediana — a hora da regra, e
    // nao o minuto arredondado que o planejador usa.
    expect(snapshot.stops[0]).toMatchObject({
      readyBasis: 'forecast',
      readyAt: '2026-09-26T12:07:00.000Z',
      readyAtP80: '2026-09-26T12:06:30.000Z',
    });
    expect(snapshot.stops[1]).toMatchObject({
      readyBasis: 'observed',
      readyAtP80: null,
    });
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

  it('pronto pelo tempo: a media por estacao conta o pronto NULL (legado) e o KITCHEN; o EARLY e o TIME_CONFIRMED ficam fora', async () => {
    const pronta = (readyHow: string | null, minutos: number) => ({
      ...ticket('READY', {
        stationId: 'st-forno',
        startedAt: at(-60),
        readyAt: at(-60 + minutos),
      }),
      readyHow,
      items: [],
    });
    const { snapshot, prisma } = await load({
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
      ],
      // 8 min medidos pela cozinha (legado e KITCHEN). O EARLY de 1 min e o
      // TIME_CONFIRMED de 1 min, se entrassem, puxariam a media para 4,5.
      finishedTickets: [
        pronta(null, 8),
        pronta('KITCHEN', 8),
        pronta(null, 8),
        pronta('EARLY', 1),
        pronta('TIME_CONFIRMED', 1),
        pronta('EARLY', 1),
      ],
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

    // A consulta da amostra pede o pronto da cozinha e o legado por `OR`,
    // nunca por `{ not: ... }` (que deixaria o NULL de fora no SQL).
    const amostra = prisma.kitchenTicket.findMany.mock.calls
      .map(([args]) => args.where)
      .find((where) =>
        ((where.status as { in?: unknown[] } | undefined)?.in ?? []).includes(
          'READY',
        ),
      );
    expect(amostra?.OR).toEqual([{ readyHow: null }, { readyHow: 'KITCHEN' }]);
    expect(amostra).not.toHaveProperty('readyHow');

    // Mesma conta da fila com 8 min medidos: 2 x 8 / 2 = 8 de fila + 10 de
    // regra = 12:18. Com o EARLY e o TIME_CONFIRMED dentro, a media cairia
    // para 4,5 e a fila encolheria: a hora sairia antes de 12:18.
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
    // (fallback), kitchenStation, kitchenTicket x2, desde 27/09/2026
    // (C02) publicOrderTicket (agendamento do link publico) e, desde 8.2, a
    // presenca de quem voltou: a ultima corrida por entregador em rota e as
    // paradas dele ainda DISPATCHED; desde 8.5, as regras e as embalagens de
    // qualidade ativas da filial (os alvos so sao lidos quando ha regra).
    expect(wheres).toHaveLength(13);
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

describe('ArrivalDataService — 8.2 prontidao pelo predicado do despacho (V3-AI04)', () => {
  const prontas = () => [
    ticket('READY', { readyAt: at(-8) }),
    ticket('DELIVERED', { readyAt: at(-3), deliveredAt: at(-1) }),
  ];

  it('comandas prontas e pedido READY: observado, com a hora das comandas', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          { status: 'READY', items: [item('a-i1')], kitchenTickets: prontas() },
        ),
      ],
    });
    expect(snapshot.stops[0]).toMatchObject({
      readyAt: at(-3).toISOString(),
      readyBasis: 'observed',
      forecastExpired: false,
    });
  });

  it('comandas prontas mas pedido ainda IN_PREPARATION (o despacho recusaria): NAO e observado — previsao, com nota', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            status: 'IN_PREPARATION',
            items: [item('a-i1')],
            kitchenTickets: prontas(),
          },
        ),
      ],
    });
    const stop = snapshot.stops[0];
    expect(stop.readyBasis).toBe('forecast');
    expect(Date.parse(stop.readyAt!)).toBeGreaterThanOrEqual(NOW.getTime());
    expect(stop.notes).toContain(
      'comandas prontas, mas o pedido ainda nao esta PRONTO para o despacho (Order.status): previsao, nao fato',
    );
  });

  it('pedido READY com comanda ainda aberta: pronto sem hora nao vira "agora" — desconhecido, dito', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            status: 'READY',
            items: [item('a-i1')],
            kitchenTickets: [ticket('OPEN')],
          },
        ),
      ],
    });
    expect(snapshot.stops[0]).toMatchObject({
      readyAt: null,
      readyBasis: 'unknown',
      forecastExpired: false,
    });
    expect(snapshot.stops[0].notes).toContain(
      'pedido PRONTO para o despacho sem hora de comanda: prontidao sem hora',
    );
    expect(snapshot.missing).toContain('stop:a:readyAt');
  });

  it('forecastExpired: previsao vencida com a comanda em preparo e true; previsao futura e fato sao false', async () => {
    const emPreparo = (startedAt: Date) => ({
      status: 'IN_PREPARATION',
      items: [item('x-i1', { stationId: 'st-forno', prepMinutes: 10 })],
      kitchenTickets: [
        ticket('IN_PREPARATION', { stationId: 'st-forno', startedAt }),
      ],
    });
    const { snapshot } = await load({
      stations: [{ id: 'st-forno' }],
      stops: [
        deliveryRow('vencida', {}, emPreparo(at(-25))),
        deliveryRow('futura', {}, emPreparo(at(-4))),
        deliveryRow(
          'pronta',
          {},
          {
            status: 'READY',
            items: [item('p-i1')],
            kitchenTickets: prontas(),
          },
        ),
      ],
    });
    const byId = new Map(snapshot.stops.map((s) => [s.id, s]));
    expect(byId.get('vencida')).toMatchObject({
      readyBasis: 'forecast',
      forecastExpired: true,
    });
    // A hora continua presa em "agora" (arredondada): so o sinal diz que venceu.
    expect(Date.parse(byId.get('vencida')!.readyAt!)).toBeGreaterThanOrEqual(
      NOW.getTime(),
    );
    expect(byId.get('futura')).toMatchObject({
      readyBasis: 'forecast',
      forecastExpired: false,
    });
    expect(byId.get('pronta')?.forecastExpired).toBe(false);
  });

  it('20.3: a fonte das amostras de preparo e rotulada como aproximacao (ticket-duration-approx)', async () => {
    const { snapshot } = await load({ stops: [deliveryRow('a')] });
    expect(PREP_SAMPLE_SOURCE).toBe('ticket-duration-approx');
    expect(snapshot.notes.join(' ')).toContain(
      'preparo: amostra ticket-duration-approx',
    );
  });
});

describe('ArrivalDataService — 8.2 presenca de quem voltou (V3-AI04)', () => {
  it('ON_ROUTE com a ultima corrida recolhida (returnedAt) e nenhuma parada DISPATCHED: presente, base returned, agora', async () => {
    const { snapshot } = await load({
      couriers: [{ id: 'k-voltou', status: 'ON_ROUTE' }],
      latestRuns: [{ courierId: 'k-voltou', returnedAt: at(-2) }],
      runs: [],
      dispatched: [],
    });
    expect(snapshot.couriers[0]).toMatchObject({
      id: 'k-voltou',
      status: 'ON_ROUTE',
      availableAt: NOW.toISOString(),
      availableBasis: 'returned',
    });
    expect(snapshot.missing).not.toContain('courier:k-voltou:availableAt');
  });

  it('volta registrada mas outra parada dele ainda DISPATCHED: nao e presenca — segue a previsao', async () => {
    const { snapshot } = await load({
      couriers: [{ id: 'k-rua', status: 'ON_ROUTE' }],
      latestRuns: [{ courierId: 'k-rua', returnedAt: at(-2) }],
      runs: [{ courierId: 'k-rua', returnDueAt: at(12) }],
      dispatched: [{ courierId: 'k-rua', returnDueAt: at(12) }],
    });
    expect(snapshot.couriers[0]).toMatchObject({
      availableAt: at(12).toISOString(),
      availableBasis: 'run.returnDueAt',
    });
  });

  it('ultima corrida sem returnedAt (so relato ou nada): nao e presenca', async () => {
    const { snapshot } = await load({
      couriers: [{ id: 'k-rua', status: 'ON_ROUTE' }],
      latestRuns: [{ courierId: 'k-rua', returnedAt: null }],
      runs: [{ courierId: 'k-rua', returnDueAt: at(-5) }],
      dispatched: [],
    });
    expect(snapshot.couriers[0]).toMatchObject({
      availableAt: at(-5).toISOString(),
      availableBasis: 'run.returnDueAt',
    });
  });
});

describe('ArrivalDataService — 8.4 capacidade por entregador (V3-AI03)', () => {
  it('o cadastro do entregador vence o padrao da filial, que vence o do sistema; cada numero diz de onde veio', async () => {
    const fake = fakePrisma({
      couriers: [
        { id: 'k-proprio', status: 'AVAILABLE' },
        { id: 'k-meio', status: 'AVAILABLE' },
        { id: 'k-herda', status: 'AVAILABLE' },
      ],
    });
    // O falso devolve o que a semente diz; aqui com as colunas de 8.4.
    fake.prisma.courier.findMany = jest.fn(() =>
      Promise.resolve([
        { id: 'k-proprio', status: 'AVAILABLE', capacityUnits: 8, maxStops: 2 },
        { id: 'k-meio', status: 'AVAILABLE', capacityUnits: null, maxStops: 3 },
        {
          id: 'k-herda',
          status: 'AVAILABLE',
          capacityUnits: null,
          maxStops: null,
        },
      ]),
    ) as never;
    const service = new ArrivalDataService(fake.prisma as never);
    const filial = await service.loadBranchSnapshot(TENANT, BRANCH, NOW, {
      stationParallelism: 2,
      prepFallbackMinutes: 15,
      estimateSpeedKmh: 25,
      defaultCapacityUnits: 5,
      defaultMaxStops: 6,
      defaultsSource: 'BRANCH',
    });
    const byId = new Map(filial.couriers.map((c) => [c.id, c]));
    expect(byId.get('k-proprio')).toMatchObject({
      capacityUnits: 8,
      capacitySource: 'COURIER',
      maxStops: 2,
      maxStopsSource: 'COURIER',
    });
    expect(byId.get('k-meio')).toMatchObject({
      capacityUnits: 5,
      capacitySource: 'BRANCH',
      maxStops: 3,
      maxStopsSource: 'COURIER',
    });
    expect(byId.get('k-herda')).toMatchObject({
      capacityUnits: 5,
      capacitySource: 'BRANCH',
      maxStops: 6,
      maxStopsSource: 'BRANCH',
    });
    expect(filial.notes.join(' ')).toContain('itens (aprox.');

    // Sem linha da filial: os numeros de sempre, ditos como do sistema.
    const sistema = await service.loadBranchSnapshot(TENANT, BRANCH, NOW);
    expect(sistema.couriers.find((c) => c.id === 'k-herda')).toMatchObject({
      capacityUnits: COURIER_CAPACITY_UNITS_DEFAULT,
      capacitySource: 'SYSTEM',
      maxStops: COURIER_MAX_STOPS_DEFAULT,
      maxStopsSource: 'SYSTEM',
    });
  });
});

describe('ArrivalDataService — 8.5 qualidade: perfis da filial chegam a parada (V3-AI05)', () => {
  const hotBox = {
    id: 'pack-hot',
    name: 'Caixa termica',
    maxMinutesAfterReady: 20,
    tags: ['QUENTE'],
    incompatibleTags: ['CONGELADO'],
    isActive: true,
  };
  const categoryRule = {
    id: 'rule-cat',
    targetType: 'CATEGORY',
    targetId: 'cat-pizza',
    packagingProfileId: 'pack-hot',
    maxMinutesAfterReady: 10,
    tags: [],
    isActive: true,
  };

  it('sem regra: parada sem perfil, nota de UNKNOWN, e os alvos nem sao lidos', async () => {
    const fake = await load({ stops: [deliveryRow('a')] });
    expect(fake.snapshot.stops[0].quality).toEqual({
      packagingIds: [],
      qualityLimitSec: null,
      loadTags: [],
      incompatibleLoadTags: [],
      incompatibleInStop: [],
    });
    expect(fake.snapshot.qualityProfiles).toEqual([]);
    expect(fake.snapshot.notes).toContain(
      'qualidade: nenhuma regra ativa na filial; nivel na chegada desconhecido (UNKNOWN), sem numero inventado',
    );
    expect(fake.prisma.product.findMany).not.toHaveBeenCalled();
    expect(fake.prisma.category.findMany).not.toHaveBeenCalled();
  });

  it('regra da categoria com embalagem: limite = o menor (10), marcas e ids nao vazios; so regras e embalagens ATIVAS, recortadas', async () => {
    const fake = await load({
      stops: [deliveryRow('a')],
      qualityRules: [categoryRule],
      packaging: [hotBox],
      categories: [{ id: 'cat-pizza' }],
    });
    const quality = fake.snapshot.stops[0].quality;
    expect(quality.qualityLimitSec).toBe(600);
    expect(quality.loadTags).toEqual(['QUENTE']);
    expect(quality.incompatibleLoadTags).toEqual(['CONGELADO']);
    expect(quality.packagingIds).toHaveLength(1);
    expect(fake.snapshot.qualityProfiles.map((p) => p.id)).toEqual(
      quality.packagingIds,
    );
    for (const mock of [
      fake.prisma.sinapseQualityRule.findMany,
      fake.prisma.sinapsePackagingProfile.findMany,
    ]) {
      expect(mock.mock.calls[0][0].where).toEqual({
        tenantId: TENANT,
        branchId: BRANCH,
        isActive: true,
      });
    }
    expect(fake.prisma.category.findMany.mock.calls[0][0].where).toEqual({
      tenantId: TENANT,
      branchId: BRANCH,
      id: { in: ['cat-pizza'] },
    });
  });

  it('a regra do PRODUTO vence a da CATEGORIA', async () => {
    const fake = await load({
      stops: [
        deliveryRow(
          'a',
          {},
          {
            items: [item('a-i1', { productId: 'prod-marg' })],
            kitchenTickets: [],
          },
        ),
      ],
      qualityRules: [
        categoryRule,
        {
          id: 'rule-prod',
          targetType: 'PRODUCT',
          targetId: 'prod-marg',
          packagingProfileId: null,
          maxMinutesAfterReady: 30,
          tags: ['FRITO'],
          isActive: true,
        },
      ],
      packaging: [hotBox],
      categories: [{ id: 'cat-pizza' }],
      products: [{ id: 'prod-marg' }],
    });
    expect(fake.snapshot.stops[0].quality).toMatchObject({
      qualityLimitSec: 1800,
      loadTags: ['FRITO'],
      incompatibleLoadTags: [],
    });
  });

  it('regra cujo alvo sumiu da filial e ignorada e dita: quality:rule:<id>:target-missing', async () => {
    const fake = await load({
      stops: [deliveryRow('a')],
      qualityRules: [categoryRule],
      packaging: [hotBox],
      categories: [],
    });
    expect(fake.snapshot.missing).toContain(
      'quality:rule:rule-cat:target-missing',
    );
    expect(fake.snapshot.stops[0].quality.packagingIds).toEqual([]);
    expect(fake.snapshot.notes).toContain(
      'qualidade: nenhuma regra ativa com alvo existente; nivel na chegada desconhecido (UNKNOWN)',
    );
  });
});

describe('ArrivalDataService — 8.7 a linha como a aplicacao vai conferir', () => {
  it('PD5: a parada ASSIGNED sai fixada em quem a tem, com a versao da linha; a PENDING nao tem pino', async () => {
    const { snapshot } = await load({
      stops: [
        deliveryRow('a', { status: 'PENDING', courierId: null, version: 3 }),
        deliveryRow('b', { status: 'ASSIGNED', courierId: 'k7', version: 8 }),
      ],
    });
    expect(
      snapshot.stops.map((s) => ({
        id: s.id,
        status: s.status,
        version: s.version,
        pinnedCourierId: s.pinnedCourierId,
      })),
    ).toEqual([
      { id: 'a', status: 'PENDING', version: 3, pinnedCourierId: null },
      { id: 'b', status: 'ASSIGNED', version: 8, pinnedCourierId: 'k7' },
    ]);
  });
});

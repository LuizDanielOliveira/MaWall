import { DeliveryService } from './delivery.service';

const now = new Date('2026-09-05T04:00:00.000Z');
const dayStart = new Date('2026-09-05T03:00:00.000Z');
const branch = {
  name: 'Loja',
  latitude: -23.5,
  longitude: -47.4,
  addressLabel: 'Centro',
  deliveryConfig: null,
  timezone: 'America/Sao_Paulo',
};

function row(id: string, status: 'PENDING' | 'DISPATCHED' | 'DELIVERED') {
  return {
    id,
    version: 2,
    code: `#${id}`,
    customerName: 'Cliente',
    phone: '15000000000',
    addressLine: 'Rua Um',
    neighborhood: 'Centro',
    latitude: -23.501,
    longitude: -47.401,
    items: [{ name: 'Prato', qty: 1 }],
    totalCents: 2500,
    status,
    courierId: status === 'PENDING' ? null : 'courier',
    routeSeq: null,
    distanceMeters: null,
    plannedLegMeters: null,
    etaMinutes: 10,
    plannedEtaMinutes: null,
    placedAt: new Date('2026-09-05T03:10:00.000Z'),
    promisedAt: null,
    promisedDeadlineAt: null,
    dispatchedAt:
      status === 'PENDING' ? null : new Date('2026-09-05T03:30:00.000Z'),
    deliveredAt:
      status === 'DELIVERED' ? new Date('2026-09-05T03:50:00.000Z') : null,
    routeGeometry: [
      [-47.4, -23.5],
      [-47.401, -23.501],
    ],
    routeDurationSec: 600,
    routeSource: 'mapbox',
    routeChoiceIndex: 0,
    routeLabel: 'Mais rápida',
    routeCongestion: 'LOW',
    deliveryFeeCents: 500,
    returnDistanceMeters: 300,
    totalTravelMeters: 600,
    returnRouteDurationSec: 60,
    arrivedAt: null,
    settledAt:
      status === 'DELIVERED' ? new Date('2026-09-05T03:50:00.000Z') : null,
    returnedAt: null as Date | null,
    paymentStatus: status === 'DELIVERED' ? 'PREPAID' : 'PENDING',
    paymentMethod: null,
    amountReceivedCents: null,
    changeCents: 0,
    channelDriverRequest: { status: 'ASSIGNED' },
  };
}

interface ReadQuery {
  where: Record<string, unknown>;
  select?: Record<string, unknown>;
  take?: number;
}

function readMock<T>(value: T) {
  return jest.fn<Promise<T>, [ReadQuery]>().mockResolvedValue(value);
}

function fixture(includeReturned = false, historyCount = 2) {
  const active = [row('pending', 'PENDING'), row('out', 'DISPATCHED')];
  const awaiting = row('awaiting', 'DELIVERED');
  const previousDay = {
    ...row('yesterday', 'DELIVERED'),
    placedAt: new Date('2026-09-04T23:00:00.000Z'),
    deliveredAt: new Date('2026-09-05T02:50:00.000Z'),
  };
  const current = [...active, awaiting, previousDay];
  const closed = Array.from({ length: historyCount }, (_, index) => ({
    ...row(`closed-${index}`, 'DELIVERED'),
    returnedAt: now,
  }));
  const history = closed.map((d) => {
    if (includeReturned) {
      const compact: Partial<typeof d> = { ...d };
      delete compact.routeGeometry;
      return compact;
    }
    return {
      latitude: d.latitude,
      longitude: d.longitude,
      totalCents: d.totalCents,
      deliveryFeeCents: d.deliveryFeeCents,
      placedAt: d.placedAt,
    };
  });
  const prisma = {
    branch: { findFirst: readMock(branch) },
    courier: {
      findMany: readMock([
        { id: 'courier', name: 'Ana', status: 'BUSY', isActive: true },
      ]),
    },
    // O link do entregador (18/09/2026): a lista de entregadores do overview
    // passou a carregar `linkActive`/`position`; sem link vivo, tudo fechado.
    courierRunToken: { findMany: readMock<unknown[]>([]) },
    // As corridas saem no MESMO retrato das entregas (Entregas V3, 5.1):
    // nenhuma corrida persistida nem cancelada na rua nesta filial.
    deliveryRun: { findMany: readMock<unknown[]>([]) },
    // As ocorrencias ativas da filial (Entregas V3 4.8): a pilula da doca.
    // Nenhuma nesta filial.
    deliveryIncident: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    deliveryOrder: {
      findMany: readMock<unknown[]>([])
        .mockResolvedValueOnce(current)
        .mockResolvedValueOnce(history),
      groupBy: readMock<unknown[]>([]),
      aggregate: readMock<unknown>({}),
      count: readMock(0),
    },
  };
  const transactionalPrisma = {
    ...prisma,
    $transaction: jest.fn(
      async (read: (tx: typeof prisma) => Promise<unknown>) => read(prisma),
    ),
  };
  const service = new DeliveryService(
    transactionalPrisma as never,
    { hasLiveTraffic: true, publicMapboxToken: 'pk.public' } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return {
    service,
    prisma: transactionalPrisma,
    current,
    closed,
    active,
    awaiting,
  };
}

describe('a fila de acerto pergunta pelo carimbo do dinheiro', () => {
  /*
   * A FORMA QUE AGORA EXISTE: entregue, e sem acerto. Ate 19/09/2026 nenhum
   * caminho de producao a gravava — este bloco foi escrito ANTES do toque do
   * motoboy, para que o contador ja estivesse pronto no dia em que ela
   * nascesse. Esse dia chegou. Preso ao status `DISPATCHED`, este contador
   * zeraria no segundo em que ele tocasse em "entreguei", justamente quando o
   * dinheiro esta mais longe da gaveta.
   */
  it('a entrega marcada como entregue e sem baixa CONTA como acerto pendente, e NAO como volta', async () => {
    const h = fixture();
    const naRua = { ...h.awaiting, id: 'na-rua', settledAt: null };
    h.prisma.deliveryOrder.findMany
      .mockReset()
      .mockResolvedValueOnce([...h.current, naRua])
      .mockResolvedValueOnce([]);

    const data = await h.service.mapSnapshot('tenant', 'branch', false, now);

    // A despachada de sempre MAIS a que o motoboy marcou e nao prestou contas.
    expect(data.stats.awaitingSettlement).toBe(2);

    /*
     * "VOLTANDO" E DEPOIS DA GAVETA (19/09/2026).
     *
     * Este numero dizia 3 e passou a dizer 2, e a mudanca e de SIGNIFICADO,
     * nao de rigor. A entrega que o motoboy acabou de marcar nao esta
     * voltando do ponto de vista da loja: a loja ainda nao recebeu nada dela.
     * Ela esta em "Em rota", esperando ser recebida, e ja tem contador
     * proprio — o de cima. Conta-la aqui a poria em DUAS faixas ao mesmo
     * tempo, e uma delas ("Voltando") e onde o operador procura quem ja
     * acertou.
     *
     * A prova de que a asserção nao afrouxou esta na comparacao abaixo: a
     * entrega na rua nao mexe UM no contador de volta.
     */
    expect(data.stats.awaitingReturn).toBe(2);

    const semNaRua = fixture();
    semNaRua.prisma.deliveryOrder.findMany
      .mockReset()
      .mockResolvedValueOnce([...semNaRua.current])
      .mockResolvedValueOnce([]);
    const base = await semNaRua.service.mapSnapshot(
      'tenant',
      'branch',
      false,
      now,
    );
    expect(data.stats.awaitingReturn).toBe(base.stats.awaitingReturn);
    // E ela mexe exatamente UM na fila de acerto, que e onde ela mora.
    expect(data.stats.awaitingSettlement).toBe(
      base.stats.awaitingSettlement + 1,
    );
  });

  it('entregue E baixada continua FORA da fila de acerto', async () => {
    const h = fixture();

    const data = await h.service.mapSnapshot('tenant', 'branch', false, now);

    expect(data.stats.awaitingSettlement).toBe(1);
  });
});

describe('lightweight delivery map reads', () => {
  it('keeps all actionable deliveries across midnight and exact totals without shipping closed history', async () => {
    const h = fixture();
    const data = await h.service.mapSnapshot('tenant', 'branch', false, now);
    expect(data.deliveries.map((d) => d.id)).toEqual([
      'pending',
      'out',
      'awaiting',
      'yesterday',
    ]);
    expect(h.prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: 'RepeatableRead',
    });
    expect(data.stats).toEqual({
      pending: 1,
      assigned: 0,
      dispatched: 1,
      deliveredToday: 3,
      awaitingSettlement: 1,
      awaitingReturn: 2,
      // Sem `returnDueAt` gravado nao ha atraso: o relogio so acusa quem
      // teve previsao (relato da ultima parada + volta medida).
      awaitingReturnLate: 0,
      pendingValueCents: 2500,
      avgTicketCents: 2500,
      feesTodayCents: 2500,
      // A pilula da doca (Entregas V3 4.8): nenhuma ocorrencia ativa aqui.
      openIncidents: 0,
    });
    expect(data.couriers[0].activeCount).toBe(3);
    // Sem link vivo o painel nao inventa posicao nem "visto por ultimo".
    expect(data.couriers[0]).toMatchObject({
      linkActive: false,
      lastSeenAt: null,
      lastPositionAt: null,
      position: null,
    });
    expect(
      data.intel.zoneStats.reduce((sum, zone) => sum + zone.count, 0),
    ).toBe(5);
    expect(data.deliveries.find((d) => d.id === 'out')).toMatchObject({
      version: 2,
      items: [{ name: 'Prato', qty: 1 }],
      routeGeometry: [
        [-47.4, -23.5],
        [-47.401, -23.501],
      ],
      paymentStatus: 'PENDING',
      channelDriverStatus: 'ASSIGNED',
    });
    expect(h.prisma.deliveryOrder.findMany).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: {
          tenantId: 'tenant',
          branchId: 'branch',
          OR: [
            { status: { in: ['PENDING', 'ASSIGNED', 'DISPATCHED'] } },
            {
              status: 'DELIVERED',
              returnedAt: null,
              OR: [
                { courierId: { not: null } },
                { deliveredAt: { gte: dayStart } },
              ],
            },
          ],
        },
      }),
    );
    expect(h.prisma.deliveryOrder.findMany).toHaveBeenNthCalledWith(2, {
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        status: 'DELIVERED',
        returnedAt: { not: null },
        deliveredAt: { gte: dayStart },
      },
      select: {
        latitude: true,
        longitude: true,
        totalCents: true,
        deliveryFeeCents: true,
        placedAt: true,
      },
    });
  });

  it('returns every explicitly requested completed pin without historical geometry or truncated totals', async () => {
    const hidden = fixture(false, 120);
    const visible = fixture(true, 120);
    const [a, b] = await Promise.all([
      hidden.service.mapSnapshot('tenant', 'branch', false, now),
      visible.service.mapSnapshot('tenant', 'branch', true, now),
    ]);
    expect(a.deliveries).toHaveLength(4);
    expect(b.deliveries).toHaveLength(124);
    expect(b.stats).toEqual(a.stats);
    expect(b.intel.zoneStats).toEqual(a.intel.zoneStats);
    expect(
      b.deliveries
        .filter((d) => d.returnedAt)
        .every((d) => d.routeGeometry === null),
    ).toBe(true);
    const historyQuery = visible.prisma.deliveryOrder.findMany.mock.calls[1][0];
    expect(historyQuery.select?.routeGeometry).toBeUndefined();
    expect(historyQuery.take).toBeUndefined();
  });

  it('preserves the legacy overview contract', async () => {
    const h = fixture();
    h.prisma.deliveryOrder.findMany
      .mockReset()
      .mockResolvedValue([...h.active, h.awaiting, ...h.closed]);
    const result = await h.service.overview('tenant', 'branch', now);
    expect(result.deliveries).toHaveLength(5);
    expect(result.stats.deliveredToday).toBe(3);
    expect(result.stats.awaitingReturn).toBe(1);
    expect(h.prisma.deliveryOrder.findMany).toHaveBeenCalledTimes(1);
  });

  it('computes summary totals and late count without couriers, geometry or route optimization', async () => {
    const h = fixture();
    h.prisma.deliveryOrder.findMany
      .mockReset()
      .mockResolvedValue([h.active[1]]);
    h.prisma.deliveryOrder.groupBy.mockResolvedValue([
      { status: 'PENDING', _count: { _all: 1 }, _sum: { totalCents: 2500 } },
      { status: 'DISPATCHED', _count: { _all: 1 }, _sum: { totalCents: 2500 } },
      { status: 'DELIVERED', _count: { _all: 3 }, _sum: { totalCents: 7500 } },
    ]);
    h.prisma.deliveryOrder.aggregate.mockResolvedValue({
      _sum: { deliveryFeeCents: 2500 },
    });
    /*
     * DUAS CONTAGENS DIFERENTES, e o duble precisa saber distingui-las: o
     * `summary` conta volta pendente (por `returnedAt`) e acerto pendente (por
     * `settledAt`). Devolver o mesmo numero para as duas era o que mascarava a
     * segunda pergunta.
     */
    h.prisma.deliveryOrder.count.mockImplementation((args: ReadQuery) =>
      Promise.resolve(args.where.settledAt === null ? 1 : 2),
    );
    const summary = await h.service.summary('tenant', 'branch', now);
    const map = await fixture().service.mapSnapshot(
      'tenant',
      'branch',
      false,
      now,
    );
    expect(summary.stats).toEqual(map.stats);
    expect(summary.lateCount).toBe(map.intel.late.length);
    expect(summary.lateCount).toBe(1);
    expect(h.prisma.deliveryOrder.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        status: 'DELIVERED',
        returnedAt: null,
        OR: [{ courierId: { not: null } }, { deliveredAt: { gte: dayStart } }],
      },
    });
    // ACERTO PENDENTE E PERGUNTA DE DINHEIRO: quem responde e `settledAt`. O
    // status so delimita quem ja saiu da loja — entrega parada na bancada
    // tambem esta sem acerto, mas o dinheiro dela nunca foi para a rua.
    expect(h.prisma.deliveryOrder.count).toHaveBeenCalledWith({
      where: {
        tenantId: 'tenant',
        branchId: 'branch',
        status: { in: ['DISPATCHED', 'DELIVERED'] },
        settledAt: null,
      },
    });
    expect(h.prisma.courier.findMany).not.toHaveBeenCalled();
    expect(h.prisma.deliveryOrder.findMany.mock.calls[0][0].select).toEqual({
      id: true,
      dispatchedAt: true,
      etaMinutes: true,
      plannedEtaMinutes: true,
      latitude: true,
      longitude: true,
    });
    for (const mock of [
      h.prisma.deliveryOrder.findMany,
      h.prisma.deliveryOrder.groupBy,
      h.prisma.deliveryOrder.aggregate,
      h.prisma.deliveryOrder.count,
    ]) {
      expect(mock.mock.calls[0][0].where).toMatchObject({
        tenantId: 'tenant',
        branchId: 'branch',
      });
    }
  });
});

describe('o contrato U04 do DTO da entrega (27/09/2026)', () => {
  it('toda entrega do map-snapshot e do overview carrega kitchenState, kitchenReadyAt e scheduledFor — nulos quando nao ha pedido', async () => {
    const h = fixture();
    const snapshot = await h.service.mapSnapshot(
      'tenant',
      'branch',
      false,
      now,
    );
    const legado = fixture();
    legado.prisma.deliveryOrder.findMany
      .mockReset()
      .mockResolvedValue([...legado.active, legado.awaiting]);
    const overview = await legado.service.overview('tenant', 'branch', now);

    for (const entrega of [...snapshot.deliveries, ...overview.deliveries]) {
      // As linhas desta bancada nao tem pedido: nada de cozinha nem agenda, e
      // o servidor nao inventa "pronto" nem "para agora" no lugar.
      expect({
        id: entrega.id,
        kitchenState: entrega.kitchenState,
        kitchenReadyAt: entrega.kitchenReadyAt,
        scheduledFor: entrega.scheduledFor,
      }).toEqual({
        id: entrega.id,
        kitchenState: null,
        kitchenReadyAt: null,
        scheduledFor: null,
      });
    }
    expect(snapshot.deliveries.length).toBeGreaterThan(0);
    expect(overview.deliveries.length).toBeGreaterThan(0);
  });
});

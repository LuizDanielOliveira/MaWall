import {
  dispatchNotBeforeOf,
  isPartnerLogistics,
  kitchenReadinessOf,
  scheduledForOf,
} from './delivery-kitchen-schedule';
import { DeliveryService } from './delivery.service';

/**
 * U04 (27/09/2026) — A COZINHA E A AGENDA NA FILA DO PAINEL.
 *
 * O painel de entregas nao sabia se a sacola estava na bancada ou no fogo, nem
 * que a entrega PENDENTE era para amanha as 20h: as duas pareciam iguais, e o
 * motivo util ("esperando cozinha", "agendado 20:00") nao tinha de onde sair.
 * Contrato fechado com a frente do painel — tres campos por entrega, com
 * estes nomes e nenhum outro:
 *
 *   kitchenState: 'READY' | 'IN_KITCHEN' | null
 *   kitchenReadyAt: string | null
 *   scheduledFor: string | null
 *
 * Este arquivo prova a regra (modulo puro) e a montagem no `map-snapshot` e no
 * `overview` com um Prisma duble: os tres estados, o agendado das DUAS fontes
 * (ticket publico e vinculo do canal) e que o ticket e lido numa consulta so
 * para a tela inteira. O mesmo contrato contra o Postgres de verdade esta em
 * `delivery-snapshot-load.integration.spec.ts`.
 */

const DEZ = new Date('2026-09-27T13:00:00.000Z');
const DEZ_E_OITO = new Date('2026-09-27T13:08:00.000Z');

describe('kitchenReadinessOf — a cozinha do pedido', () => {
  it('sem pedido, sem comanda ou so com comandas canceladas: null (nunca "pronto" por ausencia)', () => {
    const vazio = { kitchenState: null, kitchenReadyAt: null };
    expect(kitchenReadinessOf(undefined)).toEqual(vazio);
    expect(kitchenReadinessOf(null)).toEqual(vazio);
    expect(kitchenReadinessOf([])).toEqual(vazio);
    expect(
      kitchenReadinessOf([{ status: 'CANCELLED', readyAt: null }]),
    ).toEqual(vazio);
  });

  it('basta UMA comanda aberta ou em preparo para o pedido estar na cozinha', () => {
    expect(kitchenReadinessOf([{ status: 'OPEN', readyAt: null }])).toEqual({
      kitchenState: 'IN_KITCHEN',
      kitchenReadyAt: null,
    });
    expect(
      kitchenReadinessOf([
        { status: 'READY', readyAt: DEZ },
        { status: 'IN_PREPARATION', readyAt: null },
      ]),
    ).toEqual({ kitchenState: 'IN_KITCHEN', kitchenReadyAt: null });
  });

  it('todas PRONTAS/ENTREGUES: pronto na MAIOR hora de pronto; a cancelada nao conta', () => {
    expect(
      kitchenReadinessOf([
        { status: 'DELIVERED', readyAt: DEZ_E_OITO },
        { status: 'READY', readyAt: DEZ },
        { status: 'CANCELLED', readyAt: null },
      ]),
    ).toEqual({
      kitchenState: 'READY',
      kitchenReadyAt: DEZ_E_OITO.toISOString(),
    });
  });

  it('comanda pronta SEM hora: o estado e READY, mas a hora do pedido e desconhecida (null)', () => {
    expect(
      kitchenReadinessOf([
        { status: 'READY', readyAt: DEZ },
        { status: 'DELIVERED', readyAt: null },
      ]),
    ).toEqual({ kitchenState: 'READY', kitchenReadyAt: null });
  });
});

describe('scheduledForOf — a hora agendada, das fontes reais', () => {
  it('link publico: a janela do TICKET', () => {
    expect(scheduledForOf({ ticketScheduledFor: DEZ })).toEqual(DEZ);
  });

  it('canal: `scheduledTo` so quando o payload disse SCHEDULED', () => {
    expect(
      scheduledForOf({
        channelLink: { orderTiming: 'SCHEDULED', scheduledTo: DEZ },
      }),
    ).toEqual(DEZ);
    expect(
      scheduledForOf({
        channelLink: { orderTiming: 'scheduled', scheduledTo: DEZ },
      }),
    ).toEqual(DEZ);
    expect(
      scheduledForOf({
        channelLink: { orderTiming: 'IMMEDIATE', scheduledTo: DEZ },
      }),
    ).toBeNull();
    expect(
      scheduledForOf({
        channelLink: { orderTiming: null, scheduledTo: DEZ },
      }),
    ).toBeNull();
    expect(
      scheduledForOf({
        channelLink: { orderTiming: 'SCHEDULED', scheduledTo: null },
      }),
    ).toBeNull();
  });

  it('"para agora" e nenhuma fonte: null, nunca a hora do pedido', () => {
    expect(scheduledForOf({})).toBeNull();
    expect(
      scheduledForOf({ ticketScheduledFor: null, channelLink: null }),
    ).toBeNull();
  });
});

describe('dispatchNotBeforeOf — a partir de quando o agendado pode sair', () => {
  const agora = new Date('2026-09-27T10:00:00.000Z');

  it('link publico: a PROMOCAO do ticket (janela menos o preparo maximo da filial)', () => {
    expect(
      dispatchNotBeforeOf({
        ticketScheduledFor: DEZ,
        prepMinutesMax: 40,
        now: agora,
      }),
    ).toEqual(new Date('2026-09-27T12:20:00.000Z'));
  });

  it('canal: o inicio de preparo do parceiro; sem ele, o inicio da janela', () => {
    const preparo = new Date('2026-09-27T12:30:00.000Z');
    expect(
      dispatchNotBeforeOf({
        channelLink: {
          orderTiming: 'SCHEDULED',
          scheduledTo: DEZ,
          preparationStartAt: preparo,
        },
        prepMinutesMax: 40,
        now: agora,
      }),
    ).toEqual(preparo);
    expect(
      dispatchNotBeforeOf({
        channelLink: { orderTiming: 'SCHEDULED', scheduledTo: DEZ },
        prepMinutesMax: 40,
        now: agora,
      }),
    ).toEqual(DEZ);
  });

  it('pedido imediato nao tem barreira', () => {
    expect(dispatchNotBeforeOf({ prepMinutesMax: 40, now: agora })).toBeNull();
    expect(
      dispatchNotBeforeOf({
        channelLink: { orderTiming: 'IMMEDIATE', scheduledTo: null },
        prepMinutesMax: 40,
        now: agora,
      }),
    ).toBeNull();
  });
});

describe('isPartnerLogistics — de quem e a entrega', () => {
  it('so `deliveredBy = IFOOD` tira a logistica da casa; ausente e MERCHANT sao frota propria', () => {
    expect(isPartnerLogistics({ deliveredBy: 'IFOOD' })).toBe(true);
    expect(isPartnerLogistics({ deliveredBy: 'MERCHANT' })).toBe(false);
    expect(isPartnerLogistics({ deliveredBy: null })).toBe(false);
    expect(isPartnerLogistics(null)).toBe(false);
    expect(isPartnerLogistics(undefined)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A montagem no painel, com um Prisma duble.
// ---------------------------------------------------------------------------

const AGORA = new Date('2026-09-27T12:00:00.000Z');
const AMANHA_AS_20 = new Date('2026-09-28T23:00:00.000Z');
const HOJE_AS_14 = new Date('2026-09-27T17:00:00.000Z');

interface ReadQuery {
  where: Record<string, unknown>;
  select?: Record<string, unknown>;
}

type Comanda = { status: string; readyAt: Date | null };

function linha(
  id: string,
  status: 'PENDING' | 'ASSIGNED' | 'DISPATCHED',
  pedido: {
    orderId: string | null;
    comandas?: Comanda[];
    vinculo?: { orderTiming: string | null; scheduledTo: Date | null };
  },
) {
  return {
    id,
    version: 1,
    code: `#${id}`,
    customerName: 'Cliente',
    phone: null,
    addressLine: 'Rua Um',
    neighborhood: null,
    latitude: -23.501,
    longitude: -47.401,
    items: [],
    totalCents: 3_000,
    status,
    courierId: status === 'PENDING' ? null : 'courier',
    routeSeq: null,
    distanceMeters: null,
    plannedLegMeters: null,
    etaMinutes: null,
    plannedEtaMinutes: null,
    placedAt: new Date('2026-09-27T11:30:00.000Z'),
    promisedAt: null,
    promisedDeadlineAt: null,
    dispatchedAt:
      status === 'DISPATCHED' ? new Date('2026-09-27T11:50:00.000Z') : null,
    deliveredAt: null,
    routeGeometry: null,
    returnGeometry: null,
    routeDurationSec: null,
    routeSource: null,
    routeChoiceIndex: null,
    routeLabel: null,
    routeCongestion: null,
    deliveryFeeCents: null,
    returnDistanceMeters: null,
    totalTravelMeters: null,
    returnRouteDurationSec: null,
    arrivedAt: null,
    settledAt: null,
    returnedAt: null,
    paymentStatus: 'PENDING',
    paymentMethod: null,
    amountReceivedCents: null,
    changeCents: 0,
    orderId: pedido.orderId,
    runId: status === 'DISPATCHED' ? 'run-1' : null,
    channelDriverRequest: null,
    order: pedido.orderId
      ? {
          origin: pedido.vinculo ? 'IFOOD' : 'PUBLIC_LINK',
          bill: null,
          channelLink: pedido.vinculo
            ? { prepaid: false, ...pedido.vinculo }
            : null,
          kitchenTickets: pedido.comandas ?? [],
        }
      : null,
  };
}

const ENTREGAS = [
  // Agendado pelo link (hora no TICKET), ainda sem comanda.
  linha('agendada-link', 'PENDING', { orderId: 'o-agendada-link' }),
  // Na cozinha: uma comanda pronta, outra no fogo.
  linha('no-fogo', 'PENDING', {
    orderId: 'o-no-fogo',
    comandas: [
      { status: 'READY', readyAt: DEZ },
      { status: 'IN_PREPARATION', readyAt: null },
    ],
  }),
  // Pronta: a maior hora de pronto.
  linha('pronta', 'ASSIGNED', {
    orderId: 'o-pronta',
    comandas: [
      { status: 'READY', readyAt: DEZ },
      { status: 'DELIVERED', readyAt: DEZ_E_OITO },
    ],
  }),
  // Agendado do parceiro (hora no VINCULO).
  linha('agendada-ifood', 'PENDING', {
    orderId: 'o-agendada-ifood',
    vinculo: { orderTiming: 'SCHEDULED', scheduledTo: HOJE_AS_14 },
  }),
  // Sem pedido: tudo nulo.
  linha('balcao', 'PENDING', { orderId: null }),
  // Na rua, numa corrida persistida.
  linha('na-rua', 'DISPATCHED', {
    orderId: 'o-na-rua',
    comandas: [{ status: 'DELIVERED', readyAt: DEZ }],
  }),
];

function painel() {
  const tickets = jest.fn<Promise<unknown[]>, [ReadQuery]>().mockResolvedValue([
    {
      orderId: 'o-agendada-link',
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: null,
      scheduledFor: AMANHA_AS_20,
    },
    {
      orderId: 'o-pronta',
      paymentIntent: 'PIX_ONLINE',
      cashTenderedCents: null,
      scheduledFor: null,
    },
  ]);
  const deliveryFindMany = jest.fn<Promise<unknown[]>, [ReadQuery]>();
  const prisma = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Loja',
        latitude: -23.5,
        longitude: -47.4,
        addressLabel: null,
        deliveryConfig: null,
        timezone: 'America/Sao_Paulo',
      }),
    },
    courier: {
      findMany: jest
        .fn()
        .mockResolvedValue([
          { id: 'courier', name: 'Ana', status: 'ON_ROUTE', isActive: true },
        ]),
    },
    courierRunToken: { findMany: jest.fn().mockResolvedValue([]) },
    // As ocorrencias ativas (Entregas V3 4.8): nenhuma nesta filial.
    deliveryIncident: {
      count: jest.fn().mockResolvedValue(0),
      findMany: jest.fn().mockResolvedValue([]),
    },
    deliveryOrder: {
      findMany: deliveryFindMany,
      count: jest.fn().mockResolvedValue(0),
    },
    // A corrida persistida tem uma parada que JA VOLTOU pelo caminho legado e
    // nao esta no mapa: o pedido dela tambem entra na consulta unica. A
    // pergunta pelas corridas canceladas NA RUA (Entregas V3, 5.1, filtro
    // `stops.some`) nao a devolve: as paradas dela nao foram canceladas.
    deliveryRun: {
      findMany: jest.fn((args: { where: Record<string, unknown> }) =>
        Promise.resolve(
          args.where.stops
            ? []
            : [
                {
                  id: 'run-1',
                  tenantId: 'tenant',
                  branchId: 'branch',
                  courierId: 'courier',
                  version: 0,
                  dispatchedAt: new Date('2026-09-27T11:50:00.000Z'),
                  dispatchedBy: null,
                  changeFundCents: null,
                  returnDueAt: null,
                  courierReportedReturnAt: null,
                  returnedAt: null,
                  returnedBy: null,
                  returnSource: null,
                  collectedAt: null,
                  collectedBy: null,
                  collectedCashCents: null,
                  collectionSummary: null,
                  collectionReceiptId: null,
                  settlementPendingReason: null,
                  closedAt: null,
                  // O plano em vigor (Entregas V3 5.3): a revisao do despacho.
                  planRevision: 1,
                  planAppliedAt: null,
                  planReason: null,
                  planStartState: null,
                  stops: [
                    {
                      ...linha('na-rua', 'DISPATCHED', { orderId: 'o-na-rua' }),
                      order: {
                        origin: 'PUBLIC_LINK',
                        bill: null,
                        channelLink: null,
                      },
                    },
                    {
                      ...linha('ja-voltou', 'DISPATCHED', {
                        orderId: 'o-ja-voltou',
                      }),
                      order: {
                        origin: 'PUBLIC_LINK',
                        bill: null,
                        channelLink: null,
                      },
                    },
                  ],
                },
              ],
        ),
      ),
    },
    publicOrderTicket: { findMany: tickets },
    // A revisao em vigor de cada corrida (Entregas V3 5.3): nenhuma gravada.
    deliveryRunPlanRevision: { findMany: jest.fn().mockResolvedValue([]) },
    // A PORTA (Entregas V3 4.2): o Pix online sem conta pergunta pela
    // cobranca do ticket (PAY05); nenhuma aqui.
    paymentCharge: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const transactional = {
    ...prisma,
    $transaction: jest.fn(
      async (read: (tx: typeof prisma) => Promise<unknown>) => read(prisma),
    ),
  };
  const service = new DeliveryService(
    transactional as never,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, tickets, deliveryFindMany };
}

function campos(entrega: {
  kitchenState: unknown;
  kitchenReadyAt: unknown;
  scheduledFor: unknown;
}) {
  return {
    kitchenState: entrega.kitchenState,
    kitchenReadyAt: entrega.kitchenReadyAt,
    scheduledFor: entrega.scheduledFor,
  };
}

const ESPERADO: Record<string, ReturnType<typeof campos>> = {
  'agendada-link': {
    kitchenState: null,
    kitchenReadyAt: null,
    scheduledFor: AMANHA_AS_20.toISOString(),
  },
  'no-fogo': {
    kitchenState: 'IN_KITCHEN',
    kitchenReadyAt: null,
    scheduledFor: null,
  },
  pronta: {
    kitchenState: 'READY',
    kitchenReadyAt: DEZ_E_OITO.toISOString(),
    scheduledFor: null,
  },
  'agendada-ifood': {
    kitchenState: null,
    kitchenReadyAt: null,
    scheduledFor: HOJE_AS_14.toISOString(),
  },
  balcao: { kitchenState: null, kitchenReadyAt: null, scheduledFor: null },
  'na-rua': {
    kitchenState: 'READY',
    kitchenReadyAt: DEZ.toISOString(),
    scheduledFor: null,
  },
};

describe('o DTO do painel carrega a cozinha e a agenda (map-snapshot e overview)', () => {
  it('map-snapshot: os tres campos por entrega, e UMA consulta de ticket para entregas e paradas das corridas', async () => {
    const h = painel();
    h.deliveryFindMany
      .mockResolvedValueOnce(ENTREGAS)
      .mockResolvedValueOnce([]);

    const data = await h.service.mapSnapshot('tenant', 'branch', false, AGORA);

    for (const entrega of data.deliveries) {
      expect({ id: entrega.id, ...campos(entrega) }).toEqual({
        id: entrega.id,
        ...ESPERADO[entrega.id],
      });
    }
    expect(data.deliveries).toHaveLength(ENTREGAS.length);

    // SEM N+1: uma consulta, escopada, com os pedidos do mapa E o da parada
    // que ja voltou (so a corrida a conhece).
    expect(h.tickets).toHaveBeenCalledTimes(1);
    const consulta = h.tickets.mock.calls[0][0];
    expect(consulta.where).toMatchObject({
      tenantId: 'tenant',
      branchId: 'branch',
    });
    const pedidos = (consulta.where.orderId as { in: string[] }).in;
    expect([...pedidos].sort()).toEqual(
      [
        'o-agendada-ifood',
        'o-agendada-link',
        'o-ja-voltou',
        'o-na-rua',
        'o-no-fogo',
        'o-pronta',
      ].sort(),
    );
    expect(consulta.select).toMatchObject({ scheduledFor: true });
    // A corrida continua montada com o mesmo mapa de tickets.
    expect(data.runs.map((run) => run.id)).toEqual(['run-1']);
  });

  it('overview (legado): o mesmo contrato', async () => {
    const h = painel();
    h.deliveryFindMany.mockResolvedValue(ENTREGAS);

    const data = await h.service.overview('tenant', 'branch', AGORA);

    expect(
      Object.fromEntries(data.deliveries.map((d) => [d.id, campos(d)])),
    ).toEqual(ESPERADO);
    expect(h.tickets).toHaveBeenCalledTimes(1);
  });

  it('sem pedido nenhum na tela, nenhum ticket e consultado', async () => {
    const h = painel();
    h.deliveryFindMany
      .mockResolvedValueOnce([linha('balcao', 'PENDING', { orderId: null })])
      .mockResolvedValueOnce([]);

    const data = await h.service.mapSnapshot('tenant', 'branch', false, AGORA);

    expect(campos(data.deliveries[0])).toEqual(ESPERADO.balcao);
    expect(h.tickets).not.toHaveBeenCalled();
  });
});

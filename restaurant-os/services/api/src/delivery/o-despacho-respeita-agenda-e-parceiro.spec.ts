import { HttpException, HttpStatus } from '@nestjs/common';
import { CourierStatus, DeliveryStatus } from '@prisma/client';
import { DeliveryService } from './delivery.service';

/**
 * C02 e C08 (27/09/2026) — O DESPACHO RESPEITA A AGENDA E A LOGISTICA DO
 * PARCEIRO.
 *
 * O QUE EXISTIA. O despacho so perguntava "o pedido esta PRONTO?". Nao
 * perguntava se o pedido era AGENDADO: a cozinha que adiantasse o pedido de
 * amanha as 20h (ou um pedido de canal sem comanda) deixava a moto sair hoje —
 * o roteiro exige "nao preparar/despachar antes da janela". E a atribuicao so
 * recusava o entregador do parceiro quando havia um PEDIDO de Sob Demanda
 * vivo (`DELIVERY_PARTNER_DRIVER_LIVE`); o vinculo do canal dizendo
 * `deliveredBy = IFOOD` (a logistica e do parceiro, reescrita pelo polling
 * depois do aceite) nao era lido por ninguem na Central: dava para atribuir e
 * despachar a frota da casa numa entrega que o parceiro ia levar.
 *
 * O QUE ESTE ARQUIVO PROVA:
 *  - a entrega do CLIQUE agendada fora da janela: 409
 *    `DELIVERY_SCHEDULED_NOT_DUE` com `scheduledFor` e `notBefore`, antes de
 *    qualquer roteirizacao ou escrita; dentro da janela, sai;
 *  - a OUTRA parada da corrida agendada fora da janela FICA, nomeada em
 *    `skipped` com o motivo — a corrida sai com o resto;
 *  - logistica do parceiro: 409 `DELIVERY_PARTNER_LOGISTICS` na atribuicao,
 *    na troca e no despacho do clique; a outra parada fica em `skipped`.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const COURIER_ID = 'courier-1';
const ORIGEM = { latitude: -23.55, longitude: -46.63 };
const AGORA = Date.now();

type Escrita = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

type Vinculo = {
  deliveredBy: string | null;
  orderTiming: string | null;
  scheduledTo: Date | null;
  preparationStartAt: Date | null;
};

type Pedido = {
  id: string;
  status: string;
  origin: 'PUBLIC_LINK' | 'IFOOD' | 'INTERNAL';
  channelLink: Vinculo | null;
  /** So no link publico: a janela escolhida pelo cliente. */
  scheduledFor?: Date | null;
};

type Parada = {
  id: string;
  code: string;
  orderId: string | null;
  latitude: number;
  longitude: number;
  routeSeq: number;
};

const PARADA_A: Parada = {
  id: 'delivery-a',
  code: 'ENT-A',
  orderId: 'order-a',
  latitude: -23.52,
  longitude: -46.63,
  routeSeq: 1,
};
const PARADA_B: Parada = {
  id: 'delivery-b',
  code: 'ENT-B',
  orderId: 'order-b',
  latitude: -23.5,
  longitude: -46.6,
  routeSeq: 2,
};

function vinculo(parcial: Partial<Vinculo>): Vinculo {
  return {
    deliveredBy: 'MERCHANT',
    orderTiming: 'IMMEDIATE',
    scheduledTo: null,
    preparationStartAt: null,
    ...parcial,
  };
}

function pedido(id: string, parcial: Partial<Pedido> = {}): Pedido {
  return {
    id,
    status: 'READY',
    origin: 'PUBLIC_LINK',
    channelLink: null,
    scheduledFor: null,
    ...parcial,
  };
}

function roteirizador() {
  return {
    routes: jest.fn(
      (
        origem: { lat: number; lng: number },
        destino: { lat: number; lng: number },
      ) =>
        Promise.resolve([
          {
            geometry: [
              [origem.lng, origem.lat],
              [destino.lng, destino.lat],
            ],
            durationSec: 600,
            distanceMeters: 3_000,
            source: 'osrm',
            liveTraffic: false,
            index: 0,
            label: 'Mais rapida',
            congestion: 'LOW',
            trafficDelaySec: null,
          },
        ]),
    ),
  };
}

/**
 * A bancada do despacho: a corrida inteira em ASSIGNED, na ordem da fila, e os
 * pedidos de cada parada com origem, vinculo e (no link) a janela do ticket.
 */
function bancada(
  paradas: Parada[],
  clicadaId: string,
  pedidos: Pedido[],
  prepMinutesMax: number | null = 40,
) {
  const escritas: Escrita[] = [];
  const updateMany = jest.fn((args: Escrita) => {
    // A fila renumerada pelo otimizador antes da saida (CAS escopado,
    // Entregas V3, 5.1) nao e escrita do DESPACHO.
    if (args.data.status === DeliveryStatus.DISPATCHED) escritas.push(args);
    return Promise.resolve({ count: 1 });
  });
  const porPedido = new Map(pedidos.map((p) => [p.id, p]));
  const clicada = paradas.find((parada) => parada.id === clicadaId)!;
  const linha = (parada: Parada) => ({
    ...parada,
    tenantId: TENANT,
    branchId: BRANCH,
    status: DeliveryStatus.ASSIGNED,
    courierId: COURIER_ID,
    customerName: `Cliente ${parada.id}`,
    distanceMeters: 3_000,
    totalCents: 5_000,
    paymentStatus: null,
    paymentMethod: null,
  });
  const orderFindFirst = jest.fn((args: { where: { id: string } }) => {
    const achado = porPedido.get(args.where.id);
    return Promise.resolve(
      achado
        ? {
            status: achado.status,
            origin: achado.origin,
            channelLink: achado.channelLink,
          }
        : null,
    );
  });
  const ticketsFindMany = jest.fn(
    (args: { where: { orderId: { in: string[] } } }) =>
      Promise.resolve(
        args.where.orderId.in
          .map((id) => porPedido.get(id))
          .filter((p): p is Pedido => !!p?.scheduledFor)
          .map((p) => ({ orderId: p.id, scheduledFor: p.scheduledFor })),
      ),
  );
  const routing = roteirizador();
  const prisma = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue(linha(clicada)),
      findMany: jest.fn((args: { where: { status: unknown } }) =>
        Promise.resolve(
          typeof args.where.status === 'string'
            ? paradas.map(linha)
            : paradas.map((parada) => ({
                id: parada.id,
                latitude: parada.latitude,
                longitude: parada.longitude,
                status: DeliveryStatus.ASSIGNED,
                routeSeq: parada.routeSeq,
              })),
        ),
      ),
      update: jest.fn().mockResolvedValue({}),
      updateMany,
    },
    order: {
      findFirst: orderFindFirst,
      findMany: jest.fn((args: { where: { id: { in: string[] } } }) =>
        Promise.resolve(
          args.where.id.in
            .map((id) => porPedido.get(id))
            .filter((p): p is Pedido => !!p)
            .map((p) => ({
              id: p.id,
              status: p.status,
              origin: p.origin,
              channelLink: p.channelLink,
            })),
        ),
      ),
    },
    publicOrderTicket: {
      findMany: ticketsFindMany,
      findFirst: jest.fn().mockResolvedValue(null),
    },
    branchSettings: {
      findFirst: jest
        .fn()
        .mockResolvedValue(
          prepMinutesMax === null
            ? null
            : { publicStorePrepMinutesMax: prepMinutesMax },
        ),
    },
    bill: { findFirst: jest.fn().mockResolvedValue(null) },
    courier: { update: jest.fn().mockResolvedValue(undefined) },
    // Nenhuma corrida aberta: o entregador esta livre para sair (5.1).
    deliveryRun: { findMany: jest.fn().mockResolvedValue([]) },
    branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
    $transaction: jest.fn((operacao: (tx: object) => Promise<unknown>) =>
      operacao({
        // As travas do nucleo da saida (8.7): entregas por id, depois o
        // entregador. Todas concedidas aqui.
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'travada' }]),
        deliveryOrder: { update: jest.fn(), updateMany },
        courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        deliveryRun: {
          create: jest.fn().mockResolvedValue(undefined),
          findMany: jest.fn().mockResolvedValue([]),
        },
        // A revisao 1 do plano nasce junto com a corrida (Entregas V3 5.2).
        deliveryRunPlanRevision: {
          create: jest.fn().mockResolvedValue(undefined),
        },
      }),
    ),
  };
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  };
  const service = new DeliveryService(
    prisma as never,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    audit as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, escritas, routing, ticketsFindMany, prisma };
}

async function recusa(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return {
        status: error.getStatus(),
        body: error.getResponse() as Record<string, unknown>,
      };
    }
    throw error;
  }
  throw new Error('esperava recusa');
}

const TRES_HORAS = new Date(AGORA + 3 * 60 * 60_000);

describe('C02 — o agendado so sai na janela', () => {
  it('a entrega do CLIQUE, pronta, agendada para daqui a 3 h: 409 SCHEDULED_NOT_DUE com as horas, antes de rotear ou gravar', async () => {
    const h = bancada([PARADA_A], PARADA_A.id, [
      pedido('order-a', { scheduledFor: TRES_HORAS }),
    ]);

    const r = await recusa(h.service.dispatch(TENANT, BRANCH, PARADA_A.id));

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_SCHEDULED_NOT_DUE',
      deliveryId: PARADA_A.id,
      scheduledFor: TRES_HORAS.toISOString(),
      // A promocao do ticket: a janela menos o preparo maximo da filial.
      notBefore: new Date(TRES_HORAS.getTime() - 40 * 60_000).toISOString(),
    });
    // "Pronto" nao bastou, e nada saiu: nenhuma rota pedida, nada gravado.
    expect(h.routing.routes).not.toHaveBeenCalled();
    expect(h.escritas).toEqual([]);
    // A janela veio do TICKET, numa consulta so, filtrada aos agendados.
    expect(h.ticketsFindMany).toHaveBeenCalledWith({
      where: {
        tenantId: TENANT,
        branchId: BRANCH,
        orderId: { in: ['order-a'] },
        scheduledFor: { not: null },
      },
      select: { orderId: true, scheduledFor: true },
    });
  });

  it('o preparo maximo da FILIAL decide a janela (o mesmo da promocao do ticket)', async () => {
    const vinteMin = new Date(AGORA + 20 * 60_000);
    // Preparo de 40: a promocao ja passou (agora - 20 min) -> sai.
    const sai = bancada(
      [PARADA_A],
      PARADA_A.id,
      [pedido('order-a', { scheduledFor: vinteMin })],
      40,
    );
    const resultado = await sai.service.dispatch(TENANT, BRANCH, PARADA_A.id);
    expect(resultado.stops.map((stop) => stop.id)).toEqual([PARADA_A.id]);
    expect(sai.escritas.map((e) => e.where.id)).toEqual([PARADA_A.id]);

    // Preparo de 10: a promocao e daqui a 10 min -> ainda nao.
    const espera = bancada(
      [PARADA_A],
      PARADA_A.id,
      [pedido('order-a', { scheduledFor: vinteMin })],
      10,
    );
    const r = await recusa(
      espera.service.dispatch(TENANT, BRANCH, PARADA_A.id),
    );
    expect(r.body).toMatchObject({
      code: 'DELIVERY_SCHEDULED_NOT_DUE',
      notBefore: new Date(vinteMin.getTime() - 10 * 60_000).toISOString(),
    });
  });

  it('pedido de canal agendado: a barreira e o inicio de preparo do parceiro', async () => {
    const preparo = new Date(AGORA + 2 * 60 * 60_000);
    const h = bancada([PARADA_A], PARADA_A.id, [
      pedido('order-a', {
        origin: 'IFOOD',
        channelLink: vinculo({
          orderTiming: 'SCHEDULED',
          scheduledTo: TRES_HORAS,
          preparationStartAt: preparo,
        }),
      }),
    ]);

    const r = await recusa(h.service.dispatch(TENANT, BRANCH, PARADA_A.id));

    expect(r.body).toMatchObject({
      code: 'DELIVERY_SCHEDULED_NOT_DUE',
      scheduledFor: TRES_HORAS.toISOString(),
      notBefore: preparo.toISOString(),
    });
    // Canal nao tem ticket publico: nenhuma consulta a ele.
    expect(h.ticketsFindMany).not.toHaveBeenCalled();
    expect(h.escritas).toEqual([]);
  });

  it('a OUTRA parada agendada fica, NOMEADA com as horas; a corrida sai com o resto', async () => {
    const h = bancada([PARADA_A, PARADA_B], PARADA_A.id, [
      pedido('order-a'),
      pedido('order-b', { scheduledFor: TRES_HORAS }),
    ]);

    const resultado = await h.service.dispatch(TENANT, BRANCH, PARADA_A.id);

    expect(resultado.stops.map((stop) => stop.id)).toEqual([PARADA_A.id]);
    expect(resultado.skipped).toEqual([
      {
        id: PARADA_B.id,
        code: PARADA_B.code,
        customerName: `Cliente ${PARADA_B.id}`,
        orderStatus: 'READY',
        reason: 'SCHEDULED_NOT_DUE',
        scheduledFor: TRES_HORAS.toISOString(),
        notBefore: new Date(TRES_HORAS.getTime() - 40 * 60_000).toISOString(),
      },
    ]);
    expect(h.escritas.map((e) => e.where.id)).toEqual([PARADA_A.id]);
  });

  it('pedido imediato nao paga consulta de agenda', async () => {
    const h = bancada([PARADA_A, PARADA_B], PARADA_A.id, [
      pedido('order-a', { origin: 'INTERNAL' }),
      pedido('order-b', { origin: 'INTERNAL' }),
    ]);

    const resultado = await h.service.dispatch(TENANT, BRANCH, PARADA_A.id);

    expect(resultado.stops.map((stop) => stop.id)).toEqual([
      PARADA_A.id,
      PARADA_B.id,
    ]);
    expect(resultado.skipped).toEqual([]);
    expect(h.ticketsFindMany).not.toHaveBeenCalled();
    expect(h.prisma.branchSettings.findFirst).not.toHaveBeenCalled();
  });
});

describe('C08 — logistica do parceiro nao recebe a frota da casa', () => {
  it('despacho: a entrega do clique com `deliveredBy = IFOOD` e 409 PARTNER_LOGISTICS, antes de rotear', async () => {
    const h = bancada([PARADA_A], PARADA_A.id, [
      pedido('order-a', {
        origin: 'IFOOD',
        channelLink: vinculo({ deliveredBy: 'IFOOD' }),
      }),
    ]);

    const r = await recusa(h.service.dispatch(TENANT, BRANCH, PARADA_A.id));

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_PARTNER_LOGISTICS',
      deliveryId: PARADA_A.id,
    });
    expect(h.routing.routes).not.toHaveBeenCalled();
    expect(h.escritas).toEqual([]);
  });

  it('despacho: a OUTRA parada com logistica do parceiro fica, nomeada', async () => {
    const h = bancada([PARADA_A, PARADA_B], PARADA_A.id, [
      pedido('order-a'),
      pedido('order-b', {
        origin: 'IFOOD',
        channelLink: vinculo({ deliveredBy: 'IFOOD' }),
      }),
    ]);

    const resultado = await h.service.dispatch(TENANT, BRANCH, PARADA_A.id);

    expect(resultado.stops.map((stop) => stop.id)).toEqual([PARADA_A.id]);
    expect(resultado.skipped).toEqual([
      {
        id: PARADA_B.id,
        code: PARADA_B.code,
        customerName: `Cliente ${PARADA_B.id}`,
        orderStatus: 'READY',
        reason: 'PARTNER_LOGISTICS',
      },
    ]);
  });

  it('frota propria (`MERCHANT`, ou sem o campo) continua saindo', async () => {
    const h = bancada([PARADA_A, PARADA_B], PARADA_A.id, [
      pedido('order-a', {
        origin: 'IFOOD',
        channelLink: vinculo({ deliveredBy: 'MERCHANT' }),
      }),
      pedido('order-b', {
        origin: 'IFOOD',
        channelLink: vinculo({ deliveredBy: null }),
      }),
    ]);

    const resultado = await h.service.dispatch(TENANT, BRANCH, PARADA_A.id);

    expect(resultado.stops.map((stop) => stop.id)).toEqual([
      PARADA_A.id,
      PARADA_B.id,
    ]);
    expect(resultado.skipped).toEqual([]);
  });

  function atribuicao(
    deliveredBy: string | null,
    status: DeliveryStatus = DeliveryStatus.PENDING,
  ) {
    const updateMany = jest
      .fn<Promise<{ count: number }>, [Escrita]>()
      .mockResolvedValue({ count: 1 });
    const database = {
      deliveryOrder: {
        findFirst: jest.fn().mockResolvedValue({
          status,
          courierId: status === DeliveryStatus.ASSIGNED ? 'courier-0' : null,
          version: 3,
          order: { channelLink: { deliveredBy } },
        }),
        updateMany,
        findMany: jest.fn().mockResolvedValue([]),
      },
      courier: {
        findFirst: jest.fn().mockResolvedValue({
          id: COURIER_ID,
          isActive: true,
          status: CourierStatus.AVAILABLE,
        }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        update: jest.fn().mockResolvedValue(undefined),
      },
      channelDriverRequest: { findFirst: jest.fn().mockResolvedValue(null) },
      branch: { findFirst: jest.fn().mockResolvedValue(ORIGEM) },
    };
    const tx = {
      ...database,
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'delivery-1' }]),
    };
    const prisma = {
      ...tx,
      $transaction: jest.fn((run: (client: typeof tx) => Promise<unknown>) =>
        run(tx),
      ),
    };
    const service = new DeliveryService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {
        create: jest.fn().mockResolvedValue(undefined),
        createWithin: jest.fn().mockResolvedValue(undefined),
      } as never,
      { emitToBranch: jest.fn() } as never,
      {} as never,
    );
    return { service, updateMany };
  }

  it('atribuicao: `deliveredBy = IFOOD` e 409 PARTNER_LOGISTICS e nada e gravado; MERCHANT atribui', async () => {
    const parceiro = atribuicao('IFOOD');
    const r = await recusa(
      parceiro.service.assign(TENANT, BRANCH, 'delivery-1', COURIER_ID),
    );
    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_PARTNER_LOGISTICS',
      deliveryId: 'delivery-1',
    });
    expect(parceiro.updateMany).not.toHaveBeenCalled();

    const casa = atribuicao('MERCHANT');
    await casa.service.assign(TENANT, BRANCH, 'delivery-1', COURIER_ID);
    expect(casa.updateMany).toHaveBeenCalledTimes(1);
  });

  it('troca de entregador: a logistica virou do parceiro depois da atribuicao -> 409, a saida e liberar', async () => {
    const h = atribuicao('IFOOD', DeliveryStatus.ASSIGNED);
    const r = await recusa(
      h.service.reassign(
        TENANT,
        BRANCH,
        'delivery-1',
        COURIER_ID,
        'trocar',
        'operador-1',
        3,
      ),
    );
    expect(r.body).toMatchObject({ code: 'DELIVERY_PARTNER_LOGISTICS' });
    expect(h.updateMany).not.toHaveBeenCalled();
  });
});

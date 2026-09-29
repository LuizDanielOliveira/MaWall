import { DeliveryStatus } from '@prisma/client';
import { CourierPayModel } from '@prisma/client';
import { DeliveryService } from './delivery.service';
import {
  emptyDeliveryIncidentDelegate,
  emptyDeliveryIncidentEntryDelegate,
} from '../testing/fake-delivery-incident';

/**
 * DINHEIRO NAO E STATUS: QUEM PERGUNTA POR DINHEIRO PERGUNTA POR `settledAt`.
 *
 * O dinheiro da entrega tem TRES lugares fisicos — na mao do cliente, no bolso
 * do motoboy, na gaveta da loja — e a tabela so tem DOIS carimbos. "Entregue,
 * dinheiro na rua" nao precisa de coluna nem de estado novo: e `deliveredAt`
 * preenchido com `settledAt` vazio. O que faltava era cada predicado perguntar
 * pelo campo da SUA pergunta.
 *
 * ESTE ARQUIVO E A PROVA DA TROCA, e ele tem DOIS lados de proposito.
 *
 * O primeiro (`o estado que existe hoje`) e a prova de que NADA MUDOU. Nenhum
 * caminho de producao grava `deliveredAt` sem gravar `settledAt` no mesmo
 * objeto `data` e com o mesmo instante — sao duas escritas em
 * `delivery.service.ts` e mais nenhuma. Entao, para a unica forma que existe
 * hoje (DELIVERED com `settledAt`), cada predicado trocado tem de devolver
 * exatamente a mesma resposta de antes. Se algum destes testes mudar de cor,
 * a troca mexeu em producao e o predicado estava errado ANTES.
 *
 * O segundo (`o estado que ainda nao existe`) e o que vale de verdade: ele
 * exercita DELIVERED com `settledAt` NULO, uma forma que hoje nenhum caminho
 * produz e que o schema ja aceita. E a forma que o toque do motoboy vai criar.
 * Cada teste ali e um predicado que, sem a troca, falharia num sabado com
 * dinheiro no meio — e nao no dia do commit.
 */

type AnyRecord = Record<string, any>;

interface EscritaPrisma {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
}

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const DELIVERY_ID = 'delivery-1';
const COURIER_ID = 'courier-1';
const MOTIVO = 'Endereco nao existe';
const ATOR = {
  sub: 'gerente-1',
  tenantId: TENANT,
  branchId: BRANCH,
} as const;

// ---------------------------------------------------------------------------
// CANCELAMENTO — as duas copias da mesma regra de dinheiro
// ---------------------------------------------------------------------------

function cenarioCancelamento(options: {
  status?: DeliveryStatus;
  settledAt?: Date | null;
}) {
  const delivery = {
    id: DELIVERY_ID,
    tenantId: TENANT,
    branchId: BRANCH,
    status: options.status ?? DeliveryStatus.DISPATCHED,
    courierId: COURIER_ID,
    settledAt: options.settledAt ?? null,
    cancelledAt: null,
    orderId: 'order-1',
    order: { bill: { id: 'bill-1' } },
    version: 0,
  };
  const escritas: EscritaPrisma[] = [];
  const updateMany = jest.fn((args: EscritaPrisma) => {
    escritas.push(args);
    return Promise.resolve({ count: 1 });
  });
  const base: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue(delivery),
      // A FILA DO ENTREGADOR, vazia. `cancelDelivery` re-otimiza o entregador
      // afetado depois do commit (19/09/2026): com as pernas encadeadas, uma
      // parada cancelada no meio deixa `routeSeq` com um vao, e vao vira
      // buraco na cadeia da proxima ida.
      findMany: jest.fn().mockResolvedValue([]),
      updateMany,
      count: jest.fn().mockResolvedValue(0),
    },
    branch: {
      findFirst: jest
        .fn()
        .mockResolvedValue({ latitude: -23.55, longitude: -46.63 }),
    },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
    channelDriverRequest: { findFirst: jest.fn().mockResolvedValue(null) },
    bill: {
      findFirst: jest.fn().mockResolvedValue({
        id: 'bill-1',
        status: 'PAYMENT_REQUESTED',
        paidCents: 0,
        totalCents: 5_000,
      }),
    },
  };
  const tx: AnyRecord = {
    ...base,
    $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
  };
  const prisma: AnyRecord = {
    ...base,
    $transaction: jest.fn((run: (client: AnyRecord) => Promise<unknown>) =>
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
    undefined,
    {
      createForPaidDeliveryWithin: jest.fn().mockResolvedValue(null),
    } as never,
  );
  return { service, tx, escritas, updateMany };
}

// ---------------------------------------------------------------------------
// BAIXA — a porta por onde o dinheiro entra
// ---------------------------------------------------------------------------

/**
 * Usa o caminho do pedido de canal PAGO NO APLICATIVO (sem conta local): e o
 * mesmo CAS e o mesmo `rejectLostSettlementClaim` da baixa com dinheiro, sem
 * caixa nem conta no meio. O predicado sob teste e identico nos dois.
 */
function cenarioBaixa(options: {
  claimCount: number;
  /**
   * A linha COMO O BANCO A DEVOLVE, com os dois campos. Manter `status` aqui
   * e o que torna o lado "hoje" deste arquivo uma comparacao honesta: o
   * predicado antigo lia `status`, o novo le `settledAt`, e para a forma que
   * existe em producao os dois tem de dar a MESMA resposta.
   */
  atual?: { status: DeliveryStatus; settledAt: Date | null } | null;
}) {
  const escritas: EscritaPrisma[] = [];
  const updateMany = jest.fn((args: EscritaPrisma) => {
    escritas.push(args);
    return Promise.resolve({ count: options.claimCount });
  });
  const tx: AnyRecord = {
    $queryRaw: jest.fn().mockResolvedValue([{ id: DELIVERY_ID }]),
    deliveryOrder: {
      findFirstOrThrow: jest.fn().mockResolvedValue({ arrivedAt: null }),
      findFirst: jest
        .fn()
        .mockResolvedValue(
          options.atual === undefined
            ? { status: DeliveryStatus.DISPATCHED, settledAt: null }
            : options.atual,
        ),
      updateMany,
      update: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        paymentStatus: 'PREPAID',
        amountReceivedCents: 0,
        changeCents: 0,
        courierId: COURIER_ID,
        returnedAt: null,
      }),
    },
  };
  const prisma: AnyRecord = {
    deliveryOrder: {
      findFirst: jest.fn().mockResolvedValue({
        id: DELIVERY_ID,
        order: {
          origin: 'IFOOD',
          bill: null,
          channelLink: { prepaid: true },
        },
      }),
    },
    $transaction: jest.fn((run: (client: AnyRecord) => Promise<unknown>) =>
      run(tx),
    ),
  };
  const service = new DeliveryService(
    prisma as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return { service, escritas };
}

// ---------------------------------------------------------------------------
// RELATORIO POR ENTREGADOR — a fila de acerto do turno
// ---------------------------------------------------------------------------

const ENTREGUE_EM = new Date('2026-09-18T17:00:00.000Z');
const AGORA = new Date('2026-09-18T18:00:00.000Z');

function cenarioRelatorio(settledAt: Date | null) {
  const prisma: AnyRecord = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        name: 'Filial',
        latitude: null,
        longitude: null,
        addressLabel: null,
        deliveryConfig: null,
        timezone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
    },
    deliveryIncident: emptyDeliveryIncidentDelegate(),
    deliveryIncidentEntry: emptyDeliveryIncidentEntryDelegate(),
    courier: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: COURIER_ID,
          name: 'Ana',
          vehicle: 'MOTO',
          plate: null,
          isActive: true,
          status: 'BUSY',
          phone: null,
          document: null,
          notes: null,
          payModel: CourierPayModel.FIXED_PER_DELIVERY,
          payFixedCents: 700,
          payPerKmCents: null,
          payPercentBps: null,
          payZoneCents: [],
        },
      ]),
    },
    deliveryOrder: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: DELIVERY_ID,
          code: DELIVERY_ID,
          courierId: COURIER_ID,
          status: 'DELIVERED',
          totalCents: 5_000,
          deliveryFeeCents: 900,
          distanceMeters: 3_000,
          plannedLegMeters: 3_000,
          assignedAt: ENTREGUE_EM,
          dispatchedAt: ENTREGUE_EM,
          deliveredAt: ENTREGUE_EM,
          arrivedAt: ENTREGUE_EM,
          settledAt,
          returnedAt: null,
          courierReportedDeliveredAt: ENTREGUE_EM,
          courierReportedReturnAt: null,
          returnDueAt: null,
          etaMinutes: 20,
          promisedDeadlineAt: null,
          returnDistanceMeters: 0,
          totalTravelMeters: 3_000,
          paymentStatus: settledAt ? 'PAID_AT_DOOR' : 'PENDING',
          paymentMethod: 'CASH',
          amountReceivedCents: settledAt ? 5_000 : null,
          changeCents: 0,
        },
      ]),
    },
    externalPaymentRecord: { findMany: jest.fn().mockResolvedValue([]) },
    courierRunToken: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const service = new DeliveryService(
    prisma as never,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
  return service;
}

describe('o estado que existe hoje: entregue E baixado, tudo igual', () => {
  /*
   * A AFIRMACAO CENTRAL DA ETAPA, escrita como teste: producao so conhece
   * DELIVERED com `settledAt`. Para essa forma, cada predicado trocado devolve
   * a MESMA resposta de antes da troca.
   */
  it('cancelar entrega baixada continua recusado, com o mesmo codigo', async () => {
    const h = cenarioCancelamento({
      status: DeliveryStatus.DELIVERED,
      settledAt: ENTREGUE_EM,
    });

    await expect(
      h.service.cancelDelivery(TENANT, BRANCH, DELIVERY_ID, { reason: MOTIVO }),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_ALREADY_SETTLED' },
    });
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('a propagacao do pedido cancelado tambem continua explodindo', async () => {
    const h = cenarioCancelamento({
      status: DeliveryStatus.DELIVERED,
      settledAt: ENTREGUE_EM,
    });

    await expect(
      h.service.cancelDeliveryWithin(
        h.tx as never,
        { tenantId: TENANT, branchId: BRANCH, orderId: 'order-1' },
        { reason: MOTIVO, cancelledById: null },
      ),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_ALREADY_SETTLED' },
    });
    expect(h.updateMany).not.toHaveBeenCalled();
  });

  it('perder a corrida da baixa para quem ja recebeu continua dando 409', async () => {
    const h = cenarioBaixa({
      claimCount: 0,
      atual: { status: DeliveryStatus.DELIVERED, settledAt: ENTREGUE_EM },
    });

    await expect(
      h.service.completeDelivery(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        {},
        ATOR as never,
      ),
    ).rejects.toMatchObject({
      response: { code: 'DELIVERY_ALREADY_SETTLED' },
    });
  });

  it('a entrega que ainda nem saiu continua recusada por "depois do despacho"', async () => {
    const h = cenarioBaixa({
      claimCount: 0,
      atual: { status: DeliveryStatus.PENDING, settledAt: null },
    });

    await expect(
      h.service.completeDelivery(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        {},
        ATOR as never,
      ),
    ).rejects.toThrow(/depois do despacho/);
  });

  it('a baixa normal segue passando, e o claim continua carimbando os dois juntos', async () => {
    const h = cenarioBaixa({ claimCount: 1 });

    await expect(
      h.service.completeDelivery(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        {},
        ATOR as never,
      ),
    ).resolves.toMatchObject({ ok: true, paymentStatus: 'PREPAID' });

    // OS DOIS CARIMBOS CONTINUAM NASCENDO JUNTOS. Enquanto esta assercao valer,
    // a forma "entregue, dinheiro na rua" nao existe em producao — e e ela que
    // torna todo este arquivo uma prova de que nada mudou.
    const data = h.escritas[0].data;
    expect(data.status).toBe('DELIVERED');
    expect(data.deliveredAt).toBeInstanceOf(Date);
    expect(data.settledAt).toEqual(data.deliveredAt);
  });

  it('entrega baixada nao conta na fila de acerto do entregador', async () => {
    const service = cenarioRelatorio(ENTREGUE_EM);

    const resumo = await service.courierSummary(TENANT, BRANCH, {}, AGORA);

    expect(resumo.rows[0].awaitingSettlement).toBe(0);
    // A volta, essa, continua pendente: sao perguntas diferentes.
    expect(resumo.rows[0].awaitingReturn).toBe(1);
  });
});

describe('o estado que ainda nao existe: entregue e sem baixa, dinheiro na rua', () => {
  /*
   * NENHUMA DESTAS LINHAS EXISTE EM PRODUCAO HOJE. Elas existem no schema, e
   * vao existir no dia em que o toque do motoboy marcar entregue. Cada teste
   * aqui e um predicado que, sem a troca, falharia so naquele dia.
   */
  it('cancelar entrega marcada como entregue e sem acerto PASSA, e o CAS concorda com o guard', async () => {
    const h = cenarioCancelamento({
      status: DeliveryStatus.DELIVERED,
      settledAt: null,
    });

    const resultado = await h.service.cancelDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      { reason: MOTIVO },
      'gerente-1',
    );

    expect(resultado.ok).toBe(true);
    /*
     * O GUARD E O CAS TEM DE CONCORDAR. Se so o guard fosse traduzido, o
     * cancelamento passaria no `if`, o WHERE afetaria zero linhas e o operador
     * levaria `DELIVERY_CANCEL_RACE` — um erro que manda recarregar por um
     * estado que nunca vai mudar.
     */
    expect(h.escritas[0].where).toMatchObject({
      status: { in: ['PENDING', 'ASSIGNED', 'DISPATCHED', 'DELIVERED'] },
      settledAt: null,
    });
    expect(h.escritas[0].data).toMatchObject({ status: 'CANCELLED' });
  });

  it('a propagacao do pedido cancelado tambem passa, e nao trava a transacao do caixa', async () => {
    const h = cenarioCancelamento({
      status: DeliveryStatus.DELIVERED,
      settledAt: null,
    });

    await expect(
      h.service.cancelDeliveryWithin(
        h.tx as never,
        { tenantId: TENANT, branchId: BRANCH, orderId: 'order-1' },
        { reason: MOTIVO, cancelledById: null },
      ),
    ).resolves.toMatchObject({ deliveryId: DELIVERY_ID });
  });

  it('a porta do dinheiro continua aberta para a entrega que o motoboy marcou', async () => {
    const h = cenarioBaixa({ claimCount: 1 });

    await h.service.completeDelivery(
      TENANT,
      BRANCH,
      DELIVERY_ID,
      {},
      ATOR as never,
    );

    /*
     * O CAS da baixa pergunta DUAS coisas por DOIS campos: o status diz que a
     * entrega ja saiu da loja, `settledAt: null` diz que ninguem recebeu ainda.
     * Com `status: 'DISPATCHED'` sozinho, a entrega marcada pelo motoboy nao
     * casaria e o unico caminho de entrada do dinheiro fecharia.
     */
    expect(h.escritas[0].where).toMatchObject({
      id: DELIVERY_ID,
      tenantId: TENANT,
      branchId: BRANCH,
      status: { in: ['DISPATCHED', 'DELIVERED'] },
      settledAt: null,
    });
  });

  it('quem perde a corrida sem ninguem ter recebido NAO ouve "ja foi baixada"', async () => {
    const h = cenarioBaixa({
      claimCount: 0,
      // A forma nova: o motoboy marcou entregue, ninguem recebeu.
      atual: { status: DeliveryStatus.DELIVERED, settledAt: null },
    });

    /*
     * O modo de falha mais caro do lote: dizer "ja foi baixada" para quem esta
     * com o dinheiro na mao faz o operador PARAR DE PROCURAR o dinheiro. Sem
     * acerto gravado, a resposta e a outra — e ela nao fecha a porta.
     */
    await expect(
      h.service.completeDelivery(
        TENANT,
        BRANCH,
        DELIVERY_ID,
        {},
        ATOR as never,
      ),
    ).rejects.toThrow(/depois do despacho/);
  });

  it('a entrega com dinheiro na rua ENTRA na fila de acerto do entregador', async () => {
    const service = cenarioRelatorio(null);

    const resumo = await service.courierSummary(TENANT, BRANCH, {}, AGORA);

    /*
     * A folha de acerto nasce em cima deste numero. Preso ao status
     * `DISPATCHED`, ele mostraria ZERO justamente para a entrega cujo dinheiro
     * esta no bolso do motoboy — escondendo o que ele existe para cobrar.
     */
    expect(resumo.rows[0].awaitingSettlement).toBe(1);
    // E a entrega continua contando como entregue: quem chegou, chegou.
    expect(resumo.rows[0].delivered).toBe(1);
  });
});

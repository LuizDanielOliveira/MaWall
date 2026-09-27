import { HttpException, HttpStatus, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  buildDeliveryRunDto,
  legacyRunKey,
  toRunStopInput,
  type DeliveryRunDto,
  type RunHeadInput,
} from './delivery-run-collect';
import { DeliveryRunService } from './delivery-run.service';

/**
 * O RECOLHIMENTO COM UM PRISMA DUBLE — a ORQUESTRACAO, nao o dinheiro.
 *
 * O nucleo da baixa (`settleDeliveryWithin`) e provado nos specs da baixa e
 * contra o Postgres; aqui ele e um duble que devolve o que devolveria. O que
 * este arquivo prova e o que so o servico da corrida decide: a ORDEM das travas
 * (conta -> entrega -> caixa, por id), a decisao "acerta agora ou fica
 * pendente" sem caixa aberto, e os quatro conflitos legiveis que impedem o
 * operador de recolher um valor que ele nao viu (versao velha, resumo mudado,
 * parada na rua, corrida ja recolhida). O molde e o de
 * `dinheiro-nao-e-status.spec.ts`: um `$transaction` que executa o callback
 * com um `tx` de mentira, e assercoes sobre o que foi pedido a ele.
 */

type AnyRecord = Record<string, any>;

/** Uma escrita pedida ao `tx`: o WHERE e o DATA, como o Prisma os recebe. */
type Escrita = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};

/** A linha da corrida como `RUN_HEAD_SELECT` a devolve. */
type RunHeadFake = RunHeadInput & {
  tenantId: string;
  branchId: string;
  dispatchedBy: string | null;
  returnedBy: string | null;
  returnSource: string | null;
  collectedBy: string | null;
  collectedCashCents: number | null;
  collectionSummary: unknown;
  receiptSeq: number;
};

type TxFake = {
  $queryRaw: jest.Mock;
  deliveryRun: {
    findFirst: jest.Mock;
    create: jest.Mock<Promise<undefined>, [{ data: Record<string, unknown> }]>;
    updateMany: jest.Mock;
  };
  deliveryOrder: {
    findMany: jest.Mock;
    updateMany: jest.Mock;
    count: jest.Mock;
  };
  courier: { updateMany: jest.Mock };
  /** O recibo da corrida, revisao a revisao (Entregas V3 6.1). */
  deliveryRunReceiptRevision: {
    findFirst: jest.Mock;
    create: jest.Mock<
      Promise<{ id: string }>,
      [{ data: Record<string, unknown> }]
    >;
  };
};

/** O `DeliveryService` visto pelo recolhimento: so o que ele chama. */
type DeliveryFake = {
  runTicketsByOrder: jest.Mock;
  settleDeliveryWithin: jest.Mock;
  settlePartnerPaidWithin: jest.Mock;
  settlementAuditEntry: jest.Mock;
  partnerSettlementAuditEntry: jest.Mock;
  afterSettlementCommitted: jest.Mock;
  announceStopTransition: jest.Mock;
  announceRunUpdated: jest.Mock;
  lockSettlementStockWithin: jest.Mock<
    Promise<string[]>,
    [unknown, unknown, readonly string[]]
  >;
  /** V3: as paradas que ja aconteceram e nao concluiram (o seletor unico). */
  pendingPhysicalEffectsWithin: jest.Mock<
    Promise<Array<{ deliveryId: string; orderId: string; evidence: string }>>,
    [unknown, string, string, readonly string[]]
  >;
  /** V3: o nucleo da conclusao fisica, para a recuperacao do legado. */
  physical: {
    applyEffectsWithin: jest.Mock;
    recordStockAudit: jest.Mock;
    announce: jest.Mock;
  };
};

type AuditFake = {
  createWithin: jest.Mock<Promise<undefined>, [unknown, { action: string }]>;
};

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const RUN_ID = 'run-1';
const COURIER_ID = 'courier-1';
const SAIDA = new Date('2026-09-26T18:00:00.000Z');
const ATOR = {
  sub: 'operador-1',
  tenantId: TENANT,
  branchId: BRANCH,
  email: 'operador@loja.invalid',
  authVersion: 1,
};
const CHAVE = 'recolhe-corrida-0001';

type BillFake = { id: string; totalCents: number; paidCents: number };
/** A parada como `RUN_STOP_SELECT` a devolve, tipada para o lint nao ver `any`. */
type StopRowFake = {
  id: string;
  orderId: string;
  code: string;
  version: number;
  routeSeq: number | null;
  status: string;
  courierId: string;
  runId: string | null;
  dispatchedAt: Date;
  settledAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnDueAt: Date | null;
  paymentStatus: string;
  paymentMethod: string | null;
  totalCents: number;
  amountReceivedCents: number | null;
  changeCents: number;
  courierDeclaredPaymentMethod: string | null;
  courierDeclaredTenderedCents: number | null;
  courierDeclaredAt: Date | null;
  deliveryCode: string | null;
  deliveryCodeVerifiedAt: Date | null;
  deliveryCodeWaivedAt: Date | null;
  distanceMeters: number | null;
  returnDistanceMeters: number | null;
  order: { origin: string; bill: BillFake | null; channelLink: null } | null;
};

function stopRow(
  overrides: Partial<StopRowFake> & { id: string },
): StopRowFake {
  return {
    orderId: `order-${overrides.id}`,
    code: `#D-${overrides.id}`,
    version: 4,
    routeSeq: null,
    status: 'DELIVERED',
    courierId: COURIER_ID,
    runId: RUN_ID,
    dispatchedAt: SAIDA,
    settledAt: null,
    returnedAt: null,
    courierReportedReturnAt: null,
    returnDueAt: null,
    paymentStatus: 'PENDING',
    paymentMethod: null,
    totalCents: 0,
    amountReceivedCents: null,
    changeCents: 0,
    courierDeclaredPaymentMethod: null,
    courierDeclaredTenderedCents: null,
    courierDeclaredAt: null,
    deliveryCode: null,
    deliveryCodeVerifiedAt: null,
    deliveryCodeWaivedAt: null,
    distanceMeters: 4_000,
    returnDistanceMeters: 0,
    order: null,
    ...overrides,
  };
}

/** A: dinheiro, conta de 70, nota combinada de 100. Ordem "b" antes de "a" de proposito. */
const PARADA_A = stopRow({
  id: 'd-a',
  routeSeq: 2,
  totalCents: 7_000,
  order: {
    origin: 'PUBLIC_LINK',
    bill: { id: 'bill-a', totalCents: 7_000, paidCents: 0 },
    channelLink: null,
  },
});
/** B: paga online, conta sem saldo. */
const PARADA_B = stopRow({
  id: 'd-b',
  routeSeq: 1,
  totalCents: 5_000,
  paymentStatus: 'PREPAID',
  order: {
    origin: 'PUBLIC_LINK',
    bill: { id: 'bill-b', totalCents: 5_000, paidCents: 5_000 },
    channelLink: null,
  },
});
const TICKETS = new Map([
  [
    'order-d-a',
    { paymentIntent: 'CASH_ON_DELIVERY', cashTenderedCents: 10_000 },
  ],
  ['order-d-b', { paymentIntent: 'PIX_ONLINE', cashTenderedCents: null }],
]);

function runHead(overrides: Partial<RunHeadFake> = {}): RunHeadFake {
  return {
    id: RUN_ID,
    tenantId: TENANT,
    branchId: BRANCH,
    courierId: COURIER_ID,
    version: 3,
    dispatchedAt: SAIDA,
    dispatchedBy: 'operador-0',
    changeFundCents: 3_000,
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
    receiptSeq: 0,
    ...overrides,
  };
}

/** O que o painel teria visto: o DTO montado pelo MESMO modulo puro. */
function vistoPeloPainel(head: RunHeadInput, stops: readonly StopRowFake[]) {
  return buildDeliveryRunDto(
    head,
    stops.map((row) =>
      toRunStopInput(row as never, TICKETS.get(row.orderId) ?? null),
    ),
  );
}

function rotuloDaTrava(sql: Prisma.Sql): string {
  const text = sql.strings.join('?');
  if (text.includes('"CashRegister"')) return 'CashRegister';
  if (text.includes('"Bill"')) return `Bill:${String(sql.values[0])}`;
  if (text.includes('"DeliveryOrder"')) {
    return `DeliveryOrder:${String(sql.values[0])}`;
  }
  return 'outra';
}

function cenario(
  options: {
    run?: Partial<RunHeadFake>;
    stops?: StopRowFake[];
    caixaAberto?: boolean;
    legacy?: boolean;
    metrics?: { observeDeliveryRunCollectLegacyNullExpected: jest.Mock };
    /** V3: ids das paradas que o seletor diz ja entregues e nao concluidas. */
    pendentesFisicos?: string[];
  } = {},
) {
  const run = runHead(options.run ?? {});
  const stops = options.stops ?? [PARADA_B, PARADA_A];
  const caixaAberto = options.caixaAberto ?? true;
  const legacy = options.legacy ?? false;
  const escritas: Array<{ model: string; args: Escrita }> = [];
  const registrar =
    (model: string) =>
    (args: Escrita): Promise<{ count: number }> => {
      escritas.push({ model, args });
      return Promise.resolve({ count: 1 });
    };
  const queryRaw = jest.fn((sql: Prisma.Sql) => {
    if (rotuloDaTrava(sql) === 'CashRegister') {
      return Promise.resolve(caixaAberto ? [{ id: 'caixa-1' }] : []);
    }
    return Promise.resolve([{ id: sql.values[0] }]);
  });
  const tx: TxFake = {
    $queryRaw: queryRaw,
    deliveryRun: {
      findFirst: jest.fn().mockResolvedValue(run),
      create: jest
        .fn<Promise<undefined>, [{ data: Record<string, unknown> }]>()
        .mockResolvedValue(undefined),
      updateMany: jest.fn(registrar('deliveryRun.updateMany')),
    },
    deliveryOrder: {
      findMany: jest.fn(
        (args: { where: { status?: string; id?: { in?: string[] } } }) => {
          // A releitura do retorno (so as entregues sem `returnedAt`), a
          // conferencia do `runId` do grupo legado, e as paradas da corrida.
          if (args.where.status === 'DELIVERED') {
            return Promise.resolve(
              stops
                .filter((s) => s.status === 'DELIVERED' && !s.returnedAt)
                .map((s) => ({
                  id: s.id,
                  version: s.version + 1,
                  distanceMeters: s.distanceMeters,
                  returnDistanceMeters: s.returnDistanceMeters,
                })),
            );
          }
          if (args.where.id?.in) {
            return Promise.resolve(
              stops.map((s) => ({ id: s.id, runId: null })),
            );
          }
          return Promise.resolve(stops);
        },
      ),
      updateMany: jest.fn(registrar('deliveryOrder.updateMany')),
      count: jest.fn().mockResolvedValue(0),
    },
    courier: { updateMany: jest.fn(registrar('courier.updateMany')) },
    deliveryRunReceiptRevision: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn((args: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: String(args.data.id) }),
      ),
    },
  };
  const located = legacy
    ? null
    : {
        id: RUN_ID,
        courierId: COURIER_ID,
        dispatchedAt: SAIDA,
        stops: stops.map((s) => ({
          id: s.id,
          runId: RUN_ID,
          courierId: COURIER_ID,
          dispatchedAt: SAIDA,
          order: s.order
            ? { bill: s.order.bill ? { id: s.order.bill.id } : null }
            : null,
        })),
      };
  const prisma: AnyRecord = {
    deliveryRun: { findFirst: jest.fn().mockResolvedValue(located) },
    deliveryOrder: {
      findMany: jest.fn().mockResolvedValue(
        stops.map((s) => ({
          id: s.id,
          runId: null,
          courierId: COURIER_ID,
          dispatchedAt: SAIDA,
          order: s.order
            ? { bill: s.order.bill ? { id: s.order.bill.id } : null }
            : null,
        })),
      ),
    },
    $transaction: jest.fn((cb: (client: AnyRecord) => Promise<unknown>) =>
      cb(tx),
    ),
  };
  type SettleParams = {
    deliveryId: string;
    input: { paymentMethod?: string; tenderedCents?: number };
    cashRegister?: { id: string } | null;
  };
  const settleDeliveryWithin = jest.fn((_tx: unknown, params: SettleParams) => {
    const stop = stops.find((s) => s.id === params.deliveryId)!;
    const bill = stop.order?.bill ?? { id: '', totalCents: 0, paidCents: 0 };
    const remaining = bill.totalCents - bill.paidCents;
    const prepaid = remaining === 0;
    const tendered = params.input.tenderedCents ?? remaining;
    return Promise.resolve({
      settled: {
        id: stop.id,
        tenantId: TENANT,
        branchId: BRANCH,
        code: stop.code,
        courierId: COURIER_ID,
        runId: RUN_ID,
        paymentStatus: prepaid ? 'PREPAID' : 'PAID_AT_DOOR',
        amountReceivedCents: prepaid ? 0 : remaining,
        changeCents: prepaid ? 0 : tendered - remaining,
        returnedAt: null,
      },
      prepaid,
      remainingCents: remaining,
      tenderedCents: prepaid ? 0 : tendered,
      changeCents: prepaid ? 0 : tendered - remaining,
      cashRegisterId: prepaid ? null : (params.cashRegister?.id ?? null),
      paymentId: prepaid ? null : `pay-${stop.id}`,
      paymentIds: prepaid ? [] : [`pay-${stop.id}`],
      parts: prepaid
        ? []
        : [
            {
              method: params.input.paymentMethod,
              amountCents: remaining,
              tenderedCents: tendered,
              changeCents: tendered - remaining,
            },
          ],
      stockChanges: [],
    });
  });
  const delivery: DeliveryFake = {
    runTicketsByOrder: jest.fn().mockResolvedValue(TICKETS),
    settleDeliveryWithin,
    settlePartnerPaidWithin: jest.fn(),
    settlementAuditEntry: jest.fn(() => ({ action: 'delivery.settled' })),
    partnerSettlementAuditEntry: jest.fn(() => ({
      action: 'delivery.settled',
    })),
    afterSettlementCommitted: jest.fn().mockResolvedValue(undefined),
    announceStopTransition: jest.fn(),
    announceRunUpdated: jest.fn(),
    // A pre-trava do estoque da corrida (R1-4): o duble so registra a chamada;
    // a ordem global dentro dela e provada em `stock.service.spec.ts` e contra
    // o Postgres em `delivery-run-stock-lock.integration.spec.ts`.
    lockSettlementStockWithin: jest
      .fn<Promise<string[]>, [unknown, unknown, readonly string[]]>()
      .mockResolvedValue([]),
    // Sem pendencia fisica por padrao: os casos daqui sao de dinheiro. A
    // recuperacao do legado tem casos proprios no fim do arquivo.
    pendingPhysicalEffectsWithin: jest.fn(
      (
        _tx: unknown,
        _tenant: string,
        _branch: string,
        ids: readonly string[],
      ) =>
        Promise.resolve(
          (options.pendentesFisicos ?? [])
            .filter((id) => ids.includes(id))
            .map((id) => ({
              deliveryId: id,
              orderId: `order-${id}`,
              evidence: 'COURIER_REPORT',
            })),
        ),
    ),
    physical: {
      applyEffectsWithin: jest.fn(
        (_tx: unknown, params: { deliveryId: string }) =>
          Promise.resolve({
            deliveryId: params.deliveryId,
            concludedTickets: [{ id: `ticket-${params.deliveryId}` }],
            concludedItemIds: [`item-${params.deliveryId}`],
            orderStatusChange: null,
            consumedItemIds: [`item-${params.deliveryId}`],
            stockChanges: [],
            pending: null,
          }),
      ),
      recordStockAudit: jest.fn().mockResolvedValue(undefined),
      announce: jest.fn(),
    },
  };
  const audit: AuditFake = {
    createWithin: jest
      .fn<Promise<undefined>, [unknown, { action: string }]>()
      .mockResolvedValue(undefined),
  };
  const service = new DeliveryRunService(
    prisma as never,
    delivery as never,
    audit as never,
    { emitToBranch: jest.fn() } as never,
    undefined,
    options.metrics as never,
  );
  const visto = vistoPeloPainel(run, stops);
  return {
    service,
    tx,
    prisma,
    delivery,
    audit,
    escritas,
    queryRaw,
    visto,
    run,
  };
}

function corpo(
  visto: ReturnType<typeof vistoPeloPainel>,
  extra: AnyRecord = {},
) {
  return {
    summaryVersion: visto.collect.summaryVersion,
    expectedCashCents: visto.collect.expectedCashCents,
    ...extra,
  };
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

describe('a ordem das travas', () => {
  it('conta -> entrega -> caixa, cada nivel por id, e o caixa so depois da releitura', async () => {
    const h = cenario();

    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    const travas = h.queryRaw.mock.calls.map(([sql]) => rotuloDaTrava(sql));
    // As paradas chegam na ordem "b, a" e as contas "bill-b, bill-a"; a trava
    // ignora a ordem da rua e vai por id — e o que impede dois recolhimentos
    // (ou um recolhimento e uma baixa unitaria) de se travarem em cruz.
    expect(travas).toEqual([
      'Bill:bill-a',
      'Bill:bill-b',
      'DeliveryOrder:d-a',
      'DeliveryOrder:d-b',
      'CashRegister',
    ]);
    // A releitura da corrida acontece DEPOIS de travar e ANTES do caixa.
    const ordemRun = h.tx.deliveryRun.findFirst.mock.invocationCallOrder[0];
    const ordemCaixa = h.queryRaw.mock.invocationCallOrder[4];
    const ordemUltimaEntrega = h.queryRaw.mock.invocationCallOrder[3];
    expect(ordemRun).toBeGreaterThan(ordemUltimaEntrega);
    expect(ordemRun).toBeLessThan(ordemCaixa);
  });

  it('tudo pre-pago nao pede caixa nenhum', async () => {
    const h = cenario({ stops: [PARADA_B], caixaAberto: false });

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(resultado.settlement).toBe('SETTLED');
    expect(resultado.closed).toBe(true);
    expect(
      h.queryRaw.mock.calls.map(([sql]) => rotuloDaTrava(sql)),
    ).not.toContain('CashRegister');
    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledTimes(1);
  });
});

describe('o estoque da corrida inteira (27/09/2026, R1-4)', () => {
  it('trava os insumos de TODAS as paradas UMA vez, depois das contas/entregas/caixa e ANTES da primeira baixa', async () => {
    const h = cenario();

    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    // UMA pre-trava por corrida, com os pedidos das duas paradas que baixam
    // (a ordem aqui e a da rua; quem ordena os INGREDIENTES e o estoque).
    expect(h.delivery.lockSettlementStockWithin).toHaveBeenCalledTimes(1);
    const [txDaTrava, ator, pedidos] =
      h.delivery.lockSettlementStockWithin.mock.calls[0];
    expect(txDaTrava).toBe(h.tx);
    expect(ator).toBe(ATOR);
    expect([...pedidos].sort()).toEqual(['order-d-a', 'order-d-b']);

    // A hierarquia: conta -> entrega -> caixa -> ingredientes -> baixas.
    const ordemDaPreTrava =
      h.delivery.lockSettlementStockWithin.mock.invocationCallOrder[0];
    const ordemDoCaixa = h.queryRaw.mock.invocationCallOrder[4];
    const primeiraBaixa = Math.min(
      ...h.delivery.settleDeliveryWithin.mock.invocationCallOrder,
    );
    expect(ordemDaPreTrava).toBeGreaterThan(ordemDoCaixa);
    expect(ordemDaPreTrava).toBeLessThan(primeiraBaixa);
    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledTimes(2);
    // Nenhuma trava a mais pedida direto ao `tx` pelo recolhimento: a ordem
    // das travas de conta/entrega/caixa continua a mesma de antes.
    expect(h.queryRaw).toHaveBeenCalledTimes(5);
  });

  it('caixa fechado: nada baixa, nada de estoque e travado', async () => {
    const h = cenario({ caixaAberto: false });

    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
    expect(h.delivery.lockSettlementStockWithin).not.toHaveBeenCalled();
  });

  it('parada ja acertada por outro caminho nao entra na pre-trava (ela nao baixa de novo)', async () => {
    const jaAcertada = stopRow({
      id: 'd-c',
      routeSeq: 3,
      totalCents: 4_000,
      settledAt: new Date('2026-09-26T18:40:00.000Z'),
      paymentStatus: 'PAID_AT_DOOR',
      amountReceivedCents: 4_000,
      order: {
        origin: 'PUBLIC_LINK',
        bill: { id: 'bill-c', totalCents: 4_000, paidCents: 4_000 },
        channelLink: null,
      },
    });
    const h = cenario({ stops: [PARADA_B, PARADA_A, jaAcertada] });

    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(h.delivery.lockSettlementStockWithin).toHaveBeenCalledTimes(1);
    const pedidos = h.delivery.lockSettlementStockWithin.mock.calls[0][2];
    expect([...pedidos].sort()).toEqual(['order-d-a', 'order-d-b']);
    expect(
      h.delivery.settleDeliveryWithin.mock.calls.map(
        (call: [unknown, { deliveryId: string }]) => call[1].deliveryId,
      ),
    ).not.toContain('d-c');
  });
});

describe('o caminho normal', () => {
  it('baixa cada parada pelo nucleo unico, registra o retorno e fecha a corrida com recibo', async () => {
    const h = cenario();

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(resultado).toMatchObject({
      ok: true,
      runId: RUN_ID,
      settlement: 'SETTLED',
      settlementPendingReason: null,
      cashCollectedCents: 10_000,
      changeFundReturnedCents: 3_000,
      differenceCents: 0,
      closed: true,
    });
    expect(resultado.stops).toEqual([
      // Na ordem da rua: B (routeSeq 1) antes de A (routeSeq 2).
      {
        deliveryId: 'd-b',
        settled: true,
        paymentStatus: 'PREPAID',
        receivedCents: 0,
        changeCents: 0,
      },
      {
        deliveryId: 'd-a',
        settled: true,
        paymentStatus: 'PAID_AT_DOOR',
        receivedCents: 7_000,
        changeCents: 3_000,
      },
    ]);

    // A baixa de A: dinheiro, nota de 100, o caixa travado UMA vez pela
    // corrida, e sem recalcular o fechamento parada a parada.
    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        deliveryId: 'd-a',
        billId: 'bill-a',
        input: { paymentMethod: 'CASH', tenderedCents: 10_000 },
        cashRegister: { id: 'caixa-1' },
        refreshRun: false,
        // Sem journal (spec sem IdempotencyService) a chave NAO e inventada.
        idempotencyKeyId: null,
      }),
    );
    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({ deliveryId: 'd-b', input: {} }),
    );

    // O retorno em toda parada entregue e na corrida, com a origem COLLECT.
    const retornos = h.escritas.filter(
      (e) => e.model === 'deliveryOrder.updateMany' && e.args.data.returnedAt,
    );
    expect(retornos.map((e) => e.args.where.id).sort()).toEqual(['d-a', 'd-b']);
    expect(
      h.escritas.find(
        (e) => e.model === 'deliveryRun.updateMany' && e.args.data.returnSource,
      )?.args.data,
    ).toMatchObject({ returnedBy: 'operador-1', returnSource: 'COLLECT' });

    // O carimbo da corrida: recibo = id do comando, fechada, versao por CAS.
    const carimbo = h.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    expect(carimbo?.args.where).toMatchObject({
      id: RUN_ID,
      tenantId: TENANT,
      version: 3,
    });
    expect(carimbo?.args.data).toMatchObject({
      collectedBy: 'operador-1',
      collectedCashCents: 10_000,
      collectionReceiptId: resultado.receiptId,
      settlementPendingReason: null,
      version: { increment: 1 },
    });
    expect(carimbo?.args.data.closedAt).toBeInstanceOf(Date);

    // Depois do commit: estoque/aviso por parada baixada, aviso por parada
    // retornada e o aviso da corrida com a versao nova.
    expect(h.delivery.afterSettlementCommitted).toHaveBeenCalledTimes(2);
    expect(h.delivery.announceStopTransition).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      'd-a',
      'return',
    );
    expect(h.delivery.announceRunUpdated).toHaveBeenCalledWith(
      TENANT,
      BRANCH,
      RUN_ID,
      4,
    );
    expect(
      h.audit.createWithin.mock.calls.map((call) => call[1].action),
    ).toEqual([
      'delivery.settled',
      'delivery.settled',
      'delivery.run.returned',
      'delivery.run.collected',
    ]);
  });
});

describe('sem caixa aberto', () => {
  it('registra o retorno e deixa o acerto PENDENTE — nenhum pagamento, corrida aberta', async () => {
    const h = cenario({ caixaAberto: false });

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(resultado).toMatchObject({
      settlement: 'PENDING',
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
      closed: false,
      cashCollectedCents: 10_000,
    });
    // Nem a parada pre-paga e baixada: a decisao e tomada ANTES de escrever,
    // e vale para a corrida inteira.
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
    expect(resultado.stops.every((stop) => stop.settled === false)).toBe(true);
    const retornos = h.escritas.filter(
      (e) => e.model === 'deliveryOrder.updateMany' && e.args.data.returnedAt,
    );
    expect(retornos).toHaveLength(2);
    const carimbo = h.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    expect(carimbo?.args.data).toMatchObject({
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
      closedAt: null,
    });
    expect(
      h.audit.createWithin.mock.calls.map((call) => call[1].action),
    ).toEqual(['delivery.run.returned', 'delivery.run.collected']);
  });
});

describe('os conflitos legiveis', () => {
  it('If-Match velho -> 409 VERSION_CONFLICT com a corrida atual, e nada e escrito', async () => {
    const h = cenario();

    const r = await recusa(
      h.service.collect(TENANT, BRANCH, RUN_ID, corpo(h.visto), ATOR, CHAVE, 2),
    );

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body.code).toBe('DELIVERY_RUN_VERSION_CONFLICT');
    expect(r.body.current).toMatchObject({ id: RUN_ID, version: 3 });
    expect(h.escritas).toEqual([]);
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
  });

  it('resumo velho (conta paga durante a viagem) -> 409 SUMMARY_CHANGED com o numero novo', async () => {
    const h = cenario();
    // O que o painel viu ANTES do pagamento parcial de 30 na conta de A.
    const antes = vistoPeloPainel(h.run, [
      PARADA_B,
      {
        ...PARADA_A,
        order: {
          ...PARADA_A.order,
          bill: { id: 'bill-a', totalCents: 7_000, paidCents: 3_000 },
        },
      },
    ]);

    const r = await recusa(
      h.service.collect(TENANT, BRANCH, RUN_ID, corpo(antes), ATOR, CHAVE, 3),
    );

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body.code).toBe('DELIVERY_RUN_SUMMARY_CHANGED');
    expect((r.body.current as DeliveryRunDto).collect.expectedCashCents).toBe(
      10_000,
    );
    expect(h.escritas).toEqual([]);
  });

  it('expectedCashCents diferente do recomputado tambem e SUMMARY_CHANGED', async () => {
    const h = cenario();
    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h.visto, { expectedCashCents: 9_000 }),
        ATOR,
        CHAVE,
        3,
      ),
    );
    expect(r.body.code).toBe('DELIVERY_RUN_SUMMARY_CHANGED');
  });

  it('parada ainda em rota -> 409 STOPS_PENDING nomeando a parada', async () => {
    const naRua = { ...PARADA_A, status: 'DISPATCHED' };
    const h = cenario({ stops: [PARADA_B, naRua] });

    const r = await recusa(
      h.service.collect(TENANT, BRANCH, RUN_ID, corpo(h.visto), ATOR, CHAVE, 3),
    );

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_STOPS_PENDING',
      deliveryIds: ['d-a'],
    });
    expect(h.escritas).toEqual([]);
  });

  it('corrida ja recolhida com outra chave -> 409 ALREADY_COLLECTED com o recibo', async () => {
    const h = cenario({
      run: {
        version: 4,
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        collectionReceiptId: 'cmd-anterior',
      },
    });

    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h.visto),
        ATOR,
        'outra-chave-0001',
        4,
      ),
    );

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_ALREADY_COLLECTED',
      receiptId: 'cmd-anterior',
    });
    expect(h.escritas).toEqual([]);
  });

  it('a TELA VELHA (versao e resumo de antes do recolhimento) tambem recebe ALREADY_COLLECTED, nao VERSION_CONFLICT', async () => {
    // 26/09/2026: a versao era checada antes do estado terminal, e a tela que
    // ficou aberta durante o recolhimento de outro operador via "a corrida
    // mudou, confira" — numa corrida que nao tem mais nada a conferir.
    const h = cenario({
      run: {
        version: 4,
        collectedAt: new Date('2026-09-26T20:00:00.000Z'),
        collectionReceiptId: 'cmd-anterior',
      },
    });
    // O que a tela velha viu: versao 3, corrida ainda nao recolhida.
    const telaVelha = vistoPeloPainel(runHead({ version: 3 }), [
      PARADA_B,
      PARADA_A,
    ]);
    expect(telaVelha.collect.summaryVersion).not.toBe(
      h.visto.collect.summaryVersion,
    );

    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(telaVelha),
        ATOR,
        'outra-chave-0002',
        3,
      ),
    );

    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_ALREADY_COLLECTED',
      receiptId: 'cmd-anterior',
    });
    expect(h.escritas).toEqual([]);
  });

  it('forma desconhecida sem resolucao -> 400 PAYMENT_UNKNOWN; com resolucao, baixa com a forma dita', async () => {
    const cartao = stopRow({
      id: 'd-c',
      routeSeq: 3,
      totalCents: 9_000,
      order: {
        origin: 'PUBLIC_LINK',
        bill: { id: 'bill-c', totalCents: 9_000, paidCents: 0 },
        channelLink: null,
      },
    });
    TICKETS.set('order-d-c', {
      paymentIntent: 'CARD_ON_DELIVERY',
      cashTenderedCents: null,
    });
    try {
      const h = cenario({ stops: [PARADA_B, cartao] });
      expect(h.visto.collect.expectedCashCents).toBeNull();

      const r = await recusa(
        h.service.collect(
          TENANT,
          BRANCH,
          RUN_ID,
          corpo(h.visto),
          ATOR,
          CHAVE,
          3,
        ),
      );
      expect(r.status).toBe(HttpStatus.BAD_REQUEST);
      expect(r.body).toMatchObject({
        code: 'DELIVERY_RUN_PAYMENT_UNKNOWN',
        deliveryIds: ['d-c'],
      });

      const h2 = cenario({ stops: [PARADA_B, cartao] });
      const resultado = await h2.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h2.visto, {
          resolutions: [{ deliveryId: 'd-c', paymentMethod: 'DEBIT_MACHINE' }],
        }),
        ATOR,
        CHAVE,
        3,
      );
      expect(resultado.settlement).toBe('SETTLED');
      expect(h2.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
        h2.tx,
        expect.objectContaining({
          deliveryId: 'd-c',
          input: { paymentMethod: 'DEBIT_MACHINE' },
        }),
      );
      // Eletronico NAO entra na especie: so o fundo volta.
      expect(resultado.cashCollectedCents).toBe(3_000);
    } finally {
      TICKETS.delete('order-d-c');
    }
  });

  it('contagem diferente do esperado exige motivo; com motivo, a diferenca e registrada e a receita nao muda', async () => {
    const semMotivo = cenario();
    const r = await recusa(
      semMotivo.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(semMotivo.visto, { receivedCashCents: 9_500 }),
        ATOR,
        CHAVE,
        3,
      ),
    );
    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_DIFFERENCE_UNRESOLVED',
      expectedCashCents: 10_000,
      receivedCashCents: 9_500,
    });
    expect(semMotivo.escritas).toEqual([]);

    const comMotivo = cenario();
    const resultado = await comMotivo.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(comMotivo.visto, {
        receivedCashCents: 9_500,
        note: 'Faltou uma nota de 5',
      }),
      ATOR,
      CHAVE,
      3,
    );
    expect(resultado.differenceCents).toBe(-500);
    expect(resultado.cashCollectedCents).toBe(9_500);
    // O FUNDO DEVOLVIDO E O QUE SOBROU DEPOIS DA RECEITA (26/09/2026): 95
    // contados, 70 de receita gravada, 25 de fundo — a falta cai na custodia
    // do fundo, nao vira "fundo 30 devolvido" com 95 na mao.
    expect(resultado.changeFundReturnedCents).toBe(2_500);
    // A receita da parada continua sendo os 70 da conta: a diferenca vive no
    // recibo e na trilha, nunca no razao.
    expect(comMotivo.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      comMotivo.tx,
      expect.objectContaining({
        deliveryId: 'd-a',
        input: { paymentMethod: 'CASH', tenderedCents: 10_000 },
      }),
    );
    expect(
      comMotivo.audit.createWithin.mock.calls.map((call) => call[1].action),
    ).toContain('delivery.run.difference');
  });

  it('o fundo devolvido nunca passa do fundo que saiu nem fica negativo', async () => {
    // Sobra na contagem: 105 contados, 70 de receita → o fundo volta inteiro
    // (30) e os 5 a mais ficam na diferenca.
    const sobra = cenario();
    const comSobra = await sobra.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(sobra.visto, { receivedCashCents: 10_500, note: 'Sobrou 5' }),
      ATOR,
      CHAVE,
      3,
    );
    expect(comSobra.changeFundReturnedCents).toBe(3_000);
    expect(comSobra.differenceCents).toBe(500);

    // Contagem abaixo da propria receita: o fundo devolvido e zero, e a
    // diferenca diz o resto — nunca um numero negativo de fundo.
    const curta = cenario();
    const muitoCurta = await curta.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(curta.visto, { receivedCashCents: 6_000, note: 'Faltou 40' }),
      ATOR,
      CHAVE,
      3,
    );
    expect(muitoCurta.changeFundReturnedCents).toBe(0);
    expect(muitoCurta.differenceCents).toBe(-4_000);
  });

  it('nota declarada pelo motoboy menor que o saldo -> 400 PAYMENT_UNKNOWN; a resolucao do operador baixa e a nota dita fica no recibo', async () => {
    const declarouCurta = {
      ...PARADA_A,
      courierDeclaredPaymentMethod: 'CASH',
      courierDeclaredTenderedCents: 5_000,
      courierDeclaredAt: new Date('2026-09-26T19:00:00.000Z'),
    };
    const h = cenario({ stops: [PARADA_B, declarouCurta] });
    expect(h.visto.collect.expectedCashCents).toBeNull();
    expect(h.visto.collect.unknown).toEqual([
      expect.objectContaining({
        deliveryId: 'd-a',
        reason: 'UNDERPAID_DECLARED',
        declaredTenderedCents: 5_000,
      }),
    ]);

    const r = await recusa(
      h.service.collect(TENANT, BRANCH, RUN_ID, corpo(h.visto), ATOR, CHAVE, 3),
    );
    expect(r.status).toBe(HttpStatus.BAD_REQUEST);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_PAYMENT_UNKNOWN',
      deliveryIds: ['d-a'],
    });
    // Nada elevado em silencio: nenhuma baixa com nota 70 "inventada".
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();

    const h2 = cenario({ stops: [PARADA_B, declarouCurta] });
    const resultado = await h2.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h2.visto, {
        resolutions: [
          { deliveryId: 'd-a', paymentMethod: 'CASH', tenderedCents: 7_000 },
        ],
      }),
      ATOR,
      CHAVE,
      3,
    );
    expect(resultado.settlement).toBe('SETTLED');
    expect(h2.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      h2.tx,
      expect.objectContaining({
        deliveryId: 'd-a',
        input: { paymentMethod: 'CASH', tenderedCents: 7_000 },
      }),
    );
    const carimbo = h2.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    const summary = carimbo?.args.data.collectionSummary as {
      stops: Array<{
        deliveryId: string;
        declaredTenderedCents: number | null;
      }>;
    };
    expect(summary.stops.find((s) => s.deliveryId === 'd-a')).toMatchObject({
      declaredTenderedCents: 5_000,
    });
  });
});

describe('o esperado PROJETADO pelo painel na resolucao (Entregas V3 6.0, D-A)', () => {
  /*
   * O cartao resolve a parada desconhecida e manda no corpo o esperado que
   * MOSTROU: `projectedExpectedCashCents` = vendas em dinheiro + fundo + o
   * restante de cada parada resolvida em dinheiro (`run-collect.ts`). O resumo
   * de ANTES das resolucoes e nulo sempre que ha parada desconhecida; comparar
   * o numero do corpo com ele recusava TODO recolhimento pelo caminho da
   * resolucao. A comparacao certa e com o PLANO — o resumo com as mesmas
   * resolucoes aplicadas.
   */
  const CARTAO = stopRow({
    id: 'd-c',
    routeSeq: 3,
    totalCents: 9_000,
    order: {
      origin: 'PUBLIC_LINK',
      bill: { id: 'bill-c', totalCents: 9_000, paidCents: 0 },
      channelLink: null,
    },
  });

  beforeEach(() => {
    TICKETS.set('order-d-c', {
      paymentIntent: 'CARD_ON_DELIVERY',
      cashTenderedCents: null,
    });
  });
  afterEach(() => {
    TICKETS.delete('order-d-c');
    jest.restoreAllMocks();
  });

  it('resolvida em DINHEIRO: o corpo com o esperado projetado (fundo + restante) recolhe e fecha', async () => {
    const h = cenario({ stops: [PARADA_B, CARTAO] });
    expect(h.visto.collect.expectedCashCents).toBeNull();
    // O corpo de `buildCollectBody` depois de "Dinheiro" e a nota digitada.
    const projetado =
      h.visto.collect.cashSalesCents +
      h.visto.collect.changeFundCents +
      h.visto.collect.unknown[0].remainingCents;
    expect(projetado).toBe(12_000);

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto, {
        expectedCashCents: projetado,
        resolutions: [
          { deliveryId: 'd-c', paymentMethod: 'CASH', tenderedCents: 9_000 },
        ],
      }),
      ATOR,
      CHAVE,
      3,
    );

    expect(resultado).toMatchObject({
      settlement: 'SETTLED',
      cashCollectedCents: 12_000,
      differenceCents: 0,
      closed: true,
    });
    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        deliveryId: 'd-c',
        input: { paymentMethod: 'CASH', tenderedCents: 9_000 },
      }),
    );
  });

  it('resolvida em forma ELETRONICA: o esperado projetado e so o fundo, e recolhe', async () => {
    const h = cenario({ stops: [PARADA_B, CARTAO] });
    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto, {
        expectedCashCents: 3_000,
        resolutions: [{ deliveryId: 'd-c', paymentMethod: 'DEBIT_MACHINE' }],
      }),
      ATOR,
      CHAVE,
      3,
    );
    expect(resultado.settlement).toBe('SETTLED');
    expect(resultado.cashCollectedCents).toBe(3_000);
  });

  it('um projetado que DIVERGE do plano continua 409 SUMMARY_CHANGED, com a corrida atual, e nada e escrito', async () => {
    const h = cenario({ stops: [PARADA_B, CARTAO] });
    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h.visto, {
          expectedCashCents: 12_100,
          resolutions: [
            { deliveryId: 'd-c', paymentMethod: 'CASH', tenderedCents: 9_000 },
          ],
        }),
        ATOR,
        CHAVE,
        3,
      ),
    );
    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body.code).toBe('DELIVERY_RUN_SUMMARY_CHANGED');
    expect((r.body.current as DeliveryRunDto).id).toBe(RUN_ID);
    expect(h.escritas).toEqual([]);
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
  });

  it('o resumo velho e recusado ANTES das resolucoes, mesmo com o projetado certo', async () => {
    const h = cenario({ stops: [PARADA_B, CARTAO] });
    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        {
          summaryVersion: 'resumo-de-outra-tela',
          expectedCashCents: 12_000,
          resolutions: [
            { deliveryId: 'd-c', paymentMethod: 'CASH', tenderedCents: 9_000 },
          ],
        },
        ATOR,
        CHAVE,
        3,
      ),
    );
    expect(r.body.code).toBe('DELIVERY_RUN_SUMMARY_CHANGED');
    expect(h.escritas).toEqual([]);
  });

  it('P10: `null` com resolucoes ainda recolhe quando o resumo mostrado era nulo, e deixa rastro estruturado sem PII', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const metrics = { observeDeliveryRunCollectLegacyNullExpected: jest.fn() };
    const h = cenario({ stops: [PARADA_B, CARTAO], metrics });
    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto, {
        resolutions: [
          { deliveryId: 'd-c', paymentMethod: 'CASH', tenderedCents: 9_000 },
        ],
      }),
      ATOR,
      CHAVE,
      3,
    );
    expect(resultado.cashCollectedCents).toBe(12_000);

    const eventos = warn.mock.calls
      .map(([message]) => {
        try {
          return JSON.parse(String(message)) as Record<string, unknown>;
        } catch {
          return null;
        }
      })
      .filter((entry) => entry?.event === 'collect.legacy_null_expected');
    expect(eventos).toEqual([
      {
        event: 'collect.legacy_null_expected',
        tenantId: TENANT,
        branchId: BRANCH,
        runId: RUN_ID,
        resolutions: 1,
      },
    ]);
    // Nada de quem opera nem de quem recebe: so ids opacos e contagem.
    const texto = warn.mock.calls.map(([message]) => String(message)).join();
    expect(texto).not.toContain(ATOR.email);
    expect(texto).not.toContain(ATOR.sub);
    // E conta no `/metrics`, para a tolerancia sair quando zerar.
    expect(
      metrics.observeDeliveryRunCollectLegacyNullExpected,
    ).toHaveBeenCalledTimes(1);
  });

  it('o corpo novo (projetado) nao conta como legado', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const metrics = { observeDeliveryRunCollectLegacyNullExpected: jest.fn() };
    const h = cenario({ stops: [PARADA_B, CARTAO], metrics });
    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto, {
        expectedCashCents: 3_000,
        resolutions: [{ deliveryId: 'd-c', paymentMethod: 'VOUCHER' }],
      }),
      ATOR,
      CHAVE,
      3,
    );
    expect(
      metrics.observeDeliveryRunCollectLegacyNullExpected,
    ).not.toHaveBeenCalled();
    expect(
      warn.mock.calls.some(([message]) =>
        String(message).includes('collect.legacy_null_expected'),
      ),
    ).toBe(false);
  });

  it('`null` quando o resumo mostrado TINHA numero e 409 — a compatibilidade nao vira atalho', async () => {
    const h = cenario();
    expect(h.visto.collect.expectedCashCents).toBe(10_000);
    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h.visto, { expectedCashCents: null }),
        ATOR,
        CHAVE,
        3,
      ),
    );
    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body.code).toBe('DELIVERY_RUN_SUMMARY_CHANGED');
    expect(h.escritas).toEqual([]);
  });
});

describe('a parada NAO RECEBIDA (26/09/2026)', () => {
  /** Pix online que o cliente nao concluiu: conta de 70 com saldo aberto. */
  const ONLINE_ABERTO = stopRow({
    id: 'd-o',
    routeSeq: 3,
    totalCents: 7_000,
    order: {
      origin: 'PUBLIC_LINK',
      bill: { id: 'bill-o', totalCents: 7_000, paidCents: 0 },
      channelLink: null,
    },
  });

  beforeEach(() => {
    TICKETS.set('order-d-o', {
      paymentIntent: 'PIX_ONLINE',
      cashTenderedCents: null,
    });
  });
  afterEach(() => {
    TICKETS.delete('order-d-o');
  });

  it('sem resolucao e PAYMENT_UNKNOWN; a resolucao sem forma deixa a parada devendo e a corrida PENDENTE por ela', async () => {
    const h = cenario({ stops: [PARADA_B, PARADA_A, ONLINE_ABERTO] });
    expect(h.visto.collect.unknown).toEqual([
      expect.objectContaining({
        deliveryId: 'd-o',
        reason: 'ONLINE_NOT_CONFIRMED',
      }),
    ]);
    const r = await recusa(
      h.service.collect(TENANT, BRANCH, RUN_ID, corpo(h.visto), ATOR, CHAVE, 3),
    );
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_PAYMENT_UNKNOWN',
      deliveryIds: ['d-o'],
    });

    const h2 = cenario({ stops: [PARADA_B, PARADA_A, ONLINE_ABERTO] });
    const resultado = await h2.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      // No fio: a resolucao que nomeia a parada e nao traz forma nenhuma.
      corpo(h2.visto, { resolutions: [{ deliveryId: 'd-o' }] }),
      ATOR,
      CHAVE,
      3,
    );

    expect(resultado).toMatchObject({
      settlement: 'PENDING',
      settlementPendingReason: 'STOP_NOT_RECEIVED',
      closed: false,
      // A especie e a de A mais o fundo: a parada nao recebida nao soma nada.
      cashCollectedCents: 10_000,
      differenceCents: 0,
    });
    // As OUTRAS paradas se acertam (o dinheiro delas entrou); a nao recebida
    // nao passa pelo nucleo da baixa e nao ganha pagamento nenhum.
    expect(
      h2.delivery.settleDeliveryWithin.mock.calls.map(
        (call: [unknown, { deliveryId: string }]) => call[1].deliveryId,
      ),
    ).toEqual(['d-b', 'd-a']);
    expect(resultado.stops).toEqual([
      expect.objectContaining({ deliveryId: 'd-b', settled: true }),
      expect.objectContaining({ deliveryId: 'd-a', settled: true }),
      expect.objectContaining({
        deliveryId: 'd-o',
        settled: false,
        paymentStatus: 'PENDING',
        receivedCents: null,
      }),
    ]);
    // A corrida fica ABERTA, com a razao propria — nao e caixa fechado.
    const carimbo = h2.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    expect(carimbo?.args.data).toMatchObject({
      settlementPendingReason: 'STOP_NOT_RECEIVED',
      closedAt: null,
    });
    const summary = carimbo?.args.data.collectionSummary as {
      notReceived: unknown;
      stops: Array<{ deliveryId: string; kind: string }>;
    };
    expect(summary.notReceived).toEqual([
      { deliveryId: 'd-o', remainingCents: 7_000 },
    ]);
    expect(summary.stops.find((s) => s.deliveryId === 'd-o')?.kind).toBe(
      'NOT_RECEIVED',
    );
    // A decisao tem trilha propria, por parada, com o que o sistema diria.
    const trilha = h2.audit.createWithin.mock.calls.find(
      (call) => call[1].action === 'delivery.run.stop_not_received',
    )?.[1] as unknown as {
      entityId: string;
      metadata: Record<string, unknown>;
    };
    expect(trilha).toMatchObject({
      entityId: 'd-o',
      metadata: {
        runId: RUN_ID,
        remainingCents: 7_000,
        systemReason: 'ONLINE_NOT_CONFIRMED',
      },
    });
  });

  it('caixa fechado vence: nada e gravado e a razao e CASH_REGISTER_CLOSED', async () => {
    const h = cenario({
      stops: [PARADA_A, ONLINE_ABERTO],
      caixaAberto: false,
    });
    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto, { resolutions: [{ deliveryId: 'd-o' }] }),
      ATOR,
      CHAVE,
      3,
    );
    expect(resultado).toMatchObject({
      settlement: 'PENDING',
      settlementPendingReason: 'CASH_REGISTER_CLOSED',
    });
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
  });
});

describe('o recolhimento repetido da corrida PENDENTE (26/09/2026)', () => {
  const PRIMEIRA_VEZ = new Date('2026-09-26T20:00:00.000Z');
  /** A e B ja retornaram no primeiro recolhimento; o dinheiro nao entrou. */
  const RETORNADAS = [
    { ...PARADA_B, returnedAt: PRIMEIRA_VEZ },
    { ...PARADA_A, returnedAt: PRIMEIRA_VEZ },
  ];
  const reciboAnterior = {
    schema: 1,
    receiptId: 'cmd-anterior',
    previousReceiptIds: [],
    previousCollections: [],
    runId: RUN_ID,
    collectedAt: PRIMEIRA_VEZ.toISOString(),
    collectedBy: 'operador-0',
    settlement: 'PENDING',
    settlementPendingReason: 'CASH_REGISTER_CLOSED',
    expectedCashCents: 10_000,
    receivedCashCents: 9_000,
    differenceCents: -1_000,
    note: 'Faltou uma nota de 10',
  };
  const pendente = () =>
    cenario({
      stops: RETORNADAS,
      run: {
        version: 4,
        collectedAt: PRIMEIRA_VEZ,
        collectedBy: 'operador-0',
        collectedCashCents: 9_000,
        collectionReceiptId: 'cmd-anterior',
        collectionSummary: reciboAnterior,
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        returnedAt: PRIMEIRA_VEZ,
      },
    });

  it('sem valor novo no corpo, o CONTADO da primeira vez vale (com o motivo), nunca o esperado', async () => {
    const h = pendente();
    expect(h.visto.collect.eligible).toBe(true);

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      'acerta-agora-0001',
      4,
    );

    expect(resultado).toMatchObject({
      settlement: 'SETTLED',
      closed: true,
      // 90 contados na volta continuam 90: nao viram "bateu" porque o caixa
      // abriu. A falta cai na custodia do fundo (30 - 10 = 20).
      cashCollectedCents: 9_000,
      differenceCents: -1_000,
      changeFundReturnedCents: 2_000,
      // First-write-wins: a hora em que o motoboy foi recebido e a primeira.
      collectedAt: PRIMEIRA_VEZ.toISOString(),
    });
    const carimbo = h.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    expect(carimbo?.args.data).toMatchObject({
      collectedAt: PRIMEIRA_VEZ,
      collectedBy: 'operador-0',
      collectedCashCents: 9_000,
      settlementPendingReason: null,
    });
    const summary = carimbo?.args.data.collectionSummary as {
      note: string | null;
      previousReceiptIds: string[];
      previousCollections: Array<Record<string, unknown>>;
    };
    expect(summary.note).toBe('Faltou uma nota de 10');
    expect(summary.previousReceiptIds).toEqual(['cmd-anterior']);
    expect(summary.previousCollections).toEqual([
      {
        receiptId: 'cmd-anterior',
        collectedAt: PRIMEIRA_VEZ.toISOString(),
        collectedBy: 'operador-0',
        expectedCashCents: 10_000,
        receivedCashCents: 9_000,
        differenceCents: -1_000,
        note: 'Faltou uma nota de 10',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
      },
    ]);
    // A receita gravada continua sendo a das paradas (70 com nota de 100).
    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        deliveryId: 'd-a',
        input: { paymentMethod: 'CASH', tenderedCents: 10_000 },
      }),
    );
    // A diferenca e registrada de novo neste recibo, porque continua existindo.
    expect(
      h.audit.createWithin.mock.calls.map((call) => call[1].action),
    ).toContain('delivery.run.difference');
  });

  it('um valor novo no corpo e RECONTAGEM: vale ele, e o motivo passa a ser o do corpo', async () => {
    const h = pendente();
    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto, {
        receivedCashCents: 10_000,
        note: 'A nota de 10 estava no bolso do casaco',
      }),
      ATOR,
      'acerta-agora-0002',
      4,
    );
    expect(resultado).toMatchObject({
      cashCollectedCents: 10_000,
      differenceCents: 0,
      changeFundReturnedCents: 3_000,
    });
    const carimbo = h.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    const summary = carimbo?.args.data.collectionSummary as {
      note: string | null;
      previousCollections: Array<{ receivedCashCents: number }>;
    };
    expect(summary.note).toBe('A nota de 10 estava no bolso do casaco');
    expect(summary.previousCollections).toHaveLength(1);
    expect(summary.previousCollections[0].receivedCashCents).toBe(9_000);
  });

  it('recontagem diferente do esperado SEM motivo continua sendo recusada', async () => {
    const h = pendente();
    const r = await recusa(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h.visto, { receivedCashCents: 8_000 }),
        ATOR,
        'acerta-agora-0003',
        4,
      ),
    );
    expect(r.body.code).toBe('DELIVERY_RUN_DIFFERENCE_UNRESOLVED');
    expect(h.escritas).toEqual([]);
  });
});

describe('a trilha do retorno no recolhimento (26/09/2026)', () => {
  it('`delivery.run.returned` traz, por parada, a volta e o total percorrido — o que o caminho unitario ja gravava', async () => {
    const h = cenario({
      stops: [PARADA_B, { ...PARADA_A, returnDistanceMeters: 1_500 }],
    });
    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );
    const retorno = h.audit.createWithin.mock.calls.find(
      (call) => call[1].action === 'delivery.run.returned',
    )?.[1] as unknown as { metadata: Record<string, unknown> };
    expect(retorno.metadata).toMatchObject({
      source: 'COLLECT',
      returnedStopIds: ['d-b', 'd-a'],
      returnedStops: [
        // B: volta zero (parada do meio), ida de 4 km.
        { deliveryId: 'd-b', returnMeters: 0, totalTravelMeters: 4_000 },
        // A: a volta medida no despacho, somada a ida cobrada.
        { deliveryId: 'd-a', returnMeters: 1_500, totalTravelMeters: 5_500 },
      ],
    });
  });
});

describe('o recibo (26/09/2026)', () => {
  it('`closed` e `settlement` vem da LINHA da corrida, nunca do JSON gravado', async () => {
    // A corrida foi recolhida PENDENTE e fechada depois pelo caminho unitario
    // (`refreshRunClosureWithin` carimba `closedAt` e limpa a pendencia sem
    // reescrever `collectionSummary`).
    const fechadaDepois = new Date('2026-09-27T10:00:00.000Z');
    const prisma = {
      deliveryRun: {
        findFirst: jest.fn().mockResolvedValue({
          id: RUN_ID,
          collectedAt: new Date('2026-09-26T20:00:00.000Z'),
          collectedBy: 'operador-1',
          collectionReceiptId: 'cmd-1',
          collectionSummary: {
            schema: 1,
            receiptId: 'cmd-1',
            closed: false,
            settlement: 'PENDING',
            settlementPendingReason: 'CASH_REGISTER_CLOSED',
            expectedCashCents: 10_000,
          },
          closedAt: fechadaDepois,
          settlementPendingReason: null,
        }),
      },
    };
    const service = new DeliveryRunService(
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const recibo = await service.receipt(TENANT, BRANCH, RUN_ID);

    expect(prisma.deliveryRun.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: RUN_ID, tenantId: TENANT, branchId: BRANCH },
      }),
    );
    expect(recibo).toMatchObject({
      receiptId: 'cmd-1',
      closedAt: fechadaDepois.toISOString(),
      settlementPendingReason: null,
      summary: {
        // A composicao gravada continua; o estado e o da linha.
        expectedCashCents: 10_000,
        closed: true,
        settlement: 'SETTLED',
        settlementPendingReason: null,
      },
    });
  });
});

describe('o grupo legado', () => {
  it('e materializado sob trava (uma DeliveryRun, runId nas paradas) e recolhido com If-Match "0"', async () => {
    const legadas = [
      { ...PARADA_B, runId: null },
      { ...PARADA_A, runId: null },
    ];
    const h = cenario({
      stops: legadas,
      legacy: true,
      run: { version: 0, changeFundCents: null },
    });
    const chave = legacyRunKey(COURIER_ID, SAIDA);
    // O que o painel viu: a corrida legada, versao zero, sem fundo.
    const visto = buildDeliveryRunDto(
      { ...runHead({ version: 0, changeFundCents: null }), id: null },
      legadas.map((row) =>
        toRunStopInput(row as never, TICKETS.get(row.orderId) ?? null),
      ),
    );
    expect(visto.legacy).toBe(true);

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      chave,
      corpo(visto),
      ATOR,
      CHAVE,
      0,
    );

    expect(resultado.settlement).toBe('SETTLED');
    expect(h.tx.deliveryRun.create).toHaveBeenCalledTimes(1);
    const criacao = h.tx.deliveryRun.create.mock.calls[0][0];
    expect(criacao.data).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      courierId: COURIER_ID,
      dispatchedAt: SAIDA,
      dispatchedBy: null,
      changeFundCents: null,
    });
    const ligacao = h.escritas.find(
      (e) => e.model === 'deliveryOrder.updateMany' && e.args.data.runId,
    );
    expect(ligacao?.args.where).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      id: { in: ['d-b', 'd-a'] },
      runId: null,
    });
    // A materializacao vem DEPOIS das travas: a ordem conta -> entrega e
    // preservada e a reescrita do `runId` acontece em linhas ja nossas.
    const ordemTravas = h.queryRaw.mock.invocationCallOrder;
    const ordemCriacao = h.tx.deliveryRun.create.mock.invocationCallOrder[0];
    expect(ordemCriacao).toBeGreaterThan(ordemTravas[3]);
  });
});

describe('a recuperacao do legado no recolhimento (V3)', () => {
  it('caixa fechado: a parada entregue e nao concluida e recuperada pelo nucleo, com os insumos pre-travados', async () => {
    const h = cenario({ caixaAberto: false, pendentesFisicos: ['d-a'] });

    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    // O dinheiro fica pendente (caixa fechado), mas a comida ja chegou: o
    // pedido conclui e o estoque sai AGORA, nesta transacao.
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
    expect(h.delivery.pendingPhysicalEffectsWithin).toHaveBeenCalledWith(
      h.tx,
      TENANT,
      BRANCH,
      expect.arrayContaining(['d-a', 'd-b']),
    );
    expect(h.delivery.lockSettlementStockWithin).toHaveBeenCalledTimes(1);
    expect(h.delivery.lockSettlementStockWithin.mock.calls[0][2]).toEqual([
      'order-d-a',
    ]);
    expect(h.delivery.physical.applyEffectsWithin).toHaveBeenCalledTimes(1);
    expect(h.delivery.physical.applyEffectsWithin).toHaveBeenCalledWith(h.tx, {
      tenantId: TENANT,
      branchId: BRANCH,
      deliveryId: 'd-a',
      actor: {
        kind: 'USER',
        sub: ATOR.sub,
        tenantId: TENANT,
        branchId: BRANCH,
      },
      source: 'RUN_COLLECT',
      ingredientsPreLocked: true,
    });
    // A pre-trava vem ANTES do nucleo.
    expect(
      h.delivery.lockSettlementStockWithin.mock.invocationCallOrder[0],
    ).toBeLessThan(
      h.delivery.physical.applyEffectsWithin.mock.invocationCallOrder[0],
    );
    // Trilha de estoque e avisos, DEPOIS do commit, uma vez.
    expect(h.delivery.physical.recordStockAudit).toHaveBeenCalledTimes(1);
    expect(h.delivery.physical.announce).toHaveBeenCalledTimes(1);
  });

  it('parada pendente que baixa AGORA passa so pela baixa (que chama o nucleo): nada de segunda aplicacao', async () => {
    const h = cenario({ pendentesFisicos: ['d-a'] });

    await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(h.delivery.settleDeliveryWithin).toHaveBeenCalledWith(
      h.tx,
      expect.objectContaining({
        deliveryId: 'd-a',
        source: 'RUN_COLLECT',
        ingredientsPreLocked: true,
      }),
    );
    expect(h.delivery.physical.applyEffectsWithin).not.toHaveBeenCalled();
    // A pre-trava e UMA, e o pedido pendente nao entra duas vezes.
    expect(h.delivery.lockSettlementStockWithin).toHaveBeenCalledTimes(1);
    expect(
      [...h.delivery.lockSettlementStockWithin.mock.calls[0][2]].sort(),
    ).toEqual(['order-d-a', 'order-d-b']);
  });
});

describe('o recibo revisao a revisao (Entregas V3 6.1)', () => {
  type RevisaoCriada = { data: Record<string, unknown> };
  const PRIMEIRA_VEZ = new Date('2026-09-26T20:00:00.000Z');
  const retornadas = () => [
    { ...PARADA_B, returnedAt: PRIMEIRA_VEZ },
    { ...PARADA_A, returnedAt: PRIMEIRA_VEZ },
  ];

  it('acrescenta UMA revisao DEPOIS do CAS da corrida, com o id do comando, a contagem e todas as parcelas', async () => {
    const h = cenario();

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      CHAVE,
      3,
    );

    expect(h.tx.deliveryRunReceiptRevision.create).toHaveBeenCalledTimes(1);
    // Nada a ler antes: a corrida nunca foi recolhida (`receiptSeq` 0).
    expect(h.tx.deliveryRunReceiptRevision.findFirst).not.toHaveBeenCalled();
    const [criada] = h.tx.deliveryRunReceiptRevision.create.mock.calls[0] as [
      RevisaoCriada,
    ];
    expect(criada.data).toMatchObject({
      id: resultado.receiptId,
      commandId: resultado.receiptId,
      tenantId: TENANT,
      branchId: BRANCH,
      runId: RUN_ID,
      seq: 1,
      kind: 'COLLECT',
      supersedesId: null,
      actorId: 'operador-1',
      settlement: 'SETTLED',
      settlementPendingReason: null,
      expectedCashCents: 10_000,
      countKind: 'CONFIRMED_EXPECTED',
      countedCashCents: 10_000,
      differenceCents: 0,
      countReason: null,
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
      electronicCents: 0,
      notReceivedCents: 0,
      cashRegisterIds: ['caixa-1'],
    });
    expect(criada.data.body).toMatchObject({
      schema: 2,
      stopsChanged: ['d-b', 'd-a'],
      stops: [
        { deliveryId: 'd-b', kind: 'PREPAID', paymentIds: [] },
        {
          deliveryId: 'd-a',
          kind: 'CASH',
          paymentIds: ['pay-d-a'],
          cashRegisterId: 'caixa-1',
        },
      ],
    });

    // A ordem: o CAS da corrida (a ultima trava) antes da revisao, e o
    // `receiptSeq` sobe na MESMA escrita.
    const carimbo = h.escritas.find(
      (e) => e.model === 'deliveryRun.updateMany' && e.args.data.collectedAt,
    );
    expect(carimbo?.args.data).toMatchObject({
      receiptSeq: { increment: 1 },
    });
    const ordemCas = Math.max(
      ...h.tx.deliveryRun.updateMany.mock.invocationCallOrder,
    );
    expect(
      h.tx.deliveryRunReceiptRevision.create.mock.invocationCallOrder[0],
    ).toBeGreaterThan(ordemCas);
  });

  it('o acerto le a CABECA (seq = receiptSeq), carrega a contagem dela e encadeia a proxima', async () => {
    const h = cenario({
      stops: retornadas(),
      run: {
        version: 4,
        collectedAt: PRIMEIRA_VEZ,
        collectedBy: 'operador-0',
        collectedCashCents: 9_000,
        collectionReceiptId: 'cmd-r1',
        collectionSummary: {
          schema: 1,
          receiptId: 'cmd-r1',
          collectedAt: PRIMEIRA_VEZ.toISOString(),
          expectedCashCents: 10_000,
          receivedCashCents: 9_000,
          note: 'Faltou uma nota de 10',
        },
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        returnedAt: PRIMEIRA_VEZ,
        receiptSeq: 1,
      },
    });
    h.tx.deliveryRunReceiptRevision.findFirst.mockResolvedValue({
      id: 'cmd-r1',
      seq: 1,
      expectedCashCents: 10_000,
      countKind: 'COUNTED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: 'Faltou uma nota de 10',
      cashSalesCents: 7_000,
      changeFundCents: 3_000,
      prepaidCents: 5_000,
      electronicCents: 0,
      body: {
        schema: 2,
        collectedAt: PRIMEIRA_VEZ.toISOString(),
        returnedAt: PRIMEIRA_VEZ.toISOString(),
        stops: [],
      },
    });

    const resultado = await h.service.collect(
      TENANT,
      BRANCH,
      RUN_ID,
      corpo(h.visto),
      ATOR,
      'acerta-agora-0002',
      4,
    );

    expect(resultado).toMatchObject({
      settlement: 'SETTLED',
      cashCollectedCents: 9_000,
      differenceCents: -1_000,
    });
    expect(h.tx.deliveryRunReceiptRevision.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: TENANT, branchId: BRANCH, runId: RUN_ID, seq: 1 },
      }),
    );
    const [criada] = h.tx.deliveryRunReceiptRevision.create.mock.calls[0] as [
      RevisaoCriada,
    ];
    expect(criada.data).toMatchObject({
      seq: 2,
      kind: 'SETTLEMENT',
      supersedesId: 'cmd-r1',
      countKind: 'CARRIED',
      countedCashCents: 9_000,
      differenceCents: -1_000,
      countReason: 'Faltou uma nota de 10',
      settlement: 'SETTLED',
    });
    expect(criada.data.body).toMatchObject({
      resolvedPendingReason: 'CASH_REGISTER_CLOSED',
      supersedesLegacyReceiptId: null,
    });
  });

  it('`receiptSeq` apontando para uma revisao que nao existe falha fechado, sem escrever recibo', async () => {
    const h = cenario({
      stops: retornadas(),
      run: {
        version: 4,
        collectedAt: PRIMEIRA_VEZ,
        collectionReceiptId: 'cmd-r1',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        returnedAt: PRIMEIRA_VEZ,
        receiptSeq: 1,
      },
    });

    await expect(
      h.service.collect(
        TENANT,
        BRANCH,
        RUN_ID,
        corpo(h.visto),
        ATOR,
        'acerta-agora-0003',
        4,
      ),
    ).rejects.toThrow(/sem a revisao 1/);
    expect(h.tx.deliveryRunReceiptRevision.create).not.toHaveBeenCalled();
    expect(h.delivery.settleDeliveryWithin).not.toHaveBeenCalled();
  });
});

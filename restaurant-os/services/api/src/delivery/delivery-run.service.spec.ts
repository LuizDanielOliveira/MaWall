import { HttpException, HttpStatus } from '@nestjs/common';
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

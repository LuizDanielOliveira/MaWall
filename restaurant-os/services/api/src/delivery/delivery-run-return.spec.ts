import type { Prisma } from '@prisma/client';
import { refreshRunClosureWithin } from './delivery-run-return';

/**
 * O FECHAMENTO PELO CAMINHO UNITARIO DEIXA RECIBO (Entregas V3 6.1, D-C), com
 * um `tx` duble. A composicao contra o Postgres (STOP_SETTLEMENT depois do
 * "nao recebido", STOP_CLOSURE da corrida nunca recolhida) esta em
 * `delivery-run-receipt.integration.spec.ts`; aqui, o que so este arquivo
 * decide: a revisao nasce SO quando a corrida fecha nesta chamada, na mesma
 * escrita que sobe `receiptSeq`, e a baixa do parceiro (sem parcela nem caixa)
 * entra com as referencias que trouxe.
 */

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';
const RUN = 'run-1';
const AGORA = new Date('2026-09-27T21:00:00.000Z');
const SAIDA = new Date('2026-09-27T20:00:00.000Z');

type Escrita = {
  where: Record<string, unknown>;
  data: Record<string, unknown>;
};
type RevisaoCriada = { data: Record<string, unknown> };

function txDuble(options: {
  paradas: Array<{
    status: string;
    settledAt: Date | null;
    returnedAt: Date | null;
  }>;
  run?: Partial<{
    closedAt: Date | null;
    returnedAt: Date | null;
    settlementPendingReason: string | null;
    collectedAt: Date | null;
  }>;
}) {
  const escritas: Escrita[] = [];
  const run = {
    version: 7,
    closedAt: null,
    returnedAt: SAIDA,
    settlementPendingReason: null,
    collectedAt: null,
    ...options.run,
  };
  const tx = {
    deliveryRun: {
      findFirst: jest.fn((args: { select: Record<string, boolean> }) =>
        Promise.resolve(
          args.select.receiptSeq
            ? {
                receiptSeq: 1,
                collectedAt: run.collectedAt,
                returnedAt: run.returnedAt,
                changeFundCents: null,
                collectionSummary: null,
              }
            : run,
        ),
      ),
      updateMany: jest.fn((args: Escrita) => {
        escritas.push(args);
        return Promise.resolve({ count: 1 });
      }),
    },
    deliveryOrder: {
      findMany: jest.fn((args: { select: Record<string, unknown> }) =>
        Promise.resolve(
          args.select.code
            ? [
                {
                  id: 'd-a',
                  code: '#D-A',
                  status: 'DELIVERED',
                  settledAt: AGORA,
                  dispatchedAt: SAIDA,
                  paymentStatus: 'PREPAID',
                  amountReceivedCents: 0,
                  changeCents: 0,
                  totalCents: 4_500,
                  order: null,
                },
              ]
            : options.paradas,
        ),
      ),
    },
    externalPaymentRecord: { findMany: jest.fn().mockResolvedValue([]) },
    deliveryRunReceiptRevision: {
      findFirst: jest.fn(),
      create: jest.fn((args: RevisaoCriada) =>
        Promise.resolve({ id: String(args.data.id) }),
      ),
    },
  };
  return { tx, escritas };
}

describe('o fechamento pelo caminho unitario deixa recibo (D-C)', () => {
  it('a baixa do parceiro que fecha a corrida acrescenta STOP_CLOSURE na mesma escrita que sobe receiptSeq', async () => {
    const { tx, escritas } = txDuble({
      paradas: [{ status: 'DELIVERED', settledAt: AGORA, returnedAt: AGORA }],
    });

    const resultado = await refreshRunClosureWithin(
      tx as unknown as Prisma.TransactionClient,
      {
        tenantId: TENANT,
        branchId: BRANCH,
        runId: RUN,
        now: AGORA,
        actorId: 'operador-1',
        settledStop: {
          deliveryId: 'd-a',
          paymentIds: [],
          cashRegisterId: null,
          parts: [],
          commandId: null,
        },
      },
    );

    const revisao = tx.deliveryRunReceiptRevision.create.mock.calls[0]?.[0];
    // A revisao acrescentada volta para quem chama (o aviso do caixa, 6.4):
    // so ids e o numero da revisao.
    expect(resultado).toEqual({
      closed: true,
      returnedPromoted: false,
      version: 8,
      receipt: { runId: RUN, receiptId: revisao?.data.id, seq: 1 },
    });
    expect(typeof revisao?.data.id).toBe('string');
    expect(escritas).toHaveLength(1);
    expect(escritas[0].data).toMatchObject({
      closedAt: AGORA,
      settlementPendingReason: null,
      version: { increment: 1 },
      receiptSeq: { increment: 1 },
    });
    expect(tx.deliveryRunReceiptRevision.create).toHaveBeenCalledTimes(1);
    const [criada] = tx.deliveryRunReceiptRevision.create.mock.calls[0];
    expect(criada.data).toMatchObject({
      tenantId: TENANT,
      branchId: BRANCH,
      runId: RUN,
      seq: 1,
      kind: 'STOP_CLOSURE',
      supersedesId: null,
      commandId: null,
      actorId: 'operador-1',
      createdAt: AGORA,
      countKind: 'NONE',
      countedCashCents: null,
      prepaidCents: 4_500,
      cashRegisterIds: [],
    });
    expect(criada.data.body).toMatchObject({
      closedByStopId: 'd-a',
      stopsChanged: ['d-a'],
      stops: [{ deliveryId: 'd-a', kind: 'PREPAID', paymentIds: [] }],
    });
    // A revisao vem DEPOIS da escrita que fecha (a trava da corrida).
    expect(
      tx.deliveryRunReceiptRevision.create.mock.invocationCallOrder[0],
    ).toBeGreaterThan(tx.deliveryRun.updateMany.mock.invocationCallOrder[0]);
  });

  it('parada ainda devendo: nao fecha, nao sobe receiptSeq e nao escreve recibo', async () => {
    const { tx, escritas } = txDuble({
      paradas: [
        { status: 'DELIVERED', settledAt: AGORA, returnedAt: AGORA },
        { status: 'DELIVERED', settledAt: null, returnedAt: AGORA },
      ],
    });

    const resultado = await refreshRunClosureWithin(
      tx as unknown as Prisma.TransactionClient,
      {
        tenantId: TENANT,
        branchId: BRANCH,
        runId: RUN,
        now: AGORA,
        actorId: 'operador-1',
      },
    );

    expect(resultado.closed).toBe(false);
    expect(resultado.receipt).toBeNull();
    expect(escritas).toEqual([]);
    expect(tx.deliveryRunReceiptRevision.create).not.toHaveBeenCalled();
  });

  it('corrida ja fechada por outro caminho (CAS perdido): nenhuma revisao', async () => {
    const { tx } = txDuble({
      paradas: [{ status: 'DELIVERED', settledAt: AGORA, returnedAt: AGORA }],
    });
    tx.deliveryRun.updateMany.mockResolvedValueOnce({ count: 0 });

    const resultado = await refreshRunClosureWithin(
      tx as unknown as Prisma.TransactionClient,
      {
        tenantId: TENANT,
        branchId: BRANCH,
        runId: RUN,
        now: AGORA,
        actorId: null,
      },
    );

    expect(resultado.closed).toBe(false);
    expect(resultado.receipt).toBeNull();
    expect(tx.deliveryRunReceiptRevision.create).not.toHaveBeenCalled();
  });
});

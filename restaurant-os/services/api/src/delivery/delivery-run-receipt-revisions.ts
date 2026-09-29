import { randomUUID } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { runStopDeclarationOf } from './delivery-run-collect';
import { LATEST_DOOR_DECLARATION } from './door-payment-read';
import {
  headFromLegacySummary,
  readRevisionBody,
  receiptDeclarationRefOf,
  RECEIPT_COUNT_KINDS,
  stopClosureRevision,
  stopSettlementRevision,
  type ClosureStopInput,
  type ReceiptCountKind,
  type ReceiptHead,
  type ReceiptRevisionColumns,
  type ReceiptRevisionKind,
  type SettledStopInput,
} from './delivery-run-receipt';

/**
 * AS ESCRITAS DO RECIBO DA CORRIDA (Entregas V3 6.1), sobre o `tx` do
 * chamador — o mesmo desenho de `delivery-run-return.ts`: nada injetado, e a
 * revisao nasce na MESMA transacao do fato que ela descreve.
 *
 * ORDEM DAS TRAVAS. A revisao e a ultima escrita: conta -> entrega -> [caixa
 * FOR SHARE] -> insumos -> ... -> corrida (CAS/fechamento) -> revisao (so de
 * acrescimo). Ela nao trava nada que outro caminho trave antes; o unique
 * `(tenantId, branchId, runId, seq)` e o que faz dois escritores concorrentes
 * colidirem em vez de gravarem duas verdades.
 */

export const RECEIPT_HEAD_SELECT = {
  id: true,
  seq: true,
  expectedCashCents: true,
  countKind: true,
  countedCashCents: true,
  differenceCents: true,
  countReason: true,
  cashSalesCents: true,
  changeFundCents: true,
  prepaidCents: true,
  electronicCents: true,
  body: true,
} satisfies Prisma.DeliveryRunReceiptRevisionSelect;

/**
 * A REVISAO `seq` DA CORRIDA, como cabeca para a proxima. Um `seq` gravado na
 * corrida sem a linha correspondente e corrupcao, e falha fechado: acrescentar
 * por cima de um buraco esconderia o que sumiu.
 */
export async function readReceiptHeadWithin(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; branchId: string; runId: string; seq: number },
): Promise<ReceiptHead & { id: string }> {
  const row = await tx.deliveryRunReceiptRevision.findFirst({
    where: {
      tenantId: params.tenantId,
      branchId: params.branchId,
      runId: params.runId,
      seq: params.seq,
    },
    select: RECEIPT_HEAD_SELECT,
  });
  const body = row ? readRevisionBody(row.body) : null;
  if (!row || !body) {
    throw new Error(
      `Recibo da corrida ${params.runId} sem a revisao ${params.seq} (DeliveryRun.receiptSeq aponta para uma linha ausente ou ilegivel)`,
    );
  }
  return {
    id: row.id,
    expectedCashCents: row.expectedCashCents,
    countKind: asCountKind(row.countKind),
    countedCashCents: row.countedCashCents,
    differenceCents: row.differenceCents,
    countReason: row.countReason,
    cashSalesCents: row.cashSalesCents,
    changeFundCents: row.changeFundCents,
    prepaidCents: row.prepaidCents,
    electronicCents: row.electronicCents,
    body,
  };
}

/** Acrescenta UMA revisao. Nunca atualiza: o gatilho recusaria. */
export async function insertReceiptRevisionWithin(
  tx: Prisma.TransactionClient,
  params: {
    id: string;
    tenantId: string;
    branchId: string;
    runId: string;
    seq: number;
    kind: ReceiptRevisionKind;
    supersedesId: string | null;
    commandId: string | null;
    actorId: string | null;
    createdAt: Date;
    columns: ReceiptRevisionColumns;
  },
): Promise<void> {
  const { columns } = params;
  await tx.deliveryRunReceiptRevision.create({
    data: {
      id: params.id,
      tenantId: params.tenantId,
      branchId: params.branchId,
      runId: params.runId,
      seq: params.seq,
      kind: params.kind,
      supersedesId: params.supersedesId,
      commandId: params.commandId,
      actorId: params.actorId,
      createdAt: params.createdAt,
      settlement: columns.settlement,
      settlementPendingReason: columns.settlementPendingReason,
      expectedCashCents: columns.expectedCashCents,
      countKind: columns.countKind,
      countedCashCents: columns.countedCashCents,
      differenceCents: columns.differenceCents,
      countReason: columns.countReason,
      cashSalesCents: columns.cashSalesCents,
      changeFundCents: columns.changeFundCents,
      prepaidCents: columns.prepaidCents,
      electronicCents: columns.electronicCents,
      notReceivedCents: columns.notReceivedCents,
      cashRegisterIds: columns.cashRegisterIds,
      body: columns.body,
    },
    select: { id: true },
  });
}

/**
 * O FECHAMENTO PELO CAMINHO UNITARIO DEIXA RECIBO (D-C).
 *
 * Chamado por `refreshRunClosureWithin` logo depois de ELE fechar a corrida
 * (`closedAt`, pendencia limpa, `receiptSeq` +1) — com a linha da corrida ja
 * travada pela propria escrita. Relê a corrida, a revisao anterior, as
 * paradas e os pagamentos das contas delas, e acrescenta:
 *
 * - `STOP_SETTLEMENT` quando a corrida foi recolhida: a contagem e a custodia
 *   continuam as da revisao anterior (ou do recibo v1, para a corrida
 *   recolhida antes desta tabela), e a parada acertada agora entra com as
 *   referencias exatas (`settledStop`).
 * - `STOP_CLOSURE` quando nunca foi recolhida: a composicao sai das paradas e
 *   dos pagamentos, sem contagem.
 */
export async function appendClosureRevisionWithin(
  tx: Prisma.TransactionClient,
  params: {
    tenantId: string;
    branchId: string;
    runId: string;
    now: Date;
    actorId: string | null;
    resolvedPendingReason: string | null;
    settledStop?: SettledStopInput;
  },
): Promise<RunReceiptRevised> {
  const { tenantId, branchId, runId } = params;
  const run = await tx.deliveryRun.findFirst({
    where: { id: runId, tenantId, branchId },
    select: {
      receiptSeq: true,
      collectedAt: true,
      returnedAt: true,
      changeFundCents: true,
      collectionSummary: true,
    },
  });
  if (!run) {
    // A escrita que fechou a corrida acabou de acontecer nesta transacao: sem
    // a linha, `receiptSeq` ficaria apontando para um buraco.
    throw new Error(`Corrida ${runId} sumiu entre o fechamento e o recibo`);
  }
  const seq = run.receiptSeq;
  const head =
    seq > 1
      ? await readReceiptHeadWithin(tx, {
          tenantId,
          branchId,
          runId,
          seq: seq - 1,
        })
      : null;
  const stops = await readClosureStopsWithin(tx, { tenantId, branchId, runId });
  const settledStop = params.settledStop ?? null;
  const previous =
    head ??
    (run.collectedAt ? headFromLegacySummary(run.collectionSummary) : null);

  let kind: ReceiptRevisionKind;
  let columns: ReceiptRevisionColumns;
  if (run.collectedAt && previous) {
    kind = 'STOP_SETTLEMENT';
    columns = stopSettlementRevision({
      head: previous,
      stops,
      settledStop,
      returnedAt: run.returnedAt,
      resolvedPendingReason: params.resolvedPendingReason,
    });
  } else {
    // Nunca recolhida — ou recolhida com um recibo ilegivel, e ai o fechamento
    // descreve o que o banco tem, sem inventar a contagem que nao se le.
    kind = run.collectedAt ? 'STOP_SETTLEMENT' : 'STOP_CLOSURE';
    columns = stopClosureRevision({
      stops,
      settledStop,
      changeFundCents: run.changeFundCents,
      returnedAt: run.returnedAt,
      resolvedPendingReason: params.resolvedPendingReason,
    });
    columns.body.collectedAt = run.collectedAt?.toISOString() ?? null;
  }
  const receiptId = randomUUID();
  await insertReceiptRevisionWithin(tx, {
    id: receiptId,
    tenantId,
    branchId,
    runId,
    seq,
    kind,
    supersedesId: head?.id ?? null,
    commandId: settledStop?.commandId ?? null,
    actorId: params.actorId,
    createdAt: params.now,
    columns,
  });
  return { runId, receiptId, seq };
}

/**
 * A REVISAO QUE UMA ESCRITA ACRESCENTOU AO RECIBO (Entregas V3 6.4): o que o
 * aviso `cash_register.delivery_run.updated` leva depois do commit — so ids e
 * o numero da revisao, nunca dinheiro nem nome.
 */
export type RunReceiptRevised = {
  runId: string;
  receiptId: string;
  seq: number;
};

/**
 * As paradas da corrida e os pagamentos da conta de cada uma, numa leitura de
 * quantidade FIXA de comandos (duas), qualquer que seja o tamanho da corrida.
 * Pagamento anterior a saida da parada nao e da porta: fica de fora. A
 * declaracao da porta vem pela relacao do mesmo select (a revisao mais
 * recente) e e escolhida por `runStopDeclarationOf` — o leitor do Recolher.
 */
async function readClosureStopsWithin(
  tx: Prisma.TransactionClient,
  params: { tenantId: string; branchId: string; runId: string },
): Promise<ClosureStopInput[]> {
  const { tenantId, branchId, runId } = params;
  const rows = await tx.deliveryOrder.findMany({
    where: { tenantId, branchId, runId },
    select: {
      id: true,
      code: true,
      status: true,
      settledAt: true,
      dispatchedAt: true,
      paymentStatus: true,
      amountReceivedCents: true,
      changeCents: true,
      totalCents: true,
      attemptNo: true,
      doorDeclarations: LATEST_DOOR_DECLARATION,
      order: {
        select: {
          bill: { select: { id: true, totalCents: true, paidCents: true } },
        },
      },
    },
    orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
  });
  const billIds = rows
    .map((row) => row.order?.bill?.id)
    .filter((id): id is string => !!id);
  const payments =
    billIds.length > 0
      ? await tx.externalPaymentRecord.findMany({
          where: { tenantId, branchId, billId: { in: billIds } },
          select: {
            id: true,
            billId: true,
            method: true,
            amountCents: true,
            tenderedCents: true,
            changeCents: true,
            cashRegisterId: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        })
      : [];
  return rows.map((row) => {
    const bill = row.order?.bill ?? null;
    return {
      deliveryId: row.id,
      code: row.code,
      status: row.status,
      settledAt: row.settledAt,
      paymentStatus: row.paymentStatus,
      amountReceivedCents: row.amountReceivedCents,
      changeCents: row.changeCents,
      totalCents: row.totalCents,
      bill: bill
        ? { totalCents: bill.totalCents, paidCents: bill.paidCents }
        : null,
      payments: bill
        ? payments
            .filter(
              (payment) =>
                payment.billId === bill.id &&
                (!row.dispatchedAt ||
                  payment.createdAt.getTime() >= row.dispatchedAt.getTime()),
            )
            .map((payment) => ({
              id: payment.id,
              method: payment.method,
              amountCents: payment.amountCents,
              tenderedCents: payment.tenderedCents,
              changeCents: payment.changeCents,
              cashRegisterId: payment.cashRegisterId,
            }))
        : [],
      declaration: receiptDeclarationRefOf(runStopDeclarationOf(row)),
    };
  });
}

function asCountKind(value: string): ReceiptCountKind {
  const known = RECEIPT_COUNT_KINDS.find((kind) => kind === value);
  if (!known) {
    throw new Error(`countKind desconhecido no recibo da corrida: ${value}`);
  }
  return known;
}

import { Prisma } from '@prisma/client';
import {
  lockBillForUpdate,
  lockDeliveryForUpdate,
} from '../database/transaction-locks';
import {
  REFUND_ATTEMPT_PREFIX,
  REFUND_UNSETTLED_PREFIX,
} from '../payments/payment-attention.query';
import {
  AMOUNT_MISMATCH_PREFIX,
  AMOUNT_UNREADABLE_PREFIX,
} from '../payments/payment-charges.service';
import {
  autoResolveStopIncidentsWithin,
  INCIDENT_ROW_SELECT,
  incidentNotice,
  lockActiveStopIncidentsWithin,
  openIncidentWithin,
  transitionIncidentWithin,
  type IncidentNotice,
  type IncidentRow,
} from './delivery-incident-write';
import {
  declarationOfAttempt,
  DOOR_DECLARATION_SELECT,
} from './door-payment-read';

/**
 * A VARREDURA DOS CONFLITOS DE PAGAMENTO DA PORTA (Entregas V3 4.4, §1.7,
 * §2.6, PAY07).
 *
 * Dois conflitos que nenhum comando ve sozinho, porque o segundo fato chega
 * por outro caminho (o Pix que liquida no provedor):
 *
 *   - ANTES DO RECOLHIMENTO (`DECLARED_THEN_PAID`): o motoboy declarou dinheiro
 *     recebido na porta e a conta, depois, foi paga por outro caminho — o que
 *     a porta disse passou do que a conta ainda deve. O recolhimento vai
 *     planejar `DOUBLE_PAID` e guardar a sobra em custodia; a varredura abre a
 *     ocorrencia ANTES, para o financeiro saber enquanto a moto ainda volta;
 *   - DEPOIS DO RECOLHIMENTO (`SETTLE_BLOCKED_AFTER_DOOR`): a porta ja foi
 *     baixada e a conta fechada; o Pix liquidou depois, `registerPayment`
 *     recusou (conta fechada) e a cobranca ficou em "dinheiro preso"
 *     (`SETTLE_BLOCKED`). A ocorrencia guarda o id da cobranca
 *     (`resolutionRef.chargeId`); o estorno e do dominio de pagamentos
 *     (`refundSettledCharge`), nunca daqui.
 *
 * NADA E APAGADO NEM REESCRITO: nem a declaracao, nem o pagamento online, nem
 * a cobranca. A ocorrencia e encaminhada ao financeiro (BILLS) e so fecha com a
 * prova do que o dono fez (§2.5).
 *
 * AS TRAVAS: a leitura dos candidatos e sem trava; cada abertura roda numa
 * transacao do chamador com conta -> entrega -> ocorrencia, e RECONFERE o
 * conflito sob as travas — o candidato de uma leitura velha nao abre nada.
 */

type Scope = { tenantId: string; branchId: string };

/** Quantas paradas e cobrancas uma passada olha, no maximo. */
export const DOOR_CONFLICT_SCAN_LIMIT = 200;

export const DOOR_CONFLICT_SWEEP_ACTOR = 'system:door-conflict-sweep';

export type DoorConflictCandidate =
  | {
      kind: 'DECLARED_THEN_PAID';
      deliveryId: string;
      billId: string;
      attemptNo: number;
      declarationId: string;
    }
  | {
      kind: 'SETTLE_BLOCKED_AFTER_DOOR';
      deliveryId: string;
      billId: string;
      attemptNo: number;
      chargeId: string;
    };

/**
 * `SETTLE_BLOCKED` e a mesma leitura de `attentionOf`: PAID com marcador de
 * falha que NAO e de estorno nem de valor nao conferido.
 */
function settleBlocked(settleError: string | null): boolean {
  if (settleError === null) return false;
  return !(
    settleError.startsWith(REFUND_ATTEMPT_PREFIX) ||
    settleError.startsWith(REFUND_UNSETTLED_PREFIX) ||
    settleError.startsWith(AMOUNT_MISMATCH_PREFIX) ||
    settleError.startsWith(AMOUNT_UNREADABLE_PREFIX)
  );
}

type ConflictReader = Pick<
  Prisma.TransactionClient,
  | 'deliveryOrder'
  | 'deliveryDoorDeclaration'
  | 'bill'
  | 'paymentCharge'
  | 'deliveryIncident'
>;

/**
 * OS CANDIDATOS, sem trava. Consultas planas, uma por pergunta, com tenant e
 * filial literais: nenhuma consulta por parada.
 */
export async function findDoorPaymentConflicts(
  db: ConflictReader,
  scope: Scope,
  limit = DOOR_CONFLICT_SCAN_LIMIT,
): Promise<DoorConflictCandidate[]> {
  const candidates: DoorConflictCandidate[] = [];

  // (a) Entregue, sem baixa, com a porta ainda nao registrada no razao.
  const open = await db.deliveryOrder.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: 'DELIVERED',
      settledAt: null,
      paymentStatus: { not: 'PARTIAL_AT_DOOR' },
      orderId: { not: null },
    },
    select: { id: true, orderId: true, attemptNo: true },
    orderBy: [{ deliveredAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
  if (open.length > 0) {
    const [declarations, bills, conflicts] = await Promise.all([
      db.deliveryDoorDeclaration.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          deliveryId: { in: open.map((row) => row.id) },
        },
        select: { ...DOOR_DECLARATION_SELECT, deliveryId: true },
      }),
      db.bill.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          orderId: {
            in: open
              .map((row) => row.orderId)
              .filter((id): id is string => id !== null),
          },
        },
        select: { id: true, orderId: true, totalCents: true, paidCents: true },
      }),
      db.deliveryIncident.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          deliveryId: { in: open.map((row) => row.id) },
          kind: 'PAYMENT_CONFLICT',
        },
        select: { deliveryId: true, attemptNo: true },
      }),
    ]);
    const billByOrder = new Map(bills.map((bill) => [bill.orderId, bill]));
    const flagged = new Set(
      conflicts.map((row) => `${row.deliveryId}:${row.attemptNo}`),
    );
    for (const stop of open) {
      const bill = stop.orderId ? billByOrder.get(stop.orderId) : undefined;
      if (!bill) continue;
      if (flagged.has(`${stop.id}:${stop.attemptNo}`)) continue;
      const declaration = declarationOfAttempt(
        declarations.filter((row) => row.deliveryId === stop.id),
        stop.attemptNo,
      );
      if (!declaredAboveDue(declaration, bill)) continue;
      candidates.push({
        kind: 'DECLARED_THEN_PAID',
        deliveryId: stop.id,
        billId: bill.id,
        attemptNo: stop.attemptNo,
        declarationId: declaration!.id,
      });
    }
  }

  // (b) Cobranca paga que nao entrou no caixa, numa conta baixada pela porta.
  const charges = await db.paymentCharge.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: 'PAID',
      settleError: { not: null },
      billId: { not: null },
    },
    select: { id: true, billId: true, settleError: true },
    orderBy: [{ updatedAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
  const blocked = charges.filter((charge) => settleBlocked(charge.settleError));
  if (blocked.length > 0) {
    const bills = await db.bill.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: {
          in: blocked
            .map((charge) => charge.billId)
            .filter((id): id is string => id !== null),
        },
        orderId: { not: null },
      },
      select: { id: true, orderId: true },
    });
    const doorSettled = await db.deliveryOrder.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId: {
          in: bills
            .map((bill) => bill.orderId)
            .filter((id): id is string => id !== null),
        },
        paymentStatus: 'PAID_AT_DOOR',
        settledAt: { not: null },
      },
      select: { id: true, orderId: true, attemptNo: true },
    });
    const linked = await db.deliveryIncident.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        deliveryId: { in: doorSettled.map((row) => row.id) },
        kind: 'PAYMENT_CONFLICT',
      },
      select: { resolutionRef: true },
    });
    const linkedCharges = new Set(
      linked
        .map((row) => chargeIdOf(row.resolutionRef))
        .filter((id): id is string => id !== null),
    );
    const billOrder = new Map(bills.map((bill) => [bill.id, bill.orderId]));
    const stopByOrder = new Map(doorSettled.map((row) => [row.orderId, row]));
    for (const charge of blocked) {
      if (linkedCharges.has(charge.id)) continue;
      const orderId = charge.billId ? billOrder.get(charge.billId) : null;
      const stop = orderId ? stopByOrder.get(orderId) : undefined;
      if (!stop || !charge.billId) continue;
      candidates.push({
        kind: 'SETTLE_BLOCKED_AFTER_DOOR',
        deliveryId: stop.id,
        billId: charge.billId,
        attemptNo: stop.attemptNo,
        chargeId: charge.id,
      });
    }
  }
  return candidates;
}

/** A porta disse ter recebido MAIS do que a conta ainda deve? */
function declaredAboveDue(
  declaration: { outcome: string; receivedCents: number } | null,
  bill: { totalCents: number; paidCents: number },
): boolean {
  if (!declaration) return false;
  if (declaration.outcome !== 'RECEIVED' && declaration.outcome !== 'PARTIAL') {
    return false;
  }
  if (declaration.receivedCents <= 0) return false;
  const remaining = Math.max(0, bill.totalCents - bill.paidCents);
  return declaration.receivedCents > remaining;
}

function chargeIdOf(ref: Prisma.JsonValue | null): string | null {
  if (!ref || typeof ref !== 'object' || Array.isArray(ref)) return null;
  const chargeId = (ref as Record<string, unknown>).chargeId;
  return typeof chargeId === 'string' ? chargeId : null;
}

/**
 * ABRE O CONFLITO DE UM CANDIDATO, sob conta -> entrega -> ocorrencia, na
 * transacao do chamador — e so se ele ainda vale sob as travas. Devolve o
 * aviso (so ids) ou nulo quando nao ha mais nada a abrir.
 */
export async function openDoorConflictWithin(
  tx: Prisma.TransactionClient,
  scope: Scope,
  candidate: DoorConflictCandidate,
  now: Date,
): Promise<IncidentNotice | null> {
  if (
    !(await lockBillForUpdate(
      tx,
      scope.tenantId,
      scope.branchId,
      candidate.billId,
    ))
  ) {
    return null;
  }
  if (
    !(await lockDeliveryForUpdate(
      tx,
      scope.tenantId,
      scope.branchId,
      candidate.deliveryId,
    ))
  ) {
    return null;
  }
  const stop = await tx.deliveryOrder.findFirst({
    where: {
      id: candidate.deliveryId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    },
    select: {
      id: true,
      runId: true,
      courierId: true,
      attemptNo: true,
      status: true,
      settledAt: true,
      paymentStatus: true,
      orderId: true,
    },
  });
  if (!stop || stop.attemptNo !== candidate.attemptNo || !stop.orderId) {
    return null;
  }
  const bill = await tx.bill.findFirst({
    where: {
      id: candidate.billId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      orderId: stop.orderId,
    },
    select: { totalCents: true, paidCents: true },
  });
  if (!bill) return null;
  await lockActiveStopIncidentsWithin(tx, scope, [stop.id]);

  let data: Record<string, unknown>;
  let resolutionRef: Record<string, string> | null = null;
  if (candidate.kind === 'DECLARED_THEN_PAID') {
    if (stop.status !== 'DELIVERED' || stop.settledAt !== null) return null;
    if (stop.paymentStatus === 'PARTIAL_AT_DOOR') return null;
    const declarations = await tx.deliveryDoorDeclaration.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        deliveryId: stop.id,
        attemptNo: stop.attemptNo,
      },
      select: DOOR_DECLARATION_SELECT,
    });
    const declaration = declarationOfAttempt(declarations, stop.attemptNo);
    if (!declaredAboveDue(declaration, bill)) return null;
    data = {
      detectedBy: 'SWEEP_BEFORE_COLLECT',
      declarationId: declaration!.id,
      receivedCents: declaration!.receivedCents,
      dueCents: Math.max(0, bill.totalCents - bill.paidCents),
    };
  } else {
    const charge = await tx.paymentCharge.findFirst({
      where: {
        id: candidate.chargeId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        billId: candidate.billId,
      },
      select: { id: true, status: true, settleError: true, amountCents: true },
    });
    if (
      !charge ||
      charge.status !== 'PAID' ||
      !settleBlocked(charge.settleError)
    ) {
      return null;
    }
    if (stop.paymentStatus !== 'PAID_AT_DOOR' || stop.settledAt === null) {
      return null;
    }
    const already = await tx.deliveryIncident.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        deliveryId: stop.id,
        kind: 'PAYMENT_CONFLICT',
        resolutionRef: { path: ['chargeId'], equals: charge.id },
      },
      select: { id: true },
    });
    if (already) return null;
    data = {
      detectedBy: 'SWEEP_AFTER_COLLECT',
      chargeId: charge.id,
      chargeAmountCents: charge.amountCents,
    };
    resolutionRef = { chargeId: charge.id };
  }

  const opened = await openIncidentWithin(tx, {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    deliveryId: stop.id,
    runId: stop.runId,
    attemptNo: stop.attemptNo,
    courierId: stop.courierId,
    kind: 'PAYMENT_CONFLICT',
    source: 'SYSTEM',
    reportedBy: DOOR_CONFLICT_SWEEP_ACTOR,
    intentId: null,
    resolutionRef,
    data,
    now,
  });
  const routed = await routeToBillsWithin(tx, opened.incident, now);
  return incidentNotice(routed);
}

/** O conflito vai para o financeiro (D3): `ROUTE` para BILLS, uma vez so. */
export async function routeToBillsWithin(
  tx: Prisma.TransactionClient,
  incident: IncidentRow,
  now: Date,
): Promise<IncidentRow> {
  if (incident.status === 'ROUTED' || incident.status === 'RESOLVED') {
    return incident;
  }
  return transitionIncidentWithin(
    tx,
    incident,
    { type: 'ROUTE' },
    {
      actor: DOOR_CONFLICT_SWEEP_ACTOR,
      now,
      data: { routedTo: 'BILLS' },
      entryData: { routedTo: 'BILLS' },
    },
  );
}

/** A leitura de uma ocorrencia pelo id, escopada (para quem ja tem o id). */
export function readIncidentWithin(
  tx: Pick<Prisma.TransactionClient, 'deliveryIncident'>,
  scope: Scope,
  id: string,
) {
  return tx.deliveryIncident.findFirst({
    where: { id, tenantId: scope.tenantId, branchId: scope.branchId },
    select: INCIDENT_ROW_SELECT,
  });
}

// ---------------------------------------------------------------------------
// A pendencia de dinheiro que a conta ja quitou (Entregas V3 4.5, INC07)
// ---------------------------------------------------------------------------

/** Uma pendencia `PAYMENT_NOT_RECEIVED`/`PAYMENT_PARTIAL` cuja conta zerou. */
export type PaidPaymentIncident = {
  incidentId: string;
  deliveryId: string;
  billId: string;
};

const MONEY_PENDING = ['PAYMENT_NOT_RECEIVED', 'PAYMENT_PARTIAL'];

/**
 * AS PENDENCIAS QUE A CONTA JA RESOLVEU: o "nao recebido" e o "recebido em
 * parte" ativos cuja conta nao deve mais nada (o cliente pagou depois, pela
 * conta ou por um Pix). Consultas planas, escopadas; a decisao e refeita sob
 * as travas em `settlePaidPaymentIncidentWithin`.
 */
export async function findPaidPaymentIncidents(
  db: Pick<
    Prisma.TransactionClient,
    'deliveryIncident' | 'deliveryOrder' | 'bill'
  >,
  scope: { tenantId: string; branchId: string },
  limit: number = DOOR_CONFLICT_SCAN_LIMIT,
): Promise<PaidPaymentIncident[]> {
  const incidents = await db.deliveryIncident.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: { in: ['OPEN', 'IN_REVIEW', 'ROUTED'] },
      kind: { in: MONEY_PENDING },
      deliveryId: { not: null },
    },
    select: { id: true, deliveryId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
  if (incidents.length === 0) return [];
  const deliveryIds = [
    ...new Set(
      incidents
        .map((row) => row.deliveryId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const deliveries = await db.deliveryOrder.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      id: { in: deliveryIds },
    },
    select: { id: true, orderId: true },
  });
  const orderIds = deliveries
    .map((row) => row.orderId)
    .filter((id): id is string => id !== null);
  const bills =
    orderIds.length === 0
      ? []
      : await db.bill.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            orderId: { in: orderIds },
          },
          select: {
            id: true,
            orderId: true,
            totalCents: true,
            paidCents: true,
          },
        });
  const billByOrder = new Map(bills.map((bill) => [bill.orderId, bill]));
  const orderOf = new Map(deliveries.map((row) => [row.id, row.orderId]));
  const paid: PaidPaymentIncident[] = [];
  for (const incident of incidents) {
    const orderId = incident.deliveryId
      ? orderOf.get(incident.deliveryId)
      : null;
    const bill = orderId ? billByOrder.get(orderId) : undefined;
    if (!bill || bill.paidCents < bill.totalCents) continue;
    paid.push({
      incidentId: incident.id,
      deliveryId: incident.deliveryId as string,
      billId: bill.id,
    });
  }
  return paid;
}

/**
 * FECHA A PENDENCIA QUE A CONTA QUITOU (INC07), com as travas da hierarquia:
 * conta -> entrega -> ocorrencia. A conta e relida sob a trava: se ainda deve
 * (um estorno no meio), nada muda. Fecha com `PAYMENT_SETTLED` (a entrada do
 * fio e `AUTO_RESOLVED`); o recolhimento seguinte ve a parada pre-paga e fecha
 * a corrida pelo caminho de sempre.
 */
export async function settlePaidPaymentIncidentWithin(
  tx: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string },
  candidate: PaidPaymentIncident,
  now: Date,
): Promise<IncidentNotice[]> {
  if (
    !(await lockBillForUpdate(
      tx,
      scope.tenantId,
      scope.branchId,
      candidate.billId,
    ))
  ) {
    return [];
  }
  if (
    !(await lockDeliveryForUpdate(
      tx,
      scope.tenantId,
      scope.branchId,
      candidate.deliveryId,
    ))
  ) {
    return [];
  }
  const bill = await tx.bill.findFirst({
    where: {
      id: candidate.billId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
    },
    select: { totalCents: true, paidCents: true },
  });
  if (!bill || bill.paidCents < bill.totalCents) return [];
  const resolved = await autoResolveStopIncidentsWithin(tx, {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    deliveryId: candidate.deliveryId,
    attemptNo: null,
    resolution: 'PAYMENT_SETTLED',
    actor: DOOR_CONFLICT_SWEEP_ACTOR,
    now,
    kinds: ['PAYMENT_NOT_RECEIVED', 'PAYMENT_PARTIAL'],
  });
  return resolved.map(incidentNotice);
}

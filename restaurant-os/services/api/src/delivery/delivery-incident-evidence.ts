import type { Prisma } from '@prisma/client';
import type { IncidentEvidenceType } from './delivery-incident';

/**
 * A PROVA QUE FECHA UMA OCORRENCIA (Entregas V3 4.5, §2.5, INC06).
 *
 * A entrega NUNCA estorna, reverte, ajusta estoque ou move caixa: quem faz e o
 * dono, no endpoint dele, com a permissao dele. A Central so FECHA a ocorrencia
 * apontando o que o dono fez — e o servidor confere que a linha apontada:
 *
 *   - existe NESTE tenant e NESTA filial;
 *   - e da MESMA conta ou do MESMO pedido/entrega da ocorrencia (o caixa, que
 *     nao tem conta, e aceito so quando a nota do movimento cita a
 *     ocorrencia — e assim que a custodia e a devolucao de dinheiro nascem);
 *   - nasceu DEPOIS da ocorrencia (uma prova anterior nao responde por ela).
 *
 * Qualquer falha e a MESMA recusa, sem dizer qual regra falhou: um id de outra
 * loja nao pode virar oraculo de existencia.
 */

type EvidenceDb = Pick<
  Prisma.TransactionClient,
  | 'refundIntent'
  | 'paymentReversal'
  | 'externalPaymentRecord'
  | 'stockMovement'
  | 'cashMovement'
>;

export type EvidenceSubject = {
  tenantId: string;
  branchId: string;
  incidentId: string;
  incidentCreatedAt: Date;
  deliveryId: string | null;
  orderId: string | null;
  billId: string | null;
};

export async function evidenceMatches(
  db: EvidenceDb,
  subject: EvidenceSubject,
  evidence: { type: IncidentEvidenceType; id: string },
): Promise<boolean> {
  const scope = { tenantId: subject.tenantId, branchId: subject.branchId };
  const after = (createdAt: Date) =>
    createdAt.getTime() >= subject.incidentCreatedAt.getTime();
  switch (evidence.type) {
    case 'refundIntent': {
      const row = await db.refundIntent.findFirst({
        where: {
          id: evidence.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { billId: true, deliveryOrderId: true, createdAt: true },
      });
      return (
        !!row &&
        after(row.createdAt) &&
        ((subject.billId !== null && row.billId === subject.billId) ||
          (subject.deliveryId !== null &&
            row.deliveryOrderId === subject.deliveryId))
      );
    }
    case 'paymentReversal': {
      const row = await db.paymentReversal.findFirst({
        where: {
          id: evidence.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { billId: true, createdAt: true },
      });
      return (
        !!row &&
        after(row.createdAt) &&
        subject.billId !== null &&
        row.billId === subject.billId
      );
    }
    case 'payment': {
      const row = await db.externalPaymentRecord.findFirst({
        where: {
          id: evidence.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { billId: true, createdAt: true },
      });
      return (
        !!row &&
        after(row.createdAt) &&
        subject.billId !== null &&
        row.billId === subject.billId
      );
    }
    case 'stockMovement': {
      const row = await db.stockMovement.findFirst({
        where: {
          id: evidence.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { referenceId: true, createdAt: true },
      });
      return (
        !!row &&
        after(row.createdAt) &&
        row.referenceId !== null &&
        (row.referenceId === subject.orderId ||
          row.referenceId === subject.deliveryId)
      );
    }
    case 'cashMovement': {
      const row = await db.cashMovement.findFirst({
        where: {
          id: evidence.id,
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
        select: { note: true, createdAt: true },
      });
      return (
        !!row &&
        after(row.createdAt) &&
        typeof row.note === 'string' &&
        row.note.includes(subject.incidentId)
      );
    }
  }
}

import { AlertSeverity, Prisma } from '@prisma/client';
import { DELIVERY_PAYMENT_PENDING } from '../operational-alerts/alert.constants';
import type { AlertInput } from '../operational-alerts/operational-alerts.service';
import { ACTIVE_INCIDENT_STATUSES } from './delivery-incident';

/**
 * OS ALERTAS QUE AS OCORRENCIAS DA ENTREGA ACENDEM (Entregas V3 4.4/4.5) —
 * as entradas prontas para o motor, e as consultas que dizem quais valem.
 *
 * O alerta nunca carrega texto livre: codigo da entrega, tipo e ids (D10). A
 * entidade e a OCORRENCIA — um alerta por ocorrencia, deduplicado pelo indice
 * de alerta ativo por entidade (INC05: nenhuma avalanche).
 */

type Scope = { tenantId: string; branchId: string };

const PAYMENT_PENDING_TEXT: Record<string, string> = {
  PAYMENT_CONFLICT:
    'recebida na porta e paga online: o dinheiro esta em custodia ou a cobranca ficou presa',
  PAYMENT_NOT_RECEIVED: 'entregue sem receber o pagamento',
  PAYMENT_PARTIAL: 'entregue com pagamento parcial',
};

export function paymentPendingAlertInput(
  scope: Scope,
  incident: {
    id: string;
    kind: string;
    deliveryId: string | null;
    runId: string | null;
  },
  deliveryCode: string | null,
): AlertInput {
  const what = PAYMENT_PENDING_TEXT[incident.kind] ?? 'pagamento pendente';
  return {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    type: DELIVERY_PAYMENT_PENDING,
    severity:
      incident.kind === 'PAYMENT_CONFLICT'
        ? AlertSeverity.CRITICAL
        : AlertSeverity.WARNING,
    title: 'Pagamento de entrega pendente',
    message:
      `Entrega ${deliveryCode ?? 'sem codigo'}: ${what}. ` +
      'Resolva pela conta ou pelo estorno; a ocorrencia fecha com o comprovante.',
    entity: 'DeliveryIncident',
    entityId: incident.id,
    metadata: {
      incidentId: incident.id,
      kind: incident.kind,
      deliveryId: incident.deliveryId,
      runId: incident.runId,
      deliveryCode,
    },
  };
}

/**
 * AS PENDENCIAS DE PAGAMENTO QUE VALEM ALERTA AGORA. O conflito, desde que
 * nasce (ha dinheiro na gaveta ou preso no provedor). O "nao recebido" e o
 * "parcial" so depois de a corrida ser RECOLHIDA: antes disso o motoboy ainda
 * esta na rua e a Central ja ve a ocorrencia; o financeiro entra quando o
 * acerto fica de fato pendente com a loja.
 */
export async function paymentPendingIncidents(
  db: Pick<
    Prisma.TransactionClient,
    'deliveryIncident' | 'deliveryOrder' | 'deliveryRun'
  >,
  scope: Scope,
  limit: number,
): Promise<
  Array<{
    id: string;
    kind: string;
    deliveryId: string | null;
    runId: string | null;
    deliveryCode: string | null;
  }>
> {
  const incidents = await db.deliveryIncident.findMany({
    where: {
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: { in: [...ACTIVE_INCIDENT_STATUSES] },
      kind: {
        in: ['PAYMENT_CONFLICT', 'PAYMENT_NOT_RECEIVED', 'PAYMENT_PARTIAL'],
      },
    },
    select: { id: true, kind: true, deliveryId: true, runId: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: limit,
  });
  if (incidents.length === 0) return [];
  const deliveryIds = incidents
    .map((row) => row.deliveryId)
    .filter((id): id is string => id !== null);
  const runIds = [
    ...new Set(
      incidents
        .map((row) => row.runId)
        .filter((id): id is string => id !== null),
    ),
  ];
  const [deliveries, runs] = await Promise.all([
    db.deliveryOrder.findMany({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: deliveryIds },
      },
      select: { id: true, code: true },
    }),
    runIds.length === 0
      ? Promise.resolve([] as Array<{ id: string; collectedAt: Date | null }>)
      : db.deliveryRun.findMany({
          where: {
            tenantId: scope.tenantId,
            branchId: scope.branchId,
            id: { in: runIds },
          },
          select: { id: true, collectedAt: true },
        }),
  ]);
  const codeById = new Map(deliveries.map((row) => [row.id, row.code]));
  const collected = new Set(
    runs.filter((run) => run.collectedAt !== null).map((run) => run.id),
  );
  return incidents
    .filter(
      (row) =>
        row.kind === 'PAYMENT_CONFLICT' ||
        (row.runId !== null && collected.has(row.runId)),
    )
    .map((row) => ({
      ...row,
      deliveryCode: row.deliveryId
        ? (codeById.get(row.deliveryId) ?? null)
        : null,
    }));
}

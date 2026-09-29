import { AlertSeverity, Prisma } from '@prisma/client';
import {
  DELIVERY_INCIDENT_ROUTED,
  DELIVERY_INCIDENT_ROUTED_BILLS,
  DELIVERY_INCIDENT_ROUTED_INVENTORY,
  DELIVERY_INCIDENT_UNATTENDED,
  DELIVERY_PAYMENT_PENDING,
} from '../operational-alerts/alert.constants';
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

/** O alerta do encaminhamento, pelo destino: o modulo do alerta e por tipo. */
export function routedAlertType(routedTo: string | null): string {
  switch (routedTo) {
    case 'BILLS':
      return DELIVERY_INCIDENT_ROUTED_BILLS;
    case 'INVENTORY':
      return DELIVERY_INCIDENT_ROUTED_INVENTORY;
    default:
      return DELIVERY_INCIDENT_ROUTED;
  }
}

export const DELIVERY_INCIDENT_ROUTED_TYPES = [
  DELIVERY_INCIDENT_ROUTED_BILLS,
  DELIVERY_INCIDENT_ROUTED_INVENTORY,
  DELIVERY_INCIDENT_ROUTED,
] as const;

const INCIDENT_KIND_TEXT: Record<string, string> = {
  CUSTOMER_ABSENT: 'cliente ausente',
  WRONG_ADDRESS: 'endereço errado',
  ACCESS_BLOCKED: 'acesso bloqueado',
  ORDER_PROBLEM: 'problema no pedido',
  PAYMENT_PROBLEM: 'problema no pagamento',
  COURIER_UNABLE: 'entregador não consegue seguir',
  PAYMENT_NOT_RECEIVED: 'entregue sem receber',
  PAYMENT_PARTIAL: 'recebido em parte',
  PAYMENT_CONFLICT: 'pagamento em conflito',
  STORE_CANCELLED_IN_ROUTE: 'cancelada na rua',
};

const SEVERITY: Record<string, AlertSeverity> = {
  INFO: AlertSeverity.INFO,
  WARNING: AlertSeverity.WARNING,
  CRITICAL: AlertSeverity.CRITICAL,
};

type IncidentAlertSubject = {
  id: string;
  kind: string;
  severity: string;
  deliveryId: string | null;
  runId: string | null;
  routedTo?: string | null;
  requestedAction?: string | null;
};

/**
 * A OCORRENCIA ENCAMINHADA (INC06): no modulo do dono, com o pedido do motoboy
 * quando houve (estorno, reentrega, descarte) — pedido, nunca efeito. Sem texto
 * livre (D10).
 */
export function routedAlertInput(
  scope: Scope,
  incident: IncidentAlertSubject,
  deliveryCode: string | null,
): AlertInput {
  const what = INCIDENT_KIND_TEXT[incident.kind] ?? 'ocorrência';
  const asked = incident.requestedAction
    ? ` Pedido do entregador: ${incident.requestedAction}.`
    : '';
  return {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    type: routedAlertType(incident.routedTo ?? null),
    severity: SEVERITY[incident.severity] ?? AlertSeverity.WARNING,
    title: 'Ocorrência de entrega encaminhada',
    message:
      `Entrega ${deliveryCode ?? 'sem codigo'}: ${what}. A Central encaminhou para este módulo resolver.${asked} ` +
      'Feche a ocorrência com o comprovante do que foi feito.',
    entity: 'DeliveryIncident',
    entityId: incident.id,
    metadata: {
      incidentId: incident.id,
      kind: incident.kind,
      deliveryId: incident.deliveryId,
      runId: incident.runId,
      routedTo: incident.routedTo ?? null,
      requestedAction: incident.requestedAction ?? null,
      deliveryCode,
    },
  };
}

/** D6: a ocorrencia que ninguem abriu em 2 minutos. */
export function unattendedAlertInput(
  scope: Scope,
  incident: IncidentAlertSubject,
  deliveryCode: string | null,
): AlertInput {
  const what = INCIDENT_KIND_TEXT[incident.kind] ?? 'ocorrência';
  return {
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    type: DELIVERY_INCIDENT_UNATTENDED,
    severity: SEVERITY[incident.severity] ?? AlertSeverity.WARNING,
    title: 'Ocorrência de entrega sem resposta',
    message: `Entrega ${deliveryCode ?? 'sem codigo'}: ${what}. Ninguém abriu a ocorrência ainda — o entregador está esperando.`,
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

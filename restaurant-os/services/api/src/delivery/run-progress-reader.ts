import type { Prisma } from '@prisma/client';
import {
  computeRunProgress,
  type ProgressStartPoint,
  type ProgressStop,
  type RunProgress,
} from './run-progress';

/**
 * A LEITURA do ponto de referencia (Entregas V3 5.3): as colunas que
 * `computeRunProgress` precisa, e so elas. Nada de nome, telefone ou endereco;
 * nenhuma geometria desce — a presenca da perna e lida pela fonte gravada
 * junto com ela (`routeSource`/`returnRouteSource`), que o despacho, o
 * replanejamento e o reset da perna escrevem sempre na mesma escrita.
 */
export const RUN_PROGRESS_STOP_SELECT = {
  id: true,
  code: true,
  status: true,
  routeSeq: true,
  attemptNo: true,
  latitude: true,
  longitude: true,
  dispatchedAt: true,
  arrivedAt: true,
  deliveredAt: true,
  courierReportedDeliveredAt: true,
  cancelledAt: true,
  returnedAt: true,
  // A tentativa encerrada pela loja (4.5): nao e mais destino.
  attemptEndedAt: true,
  legFromKind: true,
  legFromDeliveryId: true,
  legPlanRevision: true,
  legTargetLatitude: true,
  legTargetLongitude: true,
  routeSource: true,
  routeDurationSec: true,
  returnRouteSource: true,
  returnRouteDurationSec: true,
} satisfies Prisma.DeliveryOrderSelect;

export const RUN_PROGRESS_HEAD_SELECT = {
  id: true,
  courierId: true,
  dispatchedAt: true,
  planRevision: true,
  planAppliedAt: true,
  planReason: true,
  planStartState: true,
  returnDueAt: true,
  returnedAt: true,
  courierReportedReturnAt: true,
  closedAt: true,
} satisfies Prisma.DeliveryRunSelect;

export type RunProgressStopRow = Prisma.DeliveryOrderGetPayload<{
  select: typeof RUN_PROGRESS_STOP_SELECT;
}>;

/**
 * A linha vira a entrada pura. A PERNA EXISTE quando a fonte dela existe (a
 * mesma escrita grava as duas; `ROUTE_LEG_RESET` limpa as duas). A VOLTA
 * existe quando a origem dela foi gravada (5.2+); na linha anterior ao 5.2,
 * quando a duracao da volta foi gravada — a mesma pergunta que a previsao de
 * volta sempre fez.
 */
export function toProgressStop(row: RunProgressStopRow): ProgressStop {
  return {
    id: row.id,
    code: row.code,
    status: row.status,
    routeSeq: row.routeSeq,
    attemptNo: row.attemptNo,
    latitude: row.latitude,
    longitude: row.longitude,
    dispatchedAt: row.dispatchedAt,
    arrivedAt: row.arrivedAt,
    deliveredAt: row.deliveredAt,
    courierReportedDeliveredAt: row.courierReportedDeliveredAt,
    cancelledAt: row.cancelledAt,
    returnedAt: row.returnedAt,
    attemptEndedAt: row.attemptEndedAt,
    legFromKind: row.legFromKind,
    legFromDeliveryId: row.legFromDeliveryId,
    legTargetLatitude: row.legTargetLatitude,
    legTargetLongitude: row.legTargetLongitude,
    hasRouteGeometry: row.routeSource !== null,
    routeSource: row.routeSource,
    routeDurationSec: row.routeDurationSec,
    hasReturnGeometry:
      row.returnRouteSource !== null ||
      (row.legPlanRevision === null && row.returnRouteDurationSec !== null),
    returnRouteSource: row.returnRouteSource,
    returnRouteDurationSec: row.returnRouteDurationSec,
  };
}

/** O que a revisao em vigor diz: de onde partiu e quais paradas tinha. */
export function planFacts(
  revision: { startPoint: unknown; sequence: unknown } | null,
): { startPoint: ProgressStartPoint | null; planStopIds: string[] | null } {
  if (!revision) return { startPoint: null, planStopIds: null };
  const sp = revision.startPoint as Partial<ProgressStartPoint> | null;
  const startPoint =
    sp &&
    typeof sp === 'object' &&
    (sp.kind === 'STORE' || sp.kind === 'STOP' || sp.kind === 'POINT') &&
    typeof sp.at === 'string'
      ? {
          kind: sp.kind,
          at: sp.at,
          ...(typeof sp.deliveryId === 'string'
            ? { deliveryId: sp.deliveryId }
            : {}),
        }
      : null;
  const sequence = Array.isArray(revision.sequence) ? revision.sequence : [];
  const planStopIds = sequence
    .map((item) =>
      item && typeof item === 'object'
        ? (item as { deliveryId?: unknown }).deliveryId
        : null,
    )
    .filter((id): id is string => typeof id === 'string');
  return { startPoint, planStopIds };
}

export type RunProgressSnapshot = {
  run: Prisma.DeliveryRunGetPayload<{
    select: typeof RUN_PROGRESS_HEAD_SELECT;
  }>;
  stops: RunProgressStopRow[];
  progress: RunProgress;
  plan: DeliveryRunPlanDto;
};

/**
 * Le e calcula a referencia de UMA corrida persistida, no cliente dado (a
 * transacao de quem chama, quando houver). Tres consultas, tenant e filial
 * literais.
 */
export async function readRunProgress(
  client: Prisma.TransactionClient,
  scope: { tenantId: string; branchId: string; runId: string },
): Promise<RunProgressSnapshot | null> {
  const { tenantId, branchId, runId } = scope;
  const run = await client.deliveryRun.findFirst({
    where: { id: runId, tenantId, branchId },
    select: RUN_PROGRESS_HEAD_SELECT,
  });
  if (!run) return null;
  const [stops, revision] = await Promise.all([
    client.deliveryOrder.findMany({
      where: { tenantId, branchId, runId },
      select: RUN_PROGRESS_STOP_SELECT,
      orderBy: [{ routeSeq: 'asc' }, { id: 'asc' }],
    }),
    client.deliveryRunPlanRevision.findFirst({
      where: {
        tenantId,
        branchId,
        runId,
        state: 'APPLIED',
        revision: run.planRevision,
      },
      select: {
        startPoint: true,
        sequence: true,
        reason: true,
        appliedAt: true,
        portalReceivedAt: true,
        portalAcknowledgedAt: true,
        limitations: true,
      },
    }),
  ]);
  const facts = planFacts(revision);
  const progress = computeRunProgress({
    run,
    stops: stops.map(toProgressStop),
    startPoint: facts.startPoint,
    planStopIds: facts.planStopIds,
  });
  return {
    run,
    stops,
    progress,
    plan: runPlanDto(run, revision, progress),
  };
}

/**
 * O PLANO como o painel o mostra (Entregas V3 5.3): a revisao em vigor, quando
 * e por que foi aplicada, e o que o celular do entregador fez com ela.
 * `ackRequired` so quando ha mercadoria de parada retirada na moto: e ai que a
 * ciencia importa — e mesmo assim ela nunca bloqueia nada.
 */
export type DeliveryRunPlanDto = {
  revision: number;
  appliedAt: string | null;
  reason: string;
  receivedAt: string | null;
  acknowledgedAt: string | null;
  ackRequired: boolean;
  limitations: string[];
};

export function runPlanDto(
  run: {
    planRevision: number;
    planAppliedAt: Date | null;
    planReason: string | null;
    dispatchedAt: Date;
  },
  applied: {
    reason: string;
    appliedAt: Date | null;
    portalReceivedAt: Date | null;
    portalAcknowledgedAt: Date | null;
    limitations: unknown;
  } | null,
  progress: RunProgress,
): DeliveryRunPlanDto {
  const limitations = Array.isArray(applied?.limitations)
    ? applied.limitations.filter(
        (item): item is string => typeof item === 'string',
      )
    : [];
  return {
    revision: run.planRevision,
    appliedAt:
      (
        run.planAppliedAt ??
        applied?.appliedAt ??
        (run.planRevision === 1 ? run.dispatchedAt : null)
      )?.toISOString() ?? null,
    reason: run.planReason ?? applied?.reason ?? 'DISPATCH',
    receivedAt: applied?.portalReceivedAt?.toISOString() ?? null,
    acknowledgedAt: applied?.portalAcknowledgedAt?.toISOString() ?? null,
    ackRequired:
      run.planRevision > 1 &&
      progress.removed.some((item) => item.goodsOnBoard),
    limitations,
  };
}

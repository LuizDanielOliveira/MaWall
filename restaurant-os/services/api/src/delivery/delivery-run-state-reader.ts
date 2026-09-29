import type { Prisma } from '@prisma/client';
import type { PrismaService } from '../database/prisma.service';
import {
  activeRunOf,
  type ActiveRun,
  type RunStateRun,
} from './delivery-run-state';

/**
 * A LEITURA do estado fisico das corridas (Entregas V3, 5.1): as linhas do
 * modulo puro `delivery-run-state.ts`, lidas pelo `client` de quem pergunta —
 * o `tx` do despacho, da liberacao do entregador ou da Sinapse. Duas
 * consultas, sempre com tenant e filial literais no WHERE:
 *
 *   1. as corridas SEM `closedAt` dos entregadores, com TODAS as paradas;
 *   2. a saida mais recente de cada um entre TODAS as corridas dele,
 *      inclusive as fechadas — e ela que prova presenca (uma saida posterior
 *      mostra que a pessoa esteve na loja depois).
 *
 * Nada de PII: estado e carimbos da parada, e a previsao de volta da corrida
 * (a Sinapse usa a da corrida ativa).
 */
export const RUN_STATE_STOP_SELECT = {
  id: true,
  status: true,
  routeSeq: true,
  dispatchedAt: true,
  returnedAt: true,
  courierReportedReturnAt: true,
} satisfies Prisma.DeliveryOrderSelect;

export type RunStateRow = RunStateRun & { returnDueAt: Date | null };

export type CourierRunStates = {
  runs: RunStateRow[];
  latestDispatchedAt: Map<string, Date>;
};

type ReadClient = Prisma.TransactionClient | PrismaService;

export async function readCourierRunStates(
  client: ReadClient,
  tenantId: string,
  branchId: string,
  courierIds: readonly string[],
): Promise<CourierRunStates> {
  const ids = [...new Set(courierIds)];
  if (ids.length === 0) return { runs: [], latestDispatchedAt: new Map() };
  const runs = await client.deliveryRun.findMany({
    where: { tenantId, branchId, courierId: { in: ids }, closedAt: null },
    select: {
      id: true,
      courierId: true,
      dispatchedAt: true,
      closedAt: true,
      returnedAt: true,
      courierReportedReturnAt: true,
      collectedAt: true,
      returnDueAt: true,
      stops: {
        where: { tenantId, branchId },
        select: RUN_STATE_STOP_SELECT,
      },
    },
  });
  if (runs.length === 0) return { runs: [], latestDispatchedAt: new Map() };
  const latest = await client.deliveryRun.groupBy({
    by: ['courierId'],
    where: {
      tenantId,
      branchId,
      courierId: { in: [...new Set(runs.map((run) => run.courierId))] },
    },
    _max: { dispatchedAt: true },
  });
  const latestDispatchedAt = new Map<string, Date>();
  for (const row of latest) {
    if (row._max.dispatchedAt) {
      latestDispatchedAt.set(row.courierId, row._max.dispatchedAt);
    }
  }
  return { runs, latestDispatchedAt };
}

/**
 * A corrida fisicamente ativa de UM entregador, lida pelo `client` dado.
 * `excludeRunId` tira uma corrida da disputa sem tira-la da prova de presenca:
 * o despacho pergunta "ha OUTRA corrida na rua?" depois de criar a sua, e a
 * saida dele continua superando as corridas VOLTANDO de antes.
 */
export async function readActiveRun(
  client: ReadClient,
  tenantId: string,
  branchId: string,
  courierId: string,
  options: { excludeRunId?: string } = {},
): Promise<ActiveRun | null> {
  const states = await readCourierRunStates(client, tenantId, branchId, [
    courierId,
  ]);
  const runs = options.excludeRunId
    ? states.runs.filter((run) => run.id !== options.excludeRunId)
    : states.runs;
  return activeRunOf(courierId, runs, states.latestDispatchedAt);
}

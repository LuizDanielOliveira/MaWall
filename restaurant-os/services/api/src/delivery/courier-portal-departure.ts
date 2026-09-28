import type { DeliveryStatus } from '@prisma/client';
import { deriveRunPhase, type DeliveryRunPhase } from './delivery-run-collect';
import type { ActiveRun } from './delivery-run-state';

/**
 * A SAIDA QUE O PORTAL MOSTRA (Entregas V3 3.4, V3-RUN01) — modulo PURO.
 *
 * Ate aqui o portal lia TODA parada aberta do entregador e a mostrava como uma
 * viagem so: a parada esquecida da corrida anterior, a que saiu agora e as que
 * a loja ja atribuiu para a proxima saida, na mesma lista, ordenadas por
 * `routeSeq`. Uma parada ATRIBUIDA de sequencia menor virava a "proxima
 * entrega" com o motoboy ainda na rua de outra saida.
 *
 * Agora a vista e agrupada pela saida FISICA (`DeliveryOrder.runId`):
 *
 *   - a CORRIDA ATIVA e a que `activeRunOf` (`delivery-run-state.ts`, 5.1)
 *     devolve — a MESMA resposta do despacho, da liberacao e da Sinapse, lida
 *     no mesmo retrato. O portal nao reescreve a regra: uma corrida que o
 *     entregador ja superou com outra saida (esteve na loja depois dela) nao
 *     aparece como "voltando", e de duas na rua (legado) so a mais recente;
 *     as paradas de saidas diferentes NUNCA se misturam;
 *   - sem corrida ativa, o portal ainda mostra a saida cujo "Voltei" ja foi
 *     relatado e que a loja ainda nao conferiu (AT_STORE com parada aberta):
 *     e a unica resposta que o motoboy tem ao proprio toque. A mais recente
 *     pelo relato. Nao e "ativa" — so nao some antes da loja olhar;
 *   - as paradas ATRIBUIDAS a quem tem uma saida na tela sao a RESERVA da
 *     proxima saida ("Próxima saída — retirar na loja"), nunca paradas desta
 *     corrida. Reserva nao prova que ele chegou a loja;
 *   - sem saida nenhuma na tela, as atribuidas sao a rota de agora, como
 *     sempre foram (a loja ainda nao despachou).
 *
 * O ADAPTADOR LEGADO. Parada sem `runId` (despachada antes da `DeliveryRun`)
 * e agrupada por `courierId + dispatchedAt`, o mesmo par do painel: cada hora
 * de saida e uma saida, e duas horas diferentes nunca viram uma viagem.
 * `activeRunOf` so conhece linhas de `DeliveryRun`; o grupo legado continua
 * com a fase das proprias paradas (ON_ROUTE/RETURNING = ativa).
 */

/** A resposta de `activeRunOf` que a vista usa: qual corrida e em que fase. */
export type CanonicalActiveRun = Pick<ActiveRun, 'runId' | 'phase'>;

/** O que a vista le de cada parada aberta para agrupar. */
export type DepartureStopRow = {
  id: string;
  status: DeliveryStatus;
  runId: string | null;
  dispatchedAt: Date | null;
  courierReportedReturnAt: Date | null;
  returnedAt: Date | null;
};

/** O que a vista le da `DeliveryRun` para decidir a fase. */
export type DepartureRunRow = {
  id: string;
  dispatchedAt: Date;
  closedAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  collectedAt: Date | null;
};

export type PortalDeparture = {
  /** `run:<id>` ou `legacy:<ms|none>` — so para agrupar, nunca desce. */
  key: string;
  /** A `DeliveryRun` confirmada no retrato; nula no legado. */
  runId: string | null;
  dispatchedAt: Date | null;
  /** Sem `DeliveryRun` confirmada: o adaptador legado. */
  legacy: boolean;
  phase: DeliveryRunPhase;
  /** Quando a volta foi relatada/observada (so ordena o AT_STORE). */
  backAt: Date | null;
};

export type PortalDepartureSplit<T extends DepartureStopRow> = {
  /** A saida na tela, ou nula quando nenhuma saiu (ou todas fecharam). */
  departure: PortalDeparture | null;
  /** As paradas da vista: as da saida, ou as atribuidas sem saida na tela. */
  stops: T[];
  /** As atribuidas para a proxima saida — so quando ha saida na tela. */
  reservation: T[];
};

const OUT_OF_STORE: ReadonlySet<DeliveryStatus> = new Set<DeliveryStatus>([
  'DISPATCHED',
  'DELIVERED',
]);

function keyOf(row: DepartureStopRow): string {
  return row.runId !== null
    ? `run:${row.runId}`
    : `legacy:${row.dispatchedAt?.getTime() ?? 'none'}`;
}

function latestOf(values: ReadonlyArray<Date | null>): Date | null {
  let latest: Date | null = null;
  for (const value of values)
    if (value && (!latest || value.getTime() > latest.getTime()))
      latest = value;
  return latest;
}

/**
 * As saidas das paradas que ja deixaram a loja, com a fase de cada uma. Uma
 * corrida que a parada aponta e o retrato nao achou (a FK e RESTRICT; nao
 * deveria acontecer) vale como legado: a fase sai das proprias paradas e o id
 * nao desce — a vista nao afirma uma corrida que o banco nao confirmou.
 */
export function portalDepartures(
  stops: readonly DepartureStopRow[],
  runs: readonly DepartureRunRow[],
): PortalDeparture[] {
  const runById = new Map(runs.map((run) => [run.id, run]));
  const groups = new Map<string, DepartureStopRow[]>();
  for (const row of stops) {
    if (!OUT_OF_STORE.has(row.status)) continue;
    const key = keyOf(row);
    const group = groups.get(key);
    if (group) group.push(row);
    else groups.set(key, [row]);
  }
  return [...groups.entries()].map(([key, rows]) => {
    const run = rows[0].runId === null ? undefined : runById.get(rows[0].runId);
    if (run) {
      return {
        key,
        runId: run.id,
        dispatchedAt: run.dispatchedAt,
        legacy: false,
        phase: deriveRunPhase(run, rows),
        backAt: latestOf([
          run.courierReportedReturnAt,
          run.returnedAt,
          run.collectedAt,
        ]),
      };
    }
    // Legado: a volta "relatada" so vale quando TODA parada da saida a tem.
    const reported = rows.every((row) => row.courierReportedReturnAt !== null)
      ? latestOf(rows.map((row) => row.courierReportedReturnAt))
      : null;
    return {
      key,
      runId: null,
      dispatchedAt: rows[0].dispatchedAt,
      legacy: true,
      phase: deriveRunPhase(
        {
          closedAt: null,
          returnedAt: null,
          courierReportedReturnAt: reported,
          collectedAt: null,
        },
        rows,
      ),
      backAt: reported,
    };
  });
}

const newestFirst = (left: Date | null, right: Date | null) =>
  (right?.getTime() ?? -Infinity) - (left?.getTime() ?? -Infinity);

/**
 * A CORRIDA ATIVA. Saida com `DeliveryRun`: so a que `activeRunOf` escolheu,
 * na fase dele — a fase que a vista derivou das paradas abertas nao decide.
 * Grupo legado: ON_ROUTE ou RETURNING. Entre as candidatas, a de saida mais
 * recente, o id desempatando (`key` desc).
 */
export function activeDeparture(
  departures: readonly PortalDeparture[],
  activeRun: CanonicalActiveRun | null,
): PortalDeparture | null {
  return (
    departures
      .flatMap((departure): PortalDeparture[] => {
        if (!departure.legacy) {
          return activeRun !== null && departure.runId === activeRun.runId
            ? [{ ...departure, phase: activeRun.phase }]
            : [];
        }
        return departure.phase === 'ON_ROUTE' || departure.phase === 'RETURNING'
          ? [departure]
          : [];
      })
      .sort(
        (left, right) =>
          newestFirst(left.dispatchedAt, right.dispatchedAt) ||
          right.key.localeCompare(left.key),
      )[0] ?? null
  );
}

/**
 * A SAIDA NA TELA: a ativa; sem ela, a que ja relatou a volta e a loja ainda
 * nao conferiu (AT_STORE), a do relato mais recente. Fechada, nunca.
 */
export function shownDeparture(
  departures: readonly PortalDeparture[],
  activeRun: CanonicalActiveRun | null,
): PortalDeparture | null {
  return (
    activeDeparture(departures, activeRun) ??
    departures
      .filter((departure) => departure.phase === 'AT_STORE')
      .sort(
        (left, right) =>
          newestFirst(left.backAt, right.backAt) ||
          newestFirst(left.dispatchedAt, right.dispatchedAt) ||
          right.key.localeCompare(left.key),
      )[0] ??
    null
  );
}

/**
 * As paradas abertas do entregador separadas em: a saida na tela, as dela e
 * a reserva da proxima saida. Nenhuma parada de outra saida entra.
 * `activeRun` e `activeRunOf` do entregador, lido no MESMO retrato.
 */
export function splitPortalStops<T extends DepartureStopRow>(
  stops: readonly T[],
  runs: readonly DepartureRunRow[],
  activeRun: CanonicalActiveRun | null,
): PortalDepartureSplit<T> {
  const departure = shownDeparture(portalDepartures(stops, runs), activeRun);
  const assigned = stops.filter((row) => row.status === 'ASSIGNED');
  if (!departure) return { departure: null, stops: assigned, reservation: [] };
  return {
    departure,
    stops: stops.filter(
      (row) => OUT_OF_STORE.has(row.status) && keyOf(row) === departure.key,
    ),
    reservation: assigned,
  };
}

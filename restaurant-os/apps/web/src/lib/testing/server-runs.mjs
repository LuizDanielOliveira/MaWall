import ts from "typescript";
import { readFile } from "../../../../../scripts/lib/read-contract-source.mjs";

/**
 * AS CORRIDAS COMO O SERVIDOR AS MANDA, PARA OS TESTES DO MAPA (Entregas V3
 * 5.4).
 *
 * Desde o 5.4 o mapa nao agrupa nem decide nada sozinho: ele recebe `runs[]`
 * com a identidade (`id`, `stopIds`) e a REFERENCIA OPERACIONAL (`progress`)
 * que o servidor calcula em `services/api/src/delivery/run-progress.ts`. Os
 * testes do painel descrevem cenarios por FATOS (paradas com status e
 * carimbos); este auxiliar entrega a eles as corridas que o servidor mandaria
 * para esses fatos, calculadas pela MESMA funcao do servidor — transpilada da
 * fonte, nunca copiada. Se a regra do servidor mudar, estes testes mudam de
 * resultado junto (paridade de verdade, nao duas implementacoes).
 *
 * O agrupamento usa `runId` da parada; a parada de fixture sem `runId` usa o
 * par `courierId@dispatchedAt` como id (a identidade que o servidor daria a
 * uma corrida legada). Parada sem entregador nao tem corrida.
 */

const source = await readFile(
  new URL(
    "../../../../../services/api/src/delivery/run-progress.ts",
    import.meta.url,
  ),
);
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
  },
});
export const { computeRunProgress } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`
);

const date = (iso) => (iso ? new Date(iso) : null);
const usable = (geometry) =>
  Array.isArray(geometry) && geometry.length >= 2 ? geometry : null;

/** A parada do DTO como a referencia do servidor a le. */
export function progressStopOf(delivery) {
  const route = usable(delivery.routeGeometry);
  const back = usable(delivery.returnGeometry);
  return {
    id: delivery.id,
    code: delivery.code ?? null,
    status: delivery.status,
    routeSeq: delivery.routeSeq ?? null,
    attemptNo: delivery.attemptNo ?? 1,
    latitude: delivery.lat,
    longitude: delivery.lng,
    dispatchedAt: date(delivery.dispatchedAt),
    arrivedAt: date(delivery.arrivedAt),
    deliveredAt: date(delivery.deliveredAt),
    courierReportedDeliveredAt: date(delivery.courierReportedDeliveredAt),
    cancelledAt: date(delivery.cancelledAt),
    returnedAt: date(delivery.returnedAt),
    legFromKind: delivery.legFromKind ?? null,
    legFromDeliveryId: delivery.legFromDeliveryId ?? null,
    legTargetLatitude: null,
    legTargetLongitude: null,
    hasRouteGeometry: route !== null,
    // O servidor grava a fonte junto com a perna. Fixture sem fonte: dois
    // pontos sao linha reta; mais pontos, rua.
    routeSource:
      delivery.routeSource ?? (route ? (route.length === 2 ? "straight" : "osrm") : null),
    routeDurationSec: delivery.routeDurationSec ?? null,
    hasReturnGeometry: back !== null,
    returnRouteSource:
      delivery.returnRouteSource ?? (back ? (back.length === 2 ? "straight" : "osrm") : null),
    returnRouteDurationSec: delivery.returnRouteDurationSec ?? null,
  };
}

const orderOf = (a, b) =>
  (a.routeSeq ?? Number.MAX_SAFE_INTEGER) -
    (b.routeSeq ?? Number.MAX_SAFE_INTEGER) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * As corridas do SERVIDOR para estas paradas: uma por `runId` (ou por
 * `courierId@dispatchedAt` na fixture sem `runId`), com `stopIds` na ordem da
 * rua, fase fisica e `progress` da funcao do servidor.
 *
 * `run` sobrepoe campos da cabeca (presenca, revisao do plano) por id.
 */
export function serverRunsOf(deliveries, options = {}) {
  const groups = new Map();
  for (const delivery of deliveries) {
    if (!delivery.courierId || !delivery.dispatchedAt) continue;
    const id = delivery.runId ?? `${delivery.courierId}@${delivery.dispatchedAt}`;
    const group = groups.get(id) ?? [];
    group.push(delivery);
    groups.set(id, group);
  }
  const runs = [];
  for (const [id, group] of groups) {
    const stops = [...group].sort(orderOf);
    const departed = stops
      .map((stop) => Date.parse(stop.dispatchedAt))
      .filter(Number.isFinite)
      .reduce((a, b) => Math.min(a, b), Number.POSITIVE_INFINITY);
    const head = {
      dispatchedAt: new Date(departed),
      planRevision: 1,
      planAppliedAt: null,
      planStartState: null,
      returnedAt: null,
      courierReportedReturnAt: null,
      closedAt: null,
      ...(options.run?.[id] ?? {}),
    };
    const delivered = stops.filter((stop) => stop.status === "DELIVERED");
    const allReturned =
      delivered.length > 0 && delivered.every((stop) => stop.returnedAt);
    if (allReturned && !head.returnedAt) {
      head.returnedAt = new Date(
        Math.max(...delivered.map((stop) => Date.parse(stop.returnedAt))),
      );
    }
    const progress = computeRunProgress({
      run: head,
      stops: stops.map(progressStopOf),
      startPoint: options.startPoint?.[id] ?? null,
      planStopIds: null,
    });
    const phase = stops.some((stop) => stop.status === "DISPATCHED")
      ? "ON_ROUTE"
      : head.returnedAt || head.courierReportedReturnAt
        ? "AT_STORE"
        : "RETURNING";
    runs.push({
      id,
      legacy: !group[0].runId,
      version: 0,
      courierId: group[0].courierId,
      dispatchedAt: new Date(departed).toISOString(),
      stopIds: stops.map((stop) => stop.id),
      changeFundCents: null,
      returnDueAt: null,
      courierReportedReturnAt: null,
      returnedAt: head.returnedAt ? head.returnedAt.toISOString() : null,
      collectedAt: null,
      collectionReceiptId: null,
      settlementPendingReason: null,
      closedAt: null,
      phase,
      collect: null,
      progress,
    });
  }
  return runs;
}

/**
 * O INSTANTANEO COM A REFERENCIA DO SERVIDOR: cada `runs[]` escrito a mao
 * ganha o `progress` que o servidor calcularia para as paradas dele (a mesma
 * funcao, as mesmas colunas). Os campos da cabeca vem do proprio DTO.
 */
export function withServerProgress(snapshot) {
  const byId = new Map(snapshot.deliveries.map((d) => [d.id, d]));
  return {
    ...snapshot,
    runs: snapshot.runs.map((run) => ({
      ...run,
      progress: computeRunProgress({
        run: {
          dispatchedAt: new Date(run.dispatchedAt),
          planRevision: 1,
          planAppliedAt: null,
          planStartState: null,
          returnedAt: date(run.returnedAt),
          courierReportedReturnAt: date(run.courierReportedReturnAt),
          closedAt: date(run.closedAt),
        },
        stops: run.stopIds
          .map((id) => byId.get(id))
          .filter(Boolean)
          .map(progressStopOf),
        startPoint: null,
        planStopIds: null,
      }),
    })),
  };
}

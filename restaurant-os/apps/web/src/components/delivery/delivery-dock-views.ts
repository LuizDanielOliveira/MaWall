import type {
  DeliveryCourier,
  DeliveryDto,
  DeliveryRunCollectSummary,
  DeliveryRunDto,
  DeliveryRunPhase,
} from "../../lib/api";
import { foldText, matchesDeliverySearch } from "./delivery-triage.js";
import { compareRunStops, groupRuns, leadIndexOf, runKeyOf } from "./geo-sim";

/**
 * AS TRES VISTAS DE TRABALHO DA DOCA, como PROJECAO sobre os eixos do dominio
 * (26/09/2026).
 *
 * "Saidas", "Na rua" e "Recolher" nao sao estados novos: sao agrupamentos de
 * apresentacao sobre o que o servidor ja diz — o status fisico da parada, a
 * fase da corrida, o pagamento e a custodia do dinheiro. Este modulo e o unico
 * lugar que decide em qual vista uma corrida cai, e os contadores do topo leem
 * A MESMA projecao que a lista desenha: "3 corridas · 7 paradas" e contado
 * aqui, uma vez, e dito com a unidade.
 *
 * A DEFINICAO DE CORRIDA NAO E DUPLICADA. Quando o servidor manda `runs[]`
 * (identidade persistida, ou legada `legacy:<courierId>@<dispatchedAt>`), ela
 * manda; as paradas sao lidas por `stopIds`, na ordem da rua. Quando um
 * servidor anterior a esta frente nao manda `runs`, as paradas na rua sao
 * agrupadas por `groupRuns` (geo-sim.ts) — a MESMA chave `courierId@
 * dispatchedAt` que o id legado do servidor carrega — e a corrida nasce SEM
 * resumo de recolhimento (`collect: null`): o cartao diz que o resumo nao esta
 * disponivel, em vez de somar dinheiro por conta propria.
 */

export type DockRunView = "onRoad" | "collect" | "closed";

export interface DockRun {
  /** O id da corrida (persistido ou legado), a chave do cartao. */
  id: string;
  /** Versao otimista para o `If-Match`; `0` no legado e no fallback. */
  version: number;
  legacy: boolean;
  /**
   * A corrida foi SINTETIZADA aqui porque o servidor nao a mandou. Sem
   * `collect`, sem `phase` do servidor: so o que as paradas dizem.
   */
  fallback: boolean;
  courierId: string;
  courierName: string | null;
  dispatchedAt: string | null;
  /** As paradas presentes no instantaneo, na ordem da rua. */
  stops: DeliveryDto[];
  /** O tamanho da corrida INTEIRA (`stopIds`), mesmo com parada fora do recorte. */
  totalStops: number;
  /** Paradas ja concluidas fisicamente (DELIVERED). */
  resolvedStops: number;
  /** A parada que a moto faz AGORA (`leadIndexOf`, a mesma regra do mapa). */
  leadIndex: number;
  phase: DeliveryRunPhase;
  returnDueAt: string | null;
  courierReportedReturnAt: string | null;
  returnedAt: string | null;
  collectedAt: string | null;
  collectionReceiptId: string | null;
  settlementPendingReason: string | null;
  /** O servidor disse que o retorno passou do previsto em alguma parada. */
  returnLate: boolean;
  collect: DeliveryRunCollectSummary | null;
  view: DockRunView;
}

const EMPTY_RUNS: readonly DeliveryRunDto[] = [];

/**
 * As corridas do instantaneo, uma por moto, com a vista de cada uma.
 *
 * `runs` pode faltar (servidor anterior): a lista vem de `groupRuns`.
 * Paradas na rua que nao aparecem em nenhuma `stopIds` do servidor tambem
 * caem no fallback — o instantaneo e a fonte; uma parada na rua sem corrida
 * seria uma moto invisivel na doca.
 */
export function projectDockRuns(
  deliveries: readonly DeliveryDto[],
  runs: readonly DeliveryRunDto[] | null | undefined,
): DockRun[] {
  const byId = new Map<string, DeliveryDto>();
  for (const delivery of deliveries) byId.set(delivery.id, delivery);
  const covered = new Set<string>();
  const result: DockRun[] = [];
  for (const run of runs ?? EMPTY_RUNS) {
    const stops: DeliveryDto[] = [];
    for (const stopId of run.stopIds) {
      covered.add(stopId);
      const delivery = byId.get(stopId);
      if (delivery) stops.push(delivery);
    }
    result.push(
      finishRun({
        id: run.id,
        version: run.version,
        legacy: run.legacy,
        fallback: false,
        courierId: run.courierId,
        courierName: stops[0]?.courierName ?? null,
        dispatchedAt: run.dispatchedAt,
        stops,
        totalStops: run.stopIds.length,
        phase: run.phase,
        returnDueAt: run.returnDueAt,
        courierReportedReturnAt: run.courierReportedReturnAt,
        returnedAt: run.returnedAt,
        collectedAt: run.collectedAt,
        collectionReceiptId: run.collectionReceiptId,
        settlementPendingReason: run.settlementPendingReason,
        collect: run.collect ?? null,
      }),
    );
  }
  for (const [key, bucket] of groupRuns(deliveries)) {
    const uncovered = bucket.filter((delivery) => !covered.has(delivery.id));
    if (uncovered.length === 0) continue;
    const head = uncovered[0];
    // Sem entregador nao ha corrida para recolher: a parada continua sendo
    // uma linha solta (`solo:<id>`), e a doca a mostra como sempre mostrou.
    if (!head.courierId) continue;
    const allDone = uncovered.every((delivery) => delivery.status === "DELIVERED");
    const reportedReturn =
      uncovered.find((delivery) => delivery.courierReportedReturnAt)
        ?.courierReportedReturnAt ?? null;
    result.push(
      finishRun({
        id: `legacy:${key}`,
        version: 0,
        legacy: true,
        fallback: true,
        courierId: head.courierId,
        courierName: head.courierName,
        dispatchedAt: head.dispatchedAt,
        stops: [...uncovered].sort(compareRunStops),
        totalStops: uncovered.length,
        phase: allDone ? "RETURNING" : "ON_ROUTE",
        returnDueAt:
          uncovered.find((delivery) => delivery.returnDueAt)?.returnDueAt ??
          null,
        courierReportedReturnAt: reportedReturn,
        returnedAt: null,
        collectedAt: null,
        collectionReceiptId: null,
        settlementPendingReason: null,
        collect: null,
      }),
    );
  }
  return result;
}

type RunDraft = Omit<
  DockRun,
  "resolvedStops" | "leadIndex" | "returnLate" | "view"
>;

function finishRun(draft: RunDraft): DockRun {
  const resolvedStops = draft.stops.filter(
    (delivery) => delivery.status === "DELIVERED",
  ).length;
  const returnLate = draft.stops.some((delivery) => delivery.returnLate === true);
  const run: DockRun = {
    ...draft,
    resolvedStops,
    leadIndex: draft.stops.length > 0 ? leadIndexOf(draft.stops) : -1,
    returnLate,
    view: "onRoad",
  };
  run.view = viewOf(run);
  return run;
}

/**
 * EM QUAL VISTA A CORRIDA CAI — e por que.
 *
 *  - fechada (`CLOSED`): sai das vistas de trabalho; as paradas continuam no
 *    historico de "Entregues hoje";
 *  - "Recolher": esta NA LOJA pelo servidor, ou e ELEGIVEL para recolher, ou
 *    tem PRESENCA relatada/atrasada (o motoboy disse que voltou; o retorno
 *    passou do previsto pelo relogio do servidor), ou ficou com ACERTO
 *    PENDENTE (retorno registrado, caixa fechado) — todas sao perguntas que
 *    so o balcao responde;
 *  - "Na rua": tudo o mais que esta na rua (ON_ROUTE, RETURNING).
 */
export function viewOf(
  run: Pick<
    DockRun,
    | "phase"
    | "collect"
    | "settlementPendingReason"
    | "courierReportedReturnAt"
    | "returnLate"
    | "collectedAt"
  >,
): DockRunView {
  if (run.phase === "CLOSED") return "closed";
  if (run.settlementPendingReason) return "collect";
  if (run.phase === "AT_STORE") return "collect";
  if (run.collect?.eligible) return "collect";
  if (run.courierReportedReturnAt) return "collect";
  if (run.returnLate) return "collect";
  return "onRoad";
}

/** O id do entregador -> ficha, para o cabecalho do cartao. */
export function courierIndex(
  couriers: readonly DeliveryCourier[],
): Map<string, DeliveryCourier> {
  const index = new Map<string, DeliveryCourier>();
  for (const courier of couriers) index.set(courier.id, courier);
  return index;
}

/** A corrida de cada parada, por id de entrega. */
export function runOfStopIndex(runs: readonly DockRun[]): Map<string, DockRun> {
  const index = new Map<string, DockRun>();
  for (const run of runs) for (const stop of run.stops) index.set(stop.id, run);
  return index;
}

/**
 * A busca local e o filtro de entregador valem para a corrida INTEIRA: a
 * corrida casa quando qualquer parada casa (pedido, cliente, bairro, fone)
 * ou quando o entregador e o filtrado. Nada aqui geocodifica — e a mesma
 * `matchesDeliverySearch` da fila, sobre texto que ja esta na memoria.
 */
export function dockRunMatches(
  run: DockRun,
  query: string,
  courierId: string,
): boolean {
  if (courierId === "__none") return false;
  if (courierId && run.courierId !== courierId) return false;
  const text = query.trim();
  if (text.length === 0) return true;
  if (run.courierName && foldText(run.courierName).includes(foldText(text)))
    return true;
  return run.stops.some((stop) => matchesDeliverySearch(stop, text));
}

/** Contagem com UNIDADE: quantas motos e quantas paradas a vista desenha. */
export function countRuns(runs: readonly DockRun[]): {
  runs: number;
  stops: number;
} {
  let stops = 0;
  for (const run of runs) stops += run.totalStops;
  return { runs: runs.length, stops };
}

/**
 * ANCORAGEM DA LISTA: enquanto o operador esta com um cartao selecionado, em
 * edicao ou com o ponteiro apertado, a ordem NAO muda debaixo do dedo. A
 * ordem congelada (`base`) manda; o que chegou depois entra no FIM, na ordem
 * natural, e volta a ser contado como "N novas" ate o operador soltar ou pedir
 * para reordenar. Sem base (nada congelado) a lista e a natural.
 */
export function anchorOrder<T>(
  base: readonly string[] | null,
  items: readonly T[],
  keyOf: (item: T) => string,
): { items: T[]; newKeys: string[] } {
  if (!base) return { items: [...items], newKeys: [] };
  const byKey = new Map<string, T>();
  for (const item of items) byKey.set(keyOf(item), item);
  const ordered: T[] = [];
  const seen = new Set<string>();
  for (const key of base) {
    const item = byKey.get(key);
    if (item === undefined || seen.has(key)) continue;
    ordered.push(item);
    seen.add(key);
  }
  const newKeys: string[] = [];
  for (const item of items) {
    const key = keyOf(item);
    if (seen.has(key)) continue;
    ordered.push(item);
    seen.add(key);
    newKeys.push(key);
  }
  return { items: ordered, newKeys };
}

/** `runKeyOf` no formato do id legado do servidor, para casar os dois lados. */
export function legacyRunIdOf(delivery: DeliveryDto): string {
  return `legacy:${runKeyOf(delivery)}`;
}

import type { DeliveryStatus } from '@prisma/client';
import {
  compareRunStops,
  deriveRunPhase,
  derivedRunPresence,
} from './delivery-run-collect';

/**
 * O ESTADO FISICO DA CORRIDA — modulo PURO (Entregas V3, subpasso 5.1).
 *
 * "Em que corrida esta pessoa esta AGORA?" tinha tres respostas no codigo: o
 * despacho nao perguntava (duas saidas simultaneas eram aceitas, V2-C07), a
 * Sinapse pegava "a corrida aberta mais recente" (que pode ser uma corrida ja
 * na loja com dinheiro pendente) e a liberacao do entregador contava paradas
 * soltas (e soltava na loja quem estava na rua com a mercadoria das paradas
 * canceladas, V3-RUN07). Aqui mora UMA resposta, sem banco, para o despacho,
 * a Sinapse, a liberacao e o painel perguntarem a mesma coisa.
 *
 * A CORRIDA FISICAMENTE ATIVA de um entregador e, no maximo, uma: a linha sem
 * `closedAt` que esta
 *   - `ON_ROUTE`: ha parada DISPATCHED; ou
 *   - `RETURNING`: toda parada concluida — INCLUSIVE as canceladas depois da
 *     saida, que deixam a mercadoria na moto — e ninguem viu nem ouviu a
 *     pessoa voltar (sem presenca na linha, sem relato, sem recolhimento, sem
 *     retorno em toda parada entregue).
 * As regras de fase sao as de `deriveRunPhase`, sobre a MESMA presenca
 * derivada do DTO (`derivedRunPresence`): o cartao e o despacho nao podem
 * discordar sobre a mesma pessoa.
 *
 * DUAS REGRAS FISICAS A MAIS, e sao elas que impedem fantasma:
 *
 *   1. UMA SAIDA POSTERIOR PROVA PRESENCA. Se o entregador saiu de novo da
 *      loja depois desta corrida (ha corrida dele com `dispatchedAt` maior),
 *      ele esteve na loja depois dela — esta corrida nao pode estar
 *      "voltando". Isso cobre o legado: a corrida entregue e nunca recolhida
 *      (dinheiro pendente, sem presenca registrada) de antes desta regra
 *      continua no painel para o recolhimento, mas nao prende a pessoa. Uma
 *      corrida ainda com parada DISPATCHED continua ON_ROUTE mesmo assim — o
 *      legado de duas saidas simultaneas existe, e a mais recente vence
 *      (`concurrentRunIds` a denuncia).
 *   2. CORRIDA SEM NADA QUE SAIU NAO ESTA NA RUA. Uma linha cujas paradas
 *      foram todas retiradas (`unassign` zera `runId`) nao tem mercadoria nem
 *      dinheiro de ninguem: nao e ativa.
 */

/** A parada como o estado fisico precisa dela: estado e carimbos, sem PII. */
export type RunStateStop = {
  id: string;
  status: DeliveryStatus;
  routeSeq: number | null;
  dispatchedAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
};

/** A linha da corrida com TODAS as paradas dela. */
export type RunStateRun = {
  id: string;
  courierId: string;
  dispatchedAt: Date;
  closedAt: Date | null;
  returnedAt: Date | null;
  courierReportedReturnAt: Date | null;
  collectedAt: Date | null;
  stops: readonly RunStateStop[];
};

export type PhysicallyActivePhase = 'ON_ROUTE' | 'RETURNING';

export type ActiveRun = {
  runId: string;
  courierId: string;
  dispatchedAt: Date;
  phase: PhysicallyActivePhase;
  /** As paradas DISPATCHED, na ordem da rua. */
  openStopIds: string[];
  /** Canceladas depois da saida, sem presenca: a mercadoria esta na moto. */
  goodsOnBoardStopIds: string[];
  /**
   * Outras corridas do MESMO entregador que tambem estao na rua (legado de
   * antes do guard de despacho). Vazio no caso normal.
   */
  concurrentRunIds: string[];
};

/**
 * CANCELADA NA RUA: saiu com o motoboy (`dispatchedAt`) e ninguem registrou a
 * volta dela. Cancelamento nao e visita — a mercadoria continua na moto ate a
 * pessoa aparecer na loja.
 */
export function cancelledOnTheRoad(
  stop: Pick<RunStateStop, 'status' | 'dispatchedAt' | 'returnedAt'>,
): boolean {
  return (
    stop.status === 'CANCELLED' &&
    stop.dispatchedAt !== null &&
    stop.returnedAt === null
  );
}

/**
 * A fase fisica de UMA corrida. `superseded` = o entregador ja saiu de novo
 * depois dela (regra 1 do cabecalho). Devolve `null` quando a corrida nao esta
 * fisicamente ativa (na loja, fechada, vazia ou superada).
 */
export function physicalPhaseOf(
  run: RunStateRun,
  superseded: boolean,
): PhysicallyActivePhase | null {
  const presence = derivedRunPresence(run, run.stops);
  const phase = deriveRunPhase(
    {
      closedAt: run.closedAt,
      collectedAt: run.collectedAt,
      returnedAt: presence.returnedAt,
      courierReportedReturnAt: presence.courierReportedReturnAt,
    },
    run.stops,
  );
  if (phase === 'ON_ROUTE') return 'ON_ROUTE';
  if (phase !== 'RETURNING' || superseded) return null;
  const somethingLeft = run.stops.some(
    (stop) => stop.status === 'DELIVERED' || cancelledOnTheRoad(stop),
  );
  return somethingLeft ? 'RETURNING' : null;
}

/**
 * A CORRIDA FISICAMENTE ATIVA do entregador, ou `null`.
 *
 * `runs` sao as corridas conhecidas (basta as sem `closedAt`, com TODAS as
 * paradas); `latestDispatchedAt` e a saida mais recente de cada entregador
 * entre TODAS as corridas dele, inclusive as fechadas — e ela que prova a
 * presenca da regra 1. Sem a entrada do entregador no mapa, vale a maior
 * saida entre as corridas recebidas.
 *
 * Mais de uma ativa (so o legado produz isso): a de saida mais recente vence,
 * o id desempata, e as outras vao em `concurrentRunIds`.
 */
export function activeRunOf(
  courierId: string,
  runs: readonly RunStateRun[],
  latestDispatchedAt?: ReadonlyMap<string, Date>,
): ActiveRun | null {
  const mine = runs.filter(
    (run) => run.courierId === courierId && run.closedAt === null,
  );
  if (mine.length === 0) return null;
  const latest =
    latestDispatchedAt?.get(courierId)?.getTime() ??
    Math.max(...mine.map((run) => run.dispatchedAt.getTime()));
  const active = mine
    .map((run) => ({
      run,
      phase: physicalPhaseOf(run, run.dispatchedAt.getTime() < latest),
    }))
    .filter(
      (entry): entry is { run: RunStateRun; phase: PhysicallyActivePhase } =>
        entry.phase !== null,
    )
    .sort(
      (left, right) =>
        right.run.dispatchedAt.getTime() - left.run.dispatchedAt.getTime() ||
        right.run.id.localeCompare(left.run.id),
    );
  if (active.length === 0) return null;
  const [head, ...others] = active;
  const ordered = [...head.run.stops].sort((left, right) =>
    compareRunStops(
      { routeSeq: left.routeSeq, deliveryId: left.id },
      { routeSeq: right.routeSeq, deliveryId: right.id },
    ),
  );
  return {
    runId: head.run.id,
    courierId,
    dispatchedAt: head.run.dispatchedAt,
    phase: head.phase,
    openStopIds: ordered
      .filter((stop) => stop.status === 'DISPATCHED')
      .map((stop) => stop.id),
    goodsOnBoardStopIds: ordered
      .filter((stop) => cancelledOnTheRoad(stop))
      .map((stop) => stop.id),
    concurrentRunIds: others.map((entry) => entry.run.id),
  };
}

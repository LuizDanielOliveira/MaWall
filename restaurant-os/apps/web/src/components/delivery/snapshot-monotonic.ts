import type {
  DeliveryDto,
  DeliveryOverview,
  DeliveryRunDto,
} from "../../lib/api";

/*
 * O INSTANTANEO DO MAPA NAO ANDA PARA TRAS (27/09/2026) — P18.
 *
 * Um poll de `/delivery/map-snapshot` que saiu ANTES de um recolhimento (ou
 * de um 409 com `current`) pode chegar DEPOIS de `applyRunCurrent` ter gravado
 * a corrida nova no cache — e o refetch pedido pelo proprio 409 pode ser
 * servido por uma replica atrasada. Sem esta guarda, o cartao que acabou de
 * redesenhar com o valor novo voltava ao valor que o servidor ja tinha dito
 * que nao vale mais.
 *
 * A REGRA E A VERSAO DO SERVIDOR, e so ela. Cada corrida (`runs[].version`) e
 * cada entrega (`deliveries[].version`) so sobem: se o cache tem uma versao
 * ESTRITAMENTE maior do que a que chegou, o que chegou e mais velho e a do
 * cache fica. Empate, versao ausente (servidor antigo) ou ilegivel: vale o
 * que chegou — "nao sei qual e mais novo" nunca segura dado antigo.
 *
 * A CORRIDA LEVA AS PARADAS DELA: quando a corrida do cache fica, as paradas
 * dela (`stopIds`) tambem ficam no empate — o cartao soma paradas e resumo da
 * mesma era. Uma parada que chegou com versao MAIOR continua vencendo.
 *
 * E A PARADA LEVA A CORRIDA (Entregas V3 5.4, a fusao SIMETRICA): quando uma
 * parada fica do cache (versao estritamente maior), a corrida dela tambem
 * fica, salvo se a que chegou for estritamente mais nova. O relato numa
 * parada sobe a versao DELA, nao necessariamente a da corrida — e o
 * `progress` da corrida (a referencia do servidor) e da era das paradas com
 * que ele foi calculado. Juntar a parada nova com a corrida velha poria a
 * moto a caminho de uma casa ja entregue.
 *
 * AUSENCIA SEGUE O SERVIDOR: uma corrida (ou entrega) que o instantaneo novo
 * nao traz saiu dele (fechou, foi devolvida, mudou de filtro) — guardar a do
 * cache ressuscitaria corrida fechada. So o que existe nos DOIS e comparado.
 *
 * NADA E COPIADO SEM NECESSIDADE: sem nada a manter, a funcao devolve o
 * proprio objeto que chegou; com algo a manter, as referencias do cache
 * entram inteiras — o structural sharing do TanStack Query continua
 * reconhecendo o que nao mudou.
 */

function versionOf(value: { version?: unknown } | null | undefined) {
  const version = value?.version;
  return typeof version === "number" && Number.isFinite(version)
    ? version
    : null;
}

/** `true` so quando `cached` e comprovadamente mais novo que `incoming`. */
export function isStrictlyNewer(
  cached: { version?: unknown } | null | undefined,
  incoming: { version?: unknown } | null | undefined,
): boolean {
  const kept = versionOf(cached);
  const arrived = versionOf(incoming);
  return kept !== null && arrived !== null && kept > arrived;
}

/**
 * Funde o instantaneo que chegou com o que esta no cache sem regredir
 * nenhuma corrida, entrega nem posicao. Devolve `incoming` quando nada muda.
 */
export function monotonicSnapshot(
  cached: DeliveryOverview | null | undefined,
  incoming: DeliveryOverview,
): DeliveryOverview {
  if (!cached || cached === incoming) return incoming;

  const cachedDeliveries = Array.isArray(cached.deliveries)
    ? cached.deliveries
    : [];
  // As paradas que ficam do cache POR VERSAO propria (estritamente maior).
  const newerStopIds = new Set<string>();
  if (Array.isArray(incoming.deliveries) && cachedDeliveries.length > 0) {
    const arrived = new Map(
      incoming.deliveries.map((delivery) => [delivery.id, delivery]),
    );
    for (const old of cachedDeliveries) {
      const delivery = arrived.get(old.id);
      if (delivery && old !== delivery && isStrictlyNewer(old, delivery))
        newerStopIds.add(old.id);
    }
  }

  const keptStopIds = new Set<string>();
  let runs = incoming.runs;
  const cachedRuns = Array.isArray(cached.runs) ? cached.runs : [];
  if (Array.isArray(incoming.runs) && cachedRuns.length > 0) {
    const byId = new Map(cachedRuns.map((run) => [run.id, run]));
    let changed = false;
    const next = incoming.runs.map((run): DeliveryRunDto => {
      const old = byId.get(run.id);
      if (!old || old === run) return run;
      const stopKept = [...(old.stopIds ?? []), ...(run.stopIds ?? [])].some(
        (stopId) => newerStopIds.has(stopId),
      );
      const keep =
        isStrictlyNewer(old, run) || (stopKept && !isStrictlyNewer(run, old));
      if (!keep) return run;
      changed = true;
      for (const stopId of old.stopIds ?? []) keptStopIds.add(stopId);
      return old;
    });
    if (changed) runs = next;
  }

  let deliveries = incoming.deliveries;
  if (Array.isArray(incoming.deliveries) && cachedDeliveries.length > 0) {
    const byId = new Map(
      cachedDeliveries.map((delivery) => [delivery.id, delivery]),
    );
    let changed = false;
    const next = incoming.deliveries.map((delivery): DeliveryDto => {
      const old = byId.get(delivery.id);
      if (!old || old === delivery) return delivery;
      const keep =
        isStrictlyNewer(old, delivery) ||
        (keptStopIds.has(delivery.id) && !isStrictlyNewer(delivery, old));
      if (!keep) return delivery;
      changed = true;
      return old;
    });
    if (changed) deliveries = next;
  }

  /*
   * A POSICAO TAMBEM NAO ANDA PARA TRAS (Entregas V3, incremento 7 —
   * V3-PER02). A batida de GPS entra no cache pelo evento
   * (`patchCourierPosition`), sem refetch; um poll que saiu do servidor antes
   * dela chega com a posicao anterior. O carimbo do servidor
   * (`lastPositionAt`) decide, como a versao decide acima: so fica a do cache
   * quando ela e ESTRITAMENTE mais nova. Empate ou carimbo ilegivel, vale o
   * que chegou — e e assim que a posicao envelhecida (`position: null`) sai.
   */
  let couriers = incoming.couriers;
  if (Array.isArray(incoming.couriers) && Array.isArray(cached.couriers)) {
    const byId = new Map(cached.couriers.map((courier) => [courier.id, courier]));
    let changed = false;
    const next = incoming.couriers.map((courier) => {
      const old = byId.get(courier.id);
      if (
        !old?.position ||
        !(
          Date.parse(old.lastPositionAt ?? "") >
          Date.parse(courier.lastPositionAt ?? "")
        )
      )
        return courier;
      changed = true;
      return {
        ...courier,
        position: old.position,
        lastPositionAt: old.lastPositionAt,
        lastSeenAt: old.lastSeenAt,
      };
    });
    if (changed) couriers = next;
  }

  if (
    runs === incoming.runs &&
    deliveries === incoming.deliveries &&
    couriers === incoming.couriers
  ) {
    return incoming;
  }
  // So as chaves que o servidor mandou: uma chave `undefined` a mais tiraria
  // do structural sharing um instantaneo igual em valor.
  const merged = { ...incoming, runs, deliveries };
  if (couriers !== incoming.couriers) merged.couriers = couriers;
  return merged;
}

/*
 * A PERNA QUE NAO MUDOU VOLTA COM A REFERENCIA DO CACHE (29/09/2026, V2-P11).
 *
 * O structural sharing do TanStack Query (`replaceEqualDeep`) ja devolvia a
 * geometria igual com a referencia antiga — mas descendo em cada par
 * [lng, lat] e alocando uma copia por par para concluir isso. Com mil paradas
 * (269.560 posicoes) o poll caia no meio de um gesto como uma tarefa de 159 a
 * 202 ms (bench da doca). Aqui a comparacao e numero a numero, sem alocar,
 * ANTES dele: a linha igual ja chega com a referencia do cache e o
 * `replaceEqualDeep` para no `===`. O resultado e o mesmo de antes.
 *
 * So para o que ACABOU DE CHEGAR do servidor (JSON novo, de ninguem mais):
 * as entregas de `arrived` sao alteradas no lugar.
 */
export function shareRouteGeometry(
  cached: DeliveryOverview | null | undefined,
  arrived: DeliveryOverview,
): DeliveryOverview {
  if (!Array.isArray(cached?.deliveries) || !Array.isArray(arrived.deliveries))
    return arrived;
  const byId = new Map(cached.deliveries.map((item) => [item.id, item]));
  for (const delivery of arrived.deliveries) {
    const old = byId.get(delivery.id);
    if (!old) continue;
    if (sameLine(old.routeGeometry, delivery.routeGeometry))
      delivery.routeGeometry = old.routeGeometry;
    if (sameLine(old.returnGeometry, delivery.returnGeometry))
      delivery.returnGeometry = old.returnGeometry;
  }
  return arrived;
}

function sameLine(a: unknown[] | null, b: unknown[] | null): boolean {
  if (a === b) return true;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
    return false;
  for (let i = 0; i < a.length; i += 1) {
    const p = a[i];
    const q = b[i];
    if (p === q) continue;
    if (!Array.isArray(p) || !Array.isArray(q) || p.length !== q.length)
      return false;
    for (let k = 0; k < p.length; k += 1) if (p[k] !== q[k]) return false;
  }
  return true;
}

/**
 * Grava a corrida `current` (de um 409 ou de uma releitura) no instantaneo,
 * pela mesma regra: uma releitura servida por replica atrasada nao desfaz a
 * corrida mais nova que o cache ja tem. Devolve `snapshot` quando nada muda.
 */
export function applyRunToSnapshot(
  snapshot: DeliveryOverview | undefined,
  current: DeliveryRunDto,
): DeliveryOverview | undefined {
  if (!snapshot) return snapshot;
  const runs = snapshot.runs ?? [];
  const old = runs.find((run) => run.id === current.id);
  if (!old) return { ...snapshot, runs: [...runs, current] };
  if (old === current || isStrictlyNewer(old, current)) return snapshot;
  return {
    ...snapshot,
    runs: runs.map((run) => (run.id === current.id ? current : run)),
  };
}

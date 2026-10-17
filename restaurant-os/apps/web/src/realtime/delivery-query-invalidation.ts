import type { QueryClient } from "@tanstack/react-query";
import { invalidateOperationalQuery } from "./operational-query-refresh";

/** Order transitions change operational snapshots, never the road-network reach layer. */
export const DELIVERY_OPERATIONAL_QUERY_KEYS = [
  "overview",
  "map-snapshot",
  "summary",
  "couriers",
  "route-options",
] as const;

/**
 * UMA POSICAO DE GPS SO MUDA ONDE A MOTO ESTA.
 *
 * `courier.position` chega a cada 30 s por entregador com o portal aberto. Ate
 * 26/09/2026 o roteador nao o reconhecia (so `delivery.*`), e a posicao real
 * so entrava no mapa no poll seguinte ou de carona num evento de entrega —
 * o marcador "ao vivo" atrasava ate 30 s. A saida errada seria rotea-lo como
 * evento de entrega: isso refaria `overview`, `summary` e `route-options` (a
 * cotacao do roteirizador, paga) a cada batida de GPS de cada motoboy.
 *
 * A posicao mora em DUAS projecoes, e so nelas: o instantaneo do mapa (que
 * carrega `couriers[].position`) e a lista de entregadores. Nada de pedido,
 * dinheiro, historico ou geometria muda porque alguem andou um quarteirao.
 */
export const DELIVERY_POSITION_QUERY_KEYS = ["map-snapshot", "couriers"] as const;

const pending = new WeakMap<QueryClient, Promise<void>>();
const pendingPosition = new WeakMap<QueryClient, Promise<void>>();

/**
 * Coalesce sem perder a atualizacao posterior a uma consulta em voo: a
 * promessa some do mapa ANTES de invalidar, entao um evento que chega depois
 * disso agenda uma nova invalidacao em vez de se apoiar numa resposta que ja
 * pode estar velha.
 */
function coalesce(
  registry: WeakMap<QueryClient, Promise<void>>,
  queryClient: QueryClient,
  keys: readonly string[],
  windowMs: number,
): Promise<void> {
  const existing = registry.get(queryClient);
  if (existing) return existing;
  const scheduled = new Promise<void>((resolve, reject) => {
    setTimeout(() => {
      // Events arriving after the request starts must be able to request a newer snapshot.
      registry.delete(queryClient);
      Promise.all(
        keys.map((key) =>
          invalidateOperationalQuery(queryClient, { queryKey: ["delivery", key] }),
        ),
      ).then(() => resolve(), reject);
    }, windowMs);
  });
  registry.set(queryClient, scheduled);
  return scheduled;
}

/** Coalesce the mutation acknowledgement and its realtime echo in one short window. */
export function invalidateDeliveryQueries(queryClient: QueryClient): Promise<void> {
  return coalesce(pending, queryClient, DELIVERY_OPERATIONAL_QUERY_KEYS, 75);
}

/**
 * A janela e mais larga (250 ms) porque GPS e rajada: varios entregadores
 * reportam no mesmo segundo depois de uma reconexao, e um refetch por batida
 * seria a tempestade que a coalescencia existe para evitar. Ela NUNCA engole
 * fatos — posicao e a unica coisa que passa por aqui; entrega, recolhimento,
 * pagamento e cancelamento continuam em `invalidateDeliveryQueries`.
 */
export function invalidateCourierPositionQueries(
  queryClient: QueryClient,
): Promise<void> {
  return coalesce(pendingPosition, queryClient, DELIVERY_POSITION_QUERY_KEYS, 250);
}

/*
 * A BATIDA VIRA AJUSTE DO CACHE, NAO REFETCH (Entregas V3, incremento 7 —
 * V3-PER02, roteiro §18.2).
 *
 * Ate aqui cada janela de GPS refazia `GET /delivery/map-snapshot` inteiro:
 * no perfil "pico" (250 paradas) sao ~2 MB de JSON com toda a geometria de
 * rota, e o structural sharing do TanStack comparava os ~68 mil vertices
 * para descobrir que nada tinha mudado — 272.580 leituras de vertice numa
 * rajada de 40 entregadores (medido no teste
 * `a-rajada-de-gps-nao-refaz-o-mapa.behavior`). O evento ja traz o que mudou:
 * `{ courierId, lat, lng, at }`, na sala de quem tem `delivery.view`
 * (`realtime.service.ts`), as MESMAS tres colunas que o servidor acabou de
 * gravar (`reportPosition`). Nenhum dado pessoal novo viaja por causa disto.
 *
 *  - por pessoa, so a amostra mais nova da janela (250 ms) entra;
 *  - so escreve quem ficou mais novo que o cache (`lastPositionAt`): a batida
 *    atrasada nao anda para tras;
 *  - troca so o objeto do entregador; entregas, corridas, totais e geometria
 *    continuam as MESMAS referencias — o mapa nao re-hasheia nada;
 *  - o que o ajuste nao sabe fazer volta a releitura: carga ilegivel (quem
 *    chama invalida) e entregador que o instantaneo nao traz;
 *  - o poll de reconciliacao (30 s) continua, e e ele que tira a posicao que
 *    envelheceu (o servidor so manda `position` fresca).
 *
 * As listas pequenas de entregadores (`["delivery", "couriers", ...]`, sem
 * geometria) seguem relidas uma vez por janela, como antes.
 */
type PositionSample = { lat: number; lng: number; at: string; ms: number };
type CourierWithPosition = {
  id: string;
  lastPositionAt?: string | null;
};
type SnapshotWithCouriers = { couriers?: CourierWithPosition[] };

const pendingSamples = new WeakMap<QueryClient, Map<string, PositionSample>>();

function withPositions(
  snapshot: SnapshotWithCouriers | undefined,
  samples: Map<string, PositionSample>,
  missing: Set<string>,
): SnapshotWithCouriers | undefined {
  if (!snapshot || !Array.isArray(snapshot.couriers)) return snapshot;
  const unseen = new Set(samples.keys());
  let changed = false;
  const couriers = snapshot.couriers.map((courier) => {
    const sample = samples.get(courier.id);
    if (!sample) return courier;
    unseen.delete(courier.id);
    const known = Date.parse(courier.lastPositionAt ?? "");
    if (known >= sample.ms) return courier;
    changed = true;
    return {
      ...courier,
      position: { lat: sample.lat, lng: sample.lng },
      lastPositionAt: sample.at,
      lastSeenAt: sample.at,
    };
  });
  for (const id of unseen) missing.add(id);
  return changed ? { ...snapshot, couriers } : snapshot;
}

/**
 * Enfileira a posicao do evento `courier.position`. Devolve `false` quando a
 * carga nao e legivel — quem chama cai na invalidacao de sempre.
 */
export function patchCourierPosition(
  queryClient: QueryClient,
  data: unknown,
): boolean {
  const { courierId, lat, lng, at } = (data ?? {}) as Record<string, unknown>;
  const ms = typeof at === "string" ? Date.parse(at) : NaN;
  if (
    typeof courierId !== "string" ||
    !courierId ||
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !(Math.abs(lat) <= 90) ||
    !(Math.abs(lng) <= 180) ||
    !Number.isFinite(ms)
  )
    return false;
  let batch = pendingSamples.get(queryClient);
  if (!batch) {
    const samples = new Map<string, PositionSample>();
    batch = samples;
    pendingSamples.set(queryClient, samples);
    setTimeout(() => {
      pendingSamples.delete(queryClient);
      const missing = new Set<string>();
      queryClient.setQueriesData<SnapshotWithCouriers>(
        { queryKey: ["delivery", "map-snapshot"] },
        (old) => withPositions(old, samples, missing),
      );
      if (missing.size > 0) void invalidateCourierPositionQueries(queryClient);
      else void invalidateOperationalQuery(queryClient, { queryKey: ["delivery", "couriers"] });
    }, 250);
  }
  const previous = batch.get(courierId);
  if (!previous || previous.ms <= ms)
    batch.set(courierId, { lat, lng, at: at as string, ms });
  return true;
}

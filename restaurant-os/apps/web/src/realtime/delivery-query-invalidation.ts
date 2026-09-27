import type { QueryClient } from "@tanstack/react-query";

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
          queryClient.invalidateQueries({ queryKey: ["delivery", key] }),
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

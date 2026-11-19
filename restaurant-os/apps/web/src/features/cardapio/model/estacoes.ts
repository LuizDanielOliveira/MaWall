import type { KitchenStation, Product } from "../../../lib/api";

/*
 * PRODUCAO: as estacoes na ordem do servidor e a regra da padrao.
 * - A padrao e a primeira COZINHA ativa por (sortOrder, nome em bytes, id);
 *   sem cozinha, a primeira ativa de qualquer tipo
 *   (services/api/src/products/sale-availability.ts). O servidor ja manda
 *   `isDefault`; a conta daqui so vale para servidor anterior.
 * - "Tornar padrao" so quando UM PATCH basta: a estacao alvo e uma cozinha
 *   ativa e o `sortOrder` dela pode ir para o menor das outras cozinhas
 *   ativas menos 1, sem passar de 0 (o servidor recusa negativo). Senao, o
 *   motivo. Estacao padrao explicita precisa de servidor.
 * - O que cada estacao recebe: produto com estacao propria vai para ela; sem
 *   estacao (ou com uma que sumiu) vai para a padrao.
 * Comentario sem acento (catraca de i18n).
 */

type Ordered = Pick<KitchenStation, "id" | "name" | "sortOrder">;

function byteCompare(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

export function compareStations(left: Ordered, right: Ordered): number {
  if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
  if (left.name !== right.name) return byteCompare(left.name, right.name);
  return byteCompare(left.id, right.id);
}

export function sortStations<T extends Ordered>(stations: readonly T[]): T[] {
  return [...stations].sort(compareStations);
}

/** A padrao calculada (a mesma regra do servidor). */
export function pickDefault<T extends Ordered & Pick<KitchenStation, "type" | "isActive">>(stations: readonly T[]): T | null {
  const active = sortStations(stations.filter((station) => station.isActive));
  return active.find((station) => station.type === "KITCHEN") ?? active[0] ?? null;
}

/** A padrao: a que o servidor marcou; sem a marca (servidor anterior), a calculada. */
export function defaultStationOf(stations: readonly KitchenStation[]): KitchenStation | null {
  if (stations.some((station) => station.isDefault !== undefined))
    return stations.find((station) => station.isDefault) ?? null;
  return pickDefault(stations);
}

export type DefaultPlan =
  | { ok: true; sortOrder: number }
  | { ok: false; reason: "already" | "inactive" | "notKitchen" | "noRoom" };

export function makeDefaultPlan(stations: readonly KitchenStation[], id: string): DefaultPlan {
  const target = stations.find((station) => station.id === id);
  if (!target) return { ok: false, reason: "inactive" };
  if (defaultStationOf(stations)?.id === id) return { ok: false, reason: "already" };
  if (!target.isActive) return { ok: false, reason: "inactive" };
  const kitchens = stations.filter((station) => station.isActive && station.type === "KITCHEN" && station.id !== id);
  if (target.type !== "KITCHEN") return kitchens.length ? { ok: false, reason: "notKitchen" } : { ok: false, reason: "noRoom" };
  if (!kitchens.length) return { ok: false, reason: "noRoom" };
  const lowest = Math.min(...kitchens.map((station) => station.sortOrder));
  if (lowest < 1) return { ok: false, reason: "noRoom" };
  return { ok: true, sortOrder: lowest - 1 };
}

export const NO_STATION = "none";

/** Os produtos de cada estacao (a chave `none` junta os sem estacao propria). */
export function productsByStation(
  products: readonly Product[],
  stations: readonly Pick<KitchenStation, "id">[],
): Map<string, Product[]> {
  const known = new Set(stations.map((station) => station.id));
  const map = new Map<string, Product[]>();
  for (const station of stations) map.set(station.id, []);
  map.set(NO_STATION, []);
  for (const product of products) {
    if (product.type === "SERVICE") continue;
    const key = product.kitchenStationId && known.has(product.kitchenStationId) ? product.kitchenStationId : NO_STATION;
    map.get(key)?.push(product);
  }
  return map;
}

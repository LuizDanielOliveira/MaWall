/*
 * ENDERECOS USADOS HA POUCO NESTE APARELHO (passo 1 da entrega).
 *
 * Os ultimos 5 enderecos de entrega criados aqui, por dono (tenant + filial +
 * usuario), para o caixa tocar em vez de buscar de novo. Moram ao lado dos
 * rascunhos em espera (`heldKey(owner):recent`): a porta apaga tudo no logout
 * e descarta o que nao e do dono atual. Sem nome nem telefone: so o endereco
 * e o ponto que o operador ja confirmou. Vencem em 7 dias.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Owner } from "./draft";
import { addressOf, numberOf, pointOf, type DeliveryAddress, type Place } from "./entrega";
import { browserStorage, heldKey, memory, readRaw, type StorageLike } from "./held-signal";

export const RECENT_MAX = 5;
export const RECENT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type RecentPlace = { place: Place; number: string; noNumber: boolean; at: number };

export const recentKey = (owner: Owner) => `${heldKey(owner)}:recent`;

function valid(value: unknown, now: number): value is RecentPlace {
  const item = value as Partial<RecentPlace> | null;
  const place = item?.place as Partial<Place> | undefined;
  return Boolean(
    item &&
      place &&
      typeof place.street === "string" &&
      typeof place.lat === "number" &&
      typeof place.lng === "number" &&
      typeof item.at === "number" &&
      now - item.at < RECENT_TTL_MS,
  );
}

export function readRecent(owner: Owner | null, options: { storage?: StorageLike | null; now?: number } = {}): RecentPlace[] {
  if (!owner) return [];
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const now = options.now ?? Date.now();
  const raw = readRaw(recentKey(owner), storage);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as { v?: number; places?: unknown[] };
    if (parsed?.v !== 1 || !Array.isArray(parsed.places)) return [];
    return parsed.places.filter((item): item is RecentPlace => valid(item, now)).slice(0, RECENT_MAX);
  } catch {
    return [];
  }
}

/** Depois da entrega criada: o endereco entra no topo (o mesmo ponto nao repete). */
export function rememberPlace(
  owner: Owner,
  draft: { address: DeliveryAddress | null },
  options: { storage?: StorageLike | null; now?: number } = {},
) {
  const address = addressOf(draft);
  const point = pointOf(address);
  if (!address.place || address.place.whole || !point) return;
  const storage = options.storage === undefined ? browserStorage() : options.storage;
  const now = options.now ?? Date.now();
  const entry: RecentPlace = {
    // O numero conferido passa a ser o do lugar: o recente nao pede a
    // conferencia de novo (61).
    place: {
      ...address.place,
      houseNumber: address.noNumber ? null : address.number.trim() || null,
      lat: point.lat,
      lng: point.lng,
      approx: false,
      usedAt: new Date(now).toISOString(),
      km: null,
      id: `recent:${now}`,
    },
    number: numberOf(address) === "S/N" ? "" : address.number.trim(),
    noNumber: address.noNumber,
    at: now,
  };
  const same = (item: RecentPlace) =>
    item.place.street === entry.place.street && item.number === entry.number && item.noNumber === entry.noNumber;
  const places = [entry, ...readRecent(owner, { storage, now }).filter((item) => !same(item))].slice(0, RECENT_MAX);
  const key = recentKey(owner);
  const value = JSON.stringify({ v: 1, places });
  memory.set(key, value);
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    /* sem armazenamento: fica na memoria desta aba */
  }
}

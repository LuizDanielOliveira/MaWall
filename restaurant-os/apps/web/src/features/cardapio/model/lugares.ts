/*
 * OS SEIS LUGARES do Cardapio novo, na ordem do topo. O lugar vai para a URL
 * em `?tab=` (por `replaceState`, sem entrada nova no historico). Producao
 * escreve `production`, o mesmo valor que o aviso da Loja publica ja manda
 * (`settings/storefront/home/HeroAlerts.tsx`) e que a tela de antes entende.
 * Enquanto Hoje nao chega (onda 6), a tela abre em Produtos.
 * Comentario sem acento (catraca de i18n).
 */

export const PLACES = ["hoje", "produtos", "categorias", "complementos", "pizza", "producao"] as const;
export type Place = (typeof PLACES)[number];

export const DEFAULT_PLACE: Place = "produtos";

export function placeFromSearch(search: string): Place {
  const value = new URLSearchParams(search).get("tab");
  if (value === "production") return "producao";
  return (PLACES as readonly string[]).includes(value ?? "") ? (value as Place) : DEFAULT_PLACE;
}

export function searchWithPlace(search: string, place: Place): string {
  const params = new URLSearchParams(search);
  if (place === DEFAULT_PLACE) params.delete("tab");
  else params.set("tab", place === "producao" ? "production" : place);
  const next = params.toString();
  return next ? `?${next}` : "";
}

/** Setas e Home/End no topo: o proximo lugar, com volta ao inicio. */
export function placeByKey(current: Place, key: string): Place | null {
  const index = PLACES.indexOf(current);
  if (key === "ArrowRight") return PLACES[(index + 1) % PLACES.length];
  if (key === "ArrowLeft") return PLACES[(index - 1 + PLACES.length) % PLACES.length];
  if (key === "Home") return PLACES[0];
  if (key === "End") return PLACES[PLACES.length - 1];
  return null;
}

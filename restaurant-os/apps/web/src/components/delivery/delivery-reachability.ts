import { api } from "../../lib/api";

/**
 * F13(b) — o "alcance real" da filial (isochrone).
 *
 * O backend ja calcula, paga cota da Mapbox e serve em `GET /delivery/isochrone`
 * a area REALMENTE alcancavel dirigindo em 10/20/30 min, com transito. Ate aqui
 * a busca por "isochrone" em `apps/web/src` devolvia zero: o operador aceitava
 * ou recusava pedido de borda olhando circulos de raio fixo, que ignoram rio,
 * ponte, viaduto e mao unica — o pedido do outro lado do rio parece perto no
 * circulo e leva 40 minutos de carro.
 *
 * A BUSCA MORA NO CLIENTE COMPARTILHADO (`api.deliveryReachability`), e nao num
 * `fetch` proprio. Houve um `fetch` cru aqui por uma rodada, enquanto `api.ts`
 * pertencia a outra frente, e o que se perdia era o retry automatico apos 401:
 * a camada sumia da tela no meio do turno e o operador voltava a decidir pedido
 * de borda por circulo de raio fixo. O que sobrou neste modulo e o que ele
 * sempre deveria ter sido — a VALIDACAO da forma, que o cliente HTTP nao tem
 * como fazer.
 */

/**
 * Uma feature de contorno: `contour` e o corte em minutos (10, 20, 30).
 *
 * A geometria e declarada como poligono porque o backend pede `polygons=true`.
 * `parseReachability` confere a forma antes de deixar passar — a alternativa e
 * o motor do mapa receber `coordinates` de outro formato e derrubar o mapa
 * inteiro por causa de uma camada opcional.
 */
export type ReachabilityFeature = {
  type: "Feature";
  geometry: { type: "Polygon"; coordinates: [number, number][][] };
  properties?: { contour?: number };
};

export type ReachabilityGeoJson = {
  type: "FeatureCollection";
  features: ReachabilityFeature[];
};

export type ReachabilityResponse = {
  /** `false` = o servidor nao tem token de roteirizacao. A tela DIZ isso. */
  available: boolean;
  geojson: ReachabilityGeoJson | null;
};

export async function fetchDeliveryReachability(
  token: string,
  signal?: AbortSignal,
): Promise<ReachabilityResponse> {
  const data = await api.deliveryReachability(token, { signal });
  // `available` do servidor diz que ele TEM roteirizador; a validacao aqui diz
  // que o que chegou e desenhavel. As duas precisam ser verdade, senao o motor
  // do mapa recebe geometria de outro formato e derruba o mapa inteiro por
  // causa de uma camada opcional.
  const geojson = parseReachability(data?.geojson);
  return { available: Boolean(data?.available) && geojson !== null, geojson };
}

function isPolygonFeature(value: unknown): value is ReachabilityFeature {
  const geometry = (value as ReachabilityFeature | null)?.geometry;
  return (
    geometry?.type === "Polygon" &&
    Array.isArray(geometry.coordinates) &&
    geometry.coordinates.every((ring) => Array.isArray(ring))
  );
}

/**
 * Aceita a resposta apenas quando ela e uma colecao de poligonos utilizavel.
 * Devolve `null` em qualquer outra forma: a camada some com selo de
 * indisponivel, que e melhor que um mapa quebrado por dado inesperado.
 */
export function parseReachability(value: unknown): ReachabilityGeoJson | null {
  const features = (value as ReachabilityGeoJson | null)?.features;
  if (!Array.isArray(features) || features.length === 0) return null;
  const polygons = features.filter(isPolygonFeature);
  if (polygons.length === 0) return null;
  return { type: "FeatureCollection", features: polygons };
}

/**
 * Ordena do contorno MAIOR para o menor.
 *
 * Sem isso o poligono de 30 min e desenhado por cima do de 10 e cobre
 * exatamente a informacao que importa: a area que da para atender rapido.
 */
export function sortReachabilityFeatures(
  geojson: ReachabilityGeoJson | null,
): ReachabilityFeature[] {
  const features = geojson?.features;
  if (!Array.isArray(features)) return [];
  return [...features].sort(
    (a, b) => (b.properties?.contour ?? 0) - (a.properties?.contour ?? 0),
  );
}

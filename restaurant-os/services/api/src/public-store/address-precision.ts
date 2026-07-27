import { GeocodePrecisionSource } from '@prisma/client';

export type Coordinate = { latitude: number; longitude: number };

export type PrecisionCandidate = Coordinate & {
  source: GeocodePrecisionSource;
  /** Raio de erro estimado, em metros. */
  meters: number;
};

/**
 * Confiança de cada fonte, do melhor para o pior.
 *
 * Entregar no lugar errado é o erro mais caro da operação: custa a corrida, a
 * comida, o tempo do entregador, e o cliente sente duas vezes — esperando e
 * depois reclamando. Então a escolha da coordenada não é "a última que
 * chegou", é uma hierarquia explícita.
 */
const RANK: Record<GeocodePrecisionSource, number> = {
  // Um humano olhou o mapa e disse "a porta é aqui". Nada supera isso.
  [GeocodePrecisionSource.PIN_CONFIRMED]: 4,
  [GeocodePrecisionSource.GPS]: 3,
  [GeocodePrecisionSource.GEOCODE]: 2,
  // Centro do CEP serve para calcular taxa, nunca para achar a casa.
  [GeocodePrecisionSource.CEP_CENTROID]: 1,
};

/**
 * Acima disto, a coordenada não localiza uma casa — no máximo um quarteirão.
 * O pedido ainda pode existir, mas o operador precisa saber.
 */
export const IMPRECISE_ABOVE_METERS = 120;

/**
 * Escolhe a coordenada que o entregador vai seguir.
 *
 * A regra é hierarquia primeiro, raio depois: um GPS com 40 m de erro perde
 * para um pino confirmado com 60 m, porque o pino carrega uma informação que
 * nenhum sensor tem — a intenção de quem mora ali. "O portão é na travessa,
 * não na avenida" é exatamente o caso que o GPS erra e o dedo acerta.
 */
export function pickCoordinate(
  candidates: PrecisionCandidate[],
): PrecisionCandidate | null {
  const valid = candidates.filter(isPlausible);
  if (valid.length === 0) return null;

  return valid.reduce((best, candidate) => {
    if (RANK[candidate.source] !== RANK[best.source]) {
      return RANK[candidate.source] > RANK[best.source] ? candidate : best;
    }
    // Empate de fonte: o menor raio de erro ganha.
    return candidate.meters < best.meters ? candidate : best;
  });
}

/**
 * Coordenada precisa o bastante para achar a porta?
 *
 * Não bloqueia o pedido — bloquear puniria o cliente por um endereço que o
 * geocoder não conhece. Marca para o operador decidir e, se for o caso, ligar.
 */
export function isPreciseEnough(candidate: PrecisionCandidate | null) {
  if (!candidate) return false;
  if (candidate.source === GeocodePrecisionSource.PIN_CONFIRMED) return true;
  return candidate.meters <= IMPRECISE_ABOVE_METERS;
}

/**
 * Descarta coordenada impossível ANTES de comparar.
 *
 * `(0, 0)` fica no Atlântico e é o valor que aparece quando um provedor falha e
 * alguém trata `undefined` como zero. Sem esta checagem, "Ilha Null" venceria
 * uma coordenada real por ter raio de erro menor.
 */
function isPlausible(candidate: PrecisionCandidate) {
  const { latitude, longitude, meters } = candidate;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return false;
  if (latitude === 0 && longitude === 0) return false;
  if (latitude < -90 || latitude > 90) return false;
  if (longitude < -180 || longitude > 180) return false;
  return Number.isFinite(meters) && meters >= 0;
}

/**
 * Distância em linha reta, em metros.
 *
 * Existe SÓ como sanidade e como último recurso quando o roteador está fora do
 * ar — a taxa de entrega é calculada por distância de ROTA. Um rio, uma via
 * expressa ou um muro entre a loja e o cliente não aparecem aqui e aparecem na
 * conta do entregador.
 */
export function haversineMeters(a: Coordinate, b: Coordinate) {
  const R = 6_371_000;
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
}

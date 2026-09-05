/**
 * OTIMIZADOR DE ROTA — núcleo PURO, determinístico, testável.
 *
 * Dado a origem (a loja) e uma lista de paradas geolocalizadas, calcula uma
 * ORDEM de visita que minimiza a distância percorrida. É um TSP aberto (não
 * volta à loja): heurística nearest-neighbor + refinamento 2-opt — barato,
 * determinístico e bom o suficiente para dezenas de entregas.
 *
 * Distâncias são geodésicas (haversine) — o "voo do pássaro". Isso é HONESTO: é
 * uma estimativa; a rua real é mais longa. Por isso a duração aplica um fator de
 * sinuosidade urbano sobre a velocidade média + tempo de entrega por parada.
 */

export const EARTH_RADIUS_M = 6_371_000;
/** Velocidade média urbana efetiva (km/h) já descontando trânsito/paradas. */
export const AVG_SPEED_KMH = 18;
/** Fator de sinuosidade: rua real ≈ 1.3× a linha reta. */
export const DETOUR_FACTOR = 1.3;
/** Tempo de handover por entrega (min): estacionar, entregar, cobrar. */
export const STOP_SERVICE_MIN = 3;

export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouteStop extends LatLng {
  id: string;
}

export interface RouteLeg {
  id: string;
  /** Distância deste trecho (metros) a partir do ponto anterior. */
  legMeters: number;
  /** Distância acumulada da loja até esta parada (metros). */
  cumulativeMeters: number;
  /** ETA acumulado (min) até ESTA entrega concluída (viagem + handovers). */
  etaMinutes: number;
}

export interface OptimizedRoute {
  order: string[];
  legs: RouteLeg[];
  totalMeters: number;
  totalMinutes: number;
}

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/** Distância geodésica (haversine) em metros entre dois pontos. */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Distância total de uma rota ABERTA origem→s0→s1→…→sN (metros). */
export function routeDistanceMeters(origin: LatLng, ordered: LatLng[]): number {
  let total = 0;
  let prev: LatLng = origin;
  for (const stop of ordered) {
    total += haversineMeters(prev, stop);
    prev = stop;
  }
  return total;
}

/** Ordem gulosa: sempre vai para a parada não visitada mais próxima. */
export function nearestNeighborOrder(
  origin: LatLng,
  stops: RouteStop[],
): RouteStop[] {
  const remaining = [...stops];
  const order: RouteStop[] = [];
  let current: LatLng = origin;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < remaining.length; i++) {
      const d = haversineMeters(current, remaining[i]);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    const [next] = remaining.splice(bestIdx, 1);
    order.push(next);
    current = next;
  }
  return order;
}

/**
 * Refinamento 2-opt para rota aberta: reverte segmentos enquanto reduzir a
 * distância total. Determinístico (varre sempre na mesma ordem) e limitado.
 * A reversão preserva os trechos internos (distância simétrica): só as duas
 * bordas mudam, ou uma borda quando o segmento termina na última parada.
 */
export function twoOptImprove(
  origin: LatLng,
  initial: RouteStop[],
): RouteStop[] {
  const n = initial.length;
  if (n < 3) return [...initial];
  // Índices distinguem entregas no mesmo endereço, inclusive IDs repetidos.
  const best = initial.map((_, index) => index);
  const originIndex = n;
  const stride = n + 1;
  const distances = new Float64Array(stride * stride);
  for (let a = 0; a < stride; a++) {
    for (let b = a + 1; b < stride; b++) {
      const distance = haversineMeters(
        a === originIndex ? origin : initial[a],
        b === originIndex ? origin : initial[b],
      );
      distances[a * stride + b] = distance;
      distances[b * stride + a] = distance;
    }
  }
  let improved = true;
  let guard = 0;
  while (improved && guard < 50) {
    improved = false;
    guard += 1;
    for (let i = 0; i < n - 1; i++) {
      for (let k = i + 1; k < n; k++) {
        const before = i === 0 ? originIndex : best[i - 1];
        const first = best[i];
        const last = best[k];
        let delta =
          distances[before * stride + last] -
          distances[before * stride + first];
        if (k + 1 < n) {
          const after = best[k + 1];
          delta +=
            distances[first * stride + after] -
            distances[last * stride + after];
        }
        if (delta < -1e-6) {
          // Só aloca a ordem final; uma tentativa rejeitada não copia a rota.
          for (let left = i, right = k; left < right; left++, right--) {
            const swap = best[left];
            best[left] = best[right];
            best[right] = swap;
          }
          improved = true;
        }
      }
    }
  }
  return best.map((index) => initial[index]);
}

/** Metros → minutos de viagem (sinuosidade + velocidade média). */
export function travelMinutes(meters: number): number {
  const roadMeters = meters * DETOUR_FACTOR;
  const km = roadMeters / 1000;
  return (km / AVG_SPEED_KMH) * 60;
}

/**
 * Otimiza a rota (ordem + métricas). Determinístico: nearest-neighbor → 2-opt.
 * ETA por parada = viagem acumulada + handovers das paradas já feitas.
 */
export function optimizeRoute(
  origin: LatLng,
  stops: RouteStop[],
): OptimizedRoute {
  if (stops.length === 0) {
    return { order: [], legs: [], totalMeters: 0, totalMinutes: 0 };
  }
  const ordered = twoOptImprove(origin, nearestNeighborOrder(origin, stops));

  const legs: RouteLeg[] = [];
  let cumulativeMeters = 0;
  let prev: LatLng = origin;
  let stopsDone = 0;
  for (const stop of ordered) {
    const legMeters = haversineMeters(prev, stop);
    cumulativeMeters += legMeters;
    stopsDone += 1;
    const etaMinutes =
      travelMinutes(cumulativeMeters) + stopsDone * STOP_SERVICE_MIN;
    legs.push({
      id: stop.id,
      legMeters: Math.round(legMeters),
      cumulativeMeters: Math.round(cumulativeMeters),
      etaMinutes: Math.round(etaMinutes),
    });
    prev = stop;
  }

  return {
    order: ordered.map((s) => s.id),
    legs,
    totalMeters: Math.round(cumulativeMeters),
    totalMinutes: legs.length ? legs[legs.length - 1].etaMinutes : 0,
  };
}

import {
  nearestNeighborOrder,
  optimizeRoute,
  routeDistanceMeters,
  twoOptImprove,
  type LatLng,
  type RouteStop,
} from './route-optimizer';

const ORIGIN = { lat: -23.5613, lng: -46.656 };

/** Baseline anterior: recalcula toda a rota a cada reversão candidata. */
function referenceTwoOpt(origin: LatLng, initial: RouteStop[]): RouteStop[] {
  if (initial.length < 3) return [...initial];
  let best = [...initial];
  let bestDistance = routeDistanceMeters(origin, best);
  let improved = true;
  let iterations = 0;
  while (improved && iterations < 50) {
    improved = false;
    iterations += 1;
    for (let i = 0; i < best.length - 1; i++) {
      for (let k = i + 1; k < best.length; k++) {
        const candidate = [
          ...best.slice(0, i),
          ...best.slice(i, k + 1).reverse(),
          ...best.slice(k + 1),
        ];
        const distance = routeDistanceMeters(origin, candidate);
        if (distance + 1e-6 < bestDistance) {
          best = candidate;
          bestDistance = distance;
          improved = true;
        }
      }
    }
  }
  return best;
}

function seededStops(count: number, seed = 42): RouteStop[] {
  let state = seed;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  return Array.from({ length: count }, (_, index) => ({
    id: `stop-${index}`,
    lat: ORIGIN.lat + (random() - 0.5) * 0.2,
    lng: ORIGIN.lng + (random() - 0.5) * 0.2,
  }));
}

describe('2-opt por diferença das bordas', () => {
  it.each([10, 30, 100])(
    'mantém a mesma ordem e métricas do algoritmo anterior com %i entregas',
    (count) => {
      const stops = seededStops(count);
      const initial = nearestNeighborOrder(ORIGIN, stops);
      const expected = referenceTwoOpt(ORIGIN, initial);
      const actual = twoOptImprove(ORIGIN, initial);
      expect(actual).toEqual(expected);
      expect(twoOptImprove(ORIGIN, initial)).toEqual(actual);
      expect(optimizeRoute(ORIGIN, stops).totalMeters).toBe(
        Math.round(routeDistanceMeters(ORIGIN, expected)),
      );
    },
  );

  it('preserva desempates determinísticos em distribuições diferentes', () => {
    for (let seed = 1; seed <= 25; seed++) {
      const stops = seededStops(20, seed);
      expect(twoOptImprove(ORIGIN, stops)).toEqual(
        referenceTwoOpt(ORIGIN, stops),
      );
    }
  });

  it('considera a origem fixa e a última parada livre na reversão do sufixo', () => {
    const origin = { lat: 0, lng: 0 };
    const stops = [
      { id: 'near', lat: 0, lng: 1 },
      { id: 'far', lat: 0, lng: 3 },
      { id: 'middle', lat: 0, lng: 2 },
    ];
    expect(twoOptImprove(origin, stops).map((stop) => stop.id)).toEqual([
      'near',
      'middle',
      'far',
    ]);
    // A rota continua aberta: nenhuma volta à origem é adicionada no total.
    expect(optimizeRoute(origin, stops).totalMeters).toBe(
      Math.round(routeDistanceMeters(origin, [stops[0], stops[2], stops[1]])),
    );
  });

  it('não colapsa paradas duplicadas nem modifica a entrada congelada', () => {
    const repeated = { id: 'same-id', ...ORIGIN };
    const stops = [
      ...seededStops(8),
      repeated,
      { ...repeated },
      { id: 'same-address', ...ORIGIN },
    ];
    const snapshot = stops.slice();
    stops.forEach(Object.freeze);
    Object.freeze(stops);
    const result = twoOptImprove(ORIGIN, stops);
    expect(result).toEqual(referenceTwoOpt(ORIGIN, stops));
    expect(stops).toEqual(snapshot);
    expect(result).not.toBe(stops);
    expect(result).toHaveLength(stops.length);
    for (const stop of stops) {
      expect(result.filter((item) => item === stop)).toHaveLength(1);
    }
  });

  it.each([0, 1, 2])('preserva o caso de %i paradas sem refinar', (count) => {
    const initial = seededStops(count);
    const result = twoOptImprove(ORIGIN, initial);
    expect(result).toEqual(initial);
    expect(result).not.toBe(initial);
  });
});

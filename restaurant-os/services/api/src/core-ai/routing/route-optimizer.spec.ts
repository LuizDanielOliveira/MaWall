import {
  haversineMeters,
  nearestNeighborOrder,
  optimizeRoute,
  routeDistanceMeters,
  twoOptImprove,
  type RouteStop,
} from './route-optimizer';

const ORIGIN = { lat: -23.5613, lng: -46.656 }; // Av. Paulista

describe('otimizador de rota (núcleo puro)', () => {
  it('haversine bate com a distância conhecida (Paulista → Pinheiros ~4km)', () => {
    const d = haversineMeters(ORIGIN, { lat: -23.559, lng: -46.686 });
    expect(d).toBeGreaterThan(2500);
    expect(d).toBeLessThan(4500);
  });

  it('haversine é zero para o mesmo ponto e simétrico', () => {
    expect(haversineMeters(ORIGIN, ORIGIN)).toBeCloseTo(0);
    const a = { lat: -23.55, lng: -46.66 };
    const b = { lat: -23.6, lng: -46.7 };
    expect(haversineMeters(a, b)).toBeCloseTo(haversineMeters(b, a), 3);
  });

  it('nearest-neighbor visita a mais próxima primeiro num layout colinear', () => {
    const stops: RouteStop[] = [
      { id: 'far', lat: -23.5613, lng: -46.6 },
      { id: 'near', lat: -23.5613, lng: -46.64 },
      { id: 'mid', lat: -23.5613, lng: -46.62 },
    ];
    const order = nearestNeighborOrder(ORIGIN, stops).map((s) => s.id);
    expect(order).toEqual(['near', 'mid', 'far']);
  });

  it('2-opt NÃO piora e melhora uma ordem propositalmente ruim (com cruzamento)', () => {
    // Quatro pontos em linha; ordem inicial embaralhada gera cruzamento.
    const stops: RouteStop[] = [
      { id: 'a', lat: -23.5613, lng: -46.65 },
      { id: 'b', lat: -23.5613, lng: -46.64 },
      { id: 'c', lat: -23.5613, lng: -46.63 },
      { id: 'd', lat: -23.5613, lng: -46.62 },
    ];
    const bad = [stops[0], stops[3], stops[1], stops[2]]; // a → d → b → c (cruza)
    const badDist = routeDistanceMeters(ORIGIN, bad);
    const improved = twoOptImprove(ORIGIN, bad);
    const impDist = routeDistanceMeters(ORIGIN, improved);
    expect(impDist).toBeLessThanOrEqual(badDist);
    // O ótimo colinear é a→b→c→d.
    expect(improved.map((s) => s.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  it('optimizeRoute: ETA cresce monotonicamente e o total fecha', () => {
    const stops: RouteStop[] = [
      { id: 's1', lat: -23.567, lng: -46.668 },
      { id: 's2', lat: -23.543, lng: -46.656 },
      { id: 's3', lat: -23.586, lng: -46.681 },
    ];
    const route = optimizeRoute(ORIGIN, stops);
    expect(route.order).toHaveLength(3);
    expect(route.legs).toHaveLength(3);
    // ETA e distância acumulada estritamente crescentes.
    for (let i = 1; i < route.legs.length; i++) {
      expect(route.legs[i].etaMinutes).toBeGreaterThanOrEqual(
        route.legs[i - 1].etaMinutes,
      );
      expect(route.legs[i].cumulativeMeters).toBeGreaterThanOrEqual(
        route.legs[i - 1].cumulativeMeters,
      );
    }
    expect(route.totalMeters).toBe(
      route.legs[route.legs.length - 1].cumulativeMeters,
    );
    expect(route.totalMinutes).toBe(
      route.legs[route.legs.length - 1].etaMinutes,
    );
  });

  it('casos degenerados: vazio e uma parada', () => {
    expect(optimizeRoute(ORIGIN, [])).toEqual({
      order: [],
      legs: [],
      totalMeters: 0,
      totalMinutes: 0,
    });
    const one = optimizeRoute(ORIGIN, [{ id: 'x', lat: -23.55, lng: -46.66 }]);
    expect(one.order).toEqual(['x']);
    expect(one.legs[0].etaMinutes).toBeGreaterThan(0);
  });
});

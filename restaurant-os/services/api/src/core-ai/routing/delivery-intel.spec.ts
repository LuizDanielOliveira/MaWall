import { clusterByProximity, lateDeliveries } from './delivery-intel';
import type { RouteStop } from './route-optimizer';

describe('inteligência de entrega (núcleo puro)', () => {
  it('agrupa paradas próximas e isola as distantes', () => {
    const stops: RouteStop[] = [
      { id: 'a', lat: -23.561, lng: -46.656 },
      { id: 'b', lat: -23.5615, lng: -46.6565 }, // ~70m de a
      { id: 'c', lat: -23.60, lng: -46.70 }, // longe
    ];
    const clusters = clusterByProximity(stops, 500);
    expect(clusters).toHaveLength(2);
    expect(clusters[0].map((s) => s.id)).toEqual(['a', 'b']);
    expect(clusters[1].map((s) => s.id)).toEqual(['c']);
  });

  it('raio pequeno não agrupa nada; ordem preservada', () => {
    const stops: RouteStop[] = [
      { id: 'a', lat: -23.561, lng: -46.656 },
      { id: 'b', lat: -23.567, lng: -46.668 },
    ];
    const clusters = clusterByProximity(stops, 50);
    expect(clusters).toHaveLength(2);
    expect(clusters.map((c) => c[0].id)).toEqual(['a', 'b']);
  });

  it('flag de atraso: só quem estourou o ETA + folga, ordenado pelo pior', () => {
    const late = lateDeliveries(
      [
        { id: 'ok', minutesOut: 10, etaMinutes: 20 },
        { id: 'atrasada', minutesOut: 40, etaMinutes: 25 }, // 40 > 25+5
        { id: 'muito', minutesOut: 60, etaMinutes: 25 }, // 60 > 30 → pior
        { id: 'semEta', minutesOut: 55, etaMinutes: null }, // 55 > 45+5
      ],
      5,
      45,
    );
    expect(late.map((l) => l.id)).toEqual(['muito', 'atrasada', 'semEta']);
    expect(late[0].overdueMin).toBe(30);
  });
});

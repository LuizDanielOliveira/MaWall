import { clusterByProximity, lateDeliveries } from './delivery-intel';
import type { RouteStop } from './route-optimizer';

describe('inteligência de entrega (núcleo puro)', () => {
  it('agrupa paradas próximas e isola as distantes', () => {
    const stops: RouteStop[] = [
      { id: 'a', lat: -23.561, lng: -46.656 },
      { id: 'b', lat: -23.5615, lng: -46.6565 }, // ~70m de a
      { id: 'c', lat: -23.6, lng: -46.7 }, // longe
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
    /*
     * 60 minutos na rua contra uma PROMESSA de 25: 35 de atraso.
     *
     * Media 30 até 17/09/2026, porque o cálculo descontava a folga de 5
     * minutos do número exibido — e a tela rotula esse número como "atrasou".
     * A folga decide quem APARECE na lista; ela não pode encolher o atraso que
     * o cliente está sentindo.
     */
    expect(late[0].overdueMin).toBe(35);
    // 40 na rua contra promessa de 25 = 15; entra porque 40 > 25 + 5.
    expect(late[1].overdueMin).toBe(15);
    // Sem ETA: a promessa honesta é o fallback de 45. 55 - 45 = 10.
    expect(late[2].overdueMin).toBe(10);
  });
});

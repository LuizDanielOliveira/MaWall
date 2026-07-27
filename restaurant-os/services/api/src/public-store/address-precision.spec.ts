import { GeocodePrecisionSource } from '@prisma/client';
import {
  haversineMeters,
  isPreciseEnough,
  pickCoordinate,
  type PrecisionCandidate,
} from './address-precision';

const SAO_PAULO = { latitude: -23.5613, longitude: -46.6565 };

function candidate(
  source: GeocodePrecisionSource,
  meters: number,
  offset = 0,
): PrecisionCandidate {
  return {
    latitude: SAO_PAULO.latitude + offset,
    longitude: SAO_PAULO.longitude,
    source,
    meters,
  };
}

/**
 * Entregar no lugar errado é o erro mais caro da operação e o único que o
 * cliente sente duas vezes. A escolha da coordenada não pode ser "a última que
 * chegou".
 */
describe('precisão do endereço de entrega', () => {
  it('o pino confirmado vence o GPS mesmo com raio maior', () => {
    // O pino carrega uma informação que nenhum sensor tem: a intenção de quem
    // mora ali. "O portão é na travessa, não na avenida" é o caso em que o GPS
    // erra e o dedo acerta.
    const escolhido = pickCoordinate([
      candidate(GeocodePrecisionSource.GPS, 40),
      candidate(GeocodePrecisionSource.PIN_CONFIRMED, 60),
    ]);

    expect(escolhido?.source).toBe(GeocodePrecisionSource.PIN_CONFIRMED);
  });

  it('respeita a hierarquia completa', () => {
    const todas = [
      candidate(GeocodePrecisionSource.CEP_CENTROID, 10),
      candidate(GeocodePrecisionSource.GEOCODE, 10),
      candidate(GeocodePrecisionSource.GPS, 10),
      candidate(GeocodePrecisionSource.PIN_CONFIRMED, 999),
    ];

    expect(pickCoordinate(todas)?.source).toBe(
      GeocodePrecisionSource.PIN_CONFIRMED,
    );
    expect(pickCoordinate(todas.slice(0, 3))?.source).toBe(
      GeocodePrecisionSource.GPS,
    );
    expect(pickCoordinate(todas.slice(0, 2))?.source).toBe(
      GeocodePrecisionSource.GEOCODE,
    );
  });

  it('desempata pelo menor raio dentro da mesma fonte', () => {
    expect(
      pickCoordinate([
        candidate(GeocodePrecisionSource.GEOCODE, 300, 0.01),
        candidate(GeocodePrecisionSource.GEOCODE, 25),
      ])?.meters,
    ).toBe(25);
  });

  it('descarta a Ilha Null antes de comparar', () => {
    // `(0, 0)` fica no Atlântico e é o que aparece quando um provedor falha e
    // alguém trata `undefined` como zero. Sem o descarte, ela venceria uma
    // coordenada real por ter raio menor.
    const escolhido = pickCoordinate([
      {
        latitude: 0,
        longitude: 0,
        source: GeocodePrecisionSource.PIN_CONFIRMED,
        meters: 1,
      },
      candidate(GeocodePrecisionSource.CEP_CENTROID, 800),
    ]);

    expect(escolhido?.source).toBe(GeocodePrecisionSource.CEP_CENTROID);
  });

  it('devolve null quando nada é plausível', () => {
    expect(
      pickCoordinate([
        {
          latitude: Number.NaN,
          longitude: 10,
          source: GeocodePrecisionSource.GPS,
          meters: 5,
        },
        {
          latitude: 200,
          longitude: 10,
          source: GeocodePrecisionSource.GEOCODE,
          meters: 5,
        },
      ]),
    ).toBeNull();
  });

  it('o pino confirmado é sempre preciso o bastante', () => {
    // Mesmo com raio grande: o cliente olhou o mapa e disse que é ali.
    expect(
      isPreciseEnough(candidate(GeocodePrecisionSource.PIN_CONFIRMED, 500)),
    ).toBe(true);
  });

  it('centro de CEP não é preciso o bastante para achar a porta', () => {
    expect(
      isPreciseEnough(candidate(GeocodePrecisionSource.CEP_CENTROID, 800)),
    ).toBe(false);
    // Mas não bloqueia o pedido — só marca. Bloquear puniria o cliente por um
    // endereço que o geocoder não conhece.
    expect(isPreciseEnough(candidate(GeocodePrecisionSource.GEOCODE, 80))).toBe(
      true,
    );
  });

  it('a distância em linha reta é só sanidade, e admite isso', () => {
    // ~1,11 km por 0,01 grau de latitude. Serve para conferir ordem de
    // grandeza; a taxa sai da rota, que contorna rio e via expressa.
    const distancia = haversineMeters(SAO_PAULO, {
      latitude: SAO_PAULO.latitude + 0.01,
      longitude: SAO_PAULO.longitude,
    });
    expect(distancia).toBeGreaterThan(1_090);
    expect(distancia).toBeLessThan(1_130);
  });
});

import { DeliveryService } from './delivery.service';

/**
 * A COTACAO DEVOLVE O MINUTO E O TRACADO — QUE JA ESTAVAM PAGOS.
 *
 * PEDIDO DO DONO, 18/09/2026: "eu disse para pesquisar rotas, exemplo, quero
 * saber como ficaria rotas, para meu restaurante ate algum lugar eu faco essa
 * pesquisa". Ele quer simular: daqui ate ali, quanto da, quanto demora, em que
 * faixa de taxa cai.
 *
 * O SERVIDOR JA SABIA RESPONDER QUASE TUDO. `POST /delivery/quote` ja media
 * por RUA (a mesma regua do link publico) e ja devolvia distancia, taxa e
 * fora-do-raio. Mas a MESMA resposta do roteirizador que deu os metros traz
 * tambem a duracao e a linha da rua — e as duas eram descartadas dentro do
 * medidor. Quem quisesse desenhar a rota teria de chamar o roteirizador OUTRA
 * VEZ, e ele e pago por chamada: a lupa custaria o dobro para nao saber nada
 * a mais.
 *
 * E O SILENCIO TEM DE CONTINUAR SILENCIO. No caminho degradado (roteirizador
 * fora do ar, distancia em linha reta) nao ha duracao honesta para prometer
 * nem rua para desenhar. Os dois saem `null`, e nao um palpite: ligar dois
 * pinos com um risco reto diria ao dono que o motoboy corta quarteirao, e a
 * cozinha seria cobrada por um minuto que ninguem mediu.
 */

type AnyRecord = Record<string, any>;

const TENANT = 'tenant-1';
const BRANCH = 'branch-1';

/** Sorocaba: a loja e um destino a poucos quilometros dela. */
const ORIGEM = { latitude: -23.5015, longitude: -47.4526 };
const DESTINO = { lat: -23.4967, lng: -47.4381 };

/** A linha da rua que o roteirizador devolve na MESMA chamada da distancia. */
const TRACADO: [number, number][] = [
  [-47.4526, -23.5015],
  [-47.4471, -23.4998],
  [-47.4381, -23.4967],
];

const CONFIG = {
  maxKm: 10,
  zones: [
    { maxKm: 3, feeCents: 500 },
    { maxKm: 6, feeCents: 800 },
    { maxKm: 10, feeCents: 1200 },
  ],
};

function buildService(routing: AnyRecord) {
  const prisma: AnyRecord = {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        latitude: ORIGEM.latitude,
        longitude: ORIGEM.longitude,
        deliveryConfig: CONFIG,
      }),
    },
  };
  return new DeliveryService(
    prisma as never,
    routing as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { create: jest.fn().mockResolvedValue(undefined) } as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
  );
}

describe('a lupa de rotas recebe o minuto e o tracado', () => {
  it('devolve duracao e linha da rua sem uma segunda chamada paga', async () => {
    const route = jest.fn().mockResolvedValue({
      geometry: TRACADO,
      durationSec: 420,
      distanceMeters: 2_400,
      source: 'mapbox',
      liveTraffic: false,
    });
    const service = buildService({ route });

    const cotacao = await service.quote(TENANT, BRANCH, 'destino', DESTINO);

    // UMA chamada ao roteirizador, e so uma: o tracado viaja de carona.
    expect(route).toHaveBeenCalledTimes(1);
    expect(cotacao.etaMinutes).toBe(7);
    expect(cotacao.geometry).toEqual(TRACADO);
    // E o que ja existia continua valendo, medido por rua.
    expect(cotacao.distanceKm).toBe(2.4);
    expect(cotacao.feeCents).toBe(500);
    expect(cotacao.outOfRange).toBe(false);
    expect(cotacao.estimated).toBe(false);
  });

  it('com o roteirizador fora do ar nao inventa minuto nem rua', async () => {
    const route = jest.fn().mockResolvedValue({
      geometry: [],
      durationSec: 0,
      distanceMeters: 0,
      source: 'straight',
      liveTraffic: false,
    });
    const service = buildService({ route });

    const cotacao = await service.quote(TENANT, BRANCH, 'destino', DESTINO);

    /*
     * `null` aqui NAO e falta de dado: e a recusa de prometer. A taxa ainda
     * sai (o balcao precisa cobrar alguma coisa) mas marcada como estimativa,
     * e sem duracao nem desenho para sustentar uma promessa que ninguem
     * mediu.
     */
    expect(cotacao.etaMinutes).toBeNull();
    expect(cotacao.geometry).toBeNull();
    expect(cotacao.estimated).toBe(true);
    expect(cotacao.feeCents).toBeGreaterThan(0);
  });

  it('sem o ponto da loja nao ha de onde partir: nem minuto, nem tracado', async () => {
    const route = jest.fn();
    const prisma: AnyRecord = {
      branch: {
        findFirst: jest.fn().mockResolvedValue({
          latitude: null,
          longitude: null,
          deliveryConfig: CONFIG,
        }),
      },
    };
    const service = new DeliveryService(
      prisma as never,
      { route } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      { create: jest.fn().mockResolvedValue(undefined) } as never,
      { emitToBranch: jest.fn() } as never,
      {} as never,
    );

    const cotacao = await service.quote(TENANT, BRANCH, 'destino', DESTINO);

    expect(route).not.toHaveBeenCalled();
    expect(cotacao.originConfigured).toBe(false);
    expect(cotacao.etaMinutes).toBeNull();
    expect(cotacao.geometry).toBeNull();
    // "Nao medido" nao e "estimado": nao ha taxa nenhuma para marcar.
    expect(cotacao.estimated).toBe(false);
    expect(cotacao.feeCents).toBeNull();
  });
});

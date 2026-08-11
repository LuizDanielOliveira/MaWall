import { ConfigService } from '@nestjs/config';
import { DeliveryQuoteService } from '../public-store/delivery-quote.service';
import { DEFAULT_DELIVERY_CONFIG } from './delivery-zones';
import { DeliveryService } from './delivery.service';
import type { RealRoute, RouteSource } from './routing-provider';

/**
 * UM ENDERECO, UM PRECO — a taxa nao pode depender de quem digitou.
 *
 * O link publico cotava por ROTA DE RUA e o balcao cotava por LINHA RETA. O
 * mesmo endereco saia por dois precos, e o operador nao tinha como explicar a
 * diferenca ao cliente que estava com o celular na mao mostrando o outro
 * numero. Pior no caso que mais importa: endereco separado por rio, viaduto ou
 * via de mao unica e barato em linha reta e caro na gasolina — o balcao pagava
 * a diferenca todo dia sem ninguem ver.
 *
 * O par de coordenadas deste spec e escolhido para que os dois caminhos caiam
 * em FAIXAS DIFERENTES da tabela de zonas: 2,6 km em linha reta (faixa de
 * R$ 5,00) contra 4,2 km de rua (faixa de R$ 8,00). Um par que cai na mesma
 * faixa passaria com a divergencia intacta e o spec nao provaria nada.
 *
 * Sem banco de proposito: o que esta em teste e a conta, e a conta nao precisa
 * de Postgres para estar errada.
 */

type AnyRecord = Record<string, unknown>;

const TENANT = 'tenant-parity';
const BRANCH = 'branch-parity';

/** Filial na Av. Paulista; cliente 2,6 km ao norte em linha reta. */
const ORIGIN = { latitude: -23.5505, longitude: -46.6333 };
const DESTINATION = { latitude: -23.5271, longitude: -46.6333 };

const ROUTE_METERS = 4200;

/**
 * A linha reta entre os dois pontos da 2.602 m; `feeForDistance` arredonda a
 * distancia em 100 m antes de devolve-la.
 */
const STRAIGHT_KM = 2.6;
const ROUTE_KM = 4.2;

/** 2,6 km cai na primeira faixa; 4,2 km cai na segunda. */
const FEE_FIRST_ZONE = DEFAULT_DELIVERY_CONFIG.zones[0].feeCents;
const FEE_SECOND_ZONE = DEFAULT_DELIVERY_CONFIG.zones[1].feeCents;

function routeStub(source: RouteSource, distanceMeters: number) {
  const route: RealRoute = {
    geometry: [
      [ORIGIN.longitude, ORIGIN.latitude],
      [DESTINATION.longitude, DESTINATION.latitude],
    ],
    durationSec: 900,
    distanceMeters,
    source,
    liveTraffic: source === 'mapbox',
  };
  return { route: jest.fn().mockResolvedValue(route) };
}

function branchStub() {
  return {
    branch: {
      findFirst: jest.fn().mockResolvedValue({
        latitude: ORIGIN.latitude,
        longitude: ORIGIN.longitude,
        deliveryConfig: DEFAULT_DELIVERY_CONFIG,
      }),
    },
  };
}

/** O caminho do LINK: `POST /public/v1/s/:slug/quote`. */
async function quoteFromStorefront(routing: AnyRecord) {
  const service = new DeliveryQuoteService(
    branchStub() as never,
    routing as never,
    new ConfigService({ PUBLIC_STORE_TOKEN_SECRET: 'parity-secret' }),
  );
  const quote = await service.quote(
    { tenantId: TENANT, branchId: BRANCH } as never,
    {
      address: {
        street: 'Rua da Prova',
        district: 'Centro',
        city: 'Sao Paulo',
        state: 'SP',
        postalCode: '01310100',
      },
      number: '100',
      complement: null,
      reference: null,
      coordinate: {
        latitude: DESTINATION.latitude,
        longitude: DESTINATION.longitude,
        source: 'ROOFTOP',
        meters: 10,
      } as never,
      inputsFingerprint: 'fingerprint-parity',
    },
  );
  return quote.delivery;
}

/** O caminho do BALCAO: `POST /delivery/quote`. */
async function quoteFromCounter(routing: AnyRecord) {
  const service = new DeliveryService(
    branchStub() as never,
    routing as never,
    // Geocoder e busca de endereco nao entram: a cotacao recebe o ponto ja
    // confirmado por um humano, que e o caso que a paridade cobre.
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    { emitToBranch: jest.fn() } as never,
    {} as never,
    {} as never,
  );
  return service.quote(TENANT, BRANCH, 'Rua da Prova, 100', {
    lat: DESTINATION.latitude,
    lng: DESTINATION.longitude,
  });
}

describe('paridade da taxa de entrega: link publico x balcao', () => {
  it('cobra a distancia de RUA no balcao quando o roteador responde', async () => {
    const routing = routeStub('osrm', ROUTE_METERS);

    const counter = await quoteFromCounter(routing);

    expect(counter.distanceKm).toBe(ROUTE_KM);
    expect(counter.feeCents).toBe(FEE_SECOND_ZONE);
    expect(counter.estimated).toBe(false);
  });

  it('cai para linha reta e MARCA quando o roteador degrada', async () => {
    // `RoutingProvider.route()` nunca rejeita: ele degrada sozinho para
    // `source: 'straight'`. Quem olhasse so a excecao apresentaria taxa
    // chutada como taxa medida.
    const routing = routeStub('straight', 9_999);

    const counter = await quoteFromCounter(routing);

    expect(counter.distanceKm).toBe(STRAIGHT_KM);
    expect(counter.feeCents).toBe(FEE_FIRST_ZONE);
    expect(counter.estimated).toBe(true);
  });

  it('mesmo par de coordenadas, mesma taxa e mesmo selo nos dois caminhos', async () => {
    const routing = routeStub('osrm', ROUTE_METERS);

    const [storefront, counter] = await Promise.all([
      quoteFromStorefront(routing),
      quoteFromCounter(routing),
    ]);

    expect(counter.feeCents).toBe(storefront.feeCents);
    expect(counter.estimated).toBe(storefront.estimated);
  });

  it('mesma taxa e mesmo selo tambem no caminho degradado', async () => {
    const routing = routeStub('straight', 9_999);

    const [storefront, counter] = await Promise.all([
      quoteFromStorefront(routing),
      quoteFromCounter(routing),
    ]);

    expect(counter.feeCents).toBe(storefront.feeCents);
    expect(counter.estimated).toBe(storefront.estimated);
  });
});

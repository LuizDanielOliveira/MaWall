import { Logger } from '@nestjs/common';
import { RoutingProvider } from './routing-provider';

// O contrato de métricas tem suite própria; estes casos exercitam cache/rede.
jest.mock('../observability/metrics.service', () => ({
  MetricsService: jest.fn(),
}));

const ORIGIN = { lat: -23.55, lng: -46.63 };
const DEST = { lat: -23.52, lng: -46.62 };
const ROUTE_TTL = 3 * 60_000;
const ISO_TTL = 10 * 60_000;

function directionsResponse() {
  return {
    ok: true,
    json: () =>
      Promise.resolve({
        routes: [
          {
            geometry: {
              coordinates: [
                [ORIGIN.lng, ORIGIN.lat],
                [DEST.lng, DEST.lat],
              ],
            },
            duration: 600,
            distance: 3000,
          },
        ],
      }),
  };
}

describe('cache de roteamento limitado, fresco e com deduplicação em voo', () => {
  const originalFetch = global.fetch;
  const originalMapbox = process.env.MAPBOX_TOKEN;
  const originalOsrm = process.env.OSRM_URL;
  let fetchMock: jest.Mock;
  let now: number;

  beforeEach(() => {
    delete process.env.MAPBOX_TOKEN;
    /*
     * A RESERVA PRECISA SER DECLARADA PARA EXISTIR (19/09/2026).
     *
     * Ate aqui este `delete` bastava: sem `OSRM_URL` o provedor caia sozinho
     * no `router.project-osrm.org` publico, e a suite media a cadeia
     * `mapbox -> osrm -> reta` de graca. Esse default era o vazamento — o par
     * de coordenadas do cliente saindo para um terceiro — e ele acabou.
     *
     * Entao a instancia passa a ser DITA aqui. O que esta suite mede (cache,
     * TTL, deduplicacao em voo, despejo LRU) nao mudou uma linha; o que mudou
     * e que a reserva agora tem dono declarado, como em producao.
     */
    process.env.OSRM_URL = 'https://osrm.interno.example';
    now = 1_800_000_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    fetchMock = jest.fn().mockResolvedValue(directionsResponse());
    global.fetch = fetchMock as typeof fetch;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    if (originalMapbox === undefined) delete process.env.MAPBOX_TOKEN;
    else process.env.MAPBOX_TOKEN = originalMapbox;
    if (originalOsrm === undefined) delete process.env.OSRM_URL;
    else process.env.OSRM_URL = originalOsrm;
    jest.restoreAllMocks();
  });

  it.each(['route', 'routes'] as const)(
    '%s reutiliza a resposta e hits não prolongam seu TTL de trânsito',
    async (method) => {
      const provider = new RoutingProvider();
      const first = await provider[method](ORIGIN, DEST);
      now += ROUTE_TTL - 1;
      expect(await provider[method](ORIGIN, DEST)).toBe(first);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      now += 1;
      await provider[method](ORIGIN, DEST);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    ['route', 512],
    ['routes', 256],
  ] as const)(
    '%s expulsa o menos usado ao atingir %i entradas',
    async (method, capacity) => {
      const provider = new RoutingProvider();
      const destination = (index: number) => ({
        ...DEST,
        lat: -23 + index / 1000,
      });
      for (let index = 0; index < capacity; index++) {
        await provider[method](ORIGIN, destination(index));
      }
      await provider[method](ORIGIN, destination(0));
      await provider[method](ORIGIN, destination(capacity));
      await provider[method](ORIGIN, destination(0));
      expect(fetchMock).toHaveBeenCalledTimes(capacity + 1);
      await provider[method](ORIGIN, destination(1));
      expect(fetchMock).toHaveBeenCalledTimes(capacity + 2);
    },
  );

  it('remove também entradas vencidas que não voltaram a ser solicitadas', async () => {
    const provider = new RoutingProvider();
    await provider.route(ORIGIN, DEST);
    now += 60_000;
    await provider.route(ORIGIN, { ...DEST, lat: -23.4 });
    // Promove uma entrada antiga ao fim do LRU: a varredura não pode parar
    // na primeira entrada ainda válida, pois expiração e LRU têm ordens distintas.
    await provider.route(ORIGIN, DEST);
    now += ROUTE_TTL - 60_000;
    await provider.route(ORIGIN, { ...DEST, lat: -23.3 });
    const storage = provider as unknown as {
      cache: { entries: Map<string, unknown> };
    };
    expect(storage.cache.entries.size).toBe(2);
  });

  it('a limpeza LRU não remove pedidos em voo nem compra a mesma rota duas vezes', async () => {
    let resolveFirst!: (
      response: ReturnType<typeof directionsResponse>,
    ) => void;
    fetchMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        }),
    );
    const provider = new RoutingProvider();
    const first = provider.route(ORIGIN, DEST);
    for (let index = 0; index < 513; index++) {
      await provider.route(ORIGIN, { ...DEST, lat: -23 + index / 1000 });
    }
    const duplicate = provider.route(ORIGIN, DEST);
    expect(fetchMock).toHaveBeenCalledTimes(514);
    resolveFirst(directionsResponse());
    const [a, b] = await Promise.all([first, duplicate]);
    expect(a).toBe(b);
    expect(await provider.route(ORIGIN, DEST)).toBe(a);
    expect(fetchMock).toHaveBeenCalledTimes(514);
  });

  it('alternativas continuam abastecendo o cache da rota principal', async () => {
    const provider = new RoutingProvider();
    const alternatives = await provider.routes(ORIGIN, DEST);
    expect(await provider.route(ORIGIN, DEST)).toBe(alternatives[0]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('mantém Mapbox → OSRM → estimativa e tenta de novo depois do TTL', async () => {
    process.env.MAPBOX_TOKEN = 'sk.test-only';
    fetchMock
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce(directionsResponse());
    const provider = new RoutingProvider();
    expect((await provider.route(ORIGIN, DEST)).source).toBe('osrm');
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('api.mapbox.com/directions'),
      expect.any(Object),
    );
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('osrm.interno.example/route'),
      expect.any(Object),
    );
    now += ROUTE_TTL;
    fetchMock.mockResolvedValue({ ok: false, status: 503 });
    const fallback = await provider.route(ORIGIN, DEST);
    expect(fallback.source).toBe('straight');
    expect(fallback.liveTraffic).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    now += ROUTE_TTL;
    fetchMock.mockResolvedValue(directionsResponse());
    expect((await provider.route(ORIGIN, DEST)).source).toBe('mapbox');
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('isochrones deduplicam contornos equivalentes, expiram em 10 minutos e recuperam de falha', async () => {
    process.env.MAPBOX_TOKEN = 'sk.test-only';
    const data = { type: 'FeatureCollection', features: [] };
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(data),
    });
    const provider = new RoutingProvider();
    const [a, b] = await Promise.all([
      provider.isochrone(ORIGIN, [10, 20, 10]),
      provider.isochrone(ORIGIN, [20, 10]),
    ]);
    expect(a).toBe(b);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    now += ISO_TTL - 1;
    expect(await provider.isochrone(ORIGIN, [10, 20])).toBe(data);
    now += 1;
    fetchMock.mockResolvedValueOnce({ ok: false, status: 503 });
    expect(await provider.isochrone(ORIGIN, [10, 20])).toBeNull();
    expect(await provider.isochrone(ORIGIN, [10, 20])).toBe(data);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('isochrones respeitam o limite LRU de 128 entradas', async () => {
    process.env.MAPBOX_TOKEN = 'sk.test-only';
    fetchMock.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ features: [] }),
    });
    const provider = new RoutingProvider();
    const origin = (index: number) => ({ ...ORIGIN, lat: -23 + index / 1000 });
    for (let index = 0; index < 128; index++) {
      await provider.isochrone(origin(index));
    }
    await provider.isochrone(origin(0));
    await provider.isochrone(origin(128));
    await provider.isochrone(origin(0));
    expect(fetchMock).toHaveBeenCalledTimes(129);
    await provider.isochrone(origin(1));
    expect(fetchMock).toHaveBeenCalledTimes(130);
  });
});

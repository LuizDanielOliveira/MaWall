import { GeocodingProvider } from './geocoding-provider';

const PAULISTA_MAPBOX = {
  features: [
    {
      // GeoJSON e [longitude, latitude] — a ordem inversa da intuicao.
      geometry: { coordinates: [-46.6558, -23.5614] },
      properties: { full_address: 'Avenida Paulista, 1578, Sao Paulo' },
    },
  ],
};

const PAULISTA_NOMINATIM = [
  { lat: '-23.5610', lon: '-46.6550', display_name: 'Avenida Paulista (OSM)' },
];

function ok(body: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) } as Response;
}
function fail(status: number) {
  return { ok: false, status, json: () => Promise.resolve({}) } as Response;
}

/**
 * O geocoding do balcao vira uma CADEIA: Mapbox primeiro, Nominatim de reserva.
 *
 * A razao nao e preferencia por provedor: uma cotacao que falha porque um
 * servico caiu e pior que uma cotacao um pouco menos precisa, porque o operador
 * esta com o cliente no telefone.
 */
describe('geocoding do delivery', () => {
  const originalFetch = global.fetch;
  const originalMapbox = process.env.MAPBOX_TOKEN;

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.MAPBOX_TOKEN = originalMapbox;
  });

  function withFetch(impl: jest.Mock) {
    global.fetch = impl as unknown as typeof fetch;
    return new GeocodingProvider();
  }

  it('usa o Mapbox primeiro e nem chama o Nominatim', async () => {
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_MAPBOX));
    const provider = withFetch(fetchMock);

    await expect(provider.geocode('Avenida Paulista 1578')).resolves.toEqual({
      lat: -23.5614,
      lng: -46.6558,
      label: 'Avenida Paulista, 1578, Sao Paulo',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('api.mapbox.com');
  });

  it('cai para o Nominatim quando o Mapbox recusa', async () => {
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    // 403 e o caso real mais comum: token restrito por URL usado no servidor.
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(fail(403))
      .mockResolvedValueOnce(ok(PAULISTA_NOMINATIM));
    const provider = withFetch(fetchMock);

    await expect(provider.geocode('Avenida Paulista 1578')).resolves.toEqual({
      lat: -23.561,
      lng: -46.655,
      label: 'Avenida Paulista (OSM)',
    });

    expect(String(fetchMock.mock.calls[1][0])).toContain('nominatim');
  });

  it('vai direto ao Nominatim quando nao ha token de servidor', async () => {
    delete process.env.MAPBOX_TOKEN;
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_NOMINATIM));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('nominatim');
  });

  it('respeita NOMINATIM_URL — serve para hospedado e para self-host', async () => {
    delete process.env.MAPBOX_TOKEN;
    process.env.NOMINATIM_URL = 'https://geo.interno.mawall.app';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_NOMINATIM));
    // A URL e lida no construtor.
    global.fetch = fetchMock as unknown as typeof fetch;
    const provider = new GeocodingProvider();

    await provider.geocode('Avenida Paulista 1578');
    expect(String(fetchMock.mock.calls[0][0])).toContain('geo.interno.mawall.app');

    delete process.env.NOMINATIM_URL;
  });

  it('identifica o cliente no Nominatim — pedido anonimo e bloqueado sem aviso', async () => {
    delete process.env.MAPBOX_TOKEN;
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_NOMINATIM));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578');

    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers['User-Agent']).toMatch(/RestaurantOS/);
  });

  it('cacheia o acerto e nao repete a ida a rede', async () => {
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_MAPBOX));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578');
    await provider.geocode('avenida paulista 1578');

    // Chave normalizada: maiuscula e minuscula sao o mesmo endereco.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('nao consulta nada para texto curto demais', async () => {
    const fetchMock = jest.fn();
    const provider = withFetch(fetchMock);

    await expect(provider.geocode('av')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('devolve null quando os DOIS falham, sem lancar', async () => {
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockRejectedValue(new Error('rede fora'));
    const provider = withFetch(fetchMock);

    // A cotacao do balcao precisa degradar, nao explodir na cara do operador.
    await expect(provider.geocode('Avenida Paulista 1578')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

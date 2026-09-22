import { GeocodingProvider } from './geocoding-provider';

const PAULISTA_MAPBOX = {
  features: [
    {
      // GeoJSON e [longitude, latitude] — a ordem inversa da intuicao.
      geometry: { coordinates: [-46.6558, -23.5614] },
      properties: {
        full_address: 'Avenida Paulista, 1578, Sao Paulo',
        feature_type: 'address',
        coordinates: { accuracy: 'rooftop' },
        match_code: { street: 'matched', address_number: 'matched' },
        /*
         * O CONTEXTO E O QUE DIZ A CIDADE, e a resposta de verdade da Mapbox o
         * traz. `place` e o municipio; `locality` e a subdivisao dele (aqui,
         * Bela Vista) e existe so em algumas capitais. Os dois estao no
         * fixture de proposito: se alguem inverter a ordem de leitura, o
         * resultado vira "Bela Vista" e o caso abaixo fica vermelho.
         */
        context: {
          place: { name: 'Sao Paulo' },
          locality: { name: 'Bela Vista' },
          region: { name: 'Sao Paulo', region_code: 'SP' },
        },
      },
    },
  ],
};

const PAULISTA_NOMINATIM = [
  {
    lat: '-23.5610',
    lon: '-46.6550',
    display_name: 'Avenida Paulista (OSM)',
    // `addressdetails=1` e o que traz este bloco. Sem ele a reserva devolveria
    // um ponto sem cidade, e todo endereco viraria "incerto" na tela.
    address: { city: 'Sao Paulo', state: 'Sao Paulo' },
  },
];

function ok(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: () => Promise.resolve(body),
  } as Response;
}
function fail(status: number) {
  return { ok: false, status, json: () => Promise.resolve({}) } as Response;
}

/**
 * A URL da N-esima chamada, com TIPO.
 *
 * `jest.Mock.mock.calls` e `any[][]`, entao `calls[0][0]` e acesso nao tipado —
 * e o portao de lint da API conta cada um deles como divida. Uma leitura so,
 * tipada, serve os casos todos e ainda tira do orcamento o que ja estava la.
 */
function urlDaChamada(fetchMock: jest.Mock, indice = 0): string {
  // O primeiro argumento de `fetch` e string ou URL — nunca um objeto
  // qualquer. Declarar isso evita tanto o acesso nao tipado quanto o
  // `String(unknown)`, que vira "[object Object]" quando alguem erra.
  const chamadas = fetchMock.mock.calls as unknown as Array<
    [string | URL, unknown?]
  >;
  const alvo = chamadas[indice]?.[0];
  if (typeof alvo === 'string') return alvo;
  return alvo instanceof URL ? alvo.href : '';
}

/** Os cabecalhos da N-esima chamada, pela mesma razao. */
function cabecalhosDaChamada(
  fetchMock: jest.Mock,
  indice = 0,
): Record<string, string> {
  const chamadas = fetchMock.mock.calls as unknown as Array<
    [unknown, { headers?: Record<string, string> } | undefined]
  >;
  return chamadas[indice]?.[1]?.headers ?? {};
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
  const originalNominatim = process.env.NOMINATIM_URL;

  beforeEach(() => {
    // 29/08/2026 — a reserva passou a exigir instancia PROPRIA. Os testes que
    // exercitam a cadeia inteira declaram uma; os que provam a porta fechada
    // apagam a variavel de proposito.
    process.env.NOMINATIM_URL = 'https://geo.interno.mawall.app';
  });

  afterEach(() => {
    global.fetch = originalFetch;
    process.env.MAPBOX_TOKEN = originalMapbox;
    if (originalNominatim === undefined) delete process.env.NOMINATIM_URL;
    else process.env.NOMINATIM_URL = originalNominatim;
  });

  function withFetch(impl: jest.Mock) {
    global.fetch = impl;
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
      precisionMeters: 15,
      accuracy: 'rooftop',
      // A CIDADE VEM DO PROVEDOR, e nao do rotulo. E ela e `place`, nao
      // `locality`: ler a subdivisao daria "Bela Vista" e a comparacao por
      // nome recusaria a cidade certa.
      city: 'Sao Paulo',
      state: 'SP',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlDaChamada(fetchMock)).toContain('api.mapbox.com');
  });

  it('sem coordenada da loja NAO recorta nada — e a busca segue como era', async () => {
    /*
     * A loja sem ponto marcado nao tem caixa: mandar uma caixa inventada
     * recusaria o endereco certo. Enquanto ela nao tem coordenada, o
     * comportamento e o de antes, e quem protege e o filtro por cidade la em
     * cima (que tambem nao age sem area declarada).
     */
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_MAPBOX));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578');

    const url = urlDaChamada(fetchMock);
    expect(url).not.toContain('bbox=');
    expect(url).not.toContain('proximity=');
  });

  it('com a loja marcada, a busca vai RECORTADA — caixa e vies na mesma URL', async () => {
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_MAPBOX));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578', {
      origin: { lat: -23.5015, lng: -47.4526 },
      boxRadiusKm: 30,
    });

    const url = urlDaChamada(fetchMock);
    // A caixa e o que FILTRA no provedor; a proximidade so ordena. As duas
    // juntas porque uma sem a outra deixa metade do problema de pe.
    expect(url).toContain('bbox=');
    expect(url).toContain('proximity=-47.4526,-23.5015');
  });

  it('o recorte entra na CHAVE DE CACHE — senao uma filial le a resposta da outra', async () => {
    /*
     * O provider e singleton do Nest e o cache e um Map de instancia. Com a
     * chave sendo so pais+texto, a filial de Sorocaba e a de Campinas
     * compartilhavam "Rua das Flores" — e a segunda recebia a coordenada da
     * primeira. Enquanto a busca era nacional as duas respostas eram iguais e
     * ninguem via; recortada, a colisao vira endereco errado na entrega.
     */
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_MAPBOX));
    const provider = withFetch(fetchMock);

    await provider.geocode('Rua das Flores 100', {
      origin: { lat: -23.5015, lng: -47.4526 },
      boxRadiusKm: 30,
    });
    await provider.geocode('Rua das Flores 100', {
      origin: { lat: -22.9099, lng: -47.0626 },
      boxRadiusKm: 30,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);

    // E o mesmo recorte continua custando UMA chamada paga.
    await provider.geocode('Rua das Flores 100', {
      origin: { lat: -23.5015, lng: -47.4526 },
      boxRadiusKm: 30,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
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
      precisionMeters: 800,
      accuracy: null,
      // A reserva tambem diz a cidade. O OSM nao tem um campo so para
      // municipio: cidade grande vem em `city`, cidade pequena em `town`,
      // distrito em `village`. Ler um so deixaria metade do interior sem
      // cidade, e sem cidade todo endereco cairia em "incerto".
      city: 'Sao Paulo',
      state: 'Sao Paulo',
    });

    expect(urlDaChamada(fetchMock, 1)).toContain('geo.interno.mawall.app');
  });

  it('A TRAVA NAO VAZA PELO PLANO B: a reserva tambem vai recortada', async () => {
    /*
     * Se o recorte fosse so na Mapbox, o dia em que ela falhasse seria o dia
     * em que a busca volta a ser nacional — e em silencio, porque a resposta
     * continua vindo. `bounded=1` e o que transforma a caixa do Nominatim de
     * sugestao em limite; sem ele, `viewbox` sozinha nao recusa nada.
     */
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(fail(403))
      .mockResolvedValueOnce(ok(PAULISTA_NOMINATIM));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578', {
      origin: { lat: -23.5015, lng: -47.4526 },
      boxRadiusKm: 30,
    });

    const url = urlDaChamada(fetchMock, 1);
    expect(url).toContain('viewbox=');
    expect(url).toContain('bounded=1');
    // Sem isto a resposta nao traz cidade nenhuma.
    expect(url).toContain('addressdetails=1');
  });

  it('vai direto ao Nominatim quando nao ha token de servidor', async () => {
    delete process.env.MAPBOX_TOKEN;
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_NOMINATIM));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(urlDaChamada(fetchMock)).toContain('geo.interno.mawall.app');
  });

  it('respeita NOMINATIM_URL — serve para hospedado e para self-host', async () => {
    delete process.env.MAPBOX_TOKEN;
    process.env.NOMINATIM_URL = 'https://geo.interno.mawall.app';
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_NOMINATIM));
    global.fetch = fetchMock;
    const provider = new GeocodingProvider();

    await provider.geocode('Avenida Paulista 1578');
    expect(urlDaChamada(fetchMock)).toContain('geo.interno.mawall.app');
  });

  /*
   * O ENDERECO DO CLIENTE NAO SAI PARA UM SERVIDOR PUBLICO — 29/08/2026.
   *
   * Estado medido no mesmo dia: `NOMINATIM_URL` NAO configurada em producao.
   * Com o padrao antigo (`?? 'https://nominatim.openstreetmap.org'`), toda
   * cotacao em que o Mapbox falhava — o endereco dificil, o cliente novo —
   * mandava rua, numero, bairro e cidade na QUERY STRING para um terceiro sem
   * contrato. A resposta vinha certa, entao nao havia sintoma nenhum.
   *
   * A assercao central le a URL de CADA chamada e proibe o host, em vez de
   * contar chamadas: contar passaria verde no dia em que alguem trocasse o
   * padrao por outro servidor publico qualquer.
   */
  it('nao manda o endereco do cliente ao OSM publico sem instancia propria', async () => {
    delete process.env.NOMINATIM_URL;
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    const fetchMock = jest.fn().mockResolvedValue(fail(403));
    const provider = withFetch(fetchMock);

    await expect(
      provider.geocode('Rua das Flores 210 apto 42 Sao Paulo'),
    ).resolves.toBeNull();

    for (const call of fetchMock.mock.calls) {
      expect(String(call[0])).not.toContain('openstreetmap.org');
    }
    // So a ida ao Mapbox aconteceu: a reserva nem foi tentada.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sem Mapbox e sem instancia propria, degrada em vez de vazar', async () => {
    delete process.env.NOMINATIM_URL;
    delete process.env.MAPBOX_TOKEN;
    const fetchMock = jest.fn();
    const provider = withFetch(fetchMock);

    // Nenhum provedor disponivel: a cotacao perde a coordenada, e e o certo.
    await expect(provider.geocode('Avenida Paulista 1578')).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('identifica o cliente no Nominatim — pedido anonimo e bloqueado sem aviso', async () => {
    delete process.env.MAPBOX_TOKEN;
    const fetchMock = jest.fn().mockResolvedValue(ok(PAULISTA_NOMINATIM));
    const provider = withFetch(fetchMock);

    await provider.geocode('Avenida Paulista 1578');

    const headers = cabecalhosDaChamada(fetchMock);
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

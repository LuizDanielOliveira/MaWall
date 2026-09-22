import {
  AddressSearchService,
  extractNumber,
  extractPostalCode,
} from './address-search.service';
import { resetPostalCodeCache } from '../public-store/brazilian-address';

/**
 * O BUG QUE ESTE ARQUIVO GUARDA.
 *
 * A busca de endereço do balcão não levava a loja como referência. "Rua das
 * Flores 100" — como um brasileiro fala o endereço da própria rua — voltava
 * como a rua homônima em Tocantins, a 1.263 km, e o pedido morria em "fora do
 * raio de entrega". O sintoma era invisível no código: a chamada tinha sucesso,
 * o provedor respondeu 200, e o número errado seguiu adiante sozinho.
 *
 * Os testes abaixo fixam o que impede a volta disso: a pergunta que sai daqui
 * carrega `proximity`, pede mais de um candidato, e nunca inventa uma resposta
 * quando o provedor não achou nada.
 */

const ORIGIN = { lat: -23.5613, lng: -46.6565 };

function feature(overrides: Record<string, unknown> = {}) {
  return {
    geometry: { coordinates: [-46.6565, -23.5613] },
    properties: {
      mapbox_id: 'addr-1',
      feature_type: 'address',
      name: 'Rua Augusta 900',
      full_address: 'Rua Augusta 900, São Paulo - São Paulo, 01305, Brasil',
      coordinates: { accuracy: 'rooftop' },
      match_code: { street: 'matched', address_number: 'matched' },
      context: {
        address: { street_name: 'Rua Augusta', address_number: '900' },
        place: { name: 'São Paulo' },
        region: { region_code: 'SP' },
      },
      ...overrides,
    },
  };
}

function ok(body: unknown) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as unknown as Response;
}

describe('AddressSearchService', () => {
  const originalToken = process.env.MAPBOX_TOKEN;
  let service: AddressSearchService;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    process.env.MAPBOX_TOKEN = 'sk.servidor';
    service = new AddressSearchService();
    fetchMock = jest.fn().mockResolvedValue(ok({ features: [feature()] }));
    global.fetch = fetchMock;
    resetPostalCodeCache();
  });

  afterEach(() => {
    process.env.MAPBOX_TOKEN = originalToken;
    jest.restoreAllMocks();
  });

  it('leva a loja como referencia de proximidade', async () => {
    await service.search('Rua das Flores 100', ORIGIN);

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    // A ordem é lng,lat — invertê-la põe a referência no meio do oceano e a
    // Mapbox volta a ordenar como se não houvesse loja nenhuma.
    expect(url.searchParams.get('proximity')).toBe('-46.6565,-23.5613');
    expect(url.searchParams.get('country')).toBe('br');
  });

  it('pede varios candidatos em vez de um palpite', async () => {
    await service.search('Rua Augusta', ORIGIN);

    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(Number(url.searchParams.get('limit'))).toBeGreaterThan(1);
  });

  it('devolve lista vazia quando o provedor nao acha nada', async () => {
    fetchMock.mockResolvedValue(ok({ features: [] }));

    // Antes, um texto sem sentido virava uma cidade a 75 km porque o caminho
    // antigo aceitava qualquer primeiro resultado. Vazio é a resposta honesta.
    await expect(
      service.search('zzzqqq nao existe 999', ORIGIN),
    ).resolves.toEqual([]);
  });

  it('nao chama o provedor com consulta curta demais para significar algo', async () => {
    await expect(service.search('ru', ORIGIN)).resolves.toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('trata CEP como CEP: ViaCEP para a estrutura, Mapbox so para o ponto', async () => {
    fetchMock.mockImplementation((input: unknown) => {
      const url = String(input);
      if (url.includes('viacep')) {
        return Promise.resolve(
          ok({
            cep: '01310-100',
            logradouro: 'Avenida Paulista',
            bairro: 'Bela Vista',
            localidade: 'São Paulo',
            uf: 'SP',
          }),
        );
      }
      return Promise.resolve(ok({ features: [feature()] }));
    });

    const [candidate] = await service.search('01310-100', ORIGIN);

    expect(candidate.city).toBe('São Paulo');
    expect(candidate.state).toBe('SP');
    // A entrada estruturada existe para a Mapbox não re-adivinhar cidade e UF
    // que o ViaCEP já afirmou — no Brasil, rua homônima em outro município é a
    // regra, não a exceção.
    const geocodeCall = fetchMock.mock.calls
      .map((call) => String(call[0]))
      .find((url) => url.includes('api.mapbox.com'));
    expect(new URL(geocodeCall as string).searchParams.get('place')).toBe(
      'São Paulo',
    );
  });

  it('keeps street and number separate in candidate metadata', async () => {
    const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
    expect(candidate).toMatchObject({
      street: 'Rua Augusta',
      houseNumber: '900',
      accuracy: 'rooftop',
      numberMatched: true,
    });
  });

  it.each(['interpolated', 'parcel'])(
    '%s stays approximate even with matched number',
    async (accuracy) => {
      fetchMock.mockResolvedValue(
        ok({ features: [feature({ coordinates: { accuracy } })] }),
      );
      const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
      expect(candidate.precisionMeters).toBeGreaterThan(120);
    },
  );

  it('refining an address never duplicates the old house number into the street', async () => {
    const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
    await service.refineWithNumber(candidate, '1200');
    const calls = fetchMock.mock.calls as Array<[URL]>;
    const url = new URL(String(calls[1][0]));
    expect(url.searchParams.get('street')).toBe('Rua Augusta');
    expect(url.searchParams.get('address_number')).toBe('1200');
    expect(url.searchParams.get('autocomplete')).toBe('false');
    expect(url.searchParams.has('address_line1')).toBe(false);
  });

  it('CEP plus an unpunctuated known street preserves its following house number', async () => {
    const requests: URL[] = [];
    fetchMock.mockImplementation((input: string | URL) => {
      const url = new URL(input);
      requests.push(url);
      return Promise.resolve(
        ok(
          url.hostname === 'viacep.com.br'
            ? {
                cep: '01310-100',
                logradouro: 'Avenida Paulista',
                bairro: 'Bela Vista',
                localidade: 'São Paulo',
                uf: 'SP',
              }
            : { features: [feature()] },
        ),
      );
    });
    const [candidate] = await service.search(
      'Avenida Paulista 1578, São Paulo/SP, 01310-100',
      ORIGIN,
    );
    expect(candidate.houseNumber).toBe('1578');
    expect(candidate.fullLabel).toContain('1578');
    expect(
      requests
        .find((url) => url.hostname === 'api.mapbox.com')
        ?.searchParams.get('address_number'),
    ).toBe('1578');
  });

  it('rejects coordinates outside valid ranges', async () => {
    const invalid = feature();
    invalid.geometry.coordinates = [-47, 91];
    fetchMock.mockResolvedValue(ok({ features: [invalid] }));
    await expect(service.search('Rua Augusta 900', ORIGIN)).resolves.toEqual(
      [],
    );
  });

  it('funciona sem coordenada da filial, apenas sem o vies', async () => {
    const candidates = await service.search('Rua Augusta 900', null);

    expect(candidates).toHaveLength(1);
    const url = new URL(String(fetchMock.mock.calls[0][0]));
    expect(url.searchParams.has('proximity')).toBe(false);
  });

  describe('precisao declarada', () => {
    it('confia num telhado com rua e numero batendo', async () => {
      const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
      expect(candidate.precisionMeters).toBe(15);
    });

    it('rebaixa quando a rua encontrada nao e a pedida', async () => {
      fetchMock.mockResolvedValue(
        ok({
          features: [
            feature({
              match_code: { street: 'unmatched', address_number: 'matched' },
            }),
          ],
        }),
      );

      const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
      expect(candidate.precisionMeters).toBe(800);
    });

    it('rebaixa para a quadra quando so o numero nao bate', async () => {
      fetchMock.mockResolvedValue(
        ok({
          features: [
            feature({
              match_code: { street: 'matched', address_number: 'unmatched' },
            }),
          ],
        }),
      );

      const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
      expect(candidate.precisionMeters).toBe(150);
    });

    it('baixa confiança exige revisão mesmo com rua e número correspondentes', async () => {
      fetchMock.mockResolvedValue(
        ok({
          features: [
            feature({
              match_code: {
                street: 'matched',
                address_number: 'matched',
                confidence: 'low',
              },
            }),
          ],
        }),
      );

      const [candidate] = await service.search('Rua Augusta 900', ORIGIN);
      expect(candidate.precisionMeters).toBe(800);
    });
  });
});

/**
 * O QUE QUEBROU EM PRODUCAO.
 *
 * Os dois tokens da Mapbox sao OPCIONAIS no `env.schema` — a instalacao de
 * producao subiu sem eles. O geocoder ANTIGO degradava para o Nominatim; a
 * busca nova nasceu so-Mapbox e passou a devolver lista vazia para tudo, o que
 * na tela virou "Nada encontrado. Revise rua e numero" para endereco valido.
 *
 * Pior: o endereco do relato tinha o CEP na propria frase, e o ViaCEP (gratuito,
 * sem token) resolve ele perfeitamente — inclusive corrigindo o nome da rua, que
 * estava digitado errado. O dado mais confiavel da linha estava sendo ignorado
 * porque a busca so tratava a frase INTEIRA como CEP.
 */
/**
 * A RESERVA SO EXISTE COM INSTANCIA PROPRIA (18/09/2026).
 *
 * Ate esta data, `NOMINATIM_URL` ausente apontava para
 * `https://nominatim.openstreetmap.org` — e este servico roda a cada TECLA
 * que o operador digita no balcao. O endereco residencial de um cliente
 * identificavel saia para um servidor de terceiro, sem contrato e sem base
 * legal declarada. O arquivo irmao (`geocoding-provider.ts`) ja fechava essa
 * porta desde 29/08; este ficou para tras.
 *
 * Por isso os dois casos de degradacao passam a DECLARAR a instancia propria:
 * eles provam a reserva, e a reserva agora exige a variavel. O terceiro caso,
 * novo, prova a porta fechada — e e ele que faz o vazamento nao voltar.
 */
const NOMINATIM_PROPRIO = 'https://nominatim.interno.mawall';

describe('degradacao sem token pago', () => {
  const originalToken = process.env.MAPBOX_TOKEN;
  const originalNominatim = process.env.NOMINATIM_URL;

  beforeEach(() => {
    delete process.env.MAPBOX_TOKEN;
    process.env.NOMINATIM_URL = NOMINATIM_PROPRIO;
    resetPostalCodeCache();
  });

  afterEach(() => {
    if (originalToken) process.env.MAPBOX_TOKEN = originalToken;
    if (originalNominatim) process.env.NOMINATIM_URL = originalNominatim;
    else delete process.env.NOMINATIM_URL;
    jest.restoreAllMocks();
  });

  it('resolve pelo CEP embutido na frase, sem nenhuma chamada a Mapbox', async () => {
    const calls: string[] = [];
    global.fetch = jest.fn(async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.includes('viacep')) {
        return ok({
          cep: '11330-703',
          logradouro: 'Rua Caiamoré',
          bairro: 'Vila Margarida',
          localidade: 'São Vicente',
          uf: 'SP',
        });
      }
      // Nominatim estruturado nao acha a via; a area acha.
      if (url.includes('street=')) return ok([]);
      return ok([
        { lat: '-23.9673', lon: '-46.4018', display_name: 'Vila Margarida' },
      ]);
    });

    const service = new AddressSearchService();
    const [candidate] = await service.search(
      'R. Caimaioré, 160 - Vila Margarida, São Vicente - SP, 11330-703',
      { lat: -23.96, lng: -46.39 },
    );

    expect(candidate).toBeDefined();
    // O nome vem do ViaCEP, nao do que foi digitado: a rua e "Caiamoré".
    expect(candidate.label).toBe('Rua Caiamoré');
    expect(candidate.city).toBe('São Vicente');
    // Coordenada de AREA: nao e a porta, e a precisao declarada diz isso para a
    // tela pedir o pino em vez de fingir exatidao.
    expect(candidate.precisionMeters).toBeGreaterThanOrEqual(800);
    expect(calls.some((url) => url.includes('api.mapbox.com'))).toBe(false);
  });

  it('cai no Nominatim em texto livre em vez de devolver lista vazia', () => {
    /*
     * As chamadas sao capturadas TIPADAS por closure, e nao lidas de
     * `mock.calls` — que devolve `any` e faz cada acesso do teste consumir o
     * orcamento de lint compartilhado da API.
     */
    const chamadas: string[] = [];
    global.fetch = jest.fn((input: unknown) => {
      chamadas.push(String(input));
      return Promise.resolve(
        ok([
          {
            lat: '-23.55',
            lon: '-46.63',
            display_name: 'Avenida Paulista, São Paulo',
          },
        ]),
      );
    });

    const service = new AddressSearchService();
    return service
      .search('Avenida Paulista', { lat: -23.56, lng: -46.65 })
      .then((candidates) => {
        expect(candidates).toHaveLength(1);
        expect(candidates[0].fullLabel).toContain('Paulista');
        // E ela foi a instancia PROPRIA, nunca o servidor publico do OSM.
        expect(chamadas.length).toBeGreaterThan(0);
        expect(chamadas.every((url) => url.startsWith(NOMINATIM_PROPRIO))).toBe(
          true,
        );
      });
  });

  it('SEM instancia propria o endereco nao sai: zero chamadas, lista vazia', async () => {
    delete process.env.NOMINATIM_URL;
    const chamadas: string[] = [];
    global.fetch = jest.fn((input: unknown) => {
      chamadas.push(String(input));
      return Promise.resolve(
        ok([
          {
            lat: '-23.55',
            lon: '-46.63',
            display_name: 'nao devia chegar aqui',
          },
        ]),
      );
    });

    const service = new AddressSearchService();
    const candidates = await service.search('Avenida Paulista', {
      lat: -23.56,
      lng: -46.65,
    });

    /*
     * A PORTA FECHADA, e nao uma excecao: o chamador ja trata "nao achei" —
     * e o caso normal dele. Uma excecao nova viraria erro na tela do operador
     * para dizer "a reserva esta desligada", que nao e problema dele.
     *
     * Fechar custa uma segunda chance de achar o endereco, e so isso: o plano
     * B so entra quando o Mapbox JA falhou. Quem perde essa chance ve a tela
     * dizer que nao achou, o que e recuperavel. Um vazamento nao e.
     */
    expect(candidates).toEqual([]);
    expect(chamadas).toEqual([]);
  });
});

describe('recorte de CEP e numero na frase', () => {
  it('acha o CEP no fim da linha colada pelo operador', () => {
    expect(
      extractPostalCode(
        'R. Caimaioré, 160 - Vila Margarida, São Vicente - SP, 11330-703',
      ),
    ).toBe('11330703');
    expect(
      extractNumber('R. Caimaioré, 160 - Vila Margarida, SP, 11330-703'),
    ).toBe('160');
  });

  it('nao confunde telefone com CEP', () => {
    // 11 digitos seguidos nao sao um CEP; sem a fronteira, o recorte pegaria
    // oito digitos do meio de um telefone e buscaria um endereco inexistente.
    expect(extractPostalCode('ligar 11987654321')).toBeNull();
  });

  it('preserves a house-number suffix instead of losing the number', () => {
    expect(extractNumber('Rua da Prova, 123B, Sorocaba/SP, 18013-280')).toBe(
      '123B',
    );
    expect(extractNumber('Rua 25 de Março, São Paulo/SP, 01021-200')).toBe('');
  });

  it('sem CEP devolve null e o fluxo segue para texto livre', () => {
    expect(extractPostalCode('Avenida Paulista 1000')).toBeNull();
  });
});

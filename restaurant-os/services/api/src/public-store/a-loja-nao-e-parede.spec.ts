import { GeocodePrecisionSource } from '@prisma/client';
import { mapboxHouseNumber } from '../delivery/mapbox-address-precision';
import { PublicGeocodingService } from './public-geocoding.service';

/**
 * A LOJA NAO E PAREDE — o endereco que a Mapbox nao conhece ainda vende.
 *
 * 19/09/2026, producao. O dono foi testar o codigo da porta e nao conseguiu
 * passar do endereco: `POST /api/public/v1/s/canalle/quote` devolvia 503 em
 * TODA tentativa, oito seguidas no console. A conta da Mapbox estava saudavel
 * e o token valido — 70 consultas no periodo contra um teto de 100 mil.
 *
 * A CAUSA. `forward` perguntava com `types=address`: so casa, com numero.
 * Quando a Mapbox nao tem aquela casa — e no Brasil ela frequentemente nao
 * tem, em rua nova e em bairro que cresceu depois do levantamento — ela nao
 * devolve uma resposta pior, devolve `features: []`. Dali em diante nao havia
 * plano B: sem coordenada, `pickCoordinate` devolve nulo, a cotacao lanca
 * `DELIVERY_LOCATION_UNAVAILABLE`, e a tela manda "tente calcular novamente"
 * contra um resultado que nunca ia mudar.
 *
 * O AGRAVANTE, e a razao de este arquivo existir: esta classe decide se a loja
 * consegue receber pedido, e nao tinha UM teste. A unica linha que sabia o
 * porque saia em `logger.debug`, que producao nao emite — o diagnostico virou
 * adivinhacao enquanto a loja perdia venda.
 *
 * A REGRA QUE ESTES CASOS PRENDEM: quando a pergunta precisa volta vazia, o
 * sistema faz uma pergunta MAIS LARGA e aceita o quarteirao — rotulado pelo
 * que ele e, nunca disfarcado de porta. E nunca aceita a cidade: entre nao
 * saber e afirmar um numero errado sobre dinheiro, esta base escolhe nao
 * saber.
 */

type AnyRecord = Record<string, any>;

const CEP = '18013280';
const NUMERO = '412';

/** O que o ViaCEP devolve para este CEP — estrutura, nunca coordenada. */
const VIA_CEP = {
  cep: '18013-280',
  logradouro: 'Rua Souza Pereira',
  bairro: 'Centro',
  localidade: 'Sorocaba',
  uf: 'SP',
};

const CASA = {
  features: [
    {
      properties: {
        coordinates: {
          latitude: -23.5015,
          longitude: -47.4581,
          accuracy: 'rooftop',
        },
        feature_type: 'address',
        match_code: {
          confidence: 'exact',
          street: 'matched',
          address_number: 'matched',
        },
      },
    },
  ],
};

const QUARTEIRAO = {
  features: [
    {
      properties: {
        coordinates: {
          latitude: -23.502,
          longitude: -47.459,
          accuracy: 'street',
        },
        match_code: { confidence: 'low' },
      },
    },
  ],
};

const VAZIO = { features: [] };

/**
 * Bancada que responde pela URL, como a rede responde — e que GUARDA as
 * perguntas feitas a Mapbox, porque metade do contrato aqui e sobre QUANTAS
 * perguntas saem e com que recorte.
 */
function bancada(
  respostasMapbox: AnyRecord[],
  { basesDeCep = 'no-ar' }: { basesDeCep?: 'no-ar' | 'fora-do-ar' } = {},
) {
  const perguntas: URL[] = [];
  let indice = 0;
  const fetchFake = jest.fn((entrada: URL | string) => {
    const url = typeof entrada === 'string' ? new URL(entrada) : entrada;
    if (
      url.hostname === 'viacep.com.br' ||
      url.hostname === 'brasilapi.com.br'
    ) {
      if (basesDeCep === 'fora-do-ar')
        return Promise.reject(new TypeError('fetch failed: connection reset'));
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(VIA_CEP),
      });
    }
    perguntas.push(url);
    const corpo = respostasMapbox[indice] ?? VAZIO;
    indice += 1;
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(corpo),
    });
  });
  const config: AnyRecord = { get: jest.fn(() => 'token-de-servidor') };
  const service = new PublicGeocodingService(config as never);
  return { service, perguntas, fetchFake };
}

const comRede = async <T>(fetchFake: jest.Mock, corpo: () => Promise<T>) => {
  const original = global.fetch;
  global.fetch = fetchFake as never;
  try {
    return await corpo();
  } finally {
    global.fetch = original;
  }
};

describe('a loja nao e parede quando a Mapbox nao conhece a casa', () => {
  it('a casa sem cadastro ainda vira coordenada — pelo quarteirao', async () => {
    const b = bancada([VAZIO, QUARTEIRAO]);

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: NUMERO,
        pin: null,
        gps: null,
      }),
    );

    // ISTO era nulo antes do conserto, e nulo aqui e a loja fechada.
    expect(resolvido.coordinate).not.toBeNull();
    expect(resolvido.coordinate?.latitude).toBe(-23.502);
    /*
     * E o ponto volta DIZENDO O QUE E. `street` com confianca `low` vira piso
     * de 800 m, e 800 m nao acha porta nenhuma — entao a fonte e o centro do
     * CEP, que serve para calcular a taxa e manda a tela pedir o pino.
     */
    expect(resolvido.coordinate?.source).toBe(
      GeocodePrecisionSource.CEP_CENTROID,
    );
    expect(resolvido.coordinate?.meters).toBeGreaterThan(120);
  });

  it('a segunda pergunta NUNCA aceita cidade nem estado', async () => {
    const b = bancada([VAZIO, QUARTEIRAO]);

    await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: NUMERO,
        pin: null,
        gps: null,
      }),
    );

    expect(b.perguntas).toHaveLength(2);
    const larga = b.perguntas[1].searchParams.get('types') ?? '';
    /*
     * `place` responderia "Sorocaba" — o centro da cidade, a quilometros da
     * casa — e viraria uma taxa cobrada de um ponto onde ninguem mora. Entre
     * nao saber e afirmar um numero errado sobre dinheiro, nao saber.
     */
    expect(larga).not.toContain('place');
    expect(larga).not.toContain('region');
    expect(larga).toContain('postcode');
  });

  it('quando a casa EXISTE, nao se gasta uma segunda chamada', async () => {
    const b = bancada([CASA]);

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: NUMERO,
        pin: null,
        gps: null,
      }),
    );

    // Uma pergunta so: a largura e plano B, nao rotina. Cada chamada e paga.
    expect(b.perguntas).toHaveLength(1);
    expect(b.perguntas[0].searchParams.get('types')).toBe('address');
    expect(b.perguntas[0].searchParams.get('street')).toBe(VIA_CEP.logradouro);
    expect(b.perguntas[0].searchParams.get('address_number')).toBe(NUMERO);
    expect(b.perguntas[0].searchParams.get('autocomplete')).toBe('false');
    expect(b.perguntas[0].searchParams.has('address_line1')).toBe(false);
    expect(resolvido.coordinate?.source).toBe(GeocodePrecisionSource.GEOCODE);
    expect(resolvido.coordinate?.meters).toBe(15);
  });

  it('as duas vazias continuam devolvendo NAO SEI, sem inventar ponto', async () => {
    const b = bancada([VAZIO, VAZIO]);

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: NUMERO,
        pin: null,
        gps: null,
      }),
    );

    // A recusa honesta sobrevive ao conserto: o que mudou foi existir um plano
    // B, e nao a base passar a chutar coordenada.
    expect(b.perguntas).toHaveLength(2);
    expect(resolvido.coordinate).toBeNull();
    // E o endereco do CEP continua chegando na tela: o cliente ve a rua certa
    // preenchida mesmo quando o ponto no mapa nao existe.
    expect(resolvido.address?.city).toBe('Sorocaba');
  });

  /*
   * 28/09/2026, producao: "Endereco sem numero" marcado, CEP valido, e a
   * cotacao respondia 503 em toda tentativa. A loja manda o numero como "S/N";
   * as duas perguntas levavam `address_number=S/N`, que nao casa casa nenhuma,
   * e sem coordenada a tela dizia "Nao conseguimos localizar esse endereco".
   */
  it('sem numero (S/N): nenhuma pergunta de casa, a rua sem address_number, e o ponto volta como quarteirao', async () => {
    const b = bancada([QUARTEIRAO]);

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: 'S/N',
        pin: null,
        gps: null,
      }),
    );

    // Uma pergunta so, ja a larga: a de casa seria paga e voltaria vazia.
    expect(b.perguntas).toHaveLength(1);
    expect(b.perguntas[0].searchParams.get('types')).toBe(
      'address,street,postcode',
    );
    expect(b.perguntas[0].searchParams.has('address_number')).toBe(false);
    expect(b.perguntas[0].searchParams.get('street')).toBe(VIA_CEP.logradouro);
    expect(resolvido.coordinate).not.toBeNull();
    expect(resolvido.coordinate?.latitude).toBe(-23.502);
    // Sem porta, nunca rotulado como porta: a tela pede o pino.
    expect(resolvido.coordinate?.meters).toBeGreaterThan(120);
  });

  it('sem numero e a Mapbox achando uma casa na rua: a casa nao vira a porta do cliente', async () => {
    const b = bancada([CASA]);

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: 's/n',
        pin: null,
        gps: null,
      }),
    );

    expect(b.perguntas).toHaveLength(1);
    expect(b.perguntas[0].searchParams.has('address_number')).toBe(false);
    // `rooftop` exato seria 15 m; sem numero pedido, o piso e o da rua.
    expect(resolvido.coordinate?.meters).toBeGreaterThanOrEqual(150);
  });

  it('as grafias de "sem numero" nao viram numero de casa; numero de verdade passa intacto', () => {
    for (const semNumero of [
      'S/N',
      's/n',
      'SN',
      's/nº',
      'S/N°',
      'S N',
      'sem número',
      'Sem numero',
      '',
      '   ',
    ])
      expect(mapboxHouseNumber(semNumero)).toBeNull();
    expect(mapboxHouseNumber(' 412 ')).toBe('412');
    expect(mapboxHouseNumber('12A')).toBe('12A');
    expect(mapboxHouseNumber('Snt 3')).toBe('Snt 3');
  });

  /*
   * 28/09/2026: com as bases de CEP fora do ar, a cotacao parava antes do
   * geocoder e a loja respondia 503 para todo endereco valido. A Mapbox tambem
   * conhece o CEP.
   */
  it('bases de CEP fora do ar: a Mapbox pelo CEP da o ponto (centro do CEP) e a cidade', async () => {
    const PELO_CEP = {
      features: [
        {
          properties: {
            coordinates: {
              latitude: -24.01,
              longitude: -46.45,
              accuracy: 'street',
            },
            feature_type: 'street',
            match_code: { confidence: 'medium' },
            context: {
              street: { name: 'Rua Ildefonso Galeano' },
              neighborhood: { name: 'Tupiry' },
              postcode: { name: '11719-100' },
              place: { name: 'Praia Grande' },
              region: { name: 'São Paulo', region_code: 'SP' },
            },
          },
        },
      ],
    };
    const b = bancada([PELO_CEP], { basesDeCep: 'fora-do-ar' });

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: '11719-100',
        number: '293',
        pin: null,
        gps: null,
      }),
    );

    expect(resolvido.postalCodeStatus).toBe('unavailable');
    expect(b.perguntas).toHaveLength(1);
    expect(b.perguntas[0].searchParams.get('postcode')).toBe('11719100');
    expect(b.perguntas[0].searchParams.get('address_number')).toBe('293');
    expect(b.perguntas[0].searchParams.has('place')).toBe(false);
    expect(resolvido.coordinate?.latitude).toBe(-24.01);
    // Sem base de CEP, nunca passa de centro do CEP: a tela pede o pino.
    expect(resolvido.coordinate?.source).toBe(
      GeocodePrecisionSource.CEP_CENTROID,
    );
    expect(resolvido.coordinate?.meters).toBeGreaterThanOrEqual(800);
    expect(resolvido.address).toEqual({
      postalCode: '11719100',
      street: 'Rua Ildefonso Galeano',
      district: 'Tupiry',
      city: 'Praia Grande',
      state: 'SP',
    });
  });

  it('bases de CEP fora do ar e a Mapbox devolvendo OUTRO CEP: nao aceita o ponto', async () => {
    const OUTRO = {
      features: [
        {
          properties: {
            coordinates: {
              latitude: -23.9,
              longitude: -46.3,
              accuracy: 'street',
            },
            feature_type: 'street',
            context: {
              postcode: { name: '11700-000' },
              place: { name: 'Praia Grande' },
              region: { region_code: 'SP' },
            },
          },
        },
      ],
    };
    const b = bancada([OUTRO], { basesDeCep: 'fora-do-ar' });

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: '11719-100',
        number: '293',
        pin: null,
        gps: null,
      }),
    );

    expect(resolvido.coordinate).toBeNull();
    expect(resolvido.address).toBeNull();
  });

  it('o pino confirmado preserva a porta e dispensa geocoding pago', async () => {
    const b = bancada([VAZIO, QUARTEIRAO]);

    const resolvido = await comRede(b.fetchFake, () =>
      b.service.resolve({
        postalCode: CEP,
        number: NUMERO,
        pin: { latitude: -23.5009, longitude: -47.4577 },
        gps: null,
      }),
    );

    // Um humano olhou o mapa e disse "a porta e aqui". Nada supera isso — e e
    // exatamente esta saida que a tela oferece quando o ponto vem grosseiro.
    expect(resolvido.coordinate?.source).toBe(
      GeocodePrecisionSource.PIN_CONFIRMED,
    );
    expect(resolvido.coordinate?.latitude).toBe(-23.5009);
    expect(b.perguntas).toHaveLength(0);
  });
});

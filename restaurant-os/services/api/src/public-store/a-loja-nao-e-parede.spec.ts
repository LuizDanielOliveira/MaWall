import { GeocodePrecisionSource } from '@prisma/client';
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
function bancada(respostasMapbox: AnyRecord[]) {
  const perguntas: URL[] = [];
  let indice = 0;
  const fetchFake = jest.fn((entrada: URL | string) => {
    const url = typeof entrada === 'string' ? new URL(entrada) : entrada;
    if (url.hostname === 'viacep.com.br') {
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

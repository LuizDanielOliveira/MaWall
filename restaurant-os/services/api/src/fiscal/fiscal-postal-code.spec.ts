import { resetPostalCodeCache } from '../public-store/brazilian-address';
import {
  findIbgeMunicipalityCode,
  lookupFiscalPostalCode,
  resetIbgeMunicipalityCache,
} from './fiscal-postal-code';

type Route = (url: string) => { status: number; body?: unknown } | Error;

/** Transporte falso: responde por URL e anota cada chamada. */
function fakeFetch(route: Route) {
  const calls: string[] = [];
  const fetchImpl = ((input: string | URL | Request) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    calls.push(url);
    const answer = route(url);
    if (answer instanceof Error) return Promise.reject(answer);
    return Promise.resolve({
      ok: answer.status >= 200 && answer.status < 300,
      status: answer.status,
      json: () => Promise.resolve(answer.body),
    } as Response);
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const PAULISTA_VIACEP = {
  cep: '01310-100',
  logradouro: 'Avenida Paulista',
  bairro: 'Bela Vista',
  localidade: 'São Paulo',
  uf: 'SP',
  ibge: '3550308',
};

describe('o CEP do emitente com o codigo IBGE do municipio', () => {
  beforeEach(() => {
    resetPostalCodeCache();
    resetIbgeMunicipalityCache();
  });

  it('o ViaCEP ja traz o IBGE: uma chamada so', async () => {
    const { fetchImpl, calls } = fakeFetch((url) =>
      url.includes('viacep')
        ? { status: 200, body: PAULISTA_VIACEP }
        : new Error('nao devia chamar'),
    );
    await expect(
      lookupFiscalPostalCode('01310-100', fetchImpl),
    ).resolves.toEqual({
      status: 'found',
      address: {
        postalCode: '01310100',
        street: 'Avenida Paulista',
        district: 'Bela Vista',
        cityName: 'São Paulo',
        state: 'SP',
        cityIbgeCode: '3550308',
      },
    });
    expect(calls).toEqual(['https://viacep.com.br/ws/01310100/json/']);
  });

  it('veio da BrasilAPI (sem IBGE): acha o municipio pelo nome na lista do IBGE', async () => {
    const { fetchImpl, calls } = fakeFetch((url) => {
      if (url.includes('viacep')) return new Error('ECONNRESET');
      if (url.includes('brasilapi'))
        return {
          status: 200,
          body: {
            cep: '20040002',
            street: 'Rua da Assembleia',
            neighborhood: 'Centro',
            city: 'Rio de Janeiro',
            state: 'RJ',
          },
        };
      return {
        status: 200,
        body: [
          { id: 3303302, nome: 'Niterói' },
          { id: 3304557, nome: 'Rio de Janeiro' },
          // Codigo de outra UF numa lista errada nunca vira resposta.
          { id: 3550308, nome: 'Sao Paulo' },
        ],
      };
    });
    const found = await lookupFiscalPostalCode('20040-002', fetchImpl);
    expect(found).toEqual({
      status: 'found',
      address: {
        postalCode: '20040002',
        street: 'Rua da Assembleia',
        district: 'Centro',
        cityName: 'Rio de Janeiro',
        state: 'RJ',
        cityIbgeCode: '3304557',
      },
    });
    expect(calls[2]).toBe(
      'https://servicodados.ibge.gov.br/api/v1/localidades/estados/RJ/municipios',
    );
    // A lista da UF fica guardada: o segundo municipio do RJ nao chama de novo.
    await expect(
      findIbgeMunicipalityCode('RJ', 'niteroi', fetchImpl),
    ).resolves.toBe('3303302');
    expect(calls).toHaveLength(3);
    await expect(
      findIbgeMunicipalityCode('RJ', 'Sao Paulo', fetchImpl),
    ).resolves.toBeNull();
  });

  it('sem IBGE em lugar nenhum, devolve o endereco com o codigo nulo, sem inventar', async () => {
    const { fetchImpl } = fakeFetch((url) => {
      if (url.includes('viacep'))
        return { status: 200, body: { ...PAULISTA_VIACEP, ibge: '' } };
      return { status: 503 };
    });
    const found = await lookupFiscalPostalCode('01310100', fetchImpl);
    expect(found).toMatchObject({ status: 'found' });
    expect(found.status === 'found' && found.address.cityIbgeCode).toBeNull();
  });

  it('separa CEP invalido, inexistente e base fora do ar', async () => {
    const naoChama = fakeFetch(() => new Error('nao devia chamar'));
    await expect(
      lookupFiscalPostalCode('0131010', naoChama.fetchImpl),
    ).resolves.toEqual({ status: 'invalid' });
    expect(naoChama.calls).toEqual([]);

    const inexistente = fakeFetch((url) =>
      url.includes('viacep')
        ? { status: 200, body: { erro: true } }
        : { status: 404 },
    );
    await expect(
      lookupFiscalPostalCode('99999999', inexistente.fetchImpl),
    ).resolves.toEqual({ status: 'not_found' });

    const foraDoAr = fakeFetch(() => new Error('ETIMEDOUT'));
    await expect(
      lookupFiscalPostalCode('01310100', foraDoAr.fetchImpl),
    ).resolves.toEqual({ status: 'unavailable' });
  });
});

import {
  composeAddressLine,
  formatPostalCode,
  lookupPostalCode,
  lookupPostalCodeDetailed,
  normalizePostalCode,
  resetPostalCodeCache,
} from './brazilian-address';

function jsonResponse(body: unknown, ok = true, status = ok ? 200 : 500) {
  return {
    ok,
    status,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

/** As chamadas feitas a uma base, pelo host. */
const callsTo = (fetchImpl: jest.Mock, host: string) =>
  fetchImpl.mock.calls.filter(([url]) => String(url).includes(host)).length;

const PAULISTA = {
  cep: '01310-100',
  logradouro: 'Avenida Paulista',
  bairro: 'Bela Vista',
  localidade: 'São Paulo',
  uf: 'SP',
};

describe('endereço brasileiro', () => {
  beforeEach(() => resetPostalCodeCache());

  it('aceita o CEP em qualquer formatação', () => {
    for (const raw of ['01310-100', '01310100', ' 01310 100 ']) {
      expect(normalizePostalCode(raw)).toBe('01310100');
    }
    expect(formatPostalCode('01310100')).toBe('01310-100');
  });

  it('recusa o que não é CEP sem ir à rede', async () => {
    const fetchImpl = jest.fn();
    for (const raw of ['123', '', 'abcdefgh', '0131010012']) {
      expect(normalizePostalCode(raw)).toBeNull();
      await expect(
        lookupPostalCode(raw, fetchImpl as never),
      ).resolves.toBeNull();
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('resolve rua, bairro, cidade e UF de uma vez', async () => {
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse(PAULISTA));

    await expect(
      lookupPostalCode('01310-100', fetchImpl as never),
    ).resolves.toEqual({
      postalCode: '01310100',
      street: 'Avenida Paulista',
      district: 'Bela Vista',
      city: 'São Paulo',
      state: 'SP',
    });
  });

  it('entende o CEP inexistente que responde 200', async () => {
    // O ViaCEP devolve `{ erro: true }` com status 200. Confiar só no HTTP
    // gravaria um endereço vazio como se fosse válido.
    const fetchImpl = jest.fn().mockResolvedValue(jsonResponse({ erro: true }));

    await expect(
      lookupPostalCode('99999999', fetchImpl as never),
    ).resolves.toBeNull();
  });

  it('cacheia o acerto e o "não existe", mas NUNCA a falha de rede', async () => {
    const acerto = jest.fn().mockResolvedValue(jsonResponse(PAULISTA));
    await lookupPostalCode('01310100', acerto as never);
    await lookupPostalCode('01310100', acerto as never);
    expect(acerto).toHaveBeenCalledTimes(1);

    // Cachear a falha faria um soluço de 4 segundos virar 24 horas de CEP
    // quebrado para todo mundo que digitasse aquele número. Desde 28/09/2026
    // cada consulta tenta as DUAS bases, entao a conta e por base.
    const falha = jest.fn().mockRejectedValue(new Error('timeout'));
    await lookupPostalCode('04538133', falha as never);
    await lookupPostalCode('04538133', falha as never);
    expect(callsTo(falha, 'viacep.com.br')).toBe(2);
    expect(callsTo(falha, 'brasilapi.com.br')).toBe(2);
  });

  /*
   * 28/09/2026, producao: a loja respondia 503 "Nao conseguimos localizar esse
   * endereco" para CEP valido (11719-100, Praia Grande). O ViaCEP derruba
   * conexao vinda de datacenter de tempos em tempos ("connection reset"), e
   * ele era a UNICA base: sem CEP nao ha rua, e sem rua o geocoder nem era
   * chamado.
   */
  describe('a segunda base (BrasilAPI)', () => {
    const TUPIRY = {
      cep: '11719100',
      state: 'SP',
      city: 'Praia Grande',
      neighborhood: 'Tupiry',
      street: 'Rua Ildefonso Galeano',
    };

    it('o ViaCEP derruba a conexao e a BrasilAPI responde: o endereco sai inteiro e fica no cache', async () => {
      const fetchImpl = jest.fn((url: string) =>
        url.includes('viacep.com.br')
          ? Promise.reject(new TypeError('fetch failed: connection reset'))
          : Promise.resolve(jsonResponse(TUPIRY)),
      );

      await expect(
        lookupPostalCodeDetailed('11719-100', fetchImpl as never),
      ).resolves.toEqual({
        status: 'found',
        address: {
          postalCode: '11719100',
          street: 'Rua Ildefonso Galeano',
          district: 'Tupiry',
          city: 'Praia Grande',
          state: 'SP',
        },
      });
      await lookupPostalCode('11719100', fetchImpl as never);
      expect(callsTo(fetchImpl, 'viacep.com.br')).toBe(1);
      expect(callsTo(fetchImpl, 'brasilapi.com.br')).toBe(1);
    });

    it('o ViaCEP responde 5xx e a BrasilAPI responde: tambem vale', async () => {
      const fetchImpl = jest.fn((url: string) =>
        Promise.resolve(
          url.includes('viacep.com.br')
            ? jsonResponse({}, false, 503)
            : jsonResponse(TUPIRY),
        ),
      );
      const result = await lookupPostalCodeDetailed(
        '11719100',
        fetchImpl as never,
      );
      expect(result.status).toBe('found');
      expect(result.address?.city).toBe('Praia Grande');
    });

    it('o ViaCEP desatualizado nao conhece o CEP novo, a BrasilAPI conhece', async () => {
      const fetchImpl = jest.fn((url: string) =>
        Promise.resolve(
          url.includes('viacep.com.br')
            ? jsonResponse({ erro: 'true' })
            : jsonResponse(TUPIRY),
        ),
      );
      const result = await lookupPostalCodeDetailed(
        '11719100',
        fetchImpl as never,
      );
      expect(result.status).toBe('found');
    });

    it('as duas dizem que nao existe: `not_found`, e o "nao existe" vai para o cache', async () => {
      const fetchImpl = jest.fn((url: string) =>
        Promise.resolve(
          url.includes('viacep.com.br')
            ? jsonResponse({ erro: 'true' })
            : jsonResponse({ message: 'CEP nao encontrado' }, false, 404),
        ),
      );
      await expect(
        lookupPostalCodeDetailed('11991049', fetchImpl as never),
      ).resolves.toEqual({ status: 'not_found', address: null });
      await lookupPostalCodeDetailed('11991049', fetchImpl as never);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    });

    it('uma diz que nao existe e a outra esta fora do ar: `not_found`, mas SEM cache (pode ser base desatualizada)', async () => {
      const fetchImpl = jest.fn((url: string) =>
        url.includes('viacep.com.br')
          ? Promise.resolve(jsonResponse({ erro: 'true' }))
          : Promise.reject(new Error('timeout')),
      );
      const first = await lookupPostalCodeDetailed(
        '11991049',
        fetchImpl as never,
      );
      expect(first.status).toBe('not_found');
      await lookupPostalCodeDetailed('11991049', fetchImpl as never);
      expect(callsTo(fetchImpl, 'viacep.com.br')).toBe(2);
    });

    it('nenhuma responde: `unavailable` (o cliente tenta de novo), sem cache', async () => {
      const fetchImpl = jest.fn().mockRejectedValue(new Error('timeout'));
      await expect(
        lookupPostalCodeDetailed('11719100', fetchImpl as never),
      ).resolves.toEqual({ status: 'unavailable', address: null });
    });
  });

  it('monta a linha na ordem que o brasileiro lê em voz alta', () => {
    expect(
      composeAddressLine({
        street: 'Avenida Paulista',
        number: '1578',
        complement: 'apto 92',
        district: 'Bela Vista',
        city: 'São Paulo',
        state: 'SP',
        reference: 'portao verde',
      }),
    ).toBe(
      'Avenida Paulista, 1578 — apto 92 — Bela Vista — São Paulo/SP (ref.: portao verde)',
    );
  });

  it('não deixa buraco quando falta complemento ou referência', () => {
    // Sem o filtro, sobrariam separadores soltos — " — — " — na comanda
    // impressa, que é onde ninguém pode ficar adivinhando.
    expect(
      composeAddressLine({
        street: 'Rua das Flores',
        number: '10',
        city: 'Recife',
        state: 'PE',
      }),
    ).toBe('Rua das Flores, 10 — Recife/PE');
  });
});

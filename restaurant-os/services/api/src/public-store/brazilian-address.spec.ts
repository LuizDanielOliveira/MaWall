import {
  composeAddressLine,
  formatPostalCode,
  lookupPostalCode,
  normalizePostalCode,
  resetPostalCodeCache,
} from './brazilian-address';

function jsonResponse(body: unknown, ok = true) {
  return {
    ok,
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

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
    // quebrado para todo mundo que digitasse aquele número.
    const falha = jest.fn().mockRejectedValue(new Error('timeout'));
    await lookupPostalCode('04538133', falha as never);
    await lookupPostalCode('04538133', falha as never);
    expect(falha).toHaveBeenCalledTimes(2);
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

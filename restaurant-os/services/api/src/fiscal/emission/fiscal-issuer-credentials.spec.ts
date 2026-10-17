import {
  EnvFiscalIssuerCredentials,
  FocusFiscalIssuerCredentials,
  focusTokenVariable,
} from './fiscal-issuer-credentials';
import {
  FocusCompanyTokens,
  type FocusCompanySnapshot,
} from './focus-nfe.port';

/**
 * O TOKEN DA EMPRESA NA FOCUS (nota fiscal F3): so por variavel de ambiente,
 * uma por empresa e por ambiente. O que nao tem a forma certa nao vira
 * credencial (e a nota fica explicada como "conta nao pronta").
 */
describe('token da empresa na Focus (variavel de ambiente)', () => {
  const TOKEN = 'tokendeteste0000emissao';

  it('le a variavel da empresa no ambiente da nota, e so ela', () => {
    const env: Record<string, string> = {
      FOCUS_NFE_TOKEN_HOMOLOGACAO_123456: TOKEN,
      FOCUS_NFE_TOKEN_PRODUCAO_999999: 'outrotokendeteste000',
    };
    const lidas: string[] = [];
    const credentials = new EnvFiscalIssuerCredentials((key) => {
      lidas.push(key);
      return env[key];
    });

    expect(
      credentials.tokenFor({
        companyRef: '123456',
        environment: 'HOMOLOGACAO',
      }),
    ).toEqual({ token: TOKEN });
    // A mesma empresa em producao nao herda o token de homologacao.
    expect(
      credentials.tokenFor({ companyRef: '123456', environment: 'PRODUCAO' }),
    ).toBeNull();
    expect(lidas).toEqual([
      focusTokenVariable('123456', 'HOMOLOGACAO'),
      focusTokenVariable('123456', 'PRODUCAO'),
    ]);
    expect(lidas[0]).toBe('FOCUS_NFE_TOKEN_HOMOLOGACAO_123456');
  });

  it('empresa sem id, id torto ou ambiente desconhecido nem consulta a variavel', () => {
    const getValue = jest.fn(() => TOKEN);
    const credentials = new EnvFiscalIssuerCredentials(getValue);
    for (const companyRef of [null, '', '12a', '1'.repeat(19), '../X']) {
      expect(
        credentials.tokenFor({ companyRef, environment: 'HOMOLOGACAO' }),
      ).toBeNull();
    }
    expect(
      credentials.tokenFor({
        companyRef: '123456',
        environment: 'TESTE' as never,
      }),
    ).toBeNull();
    expect(getValue).not.toHaveBeenCalled();
  });

  it('valor curto, com espaco no meio ou com caractere fora do token nao vira credencial', () => {
    for (const value of ['curto', 'token com espaco', 'token;rm-rf', 42, '']) {
      const credentials = new EnvFiscalIssuerCredentials(() => value);
      expect(
        credentials.tokenFor({ companyRef: '1', environment: 'PRODUCAO' }),
      ).toBeNull();
    }
    // As bordas sao aparadas (variavel colada com quebra de linha).
    const credentials = new EnvFiscalIssuerCredentials(() => `  ${TOKEN}\n`);
    expect(
      credentials.tokenFor({ companyRef: '1', environment: 'PRODUCAO' }),
    ).toEqual({ token: TOKEN });
  });
});

describe('token automatico Focus em memoria privada', () => {
  const INPUT = {
    companyRef: '123',
    environment: 'HOMOLOGACAO' as const,
    expectedCnpj: '11222333000181',
  };
  const snapshot = (
    override: Partial<FocusCompanySnapshot> = {},
  ): FocusCompanySnapshot => ({
    id: '123',
    dryRun: false,
    cnpj: INPUT.expectedCnpj,
    certificateValidFrom: null,
    certificateValidUntil: null,
    certificateCnpj: null,
    tokens: new FocusCompanyTokens(
      'test-production-token',
      'test-homologation-token',
    ),
    ...override,
  });

  it('prefere env especifico sem consultar conta principal', async () => {
    const getCompany = jest.fn();
    const resolver = new FocusFiscalIssuerCredentials(
      (key) =>
        key === 'FOCUS_NFE_TOKEN_HOMOLOGACAO_123'
          ? 'configured-issuer-token'
          : 'master-token',
      { getCompany },
    );
    await expect(resolver.tokenFor(INPUT)).resolves.toEqual({
      token: 'configured-issuer-token',
    });
    expect(getCompany).not.toHaveBeenCalled();
  });

  it('resolve ambos ambientes por uma unica consulta simultanea e cache60s', async () => {
    let now = 1_000;
    const getCompany = jest.fn().mockResolvedValue(snapshot());
    const resolver = new FocusFiscalIssuerCredentials(
      (key) => (key === 'FOCUS_NFE_MAIN_TOKEN' ? 'master-token' : ''),
      { getCompany },
      () => now,
    );
    const result = await Promise.all([
      resolver.tokenFor(INPUT),
      resolver.tokenFor({ ...INPUT, environment: 'PRODUCAO' }),
      resolver.tokenFor(INPUT),
    ]);
    expect(result).toEqual([
      { token: 'test-homologation-token' },
      { token: 'test-production-token' },
      { token: 'test-homologation-token' },
    ]);
    expect(getCompany).toHaveBeenCalledTimes(1);
    now += 59_999;
    await resolver.tokenFor(INPUT);
    expect(getCompany).toHaveBeenCalledTimes(1);
    now += 1;
    await resolver.tokenFor(INPUT);
    expect(getCompany).toHaveBeenCalledTimes(2);
    const serialized = JSON.stringify(resolver);
    expect(serialized).not.toContain('test-homologation-token');
    expect(serialized).not.toContain('master-token');
  });

  it.each([
    { id: '999' },
    { cnpj: '99888777000166' },
    { cnpj: null },
    { dryRun: true },
  ])(
    'recusa resposta que nao pertence ao id/CNPJ da filial: %j',
    async (override) => {
      const getCompany = jest.fn().mockResolvedValue(snapshot(override));
      const resolver = new FocusFiscalIssuerCredentials(
        (key) => (key === 'FOCUS_NFE_MAIN_TOKEN' ? 'master-token' : ''),
        { getCompany },
      );
      await expect(resolver.tokenFor(INPUT)).resolves.toBeNull();
      await expect(resolver.tokenFor(INPUT)).resolves.toBeNull();
      expect(getCompany).toHaveBeenCalledTimes(2);
    },
  );

  it('sem master ou CNPJ esperado nenhum segredo e solicitado ao provedor', async () => {
    const getCompany = jest.fn();
    const absent = new FocusFiscalIssuerCredentials(() => undefined, {
      getCompany,
    });
    await expect(absent.tokenFor(INPUT)).resolves.toBeNull();
    const present = new FocusFiscalIssuerCredentials(
      (key) => (key === 'FOCUS_NFE_MAIN_TOKEN' ? 'master-token' : ''),
      { getCompany },
    );
    await expect(
      present.tokenFor({ ...INPUT, expectedCnpj: undefined }),
    ).resolves.toBeNull();
    await expect(
      present.tokenFor({ ...INPUT, companyRef: '../123' }),
    ).resolves.toBeNull();
    expect(getCompany).not.toHaveBeenCalled();
  });

  it('rede/negacao vira pendencia, sem cachear falha nem expor erro/token', async () => {
    const getCompany = jest
      .fn()
      .mockRejectedValueOnce(new Error('secret-provider-body'))
      .mockResolvedValue(snapshot());
    const resolver = new FocusFiscalIssuerCredentials(
      (key) => (key === 'FOCUS_NFE_MAIN_TOKEN' ? 'master-token' : ''),
      { getCompany },
    );
    await expect(resolver.tokenFor(INPUT)).resolves.toBeNull();
    await expect(resolver.tokenFor(INPUT)).resolves.toEqual({
      token: 'test-homologation-token',
    });
    expect(getCompany).toHaveBeenCalledTimes(2);
  });

  it('rotacao do master invalida cache e resultado de consulta antiga em voo', async () => {
    let master = 'master-token-before';
    let release!: (value: FocusCompanySnapshot) => void;
    const getCompany = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<FocusCompanySnapshot>((resolve) => {
            release = resolve;
          }),
      )
      .mockResolvedValue(
        snapshot({ tokens: new FocusCompanyTokens(null, 'new-company-token') }),
      );
    const resolver = new FocusFiscalIssuerCredentials(
      (key) => (key === 'FOCUS_NFE_MAIN_TOKEN' ? master : ''),
      { getCompany },
    );
    const old = resolver.tokenFor(INPUT);
    master = 'master-token-after';
    await expect(resolver.tokenFor(INPUT)).resolves.toEqual({
      token: 'new-company-token',
    });
    release(snapshot());
    await expect(old).resolves.toBeNull();
    await expect(resolver.tokenFor(INPUT)).resolves.toEqual({
      token: 'new-company-token',
    });
    expect(getCompany).toHaveBeenCalledTimes(2);
  });

  it('limita o cache de tokens a128 empresas', async () => {
    const getCompany = jest
      .fn()
      .mockImplementation((_master: unknown, id: string) =>
        Promise.resolve(snapshot({ id })),
      );
    const resolver = new FocusFiscalIssuerCredentials(
      (key) => (key === 'FOCUS_NFE_MAIN_TOKEN' ? 'master-token' : ''),
      { getCompany },
    );
    for (let id = 1; id <= 129; id++)
      await resolver.tokenFor({ ...INPUT, companyRef: String(id) });
    expect(getCompany).toHaveBeenCalledTimes(129);
    await resolver.tokenFor({ ...INPUT, companyRef: '1' });
    expect(getCompany).toHaveBeenCalledTimes(130);
  });
});

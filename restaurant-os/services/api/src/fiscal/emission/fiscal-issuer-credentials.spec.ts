import {
  EnvFiscalIssuerCredentials,
  focusTokenVariable,
} from './fiscal-issuer-credentials';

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

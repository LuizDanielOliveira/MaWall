import {
  BrowserOriginPolicy,
  configuredOrigins,
} from './browser-origin-policy';

describe('BrowserOriginPolicy', () => {
  function policy() {
    const values: Record<string, string> = {
      CORS_ORIGIN: 'https://admin.example.com',
      FRONTEND_URL: 'https://front.example.com',
      PUBLIC_STORE_ORIGIN: 'https://menu.example.com',
    };
    return new BrowserOriginPolicy({
      get: (key: string, fallback?: string) => values[key] ?? fallback,
    } as never);
  }

  it('allows credentials only for administrative origins', () => {
    expect(
      policy().corsDecision('/api/auth/me', 'https://admin.example.com'),
    ).toEqual(
      expect.objectContaining({
        origin: 'https://admin.example.com',
        credentials: true,
      }),
    );
    expect(
      policy().corsDecision(
        '/api/public/v1/s/store',
        'https://menu.example.com',
      ),
    ).toEqual(
      expect.objectContaining({
        origin: 'https://menu.example.com',
        credentials: false,
      }),
    );
  });

  /*
   * A medida de campo (`POST /public/v1/rum`) e a UNICA rota que os DOIS
   * navegadores chamam: a loja pelo prefixo publico, o painel por ser origem
   * administrativa. Se um dos dois nao passasse aqui, o coletor daquele lado
   * morreria em 403 de CORS sem nenhum sinal — e a serie ficaria pela metade
   * parecendo "so o outro app esta lento".
   */
  it('deixa loja e painel alcancarem a medida de campo, e so a loja sem credencial', () => {
    expect(
      policy().corsDecision('/api/public/v1/rum', 'https://menu.example.com'),
    ).toEqual(
      expect.objectContaining({
        origin: 'https://menu.example.com',
        credentials: false,
      }),
    );
    expect(
      policy().corsDecision('/api/public/v1/rum', 'https://admin.example.com'),
    ).toEqual(
      expect.objectContaining({
        origin: 'https://admin.example.com',
        credentials: true,
      }),
    );
    expect(
      policy().corsDecision('/api/public/v1/rum', 'https://qualquer.example'),
    ).toEqual(expect.objectContaining({ origin: false }));
  });

  it('never grants the public storefront CORS on authenticated routes', () => {
    expect(
      policy().corsDecision('/api/auth/me', 'https://menu.example.com'),
    ).toEqual(expect.objectContaining({ origin: false, credentials: false }));
  });

  it('does not derive trust from the API host and rejects opaque origins', () => {
    expect(policy().isAdministrativeOrigin('https://api.example.com')).toBe(
      false,
    );
    expect(policy().isAdministrativeOrigin('null')).toBe(false);
    expect(policy().isAdministrativeOrigin(undefined)).toBe(false);
  });

  it('does not promote the API Railway domain into a browser origin', () => {
    const configured = new BrowserOriginPolicy({
      get: (key: string, fallback?: string) =>
        key === 'RAILWAY_PUBLIC_DOMAIN' ? 'api.example.com' : fallback,
    } as never);

    expect(configured.isAdministrativeOrigin('https://api.example.com')).toBe(
      false,
    );
  });

  it.each([
    'https://user@example.com',
    'https://example.com/path',
    'https://example.com?query=1',
    'javascript:alert(1)',
    '*',
  ])('rejects a non-origin configured value: %s', (value) => {
    expect(() => configuredOrigins(value, 'CORS_ORIGIN')).toThrow(
      'Invalid browser origin configuration in CORS_ORIGIN.',
    );
  });
});

import type { ExecutionContext } from '@nestjs/common';
import { PUBLIC_ROUTE_KEY } from '../decorators/public-route.decorator';
import { CSRF_TRANSPORT_KEY } from '../decorators/csrf-transport.decorator';
import { CsrfOriginGuard } from './csrf-origin.guard';

describe('CsrfOriginGuard', () => {
  function guard(
    transport?: 'signed-webhook' | 'provider-callback',
    publicRoute = false,
  ) {
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'CORS_ORIGIN') return 'https://app.example.com';
        if (key === 'FRONTEND_URL') return 'https://front.example.com';
        if (key === 'PUBLIC_STORE_ORIGIN') return 'https://loja.example.com';
        return '';
      }),
    };

    return new CsrfOriginGuard(
      configService as never,
      {
        getAllAndOverride: jest.fn((key: string) =>
          key === CSRF_TRANSPORT_KEY
            ? transport
            : key === PUBLIC_ROUTE_KEY && publicRoute
              ? 'public test route'
              : undefined,
        ),
      } as never,
    );
  }

  function context(overrides: Record<string, unknown> = {}) {
    const headers: Record<string, string | undefined> = {
      origin: 'https://app.example.com',
      host: 'api.example.com',
      ...((overrides.headers as Record<string, string | undefined>) ?? {}),
    };
    const request = {
      method: 'POST',
      path: '/api/orders',
      url: '/api/orders',
      originalUrl: '/api/orders',
      protocol: 'https',
      secure: true,
      cookies: {},
      header: jest.fn((name: string) => headers[name.toLowerCase()]),
      ...overrides,
    };

    return {
      getHandler: jest.fn().mockReturnValue(function handler() {}),
      getClass: jest.fn().mockReturnValue(class Controller {}),
      switchToHttp: jest.fn().mockReturnValue({
        getRequest: jest.fn().mockReturnValue(request),
      }),
    } as unknown as ExecutionContext;
  }

  it('allows auth login with stale auth cookies but no csrf token', () => {
    expect(() =>
      guard().canActivate(
        context({
          path: '/api/auth/login',
          url: '/api/auth/login',
          originalUrl: '/api/auth/login',
          cookies: { access_token: 'old-access' },
        }),
      ),
    ).not.toThrow();
  });

  it.each([
    '/api/auth/password-reset/request',
    '/api/auth/account-action/complete',
  ])('allows public identity action route %s with stale cookies', (path) => {
    expect(() =>
      guard().canActivate(
        context({
          path,
          url: path,
          originalUrl: path,
          cookies: { access_token: 'old-access' },
        }),
      ),
    ).not.toThrow();
  });

  it('still requires csrf token for unsafe cookie-authenticated app routes', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access' },
        }),
      ),
    ).toThrow('Token CSRF invalido ou ausente.');
  });

  it('rejects untrusted origins before auth-route csrf bypass', () => {
    expect(() =>
      guard().canActivate(
        context({
          path: '/api/auth/login',
          url: '/api/auth/login',
          originalUrl: '/api/auth/login',
          headers: {
            origin: 'https://evil.example.com',
            host: 'api.example.com',
          },
          cookies: { access_token: 'old-access' },
        }),
      ),
    ).toThrow('Origem da requisicao nao autorizada.');
  });

  it('allows the storefront origin to place a public order', () => {
    const path = '/api/public/v1/s/matriz/orders';
    expect(() =>
      guard().canActivate(
        context({
          path,
          url: path,
          originalUrl: path,
          headers: {
            origin: 'https://loja.example.com',
            host: 'api.example.com',
          },
        }),
      ),
    ).not.toThrow();
  });

  // O ponto da assimetria: a loja publica e confiavel na SUPERFICIE dela e em
  // nenhuma outra. Se este teste passar a permitir, um XSS na pagina anonima
  // volta a alcancar as rotas de sessao — o raio de explosao que separar os
  // dois apps existe para evitar.
  it.each(['/api/auth/refresh', '/api/orders'])(
    'rejects the storefront origin on %s',
    (path) => {
      expect(() =>
        guard().canActivate(
          context({
            path,
            url: path,
            originalUrl: path,
            headers: {
              origin: 'https://loja.example.com',
              host: 'api.example.com',
            },
            cookies: { access_token: 'access' },
          }),
        ),
      ).toThrow('Origem da requisicao nao autorizada.');
    },
  );

  it('allows valid double-submit tokens on app routes', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access', csrf_token: 'csrf' },
          headers: {
            origin: 'https://app.example.com',
            host: 'api.example.com',
            'x-csrf-token': 'csrf',
          },
        }),
      ),
    ).not.toThrow();
  });

  it('rejects header-only csrf tokens even from trusted origins', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access' },
          headers: {
            origin: 'https://app.example.com',
            host: 'api.example.com',
            'x-csrf-token': 'A'.repeat(43),
          },
        }),
      ),
    ).toThrow('Token CSRF invalido ou ausente.');
  });

  it('does not allow header-only csrf tokens without a trusted browser origin', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access' },
          headers: {
            origin: undefined,
            referer: undefined,
            host: 'api.example.com',
            'x-csrf-token': 'A'.repeat(43),
          },
        }),
      ),
    ).toThrow('Origin obrigatoria para sessao por cookie.');
  });

  it('rejects valid double-submit tokens when Origin is absent', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access', csrf_token: 'csrf' },
          headers: {
            origin: undefined,
            host: 'api.example.com',
            'x-csrf-token': 'csrf',
          },
        }),
      ),
    ).toThrow('Origin obrigatoria para sessao por cookie.');
  });

  it('does not accept Referer as an Origin substitute', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { refresh_token: 'refresh', csrf_token: 'csrf' },
          headers: {
            origin: undefined,
            referer: 'https://app.example.com/page',
            'x-csrf-token': 'csrf',
          },
        }),
      ),
    ).toThrow('Origin obrigatoria para sessao por cookie.');
  });

  it('does not derive trust from forged forwarded host headers', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access', csrf_token: 'csrf' },
          headers: {
            origin: 'https://attacker.example.com',
            'x-forwarded-host': 'attacker.example.com',
            'x-forwarded-proto': 'https',
            'x-csrf-token': 'csrf',
          },
        }),
      ),
    ).toThrow('Origem da requisicao nao autorizada.');
  });

  it('rejects an explicit cross-site fetch even with a configured Origin', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access', csrf_token: 'csrf' },
          headers: {
            origin: 'https://app.example.com',
            'sec-fetch-site': 'cross-site',
            'x-csrf-token': 'csrf',
          },
        }),
      ),
    ).toThrow('Contexto cross-site nao autorizado.');
  });

  it('allows a no-cookie Bearer request without browser Origin', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: {},
          headers: {
            origin: undefined,
            authorization: 'Bearer signed-access-token',
          },
        }),
      ),
    ).not.toThrow();
  });

  it('does not treat attacker-controlled Bearer text as proof on a public route', () => {
    expect(() =>
      guard(undefined, true).canActivate(
        context({
          cookies: {},
          headers: {
            origin: undefined,
            authorization: 'Bearer attacker-controlled',
          },
        }),
      ),
    ).toThrow('Origin obrigatoria para mutacao sem transporte assinado.');
  });

  it('rejects an anonymous mutation without browser Origin', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: {},
          headers: { origin: undefined },
        }),
      ),
    ).toThrow('Origin obrigatoria para mutacao sem transporte assinado.');
  });

  it.each(['signed-webhook', 'provider-callback'] as const)(
    'allows an explicitly declared %s without browser Origin',
    (transport) => {
      expect(() =>
        guard(transport).canActivate(
          context({
            cookies: {},
            headers: { origin: undefined },
          }),
        ),
      ).not.toThrow();
    },
  );

  it('does not let signed-webhook metadata bypass a cookie session', () => {
    expect(() =>
      guard('signed-webhook').canActivate(
        context({
          cookies: { access_token: 'ambient-cookie', csrf_token: 'csrf' },
          headers: { origin: undefined, 'x-csrf-token': 'csrf' },
        }),
      ),
    ).toThrow('Origin obrigatoria para sessao por cookie.');
  });

  it('rejects mismatched csrf tokens even from trusted origins', () => {
    expect(() =>
      guard().canActivate(
        context({
          cookies: { access_token: 'access', csrf_token: 'csrf-cookie' },
          headers: {
            origin: 'https://app.example.com',
            host: 'api.example.com',
            'x-csrf-token': 'csrf-header',
          },
        }),
      ),
    ).toThrow('Token CSRF invalido ou ausente.');
  });
});

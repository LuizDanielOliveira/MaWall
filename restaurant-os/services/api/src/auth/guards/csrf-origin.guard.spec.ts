import type { ExecutionContext } from '@nestjs/common';
import { CsrfOriginGuard } from './csrf-origin.guard';

describe('CsrfOriginGuard', () => {
  function guard() {
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'CORS_ORIGIN') return 'https://app.example.com';
        if (key === 'FRONTEND_URL') return 'https://front.example.com';
        if (key === 'PUBLIC_STORE_ORIGIN') return 'https://loja.example.com';
        return '';
      }),
    };

    return new CsrfOriginGuard(configService as never);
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

  it('allows body-issued csrf tokens from trusted origins when the csrf cookie is unavailable', () => {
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
    ).not.toThrow();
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
    ).toThrow('Token CSRF invalido ou ausente.');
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

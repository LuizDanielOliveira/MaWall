import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import type { Reflector } from '@nestjs/core';
import {
  ReleaseCapabilityGuard,
  type ReleaseCapabilityRequirement,
} from './release-capability.guard';

function guard(
  requirement: ReleaseCapabilityRequirement | undefined,
  values: Record<string, unknown>,
) {
  const config = {
    get: (key: string) => values[key],
  } as ConfigService;
  const reflector = {
    getAllAndOverride: () => requirement,
  } as unknown as Reflector;
  return new ReleaseCapabilityGuard(config, reflector);
}

const context = {
  getHandler: () => function handler() {},
  getClass: () => class Controller {},
} as ExecutionContext;

describe('ReleaseCapabilityGuard', () => {
  // INT-01 liberado por DECISAO DO DONO em 16/08/2026, SEM certificacao
  // (docs/releases/int01-owner-release-2026-08-16.md): em producao a env passa
  // a decidir, mas o guard continua fail-closed nos tres jeitos de nao pedir —
  // ausencia da flag, ausencia da dependencia e valor invalido.
  it('INTEGRATION_WRITES_ENABLED responde a env em producao', () => {
    expect(
      guard(
        { capability: 'INTEGRATION_WRITES_ENABLED' },
        {
          NODE_ENV: 'production',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
        },
      ).canActivate(context),
    ).toBe(true);
  });

  it.each([
    [
      'sem a flag',
      { NODE_ENV: 'production', INTEGRATION_SYNC_ENABLED: 'true' },
    ],
    [
      'sem a dependencia de sync',
      { NODE_ENV: 'production', INTEGRATION_WRITES_ENABLED: 'true' },
    ],
    [
      'com valor invalido',
      {
        NODE_ENV: 'production',
        INTEGRATION_WRITES_ENABLED: 'INVALID',
        INTEGRATION_SYNC_ENABLED: 'true',
      },
    ],
  ])(
    'INTEGRATION_WRITES_ENABLED continua fechado em producao %s',
    (_rotulo, values) => {
      expect(() =>
        guard({ capability: 'INTEGRATION_WRITES_ENABLED' }, values).canActivate(
          context,
        ),
      ).toThrow('Recurso indisponivel');
    },
  );

  it('IFOOD_ENABLED responde a env em producao e fecha sem as dependencias', () => {
    expect(
      guard(
        { capability: 'IFOOD_ENABLED' },
        {
          NODE_ENV: 'production',
          IFOOD_ENABLED: 'true',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
        },
      ).canActivate(context),
    ).toBe(true);
    expect(() =>
      guard(
        { capability: 'IFOOD_ENABLED' },
        { NODE_ENV: 'production', IFOOD_ENABLED: 'true' },
      ).canActivate(context),
    ).toThrow('Recurso indisponivel');
  });

  /*
   * PUBLIC_PIX_ONLINE saiu desta tabela em 18/08/2026 (decisao do dono, risco
   * aceito por escrito). O teste logo abaixo prova o sentido novo: com opt-in
   * cru em producao, a rota passa a responder em vez de sumir.
   */
  it('PUBLIC_PIX_ONLINE passa a valer em producao com opt-in cru', () => {
    const releaseGuard = guard(
      { capability: 'PUBLIC_PIX_ONLINE' },
      {
        NODE_ENV: 'production',
        PUBLIC_STOREFRONT: 'true',
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_PIX_ONLINE: 'true',
      },
    );
    expect(releaseGuard.canActivate(context)).toBe(true);
  });

  it.each([
    ['IMPERSONATION_ENABLED', {}],
    ['SELF_SERVICE_ONBOARDING', { SELF_SIGNUP_ENABLED: 'true' }],
  ] as const)(
    'a parede de %s continua invisivel em producao mesmo com opt-in cru',
    (capability, dependencies) => {
      const releaseGuard = guard(
        { capability },
        {
          NODE_ENV: 'production',
          PUBLIC_STOREFRONT: 'true',
          [capability]: 'true',
          ...dependencies,
        },
      );
      expect(() => releaseGuard.canActivate(context)).toThrow(
        'Recurso indisponivel',
      );
    },
  );

  // DL-01 certificado em 14/08/2026 para o modulo admin
  // (docs/releases/dl01-certification-2026-08-14.md): em producao a env passa
  // a decidir — e a ausencia dela continua fechando a rota.
  it('DELIVERY_ENABLED certificado responde a env em producao, fail-closed sem ela', () => {
    expect(
      guard(
        { capability: 'DELIVERY_ENABLED' },
        { NODE_ENV: 'production', DELIVERY_ENABLED: 'true' },
      ).canActivate(context),
    ).toBe(true);
    expect(() =>
      guard(
        { capability: 'DELIVERY_ENABLED' },
        { NODE_ENV: 'production' },
      ).canActivate(context),
    ).toThrow('Recurso indisponivel');
  });

  it('AI read-only deterministico abre a rota de leitura em producao', () => {
    expect(
      guard(
        { capability: 'AI_MODE', aiModes: ['read-only', 'autonomous'] },
        {
          NODE_ENV: 'production',
          AI_MODE: 'read-only',
          AI_PROVIDER: 'deterministic',
        },
      ).canActivate(context),
    ).toBe(true);
  });

  it('AI read-only com provider de rede continua invisivel em producao', () => {
    const releaseGuard = guard(
      { capability: 'AI_MODE', aiModes: ['read-only', 'autonomous'] },
      { NODE_ENV: 'production', AI_MODE: 'read-only', AI_PROVIDER: 'openai' },
    );
    expect(() => releaseGuard.canActivate(context)).toThrow(
      'Recurso indisponivel',
    );
  });

  it.each(['production', 'test'] as const)(
    'nao transforma AI_MODE=shadow em rota interativa (%s)',
    (nodeEnv) => {
      const releaseGuard = guard(
        { capability: 'AI_MODE', aiModes: ['read-only', 'autonomous'] },
        { NODE_ENV: nodeEnv, AI_MODE: 'shadow', AI_PROVIDER: 'openai' },
      );
      expect(() => releaseGuard.canActivate(context)).toThrow(
        'Recurso indisponivel',
      );
    },
  );

  it('permite exercitar o pacote somente fora de producao e com dependencias', () => {
    expect(
      guard(
        { capability: 'DELIVERY_ENABLED' },
        { NODE_ENV: 'test', DELIVERY_ENABLED: 'true' },
      ).canActivate(context),
    ).toBe(true);
    expect(
      guard(
        { capability: 'AI_MODE', aiModes: ['read-only'] },
        { NODE_ENV: 'test', AI_MODE: 'read-only', AI_PROVIDER: 'openai' },
      ).canActivate(context),
    ).toBe(true);
  });

  it('falha fechado se o guard perder o metadado da rota', () => {
    expect(() => guard(undefined, {}).canActivate(context)).toThrow(
      'Recurso indisponivel',
    );
  });
});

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
  it('opens scoped management only on explicit opt-in and sync, without reopening generic writes', () => {
    const values = {
      NODE_ENV: 'production',
      IFOOD_MANAGEMENT_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    };
    expect(
      guard({ capability: 'IFOOD_MANAGEMENT_ENABLED' }, values).canActivate(
        context,
      ),
    ).toBe(true);
    expect(
      guard({ capability: 'IFOOD_CONNECTION_MANAGEMENT' }, values).canActivate(
        context,
      ),
    ).toBe(true);
    expect(() =>
      guard({ capability: 'IFOOD_ORDERS_ENABLED' }, values).canActivate(
        context,
      ),
    ).toThrow();
    expect(() =>
      guard({ capability: 'INTEGRATION_WRITES_ENABLED' }, values).canActivate(
        context,
      ),
    ).toThrow();
    for (const overrides of [
      { IFOOD_MANAGEMENT_ENABLED: undefined },
      { INTEGRATION_SYNC_ENABLED: 'false' },
    ]) {
      expect(() =>
        guard(
          { capability: 'IFOOD_MANAGEMENT_ENABLED' },
          { ...values, ...overrides },
        ).canActivate(context),
      ).toThrow();
    }
  });
  it('a parede stop-ship de escrita externa prevalece sobre opt-in cru', () => {
    expect(() =>
      guard(
        { capability: 'INTEGRATION_WRITES_ENABLED' },
        {
          NODE_ENV: 'production',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
        },
      ).canActivate(context),
    ).toThrow('Recurso indisponivel');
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

  // O portal do entregador por link (18/09/2026): a env decide, como no
  // modulo de entregas — mas so COM o modulo de entregas ligado, porque sem
  // corrida nao ha o que relatar. Sem a env, a rota some (404).
  it('COURIER_LINK abre so com DELIVERY_ENABLED e fecha sem a env', () => {
    expect(
      guard(
        { capability: 'COURIER_LINK' },
        {
          NODE_ENV: 'production',
          DELIVERY_ENABLED: 'true',
          COURIER_LINK: 'true',
        },
      ).canActivate(context),
    ).toBe(true);
    expect(() =>
      guard(
        { capability: 'COURIER_LINK' },
        { NODE_ENV: 'production', COURIER_LINK: 'true' },
      ).canActivate(context),
    ).toThrow('Recurso indisponivel');
    expect(() =>
      guard(
        { capability: 'COURIER_LINK' },
        { NODE_ENV: 'production', DELIVERY_ENABLED: 'true' },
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
    expect(
      guard(
        { capability: 'INTEGRATION_WRITES_ENABLED' },
        {
          NODE_ENV: 'test',
          INTEGRATION_WRITES_ENABLED: 'true',
          INTEGRATION_SYNC_ENABLED: 'true',
        },
      ).canActivate(context),
    ).toBe(true);
  });

  it('falha fechado se o guard perder o metadado da rota', () => {
    expect(() => guard(undefined, {}).canActivate(context)).toThrow(
      'Recurso indisponivel',
    );
  });
});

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
  it.each([
    ['DELIVERY_ENABLED', { DELIVERY_ENABLED: 'true' }],
    [
      'INTEGRATION_WRITES_ENABLED',
      {
        INTEGRATION_WRITES_ENABLED: 'true',
        INTEGRATION_SYNC_ENABLED: 'true',
      },
    ],
  ] as const)(
    'mantem %s invisivel em producao mesmo com opt-in cru',
    (capability, configured) => {
      const releaseGuard = guard(
        { capability },
        { NODE_ENV: 'production', ...configured },
      );
      expect(() => releaseGuard.canActivate(context)).toThrow(
        'Recurso indisponivel',
      );
    },
  );

  it('nao transforma AI_MODE=shadow em rota interativa', () => {
    const releaseGuard = guard(
      { capability: 'AI_MODE', aiModes: ['read-only', 'autonomous'] },
      { NODE_ENV: 'test', AI_MODE: 'shadow', AI_PROVIDER: 'openai' },
    );
    expect(() => releaseGuard.canActivate(context)).toThrow(
      'Recurso indisponivel',
    );
  });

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

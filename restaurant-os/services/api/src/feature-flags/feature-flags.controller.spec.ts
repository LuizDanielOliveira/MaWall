import { HEADERS_METADATA } from '@nestjs/common/constants';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { disabledFeatureFlags } from './feature-flags.constants';
import { FeatureFlagsController } from './feature-flags.controller';
import type { FeatureFlagsService } from './feature-flags.service';

describe('FeatureFlagsController', () => {
  it('derives tenant only from the JWT and exposes no internal identifiers', async () => {
    const flags = { flags: disabledFeatureFlags() };
    const getEffective = jest.fn().mockResolvedValue(flags);
    const recordMutation = jest.fn();
    const service = {
      getEffective,
      recordMutation,
    } as unknown as FeatureFlagsService;
    const controller = new FeatureFlagsController(service);

    const response = await controller.getEffective(user('tenant-from-jwt'));

    expect(getEffective).toHaveBeenCalledWith('tenant-from-jwt');
    expect(response).toEqual(flags);
    expect(JSON.stringify(response)).not.toMatch(
      /"(?:tenantId|actorId|eventId|id)":/,
    );
  });

  it('marks the effective response no-store', () => {
    expect(
      Reflect.getMetadata(HEADERS_METADATA, controllerMethod('getEffective')),
    ).toContainEqual({ name: 'Cache-Control', value: 'no-store' });
  });

  it('requires tenant.manage and records the real actor behind impersonation', async () => {
    const getEffective = jest.fn();
    const recordMutation = jest.fn().mockResolvedValue({ changed: true });
    const service = {
      getEffective,
      recordMutation,
    } as unknown as FeatureFlagsService;
    const controller = new FeatureFlagsController(service);
    const actor = user('tenant-a');
    actor.act = { sub: 'support-actor', email: 'support@mawall.invalid' };

    await controller.update(actor, 'HELP_CENTER_ENABLED', {
      enabled: true,
      reason: 'piloto aprovado',
    });

    expect(
      Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, controllerMethod('update')),
    ).toEqual(['tenant.manage']);
    expect(recordMutation).toHaveBeenCalledWith({
      tenantId: 'tenant-a',
      actorId: 'support-actor',
      key: 'HELP_CENTER_ENABLED',
      enabled: true,
      reason: 'piloto aprovado',
    });
  });
});

function user(tenantId: string): JwtPayload {
  return {
    sub: 'user-a',
    tenantId,
    branchId: null,
    email: 'user@mawall.invalid',
    authVersion: 1,
  };
}

function controllerMethod(name: 'getEffective' | 'update') {
  const method: unknown = Object.getOwnPropertyDescriptor(
    FeatureFlagsController.prototype,
    name,
  )?.value;
  if (typeof method !== 'function') throw new Error(`Missing method ${name}`);
  return method as (...args: unknown[]) => unknown;
}

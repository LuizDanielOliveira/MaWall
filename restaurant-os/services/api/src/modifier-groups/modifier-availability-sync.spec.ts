import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  GUARDS_METADATA,
  PATH_METADATA,
  METHOD_METADATA,
} from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { REQUIRED_PERMISSIONS_KEY } from '../auth/decorators/require-permissions.decorator';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { PermissionGuard } from '../auth/guards/permission.guard';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { ModifierGroupsController } from './modifier-groups.controller';
import { ModifierGroupsService } from './modifier-groups.service';

const user: JwtPayload = {
  sub: 'actor',
  tenantId: 'tenant',
  branchId: 'branch',
  email: 'test@example.test',
};
function setup(isActive = true) {
  const callbacks: Array<() => void> = [];
  const tx = {
    $queryRaw: jest
      .fn<
        Promise<Array<{ id: string; isActive: boolean }>>,
        [{ values: unknown[]; strings: string[] }]
      >()
      .mockResolvedValue([{ id: 'option', isActive }]),
  };
  const prisma = {
    $transaction: jest.fn(async (run: (db: typeof tx) => Promise<unknown>) =>
      run(tx),
    ),
    deferAfterCommit: jest.fn((callback: () => void) =>
      callbacks.push(callback),
    ),
  };
  const availability = {
    reapplyOption: jest.fn().mockResolvedValue({
      enqueued: 1,
      outcomes: [
        {
          connectionId: 'connection',
          optionId: 'option',
          type: 'RESUME_CATALOG_OPTION',
          decision: 'ENQUEUED',
        },
        {
          connectionId: 'blocked',
          optionId: 'option',
          type: 'RESUME_CATALOG_OPTION',
          decision: 'PRODUCTION_GRANT_REQUIRED',
        },
      ],
    }),
    drainNow: jest.fn(),
  };
  const audit = { createWithin: jest.fn().mockResolvedValue({ id: 'audit' }) };
  const service = new ModifierGroupsService(
    prisma as never,
    audit as never,
    {} as never,
    availability as never,
  );
  return { service, prisma, tx, audit, availability, callbacks };
}

describe('explicit modifier availability synchronization', () => {
  it('requires product.manage, authenticated guards and the normal HTTP transaction receipt', () => {
    const handler: unknown = Object.getOwnPropertyDescriptor(
      ModifierGroupsController.prototype,
      'syncModifierAvailability',
    )?.value;
    if (typeof handler !== 'function') throw new Error('Handler not found');
    expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(
      ':id/modifiers/:modifierId/sync-availability',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
      RequestMethod.POST,
    );
    expect(Reflect.getMetadata(REQUIRED_PERMISSIONS_KEY, handler)).toEqual([
      'product.manage',
    ]);
    expect(
      Reflect.getMetadata(GUARDS_METADATA, ModifierGroupsController),
    ).toEqual([JwtAuthGuard, PermissionGuard]);
    expect(Reflect.getMetadata(REQUIRE_IDEMPOTENCY, handler)).toEqual({
      scope: 'modifier-group.sync-modifier-availability',
      receiptVersion: 1,
      execution: 'http',
    });
  });
  it.each([true, false])(
    'reapplies the locked database value %s without changing local availability',
    async (isActive) => {
      const s = setup(isActive);
      await expect(
        s.service.syncModifierAvailability(user, 'group', 'option'),
      ).resolves.toEqual({
        optionId: 'option',
        isActive,
        enqueued: 1,
        skipped: 1,
      });
      const sql = s.tx.$queryRaw.mock.calls[0][0];
      expect(sql.values).toEqual(['tenant', 'branch', 'group', 'option']);
      expect(sql.strings.join(' ')).toContain('FOR UPDATE');
      expect(s.availability.reapplyOption).toHaveBeenCalledWith(
        s.tx,
        { tenantId: 'tenant', branchId: 'branch' },
        { optionId: 'option', modifierGroupId: 'group' },
        isActive,
        expect.objectContaining({ actorId: 'actor', requestedBy: 'cardapio' }),
      );
      expect(s.audit.createWithin).toHaveBeenCalledWith(
        s.tx,
        expect.objectContaining({
          action: 'modifier.availability_sync_requested',
          tenantId: 'tenant',
          branchId: 'branch',
          userId: 'actor',
          before: { isActive },
          after: expect.objectContaining({ isActive }) as unknown,
        }),
      );
      expect(s.availability.drainNow).not.toHaveBeenCalled();
      expect(s.callbacks).toHaveLength(1);
      s.callbacks[0]();
      expect(s.availability.drainNow).toHaveBeenCalledTimes(1);
    },
  );
  it('does not accept a browser-supplied state or cross-target override', () => {
    const s = setup();
    const controller = new ModifierGroupsController(s.service);
    for (const body of [
      { isActive: false },
      { modifierId: 'other' },
      [],
      'true',
    ]) {
      expect(() =>
        controller.syncModifierAvailability(user, 'group', 'option', body),
      ).toThrow(BadRequestException);
    }
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });
  it('accepts the empty request and resolves the target from route and identity only', async () => {
    const s = setup();
    await new ModifierGroupsController(s.service).syncModifierAvailability(
      user,
      'group',
      'option',
      {},
    );
    expect(s.availability.reapplyOption).toHaveBeenCalledTimes(1);
  });
  it('does not enqueue or audit a target outside its tenant, branch or group', async () => {
    const s = setup();
    s.tx.$queryRaw.mockResolvedValue([]);
    await expect(
      s.service.syncModifierAvailability(user, 'other-group', 'option'),
    ).rejects.toThrow(NotFoundException);
    expect(s.availability.reapplyOption).not.toHaveBeenCalled();
    expect(s.audit.createWithin).not.toHaveBeenCalled();
    expect(s.prisma.deferAfterCommit).not.toHaveBeenCalled();
  });
  it.each(['audit', 'outbox'])(
    'propagates %s failure from the transaction without scheduling a drain',
    async (failure) => {
      const s = setup();
      if (failure === 'audit')
        s.audit.createWithin.mockRejectedValue(new Error('failed'));
      else s.availability.reapplyOption.mockRejectedValue(new Error('failed'));
      await expect(
        s.service.syncModifierAvailability(user, 'group', 'option'),
      ).rejects.toThrow('failed');
      expect(s.prisma.deferAfterCommit).not.toHaveBeenCalled();
      expect(s.availability.drainNow).not.toHaveBeenCalled();
    },
  );
  it('fails explicitly when the channel service is unavailable', async () => {
    const s = setup();
    const service = new ModifierGroupsService(
      s.prisma as never,
      s.audit as never,
      {} as never,
    );
    await expect(
      service.syncModifierAvailability(user, 'group', 'option'),
    ).rejects.toThrow(ServiceUnavailableException);
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });
});

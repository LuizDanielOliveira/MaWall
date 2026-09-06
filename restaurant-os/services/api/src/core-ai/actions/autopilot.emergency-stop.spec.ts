import { ConflictException } from '@nestjs/common';
import type { JwtPayload } from '../../auth/auth.types';
import {
  AUTOPILOT_CONFIG_STATE_KEY,
  AutopilotService,
} from './autopilot.service';

describe('AutopilotService emergency stop', () => {
  const user: JwtPayload = {
    sub: 'manager-1',
    tenantId: 'tenant-1',
    branchId: 'branch-1',
    email: 'manager@example.com',
  };

  function governance(emergencyStopped = false) {
    return {
      killSwitch: !emergencyStopped,
      globalEnabled: true,
      emergencyStopped,
      emergencyStoppedAt: emergencyStopped ? '2026-07-24T20:00:00.000Z' : null,
      inFlightExecutions: 0,
      actions: [],
    };
  }

  function build(
    initial: Record<string, unknown> = {
      'table.mark_clean': true,
      'menu.pause_item': true,
    },
  ) {
    const upsert = jest.fn().mockResolvedValue({ id: 'autopilot-config' });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue({ data: initial }),
        findFirst: jest.fn().mockResolvedValue(null),
        upsert,
      },
    };
    const prisma = {
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue({ data: initial }),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      aiRecommendation: {
        count: jest.fn().mockResolvedValue(0),
      },
      aiActionExecution: {
        count: jest.fn().mockResolvedValue(0),
      },
    };
    const config = {
      get: jest.fn((key: string) =>
        key === 'AUTOPILOT_ENABLED' ? 'true' : undefined,
      ),
    };
    const actions = { autoApply: jest.fn() };
    const audit = {
      create: jest.fn(),
      createWithin: jest.fn().mockResolvedValue({ id: 'audit-1' }),
    };
    const realtime = { emitToBranch: jest.fn() };
    const service = new AutopilotService(
      prisma as never,
      config as never,
      actions as never,
      audit as never,
      realtime as never,
    );
    return { service, prisma, tx, upsert, audit, actions, realtime };
  }

  it('avisa o painel (ai.autonomy.updated) com a parada de emergencia gravada', async () => {
    const harness = build();
    jest
      .spyOn(harness.service, 'getGovernance')
      .mockResolvedValue(governance(true));

    await harness.service.emergencyStop(user);

    expect(harness.realtime.emitToBranch).toHaveBeenCalledTimes(1);
    expect(harness.realtime.emitToBranch).toHaveBeenCalledWith(
      user.tenantId,
      user.branchId,
      'ai.autonomy.updated',
      expect.objectContaining({ emergencyStopped: true }),
    );
    const call = harness.realtime.emitToBranch.mock.calls[0] as [
      string,
      string,
      string,
      { recordedAt?: unknown },
    ];
    expect(typeof call[3].recordedAt).toBe('string');
  });

  it('disables every action and writes audit in one locked transaction', async () => {
    const { service, prisma, tx, upsert, audit } = build();
    jest.spyOn(service, 'getGovernance').mockResolvedValue(governance(true));

    await expect(service.emergencyStop(user)).resolves.toEqual(
      governance(true),
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    const input = upsert.mock.calls[0]?.[0] as {
      where: {
        tenantId_branchId_stateKey: {
          tenantId: string;
          branchId: string;
          stateKey: string;
        };
      };
      update: { data: Record<string, unknown> };
    };
    expect(input.where.tenantId_branchId_stateKey).toEqual({
      tenantId: user.tenantId,
      branchId: user.branchId,
      stateKey: AUTOPILOT_CONFIG_STATE_KEY,
    });
    expect(input.update.data).toMatchObject({
      emergencyStopped: true,
      emergencyStoppedBy: user.sub,
      'table.mark_clean': false,
      'menu.pause_item': false,
    });
    expect(audit.createWithin).toHaveBeenCalledWith(
      tx,
      expect.objectContaining({
        action: 'ai.autopilot.emergency_stop',
        entityId: user.branchId,
        before: expect.objectContaining({ 'table.mark_clean': true }),
        after: expect.objectContaining({
          emergencyStopped: true,
          'table.mark_clean': false,
        }),
      }),
    );
    expect(audit.create).not.toHaveBeenCalled();
  });

  it('does not report success when atomic audit/persistence fails', async () => {
    const { service, audit } = build();
    audit.createWithin.mockRejectedValueOnce(new Error('audit unavailable'));
    const governanceRead = jest.spyOn(service, 'getGovernance');

    await expect(service.emergencyStop(user)).rejects.toThrow(
      'audit unavailable',
    );
    expect(governanceRead).not.toHaveBeenCalled();
  });

  it('keeps the latch when an individual enable is attempted', async () => {
    const { service } = build({
      emergencyStopped: true,
      'table.mark_clean': false,
    });
    jest.spyOn(service, 'getGovernance').mockResolvedValue({
      ...governance(true),
      actions: [
        {
          actionKey: 'table.mark_clean',
          label: 'Marcar limpa',
          enabled: false,
          eligible: true,
          manualApplied: 5,
          autoApplied: 0,
          minManual: 5,
        },
      ],
    });

    await expect(
      service.setEnabled(user, 'table.mark_clean', true),
    ).rejects.toMatchObject({
      response: expect.objectContaining({
        code: 'AUTOPILOT_EMERGENCY_STOPPED',
      }),
    });
  });

  it('release removes only the latch and restores no actions', async () => {
    const { service, upsert, audit } = build({
      emergencyStopped: true,
      emergencyStoppedAt: '2026-07-24T20:00:00.000Z',
      emergencyStoppedBy: user.sub,
      'table.mark_clean': false,
    });
    jest.spyOn(service, 'getGovernance').mockResolvedValue(governance(false));

    await service.resumeAfterEmergencyStop(user);

    const input = upsert.mock.calls[0]?.[0] as {
      update: { data: Record<string, unknown> };
    };
    expect(input.update.data).toMatchObject({
      emergencyStopped: false,
      'table.mark_clean': false,
    });
    expect(input.update.data).not.toHaveProperty('emergencyStoppedAt');
    expect(input.update.data).not.toHaveProperty('emergencyStoppedBy');
    expect(audit.createWithin).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'ai.autopilot.emergency_stop.release',
        metadata: { actionsRestored: 0 },
      }),
    );
  });

  it('serializes the execution claim with the stop and rejects while latched', async () => {
    const { service, tx } = build({
      emergencyStopped: true,
      'table.mark_clean': false,
    });

    await expect(
      service.assertAutomatedExecutionAllowedWithin(
        tx as never,
        user.tenantId,
        user.branchId as string,
        'table.mark_clean',
      ),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it('reports the durable latch and never presents a stored toggle as active', async () => {
    const { service, prisma } = build({
      emergencyStopped: true,
      emergencyStoppedAt: '2026-07-24T20:00:00.000Z',
      'table.mark_clean': true,
    });
    prisma.aiActionExecution.count.mockResolvedValueOnce(2);

    await expect(
      service.getGovernance(user.tenantId, user.branchId as string),
    ).resolves.toMatchObject({
      killSwitch: false,
      globalEnabled: true,
      emergencyStopped: true,
      emergencyStoppedAt: '2026-07-24T20:00:00.000Z',
      inFlightExecutions: 2,
      actions: expect.arrayContaining([
        expect.objectContaining({
          actionKey: 'table.mark_clean',
          enabled: false,
        }),
      ]),
    });
  });
});

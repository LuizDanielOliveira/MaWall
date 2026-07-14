import { Logger } from '@nestjs/common';
import { opaqueOperationalRef } from '../../observability/safe-log';
import { ConsolidationCycleService } from './consolidation-cycle.service';

const SCHEDULED_AT = new Date('2026-07-14T06:00:00.000Z');

function runResult(
  disposition: 'applied' | 'replayed' | 'superseded',
  pruned: number,
) {
  return {
    version: 1,
    computedAt: SCHEDULED_AT.toISOString(),
    items: [],
    pruned,
    disposition,
  };
}

describe('ConsolidationCycleService', () => {
  let errorSpy: jest.SpyInstance;
  let errorLogs: unknown[];

  beforeEach(() => {
    errorLogs = [];
    errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((message: unknown) => {
        errorLogs.push(message);
      });
  });

  afterEach(() => {
    errorSpy.mockRestore();
  });

  it('consolida todas as filiais no mesmo slot e agrega disposicoes/poda', async () => {
    const branches = [
      { id: 'branch-a', tenantId: 'tenant-a' },
      { id: 'branch-b', tenantId: 'tenant-b' },
      { id: 'branch-c', tenantId: 'tenant-c' },
    ];
    const consolidate = jest
      .fn()
      .mockResolvedValueOnce(runResult('applied', 2))
      .mockResolvedValueOnce(runResult('replayed', 0))
      .mockResolvedValueOnce(runResult('superseded', 1));
    const service = new ConsolidationCycleService(
      { branch: { findMany: jest.fn().mockResolvedValue(branches) } } as never,
      { consolidate } as never,
    );

    await expect(service.tick(SCHEDULED_AT)).resolves.toEqual({
      branches: 3,
      completedBranches: 3,
      failedBranches: 0,
      appliedBranches: 1,
      replayedBranches: 1,
      supersededBranches: 1,
      prunedMemories: 3,
      enumerationFailed: false,
    });
    expect(consolidate).toHaveBeenNthCalledWith(
      1,
      'tenant-a',
      'branch-a',
      SCHEDULED_AT,
    );
    expect(consolidate).toHaveBeenNthCalledWith(
      3,
      'tenant-c',
      'branch-c',
      SCHEDULED_AT,
    );
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('tenta as demais filiais e propaga um erro agregado no modo estrito', async () => {
    const sensitiveError = new Error(
      'postgres://operator:secret@db/internal customer@example.com',
    );
    const consolidate = jest
      .fn()
      .mockRejectedValueOnce(sensitiveError)
      .mockResolvedValueOnce(runResult('applied', 4));
    const service = new ConsolidationCycleService(
      {
        branch: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'branch-sensitive-a', tenantId: 'tenant-a' },
            { id: 'branch-safe-b', tenantId: 'tenant-b' },
          ]),
        },
      } as never,
      { consolidate } as never,
    );

    const promise = service.tick(SCHEDULED_AT, { throwOnFailure: true });
    await expect(promise).rejects.toMatchObject({
      name: 'ConsolidationCycleTickError',
      result: {
        branches: 2,
        completedBranches: 1,
        failedBranches: 1,
        appliedBranches: 1,
        prunedMemories: 4,
      },
    });
    expect(consolidate).toHaveBeenCalledTimes(2);

    const log = String(errorLogs[0]);
    expect(log).toContain(opaqueOperationalRef('branch-sensitive-a'));
    expect(log).not.toContain('branch-sensitive-a');
    expect(log).not.toContain('operator:secret');
    expect(log).not.toContain('customer@example.com');
  });

  it('torna falha de enumeracao recuperavel e sanitizada', async () => {
    const consolidate = jest.fn();
    const service = new ConsolidationCycleService(
      {
        branch: {
          findMany: jest
            .fn()
            .mockRejectedValue(new Error('DATABASE_URL=postgres://secret')),
        },
      } as never,
      { consolidate } as never,
    );

    await expect(
      service.tick(SCHEDULED_AT, { throwOnFailure: true }),
    ).rejects.toMatchObject({
      name: 'ConsolidationCycleTickError',
      result: {
        branches: 0,
        failedBranches: 0,
        enumerationFailed: true,
      },
    });
    expect(consolidate).not.toHaveBeenCalled();
    const log = String(errorLogs[0]);
    expect(log).not.toContain('postgres://secret');
    expect(log).toContain('errorFingerprint');
  });
});

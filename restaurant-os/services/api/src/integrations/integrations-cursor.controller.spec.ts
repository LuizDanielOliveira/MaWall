import { BadRequestException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import { IntegrationsController } from './integrations.controller';

describe('IntegrationsController cursor reads', () => {
  const codec = new OpaqueCursorCodec({
    getOrThrow: () => 'integration-cursor-test-secret-32-bytes-minimum',
  } as unknown as ConfigService);
  const connection = { id: 'connection-1', executionRevision: 7 };
  const connections = {
    findScoped: jest.fn().mockResolvedValue(connection),
  };
  const sync = {
    listRuns: jest.fn().mockResolvedValue([{ id: 'legacy-run' }]),
    listRunsPage: jest.fn().mockResolvedValue([
      { id: 'run-2', createdAt: new Date('2026-08-09T10:00:00.000Z') },
      { id: 'run-1', createdAt: new Date('2026-08-09T09:00:00.000Z') },
    ]),
  };
  const reconciliation = {};
  const controller = new IntegrationsController(
    connections as never,
    sync as never,
    reconciliation as never,
    codec,
  );

  beforeEach(() => jest.clearAllMocks());

  it('preserves the legacy array unless cursor pagination is requested', async () => {
    await expect(
      controller.runs(
        { tenantId: 'tenant-a', branchId: 'branch-a' } as never,
        'public-1',
      ),
    ).resolves.toEqual([{ id: 'legacy-run' }]);
    expect(sync.listRuns).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      connection.id,
    );
    expect(sync.listRunsPage).not.toHaveBeenCalled();
  });

  it('returns CursorPage and rejects its reuse by another tenant', async () => {
    const first = (await controller.runs(
      { tenantId: 'tenant-a', branchId: 'branch-a' } as never,
      'public-1',
      { pagination: 'cursor', limit: 1 },
    )) as { nextCursor: string };

    expect(first.nextCursor).toEqual(expect.any(String));
    expect(sync.listRunsPage).toHaveBeenCalledWith(
      'tenant-a',
      'branch-a',
      connection.id,
      expect.objectContaining({ limit: 1 }),
    );

    await expect(
      controller.runs(
        { tenantId: 'tenant-b', branchId: 'branch-a' } as never,
        'public-1',
        { pagination: 'cursor', limit: 1, cursor: first.nextCursor },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

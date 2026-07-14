import { Logger } from '@nestjs/common';
import { ConsolidationMonitor } from './consolidation.monitor';

describe('ConsolidationMonitor', () => {
  it('delega o slot ao ciclo inline dentro do leader lock', async () => {
    const scheduledAt = new Date('2026-07-14T06:00:00.000Z');
    const tick = jest.fn().mockResolvedValue({});
    const runExclusive = jest.fn(
      async (_name: string, operation: () => Promise<void>) => {
        await operation();
        return true;
      },
    );
    const monitor = new ConsolidationMonitor(
      {} as never,
      { tick } as never,
      { runExclusive } as never,
    );

    await monitor.tick(scheduledAt);

    expect(runExclusive).toHaveBeenCalledWith(
      'consolidation-monitor',
      expect.any(Function),
    );
    expect(tick).toHaveBeenCalledWith(scheduledAt);
  });

  it('sanitiza falhas do adaptador inline', async () => {
    let errorLog: unknown;
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation((message: unknown) => {
        errorLog = message;
      });
    const monitor = new ConsolidationMonitor(
      {} as never,
      {} as never,
      {
        runExclusive: jest
          .fn()
          .mockRejectedValue(
            new Error('postgres://operator:secret@database/internal'),
          ),
      } as never,
    );

    await expect(monitor.tick()).resolves.toBeUndefined();

    const log = String(errorLog);
    expect(log).toContain('sinapse_consolidation_monitor_failed');
    expect(log).toContain('errorFingerprint');
    expect(log).not.toContain('operator:secret');
    errorSpy.mockRestore();
  });
});

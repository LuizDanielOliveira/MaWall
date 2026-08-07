import { ConfigService } from '@nestjs/config';
import { PixChargeReconcilerMonitor } from './pix-charge-reconciler.monitor';

const EMPTY_SUMMARY = {
  scanned: 0,
  settled: 0,
  stillPending: 0,
  expired: 0,
  requiresManual: 0,
  failed: 0,
};

describe('PixChargeReconcilerMonitor — default-off por opt-in explicito', () => {
  it('sem PIX_CHARGE_RECONCILER_ENABLED=true nada e agendado nem executado', () => {
    const charges = {
      reconcileStuckCharges: jest.fn().mockResolvedValue(EMPTY_SUMMARY),
    };
    const monitor = new PixChargeReconcilerMonitor(
      new ConfigService({ BACKGROUND_JOBS_MODE: 'inline' }),
      charges as never,
    );
    monitor.onModuleInit();
    monitor.onModuleDestroy();
    expect(charges.reconcileStuckCharges).not.toHaveBeenCalled();
  });

  it('nem mesmo "auto" liga a varredura — dinheiro exige opt-in textual', () => {
    const charges = {
      reconcileStuckCharges: jest.fn().mockResolvedValue(EMPTY_SUMMARY),
    };
    const monitor = new PixChargeReconcilerMonitor(
      new ConfigService({
        PIX_CHARGE_RECONCILER_ENABLED: 'auto',
        BACKGROUND_JOBS_MODE: 'inline',
      }),
      charges as never,
    );
    monitor.onModuleInit();
    monitor.onModuleDestroy();
    expect(charges.reconcileStuckCharges).not.toHaveBeenCalled();
  });

  it('com opt-in, o tick varre o sistema inteiro (SYSTEM_SWEEP)', async () => {
    const charges = {
      reconcileStuckCharges: jest.fn().mockResolvedValue(EMPTY_SUMMARY),
    };
    const monitor = new PixChargeReconcilerMonitor(
      new ConfigService({
        PIX_CHARGE_RECONCILER_ENABLED: 'true',
        BACKGROUND_JOBS_MODE: 'inline',
      }),
      charges as never,
    );
    monitor.onModuleInit();
    try {
      await monitor.tick();
    } finally {
      monitor.onModuleDestroy();
    }
    expect(charges.reconcileStuckCharges).toHaveBeenCalledWith({
      scope: 'SYSTEM_SWEEP',
    });
  });

  it('falha na varredura nao derruba o processo do monitor', async () => {
    const charges = {
      reconcileStuckCharges: jest
        .fn()
        .mockRejectedValue(new Error('banco fora do ar')),
    };
    const monitor = new PixChargeReconcilerMonitor(
      new ConfigService({
        PIX_CHARGE_RECONCILER_ENABLED: 'true',
        BACKGROUND_JOBS_MODE: 'inline',
      }),
      charges as never,
    );
    monitor.onModuleInit();
    try {
      await expect(monitor.tick()).resolves.toBeUndefined();
    } finally {
      monitor.onModuleDestroy();
    }
  });
});

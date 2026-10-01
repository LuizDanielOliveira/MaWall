import type { ConfigService } from '@nestjs/config';
import type { PrismaService } from '../../database/prisma.service';
import {
  SYSTEM_SCOPE_ALLOWLIST,
  type TenantContextService,
} from '../../database/tenant-context.service';
import type { StoreCustomerAccountService } from './store-customer-account.service';
import {
  STORE_CUSTOMER_ANONYMIZE_JOB,
  STORE_CUSTOMER_ANONYMIZE_SYSTEM_SCOPE,
  StoreCustomerAnonymizeMonitor,
} from './store-customer-anonymize.monitor';

function config(values: Record<string, unknown> = {}): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

function harness(
  options: {
    config?: ConfigService;
    results?: Array<{ scanned: number; anonymized: number; failures: number }>;
  } = {},
) {
  const prisma = {
    tenant: {
      findMany: jest.fn().mockResolvedValue([{ id: 't1' }, { id: 't2' }]),
    },
  } as unknown as PrismaService;
  const scopes: string[] = [];
  const runWithTenant = jest.fn((_tenantId: string, fn: () => unknown) => fn());
  const tenantContext = {
    runWithSystemScope: jest.fn(
      (request: { owner: string; subject?: string }, fn: () => unknown) => {
        scopes.push(`${request.owner}:${request.subject ?? ''}`);
        return fn();
      },
    ),
    runWithTenant,
  } as unknown as TenantContextService;
  const anonymize = jest.fn();
  for (const result of options.results ?? [])
    anonymize.mockResolvedValueOnce(result);
  anonymize.mockResolvedValue({ scanned: 0, anonymized: 0, failures: 0 });
  const accounts = {
    clearExpiredRotationSecrets: jest.fn().mockResolvedValue(0),
    anonymizeInactiveAccounts: anonymize,
  } as unknown as StoreCustomerAccountService;
  const monitor = new StoreCustomerAnonymizeMonitor(
    options.config ?? config(),
    prisma,
    tenantContext,
    accounts,
  );
  return { monitor, anonymize, scopes, runWithTenant };
}

describe('StoreCustomerAnonymizeMonitor (job store-customer.anonymize)', () => {
  it('o par nome+dono do escopo de sistema esta na allowlist compilada', () => {
    expect(STORE_CUSTOMER_ANONYMIZE_JOB).toBe('store-customer.anonymize');
    expect(
      SYSTEM_SCOPE_ALLOWLIST[STORE_CUSTOMER_ANONYMIZE_SYSTEM_SCOPE.name],
    ).toContain(STORE_CUSTOMER_ANONYMIZE_SYSTEM_SCOPE.owner);
  });

  it('descobre os tenants em escopo de sistema e anonimiza cada um sob o proprio TenantScope, drenando em lotes', async () => {
    const { monitor, anonymize, scopes, runWithTenant } = harness({
      results: [
        // t1: lote CHEIO (200 pedidos, 200 vistos) → pede mais um; o segundo
        // vem menor que o pedido → drenado, para.
        { scanned: 200, anonymized: 200, failures: 0 },
        { scanned: 3, anonymized: 3, failures: 0 },
        // t2: nada.
        { scanned: 0, anonymized: 0, failures: 0 },
      ],
    });
    await expect(monitor.tick()).resolves.toEqual({
      tenants: 2,
      scanned: 203,
      anonymized: 203,
      failures: 0,
    });
    expect(scopes).toEqual([
      'StoreCustomerAnonymizeMonitor.tick:sweep.discovery',
    ]);
    expect(runWithTenant).toHaveBeenCalledWith('t1', expect.any(Function));
    expect(runWithTenant).toHaveBeenCalledWith('t2', expect.any(Function));
    expect(anonymize).toHaveBeenCalledTimes(3);
  });

  it('um tenant que falha nao para os outros', async () => {
    const { monitor, anonymize } = harness();
    anonymize
      .mockRejectedValueOnce(new Error('lock'))
      .mockResolvedValueOnce({ scanned: 1, anonymized: 1, failures: 0 });
    await expect(monitor.tick()).resolves.toEqual({
      tenants: 2,
      scanned: 1,
      anonymized: 1,
      failures: 1,
    });
  });

  it('desligado por flag: nao agenda e o tick e vazio', async () => {
    const { monitor, anonymize } = harness({
      config: config({ STORE_CUSTOMER_ANONYMIZE_ENABLED: 'false' }),
    });
    monitor.onModuleInit();
    await expect(monitor.tick()).resolves.toEqual({
      tenants: 0,
      scanned: 0,
      anonymized: 0,
      failures: 0,
    });
    expect(anonymize).not.toHaveBeenCalled();
    monitor.onModuleDestroy();
  });

  it('reentrancia: um tick que ainda roda nao ganha outro em cima', async () => {
    const { monitor, anonymize } = harness();
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const ready = new Promise<void>((resolve) => {
      entered = resolve;
    });
    anonymize.mockImplementationOnce(
      () =>
        new Promise((resolveIt) => {
          release = () => resolveIt({ scanned: 0, anonymized: 0, failures: 0 });
          entered();
        }),
    );
    const first = monitor.tick();
    await ready;
    await expect(monitor.tick()).resolves.toEqual({
      tenants: 0,
      scanned: 0,
      anonymized: 0,
      failures: 0,
    });
    release();
    await first;
  });
});

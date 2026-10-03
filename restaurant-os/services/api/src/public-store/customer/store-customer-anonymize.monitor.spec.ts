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

type PasswordPage = {
  scanned: number;
  anonymized: number;
  failures: number;
  nextAfterId: string | null;
};

function harness(
  options: {
    config?: ConfigService;
    results?: Array<{ scanned: number; anonymized: number; failures: number }>;
    /** Onda R1: as paginas do relogio da conta com SENHA, por chamada. */
    passwordPages?: PasswordPage[];
    /** Onda R1: o servico de aviso (ausente = nao injetado). */
    notices?: {
      notifyInactivePasswordAccounts: jest.Mock;
    };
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
  const passwords = jest.fn();
  for (const page of options.passwordPages ?? [])
    passwords.mockResolvedValueOnce(page);
  passwords.mockResolvedValue({
    scanned: 0,
    anonymized: 0,
    failures: 0,
    nextAfterId: null,
  });
  const accounts = {
    clearExpiredRotationSecrets: jest.fn().mockResolvedValue(0),
    anonymizeInactiveAccounts: anonymize,
    anonymizeInactivePasswordAccounts: passwords,
  } as unknown as StoreCustomerAccountService;
  const monitor = new StoreCustomerAnonymizeMonitor(
    options.config ?? config(),
    prisma,
    tenantContext,
    accounts,
    undefined,
    options.notices as never,
  );
  return { monitor, anonymize, passwords, scopes, runWithTenant };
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

/*
 * ONDA R1 (aviso de privacidade 2026-10-02): a conta com SENHA parada ha 24
 * meses entra no MESMO relogio diario — primeiro o aviso, depois a lapide,
 * os dois paginados por id.
 */
describe('StoreCustomerAnonymizeMonitor — conta com senha (onda R1)', () => {
  it('pagina a conta com senha pelo cursor ate o tenant acabar, e soma no relatorio', async () => {
    const { monitor, passwords } = harness({
      passwordPages: [
        { scanned: 200, anonymized: 5, failures: 0, nextAfterId: 'id-200' },
        { scanned: 40, anonymized: 2, failures: 1, nextAfterId: null },
      ],
    });
    await expect(monitor.tick()).resolves.toEqual({
      tenants: 2,
      scanned: 240,
      anonymized: 7,
      failures: 1,
    });
    // t1: duas paginas (a segunda com o cursor da primeira); t2: uma vazia.
    expect(passwords).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ tenantId: 't1', afterId: null }),
    );
    expect(passwords).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ tenantId: 't1', afterId: 'id-200' }),
    );
    expect(passwords).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ tenantId: 't2', afterId: null }),
    );
  });

  it('o aviso roda ANTES da lapide, por tenant, e falha de aviso conta no relatorio', async () => {
    const ordem: string[] = [];
    const notices = {
      notifyInactivePasswordAccounts: jest.fn(
        ({ tenantId }: { tenantId: string }) => {
          ordem.push(`aviso:${tenantId}`);
          return Promise.resolve({
            scanned: 1,
            notified: 0,
            failures: 1,
            nextAfterId: null,
          });
        },
      ),
    };
    const { monitor, passwords } = harness({ notices });
    passwords.mockImplementation(({ tenantId }: { tenantId: string }) => {
      ordem.push(`lapide:${tenantId}`);
      return Promise.resolve({
        scanned: 0,
        anonymized: 0,
        failures: 0,
        nextAfterId: null,
      });
    });
    await expect(monitor.tick()).resolves.toMatchObject({ failures: 2 });
    expect(ordem).toEqual(['aviso:t1', 'lapide:t1', 'aviso:t2', 'lapide:t2']);
  });
});

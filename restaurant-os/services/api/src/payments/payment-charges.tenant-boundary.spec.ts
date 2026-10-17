import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
  TenantContextService,
} from '../database/tenant-context.service';
import { createTenantGuardHook } from '../database/tenant-guard.extension';
import { PaymentChargesService } from './payment-charges.service';
import { PixChargeReconcilerMonitor } from './pix-charge-reconciler.monitor';

type ChargeRow = {
  id: string;
  tenantId: string;
  branchId: string;
  provider: string;
  providerChargeId: string;
  /**
   * Coluna `String @default("sandbox")` no schema — nunca nula no banco real.
   * O settle recusa consultar cobranca de outro ambiente, entao um duble sem
   * este campo faria a cobranca ser pulada e este teste mediria o caminho
   * errado. Ver a nota longa em payment-charges.service.spec.ts.
   */
  environment: string;
  status: string;
  settleError: string | null;
  publicOrderTicketId: string | null;
  expiresAt: Date | null;
  paidAt: Date | null;
};

describe('PaymentCharges tenant boundary', () => {
  const logger = { error: jest.fn(), warn: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    resetSystemScopeAudits();
  });

  function setup(rows: ChargeRow[]) {
    const tenantContext = new TenantContextService();
    const scopes: Array<string> = [];
    const guard = createTenantGuardHook({
      tenantContext,
      mode: 'enforce',
      scopedModels: new Set(['PaymentCharge']),
      logger,
    });

    const rememberScope = () => {
      const scope = tenantContext.current()?.scope;
      scopes.push(
        scope?.kind === 'tenant'
          ? `tenant:${scope.tenantId}`
          : scope?.kind === 'system'
            ? `system:${scope.name}`
            : 'none',
      );
    };
    const guarded = (
      operation: string,
      args: unknown,
      query: (guardedArgs: Record<string, unknown>) => Promise<unknown>,
    ) =>
      guard({
        model: 'PaymentCharge',
        operation,
        args,
        query: (guardedArgs) => {
          rememberScope();
          return query(guardedArgs as Record<string, unknown>);
        },
      });

    const prisma = {
      paymentCharge: {
        findFirst: jest.fn((args: unknown) =>
          guarded('findFirst', args, () => Promise.resolve(rows[0] ?? null)),
        ),
        findMany: jest.fn((args: unknown) =>
          guarded('findMany', args, () =>
            Promise.resolve(
              rows.map(({ id, tenantId, branchId }) => ({
                id,
                tenantId,
                branchId,
              })),
            ),
          ),
        ),
        findUnique: jest.fn((args: unknown) =>
          guarded('findUnique', args, () => {
            const scope = tenantContext.current()?.scope;
            return Promise.resolve(
              scope?.kind === 'tenant'
                ? (rows.find((row) => row.tenantId === scope.tenantId) ?? null)
                : null,
            );
          }),
        ),
        update: jest.fn((args: unknown) =>
          guarded('update', args, (guardedArgs) => {
            const scope = tenantContext.current()?.scope;
            const row = rows.find(
              (candidate) =>
                scope?.kind === 'tenant' &&
                candidate.tenantId === scope.tenantId,
            );
            const data = guardedArgs.data as Partial<ChargeRow>;
            return Promise.resolve(row ? { ...row, ...data } : null);
          }),
        ),
      },
    };
    const pagseguro = {
      enabled: jest.fn().mockReturnValue(true),
      environment: jest.fn().mockReturnValue('sandbox'),
      consultCharge: jest.fn(() => {
        const scope = tenantContext.current()?.scope;
        expect(scope?.kind).toBe('tenant');
        return Promise.resolve({ paid: false, providerStatus: 'PENDING' });
      }),
    };
    const service = new PaymentChargesService(
      prisma as never,
      pagseguro as never,
      {} as never,
      tenantContext,
    );
    return { service, prisma, pagseguro, scopes, tenantContext };
  }

  it('uses SystemScope only for webhook ownership lookup, then network and mutation in TenantScope', async () => {
    const row: ChargeRow = {
      id: 'charge-a',
      tenantId: 'tenant-a',
      branchId: 'branch-a',
      provider: 'pagseguro',
      providerChargeId: 'provider-a',
      environment: 'sandbox',
      status: 'PENDING',
      settleError: null,
      publicOrderTicketId: null,
      expiresAt: new Date(0),
      paidAt: null,
    };
    const { service, prisma, pagseguro, scopes } = setup([row]);

    await service.settleFromWebhook(row.providerChargeId, 'pagseguro');

    expect(pagseguro.consultCharge).toHaveBeenCalledWith(row.providerChargeId);
    expect(prisma.paymentCharge.update).toHaveBeenCalledTimes(1);
    expect(scopes).toEqual([
      'system:payment-webhook-lookup',
      'tenant:tenant-a',
      'tenant:tenant-a',
    ]);
    expect(readSystemScopeAudits()).toEqual([
      expect.objectContaining({
        name: 'payment-webhook-lookup',
        owner: 'PaymentChargesService.lookupWebhookCharge',
        count: 1,
      }),
    ]);
  });

  it('lists A/B in SystemScope and processes each owner once in its own TenantScope', async () => {
    const rows: ChargeRow[] = ['a', 'b'].map((suffix) => ({
      id: `charge-${suffix}`,
      tenantId: `tenant-${suffix}`,
      branchId: `branch-${suffix}`,
      provider: 'pagseguro',
      providerChargeId: `provider-${suffix}`,
      status: 'SETTLED',
      settleError: null,
      publicOrderTicketId: null,
      expiresAt: null,
      paidAt: new Date(),
    }));
    const { service, scopes } = setup(rows);
    const monitor = new PixChargeReconcilerMonitor({} as never, service);

    await monitor.tick();

    // Duas listagens no SystemScope por ciclo desde a maquininha (16/10/2026):
    // a fila principal e o rodizio das paradas com marca (`cotaDasParadas`).
    // As duas so leem id/tenant/branch; cada dono continua processado no
    // proprio TenantScope, uma vez.
    expect(scopes).toEqual([
      'system:payment-reconciliation-sweep',
      'system:payment-reconciliation-sweep',
      'tenant:tenant-a',
      'tenant:tenant-b',
    ]);
    expect(readSystemScopeAudits()).toEqual([
      expect.objectContaining({
        name: 'payment-reconciliation-sweep',
        owner: 'PaymentChargesService.listSystemSweepCharges',
        count: 2,
      }),
    ]);
  });
});

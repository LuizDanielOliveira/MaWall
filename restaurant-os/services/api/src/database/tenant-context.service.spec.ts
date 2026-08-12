import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
  TenantContextService,
} from './tenant-context.service';

describe('TenantContextService database scopes', () => {
  beforeEach(() => resetSystemScopeAudits());

  it('materializa TenantScope e não o deixa escapar do bloco', () => {
    const context = new TenantContextService();

    context.runWithTenant(' tenant-a ', () => {
      expect(context.current()).toMatchObject({
        tenantId: 'tenant-a',
        scope: { kind: 'tenant', tenantId: 'tenant-a' },
      });
    });

    expect(context.current()).toBeUndefined();
  });

  it('keeps the scope until a lazy thenable really executes', async () => {
    const context = new TenantContextService();
    const observed: string[] = [];
    const lazy = context.runWithTenant('tenant-a', () => ({
      then(resolve: (value: string) => void) {
        const scope = context.current()?.scope;
        observed.push(scope?.kind === 'tenant' ? scope.tenantId : 'missing');
        resolve('ok');
      },
    }));

    await expect(lazy).resolves.toBe('ok');
    expect(observed).toEqual(['tenant-a']);
  });

  it('recusa SystemScope sem motivo suficiente ou fora do allowlist', () => {
    const context = new TenantContextService();

    expect(() =>
      context.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'curto',
        },
        () => undefined,
      ),
    ).toThrow('SYSTEM_SCOPE_REASON_REQUIRED');

    expect(() =>
      context.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'WorkerSemDono',
          reason: 'Tentar abrir um bypass global sem dono autorizado',
        },
        () => undefined,
      ),
    ).toThrow('SYSTEM_SCOPE_NOT_ALLOWLISTED');
  });

  it('restringe SystemScope de background ao job exato allowlisted', () => {
    const context = new TenantContextService();
    const base = {
      name: 'background-job-execution' as const,
      owner: 'BackgroundJobProcessor.process',
      reason: 'Executar somente um job global conhecido pelo processor',
    };

    expect(() => context.runWithSystemScope(base, () => undefined)).toThrow(
      'SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED',
    );
    expect(() =>
      context.runWithSystemScope(
        { ...base, subject: 'plugin.arbitrary-job' },
        () => undefined,
      ),
    ).toThrow('SYSTEM_SCOPE_SUBJECT_NOT_ALLOWLISTED');

    context.runWithSystemScope(
      { ...base, subject: 'projection.catch-up' },
      () => {
        expect(context.current()?.scope).toMatchObject({
          kind: 'system',
          subject: 'projection.catch-up',
        });
      },
    );
    expect(readSystemScopeAudits()).toEqual([
      { ...base, subject: 'projection.catch-up', count: 1 },
    ]);
  });

  it('audita nome, dono, motivo e quantidade de cada SystemScope', () => {
    const context = new TenantContextService();
    const request = {
      name: 'test-fixture' as const,
      owner: 'TenantIsolationTestHarness',
      reason: 'Preparar tenants A e B num schema PostgreSQL descartável',
    };

    for (let index = 0; index < 2; index += 1) {
      context.runWithSystemScope(request, () => {
        expect(context.current()).toMatchObject({
          tenantId: null,
          scope: { kind: 'system', ...request },
        });
      });
    }

    expect(readSystemScopeAudits()).toEqual([{ ...request, count: 2 }]);
  });

  it('eleva SuperAdmin somente para SystemScope de rota allowlisted e auditado', () => {
    const context = new TenantContextService();

    expect(() => context.elevateToPlatform('AdminController.list')).toThrow(
      'SYSTEM_SCOPE_CONTEXT_REQUIRED',
    );

    context.open(() => {
      context.bindTenant('tenant-a');
      context.elevateToPlatform('AdminController.list');
      expect(context.current()).toMatchObject({
        tenantId: null,
        strictIsolation: true,
        scope: {
          kind: 'system',
          name: 'platform-administration',
          owner: 'SuperAdminGuard.canActivate',
          subject: 'AdminController.list',
        },
      });
    });

    expect(readSystemScopeAudits()).toEqual([
      expect.objectContaining({
        name: 'platform-administration',
        owner: 'SuperAdminGuard.canActivate',
        subject: 'AdminController.list',
        count: 1,
      }),
    ]);
  });
});

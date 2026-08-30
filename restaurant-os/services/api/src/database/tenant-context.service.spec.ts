import type { ConfigService } from '@nestjs/config';
import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
  TenantContextService,
} from './tenant-context.service';

function contextIn(mode: 'log' | 'enforce' = 'enforce') {
  return new TenantContextService({
    get: (key: string) =>
      key === 'TENANT_GUARD_MODE'
        ? mode
        : key === 'NODE_ENV'
          ? 'test'
          : undefined,
  } as ConfigService);
}

function branchCanaryContext() {
  return new TenantContextService({
    get: (key: string) =>
      key === 'TENANT_GUARD_MODE'
        ? 'canary'
        : key === 'TENANT_GUARD_CANARY_SCOPES'
          ? JSON.stringify({
              version: 1,
              change_id: 'CHG-20260813-001',
              scopes: [
                {
                  tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                  branch_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
                  action: 'enforce',
                },
              ],
            })
          : key === 'NODE_ENV'
            ? 'production'
            : undefined,
  } as ConfigService);
}

function tenantCanaryContext() {
  return new TenantContextService({
    get: (key: string) =>
      key === 'TENANT_GUARD_MODE'
        ? 'canary'
        : key === 'TENANT_GUARD_CANARY_SCOPES'
          ? JSON.stringify({
              version: 1,
              change_id: 'CHG-20260813-002',
              scopes: [
                {
                  tenant_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                  action: 'enforce',
                },
              ],
            })
          : key === 'NODE_ENV'
            ? 'production'
            : undefined,
  } as ConfigService);
}

describe('TenantContextService database scopes', () => {
  beforeEach(() => resetSystemScopeAudits());

  it('materializa TenantScope e não o deixa escapar do bloco', () => {
    const context = contextIn('log');

    context.runWithTenant(' tenant-a ', () => {
      expect(context.current()).toMatchObject({
        tenantId: 'tenant-a',
        scope: { kind: 'tenant', tenantId: 'tenant-a' },
      });
    });

    expect(context.current()).toBeUndefined();
  });

  it('forca public-store estrito pela fonte server-authoritative', () => {
    const context = contextIn('log');

    context.open(() => {
      context.bindPublicStoreTenant(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      );
      expect(context.current()).toMatchObject({
        tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        branchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        source: 'public-store',
        scope: {
          kind: 'tenant',
          selection: { action: 'enforce', matched: 'public-forced' },
        },
      });
      expect(context.shouldEnforce()).toBe(true);
    });
  });

  it('nao propaga enforce ao atravessar SystemScope para TenantScope controle', () => {
    const context = tenantCanaryContext();
    context.runWithTenant('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', () => {
      expect(context.shouldEnforce()).toBe(true);
      context.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Provar separacao de policy entre escopos aninhados',
        },
        () => {
          context.runWithTenant('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', () => {
            expect(context.shouldEnforce()).toBe(false);
            expect(context.current()?.scope).toMatchObject({
              kind: 'tenant',
              source: 'internal',
              selection: { action: 'observe', matched: 'default' },
            });
          });
        },
      );
    });
  });

  it('legacy runWithTenant nao consegue ampliar canario de branch nem escolher source', () => {
    const context = branchCanaryContext();

    expect(() =>
      context.runWithTenant(
        'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        () => undefined,
      ),
    ).toThrow('TENANT_GUARD_CANARY_BRANCH_CONTEXT_REQUIRED');

    context.runWithTenantScope(
      {
        tenantId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        branchId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        source: 'http-jwt',
      },
      () => {
        expect(context.current()).toMatchObject({
          source: 'http-jwt',
          scope: { selection: { action: 'enforce', matched: 'branch' } },
        });
      },
    );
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

    expect(() =>
      context.elevateToPlatform({
        subject: 'AdminController.list',
        route: 'GET /platform/tenants',
      }),
    ).toThrow('SYSTEM_SCOPE_CONTEXT_REQUIRED');

    context.open(() => {
      context.bindTenant('tenant-a');
      context.elevateToPlatform({
        subject: 'AdminController.list',
        route: 'GET /platform/tenants',
      });
      expect(context.current()).toMatchObject({
        tenantId: null,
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

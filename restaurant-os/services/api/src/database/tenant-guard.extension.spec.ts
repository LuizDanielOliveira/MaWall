import { TenantContextService } from './tenant-context.service';
import {
  collectExplicitTenantIds,
  createTenantGuardHook,
  loadTenantScopedModels,
  resolveTenantGuardMode,
  TenantIsolationViolationError,
} from './tenant-guard.extension';

const silentLogger = { error: jest.fn(), warn: jest.fn() };

function hook(mode: 'off' | 'log' | 'enforce' = 'enforce') {
  const tenantContext = new TenantContextService();
  const guard = createTenantGuardHook({
    tenantContext,
    mode,
    scopedModels: new Set(['User', 'Order']),
    logger: silentLogger,
  });
  return { tenantContext, guard };
}

describe('tenant-guard', () => {
  beforeEach(() => jest.clearAllMocks());

  describe('resolveTenantGuardMode', () => {
    it('respeita configuração explícita', () => {
      expect(resolveTenantGuardMode('off', 'production')).toBe('off');
      expect(resolveTenantGuardMode('enforce', 'production')).toBe('enforce');
    });

    it('padrão: log em produção, enforce fora dela', () => {
      expect(resolveTenantGuardMode(undefined, 'production')).toBe('log');
      expect(resolveTenantGuardMode(undefined, 'development')).toBe('enforce');
      expect(resolveTenantGuardMode(undefined, 'test')).toBe('enforce');
    });
  });

  describe('loadTenantScopedModels', () => {
    it('carrega os modelos do contrato de isolamento', () => {
      const models = loadTenantScopedModels();
      expect(models.size).toBeGreaterThan(10);
      expect(models.has('User')).toBe(true);
      expect(models.has('Order')).toBe(true);
    });
  });

  describe('collectExplicitTenantIds', () => {
    it('coleta formas rasas, aninhadas, equals e in', () => {
      expect(
        collectExplicitTenantIds({
          where: {
            tenantId: 'a',
            OR: [{ tenantId: { equals: 'b' } }, { tenantId: { in: ['c'] } }],
          },
          data: { tenantId: 'd' },
        }).sort(),
      ).toEqual(['a', 'b', 'c', 'd']);
    });
  });

  describe('hook', () => {
    const row = (tenantId: string) => ({ id: 'x', tenantId });

    it('sem contexto de tenant, é transparente (worker/boot/seed)', async () => {
      const { guard } = hook();
      const query = jest.fn().mockResolvedValue([row('other')]);
      await expect(
        guard({ model: 'User', operation: 'findMany', args: {}, query }),
      ).resolves.toEqual([row('other')]);
    });

    it('modelo fora do contrato passa direto', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([row('other')]);
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({ model: 'NotScoped', operation: 'findMany', args: {}, query }),
        ).resolves.toEqual([row('other')]);
      });
    });

    it('bloqueia tenantId explícito contraditório ANTES da query', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn();
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'Order',
            operation: 'findMany',
            args: { where: { tenantId: 'other' } },
            query,
          }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });
      expect(query).not.toHaveBeenCalled();
    });

    it('bloqueia linha de outro tenant no resultado', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue(row('other'));
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'findUnique',
            args: { where: { id: 'x' } },
            query,
          }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });
    });

    it('aceita query e resultado do próprio tenant', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([row('mine')]);
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'findMany',
            args: { where: { tenantId: 'mine' } },
            query,
          }),
        ).resolves.toEqual([row('mine')]);
      });
    });

    it('ausência de tenantId NÃO bloqueia (dívida baseline é do gate AST)', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([row('mine')]);
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'findMany',
            args: { where: { id: 'x' } },
            query,
          }),
        ).resolves.toEqual([row('mine')]);
      });
    });

    it('bypass de plataforma (super-admin) desativa a validação', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([row('other')]);
      await tenantContext.runWithTenant('mine', async () => {
        tenantContext.elevateToPlatform();
        await expect(
          guard({ model: 'User', operation: 'findMany', args: {}, query }),
        ).resolves.toEqual([row('other')]);
      });
    });

    it('modo log registra a violação sem bloquear', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue(row('other'));
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'findUnique',
            args: { where: { id: 'x' } },
            query,
          }),
        ).resolves.toEqual(row('other'));
      });
      expect(silentLogger.error).toHaveBeenCalledTimes(1);
      expect(silentLogger.error).toHaveBeenCalledWith(
        expect.stringContaining('tenant_guard_violation'),
      );
    });

    it('resultados sem tenantId (count/aggregate) passam', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue(42);
      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({ model: 'User', operation: 'count', args: {}, query }),
        ).resolves.toBe(42);
      });
    });
  });
});

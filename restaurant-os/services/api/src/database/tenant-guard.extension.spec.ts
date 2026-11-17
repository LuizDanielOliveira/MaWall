import { Prisma } from '@prisma/client';
import type { ConfigService } from '@nestjs/config';
import { TenantContextService } from './tenant-context.service';
import {
  collectExplicitTenantIds,
  createPrismaClientProbes,
  createTenantGuardHook,
  findForeignTenantId,
  loadInheritedTenantScopes,
  loadTenantScopedModels,
  resolveTenantRawSqlIntent,
  readTenantGuardViolations,
  resetTenantGuardViolations,
  resolveTenantGuardMode,
  InvalidTenantGuardModeError,
  InheritedTenantScopeError,
  RawSqlTenantScopeError,
  TenantIsolationViolationError,
  TenantScopeRequiredError,
  withTenantScopedUniqueWhere,
  withTenantScopedWhere,
  type InheritedTenantScopes,
  type TenantGuardMode,
  type TenantGuardProbes,
} from './tenant-guard.extension';

const silentLogger = { error: jest.fn(), warn: jest.fn() };
const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BRANCH_B = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

function hook(
  mode: TenantGuardMode = 'enforce',
  probes?: TenantGuardProbes,
  inheritedScopes?: InheritedTenantScopes,
  canaryScopes?: string,
) {
  const tenantContext = new TenantContextService({
    get: (key: string) =>
      key === 'TENANT_GUARD_MODE'
        ? mode
        : key === 'TENANT_GUARD_CANARY_SCOPES'
          ? canaryScopes
          : key === 'NODE_ENV'
            ? 'test'
            : undefined,
  } as ConfigService);
  const guard = createTenantGuardHook({
    tenantContext,
    mode,
    scopedModels: new Set(['User', 'Order']),
    inheritedScopes,
    logger: silentLogger,
    probes,
  });
  return { tenantContext, guard };
}

describe('tenant-guard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetTenantGuardViolations();
  });

  // A metrica e o pre-requisito para decidir o `enforce` com evidencia. Estes
  // casos garantem que ela conte nos DOIS modos e que ligar a contagem nao
  // altere nada do comportamento observavel — se alterasse, instrumentar
  // producao seria um risco em si.
  describe('metrica de violacao', () => {
    it('conta em modo log SEM mudar args nem resultado', async () => {
      const { tenantContext, guard } = hook('log');
      const linha = { id: 'o1', tenantId: 'outro-tenant' };
      const query = jest.fn().mockResolvedValue(linha);
      const args = { where: { id: 'o1' } };

      const resultado = await tenantContext.runWithTenant('tenant-a', () =>
        guard({ model: 'Order', operation: 'findUnique', args, query }),
      );

      expect(resultado).toBe(linha);
      expect(query).toHaveBeenCalledWith({
        ...args,
        where: { id: 'o1', tenantId: 'tenant-a' },
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'Order', operation: 'findUnique', kind: 'result', count: 1 },
      ]);
    });

    it('conta tambem em modo enforce, antes de lancar', async () => {
      const { tenantContext, guard } = hook('enforce');
      const query = jest.fn().mockResolvedValue(null);

      await expect(
        tenantContext.runWithTenant('tenant-a', () =>
          guard({
            model: 'Order',
            operation: 'updateMany',
            args: { where: { tenantId: 'tenant-b' } },
            query,
          }),
        ),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);

      // A serie temporal nao pode mudar de significado quando o modo mudar.
      expect(readTenantGuardViolations()).toEqual([
        { model: 'Order', operation: 'updateMany', kind: 'args', count: 1 },
      ]);
    });

    it('acumula por modelo, operacao e tipo', async () => {
      const { tenantContext, guard } = hook('log');
      const run = (model: string, operation: string) =>
        tenantContext.runWithTenant('tenant-a', () =>
          guard({
            model,
            operation,
            args: { where: { tenantId: 'tenant-b' } },
            query: jest.fn().mockResolvedValue(null),
          }),
        );

      await run('Order', 'findMany');
      await run('Order', 'findMany');
      await run('User', 'findMany');

      expect(readTenantGuardViolations()).toEqual([
        { model: 'Order', operation: 'findMany', kind: 'args', count: 2 },
        { model: 'User', operation: 'findMany', kind: 'args', count: 1 },
      ]);
    });

    it('nao conta quando nao ha violacao', async () => {
      const { tenantContext, guard } = hook('enforce');

      await tenantContext.runWithTenant('tenant-a', () =>
        guard({
          model: 'Order',
          operation: 'findMany',
          args: { where: { tenantId: 'tenant-a' } },
          query: jest
            .fn()
            .mockResolvedValue([{ id: 'o1', tenantId: 'tenant-a' }]),
        }),
      );

      expect(readTenantGuardViolations()).toEqual([]);
    });
  });

  describe('resolveTenantGuardMode', () => {
    it('produção aceita canary/enforce e recusa log/off', () => {
      expect(resolveTenantGuardMode('canary', 'production')).toBe('canary');
      expect(resolveTenantGuardMode('enforce', 'production')).toBe('enforce');
      for (const mode of [undefined, 'log', 'off']) {
        expect(() => resolveTenantGuardMode(mode, 'production')).toThrow(
          InvalidTenantGuardModeError,
        );
      }
    });

    it('fora de produção preserva modos explícitos e usa enforce por padrão', () => {
      expect(resolveTenantGuardMode('off', 'development')).toBe('off');
      expect(resolveTenantGuardMode('log', 'test')).toBe('log');
      expect(resolveTenantGuardMode(undefined, 'development')).toBe('enforce');
      expect(resolveTenantGuardMode(undefined, 'test')).toBe('enforce');
    });

    it('modo off fora de produção é passthrough real, inclusive sem escopo', async () => {
      const { guard } = hook('off');
      const args = { where: { tenantId: 'tenant-b' } };
      const query = jest.fn().mockResolvedValue([{ tenantId: 'tenant-b' }]);

      await expect(
        guard({ model: 'User', operation: 'findMany', args, query }),
      ).resolves.toEqual([{ tenantId: 'tenant-b' }]);
      expect(query).toHaveBeenCalledWith(args);
      expect(readTenantGuardViolations()).toEqual([]);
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

  describe('seleção estrita somente pela policy', () => {
    const alheia = { id: 'x', tenantId: 'outro-tenant' };

    it.each([
      ['log', undefined],
      [
        'canary',
        JSON.stringify({
          version: 1,
          change_id: 'CHG-20260813-001',
          scopes: [{ tenant_id: TENANT_A, action: 'enforce' }],
        }),
      ],
    ] as const)(
      'lança em modo %s para public-store de controle forçado pela policy',
      async (mode, canaryScopes) => {
        const { guard, tenantContext } = hook(
          mode,
          undefined,
          undefined,
          canaryScopes,
        );
        const query = jest.fn().mockResolvedValue([alheia]);

        await tenantContext.open(async () => {
          tenantContext.bindPublicStoreTenant(TENANT_B, BRANCH_B);
          await expect(
            guard({ model: 'User', operation: 'findMany', args: {}, query }),
          ).rejects.toBeInstanceOf(TenantIsolationViolationError);
        });
      },
    );

    it('contraprova: a MESMA consulta HTTP interna apenas observa em log', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue([alheia]);

      await tenantContext.runWithTenant('meu-tenant', async () => {
        await expect(
          guard({ model: 'User', operation: 'findMany', args: {}, query }),
        ).resolves.toEqual([alheia]);
      });
    });

    it('conta a violação na requisição que a causou', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue([alheia]);

      await tenantContext.runWithTenant('meu-tenant', async () => {
        expect(tenantContext.isolationViolations()).toBe(0);
        await guard({ model: 'User', operation: 'findMany', args: {}, query });
        expect(tenantContext.isolationViolations()).toBe(1);
      });

      // Fora do contexto o contador não vaza para a próxima requisição.
      expect(tenantContext.isolationViolations()).toBe(0);
    });

    it('não contamina requisições vizinhas em concorrência', async () => {
      const { guard, tenantContext } = hook('log');
      const limpa = jest.fn().mockResolvedValue([{ id: 'y', tenantId: 'a' }]);
      const suja = jest.fn().mockResolvedValue([alheia]);

      // É exatamente aqui que o contador de nível de módulo falha: ele somaria
      // a violação de uma requisição no total da outra.
      const [violacoesA, violacoesB] = await Promise.all([
        tenantContext.runWithTenant('a', async () => {
          await guard({
            model: 'User',
            operation: 'findMany',
            args: {},
            query: limpa,
          });
          return tenantContext.isolationViolations();
        }),
        tenantContext.runWithTenant('b', async () => {
          await guard({
            model: 'User',
            operation: 'findMany',
            args: {},
            query: suja,
          });
          return tenantContext.isolationViolations();
        }),
      ]);

      expect({ violacoesA, violacoesB }).toEqual({
        violacoesA: 0,
        violacoesB: 1,
      });
    });

    it('SystemScope explícito de plataforma ignora seleção tenant anterior', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue([alheia]);

      await tenantContext.runWithTenant('meu-tenant', async () => {
        tenantContext.elevateToPlatform({
          subject: 'TestController.crossTenant',
          route: 'GET /platform/overview',
        });
        await expect(
          guard({ model: 'User', operation: 'findMany', args: {}, query }),
        ).resolves.toEqual([alheia]);
      });
    });
  });

  describe('hook', () => {
    const row = (tenantId: string) => ({ id: 'x', tenantId });

    it('worker sem contexto é bloqueado antes de tocar o banco', async () => {
      const { guard } = hook();
      const query = jest.fn().mockResolvedValue([row('other')]);
      await expect(
        guard({ model: 'User', operation: 'findMany', args: {}, query }),
      ).rejects.toBeInstanceOf(TenantScopeRequiredError);
      expect(query).not.toHaveBeenCalled();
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

    it('SystemScope de plataforma (super-admin) autoriza acesso global', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([row('other')]);
      await tenantContext.runWithTenant('mine', async () => {
        tenantContext.elevateToPlatform({
          subject: 'TestController.crossTenant',
          route: 'GET /platform/overview',
        });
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

  /**
   * Pre-flight de ESCRITA: a decisão sai da resposta (pós-efeito) e vai para
   * ANTES do banco gravar. As sondas rodam no client base; aqui elas são
   * roteirizadas para provar cada desfecho.
   */
  describe('pre-flight de escrita (sondas)', () => {
    const probes = (owner: string | null, foreign: boolean) => {
      const readRowTenant = jest.fn().mockResolvedValue(owner);
      const hasForeignRows = jest.fn().mockResolvedValue(foreign);
      const inheritedParentsBelongToTenant = jest.fn().mockResolvedValue(true);
      return { readRowTenant, hasForeignRows, inheritedParentsBelongToTenant };
    };

    it('enforce: updateMany cujo alcance cruza tenant lança ANTES do efeito', async () => {
      const sondas = probes(null, true);
      const { guard, tenantContext } = hook('enforce', sondas);
      const query = jest.fn();

      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'updateMany',
            args: { where: { id: 'alheio' }, data: { name: 'x' } },
            query,
          }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });

      expect(query).not.toHaveBeenCalled();
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'updateMany', kind: 'write', count: 1 },
      ]);
    });

    it('enforce: mesmo com a sonda cega, o where do conjunto sai reescopado (rede estrutural)', async () => {
      const { guard, tenantContext } = hook('enforce', probes(null, false));
      const query = jest.fn().mockResolvedValue({ count: 0 });

      await tenantContext.runWithTenant('mine', async () => {
        await guard({
          model: 'User',
          operation: 'deleteMany',
          args: { where: { id: 'alheio' } },
          query,
        });
      });

      expect(query).toHaveBeenCalledWith({
        where: { AND: [{ id: 'alheio' }, { tenantId: 'mine' }] },
      });
    });

    it('log: observa a violação, mas ainda reescopa o efeito', async () => {
      const sondas = probes(null, true);
      const { guard, tenantContext } = hook('log', sondas);
      const query = jest.fn().mockResolvedValue({ count: 1 });
      const args = { where: { id: 'alheio' }, data: { name: 'x' } };

      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({ model: 'User', operation: 'updateMany', args, query }),
        ).resolves.toEqual({ count: 1 });
        expect(tenantContext.isolationViolations()).toBe(1);
      });

      expect(query).toHaveBeenCalledWith({
        where: { AND: [{ id: 'alheio' }, { tenantId: 'mine' }] },
        data: { name: 'x' },
      });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'updateMany', kind: 'write', count: 1 },
      ]);
    });

    it('where já escopado não paga sonda, mas mantém o reescopo estrutural', async () => {
      const sondas = probes(null, true);
      const { guard, tenantContext } = hook('enforce', sondas);
      const args = { where: { tenantId: 'mine', status: 'OPEN' } };
      const query = jest.fn().mockResolvedValue({ count: 3 });

      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({ model: 'Order', operation: 'deleteMany', args, query }),
        ).resolves.toEqual({ count: 3 });
      });

      expect(sondas.hasForeignRows).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledWith({
        where: {
          AND: [{ tenantId: 'mine', status: 'OPEN' }, { tenantId: 'mine' }],
        },
      });
    });

    it('enforce: update de linha única de outro tenant lança ANTES do efeito', async () => {
      const sondas = probes('other', false);
      const { guard, tenantContext } = hook('enforce', sondas);
      const query = jest.fn();

      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'update',
            args: { where: { id: 'u1' }, data: { name: 'x' } },
            query,
          }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });

      expect(query).not.toHaveBeenCalled();
      expect(sondas.readRowTenant).toHaveBeenCalledWith('User', { id: 'u1' });
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'update', kind: 'write', count: 1 },
      ]);
    });

    it('log: update flagrado no pre-flight entrega e NÃO conta de novo no resultado', async () => {
      const sondas = probes('other', false);
      const { guard, tenantContext } = hook('log', sondas);
      const query = jest
        .fn()
        .mockResolvedValue({ id: 'u1', tenantId: 'other' });

      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'update',
            args: { where: { id: 'u1' }, data: { name: 'x' } },
            query,
          }),
        ).resolves.toEqual({ id: 'u1', tenantId: 'other' });
        expect(tenantContext.isolationViolations()).toBe(1);
      });

      // Uma violação real = uma contagem; a série não pode dobrar em log.
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'update', kind: 'write', count: 1 },
      ]);
      expect(query).toHaveBeenCalledWith({
        where: { id: 'u1', tenantId: 'mine' },
        data: { name: 'x' },
      });
    });

    it('sonda indisponível: a checagem de resultado continua como rede (update)', async () => {
      const { guard, tenantContext } = hook('enforce');
      const query = jest
        .fn()
        .mockResolvedValue({ id: 'u1', tenantId: 'other' });

      await tenantContext.runWithTenant('mine', async () => {
        await expect(
          guard({
            model: 'User',
            operation: 'update',
            args: { where: { id: 'u1' }, data: { name: 'x' } },
            query,
          }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });

      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'update', kind: 'result', count: 1 },
      ]);
    });
  });

  /**
   * Modelo GLOBAL no topo: a linha dele não tem tenantId, mas include/select
   * pode carregar filhos tenant-scoped de outro tenant.
   */
  describe('modelo global no topo com include/select', () => {
    it('bloqueia filho de outro tenant vindo por include', async () => {
      const { guard, tenantContext } = hook('enforce');
      const query = jest.fn().mockResolvedValue({
        id: 'tenant-b',
        users: [{ id: 'u-b', tenantId: 'tenant-b' }],
      });

      await tenantContext.runWithTenant('tenant-a', async () => {
        await expect(
          guard({
            model: 'Tenant',
            operation: 'findUnique',
            args: { where: { id: 'tenant-b' }, include: { users: true } },
            query,
          }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });

      expect(readTenantGuardViolations()).toEqual([
        { model: 'Tenant', operation: 'findUnique', kind: 'result', count: 1 },
      ]);
    });

    it('filhos do próprio tenant passam', async () => {
      const { guard, tenantContext } = hook('enforce');
      const resultado = {
        id: 'tenant-a',
        users: [{ id: 'u-a', tenantId: 'tenant-a' }],
      };
      const query = jest.fn().mockResolvedValue(resultado);

      await tenantContext.runWithTenant('tenant-a', async () => {
        await expect(
          guard({
            model: 'Tenant',
            operation: 'findUnique',
            args: { where: { id: 'tenant-a' }, include: { users: true } },
            query,
          }),
        ).resolves.toBe(resultado);
      });
    });

    it('modelo global sem include continua exigindo TenantScope', async () => {
      const { guard, tenantContext } = hook('enforce');
      const query = jest.fn().mockResolvedValue({ id: 'tenant-b' });

      await tenantContext.runWithTenant('tenant-a', async () => {
        await expect(
          guard({
            model: 'Tenant',
            operation: 'findUnique',
            args: { where: { id: 'tenant-b' } },
            query,
          }),
        ).resolves.toEqual({ id: 'tenant-b' });
      });
    });

    it('modelo global sem contexto falha fechado mesmo sem include/select', async () => {
      const { guard } = hook('enforce');
      const query = jest.fn().mockResolvedValue({ id: 'tenant-a' });

      await expect(
        guard({
          model: 'Tenant',
          operation: 'findUnique',
          args: { where: { id: 'tenant-a' } },
          query,
        }),
      ).rejects.toBeInstanceOf(TenantScopeRequiredError);
      expect(query).not.toHaveBeenCalled();
    });

    it('SystemScope de plataforma atravessa também o modelo global', async () => {
      const { guard, tenantContext } = hook('enforce');
      const query = jest.fn().mockResolvedValue({
        id: 'tenant-b',
        users: [{ id: 'u-b', tenantId: 'tenant-b' }],
      });

      await tenantContext.runWithTenant('tenant-a', async () => {
        tenantContext.elevateToPlatform({
          subject: 'TestController.crossTenant',
          route: 'GET /platform/overview',
        });
        await expect(
          guard({
            model: 'Tenant',
            operation: 'findUnique',
            args: { where: { id: 'tenant-b' }, include: { users: true } },
            query,
          }),
        ).resolves.toMatchObject({ id: 'tenant-b' });
      });
    });
  });

  describe('ausência de passthrough e SystemScope explícito', () => {
    it('nega toda operação tenant-scoped sem contexto', async () => {
      const { guard } = hook();
      const query = jest.fn().mockResolvedValue([]);

      await expect(
        guard({ model: 'User', operation: 'findMany', args: {}, query }),
      ).rejects.toBeInstanceOf(TenantScopeRequiredError);
      expect(query).not.toHaveBeenCalled();
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'findMany', kind: 'scope', count: 1 },
      ]);
    });

    it('SystemScope allowlisted permite job global deliberado', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([]);

      await tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Preparar e limpar tenants A e B no banco descartável',
        },
        async () => {
          await guard({
            model: 'User',
            operation: 'findMany',
            args: {},
            query,
          });
        },
      );

      expect(query).toHaveBeenCalledWith({});
      expect(readTenantGuardViolations()).toEqual([]);
    });
  });

  describe('modelos com escopo herdado', () => {
    const inheritedScopes: InheritedTenantScopes = new Map([
      [
        'RefreshToken',
        [{ relation: 'user', foreignKey: 'userId', target: 'User' }],
      ],
    ]);

    function inheritedHook(parentBelongs = true) {
      const probes: TenantGuardProbes = {
        readRowTenant: jest.fn().mockResolvedValue(null),
        hasForeignRows: jest.fn().mockResolvedValue(false),
        inheritedParentsBelongToTenant: jest
          .fn()
          .mockResolvedValue(parentBelongs),
      };
      return { ...hook('enforce', probes, inheritedScopes), probes };
    }

    it('não possui passthrough sem escopo e reescopa leitura por relação pai', async () => {
      const { guard, tenantContext } = inheritedHook();
      const query = jest.fn().mockResolvedValue(null);
      await expect(
        guard({
          model: 'RefreshToken',
          operation: 'findFirst',
          args: { where: { tokenHash: 'hash-b' } },
          query,
        }),
      ).rejects.toBeInstanceOf(TenantScopeRequiredError);

      await tenantContext.runWithTenant('tenant-a', () =>
        guard({
          model: 'RefreshToken',
          operation: 'findUnique',
          args: { where: { tokenHash: 'hash-b' } },
          query,
        }),
      );
      expect(query).toHaveBeenCalledWith({
        where: {
          tokenHash: 'hash-b',
          AND: [{ user: { tenantId: 'tenant-a' } }],
        },
      });
    });

    it('recusa create ligado a pai real de outro tenant', async () => {
      const { guard, tenantContext, probes } = inheritedHook(false);
      const query = jest.fn();
      await expect(
        tenantContext.runWithTenant('tenant-a', () =>
          guard({
            model: 'RefreshToken',
            operation: 'create',
            args: { data: { userId: 'user-b', tokenHash: 'hash-b' } },
            query,
          }),
        ),
      ).rejects.toBeInstanceOf(InheritedTenantScopeError);
      expect(query).not.toHaveBeenCalled();
      expect(probes.inheritedParentsBelongToTenant).toHaveBeenCalledWith(
        inheritedScopes.get('RefreshToken'),
        { userId: 'user-b', tokenHash: 'hash-b' },
        'tenant-a',
        true,
      );
    });

    it('assimila PrismaPromise lazy dentro da capability e chega uma vez ao engine', async () => {
      const tenantContext = new TenantContextService();
      let currentClient: unknown = {};
      const probes = createPrismaClientProbes(() => currentClient);
      const guard = createTenantGuardHook({
        tenantContext,
        mode: 'enforce',
        scopedModels: new Set(['User']),
        probes,
        logger: silentLogger,
      });
      const engine = jest
        .fn<Promise<{ tenantId: string }>, [unknown]>()
        .mockResolvedValue({ tenantId: 'tenant-a' });
      const lazyFindUnique = jest.fn((args: unknown) =>
        lazyPromise(() =>
          guard({
            model: 'User',
            operation: 'findUnique',
            args,
            query: engine,
          }),
        ),
      );
      currentClient = { user: { findUnique: lazyFindUnique } };
      const updateEngine = jest
        .fn<Promise<{ id: string; tenantId: string }>, [unknown]>()
        .mockResolvedValue({ id: 'user-a', tenantId: 'tenant-a' });

      await expect(
        tenantContext.runWithTenant('tenant-a', () =>
          guard({
            model: 'User',
            operation: 'update',
            args: { where: { id: 'user-a' }, data: { name: 'A' } },
            query: updateEngine,
          }),
        ),
      ).resolves.toMatchObject({ id: 'user-a' });

      expect(lazyFindUnique).toHaveBeenCalledTimes(1);
      expect(engine).toHaveBeenCalledTimes(1);
      expect(updateEngine).toHaveBeenCalledTimes(1);
    });

    it('sonda pais no mesmo tx uma unica vez sem recursao e rejeita cada pai de B', async () => {
      const kitchenScopes: InheritedTenantScopes = new Map([
        [
          'KitchenTicketItem',
          [
            {
              relation: 'kitchenTicket',
              foreignKey: 'kitchenTicketId',
              target: 'KitchenTicket',
            },
            {
              relation: 'orderItem',
              foreignKey: 'orderItemId',
              target: 'OrderItem',
            },
          ],
        ],
      ]);
      const tenantContext = new TenantContextService();
      const baseKitchenProbe = jest.fn().mockResolvedValue(null);
      const baseOrderItemProbe = jest.fn().mockResolvedValue(null);
      const kitchenEngine = jest.fn((args: unknown) => {
        const where = (args as { where: { id: string; tenantId: string } })
          .where;
        return Promise.resolve(
          where.id === 'ticket-a' && where.tenantId === 'tenant-a'
            ? { id: where.id }
            : null,
        );
      });
      const orderItemEngine = jest.fn((args: unknown) => {
        const where = (args as { where: { id: string; tenantId: string } })
          .where;
        return Promise.resolve(
          where.id === 'item-a' && where.tenantId === 'tenant-a'
            ? { id: where.id }
            : null,
        );
      });
      let currentClient: unknown = {
        kitchenTicket: { findFirst: baseKitchenProbe },
        orderItem: { findFirst: baseOrderItemProbe },
      };
      const probes = createPrismaClientProbes(() => currentClient);
      const guard = createTenantGuardHook({
        tenantContext,
        mode: 'enforce',
        scopedModels: new Set(['KitchenTicket', 'OrderItem']),
        inheritedScopes: kitchenScopes,
        probes,
        logger: silentLogger,
      });
      const txKitchenProbe = jest.fn((args: unknown) =>
        guard({
          model: 'KitchenTicket',
          operation: 'findFirst',
          args,
          query: kitchenEngine,
        }),
      );
      const txOrderItemProbe = jest.fn((args: unknown) =>
        guard({
          model: 'OrderItem',
          operation: 'findFirst',
          args,
          query: orderItemEngine,
        }),
      );
      currentClient = {
        kitchenTicket: { findFirst: txKitchenProbe },
        orderItem: { findFirst: txOrderItemProbe },
      };
      const createQuery = jest.fn().mockResolvedValue({ count: 1 });

      await expect(
        tenantContext.runWithTenant('tenant-a', () =>
          guard({
            model: 'KitchenTicketItem',
            operation: 'createMany',
            args: {
              data: [{ kitchenTicketId: 'ticket-a', orderItemId: 'item-a' }],
            },
            query: createQuery,
          }),
        ),
      ).resolves.toEqual({ count: 1 });
      expect(txKitchenProbe).toHaveBeenCalledTimes(1);
      expect(txOrderItemProbe).toHaveBeenCalledTimes(1);
      expect(kitchenEngine).toHaveBeenCalledTimes(1);
      expect(orderItemEngine).toHaveBeenCalledTimes(1);
      expect(baseKitchenProbe).not.toHaveBeenCalled();
      expect(baseOrderItemProbe).not.toHaveBeenCalled();

      for (const data of [
        { kitchenTicketId: 'ticket-b', orderItemId: 'item-a' },
        { kitchenTicketId: 'ticket-a', orderItemId: 'item-b' },
      ]) {
        await expect(
          tenantContext.runWithTenant('tenant-a', () =>
            guard({
              model: 'KitchenTicketItem',
              operation: 'createMany',
              args: { data: [data] },
              query: createQuery,
            }),
          ),
        ).rejects.toBeInstanceOf(InheritedTenantScopeError);
      }
      expect(createQuery).toHaveBeenCalledTimes(1);
    });

    it('protege o layout 3D pelo dono do FloorMap usando o contrato herdado real', async () => {
      const findParent = jest.fn(
        ({ where }: { where: { id: string; tenantId: string } }) =>
          Promise.resolve(
            where.id === 'map-a' && where.tenantId === 'tenant-a'
              ? { id: 'map-a' }
              : null,
          ),
      );
      const probes = createPrismaClientProbes(() => ({
        floorMap: { findFirst: findParent },
      }));
      const { guard, tenantContext } = hook(
        'enforce',
        probes,
        loadInheritedTenantScopes(),
      );
      const query = jest.fn().mockResolvedValue({ layout: {} });
      const read = {
        model: 'FloorMapStudio',
        operation: 'findUnique',
        args: { where: { floorMapId: 'map-a' } },
        query,
      };
      await expect(guard(read)).rejects.toBeInstanceOf(
        TenantScopeRequiredError,
      );
      expect(query).not.toHaveBeenCalled();

      await tenantContext.runWithTenant('tenant-a', () => guard(read));
      expect(query).toHaveBeenLastCalledWith({
        where: {
          floorMapId: 'map-a',
          AND: [{ floorMap: { tenantId: 'tenant-a' } }],
        },
      });

      const upsert = (floorMapId: string) =>
        tenantContext.runWithTenant('tenant-a', () =>
          guard({
            model: 'FloorMapStudio',
            operation: 'upsert',
            args: {
              where: { floorMapId },
              create: { floorMapId, layout: {} },
              update: { layout: {} },
            },
            query,
          }),
        );
      await expect(upsert('map-a')).resolves.toEqual({ layout: {} });
      expect(findParent).toHaveBeenLastCalledWith({
        where: { id: 'map-a', tenantId: 'tenant-a' },
        select: { id: true },
      });
      expect(query).toHaveBeenLastCalledWith({
        where: {
          floorMapId: 'map-a',
          AND: [{ floorMap: { tenantId: 'tenant-a' } }],
        },
        create: { floorMapId: 'map-a', layout: {} },
        update: { layout: {} },
      });
      await expect(upsert('map-b')).rejects.toBeInstanceOf(
        InheritedTenantScopeError,
      );
      expect(findParent).toHaveBeenLastCalledWith({
        where: { id: 'map-b', tenantId: 'tenant-a' },
        select: { id: true },
      });
      expect(query).toHaveBeenCalledTimes(2);
    });

    it('contrato cobre exatamente toda a classe inherited', () => {
      expect([...loadInheritedTenantScopes().keys()].sort()).toEqual([
        'AccountActionToken',
        'BillSplitItem',
        'FloorMapStudio',
        'KitchenTicketItem',
        'MenuVersionProduct',
        'MfaEnrollment',
        'MfaLoginChallenge',
        'MfaRecoveryCode',
        'MultiFactorCredential',
        'ProductComponent',
        'PurchaseOrderItem',
        'RefreshToken',
        'RolePermission',
      ]);
    });
  });

  describe('SQL cru com escopo obrigatório', () => {
    it('bloqueia raw SQL sem contexto', async () => {
      const { guard } = hook();
      const query = jest.fn();
      await expect(
        guard({
          operation: '$queryRaw',
          args: [['SELECT 1']],
          query,
        }),
      ).rejects.toBeInstanceOf(RawSqlTenantScopeError);
      expect(query).not.toHaveBeenCalled();
    });

    it('TenantScope exige tenantId como parâmetro, não texto interpolado', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([]);

      await tenantContext.runWithTenant('tenant-a', async () => {
        await expect(
          guard({
            operation: '$queryRawUnsafe',
            args: ['SELECT * FROM "Order" WHERE "tenantId" = tenant-a'],
            query,
          }),
        ).rejects.toBeInstanceOf(RawSqlTenantScopeError);

        await expect(
          guard({
            operation: '$queryRawUnsafe',
            args: ['SELECT * FROM "Order" WHERE "tenantId" = $1', 'tenant-a'],
            query,
          }),
        ).resolves.toEqual([]);

        await expect(
          guard({
            operation: '$queryRawUnsafe',
            args: [
              'SELECT * FROM "Order" WHERE "id" = $1 AND $2 = $2',
              'real-de-b',
              'tenant-a',
            ],
            query,
          }),
        ).rejects.toBeInstanceOf(RawSqlTenantScopeError);

        await expect(
          guard({
            operation: '$queryRawUnsafe',
            args: [
              'SELECT pg_advisory_xact_lock(hashtextextended($1, 0)) IS NULL AS "locked"',
              'lock:tenant-a:pedido',
            ],
            query,
          }),
        ).resolves.toEqual([]);

        // O SAVEPOINT do pedido de canal (H-1) passa em TenantScope.
        await expect(
          guard({
            operation: '$executeRaw',
            args: [Prisma.sql`SAVEPOINT channel_order_materialization`],
            query,
          }),
        ).resolves.toEqual([]);
      });
    });

    it('SystemScope allowlisted autoriza sonda global e deixa auditoria no contexto', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([{ ok: 1 }]);
      await tenantContext.runWithSystemScope(
        {
          name: 'test-fixture',
          owner: 'TenantIsolationTestHarness',
          reason: 'Validar SQL global em harness descartável de isolamento',
        },
        () =>
          expect(
            guard({ operation: '$queryRaw', args: [['SELECT 1']], query }),
          ).resolves.toEqual([{ ok: 1 }]),
      );
    });
  });

  describe('helpers de escopo', () => {
    it('withTenantScopedWhere preserva o filtro original em AND', () => {
      expect(
        withTenantScopedWhere({ where: { id: 'x' }, data: { a: 1 } }, 't1'),
      ).toEqual({
        where: { AND: [{ id: 'x' }, { tenantId: 't1' }] },
        data: { a: 1 },
      });
      expect(withTenantScopedWhere({}, 't1')).toEqual({
        where: { AND: [{}, { tenantId: 't1' }] },
      });
    });

    it('withTenantScopedUniqueWhere preserva chave única no topo', () => {
      expect(
        withTenantScopedUniqueWhere(
          { where: { id: 'real-de-b' }, data: { name: 'x' } },
          'tenant-a',
        ),
      ).toEqual({
        where: { id: 'real-de-b', tenantId: 'tenant-a' },
        data: { name: 'x' },
      });
    });

    it('SQL cru aceita somente predicado de tenant ou advisory lock puro', () => {
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          ['SELECT tenant-a', 'outro'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          ['SELECT * FROM "Order" WHERE "tenantId" = $1', 'tenant-a'],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          ['SELECT * FROM "Order" WHERE "tenantId" = $1 OR TRUE', 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [
            'SELECT * FROM "Order" WHERE "tenantId" = $1 UNION SELECT * FROM "Order"',
            'tenant-a',
          ],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          ['SELECT * FROM "Order" WHERE "tenantId" = $1; SELECT 1', 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          ['SELECT $1 WHERE $2 = $2', 'tenant-b', 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [
            'SELECT pg_advisory_xact_lock(hashtextextended($1, 0)) IS NULL AS "locked"',
            'lock:tenant-a:resource',
          ],
          'tenant-a',
        ),
      ).toBe('advisory-lock');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [
            Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${`idempotency-admission:tenant-a`}, 0)) IS NULL AS "locked"`,
          ],
          'tenant-a',
        ),
      ).toBe('advisory-lock');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          ['SELECT pg_advisory_xact_lock((SELECT count(*) FROM "User"))'],
          'tenant-a',
        ),
      ).toBeNull();
    });

    it('permite somente lock_timeout local e tornar a transacao read-only', () => {
      expect(
        resolveTenantRawSqlIntent(
          '$executeRaw',
          [Prisma.sql`SET LOCAL lock_timeout = '1000ms'`],
          'tenant-a',
        ),
      ).toBe('local-lock-timeout');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [Prisma.sql`SELECT set_config('lock_timeout', ${'1000ms'}, true)`],
          'tenant-a',
        ),
      ).toBe('local-lock-timeout');
      expect(
        resolveTenantRawSqlIntent(
          '$executeRaw',
          [Prisma.sql`SET TRANSACTION READ ONLY`],
          'tenant-a',
        ),
      ).toBe('read-only-transaction');
      for (const sql of [
        'SET TRANSACTION READ WRITE',
        'SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY',
        "SET lock_timeout = '1000ms'",
        'SET TRANSACTION READ ONLY; DELETE FROM "User"',
      ]) {
        expect(
          resolveTenantRawSqlIntent('$executeRawUnsafe', [sql], 'tenant-a'),
        ).toBeNull();
      }
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [Prisma.sql`SELECT set_config('lock_timeout', ${'1000ms'}, false)`],
          'tenant-a',
        ),
      ).toBeNull();
    });

    /*
     * H-1 (16/11/2026): o pedido de canal grava num SAVEPOINT para que a falha
     * de UM nao derrube o lote, e o webhook do parceiro chega em TenantScope.
     */
    it('permite somente SAVEPOINT, RELEASE SAVEPOINT e ROLLBACK TO SAVEPOINT com nome literal', () => {
      for (const sql of [
        Prisma.sql`SAVEPOINT channel_order_materialization`,
        Prisma.sql`RELEASE SAVEPOINT channel_order_materialization`,
        Prisma.sql`ROLLBACK TO SAVEPOINT channel_order_materialization`,
      ]) {
        expect(
          resolveTenantRawSqlIntent('$executeRaw', [sql], 'tenant-a'),
        ).toBe('savepoint');
      }
      expect(
        resolveTenantRawSqlIntent(
          '$executeRawUnsafe',
          ['savepoint ponto_1'],
          'tenant-a',
        ),
      ).toBe('savepoint');
      for (const sql of [
        'ROLLBACK',
        'COMMIT',
        'ROLLBACK TO channel_order_materialization',
        'RELEASE channel_order_materialization',
        'SAVEPOINT "ponto"',
        'SAVEPOINT ponto; DELETE FROM "User"',
        'SAVEPOINT ponto\nDELETE FROM "User"',
        'SAVEPOINT 1ponto',
      ]) {
        expect(
          resolveTenantRawSqlIntent('$executeRawUnsafe', [sql], 'tenant-a'),
        ).toBeNull();
      }
      // Nome por parametro nao e literal: recusado.
      expect(
        resolveTenantRawSqlIntent(
          '$executeRaw',
          [Prisma.sql`SAVEPOINT ${'ponto'}`],
          'tenant-a',
        ),
      ).toBeNull();
    });

    it('statement_timeout local é aceito nas duas formas e nada além dele', () => {
      expect(
        resolveTenantRawSqlIntent(
          '$executeRaw',
          [Prisma.sql`SET LOCAL statement_timeout = '8000ms'`],
          'tenant-a',
        ),
      ).toBe('local-statement-timeout');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [
            Prisma.sql`
              SELECT set_config(
                'statement_timeout',
                ${'2000ms'},
                true
              ) AS "statementTimeout"
            `,
          ],
          'tenant-a',
        ),
      ).toBe('local-statement-timeout');
      // Valor do parâmetro que não é uma duração não prova intenção nenhuma.
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [
            Prisma.sql`SELECT set_config('statement_timeout', ${`0; DROP TABLE "User"`}, true)`,
          ],
          'tenant-a',
        ),
      ).toBeNull();
      // O GUC é fixado no texto: search_path redirecionaria tabelas inteiras.
      expect(
        resolveTenantRawSqlIntent(
          '$executeRaw',
          [Prisma.sql`SET LOCAL search_path TO "public"`],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [Prisma.sql`SELECT set_config('search_path', ${'evil'}, true)`],
          'tenant-a',
        ),
      ).toBeNull();
      // Composição com segundo statement continua falhando fechada.
      expect(
        resolveTenantRawSqlIntent(
          '$executeRawUnsafe',
          [`SET LOCAL statement_timeout = '8000ms'; SELECT 1`],
          'tenant-a',
        ),
      ).toBeNull();
      // `set_config` sem escopo local contaminaria a conexão do pool.
      expect(
        resolveTenantRawSqlIntent(
          '$queryRaw',
          [
            Prisma.sql`SELECT set_config('statement_timeout', ${'2000ms'}, false)`,
          ],
          'tenant-a',
        ),
      ).toBeNull();
    });

    /**
     * COMENTARIO DE SQL: a limpeza nao pode abrir uma porta, e o jeito de
     * provar isso e atacar por dentro.
     *
     * O QUE ACONTECEU. Ate 26/08/2026 o classificador recusava QUALQUER
     * statement que contivesse `--` ou uma sequencia de bloco, sem tentar ler.
     * Era honesto enquanto ninguem soubesse separar comentario de codigo, e
     * custou caro: o SELECT de `PaymentCharge` que decide se cancelar uma
     * entrega exige estorno PROVA o tenant e carrega cinco linhas de comentario
     * explicando a escolha dos trilhos. Resultado, em producao: cancelar
     * qualquer entrega com conta morria com `RawSqlTenantScopeError`, um erro
     * sem mapeamento HTTP — 500 opaco onde o dominio tinha um 409 pronto.
     *
     * A limpeza agora entrega ao classificador o que o Postgres REALMENTE
     * executa. O risco de fazer isso e inverter o sinal: apagar de menos ainda
     * recusa demais (barulhento, e alguem conserta), mas apagar DE MAIS aceita
     * um statement perigoso — o `OR TRUE` some da vista do classificador e
     * continua indo para o banco. Estes casos existem para prender essa
     * inversao, e o par de linhas comentada/executada e o coracao deles.
     */
    it('comentario de SQL some da classificacao sem esconder o que o banco executa', () => {
      const scoped = 'SELECT * FROM "Order" WHERE "tenantId" = $1';

      // O caso que estava quebrado: predicado provado, comentario ao lado.
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [
            `${scoped}\n  -- os DOIS trilhos, e nao a constante antiga`,
            'tenant-a',
          ],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [
            `SELECT * FROM "Order" /* por que os dois */ WHERE "tenantId" = $1`,
            'tenant-a',
          ],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');

      /*
       * O PAR QUE IMPORTA. No Postgres `--` acaba no fim da LINHA, e a
       * normalizacao troca `\n` por espaco DEPOIS. Se a limpeza rodasse sobre o
       * texto normalizado, o `OR TRUE` da linha seguinte pareceria comentado —
       * sumiria da classificacao e iria para o banco assim mesmo. Este e o
       * unico jeito de a limpeza virar bypass, e as duas linhas abaixo o
       * prendem: comentado passa, executado nao.
       */
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} /* OR TRUE */`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} -- nota\n OR TRUE`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} -- nota\n UNION SELECT * FROM "Order"`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} -- nota\n ; SELECT 1`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();

      /*
       * `--` DENTRO DE LITERAL: o tokenizador acerta, e o statement e recusado
       * mesmo assim — de proposito, e vale registrar por que.
       *
       * O tokenizador NAO apaga nada ali dentro: `'-- x'` e texto, e apagar
       * inventaria um SQL que ninguem escreveu (levando o predicado junto).
       * Como consequencia o `--` SOBREVIVE ate `hasTenantPredicate`, que recusa
       * qualquer texto com `--`, `/*`, `*` + `/` ou `;` — e o veredito final e
       * `null`.
       *
       * Isso e recusa por conservadorismo, nao defeito: escrever um literal com
       * `--` em SQL cru fica indisponivel, e o call site usa o ORM. O que
       * importa e a DIRECAO do erro — o guarda erra recusando, nunca aceitando.
       * Se um dia esta linha comecar a devolver `tenant-predicate`, alguem
       * afrouxou o classificador e este caso e quem avisa.
       */
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [
            `SELECT * FROM "Order" WHERE "note" = '-- nao e comentario' AND "tenantId" = $1`,
            'tenant-a',
          ],
          'tenant-a',
        ),
      ).toBeNull();
      // E o mesmo literal SEM `--` passa: nao e o literal que incomoda.
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [
            `SELECT * FROM "Order" WHERE "note" = 'texto' AND "tenantId" = $1`,
            'tenant-a',
          ],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');

      // FECHA FECHADO no que nao sabe tokenizar. `null` aqui e recusa, e recusa
      // e o lado seguro de errar: literal aberto, bloco aberto, bloco aninhado
      // sem fechar, e `$` solto (dollar-quoting) nao viram "aceito por duvida".
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} -- nota\n AND "note" = 'aberto`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} /* aberto`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} /* a /* b */`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBeNull();
      // Bloco ANINHADO e fechado nos dois niveis: o Postgres aninha, entao
      // contar profundidade e o unico jeito de achar o fechamento certo.
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [`${scoped} /* a /* b */ c */`, 'tenant-a'],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');

      // Sem comentario nenhum o texto sai byte a byte igual — o comportamento
      // de antes desta limpeza continua exatamente onde estava.
      expect(
        resolveTenantRawSqlIntent(
          '$queryRawUnsafe',
          [scoped, 'tenant-a'],
          'tenant-a',
        ),
      ).toBe('tenant-predicate');
    });

    it('findForeignTenantId acha tenant alheio em qualquer profundidade e ignora o próprio', () => {
      const proprio = {
        users: [{ tenantId: 't1', roles: [{ role: { tenantId: 't1' } }] }],
      };
      const alheio = {
        users: [{ tenantId: 't1', roles: [{ role: { tenantId: 't2' } }] }],
      };
      expect(findForeignTenantId(proprio, 't1')).toBe(false);
      expect(findForeignTenantId(alheio, 't1')).toBe(true);
      expect(findForeignTenantId(null, 't1')).toBe(false);
      expect(findForeignTenantId({ createdAt: new Date() }, 't1')).toBe(false);
    });
  });
});

function lazyPromise<TResult>(
  operation: () => Promise<TResult>,
): Promise<TResult> {
  return {
    then: <TFulfilled = TResult, TRejected = never>(
      onFulfilled?:
        ((value: TResult) => TFulfilled | PromiseLike<TFulfilled>) | null,
      onRejected?:
        ((reason: unknown) => TRejected | PromiseLike<TRejected>) | null,
    ) => operation().then(onFulfilled, onRejected),
  } as unknown as Promise<TResult>;
}

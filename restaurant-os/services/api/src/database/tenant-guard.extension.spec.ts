import { TenantContextService } from './tenant-context.service';
import {
  collectExplicitTenantIds,
  createTenantGuardHook,
  findForeignTenantId,
  loadTenantScopedModels,
  readTenantGuardPassthroughs,
  readTenantGuardViolations,
  resetTenantGuardPassthroughs,
  resetTenantGuardViolations,
  resolveTenantGuardMode,
  TenantIsolationViolationError,
  withTenantScopedWhere,
  type TenantGuardProbes,
} from './tenant-guard.extension';

const silentLogger = { error: jest.fn(), warn: jest.fn() };

function hook(
  mode: 'off' | 'log' | 'enforce' = 'enforce',
  probes?: TenantGuardProbes,
) {
  const tenantContext = new TenantContextService();
  const guard = createTenantGuardHook({
    tenantContext,
    mode,
    scopedModels: new Set(['User', 'Order']),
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
      expect(query).toHaveBeenCalledWith(args);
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

  /**
   * `TENANT_GUARD_MODE` é `log` em produção por causa da dívida de consultas sem
   * escopo herdada das rotas autenticadas. A superfície pública anônima resolve
   * o tenant a partir de entrada do visitante — o vetor exato que este guard
   * existe para pegar — e não pode herdar essa tolerância.
   */
  describe('isolamento estrito por requisição', () => {
    const alheia = { id: 'x', tenantId: 'outro-tenant' };

    it('lança em modo log quando a requisição pediu isolamento estrito', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue([alheia]);

      await tenantContext.runWithTenant('meu-tenant', async () => {
        tenantContext.enforceStrictIsolation();
        await expect(
          guard({ model: 'User', operation: 'findMany', args: {}, query }),
        ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      });
    });

    it('contraprova: a MESMA consulta apenas registra sem o pedido estrito', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue([alheia]);

      // Sem esta contraprova, o teste acima passaria mesmo que o modo `log`
      // tivesse virado `enforce` para todo mundo por engano.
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

    it('estrito não afrouxa o bypass legítimo de plataforma', async () => {
      const { guard, tenantContext } = hook('log');
      const query = jest.fn().mockResolvedValue([alheia]);

      await tenantContext.runWithTenant('meu-tenant', async () => {
        tenantContext.elevateToPlatform();
        tenantContext.enforceStrictIsolation();
        await expect(
          guard({ model: 'User', operation: 'findMany', args: {}, query }),
        ).resolves.toEqual([alheia]);
      });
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

  /**
   * Pre-flight de ESCRITA: a decisão sai da resposta (pós-efeito) e vai para
   * ANTES do banco gravar. As sondas rodam no client base; aqui elas são
   * roteirizadas para provar cada desfecho.
   */
  describe('pre-flight de escrita (sondas)', () => {
    const probes = (owner: string | null, foreign: boolean) => {
      const readRowTenant = jest.fn().mockResolvedValue(owner);
      const hasForeignRows = jest.fn().mockResolvedValue(foreign);
      return { readRowTenant, hasForeignRows };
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

    it('log: entrega o efeito com os args ORIGINAIS e conta a violação uma vez', async () => {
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

      // Observar sem alterar: nada de where reescopado em modo log.
      expect(query).toHaveBeenCalledWith(args);
      expect(readTenantGuardViolations()).toEqual([
        { model: 'User', operation: 'updateMany', kind: 'write', count: 1 },
      ]);
    });

    it('where já escopado no topo (tenantId próprio) não paga sonda nem reescopo', async () => {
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
      expect(query).toHaveBeenCalledWith(args);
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

    it('sem include/select não há varredura: leitura chata de modelo global é grátis', async () => {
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

    it('bypass de plataforma atravessa também o modelo global', async () => {
      const { guard, tenantContext } = hook('enforce');
      const query = jest.fn().mockResolvedValue({
        id: 'tenant-b',
        users: [{ id: 'u-b', tenantId: 'tenant-b' }],
      });

      await tenantContext.runWithTenant('tenant-a', async () => {
        tenantContext.elevateToPlatform();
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

  describe('contagem de passthrough sem contexto', () => {
    beforeEach(() => resetTenantGuardPassthroughs());

    it('conta modelo × operação quando não há contexto ALS', async () => {
      const { guard } = hook();
      const query = jest.fn().mockResolvedValue([]);

      await guard({ model: 'User', operation: 'findMany', args: {}, query });
      await guard({ model: 'User', operation: 'findMany', args: {}, query });
      await guard({ model: 'Order', operation: 'deleteMany', args: {}, query });

      expect(readTenantGuardPassthroughs()).toEqual([
        { model: 'Order', operation: 'deleteMany', count: 1 },
        { model: 'User', operation: 'findMany', count: 2 },
      ]);
    });

    it('não conta requisição com tenant nem bypass de plataforma', async () => {
      const { guard, tenantContext } = hook();
      const query = jest.fn().mockResolvedValue([]);

      await tenantContext.runWithTenant('mine', async () => {
        await guard({
          model: 'User',
          operation: 'findMany',
          args: { where: { tenantId: 'mine' } },
          query,
        });
        tenantContext.elevateToPlatform();
        await guard({ model: 'User', operation: 'findMany', args: {}, query });
      });

      expect(readTenantGuardPassthroughs()).toEqual([]);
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

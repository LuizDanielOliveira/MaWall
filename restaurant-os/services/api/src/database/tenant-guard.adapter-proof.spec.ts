import { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import { validateEnv } from '../config/env.schema';
import { tenantGuardEntrypointIssues } from '../config/tenant-guard-entrypoint';
import {
  createTenantGuardTransactionInvoker,
  PrismaService,
} from './prisma.service';
import { TenantContextService } from './tenant-context.service';
import {
  createPrismaClientProbes,
  createTenantGuardHook,
  InheritedTenantScopeError,
  loadInheritedTenantScopes,
  loadTenantScopedModels,
  RawSqlTenantScopeError,
  readTenantGuardActions,
  readTenantGuardViolations,
  resetTenantGuardViolations,
  TenantIsolationViolationError,
  TenantScopeRequiredError,
  type TenantGuardMode,
  type TenantGuardProbes,
} from './tenant-guard.extension';
import {
  InvalidTenantGuardModeError,
  parseTenantGuardCanaryConfig,
  resolveTenantGuardMode,
  TenantGuardCanaryConfigurationError,
  TenantGuardPolicy,
} from './tenant-guard.policy';

/**
 * TEN-GUARD-001 (perfil HIGH_INTEGRITY / EXTERNAL_ADAPTER).
 *
 * A "integracao externa" do guard de tenant e a configuracao de modo e de
 * canario que chega do ambiente (TENANT_GUARD_MODE, TENANT_GUARD_CANARY_SCOPES).
 * A porta e o leitor de configuracao; o banco e a porta `query` do hook, e as
 * sondas pre-efeito sao a segunda porta. Tudo aqui roda sem Postgres: as portas
 * sao fakes em memoria que registram cada chamada, e o guard so fala com as
 * interfaces.
 *
 * REGRA DESTA PROVA: o teste nunca injeta o modo diretamente no hook. O modo
 * sai da porta, atravessa o `TenantContextService` e so entao chega ao guard:
 * inclusive na metade que decide se o guard EXISTE (`PrismaService`), que e
 * exercitada pelo construtor de producao.
 *
 * Prova NEGATIVE_AUTH e REAL_DATABASE ja existem com Postgres real em
 * `tenant-guard.integration.spec.ts`.
 */

const TENANT_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BRANCH_A = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CHANGE_ID = 'CHG-20260823-TEN-GUARD-001';
/** Porta 1 nunca aceita conexao: nenhuma prova daqui pode encostar em banco. */
const UNREACHABLE_DATABASE_URL =
  'postgresql://nobody@127.0.0.1:1/mawall_test_tenguard001aaa';

const silentLogger = {
  error: jest.fn<void, [message: string]>(),
  warn: jest.fn<void, [message: string]>(),
};

/**
 * FAKE_ADAPTER da porta de configuracao: devolve somente o que foi semeado e
 * registra cada chave lida. Expoe as duas funcoes que o codigo de producao
 * chama no ConfigService do Nest (`get` para o guard, `getOrThrow` para o
 * PrismaService) e nada alem disso.
 */
type ConfigPort = {
  get: (key: string, fallback?: unknown) => unknown;
  getOrThrow: (key: string) => unknown;
};

function fakeConfigPort(values: Record<string, string | undefined>) {
  const reads: string[] = [];
  const port: ConfigPort = {
    get: (key, fallback) => {
      reads.push(key);
      return values[key] ?? fallback;
    },
    getOrThrow: (key) => {
      reads.push(key);
      const value = values[key];
      if (value === undefined) throw new Error(`CONFIG_KEY_MISSING ${key}`);
      return value;
    },
  };
  return { reads, config: port as unknown as ConfigService };
}

/** Le a policy da instancia que o PrismaService realmente usa. */
type GuardPolicyReader = {
  tenantContext: Pick<TenantContextService, 'guardDescriptor'>;
};

function canaryJson(
  scopes: Array<{
    tenant_id: string;
    branch_id?: string;
    action: 'observe' | 'enforce';
  }>,
) {
  return JSON.stringify({ version: 1, change_id: CHANGE_ID, scopes });
}

/** FAKE_ADAPTER das sondas pre-efeito: responde de tabela e registra chamadas. */
function fakeProbes(owners: Record<string, string>) {
  const calls: Array<{ probe: keyof TenantGuardProbes; args: unknown[] }> = [];
  const probes: TenantGuardProbes = {
    readRowTenant: (model, where) => {
      calls.push({ probe: 'readRowTenant', args: [model, where] });
      const id =
        where && typeof where === 'object'
          ? (where as { id?: unknown }).id
          : undefined;
      return Promise.resolve(
        typeof id === 'string' ? (owners[id] ?? null) : null,
      );
    },
    hasForeignRows: (model, where, tenantId) => {
      calls.push({ probe: 'hasForeignRows', args: [model, where, tenantId] });
      const id =
        where && typeof where === 'object'
          ? (where as { id?: unknown }).id
          : undefined;
      const owner = typeof id === 'string' ? owners[id] : undefined;
      return Promise.resolve(owner !== undefined && owner !== tenantId);
    },
    inheritedParentsBelongToTenant: (
      edges,
      data,
      tenantId,
      requireEveryEdge,
    ) => {
      calls.push({
        probe: 'inheritedParentsBelongToTenant',
        args: [edges.map((edge) => edge.foreignKey), tenantId],
      });
      if (!data || typeof data !== 'object') {
        return Promise.resolve(!requireEveryEdge);
      }
      const record = data as Record<string, unknown>;
      for (const edge of edges) {
        const foreignId = record[edge.foreignKey];
        if (typeof foreignId !== 'string') {
          if (requireEveryEdge) return Promise.resolve(false);
          continue;
        }
        if (owners[foreignId] !== tenantId) return Promise.resolve(false);
      }
      return Promise.resolve(true);
    },
  };
  return { calls, probes };
}

/**
 * FAKE_ADAPTER da porta de banco: um livro-razao em memoria. Cada chamada que
 * chega e um "efeito" registrado; o guard decide ANTES de chamar.
 */
function fakeLedger() {
  const effects: Array<{ operation: string; args: unknown }> = [];
  const port = (operation: string, result: unknown) =>
    jest.fn((args: unknown) => {
      effects.push({ operation, args });
      return Promise.resolve(result);
    });
  return { effects, port };
}

/**
 * Monta o guard SOMENTE a partir da porta: o modo do hook e lido de volta do
 * `TenantContextService`, nunca copiado do literal do caso. Modelos escopados e
 * escopos herdados vem das mesmas fontes de verdade que o PrismaService usa.
 */
function guardWith(input: {
  mode: TenantGuardMode;
  canaryScopes?: string;
  nodeEnv?: string;
  probes?: TenantGuardProbes;
}) {
  const { config, reads } = fakeConfigPort({
    TENANT_GUARD_MODE: input.mode,
    TENANT_GUARD_CANARY_SCOPES: input.canaryScopes,
    NODE_ENV: input.nodeEnv ?? 'test',
  });
  const tenantContext = new TenantContextService(config);
  const mode = tenantContext.guardDescriptor().mode;
  const guard = createTenantGuardHook({
    tenantContext,
    mode,
    scopedModels: loadTenantScopedModels(),
    inheritedScopes: loadInheritedTenantScopes(),
    logger: silentLogger,
    probes: input.probes,
  });
  return { tenantContext, guard, reads, mode };
}

const ENV_BASE = {
  DATABASE_URL: 'postgresql://user@localhost:5432/db',
  JWT_ACCESS_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
  NODE_ENV: 'development',
};

describe('TEN-GUARD-001 tenant guard adapter proof', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetTenantGuardViolations();
  });

  describe('CONTRACT', () => {
    it('CONTRACT: toda operacao em modelo tenant-scoped sem TenantScope e recusada com erro tipado antes de tocar a porta', async () => {
      const { tenantContext, guard, mode } = guardWith({ mode: 'enforce' });
      expect(mode).toBe('enforce');
      const ledger = fakeLedger();
      const operations = [
        'findMany',
        'findUnique',
        'create',
        'update',
        'updateMany',
        'delete',
        'deleteMany',
        'count',
      ];

      for (const operation of operations) {
        const query = ledger.port(operation, { id: 'o1', tenantId: TENANT_A });
        // Requisicao aberta pelo middleware, mas nenhum guard de auth vinculou.
        await expect(
          tenantContext.open(() =>
            guard({ model: 'Order', operation, args: {}, query }),
          ),
        ).rejects.toMatchObject({
          name: 'TenantScopeRequiredError',
          model: 'Order',
          operation,
        });
        // Fora de qualquer contexto (worker/seed sem ALS).
        await expect(
          guard({ model: 'Order', operation, args: {}, query }),
        ).rejects.toBeInstanceOf(TenantScopeRequiredError);
      }
      await expect(
        guard({
          operation: '$queryRaw',
          args: { strings: ['SELECT 1'], values: [] },
          query: ledger.port('$queryRaw', []),
        }),
      ).rejects.toBeInstanceOf(RawSqlTenantScopeError);

      expect(ledger.effects).toEqual([]);
      // Serie EXATA: contagem por operacao, sem `every` sobre lista vazia - se
      // o contador parar de registrar, a comparacao cai junto.
      const violations = readTenantGuardViolations();
      expect(violations).toHaveLength(operations.length + 1);
      expect(violations).toEqual(
        expect.arrayContaining([
          { model: '$raw', operation: '$queryRaw', kind: 'scope', count: 1 },
          ...operations.map((operation) => ({
            model: 'Order',
            operation,
            kind: 'scope' as const,
            count: 2,
          })),
        ]),
      );
    });

    it('CONTRACT: modos e transicoes off->log->canary->enforce mudam somente a acao, nunca a forma da decisao', async () => {
      const foreignRow = { id: 'o-b', tenantId: TENANT_B };
      const args = { where: { id: 'o-b' } };
      const canary = canaryJson([{ tenant_id: TENANT_A, action: 'enforce' }]);

      // off: desligamento explicito fora de producao, porta recebe args crus.
      const off = guardWith({ mode: 'off' });
      expect(off.mode).toBe('off');
      const offQuery = jest.fn().mockResolvedValue(foreignRow);
      await expect(
        off.tenantContext.runWithTenant(TENANT_A, () =>
          off.guard({
            model: 'Order',
            operation: 'findUnique',
            args,
            query: offQuery,
          }),
        ),
      ).resolves.toBe(foreignRow);
      expect(offQuery).toHaveBeenCalledWith(args);

      // log: observa, reescopa por construcao e registra sem ids no log.
      const log = guardWith({ mode: 'log' });
      expect(log.mode).toBe('log');
      const logQuery = jest.fn().mockResolvedValue(foreignRow);
      await expect(
        log.tenantContext.runWithTenant(TENANT_A, () =>
          log.guard({
            model: 'Order',
            operation: 'findUnique',
            args,
            query: logQuery,
          }),
        ),
      ).resolves.toBe(foreignRow);
      expect(logQuery).toHaveBeenCalledWith({
        where: { id: 'o-b', tenantId: TENANT_A },
      });
      expect(silentLogger.error).toHaveBeenCalledTimes(1);
      const logged = silentLogger.error.mock.calls[0][0];
      expect(JSON.parse(logged)).toEqual({
        event: 'tenant_guard_violation',
        model: 'Order',
        operation: 'findUnique',
        kind: 'result',
        mode: 'log',
      });
      expect(logged).not.toContain(TENANT_A);
      expect(logged).not.toContain(TENANT_B);

      // canary: a selecao do tenant A e enforce; o controle B segue observando.
      const canaryGuard = guardWith({ mode: 'canary', canaryScopes: canary });
      expect(canaryGuard.mode).toBe('canary');
      await expect(
        canaryGuard.tenantContext.runWithTenantScope(
          { tenantId: TENANT_A, branchId: null, source: 'http-jwt' },
          () =>
            canaryGuard.guard({
              model: 'Order',
              operation: 'findUnique',
              args,
              query: jest.fn().mockResolvedValue(foreignRow),
            }),
        ),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);
      await expect(
        canaryGuard.tenantContext.runWithTenantScope(
          { tenantId: TENANT_B, branchId: null, source: 'http-jwt' },
          () =>
            canaryGuard.guard({
              model: 'Order',
              operation: 'findUnique',
              args,
              query: jest
                .fn()
                .mockResolvedValue({ id: 'o-a', tenantId: TENANT_A }),
            }),
        ),
      ).resolves.toEqual({ id: 'o-a', tenantId: TENANT_A });

      // enforce: global.
      const enforce = guardWith({ mode: 'enforce' });
      await expect(
        enforce.tenantContext.runWithTenant(TENANT_A, () =>
          enforce.guard({
            model: 'Order',
            operation: 'findUnique',
            args,
            query: jest.fn().mockResolvedValue(foreignRow),
          }),
        ),
      ).rejects.toBeInstanceOf(TenantIsolationViolationError);

      expect(readTenantGuardActions()).toEqual([
        { action: 'observe', count: 2 },
        { action: 'enforce', count: 2 },
      ]);

      // Descritor operacional: hash no lugar de ids, em todos os modos.
      expect(off.tenantContext.guardDescriptor()).toEqual({
        mode: 'off',
        changeId: null,
        scopeHash: 'sha256:observe',
        scopeCount: 0,
      });
      expect(log.tenantContext.guardDescriptor().scopeHash).toBe(
        'sha256:observe',
      );
      expect(enforce.tenantContext.guardDescriptor()).toEqual({
        mode: 'enforce',
        changeId: null,
        scopeHash: 'sha256:global',
        scopeCount: 0,
      });
      const canaryDescriptor = canaryGuard.tenantContext.guardDescriptor();
      expect(canaryDescriptor.scopeHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(canaryDescriptor).toEqual({
        mode: 'canary',
        changeId: CHANGE_ID,
        scopeHash: canaryDescriptor.scopeHash,
        scopeCount: 1,
      });
      expect(JSON.stringify(canaryDescriptor)).not.toContain(TENANT_A);

      // Transicao para producao: off/log nunca sobem; canary/enforce sobem.
      expect(() => resolveTenantGuardMode('off', 'production')).toThrow(
        InvalidTenantGuardModeError,
      );
      expect(() => resolveTenantGuardMode('log', 'production')).toThrow(
        InvalidTenantGuardModeError,
      );
      expect(resolveTenantGuardMode('canary', 'production')).toBe('canary');
      expect(resolveTenantGuardMode('enforce', 'production')).toBe('enforce');
      expect(resolveTenantGuardMode(undefined, 'test')).toBe('enforce');
    });

    it('CONTRACT: a selecao do canario e imutavel, tipada e resolve branch exata > tenant > default com public-store sempre enforce', () => {
      const policy = new TenantGuardPolicy({
        configuredMode: 'canary',
        nodeEnvironment: 'production',
        canaryScopes: canaryJson([
          { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
          { tenant_id: TENANT_B, action: 'observe' },
        ]),
      });
      const branch = policy.select({
        tenantId: TENANT_A,
        branchId: BRANCH_A,
        source: 'http-jwt',
      });
      expect(branch).toEqual({
        action: 'enforce',
        source: 'http-jwt',
        matched: 'branch',
        scopeHash: policy.descriptor().scopeHash,
        changeId: CHANGE_ID,
      });
      expect(Object.isFrozen(branch)).toBe(true);
      expect(
        policy.select({ tenantId: TENANT_B, branchId: null, source: 'kafka' }),
      ).toMatchObject({ action: 'observe', matched: 'tenant' });
      expect(
        policy.select({
          tenantId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
          branchId: null,
          source: 'internal',
        }),
      ).toMatchObject({ action: 'observe', matched: 'default' });
      expect(
        policy.select({
          tenantId: TENANT_B,
          branchId: BRANCH_A,
          source: 'public-store',
        }),
      ).toMatchObject({ action: 'enforce', matched: 'public-forced' });
      // Canario de filial nao se amplia para o tenant inteiro: fluxo sem branch
      // fica indisponivel com erro de codigo estavel.
      expect(() =>
        policy.select({
          tenantId: TENANT_A,
          branchId: null,
          source: 'internal',
        }),
      ).toThrow('TENANT_GUARD_CANARY_BRANCH_CONTEXT_REQUIRED');
      expect(() =>
        policy.select({
          tenantId: 'nao-uuid',
          branchId: null,
          source: 'internal',
        }),
      ).toThrow('TENANT_GUARD_SCOPE_IDENTIFIER_INVALID');
    });

    it('CONTRACT: modelo herdado (sem tenantId proprio) usa o mapa do contrato: leitura filtrada pelo pai, criacao com pai alheio recusada, sem escopo nem le', async () => {
      const edges = loadInheritedTenantScopes().get('RefreshToken');
      expect(edges).toEqual([
        { relation: 'user', foreignKey: 'userId', target: 'User' },
      ]);
      const { calls, probes } = fakeProbes({
        'u-a': TENANT_A,
        'u-b': TENANT_B,
      });
      const { tenantContext, guard } = guardWith({ mode: 'enforce', probes });
      const ledger = fakeLedger();

      // Sem escopo: nem chega a consultar o pai.
      await expect(
        tenantContext.open(() =>
          guard({
            model: 'RefreshToken',
            operation: 'findMany',
            args: {},
            query: ledger.port('findMany', []),
          }),
        ),
      ).rejects.toBeInstanceOf(TenantScopeRequiredError);
      expect(ledger.effects).toEqual([]);
      expect(calls).toEqual([]);

      // Leitura: o where sai filtrado pela relacao obrigatoria do contrato.
      await tenantContext.runWithTenant(TENANT_A, () =>
        guard({
          model: 'RefreshToken',
          operation: 'findMany',
          args: { where: { revokedAt: null } },
          query: ledger.port('findMany', []),
        }),
      );
      expect(ledger.effects).toEqual([
        {
          operation: 'findMany',
          args: {
            where: {
              AND: [{ revokedAt: null }, { user: { tenantId: TENANT_A } }],
            },
          },
        },
      ]);

      // Criacao pendurada no pai de outro tenant: recusada antes do efeito.
      await expect(
        tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'RefreshToken',
            operation: 'create',
            args: { data: { userId: 'u-b', tokenHash: 'HASH' } },
            query: ledger.port('create', { id: 'r-1' }),
          }),
        ),
      ).rejects.toBeInstanceOf(InheritedTenantScopeError);
      expect(ledger.effects).toHaveLength(1);

      // Criacao no proprio pai: passa, e o efeito chega inteiro.
      await expect(
        tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'RefreshToken',
            operation: 'create',
            args: { data: { userId: 'u-a', tokenHash: 'HASH' } },
            query: ledger.port('create', { id: 'r-2' }),
          }),
        ),
      ).resolves.toEqual({ id: 'r-2' });
      expect(ledger.effects[1]).toEqual({
        operation: 'create',
        args: { data: { userId: 'u-a', tokenHash: 'HASH' } },
      });
      expect(calls).toEqual([
        {
          probe: 'inheritedParentsBelongToTenant',
          args: [['userId'], TENANT_A],
        },
        {
          probe: 'inheritedParentsBelongToTenant',
          args: [['userId'], TENANT_A],
        },
      ]);
      expect(readTenantGuardViolations()).toEqual([
        { model: 'RefreshToken', operation: 'create', kind: 'args', count: 1 },
        {
          model: 'RefreshToken',
          operation: 'findMany',
          kind: 'scope',
          count: 1,
        },
      ]);
    });

    it('CONTRACT: erros tipados por classe de falha nunca carregam id de outro tenant nem o JSON de escopos', async () => {
      const rawScopes = canaryJson([
        { tenant_id: TENANT_A, action: 'enforce' },
      ]);

      // Configuracao invalida: classe propria, codigo estavel, sem o JSON.
      let configError: unknown;
      try {
        parseTenantGuardCanaryConfig(`${rawScopes}x`);
      } catch (error) {
        configError = error;
      }
      expect(configError).toBeInstanceOf(TenantGuardCanaryConfigurationError);
      const typedConfigError =
        configError as TenantGuardCanaryConfigurationError;
      expect(typedConfigError.code).toBe('TENANT_GUARD_CANARY_CONFIG_INVALID');
      expect(typedConfigError.message).not.toContain(TENANT_A);
      expect(typedConfigError.message).not.toContain(CHANGE_ID);

      // Modo invalido em producao: guarda o valor configurado no campo, nao na
      // mensagem.
      const modeError = new InvalidTenantGuardModeError('log');
      expect(modeError.configured).toBe('log');
      expect(modeError.message).toContain(
        'TENANT_GUARD_MODE_INVALID_FOR_PRODUCTION',
      );

      // Violacao em enforce: modelo, operacao e tipo; nunca o id alheio.
      const { tenantContext, guard } = guardWith({ mode: 'enforce' });
      let violation: unknown;
      try {
        await tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'Order',
            operation: 'findMany',
            args: { where: { tenantId: TENANT_B } },
            query: jest.fn().mockResolvedValue([]),
          }),
        );
      } catch (error) {
        violation = error;
      }
      expect(violation).toBeInstanceOf(TenantIsolationViolationError);
      const typedViolation = violation as TenantIsolationViolationError;
      expect({
        name: typedViolation.name,
        model: typedViolation.model,
        operation: typedViolation.operation,
        kind: typedViolation.kind,
      }).toEqual({
        name: 'TenantIsolationViolationError',
        model: 'Order',
        operation: 'findMany',
        kind: 'args',
      });
      expect(typedViolation.message).not.toContain(TENANT_A);
      expect(typedViolation.message).not.toContain(TENANT_B);

      // Escopo ausente: classe propria com modelo e operacao, sem ids.
      let missing: unknown;
      try {
        await guard({
          model: 'User',
          operation: 'findMany',
          args: {},
          query: jest.fn(),
        });
      } catch (error) {
        missing = error;
      }
      expect(missing).toBeInstanceOf(TenantScopeRequiredError);
      expect((missing as TenantScopeRequiredError).message).toContain(
        'TENANT_SCOPE_REQUIRED User.findMany',
      );
    });
  });

  describe('FAKE_ADAPTER', () => {
    it('FAKE_ADAPTER: o servico le modo e canario somente pela porta de configuracao fake, que registra as chaves lidas e vence o process.env', () => {
      // A porta e a mesma classe que producao injeta: se o nome do metodo
      // mudar, este fake para de valer e o teste denuncia.
      expect(typeof ConfigService.prototype.get).toBe('function');
      const previousMode = process.env.TENANT_GUARD_MODE;
      const previousScopes = process.env.TENANT_GUARD_CANARY_SCOPES;
      process.env.TENANT_GUARD_MODE = 'off';
      process.env.TENANT_GUARD_CANARY_SCOPES = canaryJson([
        { tenant_id: TENANT_B, action: 'enforce' },
      ]);
      try {
        const { config, reads } = fakeConfigPort({
          TENANT_GUARD_MODE: 'canary',
          TENANT_GUARD_CANARY_SCOPES: canaryJson([
            { tenant_id: TENANT_A, action: 'enforce' },
          ]),
          NODE_ENV: 'production',
        });
        const service = new TenantContextService(config);

        expect([...reads].sort()).toEqual([
          'NODE_ENV',
          'TENANT_GUARD_CANARY_SCOPES',
          'TENANT_GUARD_MODE',
        ]);
        expect(service.guardDescriptor()).toMatchObject({
          mode: 'canary',
          changeId: CHANGE_ID,
          scopeCount: 1,
        });
        // O escopo efetivo e o da porta (A), nao o do ambiente do processo (B).
        expect(service.canaryScopesForStartupValidation()).toEqual([
          { tenantId: TENANT_A, branchId: null, action: 'enforce' },
        ]);
        expect(service.shouldEnforce()).toBe(false);
        service.runWithTenantScope(
          { tenantId: TENANT_A, branchId: null, source: 'http-jwt' },
          () => expect(service.shouldEnforce()).toBe(true),
        );
        service.runWithTenantScope(
          { tenantId: TENANT_B, branchId: null, source: 'http-jwt' },
          () => expect(service.shouldEnforce()).toBe(false),
        );
      } finally {
        if (previousMode === undefined) delete process.env.TENANT_GUARD_MODE;
        else process.env.TENANT_GUARD_MODE = previousMode;
        if (previousScopes === undefined) {
          delete process.env.TENANT_GUARD_CANARY_SCOPES;
        } else {
          process.env.TENANT_GUARD_CANARY_SCOPES = previousScopes;
        }
      }
    });

    it('FAKE_ADAPTER: quem instala o guard no PrismaService e a MESMA porta que decide observe/enforce - a existencia do guard nao pode divergir da policy', async () => {
      const previousMode = process.env.TENANT_GUARD_MODE;
      const previousScopes = process.env.TENANT_GUARD_CANARY_SCOPES;
      const canary = canaryJson([{ tenant_id: TENANT_A, action: 'enforce' }]);
      const cases: Array<{ mode: TenantGuardMode; canaryScopes?: string }> = [
        { mode: 'off' },
        { mode: 'log' },
        { mode: 'canary', canaryScopes: canary },
        { mode: 'enforce' },
      ];
      try {
        for (const scenario of cases) {
          // O ambiente do processo MENTE em cada caso: se o construtor do
          // PrismaService voltar a ter leitor proprio, ele vai instalar (ou
          // deixar de instalar) o guard contra a policy que a aplicacao le.
          process.env.TENANT_GUARD_MODE =
            scenario.mode === 'off' ? 'enforce' : 'off';
          delete process.env.TENANT_GUARD_CANARY_SCOPES;
          const { config } = fakeConfigPort({
            DATABASE_URL: UNREACHABLE_DATABASE_URL,
            NODE_ENV: 'test',
            TENANT_GUARD_MODE: scenario.mode,
            TENANT_GUARD_CANARY_SCOPES: scenario.canaryScopes,
          });
          const prisma = new PrismaService(config);
          try {
            // 1) A policy que a instancia usa e a da porta.
            const policy = (
              prisma as unknown as GuardPolicyReader
            ).tenantContext.guardDescriptor();
            expect({ port: scenario.mode, policy: policy.mode }).toEqual({
              port: scenario.mode,
              policy: scenario.mode,
            });
            // 2) A extensao existe exatamente quando a policy diz que deve
            // existir: sem escopo, o guard recusa antes de qualquer conexao.
            // Em `off` a consulta atravessa e morre no driver (porta 1).
            const failure: unknown = await prisma.order
              .findMany({ where: {} })
              .then(
                () => null,
                (error: unknown) => error,
              );
            expect(failure).toBeInstanceOf(Error);
            expect({
              port: scenario.mode,
              blocked: failure instanceof TenantScopeRequiredError,
            }).toEqual({
              port: scenario.mode,
              blocked: scenario.mode !== 'off',
            });
          } finally {
            await prisma.onModuleDestroy();
          }
        }
      } finally {
        if (previousMode === undefined) delete process.env.TENANT_GUARD_MODE;
        else process.env.TENANT_GUARD_MODE = previousMode;
        if (previousScopes === undefined) {
          delete process.env.TENANT_GUARD_CANARY_SCOPES;
        } else {
          process.env.TENANT_GUARD_CANARY_SCOPES = previousScopes;
        }
      }
    }, 60_000);

    it('FAKE_ADAPTER: sondas e banco sao portas fake que registram cada chamada; o guard consulta a sonda antes do efeito e reescopa o que entrega a porta', async () => {
      const { calls, probes } = fakeProbes({
        'o-a': TENANT_A,
        'o-b': TENANT_B,
      });
      const { tenantContext, guard, reads } = guardWith({
        mode: 'enforce',
        probes,
      });
      const ledger = fakeLedger();
      expect(reads).toContain('TENANT_GUARD_MODE');

      // Escrita de conjunto do proprio tenant: sonda consultada, efeito entregue
      // ja reescopado por construcao.
      const ownQuery = ledger.port('updateMany', { count: 1 });
      await expect(
        tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'Order',
            operation: 'updateMany',
            args: { where: { id: 'o-a' }, data: { total: 10 } },
            query: ownQuery,
          }),
        ),
      ).resolves.toEqual({ count: 1 });
      expect(calls).toEqual([
        { probe: 'hasForeignRows', args: ['Order', { id: 'o-a' }, TENANT_A] },
      ]);
      expect(ledger.effects).toEqual([
        {
          operation: 'updateMany',
          args: {
            where: { AND: [{ id: 'o-a' }, { tenantId: TENANT_A }] },
            data: { total: 10 },
          },
        },
      ]);

      // Mesma escrita apontando para a linha de B: a sonda responde, o guard
      // lanca e a porta de banco nao recebe nada.
      await expect(
        tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'Order',
            operation: 'update',
            args: { where: { id: 'o-b' }, data: { total: 99 } },
            query: ledger.port('update', null),
          }),
        ),
      ).rejects.toMatchObject({ kind: 'write', operation: 'update' });
      expect(calls[1]).toEqual({
        probe: 'readRowTenant',
        args: ['Order', { id: 'o-b' }],
      });
      expect(ledger.effects).toHaveLength(1);
    });
  });

  describe('FAULT_INJECTION', () => {
    it('FAULT_INJECTION: canario ausente, malformado, com chave duplicada ou sem enforce unico falha fechado no boot com erro tipado (nunca cai para observe)', () => {
      const bad: Array<[string, string | undefined]> = [
        ['ausente', undefined],
        ['vazio', ''],
        [
          'json truncado',
          canaryJson([{ tenant_id: TENANT_A, action: 'enforce' }]).slice(0, -2),
        ],
        [
          'scopes vazio',
          JSON.stringify({ version: 1, change_id: CHANGE_ID, scopes: [] }),
        ],
        [
          'chave duplicada',
          `{"version":1,"change_id":"${CHANGE_ID}","scopes":[{"tenant_id":"${TENANT_A}","action":"observe","action":"enforce"}]}`,
        ],
        [
          'dois enforce',
          canaryJson([
            { tenant_id: TENANT_A, action: 'enforce' },
            { tenant_id: TENANT_B, action: 'enforce' },
          ]),
        ],
        [
          'uuid nao canonico',
          canaryJson([
            { tenant_id: TENANT_A.toUpperCase(), action: 'enforce' },
          ]),
        ],
        [
          'chave desconhecida',
          `{"version":1,"change_id":"${CHANGE_ID}","scopes":[{"tenant_id":"${TENANT_A}","action":"enforce"}],"extra":1}`,
        ],
      ];
      for (const [label, raw] of bad) {
        const { config } = fakeConfigPort({
          TENANT_GUARD_MODE: 'canary',
          TENANT_GUARD_CANARY_SCOPES: raw,
          NODE_ENV: 'production',
        });
        let thrown: unknown;
        try {
          new TenantContextService(config);
        } catch (error) {
          thrown = error;
        }
        expect({
          label,
          thrown: thrown instanceof TenantGuardCanaryConfigurationError,
        }).toEqual({
          label,
          thrown: true,
        });
        // A barreira pre-Nest ve a mesma falha com codigo estavel.
        expect(
          tenantGuardEntrypointIssues(
            { TENANT_GUARD_MODE: 'canary', TENANT_GUARD_CANARY_SCOPES: raw },
            'api',
          ),
        ).toContain('TENANT_GUARD_CANARY_SCOPES_INVALID');
      }

      // O schema de ambiente recusa as mesmas entradas, apontando a chave e
      // sem ecoar o valor cru na mensagem.
      let envError: unknown;
      try {
        validateEnv({
          ...ENV_BASE,
          TENANT_GUARD_MODE: 'canary',
          TENANT_GUARD_CANARY_SCOPES: canaryJson([
            { tenant_id: TENANT_A, action: 'enforce' },
            { tenant_id: TENANT_B, action: 'enforce' },
          ]),
        });
      } catch (error) {
        envError = error;
      }
      expect(envError).toBeInstanceOf(Error);
      const envMessage = (envError as Error).message;
      expect(envMessage).toContain('TENANT_GUARD_CANARY_SCOPES invalido');
      expect(envMessage).not.toContain(TENANT_A);
      expect(() =>
        validateEnv({ ...ENV_BASE, TENANT_GUARD_MODE: 'canary' }),
      ).toThrow('TENANT_GUARD_CANARY_SCOPES invalido');
      expect(() =>
        validateEnv({
          ...ENV_BASE,
          TENANT_GUARD_MODE: 'enforce',
          TENANT_GUARD_CANARY_SCOPES: canaryJson([
            { tenant_id: TENANT_A, action: 'enforce' },
          ]),
        }),
      ).toThrow('TENANT_GUARD_CANARY_SCOPES exige TENANT_GUARD_MODE=canary');
      expect(() =>
        validateEnv({ ...ENV_BASE, TENANT_GUARD_MODE: 'strict' }),
      ).toThrow('TENANT_GUARD_MODE');

      // Modo ausente ou fraco em producao: fail-closed no construtor.
      for (const mode of [undefined, 'off', 'log']) {
        const { config } = fakeConfigPort({
          TENANT_GUARD_MODE: mode,
          NODE_ENV: 'production',
        });
        expect(() => new TenantContextService(config)).toThrow(
          InvalidTenantGuardModeError,
        );
      }
      // Fora de producao, modo ausente cai para enforce, nunca para observe.
      const { config } = fakeConfigPort({ NODE_ENV: 'test' });
      expect(new TenantContextService(config).guardDescriptor().mode).toBe(
        'enforce',
      );
      // Canario em processo que nao e a API e recusado antes de subir.
      expect(
        tenantGuardEntrypointIssues(
          {
            TENANT_GUARD_MODE: 'canary',
            TENANT_GUARD_CANARY_SCOPES: canaryJson([
              { tenant_id: TENANT_A, action: 'enforce' },
            ]),
          },
          'worker',
        ),
      ).toContain('TENANT_GUARD_CANARY_API_ONLY');
    });

    it('FAULT_INJECTION: contexto perdido entre passos da mesma unidade de trabalho - a segunda escrita e recusada sem tocar a porta e o livro-razao preserva o estado anterior', async () => {
      const { calls, probes } = fakeProbes({ 'o-a': TENANT_A });
      const { tenantContext, guard } = guardWith({ mode: 'enforce', probes });
      const ledger = fakeLedger();
      const rowA = { id: 'o-a', tenantId: TENANT_A, total: 10 };

      // Passo 1: escrita legitima dentro do escopo.
      await expect(
        tenantContext.runWithTenantScope(
          { tenantId: TENANT_A, branchId: BRANCH_A, source: 'http-jwt' },
          () =>
            guard({
              model: 'Order',
              operation: 'update',
              args: { where: { id: 'o-a' }, data: { total: 10 } },
              query: ledger.port('update', rowA),
            }),
        ),
      ).resolves.toEqual(rowA);
      const snapshot = JSON.stringify(ledger.effects);
      expect(ledger.effects).toHaveLength(1);
      expect(calls).toHaveLength(1);

      // Passo 2: a continuacao roda depois que o escopo ALS terminou (callback
      // agendado fora do `run`, ou requisicao aberta sem bind). Nos dois casos
      // o guard recusa ANTES de consultar a sonda e ANTES de chamar a porta.
      const orphanWrite = () =>
        guard({
          model: 'Order',
          operation: 'update',
          args: { where: { id: 'o-a' }, data: { total: 99 } },
          query: ledger.port('update', { ...rowA, total: 99 }),
        });
      await expect(orphanWrite()).rejects.toBeInstanceOf(
        TenantScopeRequiredError,
      );
      await expect(tenantContext.open(orphanWrite)).rejects.toBeInstanceOf(
        TenantScopeRequiredError,
      );
      await expect(
        tenantContext.open(() =>
          guard({
            model: 'Order',
            operation: 'deleteMany',
            args: { where: { id: 'o-a' } },
            query: ledger.port('deleteMany', { count: 1 }),
          }),
        ),
      ).rejects.toBeInstanceOf(TenantScopeRequiredError);

      expect(JSON.stringify(ledger.effects)).toBe(snapshot);
      expect(calls).toHaveLength(1);
      expect(readTenantGuardViolations()).toEqual([
        { model: 'Order', operation: 'deleteMany', kind: 'scope', count: 1 },
        { model: 'Order', operation: 'update', kind: 'scope', count: 2 },
      ]);
      // E o contexto seguinte nasce limpo: a falha nao contamina a proxima
      // requisicao do mesmo tenant.
      await expect(
        tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'Order',
            operation: 'findUnique',
            args: { where: { id: 'o-a' } },
            query: ledger.port('findUnique', rowA),
          }),
        ),
      ).resolves.toEqual(rowA);
    });

    it('FAULT_INJECTION: dentro da transacao interativa a sonda le pelo MESMO tx (contrato do prisma.service); fora dele a sonda fica cega e so a checagem de resultado segura', async () => {
      // Reproduz a fiacao de producao: `probeClient: () =>
      // this.tenantGuardProbeTransaction.getStore() ?? this`.
      const probeTransaction =
        new AsyncLocalStorage<Prisma.TransactionClient>();
      const seen: string[] = [];
      const clientFor = (label: string, visible: Record<string, string>) => ({
        order: {
          findUnique: (args: unknown) => {
            seen.push(`${label}:findUnique`);
            const where = (args as { where?: { id?: unknown } }).where;
            const id = typeof where?.id === 'string' ? where.id : undefined;
            const owner = id ? visible[id] : undefined;
            return Promise.resolve(owner ? { tenantId: owner } : null);
          },
          findFirst: (args: unknown) => {
            seen.push(`${label}:findFirst`);
            void args;
            return Promise.resolve(null);
          },
        },
      });
      // A linha de B foi escrita DENTRO da transacao: so o tx a enxerga.
      const baseClient = clientFor('base', {});
      const txClient = clientFor('tx', { 'o-b': TENANT_B });
      const probes = createPrismaClientProbes(
        () => probeTransaction.getStore() ?? baseClient,
      );
      const { tenantContext, guard } = guardWith({ mode: 'enforce', probes });
      const ledger = fakeLedger();
      const invoke = createTenantGuardTransactionInvoker(
        (operation) =>
          (operation as (tx: Prisma.TransactionClient) => unknown)(
            txClient as unknown as Prisma.TransactionClient,
          ),
        (tx, operation) => probeTransaction.run(tx, operation),
      );

      // Dentro do tx: a sonda ve a linha ainda sem commit e mata antes do efeito.
      const inside = await tenantContext.runWithTenant(TENANT_A, () =>
        invoke(async () =>
          guard({
            model: 'Order',
            operation: 'update',
            args: { where: { id: 'o-b' }, data: { total: 1 } },
            query: ledger.port('update', { id: 'o-b', tenantId: TENANT_B }),
          }).catch((error: unknown) => error),
        ),
      );
      expect(inside).toBeInstanceOf(TenantIsolationViolationError);
      expect(inside).toMatchObject({ kind: 'write', operation: 'update' });
      expect(seen).toEqual(['tx:findUnique']);
      expect(ledger.effects).toEqual([]);

      // Fora do tx: o client base nao enxerga a linha, a sonda responde "nao
      // sei" e o efeito acontece - mas a linha alheia nao sai do data layer.
      await expect(
        tenantContext.runWithTenant(TENANT_A, () =>
          guard({
            model: 'Order',
            operation: 'update',
            args: { where: { id: 'o-b' }, data: { total: 1 } },
            query: ledger.port('update', { id: 'o-b', tenantId: TENANT_B }),
          }),
        ),
      ).rejects.toMatchObject({ kind: 'result', operation: 'update' });
      expect(seen).toEqual(['tx:findUnique', 'base:findUnique']);
      expect(ledger.effects).toEqual([
        {
          operation: 'update',
          args: {
            where: { id: 'o-b', tenantId: TENANT_A },
            data: { total: 1 },
          },
        },
      ]);
      expect(readTenantGuardViolations()).toEqual([
        { model: 'Order', operation: 'update', kind: 'result', count: 1 },
        { model: 'Order', operation: 'update', kind: 'write', count: 1 },
      ]);
    });

    it('FAULT_INJECTION: sonda que estoura timeout, cai na rede ou responde malformado degrada para "nao sei" - where segue reescopado e linha alheia segue bloqueada', async () => {
      const faults: Array<[string, () => Promise<unknown>]> = [
        [
          'statement timeout',
          () => Promise.reject(new Error('P2024 statement_timeout')),
        ],
        ['rede', () => Promise.reject(new Error('ECONNRESET'))],
        [
          'malformado: tenantId numerico',
          () => Promise.resolve({ tenantId: 42 }),
        ],
        ['malformado: resposta string', () => Promise.resolve('not-a-row')],
      ];
      for (const [label, respond] of faults) {
        const delegateCalls: unknown[] = [];
        const client = {
          order: {
            findUnique: (args: unknown) => {
              delegateCalls.push(args);
              return respond();
            },
            findFirst: (args: unknown) => {
              delegateCalls.push(args);
              return respond();
            },
          },
        };
        const probes = createPrismaClientProbes(() => client);
        const { tenantContext, guard } = guardWith({ mode: 'enforce', probes });
        const ledger = fakeLedger();

        // Sonda degradada: devolve "nao sei" em vez de propagar a falha.
        await expect(
          probes.readRowTenant('Order', { id: 'o-b' }),
        ).resolves.toBeNull();
        await expect(
          probes.hasForeignRows('Order', { id: 'o-b' }, TENANT_A),
        ).resolves.toBe(
          label === 'malformado: tenantId numerico' ||
            label === 'malformado: resposta string',
        );

        // Escrita de conjunto: mesmo sem sonda, o where sai reescopado.
        const setQuery = ledger.port('updateMany', { count: 0 });
        await tenantContext.runWithTenant(TENANT_A, async () => {
          const result = await guard({
            model: 'Order',
            operation: 'updateMany',
            args: { where: { id: 'o-b' }, data: { total: 1 } },
            query: setQuery,
          }).catch((error: unknown) => error);
          // Com sonda malformada que "ve" linha, o guard lanca antes do efeito;
          // com sonda cega, o efeito chega reescopado. Nunca chega cru.
          if (result instanceof TenantIsolationViolationError) {
            expect(setQuery).not.toHaveBeenCalled();
          } else {
            expect(setQuery).toHaveBeenCalledWith({
              where: { AND: [{ id: 'o-b' }, { tenantId: TENANT_A }] },
              data: { total: 1 },
            });
          }
        });

        // Leitura unica: a sonda nao ajuda, a checagem de resultado segura.
        await expect(
          tenantContext.runWithTenant(TENANT_A, () =>
            guard({
              model: 'Order',
              operation: 'findUnique',
              args: { where: { id: 'o-b' } },
              query: ledger.port('findUnique', {
                id: 'o-b',
                tenantId: TENANT_B,
              }),
            }),
          ),
        ).rejects.toMatchObject({ kind: 'result' });
        expect(delegateCalls.length).toBeGreaterThan(0);
        // Toda chamada interna a sonda saiu com projecao minima e sem args do
        // consumidor vazando para dentro.
        for (const call of delegateCalls) {
          expect(call).toMatchObject({ select: { tenantId: true } });
        }
      }
    });
  });

  describe('REPLAY_IDEMPOTENCY', () => {
    it('REPLAY_IDEMPOTENCY: reaplicar a mesma configuracao de canario N vezes, em qualquer ordem ou espacamento, produz o mesmo hash, descritor e selecao', () => {
      const forms = [
        canaryJson([
          { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
          { tenant_id: TENANT_B, action: 'observe' },
        ]),
        canaryJson([
          { tenant_id: TENANT_B, action: 'observe' },
          { tenant_id: TENANT_A, branch_id: BRANCH_A, action: 'enforce' },
        ]),
        `{\n  "scopes": [\n    {"action": "observe", "tenant_id": "${TENANT_B}"},\n    {"branch_id": "${BRANCH_A}", "action": "enforce", "tenant_id": "${TENANT_A}"}\n  ],\n  "version": 1,\n  "change_id": "${CHANGE_ID}"\n}`,
      ];
      const parsed = forms.flatMap((raw) =>
        Array.from({ length: 3 }, () => parseTenantGuardCanaryConfig(raw)),
      );
      expect(parsed).toHaveLength(9);
      const hashes = new Set(parsed.map((config) => config.scopeHash));
      expect(hashes.size).toBe(1);
      for (const config of parsed) {
        expect(config).toEqual(parsed[0]);
        expect(Object.isFrozen(config)).toBe(true);
        expect(Object.isFrozen(config.scopes)).toBe(true);
      }
      // Conteudo diferente => hash diferente (o hash nao e constante).
      expect(
        parseTenantGuardCanaryConfig(
          canaryJson([{ tenant_id: TENANT_B, action: 'enforce' }]),
        ).scopeHash,
      ).not.toBe(parsed[0].scopeHash);

      // N servicos construidos da mesma porta = N descritores identicos e N
      // selecoes identicas (e imutaveis) para a mesma entrada.
      const services = forms.map(
        (raw) =>
          new TenantContextService(
            fakeConfigPort({
              TENANT_GUARD_MODE: 'canary',
              TENANT_GUARD_CANARY_SCOPES: raw,
              NODE_ENV: 'production',
            }).config,
          ),
      );
      const descriptors = services.map((service) => service.guardDescriptor());
      for (const descriptor of descriptors)
        expect(descriptor).toEqual(descriptors[0]);
      const selections = services.map((service) =>
        service.runWithTenantScope(
          { tenantId: TENANT_A, branchId: BRANCH_A, source: 'http-jwt' },
          () => service.current()?.scope,
        ),
      );
      for (const selection of selections)
        expect(selection).toEqual(selections[0]);
      expect(selections[0]).toMatchObject({
        kind: 'tenant',
        selection: {
          action: 'enforce',
          matched: 'branch',
          changeId: CHANGE_ID,
        },
      });
    });

    it('REPLAY_IDEMPOTENCY: a mesma query repetida N vezes com o mesmo escopo chega a porta com args identicos e devolve o mesmo resultado; comando bloqueado repetido tem zero efeito', async () => {
      const { probes } = fakeProbes({ 'o-a': TENANT_A, 'o-b': TENANT_B });
      const { tenantContext, guard } = guardWith({ mode: 'enforce', probes });
      const ledger = fakeLedger();
      const rowA = { id: 'o-a', tenantId: TENANT_A };
      const N = 5;

      const results: unknown[] = [];
      await tenantContext.open(async () => {
        tenantContext.bindAuthenticatedTenant(TENANT_A, BRANCH_A);
        const firstBind = JSON.stringify(tenantContext.current());
        tenantContext.bindAuthenticatedTenant(TENANT_A, BRANCH_A);
        tenantContext.bindAuthenticatedTenant(TENANT_A, BRANCH_A);
        expect(JSON.stringify(tenantContext.current())).toBe(firstBind);

        for (let index = 0; index < N; index += 1) {
          results.push(
            await guard({
              model: 'Order',
              operation: 'findUnique',
              args: { where: { id: 'o-a' }, select: { id: true } },
              query: ledger.port('findUnique', { ...rowA }),
            }),
          );
        }
        expect(tenantContext.isolationViolations()).toBe(0);
      });
      expect(results).toHaveLength(N);
      for (const result of results) expect(result).toEqual({ id: 'o-a' });
      expect(ledger.effects).toHaveLength(N);
      for (const effect of ledger.effects) {
        expect(effect).toEqual({
          operation: 'findUnique',
          args: {
            where: { id: 'o-a', tenantId: TENANT_A },
            select: { id: true, tenantId: true },
          },
        });
      }

      // Comando cross-tenant repetido N vezes: N recusas identicas, 0 efeitos.
      const blocked = fakeLedger();
      for (let index = 0; index < N; index += 1) {
        await expect(
          tenantContext.runWithTenant(TENANT_A, () =>
            guard({
              model: 'Order',
              operation: 'delete',
              args: { where: { id: 'o-b' } },
              query: blocked.port('delete', null),
            }),
          ),
        ).rejects.toMatchObject({
          kind: 'write',
          model: 'Order',
          operation: 'delete',
        });
      }
      expect(blocked.effects).toEqual([]);
      expect(readTenantGuardViolations()).toEqual([
        { model: 'Order', operation: 'delete', kind: 'write', count: N },
      ]);
    });

    it('REPLAY_IDEMPOTENCY: o bind repetido com tenant DIFERENTE troca o escopo inteiro - nada da vinculacao anterior sobrevive e o guard passa a seguir o novo dono na hora', async () => {
      const { probes } = fakeProbes({ 'o-a': TENANT_A, 'o-b': TENANT_B });
      const { tenantContext, guard } = guardWith({ mode: 'enforce', probes });
      const ledger = fakeLedger();

      await tenantContext.open(async () => {
        tenantContext.bindAuthenticatedTenant(TENANT_A, BRANCH_A);
        // Segundo bind na MESMA requisicao, com outro dono e sem filial: o
        // perigo aqui nao e o valor novo, e um pedaco do escopo antigo ficar
        // para tras (branchId de A, source anterior, contador da requisicao).
        tenantContext.bindPartnerApiTenant(TENANT_B, null);
        expect(tenantContext.current()).toEqual({
          tenantId: TENANT_B,
          branchId: null,
          source: 'partner-api',
          isolationViolations: 0,
          scope: {
            kind: 'tenant',
            tenantId: TENANT_B,
            branchId: null,
            source: 'partner-api',
            selection: {
              action: 'enforce',
              source: 'partner-api',
              matched: 'global',
              scopeHash: 'sha256:global',
              changeId: null,
            },
          },
        });

        // A linha do tenant anterior vira linha alheia no mesmo instante.
        await expect(
          guard({
            model: 'Order',
            operation: 'delete',
            args: { where: { id: 'o-a' } },
            query: ledger.port('delete', null),
          }),
        ).rejects.toMatchObject({ kind: 'write', operation: 'delete' });
        expect(ledger.effects).toEqual([]);

        // E a linha do novo dono passa, reescopada para B.
        await expect(
          guard({
            model: 'Order',
            operation: 'findUnique',
            args: { where: { id: 'o-b' } },
            query: ledger.port('findUnique', { id: 'o-b', tenantId: TENANT_B }),
          }),
        ).resolves.toEqual({ id: 'o-b', tenantId: TENANT_B });
        expect(ledger.effects[0]).toEqual({
          operation: 'findUnique',
          args: { where: { id: 'o-b', tenantId: TENANT_B } },
        });
        expect(tenantContext.isolationViolations()).toBe(1);
      });
    });
  });
});

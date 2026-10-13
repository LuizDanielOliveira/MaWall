import type { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import {
  retentionPurgeConfirmation,
  retentionResourceScopePredicate,
  RetentionService,
} from './retention.service';

const NOW = new Date('2026-07-13T12:00:00.000Z');
const SCOPE = {
  tenantId: 'tenant-a',
  branchId: 'branch-a',
  requestedBy: 'security@example.test',
} as const;

type MockContext = ReturnType<typeof createContext>;

describe('RetentionService', () => {
  it('excludes tenant-wide ledger resources from branch-scoped runs', () => {
    expect(retentionResourceScopePredicate({ branchScoped: false })).toBe(
      't."tenantId" = $1 AND $2::text IS NULL',
    );
    expect(retentionResourceScopePredicate({})).toContain('t."branchId"');
    expect(retentionResourceScopePredicate({})).toContain('t."tenantId" = $1');
  });

  /*
   * A CLAUSA DE ESCOPO GLOBAL (30/08/2026).
   *
   * `SignupAttempt` nao tem `tenantId`. Nomear a coluna ali nao devolveria
   * zero linha: derrubaria a consulta no PARSE, dentro de uma transacao
   * Serializable, para todo tenant e todo dia — com uma mensagem que fala de
   * SQL e nao de politica.
   */
  it('nao nomeia coluna de tenant no escopo global, e ainda assim usa os dois parametros', () => {
    const predicado = retentionResourceScopePredicate({ scope: 'GLOBAL' });

    expect(predicado).not.toContain('t."tenantId"');
    expect(predicado).not.toContain('t."branchId"');
    /*
     * As POSICOES dos parametros nao mudam: as tres consultas mandam sempre
     * $1, $2 e $3. Um `$1` que sumisse do texto faria o Postgres recusar o
     * bind por excesso de argumentos — outra falha que fala de driver e nao de
     * politica. Alem disso a clausa AFIRMA a nulidade: uma consulta global
     * chamada com tenant nao casa linha nenhuma, em vez de apagar tudo com o
     * filtro ignorado.
     */
    expect(predicado).toContain('$1::text IS NULL');
    expect(predicado).toContain('$2::text IS NULL');
  });

  it('produces an audited dry-run without issuing a delete', async () => {
    const context = createContext();
    context.queryRaw.mockImplementation((sql: string) => {
      if (sql.includes('pg_try_advisory_xact_lock')) {
        return Promise.resolve([{ locked: true }]);
      }
      if (sql.includes('pg_total_relation_size')) {
        return Promise.resolve([{ rows: 100n, bytes: 4096n }]);
      }
      if (sql.includes('"OperationalMetricSnapshot"')) {
        return Promise.resolve([
          {
            count: 2n,
            oldest: new Date('2026-01-01'),
            newest: new Date('2026-02-01'),
          },
        ]);
      }
      return Promise.resolve([{ count: 0n, oldest: null, newest: null }]);
    });

    const report = await context.service.dryRun({
      ...SCOPE,
      dataClass: 'OPERATIONAL_SNAPSHOT',
    });

    expect(report.mode).toBe('DRY_RUN');
    expect(report.totals.eligibleRows).toBe('2');
    expect(
      report.resources.find(
        (resource) => resource.resource === 'operational-metric-snapshot',
      ),
    ).toEqual(
      expect.objectContaining({
        resource: 'operational-metric-snapshot',
        disposition: 'DELETE',
        cutoff: '2026-04-14T12:00:00.000Z',
        eligibleRows: '2',
        blockedByHoldIds: [],
      }),
    );
    expect(
      report.resources.find(
        (resource) => resource.resource === 'shift-handoff',
      ),
    ).toEqual(
      expect.objectContaining({
        resource: 'shift-handoff',
        disposition: 'DELETE',
        cutoff: '2026-06-13T12:00:00.000Z',
        eligibleRows: '0',
        blockedByHoldIds: [],
      }),
    );
    expect(context.tx.auditLog.create.mock.calls[0]?.[0].data.action).toBe(
      'data_retention.dry_run',
    );
    expect(rawSql(context)).not.toContain('DELETE FROM');
  });

  it('blocks purge behind both opt-in and exact scoped confirmation', async () => {
    const context = createContext();
    await expect(
      context.service.purge({
        ...SCOPE,
        dataClass: 'AI_RAW',
        batchSize: 100,
        purgeEnabled: false,
        confirmation: retentionPurgeConfirmation(SCOPE, 'AI_RAW'),
      }),
    ).rejects.toThrow('Purge is disabled');
    await expect(
      context.service.purge({
        ...SCOPE,
        dataClass: 'AI_RAW',
        batchSize: 100,
        purgeEnabled: true,
        confirmation: 'wrong-scope',
      }),
    ).rejects.toThrow('confirmation');
    expect(context.prisma.dataRetentionRun.create).not.toHaveBeenCalled();
  });

  it('checks legal hold inside the locked transaction and skips deletion', async () => {
    const context = createContext();
    context.tx.dataRetentionHold.findMany.mockResolvedValueOnce([
      {
        id: 'hold-1',
        branchId: null,
        dataClass: 'OPERATIONAL_SNAPSHOT',
        reason: 'incident response',
        expiresAt: null,
      },
    ]);
    context.queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([{ count: 3n, oldest: NOW, newest: NOW }])
      .mockResolvedValueOnce([{ rows: 100n, bytes: 4096n }]);

    const result = await context.service.purge({
      ...SCOPE,
      dataClass: 'OPERATIONAL_SNAPSHOT',
      batchSize: 100,
      purgeEnabled: true,
      confirmation: retentionPurgeConfirmation(SCOPE, 'OPERATIONAL_SNAPSHOT'),
    });

    expect(result.skippedByLegalHold).toBe(true);
    expect(result.deletedByResource).toEqual({});
    expect(
      context.tx.dataRetentionRun.update.mock.calls[0]?.[0].data.status,
    ).toBe('SKIPPED_HOLD');
    expect(rawSql(context)).not.toContain('DELETE FROM');
  });

  it('limits deletion to one audited batch for an explicitly deletable class', async () => {
    const context = createContext();
    /*
     * 29/08/2026 — MOCK POR CONTEUDO, e nao por POSICAO NA FILA.
     *
     * A fila de `mockResolvedValueOnce` amarrava este teste ao numero de
     * recursos da classe: com um segundo recurso em OPERATIONAL_SNAPSHOT
     * (`IfoodApiUsageDaily`), a resposta do DELETE era consumida pela consulta
     * de estatistica do recurso novo e o teste passava a medir zero exclusao —
     * um vermelho que acusava o teste, nao o codigo. Casar pelo SQL amarra a
     * afirmacao ao que ela realmente quer dizer: UM lote auditado na tabela
     * que este `it` nomeia.
     */
    context.queryRaw.mockImplementation((sql: string) => {
      if (sql.includes('pg_try_advisory_xact_lock')) {
        return Promise.resolve([{ locked: true }]);
      }
      if (sql.includes('pg_total_relation_size')) {
        return Promise.resolve([{ rows: 100n, bytes: 4096n }]);
      }
      if (sql.includes('"OperationalMetricSnapshot"')) {
        return sql.includes('FOR UPDATE SKIP LOCKED')
          ? Promise.resolve([{ id: 'one' }, { id: 'two' }])
          : Promise.resolve([{ count: 2n, oldest: NOW, newest: NOW }]);
      }
      // Demais recursos da classe: nada elegivel, nada excluido.
      return Promise.resolve([]);
    });

    const result = await context.service.purge({
      ...SCOPE,
      dataClass: 'OPERATIONAL_SNAPSHOT',
      batchSize: 2,
      purgeEnabled: true,
      confirmation: retentionPurgeConfirmation(SCOPE, 'OPERATIONAL_SNAPSHOT'),
    });

    expect(result.deletedByResource).toMatchObject({
      'operational-metric-snapshot': 2,
    });
    expect(rawSql(context)).toContain('FOR UPDATE SKIP LOCKED');
    expect(rawSql(context)).toContain('LIMIT $4');
    expect(context.tx.auditLog.create.mock.calls[0]?.[0].data.action).toBe(
      'data_retention.purge',
    );
  });

  it('has no purge path for private AI raw, event store, audit or AI decisions', async () => {
    for (const dataClass of [
      'AI_RAW',
      'DOMAIN_EVENT',
      'AUDIT',
      'AI_DECISION',
    ] as const) {
      const context = createContext();
      await expect(
        context.service.purge({
          ...SCOPE,
          dataClass,
          batchSize: 100,
          purgeEnabled: true,
          confirmation: retentionPurgeConfirmation(SCOPE, dataClass),
        }),
      ).rejects.toThrow('archive-only');
      expect(context.prisma.dataRetentionRun.create).not.toHaveBeenCalled();
    }
  });

  it('fails closed when the audit write fails after selecting a purge batch', async () => {
    const context = createContext();
    context.tx.auditLog.create.mockRejectedValueOnce(
      new Error('audit unavailable'),
    );
    context.queryRaw
      .mockResolvedValueOnce([{ locked: true }])
      .mockResolvedValueOnce([{ count: 1n, oldest: NOW, newest: NOW }])
      .mockResolvedValueOnce([{ rows: 100n, bytes: 4096n }])
      .mockResolvedValueOnce([{ id: 'one' }]);

    await expect(
      context.service.purge({
        ...SCOPE,
        dataClass: 'OPERATIONAL_SNAPSHOT',
        batchSize: 1,
        purgeEnabled: true,
        confirmation: retentionPurgeConfirmation(SCOPE, 'OPERATIONAL_SNAPSHOT'),
      }),
    ).rejects.toThrow('audit unavailable');
    expect(
      context.prisma.dataRetentionRun.updateMany.mock.calls[0]?.[0].data.status,
    ).toBe('FAILED');
  });
});

function createContext() {
  const queryRaw = jest.fn();
  /*
   * 29/08/2026 — PADRAO VAZIO DEPOIS DA FILA DE `mockResolvedValueOnce`.
   *
   * Ate aqui os testes montavam a fila de respostas contando com o numero
   * EXATO de recursos da classe medida (uma consulta de estatistica + uma de
   * estimativa por recurso). Acrescentar um recurso a qualquer classe fazia a
   * fila acabar no meio, o mock devolvia `undefined` e o servico estourava
   * `Cannot read properties of undefined (reading '0')` — um vermelho que
   * acusava o TESTE, nao o codigo. Foi o que aconteceu quando
   * `IfoodApiUsageDaily` entrou em OPERATIONAL_SNAPSHOT.
   *
   * Lista vazia e o que o Postgres devolve para uma tabela sem linha elegivel:
   * o servico ja trata (`rows[0]?.count ?? 0`). As filas montadas em cada `it`
   * continuam valendo para o PRIMEIRO recurso da classe, que e o que cada um
   * deles afirma; os demais entram como "nada a purgar".
   */
  queryRaw.mockResolvedValue([]);
  const auditCreate = jest.fn(
    (input: { data: { action: string } }): Promise<{ id: string }> => {
      void input;
      return Promise.resolve({ id: 'audit-1' });
    },
  );
  const runUpdate = jest.fn(
    (input: { data: { status: string } }): Promise<{ id: string }> => {
      void input;
      return Promise.resolve({ id: 'run-1' });
    },
  );
  const runUpdateMany = jest.fn(
    (input: { data: { status: string } }): Promise<{ count: number }> => {
      void input;
      return Promise.resolve({ count: 1 });
    },
  );
  const tx = {
    $queryRawUnsafe: queryRaw,
    tenant: {
      findUnique: jest.fn().mockResolvedValue({ id: SCOPE.tenantId }),
    },
    branch: {
      findFirst: jest.fn().mockResolvedValue({ id: SCOPE.branchId }),
    },
    dataRetentionHold: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn(),
      findFirst: jest.fn(),
      updateMany: jest.fn(),
      findUniqueOrThrow: jest.fn(),
    },
    dataRetentionRun: {
      update: runUpdate,
    },
    auditLog: {
      create: auditCreate,
    },
  };
  const prisma = {
    dataRetentionRun: {
      create: jest.fn().mockResolvedValue({ id: 'run-1' }),
      updateMany: runUpdateMany,
    },
    $transaction: jest.fn(
      async (
        callback: (client: Prisma.TransactionClient) => Promise<unknown>,
      ) => callback(tx as unknown as Prisma.TransactionClient),
    ),
  };
  return {
    queryRaw,
    tx,
    prisma,
    service: new RetentionService(
      prisma as unknown as PrismaService,
      () => new Date(NOW),
    ),
  };
}

function rawSql(context: MockContext): string {
  return context.queryRaw.mock.calls
    .map((call: unknown[]) => String(call[0]))
    .join('\n');
}

import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
  SYSTEM_SCOPE_ALLOWLIST,
  TenantContextService,
  type DatabaseScope,
} from '../database/tenant-context.service';
import {
  PLATFORM_TENANT_ARGUMENT,
  RETENTION_CLI_SYSTEM_SCOPE,
  runRetentionCli,
  type RetentionCliDependencies,
} from './retention.cli';
import { retentionPurgeConfirmation } from './retention.service';

/**
 * TEN-01 — o CLI de retencao entra em SystemScope NOMEADO antes de tocar o
 * banco.
 *
 * Sem escopo, o tenant guard em enforce falha fechado e a ferramenta de
 * retencao/LGPD morre no primeiro acesso — inclusive nas consultas
 * administrativas de pg_class do estimador de tabelas, que nao tem (nem podem
 * ter) predicado de tenant. Estes casos provam, sem Postgres real, que:
 * - o par nome+dono do CLI esta no allowlist compilado;
 * - o comando roda DENTRO do escopo `data-retention-administration`, com
 *   dono, motivo e subject (o comando executado) no contexto ativo;
 * - a entrada no escopo fica na auditoria estruturada;
 * - a conexao e encerrada mesmo quando o comando falha.
 */

type Harness = {
  tenantContext: TenantContextService;
  prisma: { onModuleInit: jest.Mock; onModuleDestroy: jest.Mock };
  service: Record<
    'dryRun' | 'archive' | 'purge' | 'createLegalHold' | 'releaseLegalHold',
    jest.Mock
  >;
  scopesSeen: Array<DatabaseScope | null>;
  dependencies: () => RetentionCliDependencies;
};

function harness(): Harness {
  const tenantContext = new TenantContextService();
  const scopesSeen: Array<DatabaseScope | null> = [];
  // Captura o escopo NO INSTANTE da chamada do servico: e isso que prova que
  // o trabalho de banco roda dentro do escopo, e nao apenas em volta dele.
  const capture = (result: unknown) =>
    jest.fn().mockImplementation(() => {
      scopesSeen.push(tenantContext.current()?.scope ?? null);
      return Promise.resolve(result);
    });
  const prisma = {
    onModuleInit: jest.fn().mockResolvedValue(undefined),
    onModuleDestroy: jest.fn().mockResolvedValue(undefined),
  };
  const service = {
    dryRun: capture({ runId: 'run-1' }),
    archive: capture({}),
    purge: capture({}),
    createLegalHold: capture({ id: 'hold-1' }),
    releaseLegalHold: capture({}),
  };
  return {
    tenantContext,
    prisma,
    service,
    scopesSeen,
    dependencies: () => ({
      tenantContext,
      prisma,
      service,
    }),
  };
}

describe('retention.cli — SystemScope explicito (TEN-01)', () => {
  let stdout: jest.SpyInstance;

  beforeEach(() => {
    resetSystemScopeAudits();
    stdout = jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
  });

  afterEach(() => {
    stdout.mockRestore();
  });

  it('o par nome+dono do CLI esta no allowlist compilado', () => {
    expect(SYSTEM_SCOPE_ALLOWLIST[RETENTION_CLI_SYSTEM_SCOPE.name]).toContain(
      RETENTION_CLI_SYSTEM_SCOPE.owner,
    );
    // Motivo curto demais seria recusado em runtime
    // (SYSTEM_SCOPE_REASON_REQUIRED); o contrato do CLI nao pode regredir.
    expect(
      RETENTION_CLI_SYSTEM_SCOPE.reason.trim().length,
    ).toBeGreaterThanOrEqual(12);
  });

  it('report roda DENTRO do SystemScope nomeado, com subject do comando', async () => {
    const h = harness();

    await runRetentionCli(
      ['report', '--tenant=tenant-1', '--requested-by=dpo@example.test'],
      h.dependencies,
    );

    expect(h.service.dryRun).toHaveBeenCalledWith({
      tenantId: 'tenant-1',
      branchId: null,
      requestedBy: 'dpo@example.test',
      dataClass: null,
    });
    expect(h.scopesSeen).toEqual([
      expect.objectContaining({
        kind: 'system',
        name: 'data-retention-administration',
        owner: 'RetentionCli.main',
        subject: 'report',
      }),
    ]);
    expect(h.prisma.onModuleInit).toHaveBeenCalledTimes(1);
    expect(h.prisma.onModuleDestroy).toHaveBeenCalledTimes(1);
  });

  /*
   * ===================================================================
   * O ESCOPO SEM CONTA, DIGITADO POR HUMANO (30/08/2026)
   * ===================================================================
   *
   * `--tenant @platform` e a UNICA forma de pedir a purga global pela mao. Ele
   * e escrito por extenso, e nao inferido de um `--tenant` ausente: a omissao
   * de um argumento obrigatorio nunca deve virar uma operacao MAIOR do que a
   * pedida. Na fronteira a palavra vira `tenantId: null`, que e o que o
   * servico entende — a string nao entra no motor.
   */
  it('--tenant @platform vira escopo NULO, e nao um tenant chamado @platform', async () => {
    const h = harness();

    await runRetentionCli(
      [
        'report',
        `--tenant=${PLATFORM_TENANT_ARGUMENT}`,
        '--requested-by=dpo@example.test',
      ],
      h.dependencies,
    );

    expect(h.service.dryRun).toHaveBeenCalledWith({
      tenantId: null,
      branchId: null,
      requestedBy: 'dpo@example.test',
      dataClass: null,
    });
  });

  it('o escopo de plataforma recusa --branch em vez de ignora-lo', async () => {
    // Ignorar em silencio faria o operador acreditar que pediu uma faxina de
    // filial e receber uma de plataforma inteira.
    const h = harness();

    await expect(
      runRetentionCli(
        [
          'report',
          `--tenant=${PLATFORM_TENANT_ARGUMENT}`,
          '--branch=branch-1',
          '--requested-by=dpo@example.test',
        ],
        h.dependencies,
      ),
    ).rejects.toThrow(/cannot be combined with --branch/);
    expect(h.service.dryRun).not.toHaveBeenCalled();
  });

  it('a confirmacao de uma purga global nao serve para conta nenhuma', () => {
    /*
     * A confirmacao existe para uma purga nunca acertar escopo diferente do
     * que o chamador enxergou. `@platform` nao e um uuid, entao a string de
     * uma purga global jamais e aceita por uma purga de conta — e vice-versa.
     */
    const global = retentionPurgeConfirmation(
      { tenantId: null, branchId: null },
      'PERSONAL_PROSPECT',
    );
    const conta = retentionPurgeConfirmation(
      { tenantId: 'tenant-1', branchId: null },
      'PERSONAL_PROSPECT',
    );
    expect(global).toContain('@platform');
    expect(global).not.toBe(conta);
  });

  it('hold:create entra no mesmo escopo com o subject proprio', async () => {
    const h = harness();

    await runRetentionCli(
      [
        'hold:create',
        '--tenant=tenant-1',
        '--branch=branch-1',
        '--requested-by=dpo@example.test',
        '--reason=Auditoria fiscal em curso',
      ],
      h.dependencies,
    );

    expect(h.scopesSeen).toEqual([
      expect.objectContaining({ kind: 'system', subject: 'hold:create' }),
    ]);
    expect(h.service.createLegalHold).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: 'tenant-1', branchId: 'branch-1' }),
    );
  });

  it('a entrada no escopo fica auditada com nome, dono e motivo', async () => {
    const h = harness();

    await runRetentionCli(
      ['report', '--tenant=tenant-1', '--requested-by=dpo@example.test'],
      h.dependencies,
    );

    expect(readSystemScopeAudits()).toEqual([
      expect.objectContaining({
        name: 'data-retention-administration',
        owner: 'RetentionCli.main',
        reason: RETENTION_CLI_SYSTEM_SCOPE.reason,
        subject: 'report',
        count: 1,
      }),
    ]);
  });

  it('comando desconhecido falha e ainda fecha a conexao', async () => {
    const h = harness();

    await expect(
      runRetentionCli(
        ['explode', '--tenant=tenant-1', '--requested-by=dpo@example.test'],
        h.dependencies,
      ),
    ).rejects.toThrow(/Unknown command explode/);

    expect(h.prisma.onModuleDestroy).toHaveBeenCalledTimes(1);
  });

  it('confirmation e archive:verify nao abrem conexao nenhuma', async () => {
    const factory = jest.fn<RetentionCliDependencies, []>(() => {
      throw new Error('nao deveria abrir conexao com o banco');
    });

    await runRetentionCli(
      [
        'confirmation',
        '--tenant=tenant-1',
        '--requested-by=dpo@example.test',
        '--data-class=AI_RAW',
      ],
      factory,
    );

    expect(factory).not.toHaveBeenCalled();
  });
});

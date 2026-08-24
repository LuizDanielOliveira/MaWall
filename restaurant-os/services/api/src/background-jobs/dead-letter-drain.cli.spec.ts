import {
  readSystemScopeAudits,
  resetSystemScopeAudits,
  SYSTEM_SCOPE_ALLOWLIST,
  TenantContextService,
} from '../database/tenant-context.service';
import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  DLQ_DRAIN_SYSTEM_SCOPE,
  runDrainCli,
  runDrainWithinSystemScope,
} from './dead-letter-drain.cli';

/**
 * TEN-01 — a campanha de drenagem entra em SystemScope NOMEADO antes de tocar
 * o banco.
 *
 * O custo de nao entrar foi medido em producao em 24/08/2026: o CLI varreu os
 * 71.347 envelopes do incidente de julho, planejou 71.347 descartes e
 * terminou com `removedDeadLetterCount: 0` e 71.347 "Falha nao classificada" —
 * uma por grupo. O diario duravel de resolucao e a auditoria por grupo sao
 * modelos tenant-scoped; com o guard em enforce (o modo de producao), escrever
 * neles sem escopo e recusado. Local, com o guard desligado, tudo passava.
 *
 * Estas provas nao precisam de Postgres: elas medem o ATO de abrir o escopo.
 */
describe('CLI de drenagem da DLQ - escopo de sistema', () => {
  beforeEach(() => {
    resetSystemScopeAudits();
  });

  it('CONTRACT: o par nome+dono do CLI esta no allowlist compilado de escopos', () => {
    expect(SYSTEM_SCOPE_ALLOWLIST[DLQ_DRAIN_SYSTEM_SCOPE.name]).toContain(
      DLQ_DRAIN_SYSTEM_SCOPE.owner,
    );
    expect(DLQ_DRAIN_SYSTEM_SCOPE.reason.length).toBeGreaterThan(20);
  });

  it('CONTRACT: a campanha roda DENTRO do escopo, com dono, motivo e comando no contexto ativo', async () => {
    const tenantContext = new TenantContextService();
    const vistos: Array<{
      kind: string;
      name?: string;
      owner?: string;
      subject?: string | null;
    }> = [];

    const devolvido = await runDrainWithinSystemScope(
      tenantContext,
      'drain',
      async () => {
        const escopo = tenantContext.current()?.scope ?? null;
        vistos.push({
          kind: String(escopo?.kind),
          name: escopo && 'name' in escopo ? escopo.name : undefined,
          owner: escopo && 'owner' in escopo ? escopo.owner : undefined,
          subject: escopo && 'subject' in escopo ? escopo.subject : undefined,
        });
        return 'relatorio';
      },
    );

    expect(devolvido).toBe('relatorio');
    expect(vistos).toEqual([
      {
        kind: 'system',
        name: 'dlq-drain-campaign',
        owner: 'DeadLetterDrainCli.main',
        subject: 'drain',
      },
    ]);
    // Fora do escopo o contexto volta a ser nenhum: a campanha nao deixa
    // poder de sistema ligado para quem vier depois no mesmo processo.
    expect(tenantContext.current()?.scope ?? null).toBeNull();
  });

  it('CONTRACT: o comando executado vai no subject - inventory e drain nao se confundem na auditoria', async () => {
    const tenantContext = new TenantContextService();
    for (const comando of ['inventory', 'drain', 'resume']) {
      await runDrainWithinSystemScope(tenantContext, comando, async () => null);
    }
    // `readSystemScopeAudits` devolve ORDENADO por nome:dono:subject:motivo,
    // nao por ordem de entrada — a auditoria e um conjunto, nao uma linha do
    // tempo. O que esta prova mede e que os tres comandos aparecem separados,
    // cada um com seu subject, em vez de colapsarem numa entrada so.
    const auditados = readSystemScopeAudits()
      .filter((entry) => entry.name === DLQ_DRAIN_SYSTEM_SCOPE.name)
      .map((entry) => entry.subject);
    expect(auditados).toEqual(['drain', 'inventory', 'resume']);
  });

  it('CONTRACT: importar o CLI nao executa a campanha - a entrada e do processo, nao do import', () => {
    // Esta e a prova do defeito que este arquivo criou e consertou: sem a
    // guarda `require.main === module`, importar o modulo rodava `main()` sem
    // argumentos e marcava process.exitCode = 1. O jest terminava vermelho com
    // 5.256 testes verdes.
    expect(process.exitCode === undefined || process.exitCode === 0).toBe(true);
  });

  it('FAULT_INJECTION: campanha que estoura propaga o erro e ainda assim fecha o escopo', async () => {
    const tenantContext = new TenantContextService();
    const explosao = new Error('falha no meio da campanha');

    await expect(
      runDrainWithinSystemScope(tenantContext, 'drain', async () => {
        throw explosao;
      }),
    ).rejects.toBe(explosao);

    expect(tenantContext.current()?.scope ?? null).toBeNull();
  });
  it('CONTRACT: o comando drain roda dentro do escopo - medido no despacho REAL, nao no involucro', async () => {
    // Esta e a prova que faltava. As quatro acima exercitam
    // `runDrainWithinSystemScope` diretamente: reverter a linha de despacho em
    // `runDrainCli` (voltar a chamar `runner.run()` fora do escopo) deixava
    // todas elas verdes e a campanha voltava a ser 24/08/2026 - 71.347
    // varridos, 71.347 "Falha nao classificada", zero removidos.
    //
    // Aqui o CLI e dirigido de verdade, com a infraestrutura injetada, e o
    // escopo e observado NO INSTANTE em que o runner toca a infra.
    const tenantContext = new TenantContextService();
    const escopos: Array<Record<string, unknown> | null> = [];
    const journal = join(
      tmpdir(),
      `dlq-drain-cli-${process.pid}-${Math.random().toString(16).slice(2)}.jsonl`,
    );

    const infra = {
      service: {
        discardDeadLetterBatch: () => Promise.reject(new Error('nao usado')),
        redriveDeadLetterBatch: () => Promise.reject(new Error('nao usado')),
      },
      inventory: {
        page: () => {
          const ativo = tenantContext.current()?.scope ?? null;
          escopos.push(
            ativo ? (ativo as unknown as Record<string, unknown>) : null,
          );
          return Promise.resolve([]);
        },
      },
      fence: null,
      tenantContext,
      close: () => Promise.resolve(),
    };

    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    try {
      await runDrainCli(
        [
          'drain',
          '--source-job=outbox.relay',
          '--reason=Prova de despacho do CLI dentro do escopo de sistema',
          '--actor-tenant=tenant-de-prova',
          '--requested-by=prova',
          `--journal=${journal}`,
        ],
        () => Promise.resolve(infra as never),
      );
    } finally {
      stdout.mockRestore();
      rmSync(journal, { force: true });
    }

    // O inventario e a PRIMEIRA coisa que o runner faz depois de abrir o
    // diario: se o escopo nao estivesse ativo ali, nao estaria em lugar nenhum.
    expect(escopos).toHaveLength(1);
    expect(escopos[0]).toMatchObject({
      kind: 'system',
      name: 'dlq-drain-campaign',
      owner: 'DeadLetterDrainCli.main',
      subject: 'drain',
    });
    // E o escopo fecha: o processo nao continua com poder de sistema ligado.
    expect(tenantContext.current()?.scope ?? null).toBeNull();
  });
});

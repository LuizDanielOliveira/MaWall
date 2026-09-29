import {
  parseRepairArguments,
  runRepairCli,
  type RepairInfra,
} from './physical-completion-repair.cli';
import type { RepairReport } from './physical-completion-repair.runner';

/**
 * O CLI DO REPARO (V3-PHY08): dry-run por padrao, apply so com o tenant
 * nomeado duas vezes, e o trabalho sempre dentro do escopo DO tenant.
 */
describe('delivery:physical-repair — argumentos', () => {
  const agora = new Date('2026-09-27T21:00:00.000Z');

  it('sem --apply e dry-run, com corte padrao de dez minutos e teto 200', () => {
    expect(parseRepairArguments(['--tenant=t-1'], agora)).toEqual({
      mode: 'dry-run',
      tenantId: 't-1',
      confirmTenant: null,
      deliveredBefore: new Date('2026-09-27T20:50:00.000Z'),
      max: 200,
    });
    expect(
      parseRepairArguments(['--tenant=t-1', '--dry-run'], agora).mode,
    ).toBe('dry-run');
  });

  it('--apply exige --confirm-tenant IGUAL ao tenant', () => {
    expect(() =>
      parseRepairArguments(['--tenant=t-1', '--apply'], agora),
    ).toThrow(/confirm-tenant/);
    expect(() =>
      parseRepairArguments(
        ['--tenant=t-1', '--apply', '--confirm-tenant=t-2'],
        agora,
      ),
    ).toThrow(/confirm-tenant/);
    expect(
      parseRepairArguments(
        ['--tenant=t-1', '--apply', '--confirm-tenant=t-1'],
        agora,
      ),
    ).toMatchObject({ mode: 'apply', confirmTenant: 't-1' });
  });

  it('recusa o que nao entende, em vez de adivinhar', () => {
    for (const argv of [
      [],
      ['--apply', '--dry-run', '--tenant=t-1', '--confirm-tenant=t-1'],
      ['--tenant=t-1', '--max=0'],
      ['--tenant=t-1', '--max=dez'],
      ['--tenant=t-1', '--delivered-before=ontem'],
      ['--tenant=t-1', '--forca'],
      ['--tenant=t-1', '--tenant=t-2'],
      ['tenant=t-1'],
    ]) {
      expect(() => parseRepairArguments(argv, agora)).toThrow();
    }
  });

  it('roda o runner DENTRO do escopo do tenant e fecha a infraestrutura', async () => {
    const report: RepairReport = {
      mode: 'dry-run',
      tenantId: 't-1',
      deliveredBefore: agora.toISOString(),
      processedAt: agora.toISOString(),
      branches: 0,
      candidates: 0,
      applied: 0,
      failed: 0,
      totals: {},
      rows: [],
    };
    const escopos: string[] = [];
    const run = jest.fn().mockResolvedValue(report);
    const close = jest.fn().mockResolvedValue(undefined);
    const infra = {
      runner: { run },
      tenantContext: {
        runWithTenant: <T>(tenantId: string, callback: () => T): T => {
          escopos.push(tenantId);
          return callback();
        },
      },
      close,
    } as unknown as RepairInfra;
    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true);
    const stderr = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    try {
      await expect(
        runRepairCli(['--tenant=t-1'], () => Promise.resolve(infra)),
      ).resolves.toBe(report);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
    expect(escopos).toEqual(['t-1']);
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({ mode: 'dry-run', tenantId: 't-1' }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  });

  /*
   * LINHA QUE FALHOU NAO E SUCESSO: o relatorio sai inteiro no stdout, o
   * stderr aponta a falha e o processo termina com codigo 1. Sem falha, o
   * codigo de saida nao e tocado.
   */
  it.each([
    { failed: 1, codigo: 1 },
    { failed: 0, codigo: undefined },
  ])(
    'com $failed linha(s) FAILED_* o codigo de saida e $codigo, e o relatorio sai inteiro',
    async ({ failed, codigo }) => {
      const report: RepairReport = {
        mode: 'apply',
        tenantId: 't-1',
        deliveredBefore: agora.toISOString(),
        processedAt: agora.toISOString(),
        branches: 1,
        candidates: 1,
        applied: 0,
        failed,
        totals: failed ? { FAILED_P2028: 1 } : { SKIP_NO_EVIDENCE: 1 },
        rows: [],
      };
      const infra = {
        runner: { run: jest.fn().mockResolvedValue(report) },
        tenantContext: {
          runWithTenant: <T>(_tenantId: string, callback: () => T): T =>
            callback(),
        },
        close: jest.fn().mockResolvedValue(undefined),
      } as unknown as RepairInfra;
      const impresso: string[] = [];
      const avisos: string[] = [];
      const stdout = jest
        .spyOn(process.stdout, 'write')
        .mockImplementation((chunk: string | Uint8Array) => {
          impresso.push(String(chunk));
          return true;
        });
      const stderr = jest
        .spyOn(process.stderr, 'write')
        .mockImplementation((chunk: string | Uint8Array) => {
          avisos.push(String(chunk));
          return true;
        });
      const codigoAntes = process.exitCode;
      process.exitCode = undefined;
      const executar = async () => {
        try {
          await runRepairCli(
            ['--tenant=t-1', '--apply', '--confirm-tenant=t-1'],
            () => Promise.resolve(infra),
          );
          return process.exitCode;
        } finally {
          process.exitCode = codigoAntes;
          stdout.mockRestore();
          stderr.mockRestore();
        }
      };
      const codigoDeSaida = await executar();
      expect(codigoDeSaida).toBe(codigo);
      expect(JSON.parse(impresso.join(''))).toEqual(report);
      expect(avisos.join('')).toMatch(failed ? /FALHARAM/ : /^$/);
    },
  );
});

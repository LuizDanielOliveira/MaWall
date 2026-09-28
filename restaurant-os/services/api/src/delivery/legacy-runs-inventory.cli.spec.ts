import {
  parseLegacyRunsArguments,
  runLegacyRunsCli,
  type LegacyRunsInfra,
} from './legacy-runs-inventory.cli';
import type { LegacyRunsReport } from './legacy-runs-inventory';

/**
 * O CLI DO INVENTARIO DO LEGADO (Entregas V3, 5.0): so leitura, `--tenant`
 * obrigatorio, `--apply` recusado com nome (e o 5.8), e o trabalho sempre
 * dentro do escopo DO tenant.
 */
describe('delivery:legacy-runs — argumentos', () => {
  it('--tenant basta; --dry-run e aceito e e o unico modo', () => {
    expect(parseLegacyRunsArguments(['--tenant=t-1'])).toEqual({
      tenantId: 't-1',
    });
    expect(parseLegacyRunsArguments(['--tenant=t-1', '--dry-run'])).toEqual({
      tenantId: 't-1',
    });
  });

  it('--apply e recusado dizendo que a materializacao e o subpasso 5.8', () => {
    expect(() => parseLegacyRunsArguments(['--tenant=t-1', '--apply'])).toThrow(
      /5\.8/,
    );
  });

  it('recusa o que nao entende, em vez de adivinhar', () => {
    for (const argv of [
      [],
      ['--dry-run'],
      ['--tenant=t-1', '--forca'],
      ['--tenant=t-1', '--branch=b-1'],
      ['--tenant=t-1', '--tenant=t-2'],
      ['--tenant='],
      ['tenant=t-1'],
    ]) {
      expect(() => parseLegacyRunsArguments(argv)).toThrow();
    }
  });

  it('roda o inventario DENTRO do escopo do tenant, imprime o relatorio e fecha a infraestrutura', async () => {
    const report: LegacyRunsReport = {
      mode: 'dry-run',
      tenantId: 't-1',
      processedAt: '2026-09-28T00:00:00.000Z',
      branches: [],
      totals: {
        openLegacyStops: 0,
        openLegacyGroups: 0,
        oldestOpenDispatchedAt: null,
        ambiguousGroups: 0,
        ambiguousOpenGroups: 0,
        closedHistoricalStops: 0,
        closedHistoricalGroups: 0,
      },
      openLegacyIsZero: true,
    };
    const escopos: string[] = [];
    const dentro: boolean[] = [];
    let noEscopo = false;
    const run = jest.fn(() => {
      dentro.push(noEscopo);
      return Promise.resolve(report);
    });
    const close = jest.fn().mockResolvedValue(undefined);
    const infra: LegacyRunsInfra = {
      inventory: { run },
      tenantContext: {
        runWithTenant: <T>(tenantId: string, callback: () => T): T => {
          escopos.push(tenantId);
          noEscopo = true;
          try {
            return callback();
          } finally {
            noEscopo = false;
          }
        },
      },
      close,
    };
    const impresso: string[] = [];
    const stdout = jest
      .spyOn(process.stdout, 'write')
      .mockImplementation((chunk: string | Uint8Array) => {
        impresso.push(String(chunk));
        return true;
      });
    const stderr = jest
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true);
    try {
      await expect(
        runLegacyRunsCli(['--tenant=t-1'], () => Promise.resolve(infra)),
      ).resolves.toBe(report);
    } finally {
      stdout.mockRestore();
      stderr.mockRestore();
    }
    expect(escopos).toEqual(['t-1']);
    expect(dentro).toEqual([true]);
    expect(run).toHaveBeenCalledWith({ tenantId: 't-1' });
    expect(JSON.parse(impresso.join(''))).toEqual(report);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('argumento invalido nao abre infraestrutura nenhuma', async () => {
    const createInfra = jest.fn();
    await expect(
      runLegacyRunsCli(['--tenant=t-1', '--apply'], createInfra),
    ).rejects.toThrow(/5\.8/);
    expect(createInfra).not.toHaveBeenCalled();
  });
});

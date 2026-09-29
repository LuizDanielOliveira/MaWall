import {
  parseLegacyRunsArguments,
  runLegacyRunsCli,
  type LegacyRunsInfra,
} from './legacy-runs-inventory.cli';
import type { LegacyRunsReport } from './legacy-runs-inventory';
import type { LegacyMaterializeReport } from './legacy-runs-materialize';

/**
 * O CLI DO LEGADO DA CORRIDA (Entregas V3: inventario no 5.0, materializacao
 * no 5.8): `--tenant` obrigatorio; dry-run so le (inventario e o plano);
 * `--apply` so com `--confirm-tenant` igual; o trabalho sempre dentro do
 * escopo DO tenant.
 */
const inventoryReport: LegacyRunsReport = {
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

function materializationReport(
  mode: 'dry-run' | 'apply',
  failed = 0,
): LegacyMaterializeReport {
  return {
    mode,
    tenantId: 't-1',
    processedAt: '2026-09-28T00:00:00.000Z',
    max: 200,
    candidates: 1 + failed,
    totals: {
      materialize: 1,
      skippedAmbiguous: 0,
      skippedAlreadyLinked: 0,
      skippedChanged: 0,
      failed,
      linkedStops: mode === 'apply' ? 2 : 0,
    },
    rows: [],
  };
}

function harness(materialization: LegacyMaterializeReport) {
  const escopos: string[] = [];
  const chamadas: string[] = [];
  let noEscopo = false;
  const inventoryRun = jest.fn(() => {
    chamadas.push(`inventario:${noEscopo}`);
    return Promise.resolve(inventoryReport);
  });
  const materializerRun = jest.fn(() => {
    chamadas.push(`materializacao:${noEscopo}`);
    return Promise.resolve(materialization);
  });
  const close = jest.fn().mockResolvedValue(undefined);
  const infra: LegacyRunsInfra = {
    inventory: { run: inventoryRun },
    materializer: { run: materializerRun },
    tenantContext: {
      runWithTenant: <T>(tenantId: string, callback: () => T): T => {
        escopos.push(tenantId);
        noEscopo = true;
        // O callback e assincrono: o escopo vale ate a promessa dele acabar.
        const result = callback();
        if (result instanceof Promise) {
          return result.finally(() => {
            noEscopo = false;
          }) as T;
        }
        noEscopo = false;
        return result;
      },
    },
    close,
  };
  return { infra, escopos, chamadas, inventoryRun, materializerRun, close };
}

async function captured<T>(run: () => Promise<T>) {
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
    const result = await run();
    return { result, impresso: impresso.join('') };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

describe('delivery:legacy-runs — argumentos', () => {
  const previousExitCode = process.exitCode;
  afterEach(() => {
    process.exitCode = previousExitCode;
  });

  it('--tenant basta: dry-run, sem confirmacao, 200 grupos no plano', () => {
    const esperado = {
      tenantId: 't-1',
      mode: 'dry-run',
      confirmTenant: null,
      max: 200,
    };
    expect(parseLegacyRunsArguments(['--tenant=t-1'])).toEqual(esperado);
    expect(parseLegacyRunsArguments(['--tenant=t-1', '--dry-run'])).toEqual(
      esperado,
    );
    expect(
      parseLegacyRunsArguments(['--tenant=t-1', '--dry-run', '--max=3']),
    ).toEqual({ ...esperado, max: 3 });
  });

  it('--apply so com --confirm-tenant IGUAL a --tenant', () => {
    expect(() => parseLegacyRunsArguments(['--tenant=t-1', '--apply'])).toThrow(
      /--confirm-tenant/,
    );
    expect(() =>
      parseLegacyRunsArguments([
        '--tenant=t-1',
        '--apply',
        '--confirm-tenant=t-2',
      ]),
    ).toThrow(/--confirm-tenant/);
    expect(
      parseLegacyRunsArguments([
        '--tenant=t-1',
        '--apply',
        '--confirm-tenant=t-1',
        '--max=50',
      ]),
    ).toEqual({
      tenantId: 't-1',
      mode: 'apply',
      confirmTenant: 't-1',
      max: 50,
    });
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
      ['--tenant=t-1', '--apply', '--dry-run', '--confirm-tenant=t-1'],
      ['--tenant=t-1', '--apply', '--apply', '--confirm-tenant=t-1'],
      ['--tenant=t-1', '--confirm-tenant=t-1'],
      ['--tenant=t-1', '--max=0'],
      ['--tenant=t-1', '--max=501'],
      ['--tenant=t-1', '--max=1.5'],
      ['--tenant=t-1', '--max=dez'],
    ]) {
      expect(() => parseLegacyRunsArguments(argv)).toThrow();
    }
  });

  it('dry-run: inventario e plano DENTRO do escopo do tenant, um relatorio so, e fecha a infraestrutura', async () => {
    const plano = materializationReport('dry-run');
    const h = harness(plano);
    const { result, impresso } = await captured(() =>
      runLegacyRunsCli(['--tenant=t-1'], () => Promise.resolve(h.infra)),
    );
    expect(result).toEqual({ ...inventoryReport, materialization: plano });
    expect(JSON.parse(impresso)).toEqual(result);
    expect(h.escopos).toEqual(['t-1']);
    expect(h.chamadas).toEqual(['inventario:true', 'materializacao:true']);
    expect(h.inventoryRun).toHaveBeenCalledWith({ tenantId: 't-1' });
    expect(h.materializerRun).toHaveBeenCalledWith({
      tenantId: 't-1',
      mode: 'dry-run',
      confirmTenant: null,
      max: 200,
    });
    expect(h.close).toHaveBeenCalledTimes(1);
    expect(process.exitCode ?? 0).toBe(0);
  });

  it('apply: materializa e so DEPOIS conta de novo; falha de grupo vira codigo 1 com o relatorio inteiro', async () => {
    const aplicado = materializationReport('apply', 1);
    const h = harness(aplicado);
    const { result, impresso } = await captured(() =>
      runLegacyRunsCli(
        ['--tenant=t-1', '--apply', '--confirm-tenant=t-1', '--max=10'],
        () => Promise.resolve(h.infra),
      ),
    );
    expect(result).toEqual({
      mode: 'apply',
      tenantId: 't-1',
      materialization: aplicado,
      after: inventoryReport,
    });
    expect(JSON.parse(impresso)).toEqual(result);
    expect(h.chamadas).toEqual(['materializacao:true', 'inventario:true']);
    expect(h.materializerRun).toHaveBeenCalledWith({
      tenantId: 't-1',
      mode: 'apply',
      confirmTenant: 't-1',
      max: 10,
    });
    expect(process.exitCode).toBe(1);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('argumento invalido nao abre infraestrutura nenhuma', async () => {
    const createInfra = jest.fn();
    await expect(
      runLegacyRunsCli(['--tenant=t-1', '--apply'], createInfra),
    ).rejects.toThrow(/--confirm-tenant/);
    expect(createInfra).not.toHaveBeenCalled();
  });
});

import {
  parseRollbackCensusArguments,
  ROLLBACK_CENSUS_NO_GO_EXIT,
  runRollbackCensusCli,
  type RollbackCensusInfra,
} from './rollback-census.cli';
import type { RollbackCensusReport } from './rollback-census';

/**
 * O CLI DO CENSO ANTES DO ROLLBACK (Entregas V3, V3-MIG04): `--tenant`
 * obrigatorio e nada mais; so leitura; o trabalho dentro do escopo DO tenant;
 * o codigo de saida e o veredito (0 GO, 2 NO_GO) e a infra fecha sempre.
 */
function report(
  blocking: RollbackCensusReport['blocking'],
): RollbackCensusReport {
  const zero = {
    returningGoods: 0,
    redispatchedOpen: 0,
    awaitingRedispatch: 0,
    activeIncidents: 0,
    goodsWithCourier: 0,
    unreadableDoorDeclarations: 0,
  };
  const blockers = { ...zero };
  for (const name of blocking) blockers[name] = 1;
  return {
    mode: 'read-only',
    tenantId: 't-1',
    processedAt: '2026-09-28T00:00:00.000Z',
    branches: [],
    totals: {
      ...blockers,
      openRuns: 1,
      deliveredAwaitingSettlement: 0,
      receiptCorrections: 0,
    },
    blocking,
    verdict: blocking.length === 0 ? 'GO' : 'NO_GO',
  };
}

function harness(result: RollbackCensusReport, failure?: Error) {
  const escopos: string[] = [];
  let noEscopo = false;
  const chamadas: boolean[] = [];
  const run = jest.fn(() => {
    chamadas.push(noEscopo);
    return failure ? Promise.reject(failure) : Promise.resolve(result);
  });
  const close = jest.fn().mockResolvedValue(undefined);
  const infra: RollbackCensusInfra = {
    census: { run },
    tenantContext: {
      runWithTenant: <T>(tenantId: string, callback: () => T): T => {
        escopos.push(tenantId);
        noEscopo = true;
        const value = callback();
        if (value instanceof Promise) {
          return value.finally(() => {
            noEscopo = false;
          }) as T;
        }
        noEscopo = false;
        return value;
      },
    },
    close,
  };
  return { infra, escopos, chamadas, run, close };
}

async function captured<T>(work: () => Promise<T>) {
  const impresso: string[] = [];
  const aviso: string[] = [];
  const stdout = jest
    .spyOn(process.stdout, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      impresso.push(String(chunk));
      return true;
    });
  const stderr = jest
    .spyOn(process.stderr, 'write')
    .mockImplementation((chunk: string | Uint8Array) => {
      aviso.push(String(chunk));
      return true;
    });
  try {
    const result = await work();
    return { result, impresso: impresso.join(''), aviso: aviso.join('') };
  } finally {
    stdout.mockRestore();
    stderr.mockRestore();
  }
}

describe('delivery:rollback-census — argumentos', () => {
  it('--tenant e o unico argumento, e e obrigatorio', () => {
    expect(parseRollbackCensusArguments(['--tenant=t-1'])).toEqual({
      tenantId: 't-1',
    });
    expect(() => parseRollbackCensusArguments([])).toThrow(
      '--tenant=<id> e obrigatorio.',
    );
    expect(() => parseRollbackCensusArguments(['--tenant='])).toThrow(
      'Argumento invalido',
    );
    expect(() =>
      parseRollbackCensusArguments(['--tenant=t-1', '--tenant=t-2']),
    ).toThrow('Argumento duplicado');
  });

  it('nao existe modo de escrita: --apply, --dry-run e qualquer outra opcao sao recusados', () => {
    for (const argv of [
      ['--tenant=t-1', '--apply'],
      ['--tenant=t-1', '--dry-run'],
      ['--tenant=t-1', '--confirm-tenant=t-1'],
      ['t-1'],
    ]) {
      expect(() => parseRollbackCensusArguments(argv)).toThrow();
    }
  });
});

describe('delivery:rollback-census — execucao', () => {
  const previousExitCode = process.exitCode;
  afterEach(() => {
    process.exitCode = previousExitCode;
  });

  it('GO: roda dentro do escopo do tenant, imprime o relatorio, sai 0 e fecha', async () => {
    process.exitCode = undefined;
    const h = harness(report([]));
    const { result, impresso, aviso } = await captured(() =>
      runRollbackCensusCli(['--tenant=t-1'], () => Promise.resolve(h.infra)),
    );
    expect(h.escopos).toEqual(['t-1']);
    expect(h.chamadas).toEqual([true]);
    expect(h.run).toHaveBeenCalledWith({ tenantId: 't-1' });
    expect(JSON.parse(impresso)).toEqual(result);
    expect(aviso).toContain('GO');
    expect(process.exitCode).toBeUndefined();
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('NO_GO: sai 2 e nomeia os bloqueios, sem deixar de imprimir o relatorio inteiro', async () => {
    process.exitCode = undefined;
    const h = harness(report(['returningGoods', 'activeIncidents']));
    const { impresso, aviso } = await captured(() =>
      runRollbackCensusCli(['--tenant=t-1'], () => Promise.resolve(h.infra)),
    );
    expect(JSON.parse(impresso)).toMatchObject({
      verdict: 'NO_GO',
      blocking: ['returningGoods', 'activeIncidents'],
    });
    expect(aviso).toContain('NO_GO: returningGoods, activeIncidents');
    expect(process.exitCode).toBe(ROLLBACK_CENSUS_NO_GO_EXIT);
    expect(ROLLBACK_CENSUS_NO_GO_EXIT).toBe(2);
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('erro no censo: propaga, nao imprime veredito e fecha a infra do mesmo jeito', async () => {
    const h = harness(report([]), new Error('banco fora'));
    await expect(
      captured(() =>
        runRollbackCensusCli(['--tenant=t-1'], () => Promise.resolve(h.infra)),
      ),
    ).rejects.toThrow('banco fora');
    expect(h.close).toHaveBeenCalledTimes(1);
  });

  it('argumento invalido falha antes de abrir o banco', async () => {
    const create = jest.fn();
    await expect(runRollbackCensusCli(['--apply'], create)).rejects.toThrow();
    expect(create).not.toHaveBeenCalled();
  });
});

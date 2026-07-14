import { onda2cPreflightCli } from './onda2c-preflight.cli';
import {
  inspectOnda2cWriterQuiescence,
  ONDA2C_QUIESCED_WRITER_FLAGS,
  type Onda2cPreflightResult,
  parseOnda2cPreflightPhase,
  waitForOnda2cStrict,
} from './onda2c-preflight';

const STRICT_NOT_READY: Onda2cPreflightResult = {
  ready: false,
  phase: 'strict',
  databaseMode: 'bootstrap',
  findings: [{ edge: 'catalog.table.Branch', violations: 1 }],
};

describe('Onda 2C database preflight', () => {
  it('requires an explicit phase', () => {
    expect(parseOnda2cPreflightPhase('pre-migration')).toBe('pre-migration');
    expect(parseOnda2cPreflightPhase('strict')).toBe('strict');
    expect(parseOnda2cPreflightPhase(undefined)).toBeNull();
    expect(parseOnda2cPreflightPhase('wait-strict')).toBeNull();
  });

  it('requires every legacy writer to be explicitly quiesced', () => {
    const quiesced = Object.fromEntries(
      ONDA2C_QUIESCED_WRITER_FLAGS.map((name) => [name, 'false']),
    );
    expect(inspectOnda2cWriterQuiescence(quiesced)).toEqual([]);

    expect(
      inspectOnda2cWriterQuiescence({
        ...quiesced,
        ALERTS_ENGINE_ENABLED: 'auto',
        PATTERN_MONITOR_ENABLED: 'true',
      }),
    ).toEqual([
      {
        edge: 'configuration.writer.PATTERN_MONITOR_ENABLED',
        violations: 1,
      },
      {
        edge: 'configuration.writer.ALERTS_ENGINE_ENABLED',
        violations: 1,
      },
    ]);
  });

  it('requires quiescence only while an existing database is not strict-ready', async () => {
    const output: string[] = [];
    const inspect = jest.fn().mockResolvedValue({
      ...STRICT_NOT_READY,
      databaseMode: 'existing-database',
    });

    await expect(
      onda2cPreflightCli(
        ['pre-migration'],
        { DATABASE_URL: 'postgresql://unused' },
        (line) => output.push(line),
        (line) => output.push(line),
        inspect,
      ),
    ).resolves.toBe(2);
    expect(JSON.parse(output[0] ?? '{}')).toMatchObject({
      ready: false,
      phase: 'pre-migration',
      mode: 'existing-database',
      attempts: 1,
    });
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it('allows extracted writers after the strict schema is already installed', async () => {
    const output: string[] = [];
    const strictReady: Onda2cPreflightResult = {
      ready: true,
      phase: 'strict',
      databaseMode: 'existing-database',
      findings: [],
    };
    const preReady: Onda2cPreflightResult = {
      ...strictReady,
      phase: 'pre-migration',
    };
    const inspect = jest
      .fn()
      .mockResolvedValueOnce(strictReady)
      .mockResolvedValueOnce(preReady);

    await expect(
      onda2cPreflightCli(
        ['pre-migration'],
        {
          DATABASE_URL: 'postgresql://unused',
          PATTERN_MONITOR_ENABLED: 'true',
          OUTCOME_MONITOR_ENABLED: 'true',
        },
        (line) => output.push(line),
        (line) => output.push(line),
        inspect,
      ),
    ).resolves.toBe(0);
    expect(inspect).toHaveBeenNthCalledWith(1, 'postgresql://unused', 'strict');
    expect(inspect).toHaveBeenNthCalledWith(
      2,
      'postgresql://unused',
      'pre-migration',
    );
  });

  it('waits with bounded backoff for the API schema to become strict-ready', async () => {
    let clock = 0;
    let inspection = 0;
    const ready: Onda2cPreflightResult = {
      ready: true,
      phase: 'strict',
      databaseMode: 'existing-database',
      findings: [],
    };

    const waited = await waitForOnda2cStrict('postgresql://unused', {
      timeoutMs: 10_000,
      intervalMs: 2_000,
      now: () => clock,
      sleep: (milliseconds) => {
        clock += milliseconds;
        return Promise.resolve();
      },
      inspect: () => {
        inspection += 1;
        return Promise.resolve(inspection === 3 ? ready : STRICT_NOT_READY);
      },
    });

    expect(waited).toEqual({ result: ready, attempts: 3, timedOut: false });
    expect(clock).toBe(4_000);
  });

  it('returns the last strict finding after the wait deadline', async () => {
    let clock = 0;
    const waited = await waitForOnda2cStrict('postgresql://unused', {
      timeoutMs: 4_000,
      intervalMs: 2_000,
      now: () => clock,
      sleep: (milliseconds) => {
        clock += milliseconds;
        return Promise.resolve();
      },
      inspect: () => Promise.resolve(STRICT_NOT_READY),
    });

    expect(waited).toEqual({
      result: STRICT_NOT_READY,
      attempts: 3,
      timedOut: true,
    });
  });
});

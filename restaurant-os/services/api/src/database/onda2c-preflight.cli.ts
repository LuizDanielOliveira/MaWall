import {
  inspectOnda2cWriterQuiescence,
  parseOnda2cPreflightPhase,
  runOnda2cPreflight,
  waitForOnda2cStrict,
} from './onda2c-preflight';

export async function onda2cPreflightCli(
  argv: readonly string[] = process.argv.slice(2),
  environment: Record<string, string | undefined> = process.env,
  write: (line: string) => void = (line) => console.log(line),
  writeError: (line: string) => void = (line) => console.error(line),
): Promise<0 | 1 | 2> {
  const waitForStrict = argv[0] === 'wait-strict';
  const phase = waitForStrict ? 'strict' : parseOnda2cPreflightPhase(argv[0]);
  if (!phase) {
    writeError(
      JSON.stringify({
        event: 'onda2c_database_preflight_failed',
        errorType: 'PREFLIGHT_PHASE_INVALID',
      }),
    );
    return 1;
  }

  if (phase === 'pre-migration') {
    const findings = inspectOnda2cWriterQuiescence(environment);
    if (findings.length > 0) {
      write(
        JSON.stringify({
          event: 'onda2c_database_preflight',
          ready: false,
          phase,
          mode: 'not-inspected',
          findings,
          waited: false,
          attempts: 0,
          timedOut: false,
        }),
      );
      return 2;
    }
  }

  const configuredUrl = environment.DATABASE_URL;
  if (!configuredUrl) {
    writeError(
      JSON.stringify({
        event: 'onda2c_database_preflight_failed',
        errorType: 'DATABASE_URL_REQUIRED',
      }),
    );
    return 1;
  }

  try {
    const waitResult = waitForStrict
      ? await waitForOnda2cStrict(configuredUrl)
      : {
          result: await runOnda2cPreflight(configuredUrl, phase),
          attempts: 1,
          timedOut: false,
        };
    const { result } = waitResult;
    write(
      JSON.stringify({
        event: 'onda2c_database_preflight',
        ready: result.ready,
        phase: result.phase,
        mode: result.databaseMode,
        findings: result.findings,
        waited: waitForStrict,
        attempts: waitResult.attempts,
        timedOut: waitResult.timedOut,
      }),
    );
    return result.ready ? 0 : 2;
  } catch (error: unknown) {
    writeError(
      JSON.stringify({
        event: 'onda2c_database_preflight_failed',
        errorType: error instanceof Error ? error.name : 'Error',
      }),
    );
    return 1;
  }
}

if (require.main === module) {
  void onda2cPreflightCli().then((exitCode) => {
    process.exitCode = exitCode;
  });
}

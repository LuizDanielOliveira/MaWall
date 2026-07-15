import {
  runOnda3SchemaPreflight,
  waitForOnda3Schema,
} from './onda3-schema-preflight';

export async function onda3SchemaPreflightCli(
  argv: readonly string[] = process.argv.slice(2),
  environment: Record<string, string | undefined> = process.env,
  write: (line: string) => void = (line) => console.log(line),
  writeError: (line: string) => void = (line) => console.error(line),
  inspect: typeof runOnda3SchemaPreflight = runOnda3SchemaPreflight,
): Promise<0 | 1 | 2> {
  const mode = argv[0];
  if (mode !== 'strict' && mode !== 'wait-strict') {
    writeError(
      JSON.stringify({
        event: 'onda3_schema_preflight_failed',
        errorType: 'PREFLIGHT_MODE_INVALID',
      }),
    );
    return 1;
  }

  const configuredUrl = environment.DATABASE_URL;
  if (!configuredUrl) {
    writeError(
      JSON.stringify({
        event: 'onda3_schema_preflight_failed',
        errorType: 'DATABASE_URL_REQUIRED',
      }),
    );
    return 1;
  }

  try {
    const waited =
      mode === 'wait-strict'
        ? await waitForOnda3Schema(configuredUrl, { inspect })
        : {
            result: await inspect(configuredUrl),
            attempts: 1,
            timedOut: false,
          };
    write(
      JSON.stringify({
        event: 'onda3_schema_preflight',
        ready: waited.result.ready,
        mode: waited.result.databaseMode,
        findings: waited.result.findings,
        waited: mode === 'wait-strict',
        attempts: waited.attempts,
        timedOut: waited.timedOut,
      }),
    );
    return waited.result.ready ? 0 : 2;
  } catch (error: unknown) {
    writeError(
      JSON.stringify({
        event: 'onda3_schema_preflight_failed',
        errorType: error instanceof Error ? error.name : 'Error',
      }),
    );
    return 1;
  }
}

if (require.main === module) {
  void onda3SchemaPreflightCli().then((exitCode) => {
    process.exitCode = exitCode;
  });
}

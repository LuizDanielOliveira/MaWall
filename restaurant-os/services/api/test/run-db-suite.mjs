import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { Client } from 'pg';
import {
  databaseSuiteEnvironment,
  diagnosticJestArguments,
  executeDisposableDatabaseRun,
  installProcessSignalHandlers,
  parseDbSuiteOptions,
  runManagedChild,
} from './db-suite-runtime.mjs';

const require = createRequire(import.meta.url);
const { readJsonIfExists, writeJsonAtomic } = require('./atomic-json.cjs');

const ALLOWED_SUITES = new Set([
  './test/jest-integration.json',
  './test/jest-money01.json',
  './test/jest-kafka-inbox.json',
  './test/jest-e2e.json',
  './test/jest-background-jobs-resolution.json',
  './test/jest-quote-quota-redis.json',
]);
/**
 * Suites que precisam de Redis DE VERDADE. Todas as outras recebem
 * `REDIS_URL: ''` de proposito, para que nenhuma delas passe por acidente
 * usando uma instancia compartilhada.
 */
const REDIS_SUITES = new Set([
  './test/jest-background-jobs-resolution.json',
  './test/jest-quote-quota-redis.json',
]);
const LOCAL_DATABASE_HOSTS = new Set([
  'localhost',
  '127.0.0.1',
  '::1',
  '[::1]',
  'postgres',
]);
const LOCAL_REDIS_HOSTS = new Set([...LOCAL_DATABASE_HOSTS, 'redis']);

const suiteConfig = process.argv[2];
if (!ALLOWED_SUITES.has(suiteConfig)) {
  fail(
    `Unknown database suite ${suiteConfig ?? '<missing>'}. Allowed: ${[
      ...ALLOWED_SUITES,
    ].join(', ')}`,
  );
}

let options;
try {
  options = parseDbSuiteOptions(process.argv.slice(3));
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}
let jestArguments = options.jestArguments;
for (const argument of jestArguments) {
  if (argument.startsWith('--config') || argument === '-c') {
    fail('The suite config is fixed by this runner and cannot be overridden.');
  }
}

const baseConnectionString = process.env.TEST_DATABASE_URL;
if (!baseConnectionString) {
  fail(
    'TEST_DATABASE_URL is required. DATABASE_URL is deliberately never used as a fallback.',
  );
}
const baseUrl = parseSafeBaseUrl(baseConnectionString);

/*
 * BANCO DESCARTAVEL, e nao schema descartavel.
 *
 * Ate 11/08/2026 esta suite criava um SCHEMA dentro do banco apontado por
 * `TEST_DATABASE_URL` e rodava as migracoes ali. O isolamento parecia
 * suficiente e nao era: `pg_type` e `pg_constraint` sao catalogos do BANCO
 * inteiro, entao toda migracao que protege um `CREATE TYPE` com
 * `IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = ...)` — padrao que o
 * repositorio usa — encontra o tipo que mora no `public` da maquina de dev,
 * PULA a criacao no schema novo, e o `ALTER TABLE` seguinte morre com 42704
 * porque o `search_path` da conexao contem so o schema descartavel.
 *
 * O sintoma e cruel: a suite inteira de integracao fica vermelha com um erro
 * que aponta para uma migracao antiga e correta, numa maquina onde tudo mais
 * funciona. Dois especialistas gastaram uma investigacao cada um nisso.
 *
 * A alternativa barata seria por `public` no `search_path` de fallback — e
 * seria pior: os testes passariam a ENXERGAR as tabelas de desenvolvimento, e
 * um teste que lesse dado real passaria por engano.
 *
 * Banco proprio resolve os dois de uma vez, e nao depende de nenhuma migracao
 * ser escrita com cuidado.
 */
const disposableDatabase = `mawall_test_${new Date()
  .toISOString()
  .replace(/\D/g, '')}_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const adminUrl = new URL(baseUrl);
adminUrl.searchParams.delete('schema');
adminUrl.searchParams.delete('options');

const testUrl = new URL(baseUrl);
testUrl.pathname = `/${disposableDatabase}`;
// `public` do banco novo, que nasce vazio. O nome do schema volta a ser um
// detalhe sem importancia — e essa e a diferenca.
testUrl.searchParams.set('schema', 'public');

const runId = randomUUID();
const rootDirectory = fileURLToPath(new URL('..', import.meta.url));
const reporterPath = fileURLToPath(
  new URL('./atomic-jest-reporter.cjs', import.meta.url),
);
const diagnosticOutputPath = options.diagnostic
  ? path.resolve(
      options.outputPath ||
        path.join(
          process.env.TEMP || process.env.TMP || rootDirectory,
          'mawall-pg',
          runId,
          'result.json',
        ),
    )
  : null;
const diagnosticTombstonePath = diagnosticOutputPath
  ? `${diagnosticOutputPath}.runner.json`
  : null;

if (options.diagnostic) {
  jestArguments = diagnosticJestArguments(reporterPath, jestArguments);
}

const childEnvironment = {
  ...databaseSuiteEnvironment(process.env),
  NODE_ENV: 'test',
  DATABASE_URL: testUrl.toString(),
  DATABASE_POOL_SIZE: '2',
  TEST_DATABASE_NAME: disposableDatabase,
  JWT_ACCESS_SECRET: 'test-only-access-secret-32-characters',
  JWT_REFRESH_SECRET: 'test-only-refresh-secret-32-characters',
  CORS_ORIGIN: 'http://localhost:5173',
  FRONTEND_URL: 'http://localhost:5173',
  REDIS_URL: REDIS_SUITES.has(suiteConfig)
    ? safeLocalRedisUrl(process.env.TEST_REDIS_URL)
    : '',
  KAFKA_BROKERS: '',
  ANTHROPIC_API_KEY: '',
  MAPBOX_TOKEN: '',
  SUPER_ADMIN_EMAILS:
    suiteConfig === './test/jest-e2e.json'
      ? 'superadmin.e2e@mawall.invalid'
      : '',
  RAILWAY_PUBLIC_DOMAIN: '',
  KAFKA_ENABLED: 'false',
  OUTBOX_RELAY_ENABLED: 'false',
  REALTIME_REDIS_ADAPTER_ENABLED: 'false',
  PROJECTIONS_SCHEDULER_ENABLED: 'false',
  DEADLINE_MONITOR_ENABLED: 'false',
  LOAD_MONITOR_ENABLED: 'false',
  LEADER_LOCK_ENABLED: 'false',
  CONSOLIDATION_MONITOR_ENABLED: 'false',
  INITIATIVE_MONITOR_ENABLED: 'false',
  OUTCOME_MONITOR_ENABLED: 'false',
  PATTERN_MONITOR_ENABLED: 'false',
  AUTOPILOT_ENABLED: 'false',
  DB_SUITE_DIAGNOSTIC_OUTPUT: diagnosticOutputPath ?? '',
  DB_SUITE_RUN_ID: runId,
  DB_SUITE_CONFIG: suiteConfig,
  DB_SUITE_DATABASE_NAME: disposableDatabase,
  DB_SUITE_ROOT_DIR: rootDirectory,
};
// O runner escolhe uma unica fonte Redis descartavel. Nao herda o par
// host/port da maquina do operador: a factory central rejeita, corretamente,
// fontes divergentes, e um teste hermetico nao pode depender dessa preferencia
// local.
delete childEnvironment.REDIS_HOST;
delete childEnvironment.REDIS_PORT;

let suiteExitCode = 1;
const abortController = new AbortController();
const removeSignalHandlers = installProcessSignalHandlers(abortController, {
  onSignal(signal) {
    console.error(`[db-test] Received ${signal}; stopping the active child.`);
    recordPhase('signal-received', { signal });
  },
});

try {
  recordPhase('runner-started');
  await executeDisposableDatabaseRun({
    createDatabase,
    migrate: () =>
      runPnpm(
        ['exec', 'prisma', 'migrate', 'deploy'],
        childEnvironment,
        options.timeoutMs,
      ),
    runSuite: () =>
      runPnpm(
        [
          'exec',
          'jest',
          '--config',
          suiteConfig,
          '--runInBand',
          ...jestArguments,
        ],
        childEnvironment,
        options.timeoutMs,
      ),
    dropDatabase,
    onPhase: async (phase) => recordPhase(phase),
  });
  suiteExitCode = 0;
} catch (error) {
  recordPhase('runner-failed', { error: serializeError(error) });
  console.error(
    `[db-test] ${error instanceof Error ? error.message : String(error)}`,
  );
} finally {
  removeSignalHandlers();
  recordPhase('runner-complete', { exitCode: suiteExitCode });
}

process.exitCode = suiteExitCode;

function parseSafeBaseUrl(connectionString) {
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    fail('TEST_DATABASE_URL is not a valid URL.');
  }
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    fail('TEST_DATABASE_URL must use postgresql:// or postgres://.');
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) fail('TEST_DATABASE_URL must name a database.');
  const isLocal = LOCAL_DATABASE_HOSTS.has(url.hostname.toLowerCase());
  const isNamedTestDatabase = /(^|[_-])test($|[_-])/i.test(database);
  if (!isLocal && !isNamedTestDatabase) {
    fail(
      'Remote TEST_DATABASE_URL values must point to a database whose name contains the token "test".',
    );
  }
  return url;
}

function safeLocalRedisUrl(connectionString) {
  if (!connectionString) {
    fail(`TEST_REDIS_URL is required for the ${suiteConfig} suite.`);
  }
  let url;
  try {
    url = new URL(connectionString);
  } catch {
    fail('TEST_REDIS_URL is not a valid URL.');
  }
  if (url.protocol !== 'redis:' && url.protocol !== 'rediss:') {
    fail('TEST_REDIS_URL must use redis:// or rediss://.');
  }
  if (!LOCAL_REDIS_HOSTS.has(url.hostname.toLowerCase())) {
    fail('TEST_REDIS_URL must point to localhost or the CI redis service.');
  }
  return url.toString();
}

async function createDatabase(markCreated) {
  await withAdminClient(async (client) => {
    // `CREATE DATABASE` nao roda dentro de transacao; `client.query` solto e o
    // caminho certo aqui.
    await client.query(`CREATE DATABASE "${disposableDatabase}"`);
    // Marca imediatamente depois do CREATE: mesmo um erro posterior ao encerrar
    // a conexao administrativa nao pode pular o DROP no finally.
    markCreated();
    // Prisma DateTime e os SQLs de expiração compartilham timestamps UTC.
    // O banco descartável não pode herdar o fuso da instalação local.
    await client.query(
      `ALTER DATABASE "${disposableDatabase}" SET timezone TO 'UTC'`,
    );
  });
  const probe = new Client({ connectionString: testUrl.toString() });
  await probe.connect();
  try {
    const result = await probe.query('SHOW timezone');
    if (result.rows[0]?.TimeZone !== 'UTC') {
      throw new Error('Disposable test database must use UTC');
    }
  } finally {
    await probe.end();
  }
  console.log(`[db-test] Created disposable database ${disposableDatabase}.`);
}

async function dropDatabase() {
  await withAdminClient(async (client) => {
    // O pool do Jest pode nao ter fechado ainda, e `DROP DATABASE` recusa
    // enquanto houver conexao viva. `WITH (FORCE)` derruba as pendentes
    // (PostgreSQL 13+); sem ele, uma conexao esquecida deixaria um banco
    // orfao por execucao — e a suite roda muitas vezes por dia.
    try {
      await client.query(
        `DROP DATABASE IF EXISTS "${disposableDatabase}" WITH (FORCE)`,
      );
    } catch {
      // Servidor mais antigo: derruba as conexoes na mao e tenta de novo.
      await client.query(
        `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()`,
        [disposableDatabase],
      );
      await client.query(`DROP DATABASE IF EXISTS "${disposableDatabase}"`);
    }
  });
  console.log(`[db-test] Dropped disposable database ${disposableDatabase}.`);
}

async function withAdminClient(operation) {
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    return await operation(client);
  } finally {
    await client.end();
  }
}

function runPnpm(args, env, timeoutMs = null) {
  const packageManagerEntrypoint = process.env.npm_execpath;
  if (!packageManagerEntrypoint) {
    return Promise.reject(
      new Error(
        'npm_execpath is missing. Start this suite through pnpm test:integration or pnpm test:e2e.',
      ),
    );
  }

  const isJavaScriptEntrypoint = /\.(?:c?js|mjs)$/i.test(
    packageManagerEntrypoint,
  );
  const executable = isJavaScriptEntrypoint
    ? process.execPath
    : packageManagerEntrypoint;
  const commandArguments = isJavaScriptEntrypoint
    ? [packageManagerEntrypoint, ...args]
    : args;

  return runManagedChild({
    executable,
    args: commandArguments,
    spawnOptions: {
      cwd: new URL('..', import.meta.url),
      env,
      stdio: 'inherit',
      shell: false,
      detached: process.platform !== 'win32',
      windowsHide: true,
    },
    timeoutMs,
    signal: abortController.signal,
  }).catch((error) => {
    if (
      error instanceof Error &&
      error.message.startsWith('Child process failed')
    ) {
      throw new Error(`pnpm ${args.join(' ')} failed: ${error.message}`, {
        cause: error,
      });
    }
    throw error;
  });
}

function recordPhase(phase, details = {}) {
  if (!diagnosticTombstonePath) return;
  try {
    const current = readJsonIfExists(diagnosticTombstonePath);
    const sameRun = current?.runId === runId;
    const now = new Date().toISOString();
    const history =
      sameRun && Array.isArray(current?.phaseHistory)
        ? current.phaseHistory
        : [];
    writeJsonAtomic(diagnosticTombstonePath, {
      ...(sameRun ? current : {}),
      schemaVersion: 1,
      mode: 'diagnostic-runner',
      runId,
      runnerPid: process.pid,
      suiteConfig,
      databaseName: disposableDatabase,
      databaseUrlHost: baseUrl.hostname,
      resultPath: diagnosticOutputPath,
      candidateSha:
        process.env.DB_SUITE_CANDIDATE_SHA ||
        process.env.GITHUB_SHA ||
        process.env.RAILWAY_GIT_COMMIT_SHA ||
        null,
      jestArguments,
      timeoutMs: options.timeoutMs,
      startedAt: sameRun && current?.startedAt ? current.startedAt : now,
      ...details,
      phase,
      complete: phase === 'runner-complete',
      phaseHistory: [...history, { phase, at: now, ...details }],
      updatedAt: now,
    });
  } catch (error) {
    // Evidencia auxiliar nunca pode impedir o DROP do banco descartavel.
    console.error(
      `[db-test] Failed to persist diagnostic tombstone: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }
}

function serializeError(error) {
  if (!error) return null;
  if (error instanceof AggregateError) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack || null,
      errors: error.errors.map(serializeError),
    };
  }
  return {
    name: error.name || 'Error',
    message: error.message || String(error),
    stack: error.stack || null,
    code: error.code || null,
  };
}

function fail(message) {
  console.error(`[db-test] ${message}`);
  process.exit(1);
}

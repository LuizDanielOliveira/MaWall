import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { Client } from 'pg';

const ALLOWED_SUITES = new Set([
  './test/jest-integration.json',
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
const jestArguments = process.argv.slice(3);

if (!ALLOWED_SUITES.has(suiteConfig)) {
  fail(
    `Unknown database suite ${suiteConfig ?? '<missing>'}. Allowed: ${[
      ...ALLOWED_SUITES,
    ].join(', ')}`,
  );
}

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

const childEnvironment = {
  ...process.env,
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
};
// O runner escolhe uma unica fonte Redis descartavel. Nao herda o par
// host/port da maquina do operador: a factory central rejeita, corretamente,
// fontes divergentes, e um teste hermetico nao pode depender dessa preferencia
// local.
delete childEnvironment.REDIS_HOST;
delete childEnvironment.REDIS_PORT;

let databaseCreated = false;
let suiteExitCode = 1;

try {
  await withAdminClient(async (client) => {
    // `CREATE DATABASE` nao roda dentro de transacao; `client.query` solto e o
    // caminho certo aqui.
    await client.query(`CREATE DATABASE "${disposableDatabase}"`);
    databaseCreated = true;
  });

  console.log(`[db-test] Created disposable database ${disposableDatabase}.`);
  await runPnpm(['exec', 'prisma', 'migrate', 'deploy'], childEnvironment);
  await runPnpm(
    ['exec', 'jest', '--config', suiteConfig, '--runInBand', ...jestArguments],
    childEnvironment,
  );
  suiteExitCode = 0;
} catch (error) {
  console.error(
    `[db-test] ${error instanceof Error ? error.message : String(error)}`,
  );
} finally {
  if (databaseCreated) {
    try {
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
      console.log(
        `[db-test] Dropped disposable database ${disposableDatabase}.`,
      );
    } catch (error) {
      suiteExitCode = 1;
      console.error(
        `[db-test] Failed to drop ${disposableDatabase}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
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
  if (!database) {
    fail('TEST_DATABASE_URL must name a database.');
  }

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

async function withAdminClient(operation) {
  const client = new Client({ connectionString: adminUrl.toString() });
  await client.connect();
  try {
    return await operation(client);
  } finally {
    await client.end();
  }
}

function runPnpm(args, env) {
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

  return new Promise((resolve, reject) => {
    const child = spawn(executable, commandArguments, {
      cwd: new URL('..', import.meta.url),
      env,
      stdio: 'inherit',
      shell: false,
    });

    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) {
        resolve();
        return;
      }

      reject(
        new Error(
          `pnpm ${args.join(' ')} failed (${signal ?? `exit ${code}`}).`,
        ),
      );
    });
  });
}

function fail(message) {
  console.error(`[db-test] ${message}`);
  process.exit(1);
}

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
const schema = `mawall_test_${new Date()
  .toISOString()
  .replace(/\D/g, '')}_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
const adminUrl = new URL(baseUrl);
adminUrl.searchParams.delete('schema');
adminUrl.searchParams.delete('options');

const testUrl = new URL(baseUrl);
testUrl.searchParams.set('schema', schema);

const childEnvironment = {
  ...process.env,
  NODE_ENV: 'test',
  DATABASE_URL: testUrl.toString(),
  DATABASE_POOL_SIZE: '2',
  TEST_DATABASE_SCHEMA: schema,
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

let schemaCreated = false;
let suiteExitCode = 1;

try {
  await withAdminClient(async (client) => {
    await client.query(`CREATE SCHEMA "${schema}"`);
    schemaCreated = true;
  });

  console.log(`[db-test] Created disposable schema ${schema}.`);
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
  if (schemaCreated) {
    try {
      await withAdminClient((client) =>
        client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`),
      );
      console.log(`[db-test] Dropped disposable schema ${schema}.`);
    } catch (error) {
      suiteExitCode = 1;
      console.error(
        `[db-test] Failed to drop ${schema}: ${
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

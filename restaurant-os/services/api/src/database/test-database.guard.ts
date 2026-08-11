/**
 * O nome que prova descartabilidade. Vale para SCHEMA e para BANCO — ver
 * `assertIsolatedTestDatabase`.
 */
const TEST_TARGET_PATTERN = /^mawall_test_[a-z0-9_]{12,80}$/;
const DATABASE_SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

export type TestDatabaseTarget = {
  database: string;
  host: string;
  schema: string | null;
};

/**
 * Tests that instantiate Prisma are destructive by definition: projection
 * rebuilds intentionally truncate their read models. In test mode we only allow
 * a target created by the disposable runner.
 *
 * O ALVO DESCARTAVEL MUDOU DE LUGAR EM 11/08/2026, e por isso este guarda
 * aceita duas formas. Ate entao a corrida criava um SCHEMA `mawall_test_<id>`
 * dentro do banco de desenvolvimento, e o nome do schema era a prova. Isso
 * escondia uma armadilha: `pg_type` e `pg_constraint` sao catalogos do BANCO
 * inteiro, entao qualquer migracao que proteja um `CREATE TYPE` com
 * `IF NOT EXISTS (SELECT 1 FROM pg_type ...)` encontrava o tipo do `public` de
 * desenvolvimento, pulava a criacao, e o `ALTER TABLE` seguinte morria com
 * 42704 — a suite inteira vermelha apontando para uma migracao correta.
 *
 * Agora a corrida cria um BANCO `mawall_test_<id>` e usa o `public` dele. As
 * duas formas continuam valendo aqui porque a promessa e a mesma — "voce esta
 * num lugar descartavel, e nao no banco onde alguem trabalha" — e porque uma
 * execucao antiga ou uma ferramenta externa ainda pode montar a forma antiga.
 * O que o guarda NUNCA aceita e nenhuma das duas.
 */
export function assertIsolatedTestDatabase(
  connectionString: string,
  nodeEnv: string | undefined,
): TestDatabaseTarget {
  const target = parseDatabaseTarget(connectionString);

  if (nodeEnv !== 'test') {
    return target;
  }

  const disposableDatabase = TEST_TARGET_PATTERN.test(target.database);
  const disposableSchema =
    target.schema !== null && TEST_TARGET_PATTERN.test(target.schema);

  if (!disposableDatabase && !disposableSchema) {
    throw new Error(
      [
        'Unsafe test database blocked.',
        `NODE_ENV=test requires a disposable target named mawall_test_<run-id>, either as the database or as the schema; received database=${target.database} schema=${target.schema ?? '<missing>'}.`,
        'Run pnpm test:integration or pnpm test:e2e with TEST_DATABASE_URL instead of pointing Jest at a development database.',
      ].join(' '),
    );
  }

  return target;
}

export function parseDatabaseTarget(
  connectionString: string,
): TestDatabaseTarget {
  let url: URL;

  try {
    url = new URL(connectionString);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.');
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    throw new Error(
      'DATABASE_URL must use the postgresql:// or postgres:// protocol.',
    );
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) {
    throw new Error('DATABASE_URL must name a database.');
  }

  const schema = url.searchParams.get('schema');
  if (schema && !DATABASE_SCHEMA_PATTERN.test(schema)) {
    throw new Error(
      'DATABASE_URL schema must be a lowercase PostgreSQL identifier with at most 63 characters.',
    );
  }

  return {
    database,
    host: url.hostname,
    schema,
  };
}

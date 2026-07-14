const TEST_SCHEMA_PATTERN = /^mawall_test_[a-z0-9_]{12,80}$/;
const DATABASE_SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;

export type TestDatabaseTarget = {
  database: string;
  host: string;
  schema: string | null;
};

/**
 * Tests that instantiate Prisma are destructive by definition: projection
 * rebuilds intentionally truncate their read models. In test mode we only
 * allow a schema created by the disposable-schema runner.
 */
export function assertIsolatedTestDatabase(
  connectionString: string,
  nodeEnv: string | undefined,
): TestDatabaseTarget {
  const target = parseDatabaseTarget(connectionString);

  if (nodeEnv !== 'test') {
    return target;
  }

  if (!target.schema || !TEST_SCHEMA_PATTERN.test(target.schema)) {
    throw new Error(
      [
        'Unsafe test database blocked.',
        `NODE_ENV=test requires an isolated schema named mawall_test_<run-id>; received schema=${target.schema ?? '<missing>'}.`,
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

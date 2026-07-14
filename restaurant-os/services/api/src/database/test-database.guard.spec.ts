import {
  assertIsolatedTestDatabase,
  parseDatabaseTarget,
} from './test-database.guard';

describe('test database guard', () => {
  it('blocks the development database when Jest sets NODE_ENV=test', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        'postgresql://restaurant:restaurant@localhost:5432/restaurant_os?schema=public',
        'test',
      ),
    ).toThrow('Unsafe test database blocked');
  });

  it('blocks a test database without a disposable schema', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        'postgresql://restaurant:restaurant@localhost:5432/restaurant_os_test',
        'test',
      ),
    ).toThrow('requires an isolated schema');
  });

  it('allows a disposable schema created by the suite runner', () => {
    expect(
      assertIsolatedTestDatabase(
        'postgresql://restaurant:restaurant@localhost:5432/restaurant_os?schema=mawall_test_20260713_abcdef123456',
        'test',
      ),
    ).toEqual({
      database: 'restaurant_os',
      host: 'localhost',
      schema: 'mawall_test_20260713_abcdef123456',
    });
  });

  it('does not interfere with a normal non-test runtime', () => {
    expect(
      assertIsolatedTestDatabase(
        'postgresql://restaurant:restaurant@db:5432/restaurant_os?schema=public',
        'production',
      ).schema,
    ).toBe('public');
  });

  it('rejects an unsafe schema identifier in every environment', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        'postgresql://user:pass@localhost:5432/restaurant?schema=public%20-c%20statement_timeout%3D0',
        'production',
      ),
    ).toThrow('lowercase PostgreSQL identifier');
  });

  it('rejects malformed and non-Postgres connection strings', () => {
    expect(() => parseDatabaseTarget('not-a-url')).toThrow('not a valid URL');
    expect(() => parseDatabaseTarget('mysql://localhost/app')).toThrow(
      'must use the postgresql://',
    );
  });
});

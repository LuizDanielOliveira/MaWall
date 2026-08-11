import {
  assertIsolatedTestDatabase,
  parseDatabaseTarget,
} from './test-database.guard';

describe('test database guard', () => {
  it('blocks the development database when Jest sets NODE_ENV=test', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        'postgresql://restaurant@localhost:5432/restaurant_os?schema=public',
        'test',
      ),
    ).toThrow('Unsafe test database blocked');
  });

  it('blocks a database that merely has "test" in the name', () => {
    // `restaurant_os_test` e um banco de trabalho que alguem chamou de teste —
    // nao e descartavel, e um `TRUNCATE` de reconstrucao de projecao apagaria
    // o que ha nele. So o prefixo `mawall_test_`, escrito pela propria corrida,
    // prova descartabilidade.
    expect(() =>
      assertIsolatedTestDatabase(
        'postgresql://restaurant@localhost:5432/restaurant_os_test',
        'test',
      ),
    ).toThrow('requires a disposable target');
  });

  it('allows a disposable database created by the suite runner', () => {
    // A forma nova (11/08/2026): banco proprio, schema `public` dentro dele.
    // Ela existe porque `pg_type` e catalogo do BANCO, entao schema descartavel
    // dentro do banco de desenvolvimento nao isola migracao nenhuma.
    expect(
      assertIsolatedTestDatabase(
        'postgresql://restaurant@localhost:5432/mawall_test_20260811_abcdef123456?schema=public',
        'test',
      ),
    ).toMatchObject({
      database: 'mawall_test_20260811_abcdef123456',
      schema: 'public',
    });
  });

  it('allows a disposable schema created by the suite runner', () => {
    expect(
      assertIsolatedTestDatabase(
        'postgresql://restaurant@localhost:5432/restaurant_os?schema=mawall_test_20260713_abcdef123456',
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
        'postgresql://restaurant@db:5432/restaurant_os?schema=public',
        'production',
      ).schema,
    ).toBe('public');
  });

  it('rejects an unsafe schema identifier in every environment', () => {
    expect(() =>
      assertIsolatedTestDatabase(
        'postgresql://user@localhost:5432/restaurant?schema=public%20-c%20statement_timeout%3D0',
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

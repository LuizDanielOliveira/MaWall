import {
  ONDA3_PREFLIGHT_SNAPSHOT_ENV,
  captureOnda3PreflightSnapshot,
  onda3PreflightSnapshot,
} from './onda3-preflight-snapshot';

/**
 * A foto do preflight virou a UNICA medicao do gate de schema na suite de
 * banco. Entao o que precisa de prova aqui e o comportamento de FALHA: schema
 * reprovado tem de derrubar o run com a aresta na mensagem, e foto ausente tem
 * de virar erro — nunca um teste que passa por omissao.
 */
describe('Onda 3 preflight snapshot', () => {
  const disposableEnvironment = () => ({
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/mawall_test_abc',
    TEST_DATABASE_NAME: 'mawall_test_20260815_abc',
  });

  it('refuses to run outside the disposable test database context', async () => {
    await expect(
      captureOnda3PreflightSnapshot(
        { DATABASE_URL: 'postgresql://user:pass@localhost:5432/restaurant_os' },
        () => Promise.reject(new Error('preflight must not be reached')),
      ),
    ).rejects.toThrow('disposable test database context');

    await expect(
      captureOnda3PreflightSnapshot(
        {
          DATABASE_URL: 'postgresql://user:pass@localhost:5432/restaurant_os',
          TEST_DATABASE_NAME: 'restaurant_os',
        },
        () => Promise.reject(new Error('preflight must not be reached')),
      ),
    ).rejects.toThrow('disposable test database context');
  });

  it('fails loud with the offending edge when the migrated schema is refused', async () => {
    const environment = disposableEnvironment();

    await expect(
      captureOnda3PreflightSnapshot(environment, () =>
        Promise.resolve({
          ready: false,
          databaseMode: 'existing-database' as const,
          findings: [{ edge: 'catalog.index.Order_tenant_idx', violations: 1 }],
        }),
      ),
    ).rejects.toThrow('catalog.index.Order_tenant_idx');
    // Sem foto gravada: nenhum spec pode ler um resultado reprovado como se
    // fosse aprovado.
    expect(environment[ONDA3_PREFLIGHT_SNAPSHOT_ENV]).toBeUndefined();
  });

  it('publishes the approved snapshot for the specs to pin', async () => {
    const environment = disposableEnvironment();
    const approved = {
      ready: true,
      databaseMode: 'existing-database' as const,
      findings: [],
    };

    await expect(
      captureOnda3PreflightSnapshot(environment, () =>
        Promise.resolve(approved),
      ),
    ).resolves.toEqual(approved);
    expect(onda3PreflightSnapshot(environment)).toEqual(approved);
  });

  it('treats a missing snapshot as an error, never as a silent pass', () => {
    expect(() => onda3PreflightSnapshot({})).toThrow(
      'Onda 3 preflight snapshot is missing',
    );
  });
});

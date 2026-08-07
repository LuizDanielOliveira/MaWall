import {
  ALLOW_REMOTE_DLQ_DRAIN_DB_TOKEN,
  ALLOW_REMOTE_DLQ_DRAIN_TOKEN,
  ALLOW_SPLIT_DLQ_DRAIN_TARGETS_TOKEN,
  assertAlignedDlqDrainTargets,
  assertConfirmedDlqDrainDatabaseHost,
  assertConfirmedDlqDrainHost,
  assertSafeDlqDrainDatabaseTarget,
  assertSafeDlqDrainTarget,
  resolveDlqDrainDatabaseTarget,
  resolveDlqDrainTarget,
} from './dlq-drain-target-gate';

describe('resolveDlqDrainTarget', () => {
  it('usa REDIS_URL quando presente', () => {
    const target = resolveDlqDrainTarget({
      REDIS_URL: 'redis://cache.internal:6390/0',
    });

    expect(target.host).toBe('cache.internal');
    expect(target.port).toBe(6390);
    expect(target.candidates).toEqual(['cache.internal']);
  });

  it('cai para REDIS_HOST/REDIS_PORT sem URL', () => {
    const target = resolveDlqDrainTarget({
      REDIS_HOST: 'LOCALHOST',
      REDIS_PORT: '6380',
    });

    expect(target.host).toBe('localhost');
    expect(target.port).toBe(6380);
  });

  it('inclui o override ?host= como candidato (licao do reset-target-gate)', () => {
    const target = resolveDlqDrainTarget({
      REDIS_URL: 'redis://localhost:6379?host=redis.producao.internal',
    });

    expect(target.candidates).toEqual(['localhost', 'redis.producao.internal']);
  });
});

describe('assertSafeDlqDrainTarget', () => {
  it('aprova host local sem token', () => {
    const target = resolveDlqDrainTarget({
      REDIS_URL: 'redis://127.0.0.1:6379',
    });

    expect(() => assertSafeDlqDrainTarget(target, {})).not.toThrow();
  });

  it('bloqueia host remoto sem o token explicito', () => {
    const target = resolveDlqDrainTarget({
      REDIS_URL: 'redis://cache.railway.internal:6379',
    });

    expect(() => assertSafeDlqDrainTarget(target, {})).toThrow(
      /Drenagem de DLQ bloqueada para Redis remoto \(cache\.railway\.internal\)/,
    );
  });

  it('bloqueia URL local com override remoto de query', () => {
    const target = resolveDlqDrainTarget({
      REDIS_URL: 'redis://localhost:6379?host=redis.producao.internal',
    });

    expect(() => assertSafeDlqDrainTarget(target, {})).toThrow(
      /redis\.producao\.internal/,
    );
  });

  it('aprova host remoto somente com o token exato', () => {
    const target = resolveDlqDrainTarget({
      REDIS_URL: 'redis://cache.railway.internal:6379',
    });

    expect(() =>
      assertSafeDlqDrainTarget(target, { ALLOW_REMOTE_DLQ_DRAIN: 'sim' }),
    ).toThrow(/bloqueada/);
    expect(() =>
      assertSafeDlqDrainTarget(target, {
        ALLOW_REMOTE_DLQ_DRAIN: ALLOW_REMOTE_DLQ_DRAIN_TOKEN,
      }),
    ).not.toThrow();
  });
});

describe('assertConfirmedDlqDrainHost', () => {
  const target = resolveDlqDrainTarget({
    REDIS_URL: 'redis://cache.railway.internal:6379',
  });

  it('exige a confirmacao com o host efetivo exato', () => {
    expect(() => assertConfirmedDlqDrainHost(target, null)).toThrow(
      /--confirm-host=cache\.railway\.internal/,
    );
    expect(() => assertConfirmedDlqDrainHost(target, 'outro-host')).toThrow(
      /--confirm-host=cache\.railway\.internal/,
    );
  });

  it('aceita a confirmacao correta, sem diferenciar caixa', () => {
    expect(() =>
      assertConfirmedDlqDrainHost(target, 'CACHE.railway.internal'),
    ).not.toThrow();
  });
});

describe('resolveDlqDrainDatabaseTarget', () => {
  it('julga o host do DATABASE_URL em minusculas', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL: 'postgresql://app@DB.railway.internal:5432/railway',
    });

    expect(target.host).toBe('db.railway.internal');
    expect(target.candidates).toEqual(['db.railway.internal']);
  });

  it('`?host=` vence como host efetivo e os DOIS viram candidatos (licao do reset)', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL:
        'postgresql://app@localhost:5432/db?host=db.producao.example.com',
    });

    expect(target.host).toBe('db.producao.example.com');
    expect(target.candidates).toEqual(['localhost', 'db.producao.example.com']);
  });

  it('exige DATABASE_URL presente — o journal de resolucao mora nesse banco', () => {
    expect(() => resolveDlqDrainDatabaseTarget({})).toThrow(
      /DATABASE_URL no ambiente/,
    );
  });

  it('recusa DATABASE_URL invalido em vez de aprovar as cegas', () => {
    expect(() =>
      resolveDlqDrainDatabaseTarget({ DATABASE_URL: 'nao-e-uma-url' }),
    ).toThrow(/DATABASE_URL invalido/);
  });
});

describe('assertSafeDlqDrainDatabaseTarget', () => {
  it('aprova host local sem token', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL: 'postgresql://app@127.0.0.1:5432/restaurant_os',
    });

    expect(() => assertSafeDlqDrainDatabaseTarget(target, {})).not.toThrow();
  });

  it('bloqueia Postgres remoto sem o token explicito', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL: 'postgresql://app@db.railway.internal:5432/railway',
    });

    expect(() => assertSafeDlqDrainDatabaseTarget(target, {})).toThrow(
      /Postgres remoto \(db\.railway\.internal\)/,
    );
  });

  it('bloqueia URL local com override `?host=` remoto', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL:
        'postgresql://app@localhost:5432/db?host=db.producao.example.com',
    });

    expect(() => assertSafeDlqDrainDatabaseTarget(target, {})).toThrow(
      /db\.producao\.example\.com/,
    );
  });

  it('fail-closed: hostname remoto com `?host=` local ainda exige token (drivers divergem)', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL:
        'postgresql://app@db.producao.example.com:5432/db?host=127.0.0.1',
    });

    expect(() => assertSafeDlqDrainDatabaseTarget(target, {})).toThrow(
      /db\.producao\.example\.com/,
    );
  });

  it('aprova host remoto somente com o token exato', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL: 'postgresql://app@db.railway.internal:5432/railway',
    });

    expect(() =>
      assertSafeDlqDrainDatabaseTarget(target, {
        ALLOW_REMOTE_DLQ_DRAIN_DB: 'sim',
      }),
    ).toThrow(/bloqueada/);
    expect(() =>
      assertSafeDlqDrainDatabaseTarget(target, {
        ALLOW_REMOTE_DLQ_DRAIN_DB: ALLOW_REMOTE_DLQ_DRAIN_DB_TOKEN,
      }),
    ).not.toThrow();
  });
});

describe('assertAlignedDlqDrainTargets', () => {
  const localRedis = resolveDlqDrainTarget({
    REDIS_URL: 'redis://127.0.0.1:6379',
  });
  const remoteRedis = resolveDlqDrainTarget({
    REDIS_URL: 'redis://proxy.rlwy.example:16379',
  });
  const localDb = resolveDlqDrainDatabaseTarget({
    DATABASE_URL: 'postgresql://app@localhost:5432/restaurant_os',
  });
  const remoteDb = resolveDlqDrainDatabaseTarget({
    DATABASE_URL: 'postgresql://app@db.railway.internal:5432/railway',
  });

  it('aprova os dois locais e os dois remotos', () => {
    expect(() =>
      assertAlignedDlqDrainTargets(localRedis, localDb, {}),
    ).not.toThrow();
    expect(() =>
      assertAlignedDlqDrainTargets(remoteRedis, remoteDb, {}),
    ).not.toThrow();
  });

  it('recusa Redis remoto com Postgres local (o cenario do journal perdido)', () => {
    expect(() =>
      assertAlignedDlqDrainTargets(remoteRedis, localDb, {}),
    ).toThrow(
      /alvo assimetrico: Redis remoto \(proxy\.rlwy\.example\) com Postgres local \(localhost\)/,
    );
  });

  it('recusa Redis local com Postgres remoto', () => {
    expect(() =>
      assertAlignedDlqDrainTargets(localRedis, remoteDb, {}),
    ).toThrow(
      /Redis local \(127\.0\.0\.1\) com Postgres remoto \(db\.railway\.internal\)/,
    );
  });

  it('assimetria intencional exige o token proprio exato', () => {
    expect(() =>
      assertAlignedDlqDrainTargets(remoteRedis, localDb, {
        ALLOW_SPLIT_DLQ_DRAIN_TARGETS: 'sim',
      }),
    ).toThrow(/assimetrico/);
    expect(() =>
      assertAlignedDlqDrainTargets(remoteRedis, localDb, {
        ALLOW_SPLIT_DLQ_DRAIN_TARGETS: ALLOW_SPLIT_DLQ_DRAIN_TARGETS_TOKEN,
      }),
    ).not.toThrow();
  });
});

describe('assertConfirmedDlqDrainDatabaseHost', () => {
  it('exige o host EFETIVO — com `?host=` o operador confirma o override', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL:
        'postgresql://app@localhost:5432/db?host=proxy.rlwy.example',
    });

    expect(() => assertConfirmedDlqDrainDatabaseHost(target, null)).toThrow(
      /--confirm-db-host=proxy\.rlwy\.example/,
    );
    expect(() =>
      assertConfirmedDlqDrainDatabaseHost(target, 'localhost'),
    ).toThrow(/--confirm-db-host=proxy\.rlwy\.example/);
  });

  it('aceita a confirmacao correta, sem diferenciar caixa', () => {
    const target = resolveDlqDrainDatabaseTarget({
      DATABASE_URL: 'postgresql://app@db.railway.internal:5432/railway',
    });

    expect(() =>
      assertConfirmedDlqDrainDatabaseHost(target, 'DB.railway.internal'),
    ).not.toThrow();
  });
});

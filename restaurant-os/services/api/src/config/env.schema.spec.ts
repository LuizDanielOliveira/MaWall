import { validateEnv } from './env.schema';

describe('MFA environment validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
  };

  it('keeps local development available while MFA is unconfigured', () => {
    expect(
      validateEnv({ ...base, NODE_ENV: 'development' }).MFA_ENCRYPTION_KEY,
    ).toBeUndefined();
  });

  it('requires an exact 256-bit dedicated key in production', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      'MFA_ENCRYPTION_KEY',
    );
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'short',
      }),
    ).toThrow('32 bytes');
    expect(
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
      }).MFA_ENCRYPTION_KEY,
    ).toBe('ab'.repeat(32));
  });

  it('requires previous rotation key and version as a pair', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'development',
        MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
        MFA_ENCRYPTION_KEY_PREVIOUS: 'cd'.repeat(32),
      }),
    ).toThrow('MFA_ENCRYPTION_KEY_PREVIOUS_VERSION');
  });
});

describe('background jobs operational validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };

  it('mantem redrive manual desabilitado por padrao', () => {
    const parsed = validateEnv(base);
    expect(parsed.BACKGROUND_JOBS_REDRIVE_ENABLED).toBe('false');
    expect(parsed.BACKGROUND_JOBS_DISCARD_ENABLED).toBe('false');
    expect(parsed.BACKGROUND_JOBS_CONCURRENCY).toBe(3);
    expect(parsed.LOAD_MONITOR_ENABLED).toBe('auto');
    expect(parsed.LOAD_MONITOR_INTERVAL_MS).toBe(15_000);
    expect(parsed.ALERTS_ENGINE_ENABLED).toBe('auto');
    expect(parsed.ALERTS_ENGINE_INTERVAL_MS).toBe(60_000);
    expect(parsed.PATTERN_MONITOR_ENABLED).toBe('auto');
    expect(parsed.OUTCOME_MONITOR_ENABLED).toBe('auto');
    expect(parsed.INITIATIVE_MONITOR_ENABLED).toBe('auto');
    expect(parsed.INITIATIVE_ROLLOUT_ENABLED).toBe('false');
    expect(parsed.CONSOLIDATION_MONITOR_ENABLED).toBe('auto');
  });

  it('exige TTL de heartbeat maior que o intervalo', () => {
    expect(() =>
      validateEnv({
        ...base,
        BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS: 5_000,
        BACKGROUND_JOBS_HEARTBEAT_TTL_MS: 5_000,
      }),
    ).toThrow('TTL do heartbeat');
  });

  it('exige validade do snapshot maior que o polling', () => {
    expect(() =>
      validateEnv({
        ...base,
        BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS: 5_000,
        BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS: 5_000,
      }),
    ).toThrow('idade maxima do snapshot');
  });

  it('rejeita intervalos operacionais fora dos limites seguros', () => {
    expect(() =>
      validateEnv({ ...base, LOAD_MONITOR_INTERVAL_MS: 999 }),
    ).toThrow('LOAD_MONITOR_INTERVAL_MS');
    expect(() =>
      validateEnv({ ...base, ALERTS_ENGINE_INTERVAL_MS: 4_999 }),
    ).toThrow('ALERTS_ENGINE_INTERVAL_MS');
    expect(() =>
      validateEnv({ ...base, PATTERN_MONITOR_INTERVAL_MS: 59_999 }),
    ).toThrow('PATTERN_MONITOR_INTERVAL_MS');
  });

  it('preserva uma faixa critica e duas conexoes livres no worker', () => {
    const worker = {
      ...base,
      BACKGROUND_JOBS_MODE: 'queue',
      BACKGROUND_JOBS_ROLE: 'worker',
    };

    expect(validateEnv(worker).BACKGROUND_JOBS_CONCURRENCY).toBe(3);
    expect(() =>
      validateEnv({ ...worker, BACKGROUND_JOBS_CONCURRENCY: 2 }),
    ).toThrow('ao menos 3 execucoes');
    expect(() =>
      validateEnv({
        ...worker,
        DATABASE_POOL_SIZE: 4,
        BACKGROUND_JOBS_CONCURRENCY: 3,
      }),
    ).toThrow('reservar ao menos 2 conexoes');
    expect(
      validateEnv({
        ...worker,
        DATABASE_POOL_SIZE: 5,
        BACKGROUND_JOBS_CONCURRENCY: 3,
      }).BACKGROUND_JOBS_CONCURRENCY,
    ).toBe(3);
  });
});

describe('outbox and Kafka operational validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development' as const,
  };

  it('mantem auto topic creation e KafkaJS idempotente desligados por padrao', () => {
    const parsed = validateEnv(base);
    expect(parsed.KAFKA_ALLOW_AUTO_TOPIC_CREATION).toBe('false');
    expect(parsed.KAFKA_IDEMPOTENT).toBe('false');
    expect(parsed.OUTBOX_REDRIVE_ENABLED).toBe('false');
    expect(parsed.OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS).toBe(5_000);
  });

  it('valida o statement timeout PostgreSQL e seu orcamento de heartbeat', () => {
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: 999,
      }),
    ).toThrow('OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS');
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: 30_001,
      }),
    ).toThrow('OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS');
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: 5_000,
        OUTBOX_LOCK_HEARTBEAT_MS: 8_000,
      }),
    ).toThrow('prazo total derivado do banco do outbox');
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_DATABASE_STATEMENT_TIMEOUT_MS: 5_000,
        OUTBOX_QUARANTINE_HEARTBEAT_MS: 8_000,
      }),
    ).toThrow('prazo total derivado do banco do outbox');
  });

  it('exige credenciais SASL completas', () => {
    expect(() =>
      validateEnv({ ...base, KAFKA_SASL_MECHANISM: 'scram-sha-512' }),
    ).toThrow('devem ser configurados juntos');
  });

  it('exige TLS para SASL em producao', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
        KAFKA_SASL_MECHANISM: 'scram-sha-512',
        KAFKA_SASL_USERNAME: 'publisher',
        KAFKA_SASL_PASSWORD: 'secret',
      }),
    ).toThrow('Kafka exige TLS');
  });

  it('rejeita broker com URL, credencial ou caminho', () => {
    for (const broker of [
      'https://kafka.example.com:9092',
      'user:secret@kafka.example.com:9092',
      'kafka.example.com:9092/path',
    ]) {
      expect(() => validateEnv({ ...base, KAFKA_BROKERS: broker })).toThrow(
        'host:porta validos',
      );
    }
  });

  it('exige TLS para qualquer Kafka habilitado em producao', () => {
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
        KAFKA_BROKERS: 'kafka.internal:9092',
      }),
    ).toThrow('Kafka exige TLS');
  });

  it('falha fechado quando Kafka ou relay sao explicitamente habilitados sem broker', () => {
    expect(() => validateEnv({ ...base, KAFKA_ENABLED: 'true' })).toThrow(
      'KAFKA_ENABLED=true exige ao menos um broker',
    );
    expect(() =>
      validateEnv({ ...base, OUTBOX_RELAY_ENABLED: 'true' }),
    ).toThrow('OUTBOX_RELAY_ENABLED=true exige Kafka habilitado');
  });

  it('exige snapshot mais longo que o polling e lease maior que todos os retries', () => {
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_OBSERVABILITY_INTERVAL_MS: 10_000,
        OUTBOX_SNAPSHOT_MAX_AGE_MS: 10_000,
      }),
    ).toThrow('snapshot outbox');
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_LOCK_TIMEOUT_MS: 60_000,
        OUTBOX_LOCK_HEARTBEAT_MS: 10_000,
        KAFKA_REQUEST_TIMEOUT_MS: 5_000,
        KAFKA_RETRY_COUNT: 5,
        KAFKA_RETRY_MAX_MS: 5_000,
      }),
    ).toThrow('lease do outbox');
  });

  it('exige teto de retry maior ou igual ao retry inicial', () => {
    expect(() =>
      validateEnv({
        ...base,
        KAFKA_RETRY_INITIAL_MS: 5_000,
        KAFKA_RETRY_MAX_MS: 1_000,
      }),
    ).toThrow('retry inicial');
  });

  it('exige ao menos tres heartbeats dentro do lease do outbox', () => {
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_LOCK_TIMEOUT_MS: 120_000,
        OUTBOX_LOCK_HEARTBEAT_MS: 40_000,
      }),
    ).toThrow('heartbeat do outbox');
  });

  it('exige ao menos tres heartbeats dentro do TTL da quarentena', () => {
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_QUARANTINE_TTL_MS: 120_000,
        OUTBOX_QUARANTINE_HEARTBEAT_MS: 40_000,
      }),
    ).toThrow('heartbeat da quarentena');
  });

  it('exige limite absoluto maior que o orcamento Kafka configurado', () => {
    expect(() =>
      validateEnv({
        ...base,
        OUTBOX_PUBLISH_MAX_WAIT_MS: 60_000,
        KAFKA_REQUEST_TIMEOUT_MS: 5_000,
        KAFKA_RETRY_COUNT: 5,
        KAFKA_RETRY_MAX_MS: 5_000,
      }),
    ).toThrow('limite absoluto de espera do outbox');
  });
});

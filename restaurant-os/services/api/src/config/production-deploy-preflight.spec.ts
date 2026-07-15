import {
  checkProductionDeploy,
  productionDeployPreflightCli,
} from './production-deploy-preflight';

describe('production deploy preflight', () => {
  const base = {
    NODE_ENV: 'production',
    DATABASE_URL: 'postgresql://user:pass@database.internal:5432/app',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
    MFA_ENCRYPTION_KEY_VERSION: '1',
    BACKGROUND_JOBS_MODE: 'queue',
    BACKGROUND_JOBS_ROLE: 'api',
    REALTIME_REDIS_ADAPTER_ENABLED: 'true',
    REDIS_URL: 'rediss://user:secret@redis.internal:6379',
    KAFKA_ENABLED: 'false',
    OUTBOX_RELAY_ENABLED: 'false',
  };

  it('accepts a complete API production contract', () => {
    expect(checkProductionDeploy(base, 'api')).toEqual({
      ok: true,
      issues: [],
    });
  });

  it('requires the secret master key only when the Nuvem Fiscal profile is enabled', () => {
    const disabled = checkProductionDeploy(
      { ...base, NUVEM_FISCAL_ENABLED: 'false' },
      'api',
    );
    const enabledWithoutKey = checkProductionDeploy(
      { ...base, NUVEM_FISCAL_ENABLED: 'true' },
      'api',
    );
    const enabledWithKey = checkProductionDeploy(
      {
        ...base,
        NUVEM_FISCAL_ENABLED: 'true',
        SECRETS_MASTER_KEY: '11'.repeat(32),
      },
      'api',
    );

    expect(disabled.issues).not.toContainEqual(
      expect.objectContaining({ name: 'SECRETS_MASTER_KEY' }),
    );
    expect(enabledWithoutKey.issues).toContainEqual({
      code: 'SECRETS_MASTER_KEY_REQUIRED',
      name: 'SECRETS_MASTER_KEY',
    });
    expect(enabledWithKey.issues).not.toContainEqual(
      expect.objectContaining({ name: 'SECRETS_MASTER_KEY' }),
    );
  });

  it('aceita consumer isolado somente com Kafka, topics e Redis realtime', () => {
    expect(
      checkProductionDeploy(
        {
          ...base,
          BACKGROUND_JOBS_ROLE: 'worker',
          BACKGROUND_JOBS_MODE: 'off',
          KAFKA_ENABLED: 'true',
          KAFKA_BROKERS: 'kafka.internal:9092',
          KAFKA_SSL: 'true',
          KAFKA_CONSUMER_ENABLED: 'true',
          KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
          KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
          KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
          KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
          KAFKA_CONSUMER_FROM_BEGINNING: 'false',
          REALTIME_REDIS_EMITTER_ENABLED: 'true',
          WORKER_HEALTH_ENABLED: 'true',
        },
        'consumer',
      ),
    ).toEqual({ ok: true, issues: [] });
  });

  it('falha fechado quando o consumer nao possui allowlist de topics', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'off',
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        KAFKA_SSL: 'true',
        KAFKA_CONSUMER_ENABLED: 'true',
        KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
        KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
        KAFKA_CONSUMER_FROM_BEGINNING: 'false',
        REALTIME_REDIS_EMITTER_ENABLED: 'true',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'consumer',
    );

    expect(result.issues).toContainEqual({
      code: 'KAFKA_CONSUMER_TOPICS_INVALID',
      name: 'KAFKA_CONSUMER_TOPICS',
    });
  });

  it('falha fechado quando o heartbeat Kafka nao cabe na sessao', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'off',
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        KAFKA_SSL: 'true',
        KAFKA_CONSUMER_ENABLED: 'true',
        KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
        KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
        KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
        KAFKA_CONSUMER_FROM_BEGINNING: 'false',
        KAFKA_CONSUMER_SESSION_TIMEOUT_MS: '6000',
        KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS: '6000',
        REALTIME_REDIS_EMITTER_ENABLED: 'true',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'consumer',
    );

    expect(result.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS',
    });
  });

  it('recusa consumer com limite desconhecido que permitiria DLQ imediato', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_MODE: 'off',
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        KAFKA_SSL: 'true',
        KAFKA_CONSUMER_ENABLED: 'true',
        KAFKA_CONSUMER_CLIENT_ID: 'restaurant-os-consumer',
        KAFKA_CONSUMER_GROUP_ID: 'restaurant-os.realtime-v1',
        KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
        KAFKA_CONSUMER_FROM_BEGINNING: 'false',
        KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT: '1',
        REALTIME_REDIS_EMITTER_ENABLED: 'true',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'consumer',
    );

    expect(result.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT',
    });
  });

  it('requires NODE_ENV production explicitly while still applying production schema', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        NODE_ENV: undefined,
        MFA_ENCRYPTION_KEY: undefined,
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        { code: 'NODE_ENV_NOT_PRODUCTION', name: 'NODE_ENV' },
        { code: 'ENV_SCHEMA_INVALID', name: 'MFA_ENCRYPTION_KEY' },
      ]),
    );
  });

  it('requires the current MFA key version explicitly', () => {
    const result = checkProductionDeploy(
      { ...base, MFA_ENCRYPTION_KEY_VERSION: undefined },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'MFA_ENCRYPTION_KEY_VERSION_REQUIRED',
      name: 'MFA_ENCRYPTION_KEY_VERSION',
    });
  });

  it('rejects reused JWT and MFA rotation secrets', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        JWT_REFRESH_SECRET: base.JWT_ACCESS_SECRET,
        MFA_ENCRYPTION_KEY_PREVIOUS: base.MFA_ENCRYPTION_KEY,
        MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: '2',
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        { code: 'ENV_SCHEMA_INVALID', name: 'JWT_REFRESH_SECRET' },
        {
          code: 'ENV_SCHEMA_INVALID',
          name: 'MFA_ENCRYPTION_KEY_PREVIOUS',
        },
      ]),
    );
  });

  it('requires paired, distinct MFA rotation versions', () => {
    const missingVersion = checkProductionDeploy(
      {
        ...base,
        MFA_ENCRYPTION_KEY_PREVIOUS: 'cd'.repeat(32),
      },
      'api',
    );
    const repeatedVersion = checkProductionDeploy(
      {
        ...base,
        MFA_ENCRYPTION_KEY_PREVIOUS: 'cd'.repeat(32),
        MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: '1',
      },
      'api',
    );

    expect(missingVersion.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'MFA_ENCRYPTION_KEY_PREVIOUS',
    });
    expect(repeatedVersion.issues).toContainEqual({
      code: 'ENV_SCHEMA_INVALID',
      name: 'MFA_ENCRYPTION_KEY_PREVIOUS_VERSION',
    });
  });

  it.each([
    'redis://localhost:6379',
    'redis://127.0.0.1:6379',
    'redis://[::1]:6379',
    'not-a-redis-url',
  ])('rejects a local or invalid Redis endpoint without echoing it', (url) => {
    const result = checkProductionDeploy({ ...base, REDIS_URL: url }, 'api');

    expect(result.issues).toContainEqual({
      code: 'REDIS_URL_NOT_REMOTE',
      name: 'REDIS_URL',
    });
    expect(JSON.stringify(result)).not.toContain(url);
  });

  it('requires a remote REDIS_URL for both production processes', () => {
    const queue = checkProductionDeploy(
      { ...base, REDIS_URL: undefined },
      'api',
    );
    const disabledApi = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_MODE: 'off',
        REDIS_URL: undefined,
      },
      'api',
    );
    const worker = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        WORKER_HEALTH_ENABLED: 'true',
        REDIS_URL: undefined,
      },
      'worker',
    );

    for (const result of [queue, disabledApi, worker]) {
      expect(result.issues).toContainEqual({
        code: 'REDIS_URL_REQUIRED',
        name: 'REDIS_URL',
      });
    }
  });

  it('enforces dedicated API and worker profiles', () => {
    const invalidApi = checkProductionDeploy(
      { ...base, BACKGROUND_JOBS_ROLE: 'all' },
      'api',
    );
    const invalidWorker = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_ROLE: 'auto',
        BACKGROUND_JOBS_MODE: 'auto',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'critical',
        WORKER_HEALTH_ENABLED: 'true',
      },
      'worker',
    );

    expect(invalidApi.issues).toContainEqual({
      code: 'DEPLOY_PROFILE_ROLE_INVALID',
      name: 'BACKGROUND_JOBS_ROLE',
    });
    expect(invalidWorker.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'DEPLOY_PROFILE_ROLE_INVALID',
          name: 'BACKGROUND_JOBS_ROLE',
        },
        {
          code: 'DEPLOY_PROFILE_MODE_INVALID',
          name: 'BACKGROUND_JOBS_MODE',
        },
      ]),
    );
  });

  it.each(['auto', 'inline', 'off'])(
    'rejects API mode %s so jobs cannot become silently unavailable',
    (mode) => {
      const result = checkProductionDeploy(
        { ...base, BACKGROUND_JOBS_MODE: mode },
        'api',
      );

      expect(result.issues).toContainEqual({
        code: 'DEPLOY_PROFILE_MODE_INVALID',
        name: 'BACKGROUND_JOBS_MODE',
      });
    },
  );

  it('requires the API role explicitly instead of accepting its default', () => {
    const result = checkProductionDeploy(
      { ...base, BACKGROUND_JOBS_ROLE: 'auto' },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'DEPLOY_PROFILE_ROLE_INVALID',
      name: 'BACKGROUND_JOBS_ROLE',
    });
  });

  it('requires brokers for Kafka and effective Kafka for the outbox relay', () => {
    const kafka = checkProductionDeploy(
      { ...base, KAFKA_ENABLED: 'true', KAFKA_BROKERS: undefined },
      'api',
    );
    const outbox = checkProductionDeploy(
      { ...base, OUTBOX_RELAY_ENABLED: 'true' },
      'api',
    );

    expect(kafka.issues).toContainEqual({
      code: 'KAFKA_BROKERS_REQUIRED',
      name: 'KAFKA_BROKERS',
    });
    expect(outbox.issues).toContainEqual({
      code: 'OUTBOX_KAFKA_REQUIRED',
      name: 'KAFKA_ENABLED',
    });
  });

  it('keeps autonomous execution and Initiative rollout paused', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        AUTOPILOT_ENABLED: 'true',
        INITIATIVE_ROLLOUT_ENABLED: 'true',
      },
      'api',
    );

    expect(result.issues).toEqual(
      expect.arrayContaining([
        {
          code: 'AUTOPILOT_ROLLOUT_PAUSED',
          name: 'AUTOPILOT_ENABLED',
        },
        {
          code: 'INITIATIVE_ROLLOUT_PAUSED',
          name: 'INITIATIVE_ROLLOUT_ENABLED',
        },
      ]),
    );
  });

  it('reserves one worker lane for critical operational jobs', () => {
    const result = checkProductionDeploy(
      {
        ...base,
        BACKGROUND_JOBS_CONCURRENCY: '3',
        PATTERN_MONITOR_ENABLED: 'true',
        OUTCOME_MONITOR_ENABLED: 'true',
        CONSOLIDATION_MONITOR_ENABLED: 'true',
      },
      'api',
    );

    expect(result.issues).toContainEqual({
      code: 'SINAPSE_QUEUE_CAPACITY_EXCEEDED',
      name: 'BACKGROUND_JOBS_CONCURRENCY',
    });
  });

  it('prints only stable codes and names and exits with 0 or 1', () => {
    const lines: string[] = [];
    const failed = productionDeployPreflightCli(
      ['api'],
      { ...base, REDIS_URL: 'redis://localhost:6379' },
      (line) => lines.push(line),
    );

    expect(failed).toBe(1);
    expect(lines).toEqual([
      JSON.stringify({ code: 'REDIS_URL_NOT_REMOTE', name: 'REDIS_URL' }),
    ]);
    expect(lines.join('')).not.toContain('localhost');

    lines.length = 0;
    expect(
      productionDeployPreflightCli(['api'], base, (line) => lines.push(line)),
    ).toBe(0);
    expect(lines).toEqual([
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
        name: 'api',
      }),
    ]);
  });

  it('never writes secret, URL or size sentinels to CLI output', () => {
    const sentinel = 'DO_NOT_LOG_SENTINEL';
    const lines: string[] = [];

    expect(
      productionDeployPreflightCli(
        ['api'],
        {
          ...base,
          DATABASE_URL: `postgresql://${sentinel}@database.internal/app`,
          REDIS_URL: `rediss://${sentinel}@redis.internal:6379`,
          JWT_ACCESS_SECRET: `${sentinel}${'a'.repeat(32)}`,
          MFA_ISSUER: sentinel,
        },
        (line) => lines.push(line),
      ),
    ).toBe(0);
    expect(lines.join('')).not.toContain(sentinel);
    expect(lines).toEqual([
      JSON.stringify({
        code: 'PRODUCTION_DEPLOY_PREFLIGHT_OK',
        name: 'api',
      }),
    ]);
  });
});

import { validateEnv } from './env.schema';
import { RELEASE_CAPABILITY_DEFINITIONS } from './release-capabilities';

describe('metadados Twilio atravessam a configuração; segredo permanece no cofre', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };
  const identifiers = {
    MESSAGING_TWILIO_ACCOUNT_SID: `AC${'a'.repeat(32)}`,
    MESSAGING_TWILIO_API_KEY_SID: `SK${'b'.repeat(32)}`,
    MESSAGING_TWILIO_MESSAGING_SERVICE_SID: `MG${'c'.repeat(32)}`,
  };
  it('preserva os identificadores usados pelo adapter e não exige canal no perfil local', () => {
    expect(validateEnv({ ...base, ...identifiers })).toMatchObject(identifiers);
    expect(validateEnv(base).CUSTOMER_OTP_CHANNEL).toBe('noop');
  });
  it('recusa caminho arbitrário ou destinatário WhatsApp como remetente SMS', () => {
    expect(() =>
      validateEnv({ ...base, MESSAGING_TWILIO_ACCOUNT_SID: 'ACbad/path' }),
    ).toThrow('MESSAGING_TWILIO_ACCOUNT_SID');
    expect(() =>
      validateEnv({
        ...base,
        MESSAGING_TWILIO_FROM: 'whatsapp:+5598988770142',
      }),
    ).toThrow('MESSAGING_TWILIO_FROM');
  });
});

/**
 * TODA CAPACIDADE DE RELEASE PRECISA ATRAVESSAR O SCHEMA — e uma das treze nao
 * atravessava.
 *
 * O QUE ACONTECEU. `TERMINAL_PAYMENTS` entrou no catalogo em 26/08/2026 e nao
 * entrou em `envSchema`. As outras doze estavam todas la. `validateEnv` devolve
 * `parsed.data`, e um objeto zod DESCARTA chave que ele nao conhece — entao a
 * unica capacidade de fora era tambem a unica cujo valor nao era validado
 * contra `'true' | 'false'`. Um `TERMINAL_PAYMENTS=1` no painel viraria
 * "desligado" em silencio, sem uma linha no boot, num trilho que move dinheiro.
 *
 * ESTE CASO E ESTRUTURAL DE PROPOSITO. Um caso por capacidade seria uma lista a
 * mao — e lista a mao foi exatamente o mecanismo da falha: alguem acrescentou a
 * decima-terceira em um lugar e esqueceu do outro. Aqui a fonte e
 * `RELEASE_CAPABILITY_DEFINITIONS`, entao a decima-quarta nasce reprovando ate
 * alguem escrever a linha dela no schema.
 *
 * A PROVA E DE COMPORTAMENTO, e nao de forma: em vez de espiar o `.shape` do
 * zod (que muda de formato entre versoes e nao diz nada sobre o que chega na
 * aplicacao), ela PASSA um valor por `validateEnv` e exige que ele SOBREVIVA do
 * outro lado. E isso que o processo de producao vai ler.
 */
describe('capacidades de release atravessam o schema de ambiente', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };

  it.each(Object.entries(RELEASE_CAPABILITY_DEFINITIONS))(
    '%s sobrevive a validacao com o valor declarado',
    (nome, definicao) => {
      const valor = definicao.kind === 'ai-mode' ? 'read-only' : 'true';
      const validado = validateEnv({ ...base, [nome]: valor }) as Record<
        string,
        unknown
      >;
      expect(validado[nome]).toBe(valor);
    },
  );

  it('recusa valor fora do enum em vez de trata-lo como desligado', () => {
    // A metade que a declaracao compra: sem ela nao ha recusa nenhuma, e o
    // valor invalido vira silencio. Com ela, o boot para e nomeia a variavel.
    for (const [nome, definicao] of Object.entries(
      RELEASE_CAPABILITY_DEFINITIONS,
    )) {
      if (definicao.kind !== 'boolean') continue;
      expect(() => validateEnv({ ...base, [nome]: 'sim' })).toThrow(nome);
    }
  });
});

describe('MFA environment validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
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
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };

  it('mantem redrive manual desabilitado por padrao', () => {
    const parsed = validateEnv(base);
    expect(parsed.BACKGROUND_JOBS_REDRIVE_ENABLED).toBe('false');
    expect(parsed.BACKGROUND_JOBS_DISCARD_ENABLED).toBe('false');
    expect(parsed.BACKGROUND_JOBS_CONCURRENCY).toBe(3);
    expect(parsed.FLEET_PROCESS_ROLE).toBeUndefined();
    expect(parsed.BACKGROUND_JOBS_STARTUP_TIMEOUT_MS).toBe(10_000);
    expect(parsed.BACKGROUND_JOBS_TOPOLOGY).toBe('legacy');
    expect(parsed.BACKGROUND_JOBS_WORKER_LANES).toBe('');
    expect(parsed.WORKER_HEALTH_ENABLED).toBe('false');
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

  it('preserva somente roles canonicas da frota', () => {
    expect(
      validateEnv({ ...base, FLEET_PROCESS_ROLE: 'critical' }),
    ).toMatchObject({ FLEET_PROCESS_ROLE: 'critical' });
    expect(() =>
      validateEnv({ ...base, FLEET_PROCESS_ROLE: 'worker-critical' }),
    ).toThrow('FLEET_PROCESS_ROLE');
  });

  it('exige timeout de startup positivo e valida o par host/port do Redis', () => {
    expect(() =>
      validateEnv({ ...base, BACKGROUND_JOBS_STARTUP_TIMEOUT_MS: 0 }),
    ).toThrow('BACKGROUND_JOBS_STARTUP_TIMEOUT_MS');
    expect(() =>
      validateEnv({ ...base, REDIS_HOST: 'redis.internal' }),
    ).toThrow('REDIS_HOST e REDIS_PORT');

    const parsed = validateEnv({
      ...base,
      REDIS_HOST: 'redis.internal',
      REDIS_PORT: 6380,
    });
    expect(parsed.REDIS_HOST).toBe('redis.internal');
    expect(parsed.REDIS_PORT).toBe(6380);

    expect(
      validateEnv({
        ...base,
        REDIS_URL: 'redis://redis.internal:6380',
        REDIS_HOST: 'REDIS.internal',
        REDIS_PORT: 6380,
      }).REDIS_URL,
    ).toBe('redis://redis.internal:6380');
    expect(() =>
      validateEnv({
        ...base,
        REDIS_URL: 'redis://redis-a.internal:6380',
        REDIS_HOST: 'redis-b.internal',
        REDIS_PORT: 6380,
      }),
    ).toThrow('divergem');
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

  it('valida ownership de lanes e permite capacidade isolada nao critica', () => {
    expect(
      validateEnv({
        ...base,
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'outbound',
        BACKGROUND_JOBS_CONCURRENCY: 1,
      }).BACKGROUND_JOBS_CONCURRENCY,
    ).toBe(1);
    expect(() =>
      validateEnv({
        ...base,
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: '',
      }),
    ).toThrow('declarar ao menos uma lane');
    expect(() =>
      validateEnv({
        ...base,
        BACKGROUND_JOBS_MODE: 'queue',
        BACKGROUND_JOBS_ROLE: 'worker',
        BACKGROUND_JOBS_TOPOLOGY: 'lanes',
        BACKGROUND_JOBS_WORKER_LANES: 'outbound',
        BACKGROUND_JOBS_DRAIN_LEGACY: 'true',
      }),
    ).toThrow('lane critical');
  });
});

describe('outbox and Kafka operational validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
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
    expect(parsed.KAFKA_CONSUMER_ENABLED).toBe('false');
    expect(parsed.KAFKA_CONSUMER_PARTITIONS_CONCURRENTLY).toBe(1);
    expect(parsed.KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT).toBe(3);
    expect(parsed.KAFKA_CONSUMER_SESSION_TIMEOUT_MS).toBe(30_000);
    expect(parsed.KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS).toBe(3_000);
    expect(parsed.KAFKA_CONSUMER_PARK_BACKOFF_INITIAL_MS).toBe(1_000);
    expect(parsed.KAFKA_CONSUMER_PARK_BACKOFF_MAX_MS).toBe(30_000);
    expect(parsed.KAFKA_CONSUMER_REALTIME_READY_TIMEOUT_MS).toBe(10_000);
    expect(parsed.INTEGRATION_SYNC_ENABLED).toBe('false');
    expect(parsed.INTEGRATION_SYNC_BATCH_SIZE).toBe(10);
  });

  it('exige contrato completo, DLQ distinta e Redis para o consumer', () => {
    const consumer = {
      ...base,
      KAFKA_ENABLED: 'true',
      KAFKA_BROKERS: 'kafka.internal:9092',
      KAFKA_CONSUMER_ENABLED: 'true',
      KAFKA_CONSUMER_TOPICS: 'restaurant.orders.v1',
      KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.consumer.dlq.v1',
      REALTIME_REDIS_ADAPTER_ENABLED: 'true',
      REALTIME_REDIS_EMITTER_ENABLED: 'true',
    } as const;

    expect(validateEnv(consumer).KAFKA_CONSUMER_DLQ_TOPIC).toBe(
      'restaurant.consumer.dlq.v1',
    );
    expect(() =>
      validateEnv({
        ...consumer,
        KAFKA_CONSUMER_DLQ_TOPIC: 'restaurant.orders.v1',
      }),
    ).toThrow('distinto');
    expect(() =>
      validateEnv({ ...consumer, REALTIME_REDIS_EMITTER_ENABLED: 'false' }),
    ).toThrow('emitter Redis');
    expect(() =>
      validateEnv({
        ...consumer,
        KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT: 1,
      }),
    ).toThrow('KAFKA_CONSUMER_UNKNOWN_FAILURE_LIMIT');
    expect(() =>
      validateEnv({
        ...consumer,
        KAFKA_CONSUMER_SESSION_TIMEOUT_MS: 6_000,
        KAFKA_CONSUMER_HEARTBEAT_INTERVAL_MS: 6_000,
      }),
    ).toThrow('deve ser menor');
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

describe('partner API, webhooks and secret vault validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development' as const,
  };

  it('mantém capacidades externas desligadas sem exigir segredos', () => {
    const parsed = validateEnv({
      ...base,
      PARTNER_API_KEY_PEPPER: '',
      PARTNER_CURSOR_SECRET: '',
      SECRETS_MASTER_KEY: '',
      SECRETS_MASTER_KEY_PREVIOUS: '',
    });
    expect(parsed.PARTNER_API_ENABLED).toBe('false');
    expect(parsed.WEBHOOKS_ENABLED).toBe('false');
    expect(parsed.PARTNER_API_KEY_PEPPER).toBeUndefined();
    expect(parsed.SECRETS_MASTER_KEY).toBeUndefined();
  });

  it('exige pepper e segredo de cursor somente ao habilitar Partner API', () => {
    expect(() => validateEnv({ ...base, PARTNER_API_ENABLED: 'true' })).toThrow(
      'PARTNER_API_KEY_PEPPER',
    );
    expect(
      validateEnv({
        ...base,
        PARTNER_API_ENABLED: 'true',
        PARTNER_API_KEY_PEPPER: 'p'.repeat(32),
        PARTNER_CURSOR_SECRET: 'c'.repeat(32),
      }).PARTNER_API_ENABLED,
    ).toBe('true');
  });

  it('exige master key somente ao habilitar webhooks e valida rotação', () => {
    expect(() => validateEnv({ ...base, WEBHOOKS_ENABLED: 'true' })).toThrow(
      'SECRETS_MASTER_KEY',
    );
    expect(() =>
      validateEnv({
        ...base,
        SECRETS_MASTER_KEY: '11'.repeat(32),
        SECRETS_MASTER_KEY_PREVIOUS: '22'.repeat(32),
      }),
    ).toThrow('SECRETS_MASTER_KEY_PREVIOUS');
    expect(
      validateEnv({
        ...base,
        WEBHOOKS_ENABLED: 'true',
        SECRETS_MASTER_KEY: '11'.repeat(32),
        KAFKA_ENABLED: 'true',
        KAFKA_BROKERS: 'kafka.internal:9092',
        OUTBOX_RELAY_ENABLED: 'true',
      }).WEBHOOKS_ENABLED,
    ).toBe('true');

    expect(() =>
      validateEnv({
        ...base,
        WEBHOOKS_ENABLED: 'true',
        SECRETS_MASTER_KEY: '11'.repeat(32),
        OUTBOX_RELAY_ENABLED: 'false',
      }),
    ).toThrow('fan-out duravel');
  });

  it('exige master key somente quando o perfil Nuvem Fiscal esta habilitado', () => {
    expect(
      validateEnv({ ...base, NUVEM_FISCAL_ENABLED: 'false' })
        .NUVEM_FISCAL_ENABLED,
    ).toBe('false');
    expect(() =>
      validateEnv({ ...base, NUVEM_FISCAL_ENABLED: 'true' }),
    ).toThrow('SECRETS_MASTER_KEY');
    expect(
      validateEnv({
        ...base,
        NUVEM_FISCAL_ENABLED: 'true',
        SECRETS_MASTER_KEY: '11'.repeat(32),
      }).NUVEM_FISCAL_ENABLED,
    ).toBe('true');
  });

  it('falha fechado para TEF/NFC-e sem homologacao do ambiente', () => {
    expect(() => validateEnv({ ...base, TEF_ENABLED: 'true' })).toThrow(
      'TEF_CERTIFICATION_STATE',
    );
    expect(
      validateEnv({
        ...base,
        TEF_ENABLED: 'true',
        TEF_CERTIFICATION_STATE: 'HOMOLOGATION_CERTIFIED',
      }).TEF_ENABLED,
    ).toBe('true');
    expect(() =>
      validateEnv({
        ...base,
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'production',
        NFCE_CERTIFICATION_STATE: 'HOMOLOGATION_CERTIFIED',
      }),
    ).toThrow('NFCE_CERTIFICATION_STATE');
    expect(
      validateEnv({
        ...base,
        NFCE_ISSUANCE_ENABLED: 'true',
        NFCE_ISSUANCE_ENV: 'production',
        NFCE_CERTIFICATION_STATE: 'PRODUCTION_CERTIFIED',
      }).NFCE_ISSUANCE_ENABLED,
    ).toBe('true');
  });

  it('limita concorrencia e resposta de webhooks por tenant', () => {
    const parsed = validateEnv(base);
    expect(parsed.IFOOD_WEBHOOK_ACK_BUDGET_MS).toBe(2_500);
    expect(parsed.WEBHOOK_GLOBAL_CONCURRENCY).toBe(20);
    expect(parsed.WEBHOOK_TENANT_CONCURRENCY).toBe(2);
    expect(parsed.WEBHOOK_MAX_RESPONSE_BYTES).toBe(64 * 1_024);
    expect(parsed.WEBHOOK_KEY_ROTATION_GRACE_SECONDS).toBe(600);
    expect(parsed.WEBHOOK_CLAIM_STATEMENT_TIMEOUT_MS).toBe(2_000);
    expect(() =>
      validateEnv({
        ...base,
        WEBHOOK_GLOBAL_CONCURRENCY: 2,
        WEBHOOK_TENANT_CONCURRENCY: 3,
      }),
    ).toThrow('capacidade global');
    expect(() =>
      validateEnv({ ...base, IFOOD_WEBHOOK_ACK_BUDGET_MS: 0 }),
    ).toThrow('IFOOD_WEBHOOK_ACK_BUDGET_MS');
  });
});

/**
 * O storefront publico e a primeira superficie anonima de ESCRITA do sistema.
 * Duas variaveis deixam de ser opcionais quando ele liga, e o motivo de cada
 * uma e uma falha real, nao burocracia.
 */
describe('storefront publico', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };
  const tokenSecret = 'ab'.repeat(32);

  it('deixa tudo opcional enquanto o storefront esta desligado', () => {
    const env = validateEnv(base);
    expect(env.PUBLIC_STORE_ENABLED).toBe('false');
    expect(env.PUBLIC_STORE_TOKEN_SECRET).toBeUndefined();
    expect(env.PUBLIC_STORE_HMAC_VERSION).toBe('1');
  });

  it('exige TRUST_PROXY ao ligar: sem ela o rate limit agrupa todos no proxy', () => {
    expect(() =>
      validateEnv({
        ...base,
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
      }),
    ).toThrow('TRUST_PROXY');

    // String vazia nao conta como configurada: `app.set('trust proxy')` so roda
    // com valor nao-vazio, entao aceitar '' daria falsa sensacao de protecao.
    expect(() =>
      validateEnv({
        ...base,
        PUBLIC_STORE_ENABLED: 'true',
        PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
        TRUST_PROXY: '   ',
      }),
    ).toThrow('TRUST_PROXY');
  });

  it('exige chave propria de token ao ligar', () => {
    expect(() =>
      validateEnv({ ...base, PUBLIC_STORE_ENABLED: 'true', TRUST_PROXY: '1' }),
    ).toThrow('PUBLIC_STORE_TOKEN_SECRET');
  });

  it('recusa reusar a chave mestra de segredos', () => {
    // O token de acompanhamento circula em WhatsApp. Compartilhar a chave faria
    // o vazamento dele virar pista sobre a chave que cifra segredo TOTP.
    expect(() =>
      validateEnv({
        ...base,
        PUBLIC_STORE_ENABLED: 'true',
        TRUST_PROXY: '1',
        SECRETS_MASTER_KEY: tokenSecret,
        PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
      }),
    ).toThrow('dominios de confianca diferentes');
  });

  it('aceita keyring expand/contract e exige versoes distintas', () => {
    const previous = 'cd'.repeat(32);
    const rotated = validateEnv({
      ...base,
      PUBLIC_STORE_ENABLED: 'true',
      TRUST_PROXY: '1',
      PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
      PUBLIC_STORE_HMAC_VERSION: '2',
      PUBLIC_STORE_TOKEN_SECRET_PREVIOUS: previous,
      PUBLIC_STORE_HMAC_PREVIOUS_VERSION: '1',
    });
    expect(rotated.PUBLIC_STORE_TOKEN_SECRET_PREVIOUS).toBe(previous);

    expect(() =>
      validateEnv({
        ...base,
        PUBLIC_STORE_ENABLED: 'true',
        TRUST_PROXY: '1',
        PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
        PUBLIC_STORE_HMAC_VERSION: '1',
        PUBLIC_STORE_TOKEN_SECRET_PREVIOUS: previous,
      }),
    ).toThrow('HMAC_PREVIOUS_VERSION');
    expect(() =>
      validateEnv({
        ...base,
        PUBLIC_STORE_ENABLED: 'true',
        TRUST_PROXY: '1',
        PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
        PUBLIC_STORE_HMAC_VERSION: '1',
        PUBLIC_STORE_TOKEN_SECRET_PREVIOUS: tokenSecret,
        PUBLIC_STORE_HMAC_PREVIOUS_VERSION: '1',
      }),
    ).toThrow();
  });

  it('NAO acopla Nominatim ao storefront — guardava a porta errada', () => {
    // Uma versao anterior exigia `NOMINATIM_URL` para ligar o link publico.
    // Estava errado: o storefront geocodifica com Mapbox v6 e resolve a
    // estrutura do endereco pelo CEP; quem usa Nominatim e a cotacao do BALCAO,
    // que e autenticada. A trava bloqueava um deploy por um risco que este
    // interruptor nao controla.
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
        PUBLIC_STORE_ENABLED: 'true',
        TRUST_PROXY: '1',
        PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
      }),
    ).not.toThrow();
  });

  it('recusa token de navegador que nao seja publico', () => {
    // Um `sk.*` aqui iria parar dentro do bundle do frontend.
    expect(() =>
      validateEnv({ ...base, MAPBOX_PUBLIC_TOKEN: 'sk.segredo' }),
    ).toThrow('MAPBOX_PUBLIC_TOKEN');
  });

  it('aceita a configuracao completa', () => {
    const env = validateEnv({
      ...base,
      PUBLIC_STORE_ENABLED: 'true',
      TRUST_PROXY: '1',
      PUBLIC_STORE_TOKEN_SECRET: tokenSecret,
      NOMINATIM_URL: 'https://nominatim.interno.mawall.app',
    });
    expect(env.PUBLIC_STORE_ORDER_LIMIT).toBe(5);
    expect(env.PUBLIC_STORE_ORDER_WINDOW_SECONDS).toBe(600);
    expect(env.PUBLIC_STORE_READ_LIMIT).toBe(120);
  });
});

describe('e-mail transacional (MAIL-001)', () => {
  const base = {
    DATABASE_URL: 'postgresql://app@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development' as const,
  };

  it('nasce desligado e com o provedor noop', () => {
    const parsed = validateEnv({ ...base });
    expect(parsed.MAIL_ENABLED).toBe('false');
    expect(parsed.MAIL_PROVIDER).toBe('noop');
    expect(parsed.MAIL_PROVIDER_SECRET_REF).toBeUndefined();
  });

  it('recusa segredo cru e ref env: na credencial do provedor', () => {
    // Segredo colado direto na env: exatamente o que MAIL-001 proibe.
    expect(() =>
      validateEnv({ ...base, MAIL_PROVIDER_SECRET_REF: 'sk-live-raw-value' }),
    ).toThrow('sealed');
    // Ref env: ate resolveria no cofre, mas deixaria a credencial legivel
    // no painel de variaveis — rejeitada pelo mesmo motivo.
    expect(() =>
      validateEnv({ ...base, MAIL_PROVIDER_SECRET_REF: 'env:ROS_MAIL_KEY' }),
    ).toThrow('sealed');
    expect(
      validateEnv({ ...base, MAIL_PROVIDER_SECRET_REF: 'sealed:v1:abc123' })
        .MAIL_PROVIDER_SECRET_REF,
    ).toBe('sealed:v1:abc123');
  });

  const production = {
    ...base,
    NODE_ENV: 'production' as const,
    MFA_ENCRYPTION_KEY: 'c'.repeat(64),
  };

  it('falha fechado ao ligar envio em producao enquanto so ha noop/fake', () => {
    // Sem MAIL_PROVIDER (default noop) e com fake EXPLICITO: os dois reprovam
    // pelo mesmo motivo — nenhum dos dois entrega e-mail de verdade.
    expect(() => validateEnv({ ...production, MAIL_ENABLED: 'true' })).toThrow(
      'provedor real',
    );
    expect(() =>
      validateEnv({
        ...production,
        MAIL_ENABLED: 'true',
        MAIL_PROVIDER: 'fake',
      }),
    ).toThrow('provedor real');
    // Desligado (default) segue valido em producao.
    expect(validateEnv({ ...production }).MAIL_ENABLED).toBe('false');
  });

  it('provedor real em producao exige credencial de cofre E remetente proprio', () => {
    // Ramo NOVO da trava: resend passa pelo teste do "provedor real", entao e
    // aqui que a producao deixa de mentir "enviado". Sem credencial o adapter
    // falharia em TODO envio; sem remetente proprio ele cairia no endereco
    // compartilhado do provedor, que so entrega para o dono da conta.
    expect(() =>
      validateEnv({
        ...production,
        MAIL_ENABLED: 'true',
        MAIL_PROVIDER: 'resend',
        MAIL_FROM_ADDRESS: 'nao-responda@cantina.dev',
      }),
    ).toThrow('MAIL_PROVIDER_SECRET_REF');
    expect(() =>
      validateEnv({
        ...production,
        MAIL_ENABLED: 'true',
        MAIL_PROVIDER: 'resend',
        MAIL_PROVIDER_SECRET_REF: 'sealed:v1:abc123',
      }),
    ).toThrow('MAIL_FROM_ADDRESS');

    // Com os dois no lugar, e SO com os dois, o boot em producao aceita.
    const ligado = validateEnv({
      ...production,
      MAIL_ENABLED: 'true',
      MAIL_PROVIDER: 'resend',
      MAIL_PROVIDER_SECRET_REF: 'sealed:v1:abc123',
      MAIL_FROM_ADDRESS: 'nao-responda@cantina.dev',
    });
    expect(ligado.MAIL_ENABLED).toBe('true');
    expect(ligado.MAIL_PROVIDER).toBe('resend');
  });

  it('teto do request ao provedor tem piso e teto validados no boot', () => {
    // O maximo (30s) e o que mantem o adapter desistindo ANTES do teto de
    // transporte do MailService (60s); uma env acima disso inverteria a ordem
    // e por isso nem valida.
    expect(validateEnv({ ...base }).MAIL_RESEND_TIMEOUT_MS).toBe(15_000);
    expect(
      validateEnv({ ...base, MAIL_RESEND_TIMEOUT_MS: '1000' })
        .MAIL_RESEND_TIMEOUT_MS,
    ).toBe(1_000);
    expect(
      validateEnv({ ...base, MAIL_RESEND_TIMEOUT_MS: '30000' })
        .MAIL_RESEND_TIMEOUT_MS,
    ).toBe(30_000);
    expect(() =>
      validateEnv({ ...base, MAIL_RESEND_TIMEOUT_MS: '999' }),
    ).toThrow('MAIL_RESEND_TIMEOUT_MS');
    expect(() =>
      validateEnv({ ...base, MAIL_RESEND_TIMEOUT_MS: '30001' }),
    ).toThrow('MAIL_RESEND_TIMEOUT_MS');
  });
});

describe('cobranca de assinatura SaaS (BILL-SAAS-001)', () => {
  const base = {
    DATABASE_URL: 'postgresql://app@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development' as const,
  };

  it('nasce desligado e com o provider de cobranca disabled', () => {
    const parsed = validateEnv({ ...base });
    expect(parsed.BILLING_LIFECYCLE_ENABLED).toBe('false');
    expect(parsed.BILLING_CHARGE_PROVIDER).toBe('disabled');
  });

  it('ligar o lifecycle sem provider de cobranca falha fechado', () => {
    expect(() =>
      validateEnv({ ...base, BILLING_LIFECYCLE_ENABLED: 'true' }),
    ).toThrow('provider de cobranca');
    const parsed = validateEnv({
      ...base,
      BILLING_LIFECYCLE_ENABLED: 'true',
      BILLING_CHARGE_PROVIDER: 'fake',
    });
    expect(parsed.BILLING_CHARGE_PROVIDER).toBe('fake');
  });

  it('falha fechado ao ligar o lifecycle em producao enquanto so ha fake', () => {
    const production = {
      ...base,
      NODE_ENV: 'production' as const,
      MFA_ENCRYPTION_KEY: 'c'.repeat(64),
    };
    expect(() =>
      validateEnv({
        ...production,
        BILLING_LIFECYCLE_ENABLED: 'true',
        BILLING_CHARGE_PROVIDER: 'fake',
      }),
    ).toThrow('provider real de cobranca');
    // Desligado (default) segue valido em producao.
    expect(validateEnv({ ...production }).BILLING_LIFECYCLE_ENABLED).toBe(
      'false',
    );
  });
});

describe('signup self-service (ONB-SELF-001)', () => {
  const base = {
    DATABASE_URL: 'postgresql://app@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development' as const,
  };

  it('nasce desligado: o funil publico e opt-in por ambiente', () => {
    expect(validateEnv({ ...base }).SELF_SIGNUP_ENABLED).toBe('false');
  });

  it('em desenvolvimento pode ligar (fake/noop de e-mail bastam para provar local)', () => {
    expect(
      validateEnv({ ...base, SELF_SIGNUP_ENABLED: 'true' }).SELF_SIGNUP_ENABLED,
    ).toBe('true');
  });

  it('falha fechado ao ligar o funil publico em producao (BLK-EMAIL/BLK-BILLING)', () => {
    const production = {
      ...base,
      NODE_ENV: 'production' as const,
      MFA_ENCRYPTION_KEY: 'c'.repeat(64),
    };
    // Em producao a variavel nem valida: o processo recusa o boot, entao nao
    // existe estado em que a rota publica de signup responda algo alem de 404.
    expect(() =>
      validateEnv({ ...production, SELF_SIGNUP_ENABLED: 'true' }),
    ).toThrow('funil publico nasce desligado');
    // Desligado (default) segue valido em producao.
    expect(validateEnv({ ...production }).SELF_SIGNUP_ENABLED).toBe('false');
  });
});

describe('PagSeguro webhook authenticity (PAY-PIX-PILOT-001)', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
    NODE_ENV: 'development',
  };

  it('nasce fail-closed: a validacao do callback e obrigatoria por padrao', () => {
    expect(validateEnv(base).PAGSEGURO_WEBHOOK_AUTHENTICITY).toBe('required');
  });

  it('permite desligar SO em sandbox e reprova o boot com off em producao', () => {
    expect(
      validateEnv({ ...base, PAGSEGURO_WEBHOOK_AUTHENTICITY: 'off' })
        .PAGSEGURO_WEBHOOK_AUTHENTICITY,
    ).toBe('off');
    expect(() =>
      validateEnv({
        ...base,
        PAGSEGURO_ENV: 'production',
        PAGSEGURO_WEBHOOK_AUTHENTICITY: 'off',
      }),
    ).toThrow('exclusivo de sandbox');
    expect(
      validateEnv({ ...base, PAGSEGURO_ENV: 'production' })
        .PAGSEGURO_WEBHOOK_AUTHENTICITY,
    ).toBe('required');
  });
});

/**
 * O VINCULO DO MERCADO PAGO PRECISA SABER PARA ONDE DEVOLVER O LOJISTA.
 *
 * Estas provas cobrem a fronteira que so o boot consegue defender: uma
 * configuracao pela metade que nao quebra nada visivel e estraga exatamente a
 * primeira coisa que o dono do restaurante faz no sistema.
 */
describe('Mercado Pago OAuth environment validation', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
  };

  const trio = {
    MERCADOPAGO_CLIENT_ID: 'client-id',
    MERCADOPAGO_CLIENT_SECRET: 'client-secret',
    MERCADOPAGO_REDIRECT_URI:
      'https://api.exemplo.test/api/payments/accounts/mercadopago/callback',
  };

  it('recusa o boot quando o OAuth existe e nao ha para onde voltar', () => {
    /*
     * Sem `FRONTEND_URL`, `frontendBase()` devolve string vazia e o callback
     * emite um `Location` RELATIVO. O navegador o resolve contra o host da
     * API, e o lojista que acabou de autorizar acesso a conta bancaria dele
     * cai num 404 em `api.<dominio>`.
     *
     * O vinculo em si teria funcionado — a credencial foi trocada e gravada
     * antes do redirect. So a tela some. E isso torna o defeito PIOR: ele nao
     * se parece com configuracao faltando, se parece com sistema quebrado.
     */
    expect(() =>
      validateEnv({ ...base, NODE_ENV: 'production', ...trio }),
    ).toThrow('FRONTEND_URL');
  });

  it('deixa o boot passar quando o destino de volta existe', () => {
    expect(
      validateEnv({
        ...base,
        NODE_ENV: 'production',
        MFA_ENCRYPTION_KEY: 'ab'.repeat(32),
        ...trio,
        FRONTEND_URL: 'https://painel.exemplo.test',
      }).FRONTEND_URL,
    ).toBe('https://painel.exemplo.test');
  });

  it('nao cobra FRONTEND_URL de quem nao declarou o OAuth', () => {
    // A exigencia e do VINCULO, nao do produto: uma instalacao sem Mercado
    // Pago nenhum nao pode deixar de subir por causa de uma tela que ela nao
    // tem.
    expect(() =>
      validateEnv({ ...base, NODE_ENV: 'development' }),
    ).not.toThrow();
  });

  it('continua exigindo o trio inteiro do OAuth', () => {
    // A regra que ja existia, fixada junto: meio OAuth autoriza no provedor e
    // nao grava a credencial.
    expect(() =>
      validateEnv({
        ...base,
        NODE_ENV: 'development',
        MERCADOPAGO_CLIENT_ID: 'client-id',
        FRONTEND_URL: 'https://painel.exemplo.test',
      }),
    ).toThrow('MERCADOPAGO_CLIENT_SECRET');
  });
});

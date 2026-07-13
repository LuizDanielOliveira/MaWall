import { z } from 'zod';

const optionalMfaEncryptionKey = z.preprocess(
  (value) => (value === '' ? undefined : value),
  z
    .string()
    .regex(
      /^[a-fA-F0-9]{64}$/,
      'MFA_ENCRYPTION_KEY deve conter exatamente 32 bytes em hexadecimal',
    )
    .optional(),
);

const optionalPositiveInteger = z.preprocess(
  (value) => (value === '' || value === undefined ? undefined : value),
  z.coerce.number().int().positive().optional(),
);

export const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().default(3333),
    DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(10),
    HEALTH_DATABASE_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(10_000)
      .default(2_000),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),

    REDIS_URL: z.string().optional(),
    REDIS_HOST: z.string().default('localhost'),
    REDIS_PORT: z.coerce.number().default(6379),
    BACKGROUND_JOBS_MODE: z
      .enum(['auto', 'queue', 'inline', 'off'])
      .default('auto'),
    BACKGROUND_JOBS_ROLE: z
      .enum(['auto', 'api', 'worker', 'all'])
      .default('auto'),
    BACKGROUND_JOBS_QUEUE_PREFIX: z
      .string()
      .regex(/^[a-zA-Z0-9_-]+$/)
      .default('restaurant-os'),
    BACKGROUND_JOBS_CONCURRENCY: z.coerce
      .number()
      .int()
      .min(1)
      .max(16)
      .default(1),
    BACKGROUND_JOBS_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
    BACKGROUND_JOBS_BACKOFF_MS: z.coerce
      .number()
      .int()
      .min(100)
      .max(60_000)
      .default(1_000),
    BACKGROUND_JOBS_LOCK_DURATION_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(120_000),
    BACKGROUND_JOBS_LEASE_TIMEOUT_MS: z.coerce
      .number()
      .int()
      .min(30_000)
      .max(15 * 60_000)
      .default(300_000),
    BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(5_000),
    BACKGROUND_JOBS_HEARTBEAT_TTL_MS: z.coerce
      .number()
      .int()
      .min(3_000)
      .max(5 * 60_000)
      .default(15_000),
    BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(1_000)
      .max(60_000)
      .default(5_000),
    BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS: z.coerce
      .number()
      .int()
      .min(3_000)
      .max(5 * 60_000)
      .default(15_000),
    BACKGROUND_JOBS_MAX_LAG_MULTIPLIER: z.coerce
      .number()
      .int()
      .min(2)
      .max(20)
      .default(3),
    BACKGROUND_JOBS_REDRIVE_ENABLED: z.enum(['true', 'false']).default('false'),
    PROJECTIONS_SCHEDULER_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    PROJECTIONS_SCHEDULER_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(250)
      .max(60_000)
      .default(2_000),
    DEADLINE_MONITOR_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    DEADLINE_MONITOR_INTERVAL_MS: z.coerce
      .number()
      .int()
      .min(500)
      .max(5 * 60_000)
      .default(5_000),
    REALTIME_REDIS_ADAPTER_ENABLED: z
      .enum(['auto', 'true', 'false'])
      .default('auto'),
    REALTIME_AUTH_REVALIDATE_MS: z.coerce
      .number()
      .min(5_000)
      .max(60_000)
      .default(30_000),

    OUTBOX_RELAY_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    OUTBOX_RELAY_INTERVAL_MS: z.coerce.number().int().positive().default(1000),
    ALERTS_ENGINE_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),

    KAFKA_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    KAFKA_CLIENT_ID: z.string().default('restaurant-os-api'),
    KAFKA_BROKERS: z.string().optional(),
    KAFKA_SSL: z.enum(['true', 'false']).default('false'),

    JWT_ACCESS_SECRET: z.string().min(10, 'JWT_ACCESS_SECRET muito curto'),
    JWT_REFRESH_SECRET: z.string().min(10, 'JWT_REFRESH_SECRET muito curto'),

    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    // Chave exclusiva para envelopes AES-256-GCM de segredos TOTP. Nunca use
    // JWT_ACCESS_SECRET aqui. Em desenvolvimento ausente, MFA falha fechado;
    // em produção a chave é obrigatória durante o bootstrap.
    MFA_ENCRYPTION_KEY: optionalMfaEncryptionKey,
    MFA_ENCRYPTION_KEY_VERSION: z.coerce.number().int().positive().default(1),
    MFA_ENCRYPTION_KEY_PREVIOUS: optionalMfaEncryptionKey,
    MFA_ENCRYPTION_KEY_PREVIOUS_VERSION: optionalPositiveInteger,
    MFA_ISSUER: z.string().min(1).max(64).default('MaWall Restaurant OS'),
    MFA_ENROLLMENT_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(300)
      .max(3600)
      .default(600),
    MFA_CHALLENGE_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(900)
      .default(300),
    MFA_STEP_UP_TTL_SECONDS: z.coerce
      .number()
      .int()
      .min(60)
      .max(900)
      .default(300),

    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    FRONTEND_URL: z.string().optional(),
    RAILWAY_PUBLIC_DOMAIN: z.string().optional(),
    TRUST_PROXY: z.string().optional(),
    HTTP_ACCESS_LOG_ENABLED: z.enum(['true', 'false']).default('true'),
    METRICS_ENABLED: z.enum(['true', 'false']).default('true'),
    METRICS_TOKEN: z
      .string()
      .refine(
        (value) => value.length === 0 || value.length >= 32,
        'METRICS_TOKEN muito curto',
      )
      .optional(),
    AUTH_COOKIE_SAME_SITE: z.enum(['lax', 'strict', 'none']).optional(),
    AUTH_COOKIE_PARTITIONED: z.enum(['true', 'false']).optional(),

    // Lista (separada por vírgula) de e-mails que podem provisionar novas contas
    // (tenants) pela área de plataforma. Vazio = ninguém é super-admin.
    SUPER_ADMIN_EMAILS: z.string().optional(),

    // CoreAI (Fase 6/parte 2): chave da Anthropic. Ausente = assistente roda no
    // modo determinístico (degradação graciosa). Modelo configurável.
    ANTHROPIC_API_KEY: z.string().optional(),
    ANTHROPIC_MODEL: z.string().default('claude-sonnet-4-6'),
    AUTOPILOT_ENABLED: z.enum(['true', 'false']).default('false'),

    // ROTAS & ENTREGAS. Provedores externos, todos OPCIONAIS (degradação graciosa):
    //  - MAPBOX_TOKEN: liga o ROTEAMENTO COM TRÂNSITO AO VIVO (Mapbox driving-traffic).
    //    Ausente → cai no OSRM (rua real, fluxo livre) e o app marca "ETA estimado".
    //    Token público grátis em mapbox.com; cole aqui e reinicie a API.
    //  - OSRM_URL / NOMINATIM_URL: sobrescrevem os serviços públicos (self-host).
    MAPBOX_TOKEN: z.string().optional(),
    OSRM_URL: z.string().url().optional(),
    NOMINATIM_URL: z.string().url().optional(),
  })
  .superRefine((env, ctx) => {
    if (env.NODE_ENV === 'production') {
      for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
        if (env[key].length < 32) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} deve ter pelo menos 32 caracteres em produção`,
          });
        }
      }

      if (!env.MFA_ENCRYPTION_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['MFA_ENCRYPTION_KEY'],
          message: 'MFA_ENCRYPTION_KEY é obrigatória em produção',
        });
      }

      if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['JWT_REFRESH_SECRET'],
          message:
            'JWT_ACCESS_SECRET e JWT_REFRESH_SECRET devem usar segredos distintos',
        });
      }
    }

    const hasPreviousKey = Boolean(env.MFA_ENCRYPTION_KEY_PREVIOUS);
    const hasPreviousVersion = Boolean(env.MFA_ENCRYPTION_KEY_PREVIOUS_VERSION);
    if (hasPreviousKey !== hasPreviousVersion) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY_PREVIOUS'],
        message:
          'MFA_ENCRYPTION_KEY_PREVIOUS e MFA_ENCRYPTION_KEY_PREVIOUS_VERSION devem ser definidos juntos',
      });
    }
    if (
      env.MFA_ENCRYPTION_KEY_PREVIOUS_VERSION === env.MFA_ENCRYPTION_KEY_VERSION
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY_PREVIOUS_VERSION'],
        message: 'A versão anterior deve ser diferente da versão atual',
      });
    }
    if (
      env.MFA_ENCRYPTION_KEY &&
      env.MFA_ENCRYPTION_KEY_PREVIOUS &&
      env.MFA_ENCRYPTION_KEY === env.MFA_ENCRYPTION_KEY_PREVIOUS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['MFA_ENCRYPTION_KEY_PREVIOUS'],
        message: 'A chave anterior deve ser diferente da chave atual',
      });
    }
    if (
      env.BACKGROUND_JOBS_HEARTBEAT_TTL_MS <=
      env.BACKGROUND_JOBS_HEARTBEAT_INTERVAL_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_HEARTBEAT_TTL_MS'],
        message: 'O TTL do heartbeat deve ser maior que seu intervalo',
      });
    }
    if (
      env.BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS <=
      env.BACKGROUND_JOBS_OBSERVABILITY_INTERVAL_MS
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['BACKGROUND_JOBS_SNAPSHOT_MAX_AGE_MS'],
        message: 'A idade maxima do snapshot deve ser maior que o polling',
      });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>) {
  const parsed = envSchema.safeParse(config);

  if (!parsed.success) {
    throw new Error(
      `Erro nas variáveis de ambiente:\n${JSON.stringify(
        parsed.error.format(),
        null,
        2,
      )}`,
    );
  }

  return parsed.data;
}

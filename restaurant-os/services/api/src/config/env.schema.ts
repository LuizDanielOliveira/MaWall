import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().default(3333),
    DATABASE_POOL_SIZE: z.coerce.number().int().positive().default(10),

    DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),

    REDIS_URL: z.string().optional(),
    REDIS_HOST: z.string().default('localhost'),
    REDIS_PORT: z.coerce.number().default(6379),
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

    KAFKA_ENABLED: z.enum(['auto', 'true', 'false']).default('auto'),
    KAFKA_CLIENT_ID: z.string().default('restaurant-os-api'),
    KAFKA_BROKERS: z.string().optional(),
    KAFKA_SSL: z.enum(['true', 'false']).default('false'),

    JWT_ACCESS_SECRET: z.string().min(10, 'JWT_ACCESS_SECRET muito curto'),
    JWT_REFRESH_SECRET: z.string().min(10, 'JWT_REFRESH_SECRET muito curto'),

    JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
    JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

    CORS_ORIGIN: z.string().default('http://localhost:5173'),
    FRONTEND_URL: z.string().optional(),
    RAILWAY_PUBLIC_DOMAIN: z.string().optional(),
    TRUST_PROXY: z.string().optional(),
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
    if (env.NODE_ENV !== 'production') return;

    for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
      if (env[key].length < 32) {
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: `${key} deve ter pelo menos 32 caracteres em produção`,
        });
      }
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

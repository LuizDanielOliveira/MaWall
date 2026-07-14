import { validateEnv } from '../config/env.schema';

const baseEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://test:test@localhost:5432/test',
  JWT_ACCESS_SECRET: 'test-access-secret',
  JWT_REFRESH_SECRET: 'test-refresh-secret',
};

describe('observability environment', () => {
  it('aplica defaults seguros e aceita token vazio fora de produção', () => {
    expect(validateEnv({ ...baseEnv, METRICS_TOKEN: '' })).toEqual(
      expect.objectContaining({
        HEALTH_DATABASE_TIMEOUT_MS: 2_000,
        HEALTH_OUTBOX_TIMEOUT_MS: 2_000,
        HTTP_ACCESS_LOG_ENABLED: 'true',
        METRICS_ENABLED: 'true',
        METRICS_TOKEN: '',
      }),
    );
  });

  it('rejeita token não vazio com menos de 32 caracteres', () => {
    expect(() =>
      validateEnv({ ...baseEnv, METRICS_TOKEN: 'segredo-curto' }),
    ).toThrow('METRICS_TOKEN muito curto');
  });

  it('limita o timeout de readiness para impedir probes presos', () => {
    expect(() =>
      validateEnv({ ...baseEnv, HEALTH_DATABASE_TIMEOUT_MS: 60_000 }),
    ).toThrow('HEALTH_DATABASE_TIMEOUT_MS');
    expect(() =>
      validateEnv({ ...baseEnv, HEALTH_OUTBOX_TIMEOUT_MS: 60_000 }),
    ).toThrow('HEALTH_OUTBOX_TIMEOUT_MS');
  });
});

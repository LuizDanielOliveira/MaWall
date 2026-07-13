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

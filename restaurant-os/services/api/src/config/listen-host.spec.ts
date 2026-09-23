import { resolveListenHost } from './listen-host';
import { validateEnv } from './env.schema';

describe('explicit process listen address', () => {
  const base = {
    DATABASE_URL: 'postgresql://user@localhost:5432/db',
    JWT_ACCESS_SECRET: 'a'.repeat(32),
    JWT_REFRESH_SECRET: 'b'.repeat(32),
  };

  it('preserves the public IPv4 default when omitted', () => {
    expect(resolveListenHost(undefined)).toBe('0.0.0.0');
    expect(validateEnv(base).LISTEN_HOST).toBe('0.0.0.0');
  });

  it.each(['127.0.0.1', '::1', '0.0.0.0', '::'])(
    'preserves the validated literal %s through the environment schema',
    (host) => {
      expect(resolveListenHost(host)).toBe(host);
      expect(validateEnv({ ...base, LISTEN_HOST: host }).LISTEN_HOST).toBe(
        host,
      );
    },
  );

  it.each([
    '',
    'localhost',
    'https://127.0.0.1',
    '127.0.0.1:3333',
    ' 127.0.0.1',
    '256.0.0.1',
  ])(
    'rejects malformed or ambiguous bind address %j instead of falling back',
    (host) => {
      expect(() => resolveListenHost(host)).toThrow('LISTEN_HOST');
      expect(() => validateEnv({ ...base, LISTEN_HOST: host })).toThrow(
        'LISTEN_HOST',
      );
    },
  );
});

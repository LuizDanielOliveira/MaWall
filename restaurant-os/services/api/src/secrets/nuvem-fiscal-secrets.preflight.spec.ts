import {
  NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR,
  NuvemFiscalSecretsPreflight,
} from './nuvem-fiscal-secrets.preflight';

function config(values: Record<string, string | undefined>) {
  return {
    get: jest.fn((name: string) => values[name]),
  };
}

describe('NuvemFiscalSecretsPreflight', () => {
  it('fails before serving production when an active fiscal connection has no master key', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'not-logged' });
    const preflight = new NuvemFiscalSecretsPreflight(
      config({ NODE_ENV: 'production' }) as never,
      { integrationConnection: { findFirst } } as never,
    );

    await expect(preflight.onApplicationBootstrap()).rejects.toThrow(
      NUVEM_FISCAL_SECRETS_PREFLIGHT_ERROR,
    );
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        provider: 'nuvem-fiscal',
        status: { in: ['ACTIVE', 'DEGRADED'] },
      },
      select: { id: true },
    });
  });

  it('does not require a key when production has no active Nuvem Fiscal connection', async () => {
    const findFirst = jest.fn().mockResolvedValue(null);
    const preflight = new NuvemFiscalSecretsPreflight(
      config({ NODE_ENV: 'production' }) as never,
      { integrationConnection: { findFirst } } as never,
    );

    await expect(preflight.onApplicationBootstrap()).resolves.toBeUndefined();
  });

  it('does not query active configuration outside production or with a configured key', async () => {
    const findFirst = jest.fn();
    const development = new NuvemFiscalSecretsPreflight(
      config({ NODE_ENV: 'development' }) as never,
      { integrationConnection: { findFirst } } as never,
    );
    const configured = new NuvemFiscalSecretsPreflight(
      config({
        NODE_ENV: 'production',
        SECRETS_MASTER_KEY: '11'.repeat(32),
      }) as never,
      { integrationConnection: { findFirst } } as never,
    );

    await development.onApplicationBootstrap();
    await configured.onApplicationBootstrap();
    expect(findFirst).not.toHaveBeenCalled();
  });
});

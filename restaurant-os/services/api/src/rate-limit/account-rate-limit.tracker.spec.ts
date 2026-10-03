import { createHash } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  accountRateLimitTracker,
  hashPublicStoreIp,
  resetIpHashSaltWarningForTests,
  resolvePublicStoreIpHashSalt,
} from './account-rate-limit.tracker';

function config(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

describe('resolvePublicStoreIpHashSalt (S-19)', () => {
  beforeEach(() => resetIpHashSaltWarningForTests());

  it('usa o sal proprio quando existe, sem avisar', () => {
    const warn = jest.fn();
    const salt = resolvePublicStoreIpHashSalt(
      config({ PUBLIC_STORE_IP_HASH_SALT: 'x'.repeat(40) }),
      { warn },
    );
    expect(salt).toBe('x'.repeat(40));
    expect(warn).not.toHaveBeenCalled();
  });

  it('sem o sal cai no keyring.current e avisa UMA vez por processo', () => {
    const warn = jest.fn<void, [message: unknown, ...rest: unknown[]]>();
    const cfg = config({
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-do-token',
      NODE_ENV: 'test',
    });
    expect(resolvePublicStoreIpHashSalt(cfg, { warn })).toBe(
      'segredo-do-token',
    );
    expect(resolvePublicStoreIpHashSalt(cfg, { warn })).toBe(
      'segredo-do-token',
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain(
      'PUBLIC_STORE_IP_HASH_SALT ausente',
    );
  });
});

describe('accountRateLimitTracker / hashPublicStoreIp', () => {
  it('e sha256 hex de sal:conta — determinista, e diferente por sal', () => {
    const a = accountRateLimitTracker('sal-1', 'conta');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(accountRateLimitTracker('sal-1', 'conta')).toBe(a);
    expect(accountRateLimitTracker('sal-2', 'conta')).not.toBe(a);
    expect(a).not.toContain('conta');
  });

  it('o hash de IP separa filiais: o mesmo visitante em duas lojas nao e correlacionavel', () => {
    const ip = '203.0.113.7';
    expect(hashPublicStoreIp('sal', 'filial-1', ip)).not.toBe(
      hashPublicStoreIp('sal', 'filial-2', ip),
    );
    expect(hashPublicStoreIp('sal', 'filial-1', ip)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('IPv6 por /64 (seg m10): dois enderecos temporarios da mesma linha dao o MESMO hash; IPv4 nao muda', () => {
    expect(
      hashPublicStoreIp('sal', 'filial-1', '2804:1b3:a:b:1111:2222:3333:4444'),
    ).toBe(hashPublicStoreIp('sal', 'filial-1', '2804:1b3:a:b::9'));
    expect(hashPublicStoreIp('sal', 'filial-1', '2804:1b3:a:b::9')).not.toBe(
      hashPublicStoreIp('sal', 'filial-1', '2804:1b3:a:c::9'),
    );
    // O hash do IPv4 e o MESMO de antes desta mudanca: sha256(sal:filial:ip).
    expect(hashPublicStoreIp('sal', 'filial-1', '203.0.113.7')).toBe(
      createHash('sha256').update('sal:filial-1:203.0.113.7').digest('hex'),
    );
  });
});

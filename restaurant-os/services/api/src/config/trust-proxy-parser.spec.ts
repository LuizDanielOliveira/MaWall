import {
  isValidProductionTrustProxy,
  isValidTrustProxy,
  parseTrustProxy,
} from './trust-proxy';

describe('strict trust proxy parser', () => {
  it('accepts bounded hop counts and explicit IP/CIDR allowlists', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(parseTrustProxy('2')).toBe(2);
    expect(parseTrustProxy('10.0.0.0/8, 100.64.0.0/10')).toEqual([
      '10.0.0.0/8',
      '100.64.0.0/10',
    ]);
    expect(parseTrustProxy('2001:db8::/32')).toEqual(['2001:db8::/32']);
  });

  it('keeps hop counts for dev/test but rejects them at the production boundary', () => {
    expect(parseTrustProxy('1')).toBe(1);
    expect(() => parseTrustProxy('1', { allowHopCount: false })).toThrow(
      'TRUST_PROXY_INVALID',
    );
    expect(isValidTrustProxy('1')).toBe(true);
    expect(isValidProductionTrustProxy('1')).toBe(false);
    expect(isValidProductionTrustProxy('192.0.2.0/24')).toBe(true);
  });

  it.each([
    'true',
    '0',
    '-1',
    '11',
    'loopback',
    '0.0.0.0/0',
    '::/0',
    '10.0.0.0/99',
    '*',
  ])('rejects broad or malformed trust proxy value %s', (value) => {
    expect(() => parseTrustProxy(value)).toThrow('TRUST_PROXY_INVALID');
    expect(isValidTrustProxy(value)).toBe(false);
  });
});

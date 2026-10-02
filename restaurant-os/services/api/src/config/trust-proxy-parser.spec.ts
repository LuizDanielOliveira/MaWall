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
    expect(isValidProductionTrustProxy('10.0.0.0/8')).toBe(true);
  });

  /*
   * Achado m2 da revisao de seguranca da onda R0 (02/10/2026): em producao,
   * cada entrada precisa caber INTEIRA em espaco nao roteavel. Antes, um CIDR
   * publico largo passava — e `0.0.0.0/1,128.0.0.0/1` e confiar em todos.
   */
  it.each([
    '127.0.0.1/32',
    '127.0.0.1',
    '10.0.0.0/8',
    '10.20.0.0/16',
    '172.16.0.0/12',
    '192.168.1.0/24',
    '100.64.0.0/10',
    '100.100.0.0/16',
    '169.254.0.0/16',
    '::1',
    'fc00::/7',
    'fd12:3456::/48',
    'fe80::/10',
    '100.64.0.0/10, fd00::/8',
  ])('producao aceita o proxy em espaco nao roteavel: %s', (value) => {
    expect(isValidProductionTrustProxy(value)).toBe(true);
  });

  it.each([
    '100.0.0.0/8',
    '0.0.0.0/1,128.0.0.0/1',
    '::/1,8000::/1',
    '100.64.0.0/9',
    '100.0.0.0/10',
    '192.0.2.0/24',
    '2001:db8::/32',
    '8.8.8.8',
    '10.0.0.0/7',
    'fc00::/6',
    '10.0.0.0/8,8.8.8.8',
    '::ffff:10.0.0.1',
  ])('producao recusa proxy fora do espaco nao roteavel: %s', (value) => {
    expect(isValidProductionTrustProxy(value)).toBe(false);
    // Fora de producao a lista continua valida (o dev escolhe a topologia).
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

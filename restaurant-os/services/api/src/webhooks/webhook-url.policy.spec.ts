import {
  isPrivateOrReservedAddress,
  parseWebhookUrl,
  resolveWebhookTarget,
} from './webhook-url.policy';

describe('webhook URL policy', () => {
  it.each([
    '127.0.0.1',
    '10.0.0.1',
    '172.16.4.2',
    '192.168.1.2',
    '169.254.169.254',
    '::1',
    '::ffff:7f00:1',
    '::ffff:127.0.0.1',
    '64:ff9b::7f00:1',
    'fd00::1',
    'fe80::1',
    'ff02::1',
    '2001:db8::1',
    '2002:7f00:1::',
    '3fff::1',
  ])('bloqueia rede privada ou reservada %s', (address) => {
    expect(isPrivateOrReservedAddress(address)).toBe(true);
  });

  it('aceita IPv4 e IPv6 globais roteáveis', () => {
    expect(isPrivateOrReservedAddress('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedAddress('2606:4700:4700::1111')).toBe(false);
  });

  it('exige https sem credencial, fragmento ou porta arbitrária', () => {
    expect(() => parseWebhookUrl('http://example.com/hook')).toThrow();
    expect(() =>
      parseWebhookUrl('https://user:pass@example.com/hook'),
    ).toThrow();
    expect(() =>
      parseWebhookUrl('https://example.com/hook?token=secret'),
    ).toThrow();
    expect(() => parseWebhookUrl('https://example.com:8443/hook')).toThrow();
    expect(() => parseWebhookUrl('https://[::ffff:127.0.0.1]/hook')).toThrow();
    expect(parseWebhookUrl('https://example.com/hook').hostname).toBe(
      'example.com',
    );
  });

  it('falha se qualquer resposta DNS alcançar rede privada', async () => {
    const resolver = jest.fn().mockResolvedValue([
      { address: '203.0.113.10', family: 4 },
      { address: '10.0.0.2', family: 4 },
    ]);
    await expect(
      resolveWebhookTarget('https://hooks.example.com/events', resolver),
    ).rejects.toThrow();
  });

  it('fixa um alvo público validado', async () => {
    const resolver = jest
      .fn()
      .mockResolvedValue([{ address: '8.8.8.8', family: 4 }]);
    await expect(
      resolveWebhookTarget('https://hooks.example.com/events', resolver),
    ).resolves.toMatchObject({ address: '8.8.8.8', family: 4 });
  });
});

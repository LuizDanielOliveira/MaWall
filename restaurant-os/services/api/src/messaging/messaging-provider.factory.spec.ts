import type { ConfigService } from '@nestjs/config';
import type { SecretResolverService } from '../secrets/secret-resolver.service';
import { FakeMessenger } from './fake.messenger';
import {
  MessagingProviderCredentialsService,
  selectMessenger,
  storedChannelOf,
} from './messaging-provider.factory';
import { NoopMessenger } from './noop.messenger';
import type { WhatsAppMessenger } from './whatsapp.messenger';
import type { TwilioMessenger } from './twilio.messenger';

function config(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

describe('selectMessenger (CUSTOMER_OTP_CHANNEL)', () => {
  const fake = new FakeMessenger();
  const noop = new NoopMessenger();
  const whatsapp = { provider: 'whatsapp' } as unknown as WhatsAppMessenger;
  const sms = { provider: 'sms' } as unknown as TwilioMessenger;
  const adapters = { fake, noop, whatsapp, sms };

  it('fake → captura; whatsapp/sms → adapters explícitos; noop, ausente e lixo → noop', () => {
    expect(selectMessenger('fake', adapters)).toBe(fake);
    expect(selectMessenger('whatsapp', adapters)).toBe(whatsapp);
    expect(selectMessenger('noop', adapters)).toBe(noop);
    expect(selectMessenger('sms', adapters)).toBe(sms);
    expect(selectMessenger(undefined, adapters)).toBe(noop);
    expect(selectMessenger('telegram', adapters)).toBe(noop);
  });

  it('o noop FALHA ALTO em vez de fingir que enviou', async () => {
    await expect(noop.sendOtp()).rejects.toMatchObject({ status: 503 });
  });

  it('o fake captura a mensagem sem o sinal e permite roteirizar falha', async () => {
    const messenger = new FakeMessenger();
    const message = {
      toE164: '+5598988770142',
      code: '123456',
      networkName: 'Rede X',
      expiresInMinutes: 5,
      idempotencyKey: 'desafio-1',
      signal: AbortSignal.timeout(1_000),
    };
    await expect(messenger.sendOtp(message)).resolves.toEqual({
      provider: 'fake',
      providerMessageId: 'fake-1',
    });
    expect(messenger.sentMessages).toHaveLength(1);
    expect(messenger.sentMessages[0]).not.toHaveProperty('signal');
    expect(messenger.sentMessages[0]).toMatchObject({ code: '123456' });

    messenger.failNextWith(new Error('provedor caiu'));
    await expect(messenger.sendOtp(message)).rejects.toThrow('provedor caiu');
    messenger.reset();
    expect(messenger.sentMessages).toHaveLength(0);
  });
});

describe('storedChannelOf', () => {
  it('mapeia o canal para o vocabulario do CHECK de StoreCustomerOtp.channel', () => {
    expect(storedChannelOf('whatsapp')).toBe('WHATSAPP');
    expect(storedChannelOf('sms')).toBe('SMS');
    expect(storedChannelOf('fake')).toBe('FAKE');
    expect(storedChannelOf('noop')).toBe('NOOP');
  });
});

describe('MessagingProviderCredentialsService (fronteira do cofre)', () => {
  const resolve = jest.fn().mockResolvedValue('token-em-memoria');
  const secrets = { resolve } as unknown as SecretResolverService;

  beforeEach(() => resolve.mockClear());

  it('resolve uma ref sealed:/scoped: pelo cofre e nunca devolve a ref cru', async () => {
    const service = new MessagingProviderCredentialsService(
      config({ MESSAGING_PROVIDER_SECRET_REF: 'sealed:v1:abc' }),
      secrets,
    );
    expect(service.hasConfiguredSecret()).toBe(true);
    await expect(service.resolveProviderSecret()).resolves.toBe(
      'token-em-memoria',
    );
    expect(resolve).toHaveBeenCalledWith('sealed:v1:abc', undefined);
  });

  it('recusa ref ausente, ref env: e segredo cru — sem tocar o cofre', async () => {
    for (const ref of [undefined, 'env:ROS_WHATSAPP_TOKEN', 'EAAB-token-cru']) {
      const service = new MessagingProviderCredentialsService(
        config(ref ? { MESSAGING_PROVIDER_SECRET_REF: ref } : {}),
        secrets,
      );
      await expect(service.resolveProviderSecret()).rejects.toMatchObject({
        status: 503,
      });
    }
    expect(resolve).not.toHaveBeenCalled();
  });
});

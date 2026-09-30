import type { ConfigService } from '@nestjs/config';
import type { MessagingProviderCredentialsService } from './messaging-provider.factory';
import type { OutboundOtpMessage } from './messaging.port';
import {
  buildAuthenticationTemplateBody,
  WHATSAPP_ENV,
  WhatsAppMessenger,
  type WhatsAppTransportRequest,
  type WhatsAppTransportResponse,
} from './whatsapp.messenger';

/**
 * SEM REDE: o transporte e um duble que guarda a requisicao e devolve a
 * resposta roteirizada. O que se prova aqui e o CONTRATO com a Meta Cloud API
 * (URL, header, corpo do template) e as duas falhas (transporte caiu, Meta
 * recusou) — nunca uma chamada de verdade.
 */
function config(values: Record<string, string>): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) =>
      key in values ? values[key] : fallback,
    ),
  } as unknown as ConfigService;
}

const credentials = {
  resolveProviderSecret: jest
    .fn()
    .mockResolvedValue('EAAB-token-so-em-memoria'),
} as unknown as MessagingProviderCredentialsService;

const message: OutboundOtpMessage = {
  toE164: '+5598988770142',
  code: '048213',
  networkName: 'Rede Sabor',
  expiresInMinutes: 5,
  idempotencyKey: 'desafio-1',
  signal: AbortSignal.timeout(5_000),
};

const fullConfig = config({
  [WHATSAPP_ENV.phoneNumberId]: '1234567890',
  [WHATSAPP_ENV.template]: 'codigo_login',
});

describe('WhatsAppMessenger (Meta Cloud API, transporte falso)', () => {
  it('monta POST /{graph}/{phoneNumberId}/messages com Bearer do cofre e o template de autenticacao', async () => {
    const seen: WhatsAppTransportRequest[] = [];
    const transport = jest.fn((request: WhatsAppTransportRequest) => {
      seen.push(request);
      return Promise.resolve({
        status: 200,
        body: JSON.stringify({ messages: [{ id: 'wamid.ABC' }] }),
      });
    });
    const messenger = new WhatsAppMessenger(fullConfig, credentials, transport);

    await expect(messenger.sendOtp(message)).resolves.toEqual({
      provider: 'whatsapp',
      providerMessageId: 'wamid.ABC',
    });
    expect(seen).toHaveLength(1);
    expect(seen[0].url).toBe(
      'https://graph.facebook.com/v20.0/1234567890/messages',
    );
    expect(seen[0].headers.authorization).toBe(
      'Bearer EAAB-token-so-em-memoria',
    );
    expect(seen[0].signal).toBe(message.signal);
    const body = JSON.parse(seen[0].body) as ReturnType<
      typeof buildAuthenticationTemplateBody
    >;
    expect(body).toEqual(
      buildAuthenticationTemplateBody({
        toE164: '+5598988770142',
        template: 'codigo_login',
        language: 'pt_BR',
        code: '048213',
      }),
    );
    // O contrato, explicitamente: destino sem `+`, e o codigo nos DOIS
    // parametros (corpo e botao de copiar). Nada mais: nem nome, nem endereco.
    expect(body.to).toBe('5598988770142');
    expect(body.template.components).toHaveLength(2);
    expect(seen[0].body).not.toContain('Rede Sabor');
  });

  it('honra a versao da Graph API e o idioma do template quando configurados', async () => {
    const transport = jest
      .fn<Promise<WhatsAppTransportResponse>, [WhatsAppTransportRequest]>()
      .mockResolvedValue({ status: 200, body: '{}' });
    const messenger = new WhatsAppMessenger(
      config({
        [WHATSAPP_ENV.phoneNumberId]: '99',
        [WHATSAPP_ENV.template]: 'otp',
        [WHATSAPP_ENV.graphVersion]: 'v21.0',
        [WHATSAPP_ENV.templateLanguage]: 'pt_PT',
      }),
      credentials,
      transport,
    );
    await expect(messenger.sendOtp(message)).resolves.toEqual({
      provider: 'whatsapp',
      providerMessageId: null,
    });
    const request = transport.mock.calls[0][0];
    expect(request.url).toBe('https://graph.facebook.com/v21.0/99/messages');
    expect(JSON.parse(request.body)).toMatchObject({
      template: { language: { code: 'pt_PT' } },
    });
  });

  it('sem phoneNumberId ou template falha alto ANTES de pedir o segredo ao cofre', async () => {
    const resolve = jest.fn();
    const transport = jest.fn();
    const messenger = new WhatsAppMessenger(
      config({ [WHATSAPP_ENV.template]: 'otp' }),
      {
        resolveProviderSecret: resolve,
      } as unknown as MessagingProviderCredentialsService,
      transport,
    );
    await expect(messenger.sendOtp(message)).rejects.toMatchObject({
      status: 503,
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it('transporte caiu → 503; Meta recusou (4xx/5xx) → 503, sem logar o corpo', async () => {
    const caiu = new WhatsAppMessenger(
      fullConfig,
      credentials,
      jest.fn().mockRejectedValue(new Error('ECONNRESET')),
    );
    await expect(caiu.sendOtp(message)).rejects.toMatchObject({ status: 503 });

    const recusou = new WhatsAppMessenger(
      fullConfig,
      credentials,
      jest.fn().mockResolvedValue({
        status: 400,
        body: JSON.stringify({
          error: { message: 'to: +5598988770142 invalid' },
        }),
      }),
    );
    await expect(recusou.sendOtp(message)).rejects.toMatchObject({
      status: 503,
      message: expect.stringContaining('HTTP 400') as unknown,
    });
  });
});

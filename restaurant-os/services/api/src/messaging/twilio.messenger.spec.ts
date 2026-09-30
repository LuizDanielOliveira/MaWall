import type { ConfigService } from '@nestjs/config';
import { Logger } from '@nestjs/common';
import type { MessagingProviderCredentialsService } from './messaging-provider.factory';
import type { OutboundOtpMessage } from './messaging.port';
import { smsTransportConfigured } from '../config/release-capabilities';
import {
  TWILIO_ENV,
  TwilioMessenger,
  fetchTwilioTransport,
  type TwilioTransportRequest,
  type TwilioTransportResponse,
} from './twilio.messenger';

const accountSid = `AC${'a'.repeat(32)}`;
const apiKeySid = `SK${'b'.repeat(32)}`;
const serviceSid = `MG${'c'.repeat(32)}`;
const messageSid = `SM${'d'.repeat(32)}`;
const secret = 'test-only-exclusive-key-secret-32';
const configured = {
  [TWILIO_ENV.accountSid]: accountSid,
  [TWILIO_ENV.apiKeySid]: apiKeySid,
  [TWILIO_ENV.from]: '+15005550006',
};
function config(values: Record<string, string | undefined>): ConfigService {
  return {
    get: jest.fn((key: string) => values[key]),
  } as unknown as ConfigService;
}
const message = (): OutboundOtpMessage => ({
  toE164: '+5598988770142',
  code: '048213',
  networkName: 'Rede Sabor',
  expiresInMinutes: 5,
  idempotencyKey: 'challenge-test-only',
  signal: new AbortController().signal,
});
const accepted = {
  status: 201,
  body: JSON.stringify({ sid: messageSid, status: 'queued' }),
};
function setup(values: Record<string, string | undefined> = configured) {
  const resolve = jest.fn().mockResolvedValue(secret);
  const transport = jest
    .fn<Promise<TwilioTransportResponse>, [TwilioTransportRequest]>()
    .mockResolvedValue(accepted);
  const messenger = new TwilioMessenger(
    config(values),
    {
      resolveProviderSecret: resolve,
    } as unknown as MessagingProviderCredentialsService,
    transport,
  );
  return { messenger, resolve, transport };
}

describe('Twilio SMS — saída explícita com transporte falso, sem cobrança/rede', () => {
  afterEach(() => jest.restoreAllMocks());

  it('envia o OTP existente com API key do cofre, E.164 e formulário do Messages API', async () => {
    const { messenger, resolve, transport } = setup();
    const outbound = message();
    await expect(messenger.sendOtp(outbound)).resolves.toEqual({
      provider: 'sms',
      providerMessageId: messageSid,
    });
    const request = transport.mock.calls[0][0];
    expect(request.url).toBe(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
    );
    expect(request.headers.authorization).toBe(
      `Basic ${Buffer.from(`${apiKeySid}:${secret}`).toString('base64')}`,
    );
    expect(request.headers['content-type']).toBe(
      'application/x-www-form-urlencoded',
    );
    expect(request.signal).toBe(outbound.signal);
    const form = new URLSearchParams(request.body);
    expect(Object.fromEntries(form)).toEqual({
      To: outbound.toE164,
      From: configured[TWILIO_ENV.from],
      Body: '048213 e seu codigo para Rede Sabor. Valido por 5 minutos. Nao compartilhe.',
    });
    expect(resolve).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(request.body).not.toContain(outbound.idempotencyKey);
  });

  it('Messaging Service substitui From, sem selecionar destinatário/remetente implícito', async () => {
    const values = {
      ...configured,
      [TWILIO_ENV.from]: undefined,
      [TWILIO_ENV.serviceSid]: serviceSid,
    };
    const { messenger, transport } = setup(values);
    await messenger.sendOtp(message());
    const body = new URLSearchParams(transport.mock.calls[0][0].body);
    expect(body.get('MessagingServiceSid')).toBe(serviceSid);
    expect(body.has('From')).toBe(false);
    expect(smsTransportConfigured(values)).toBe(true);
  });

  it.each([
    [TWILIO_ENV.accountSid, undefined],
    [TWILIO_ENV.apiKeySid, undefined],
    [TWILIO_ENV.accountSid, 'ACbad/escape'],
    [TWILIO_ENV.apiKeySid, 'SKbad'],
    [TWILIO_ENV.from, undefined],
    [TWILIO_ENV.from, 'whatsapp:+5598988770142'],
    [TWILIO_ENV.serviceSid, serviceSid],
    [TWILIO_ENV.serviceSid, 'MGinvalid'],
  ])(
    'configuração incompleta %s=%s falha antes do cofre e mantém capability fechada',
    async (key, value) => {
      const values = { ...configured, [key as string]: value };
      const { messenger, resolve, transport } = setup(values);
      await expect(messenger.sendOtp(message())).rejects.toMatchObject({
        status: 503,
      });
      expect(smsTransportConfigured(values)).toBe(false);
      expect(resolve).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it.each([
    { toE164: '+15005550006' },
    { toE164: '+551188770142' },
    { code: 'abcd12' },
    { expiresInMinutes: 0 },
    { expiresInMinutes: 1.5 },
  ])(
    'não permite saída de uma mensagem fora do contrato: %p',
    async (invalid) => {
      const { messenger, resolve, transport } = setup();
      await expect(
        messenger.sendOtp({ ...message(), ...invalid }),
      ).rejects.toMatchObject({ status: 503 });
      expect(resolve).not.toHaveBeenCalled();
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it('texto curto contém só marca normalizada, código e validade; sem links/controles', async () => {
    const { messenger, transport } = setup();
    await messenger.sendOtp({
      ...message(),
      networkName: '\r\nPeixária 🐟 '.repeat(20),
    });
    const body = new URLSearchParams(transport.mock.calls[0][0].body).get(
      'Body',
    )!;
    expect(body).toContain('048213');
    expect(body.length).toBeLessThan(160);
    expect(body).not.toMatch(/[\r\n]|https:|🐟|á/);
  });

  it.each([
    { status: 400, body: 'destino +5598988770142 segredo corpo 048213' },
    { status: 429, body: 'rate limit' },
    { status: 500, body: 'erro' },
    { status: 201, body: '{}' },
    {
      status: 201,
      body: JSON.stringify({ sid: messageSid, status: 'failed' }),
    },
    { status: 201, body: '{malformed' },
  ])(
    'falha/aceite inválido não causa retry nem vaza conteúdo: HTTP $status',
    async (response) => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const { messenger, transport } = setup();
      transport.mockResolvedValue(response);
      await expect(messenger.sendOtp(message())).rejects.toMatchObject({
        status: 503,
      });
      expect(transport).toHaveBeenCalledTimes(1);
      const logged = JSON.stringify(warn.mock.calls);
      expect(logged).not.toContain('+5598988770142');
      expect(logged).not.toContain('048213');
      expect(logged).not.toContain(secret);
      expect(logged).not.toContain(response.body);
    },
  );

  it('timeout com aceite possivelmente ocorrido não reenvia e não registra exceção sensível', async () => {
    const warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const { messenger, transport } = setup();
    transport.mockRejectedValue(new Error(`timeout ${secret} 048213`));
    await expect(messenger.sendOtp(message())).rejects.toMatchObject({
      status: 503,
    });
    expect(transport).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret);
  });

  it('cancelamento anterior ao envio não resolve credencial nem envia', async () => {
    const { messenger, resolve, transport } = setup();
    const controller = new AbortController();
    controller.abort();
    await expect(
      messenger.sendOtp({ ...message(), signal: controller.signal }),
    ).rejects.toBeDefined();
    expect(resolve).not.toHaveBeenCalled();
    expect(transport).not.toHaveBeenCalled();
  });

  it.each([
    ...Array.from({ length: 32 }, (_, index) => index),
    127,
    160,
    0xfeff,
  ])(
    'recusa controle/espaco U+%i na credencial antes do transporte',
    async (code) => {
      const { messenger, resolve, transport } = setup();
      resolve.mockResolvedValue(`${secret}${String.fromCharCode(code)}`);
      await expect(messenger.sendOtp(message())).rejects.toMatchObject({
        status: 503,
      });
      expect(transport).not.toHaveBeenCalled();
    },
  );

  it('cancelamento enquanto o cofre aguarda não deixa uma saída tardia', async () => {
    const { messenger, resolve, transport } = setup();
    const controller = new AbortController();
    let release!: (value: string) => void;
    resolve.mockReturnValue(
      new Promise<string>((accept) => {
        release = accept;
      }),
    );
    const result = messenger.sendOtp({
      ...message(),
      signal: controller.signal,
    });
    controller.abort();
    release(secret);
    await expect(result).rejects.toBeDefined();
    expect(transport).not.toHaveBeenCalled();
  });

  it.each(['accepted', 'queued', 'sending', 'sent', 'delivered'])(
    'aceite %s retorna receipt, sem alegar prova de entrega no aparelho',
    async (status) => {
      const { messenger, transport } = setup();
      transport.mockResolvedValue({
        status: 201,
        body: JSON.stringify({ sid: messageSid, status }),
      });
      await expect(messenger.sendOtp(message())).resolves.toEqual({
        provider: 'sms',
        providerMessageId: messageSid,
      });
    },
  );

  it.each(['failed', 'undelivered', 'canceled', 'unknown', undefined])(
    'estado %s não comprova aceite e não é sucesso',
    async (status) => {
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const { messenger, transport } = setup();
      transport.mockResolvedValue({
        status: 201,
        body: JSON.stringify({ sid: messageSid, status }),
      });
      await expect(messenger.sendOtp(message())).rejects.toMatchObject({
        status: 503,
      });
      expect(transport).toHaveBeenCalledTimes(1);
    },
  );

  it('transporte nativo preserva AbortSignal e recusa redirecionar a credencial', async () => {
    const native = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      status: 201,
      text: () => Promise.resolve(accepted.body),
    } as Response);
    const request: TwilioTransportRequest = {
      url: `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      headers: { authorization: 'Basic test-only' },
      body: 'To=test',
      signal: message().signal,
    };
    await expect(fetchTwilioTransport(request)).resolves.toEqual(accepted);
    expect(native).toHaveBeenCalledWith(
      request.url,
      expect.objectContaining({
        method: 'POST',
        signal: request.signal,
        redirect: 'error',
        headers: request.headers,
      }),
    );
  });
});

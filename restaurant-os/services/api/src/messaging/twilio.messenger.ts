import {
  Inject,
  Injectable,
  Logger,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MessagingProviderCredentialsService } from './messaging-provider.factory';
import type {
  MessengerPort,
  MessageSendReceipt,
  OutboundOtpMessage,
} from './messaging.port';

export const TWILIO_TRANSPORT = Symbol('TWILIO_TRANSPORT');
export type TwilioTransportRequest = {
  url: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
};
export type TwilioTransportResponse = { status: number; body: string };
export type TwilioTransport = (
  request: TwilioTransportRequest,
) => Promise<TwilioTransportResponse>;

export const TWILIO_ENV = {
  accountSid: 'MESSAGING_TWILIO_ACCOUNT_SID',
  apiKeySid: 'MESSAGING_TWILIO_API_KEY_SID',
  from: 'MESSAGING_TWILIO_FROM',
  serviceSid: 'MESSAGING_TWILIO_MESSAGING_SERVICE_SID',
} as const;

export const fetchTwilioTransport: TwilioTransport = async (request) => {
  const response = await fetch(request.url, {
    method: 'POST',
    headers: request.headers,
    body: request.body,
    signal: request.signal,
    // A credencial nunca pode seguir um redirecionamento do provedor.
    redirect: 'error',
  });
  return { status: response.status, body: await response.text() };
};

/**
 * Twilio Programmable Messaging entrega o OTP que a loja já gera e valida.
 * Não usa Verify, não muda HMAC/TTL/consumo e não promete entrega pelo simples
 * aceite HTTP. API key secret vem apenas do cofre; SID/remetente não são segredo.
 * Não há retry automático: Messages.create não oferece dedupe pelo challengeId.
 */
@Injectable()
export class TwilioMessenger implements MessengerPort {
  readonly provider = 'sms' as const;
  private readonly logger = new Logger(TwilioMessenger.name);
  private readonly transport: TwilioTransport;

  constructor(
    private readonly config: ConfigService,
    private readonly credentials: MessagingProviderCredentialsService,
    @Optional() @Inject(TWILIO_TRANSPORT) transport?: TwilioTransport,
  ) {
    this.transport = transport ?? fetchTwilioTransport;
  }

  async sendOtp(message: OutboundOtpMessage): Promise<MessageSendReceipt> {
    const read = (key: string) => {
      const value = this.config.get<string>(key);
      return typeof value === 'string' ? value.trim() : '';
    };
    const accountSid = read(TWILIO_ENV.accountSid);
    const apiKeySid = read(TWILIO_ENV.apiKeySid);
    const from = read(TWILIO_ENV.from);
    const serviceSid = read(TWILIO_ENV.serviceSid);
    if (
      !/^AC[0-9a-fA-F]{32}$/.test(accountSid) ||
      !/^SK[0-9a-fA-F]{32}$/.test(apiKeySid) ||
      Boolean(from) === Boolean(serviceSid) ||
      (from !== '' && !/^\+[1-9]\d{7,14}$/.test(from)) ||
      (serviceSid !== '' && !/^MG[0-9a-fA-F]{32}$/.test(serviceSid))
    ) {
      throw new ServiceUnavailableException(
        'Configuração do canal SMS incompleta.',
      );
    }
    // O adapter também é fronteira de saída: não envia dado arbitrário quando
    // um teste ou futuro caller contorna a normalização do serviço de OTP.
    if (
      !/^\+55[1-9]\d9\d{8}$/.test(message.toE164) ||
      !/^\d{6}$/.test(message.code) ||
      !Number.isInteger(message.expiresInMinutes) ||
      message.expiresInMinutes < 1 ||
      message.expiresInMinutes > 60
    ) {
      throw new ServiceUnavailableException(
        'Mensagem de autenticação inválida.',
      );
    }
    message.signal.throwIfAborted();
    const secret = await this.credentials.resolveProviderSecret();
    message.signal.throwIfAborted();
    if (
      secret.length < 16 ||
      secret.length > 256 ||
      /\s/.test(secret) ||
      [...secret].some(
        (character) =>
          character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
      )
    ) {
      throw new ServiceUnavailableException(
        'Credencial do canal SMS inválida.',
      );
    }
    const form = new URLSearchParams({
      To: message.toE164,
      Body: smsOtpBody(message),
      ...(serviceSid ? { MessagingServiceSid: serviceSid } : { From: from }),
    });
    let response: TwilioTransportResponse;
    try {
      response = await this.transport({
        url: `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
        headers: {
          authorization: `Basic ${Buffer.from(`${apiKeySid}:${secret}`).toString('base64')}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
        signal: message.signal,
      });
    } catch {
      // Exceções/corpos podem conter telefone, código ou Basic auth: não logar.
      this.logger.warn({ event: 'customer_otp_sms_transport_failed' });
      throw new ServiceUnavailableException('Provedor de SMS indisponível.');
    }
    const receipt = smsReceipt(response);
    if (receipt === null) {
      this.logger.warn({
        event: 'customer_otp_sms_rejected',
        status: response.status,
      });
      throw new ServiceUnavailableException(
        'Provedor de SMS não confirmou o aceite.',
      );
    }
    return { provider: this.provider, providerMessageId: receipt };
  }
}

function smsOtpBody(message: OutboundOtpMessage): string {
  const brand =
    message.networkName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9 ]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 40)
      .trim() || 'loja';
  return `${message.code} e seu codigo para ${brand}. Valido por ${message.expiresInMinutes} minutos. Nao compartilhe.`;
}

function smsReceipt(response: TwilioTransportResponse): string | null {
  if (response.status < 200 || response.status >= 300) return null;
  try {
    const value = JSON.parse(response.body) as {
      sid?: unknown;
      status?: unknown;
    };
    return typeof value.sid === 'string' &&
      /^SM[0-9a-fA-F]{32}$/.test(value.sid) &&
      ['accepted', 'queued', 'sending', 'sent', 'delivered'].includes(
        String(value.status),
      )
      ? value.sid
      : null;
  } catch {
    return null;
  }
}

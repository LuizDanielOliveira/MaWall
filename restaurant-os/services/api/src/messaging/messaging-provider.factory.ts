import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SecretResolverService,
  type SecretScope,
} from '../secrets/secret-resolver.service';
import type { FakeMessenger } from './fake.messenger';
import type { MessagingChannel, MessengerPort } from './messaging.port';
import type { NoopMessenger } from './noop.messenger';
import type { WhatsAppMessenger } from './whatsapp.messenger';
import type { TwilioMessenger } from './twilio.messenger';

/**
 * Aceita SOMENTE referencia de cofre selada (`sealed:`/`scoped:`) — o mesmo
 * regex de `env.schema.ts` e de `MAIL_PROVIDER_SECRET_REF`. Ref `env:` e
 * recusada de proposito: credencial de provedor de mensagem em variavel de
 * ambiente legivel e exatamente o que o plano (§2.10, "vault ref ... never
 * env") proibe.
 */
const MESSAGING_SECRET_REF_PATTERN = /^(sealed|scoped):v\d+:/;

/**
 * Selecao do adapter por `CUSTOMER_OTP_CHANNEL`. `noop` e o default e falha
 * alto; `fake` captura em memoria e escreve o codigo no log (dev/teste);
 * `whatsapp` e o provedor REAL (Meta Cloud API) e so entra por opt-in explicito
 * — sempre atras do cofre. `sms` seleciona explicitamente Twilio, escolhido
 * pelo dono. Configuração incompleta falha alto; selecionar não ativa login
 * nem comprova entrega. Valor desconhecido cai no `noop`.
 */
export function selectMessenger(
  channel: string | undefined,
  adapters: {
    fake: FakeMessenger;
    noop: NoopMessenger;
    whatsapp: WhatsAppMessenger;
    sms: TwilioMessenger;
  },
): MessengerPort {
  if (channel === 'fake') return adapters.fake;
  if (channel === 'whatsapp') return adapters.whatsapp;
  if (channel === 'sms') return adapters.sms;
  return adapters.noop;
}

/** O canal como `StoreCustomerOtp.channel` grava (CHECK em maiusculas). */
export function storedChannelOf(
  channel: MessagingChannel,
): 'WHATSAPP' | 'SMS' | 'FAKE' | 'NOOP' {
  switch (channel) {
    case 'whatsapp':
      return 'WHATSAPP';
    case 'sms':
      return 'SMS';
    case 'fake':
      return 'FAKE';
    default:
      return 'NOOP';
  }
}

/**
 * Fronteira de credencial do provedor de mensagem (espelho de
 * `MailProviderCredentialsService`, MAIL-001 item 5).
 *
 * O adapter real NUNCA le segredo de env nem recebe plaintext por
 * configuracao: ele pede aqui, a referencia vem de
 * `MESSAGING_PROVIDER_SECRET_REF` e o plaintext so existe em memoria, resolvido
 * pelo `SecretResolverService` (modulo global `SecretsModule`).
 */
@Injectable()
export class MessagingProviderCredentialsService {
  constructor(
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
  ) {}

  hasConfiguredSecret(): boolean {
    return Boolean(this.config.get<string>('MESSAGING_PROVIDER_SECRET_REF'));
  }

  resolveProviderSecret(scope?: SecretScope): Promise<string> {
    const ref = this.config.get<string>('MESSAGING_PROVIDER_SECRET_REF');
    if (!ref) {
      return Promise.reject(
        new ServiceUnavailableException(
          'MESSAGING_PROVIDER_SECRET_REF nao configurada.',
        ),
      );
    }
    if (!MESSAGING_SECRET_REF_PATTERN.test(ref)) {
      // Mesmo com o regex do env.schema, revalida aqui: config de teste ou
      // override programatico nao passam pelo zod, e esta fronteira e a que
      // garante que segredo cru ou ref env: jamais viram credencial.
      return Promise.reject(
        new ServiceUnavailableException(
          'MESSAGING_PROVIDER_SECRET_REF deve ser uma referencia sealed:/scoped: do cofre, nunca segredo cru ou env:',
        ),
      );
    }
    return this.secrets.resolve(ref, scope);
  }
}

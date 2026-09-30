import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FakeMessenger } from './fake.messenger';
import {
  MessagingProviderCredentialsService,
  selectMessenger,
} from './messaging-provider.factory';
import { MESSAGING_PORT } from './messaging.port';
import { NoopMessenger } from './noop.messenger';
import { WhatsAppMessenger } from './whatsapp.messenger';

/**
 * Loja App v5 (B2) — modulo de mensagem curta para o cliente da loja,
 * DEFAULT-OFF como o `MailModule`.
 *
 * Com o default (`CUSTOMER_OTP_CHANNEL=noop`) nada sai do processo e a
 * capacidade `PUBLIC_CUSTOMER_LOGIN` nem resolve `true`. O provedor real
 * (`whatsapp`, Meta Cloud API) entra por opt-in explicito e sempre atras do
 * cofre; `sms` espera fornecedor (parede externa) e hoje cai no `noop`.
 *
 * `SecretResolverService` vem do `SecretsModule`, que e `@Global` — por isso
 * este modulo nao o importa.
 */
@Module({
  providers: [
    NoopMessenger,
    FakeMessenger,
    MessagingProviderCredentialsService,
    WhatsAppMessenger,
    {
      provide: MESSAGING_PORT,
      inject: [ConfigService, FakeMessenger, NoopMessenger, WhatsAppMessenger],
      useFactory: (
        config: ConfigService,
        fake: FakeMessenger,
        noop: NoopMessenger,
        whatsapp: WhatsAppMessenger,
      ) =>
        selectMessenger(config.get<string>('CUSTOMER_OTP_CHANNEL', 'noop'), {
          fake,
          noop,
          whatsapp,
        }),
    },
  ],
  exports: [MESSAGING_PORT, MessagingProviderCredentialsService, FakeMessenger],
})
export class MessagingModule {}

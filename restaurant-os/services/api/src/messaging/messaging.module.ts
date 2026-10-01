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
import { TwilioMessenger } from './twilio.messenger';
import { TwilioVerifyService } from './twilio-verify.service';

/**
 * Loja App v5 (B2) — modulo de mensagem curta para o cliente da loja,
 * DEFAULT-OFF como o `MailModule`.
 *
 * Com o default (`CUSTOMER_OTP_CHANNEL=noop`) nada sai do processo e a
 * capacidade `PUBLIC_CUSTOMER_LOGIN` nem resolve `true`. O provedor real
 * (`whatsapp`, Meta Cloud API) entra por opt-in explicito e sempre atras do
 * cofre; `sms` usa Twilio com chave exclusiva resolvida pelo mesmo cofre.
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
    TwilioMessenger,
    TwilioVerifyService,
    {
      provide: MESSAGING_PORT,
      inject: [
        ConfigService,
        FakeMessenger,
        NoopMessenger,
        WhatsAppMessenger,
        TwilioMessenger,
      ],
      useFactory: (
        config: ConfigService,
        fake: FakeMessenger,
        noop: NoopMessenger,
        whatsapp: WhatsAppMessenger,
        sms: TwilioMessenger,
      ) =>
        selectMessenger(config.get<string>('CUSTOMER_OTP_CHANNEL', 'noop'), {
          fake,
          noop,
          whatsapp,
          sms,
        }),
    },
  ],
  exports: [
    MESSAGING_PORT,
    MessagingProviderCredentialsService,
    FakeMessenger,
    TwilioVerifyService,
  ],
})
export class MessagingModule {}

import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { FakeMailerAdapter } from './fake.mailer';
import {
  MailProviderCredentialsService,
  selectMailer,
} from './mail-provider.factory';
import { MailSuppressionService } from './mail-suppression.service';
import { MailService } from './mail.service';
import { MAILER_PORT } from './mailer.port';
import { NoopMailer } from './noop.mailer';
import { ResendMailerAdapter } from './resend.mailer';

/**
 * MAIL-001 — modulo de e-mail transacional, DEFAULT-OFF.
 *
 * Existe um provedor real (`resend`), mas ele so entra por opt-in duplo: com
 * os defaults (MAIL_ENABLED=false, MAIL_PROVIDER=noop) o MailService registra
 * SKIPPED_DISABLED no journal e nada sai do processo. Os call-sites (convite
 * de owner, recuperacao de senha, cobranca, alerta critico) plugam no
 * MailService quando o envio for ligado — os fluxos manuais atuais
 * (actionUrl entregue pelo super-admin) continuam sendo o caminho oficial.
 */
@Module({
  providers: [
    NoopMailer,
    FakeMailerAdapter,
    MailProviderCredentialsService,
    ResendMailerAdapter,
    {
      provide: MAILER_PORT,
      inject: [
        ConfigService,
        FakeMailerAdapter,
        NoopMailer,
        ResendMailerAdapter,
      ],
      useFactory: (
        config: ConfigService,
        fake: FakeMailerAdapter,
        noop: NoopMailer,
        resend: ResendMailerAdapter,
      ) =>
        selectMailer(
          config.get<string>('MAIL_PROVIDER', 'noop'),
          fake,
          noop,
          resend,
        ),
    },
    MailSuppressionService,
    MailService,
  ],
  exports: [
    MailService,
    MailSuppressionService,
    MailProviderCredentialsService,
  ],
})
export class MailModule {}

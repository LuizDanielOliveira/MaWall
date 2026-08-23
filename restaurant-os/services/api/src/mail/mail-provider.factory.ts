import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  SecretResolverService,
  type SecretScope,
} from '../secrets/secret-resolver.service';
import type { FakeMailerAdapter } from './fake.mailer';
import type { MailerPort } from './mailer.port';
import type { NoopMailer } from './noop.mailer';
import type { ResendMailerAdapter } from './resend.mailer';

/**
 * Selecao do adapter por MAIL_PROVIDER. `noop` e o default e falha alto;
 * `fake` captura em memoria (dev/teste); `resend` e o provedor REAL e so entra
 * por opt-in explicito — e sempre atras do cofre, nunca de env crua. Qualquer
 * valor desconhecido cai no noop (falha alto) em vez de escolher um transporte
 * por acidente.
 */
export function selectMailer(
  provider: string | undefined,
  fake: FakeMailerAdapter,
  noop: NoopMailer,
  resend: ResendMailerAdapter,
): MailerPort {
  if (provider === 'fake') return fake;
  if (provider === 'resend') return resend;
  return noop;
}

/**
 * Aceita SOMENTE referencia de cofre selada (sealed:/scoped:). Rejeita de
 * proposito refs `env:`: o SecretResolverService ate sabe resolver env
 * allow-listada, mas credencial de provedor de e-mail em variavel de ambiente
 * legivel e exatamente o que MAIL-001 proibe.
 */
const MAIL_SECRET_REF_PATTERN = /^(sealed|scoped):v\d+:/;

/**
 * Fronteira de credencial do provedor de e-mail (MAIL-001, item 5).
 *
 * O adapter real (quando existir) NUNCA le segredo de env nem recebe plaintext
 * por configuracao: ele pede aqui, a referencia vem de MAIL_PROVIDER_SECRET_REF
 * e o plaintext so existe em memoria, resolvido pelo SecretResolverService.
 */
@Injectable()
export class MailProviderCredentialsService {
  constructor(
    private readonly config: ConfigService,
    private readonly secrets: SecretResolverService,
  ) {}

  hasConfiguredSecret(): boolean {
    return Boolean(this.config.get<string>('MAIL_PROVIDER_SECRET_REF'));
  }

  resolveProviderSecret(scope?: SecretScope): Promise<string> {
    const ref = this.config.get<string>('MAIL_PROVIDER_SECRET_REF');
    if (!ref) {
      return Promise.reject(
        new ServiceUnavailableException(
          'MAIL_PROVIDER_SECRET_REF nao configurada.',
        ),
      );
    }
    if (!MAIL_SECRET_REF_PATTERN.test(ref)) {
      // Mesmo com o regex do env.schema, revalida aqui: config de teste ou
      // override programatico nao passam pelo zod, e esta fronteira e a que
      // garante que segredo cru ou ref env: jamais viram credencial de e-mail.
      return Promise.reject(
        new ServiceUnavailableException(
          'MAIL_PROVIDER_SECRET_REF deve ser uma referencia sealed:/scoped: do cofre, nunca segredo cru ou env:',
        ),
      );
    }
    return this.secrets.resolve(ref, scope);
  }
}

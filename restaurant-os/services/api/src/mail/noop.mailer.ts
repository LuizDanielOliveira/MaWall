import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { MailerPort, MailSendReceipt } from './mailer.port';

/**
 * Adapter padrao enquanto BLK-EMAIL-001 (provedor real) nao destrava.
 *
 * Nao entrega nada e FALHA ALTO de proposito: com MAIL_ENABLED=false (default)
 * ele nunca chega a ser chamado; se alguem ligar o envio sem configurar um
 * provedor, o erro aparece no journal como FAILED em vez de sumir num
 * "sucesso" silencioso que faria o operador acreditar que o convite saiu.
 */
@Injectable()
export class NoopMailer implements MailerPort {
  readonly provider = 'noop';

  send(): Promise<MailSendReceipt> {
    return Promise.reject(
      new ServiceUnavailableException(
        'Nenhum provedor de e-mail configurado (MAIL_PROVIDER=noop); entrega indisponivel.',
      ),
    );
  }
}

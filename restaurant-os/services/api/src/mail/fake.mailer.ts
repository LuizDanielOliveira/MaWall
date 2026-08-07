import { Injectable } from '@nestjs/common';
import type { MailerPort, MailSendReceipt, OutboundMail } from './mailer.port';

/**
 * Adapter de captura para dev e testes (MAIL_PROVIDER=fake).
 *
 * Guarda as mensagens em memoria e permite roteirizar falhas para provar o
 * caminho FAILED/retry sem tocar rede. Nunca deve ser habilitado em producao —
 * o superRefine do env.schema bloqueia MAIL_ENABLED=true la de qualquer forma.
 */
@Injectable()
export class FakeMailerAdapter implements MailerPort {
  readonly provider = 'fake';

  private readonly captured: OutboundMail[] = [];
  private scriptedFailures: Error[] = [];
  private sequence = 0;

  send(message: OutboundMail): Promise<MailSendReceipt> {
    const failure = this.scriptedFailures.shift();
    if (failure) return Promise.reject(failure);
    this.captured.push({ ...message });
    this.sequence += 1;
    return Promise.resolve({
      provider: this.provider,
      providerMessageId: `fake-${this.sequence}`,
    });
  }

  get sentMessages(): readonly OutboundMail[] {
    return this.captured;
  }

  failNextWith(error: Error) {
    this.scriptedFailures.push(error);
  }

  reset() {
    this.captured.length = 0;
    this.scriptedFailures = [];
    this.sequence = 0;
  }
}

import { Injectable, Logger } from '@nestjs/common';
import type {
  MessengerPort,
  MessageSendReceipt,
  OutboundOtpMessage,
} from './messaging.port';

/**
 * Adapter de captura para desenvolvimento e teste (`CUSTOMER_OTP_CHANNEL=fake`).
 *
 * ELE ESCREVE O CODIGO NO LOG, de proposito e so aqui: e assim que quem
 * desenvolve a tela de login le o codigo sem ter um provedor de WhatsApp.
 * Producao nunca chega a esta classe — o `superRefine` de `env.schema.ts`
 * recusa `fake` com `NODE_ENV=production` antes de o processo subir, e a
 * capacidade `PUBLIC_CUSTOMER_LOGIN` resolve `false` com este canal em
 * QUALQUER ambiente (regra da Wave 1a): o `fake` serve o spec e o `pnpm dev`
 * com a capacidade injetada, nunca uma loja de verdade.
 *
 * Guarda as mensagens em memoria e permite roteirizar falhas para provar o
 * caminho "provedor caiu → 202 sem envio" sem tocar rede.
 */
@Injectable()
export class FakeMessenger implements MessengerPort {
  readonly provider = 'fake' as const;
  private readonly logger = new Logger(FakeMessenger.name);

  private readonly captured: Omit<OutboundOtpMessage, 'signal'>[] = [];
  private scriptedFailures: Error[] = [];
  private sequence = 0;

  sendOtp(message: OutboundOtpMessage): Promise<MessageSendReceipt> {
    const failure = this.scriptedFailures.shift();
    if (failure) return Promise.reject(failure);
    // Copia rasa SEM o `signal` (o AbortSignal nao e dado da mensagem).
    const semSinal: Omit<OutboundOtpMessage, 'signal'> &
      Partial<Pick<OutboundOtpMessage, 'signal'>> = { ...message };
    delete semSinal.signal;
    this.captured.push(semSinal);
    this.sequence += 1;
    // O telefone NAO vai para o log: mesmo em desenvolvimento, e dado pessoal
    // de alguem. O codigo sozinho nao abre nada sem o `challengeId`.
    this.logger.log(
      JSON.stringify({
        event: 'customer_otp_fake_delivery',
        code: message.code,
        challengeId: message.idempotencyKey,
        networkName: message.networkName,
      }),
    );
    return Promise.resolve({
      provider: this.provider,
      providerMessageId: `fake-${this.sequence}`,
    });
  }

  get sentMessages(): readonly Omit<OutboundOtpMessage, 'signal'>[] {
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

import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { MessengerPort, MessageSendReceipt } from './messaging.port';

/**
 * Adapter padrao enquanto nenhum provedor de mensagem esta contratado
 * (BLK-META-001 — Meta Cloud API / BSP de WhatsApp; SMS sem fornecedor).
 *
 * Nao entrega nada e FALHA ALTO de proposito, como o `NoopMailer`: com o canal
 * `noop` a capacidade `PUBLIC_CUSTOMER_LOGIN` resolve `false` e esta classe
 * nunca e chamada. Se um dia alguem ligar o login com o canal ainda em `noop`
 * (por exemplo, injetando a capacidade num teste), a recusa aparece como
 * excecao — que `StoreCustomerOtpService` transforma num 202 SEM ENVIO e numa
 * linha de metrica —, em vez de sumir num "sucesso" silencioso que faria a
 * tela mandar o cliente esperar um codigo que nao existe.
 */
@Injectable()
export class NoopMessenger implements MessengerPort {
  readonly provider = 'noop' as const;

  sendOtp(): Promise<MessageSendReceipt> {
    return Promise.reject(
      new ServiceUnavailableException(
        'Nenhum provedor de mensagem configurado (CUSTOMER_OTP_CHANNEL=noop); envio de codigo indisponivel.',
      ),
    );
  }
}

/**
 * MAIL-001 — porta de saida de e-mail transacional.
 *
 * A porta e SO transporte: implementacoes nunca decidem politica. Suppression,
 * idempotencia, kill switch (MAIL_ENABLED) e journal pertencem ao MailService;
 * quando um provedor real existir (BLK-EMAIL-001), o adapter dele implementa
 * esta interface e nada acima da porta muda.
 */

export const MAILER_PORT = Symbol('MAILER_PORT');

/** Mensagem pronta para o transporte. Corpo ja renderizado e escapado. */
export interface OutboundMail {
  to: string;
  from: string;
  fromName?: string;
  subject: string;
  text: string;
  html: string;
  /** Chave de dedupe repassada ao provedor quando ele suportar. */
  idempotencyKey: string;
  /**
   * Sinal de cancelamento do MailService: dispara quando o envio estoura o
   * teto de transporte (MAIL_SEND_TIMEOUT_MS, estritamente menor que a janela
   * de reclaim do journal). Adapters reais DEVEM repassa-lo ao cliente
   * HTTP/SMTP para que nenhuma entrega continue viva depois que o
   * orquestrador desistiu dela — e outra reivindicacao pode ter comecado.
   */
  signal: AbortSignal;
}

export interface MailSendReceipt {
  provider: string;
  providerMessageId: string | null;
}

export interface MailerPort {
  readonly provider: string;
  send(message: OutboundMail): Promise<MailSendReceipt>;
}

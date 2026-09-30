/**
 * Loja App v5 (B2) — porta de saida de MENSAGEM CURTA para o cliente da loja.
 *
 * Hoje ela carrega uma coisa so: o codigo de 6 digitos do login (D8). A porta e
 * SO transporte, pelo mesmo contrato de `mail/mailer.port.ts`: quem decide se
 * um codigo pode sair (captcha, tetos por IP/telefone/filial/tenant, trava do
 * telefone, orcamento diario) e `StoreCustomerOtpService`; o adapter recebe a
 * mensagem pronta e a entrega — ou falha alto.
 *
 * O TEXTO E FECHADO DE PROPOSITO (S-02, item 6): o adapter recebe o codigo e o
 * nome da rede, e nada mais. Nunca o endereco da filial, nunca o nome do
 * cliente — no instante do envio o telefone ainda nao foi verificado, entao
 * qualquer dado pessoal na mensagem seria dado pessoal mandado para um numero
 * que um estranho digitou.
 */

export const MESSAGING_PORT = Symbol('MESSAGING_PORT');

/** Os canais que `CUSTOMER_OTP_CHANNEL` aceita (`env.schema.ts`). */
export type MessagingChannel = 'whatsapp' | 'sms' | 'fake' | 'noop';

/** O que `StoreCustomerOtp.channel` grava — o mesmo vocabulario, em maiusculas. */
export type StoredOtpChannel = 'WHATSAPP' | 'SMS' | 'FAKE' | 'NOOP';

export type OutboundOtpMessage = {
  /** Destino ja normalizado (`+55` + DDD + 9 digitos). */
  toE164: string;
  /** Os 6 digitos. Existe SO em memoria: o banco guarda o HMAC. */
  code: string;
  /** `Tenant.publicNetworkName ?? Tenant.name` — a unica marca da mensagem. */
  networkName: string;
  /** Validade do codigo, para a frase "vale por N minutos". */
  expiresInMinutes: number;
  /**
   * Chave de dedupe repassada ao provedor quando ele suportar. E o id do
   * desafio (`StoreCustomerOtp.id`): reenviar o MESMO desafio nunca vira duas
   * mensagens.
   */
  idempotencyKey: string;
  /**
   * Sinal de cancelamento do chamador. Adapters reais DEVEM repassa-lo ao
   * cliente HTTP: o `POST /auth/otp/request` responde 202 em prazo fixo e nao
   * pode ficar preso num provedor lento.
   */
  signal: AbortSignal;
};

export type MessageSendReceipt = {
  provider: MessagingChannel;
  providerMessageId: string | null;
};

export interface MessengerPort {
  readonly provider: MessagingChannel;
  sendOtp(message: OutboundOtpMessage): Promise<MessageSendReceipt>;
}

/**
 * MAIL-001 — taxonomia tipada de falha do transporte de e-mail.
 *
 * Existe porque o journal precisa distinguir DUAS coisas que um `Error` cru
 * colapsa numa string so: "vale a pena repetir" (rede, 5xx, 429, timeout,
 * resposta malformada) e "repetir so vai queimar cota" (credencial invalida,
 * mensagem recusada pelo provedor). O MailService le `retryable` daqui para
 * carimbar o desfecho; nenhum chamador precisa interpretar texto de erro.
 *
 * REGRA QUE MANDA NO ARQUIVO: a `message` de qualquer erro daqui e um texto
 * CONSTRUIDO pelo adapter, nunca o corpo cru do provedor e nunca o endereco
 * do destinatario. O adapter so pode injetar tokens ja sanitizados (o `name`
 * curto do erro do provedor, que ele filtra por regex) — entao um vazamento
 * de chave ou de PII por aqui e estruturalmente impossivel, nao depende de
 * alguem lembrar de mascarar.
 */

/** Como o operador (e o retry) devem tratar a falha. */
export type MailFailureKind = 'RETRYABLE' | 'PERMANENT';

/**
 * Base de toda falha de transporte. `code` e estavel e serve de chave no
 * journal; `status` e o HTTP do provedor quando houve resposta (null quando a
 * falha aconteceu antes de qualquer resposta: config, rede, timeout).
 */
export class MailTransportError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = 'MailTransportError';
  }

  get kind(): MailFailureKind {
    return this.retryable ? 'RETRYABLE' : 'PERMANENT';
  }
}

/**
 * Credencial ausente, nao selada ou irresolvivel. PERMANENTE de proposito:
 * repetir com a mesma config da o mesmo resultado, e cada tentativa e uma
 * chamada a mais com credencial invalida na frente do provedor.
 */
export class MailConfigurationError extends MailTransportError {
  constructor(message: string) {
    super('MAIL_PROVIDER_NOT_CONFIGURED', message, false, null);
    this.name = 'MailConfigurationError';
  }
}

/** 401/403 — chave invalida, revogada ou sem permissao. Nao adianta repetir. */
export class MailAuthError extends MailTransportError {
  constructor(code: string, message: string, status: number) {
    super(code, message, false, status);
    this.name = 'MailAuthError';
  }
}

/**
 * 4xx de validacao (400/422 e afins) — o provedor recusou ESTA mensagem
 * (remetente nao verificado, endereco invalido, corpo fora do contrato).
 * Permanente: reenviar identico volta a ser recusado.
 */
export class MailRejectedError extends MailTransportError {
  constructor(message: string, status: number) {
    super('MAIL_MESSAGE_REJECTED', message, false, status);
    this.name = 'MailRejectedError';
  }
}

/** 429 — cota momentanea. Retryable, com a espera sugerida quando informada. */
export class MailRateLimitedError extends MailTransportError {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super('MAIL_PROVIDER_RATE_LIMITED', message, true, 429);
    this.name = 'MailRateLimitedError';
  }
}

/** 5xx ou falha de rede — o outro lado caiu. Retryable. */
export class MailProviderUnavailableError extends MailTransportError {
  constructor(code: string, message: string, status: number | null) {
    super(code, message, true, status);
    this.name = 'MailProviderUnavailableError';
  }
}

/**
 * 2xx com corpo que nao e o contrato (nao-JSON, sem `id`). Retryable porque o
 * desfecho e DESCONHECIDO: pode ter enviado. Quem torna esse retry seguro nao
 * e esta classe, e o cabecalho Idempotency-Key que o adapter sempre manda.
 */
export class MailMalformedResponseError extends MailTransportError {
  constructor(message: string, status: number) {
    super('MAIL_PROVIDER_MALFORMED_RESPONSE', message, true, status);
    this.name = 'MailMalformedResponseError';
  }
}

/** Teto de tempo estourado (do adapter ou do orquestrador). Retryable. */
export class MailTimeoutError extends MailTransportError {
  constructor(message: string) {
    super('MAIL_PROVIDER_TIMEOUT', message, true, null);
    this.name = 'MailTimeoutError';
  }
}

import { createHash, createHmac, randomBytes } from 'node:crypto';

const EPHEMERAL_PSEUDONYM_KEY = randomBytes(32);

export interface SafeErrorDescriptor {
  errorType: string;
  errorCode?: string;
  errorFingerprint: string;
}

/**
 * Erro de invariante interna cujo NOME e a sentinela.
 *
 * POR QUE ISTO EXISTE. Em 17/08/2026 nenhuma entrega podia ser atribuida em
 * producao, e o log dizia `errorType="Error"` mais um sha256 — nada mais.
 * Chegar a causa custou uma hora de eliminacao. O sistema nao conseguia
 * diagnosticar o proprio 500, e a causa estava escrita na mensagem, que o log
 * descarta por privacidade — corretamente, porque mensagem pode carregar nome,
 * telefone ou uma URL de banco com senha (ver `structured-logger.spec`).
 *
 * A saida NAO e afrouxar a regra da mensagem: e parar de esconder a sentinela
 * dentro dela. `errorType` ja publica `error.name` por um canal allowlisted e
 * ja testado, e o formato aceita ate 64 caracteres — o suficiente para
 * `IDEMPOTENT_AMBIENT_TRANSACTION_REQUIRES_CALLBACK`. Batizando o erro, a
 * sentinela viaja pelo campo certo, sem uma linha nova de exposicao.
 *
 * A mensagem continua livre para explicar em portugues, e continua entrando
 * apenas no fingerprint.
 */
export function internalError(sentinel: string, message?: string): Error {
  const error = new Error(message ?? sentinel);
  // O mesmo formato que `safeErrorDescriptor` aceita em `errorType`; fora dele
  // o campo cairia para 'Error' e o log voltaria a nao dizer nada.
  if (/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(sentinel)) error.name = sentinel;
  return error;
}

/** Referencia irreversivel e curta; nunca use o identificador bruto em logs. */
export function opaqueOperationalRef(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

/** HMAC prevents offline dictionary attacks against low-entropy emails/IPs. */
export function pseudonymousOperationalRef(
  value: string,
  configuredKey?: string,
): string {
  const key =
    configuredKey && Buffer.byteLength(configuredKey) >= 32
      ? configuredKey
      : EPHEMERAL_PSEUDONYM_KEY;
  return createHmac('sha256', key)
    .update(value.trim().toLowerCase())
    .digest('hex')
    .slice(0, 24);
}

/**
 * Mantem somente classe/codigo allowlisted e um fingerprint. A mensagem entra
 * no hash para correlacao, mas nunca e devolvida ao logger.
 */
export function safeErrorDescriptor(error: unknown): SafeErrorDescriptor {
  const candidate = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
  };
  const errorType =
    typeof candidate?.name === 'string' &&
    /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(candidate.name)
      ? candidate.name
      : 'Error';
  const errorCode =
    typeof candidate?.code === 'string' &&
    /^[A-Za-z0-9_-]{1,32}$/.test(candidate.code)
      ? candidate.code
      : undefined;
  const errorMessage =
    typeof candidate?.message === 'string'
      ? candidate.message.slice(0, 2_048)
      : '';
  return {
    errorType,
    ...(errorCode ? { errorCode } : {}),
    errorFingerprint: createHash('sha256')
      .update(`${errorType}\n${errorMessage}`)
      .digest('hex'),
  };
}

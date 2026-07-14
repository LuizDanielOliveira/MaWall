import { createHash } from 'node:crypto';

export interface SafeErrorDescriptor {
  errorType: string;
  errorCode?: string;
  errorFingerprint: string;
}

/** Referencia irreversivel e curta; nunca use o identificador bruto em logs. */
export function opaqueOperationalRef(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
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

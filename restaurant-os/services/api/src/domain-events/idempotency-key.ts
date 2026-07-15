import { BadRequestException } from '@nestjs/common';

export const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9._:-]{8,200}$/;

/**
 * Normaliza uma chave fornecida pelo cliente sem transformar whitespace ou
 * outro valor inválido em "header ausente". Fronteiras financeiras usam a
 * variante required; o interceptor genérico continua opcional.
 */
export function normalizeIdempotencyKey(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') invalidIdempotencyKey();
  const normalized = value.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(normalized)) invalidIdempotencyKey();
  return normalized;
}

export function requireIdempotencyKey(value: unknown): string {
  const normalized = normalizeIdempotencyKey(value);
  if (!normalized) {
    throw new BadRequestException(
      'Idempotency-Key é obrigatório para registrar pagamentos.',
    );
  }
  return normalized;
}

function invalidIdempotencyKey(): never {
  throw new BadRequestException(
    'Idempotency-Key deve ter 8 a 200 caracteres seguros.',
  );
}

import { ConflictException } from '@nestjs/common';
import { createHash } from 'node:crypto';

export function commercialOperationFingerprint(value: unknown) {
  return createHash('sha256').update(stableSerialize(value)).digest('hex');
}

export function assertCommercialReplay(
  storedFingerprint: string | null,
  requestedFingerprint: string,
) {
  if (storedFingerprint !== requestedFingerprint) {
    throw new ConflictException({
      code: 'COMMERCIAL_IDEMPOTENCY_KEY_REUSED',
      message: 'A chave idempotente foi reutilizada com outro payload.',
    });
  }
}

function stableSerialize(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (value instanceof Date) return JSON.stringify(value.toISOString());
  if (Array.isArray(value)) return `[${value.map(stableSerialize).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableSerialize(item)}`)
    .join(',')}}`;
}

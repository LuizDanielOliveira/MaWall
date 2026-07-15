import { createHmac, timingSafeEqual } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';

export type PartnerCursor = {
  version: 1;
  createdAt: string;
  id: string;
  scope: string;
  expiresAt: number;
};

export function encodePartnerCursor(cursor: PartnerCursor, secret: string) {
  assertCursor(cursor, cursor.scope, Date.now(), false);
  const payload = Buffer.from(JSON.stringify(cursor), 'utf8').toString(
    'base64url',
  );
  const signature = sign(payload, secret);
  return `${payload}.${signature}`;
}

export function decodePartnerCursor(
  encoded: string | undefined,
  secret: string,
  expectedScope: string,
  now = Date.now(),
): PartnerCursor | null {
  if (!encoded) return null;
  const parts = encoded.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw invalidCursor();
  }

  const expected = Buffer.from(sign(parts[0], secret), 'base64url');
  let received: Buffer;
  try {
    received = Buffer.from(parts[1], 'base64url');
  } catch {
    throw invalidCursor();
  }
  if (
    received.length !== expected.length ||
    !timingSafeEqual(received, expected)
  ) {
    throw invalidCursor();
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(parts[0], 'base64url').toString('utf8'),
    ) as PartnerCursor;
    assertCursor(parsed, expectedScope, now, true);
    return parsed;
  } catch (error) {
    if (error instanceof BadRequestException) throw error;
    throw invalidCursor();
  }
}

function sign(payload: string, secret: string) {
  return createHmac('sha256', secret)
    .update(payload, 'utf8')
    .digest('base64url');
}

function assertCursor(
  value: PartnerCursor,
  expectedScope: string,
  now: number,
  enforceExpiry: boolean,
) {
  if (
    !value ||
    value.version !== 1 ||
    typeof value.id !== 'string' ||
    value.id.length < 1 ||
    value.id.length > 128 ||
    typeof value.createdAt !== 'string' ||
    new Date(value.createdAt).toISOString() !== value.createdAt ||
    !/^[a-f0-9]{64}$/.test(value.scope) ||
    value.scope !== expectedScope ||
    !Number.isSafeInteger(value.expiresAt) ||
    (enforceExpiry && value.expiresAt <= now)
  ) {
    throw invalidCursor();
  }
}

function invalidCursor() {
  return new BadRequestException({
    type: 'https://restaurant-os.dev/problems/invalid-cursor',
    title: 'Cursor invalido',
    status: 400,
    detail:
      'O cursor esta malformado, expirado, fora de escopo ou foi alterado.',
  });
}

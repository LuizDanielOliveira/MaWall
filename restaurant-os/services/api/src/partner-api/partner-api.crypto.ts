import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

const API_KEY_PREFIX = 'ros';
const API_KEY_PATTERN =
  /^ros_(live|test)_([a-zA-Z0-9]{10})_([a-zA-Z0-9_-]{43})$/;

export type PartnerApiKeyEnvironment = 'live' | 'test';

export type ParsedPartnerApiKey = {
  environment: PartnerApiKeyEnvironment;
  prefix: string;
  secret: string;
};

/**
 * Generates a 256-bit credential. Only the caller receives the full key; the
 * database keeps the searchable prefix and a peppered digest.
 */
export function generatePartnerApiKey(environment: PartnerApiKeyEnvironment) {
  // Dez caracteres hexadecimais mantêm geração e parsers (API/SDK) no mesmo
  // alfabeto; base64url poderia produzir '-' ou '_' e criar chave auto-inválida.
  const prefix = randomBytes(5).toString('hex');
  const secret = randomBytes(32).toString('base64url');
  return {
    prefix,
    secret,
    key: `${API_KEY_PREFIX}_${environment}_${prefix}_${secret}`,
  };
}

export function parsePartnerApiKey(
  candidate: string,
): ParsedPartnerApiKey | null {
  const match = API_KEY_PATTERN.exec(candidate.trim());
  if (!match) return null;
  return {
    environment: match[1] as PartnerApiKeyEnvironment,
    prefix: match[2],
    secret: match[3],
  };
}

export function digestPartnerApiKey(secret: string, pepper: string) {
  return createHmac('sha256', pepper).update(secret, 'utf8').digest('hex');
}

export function verifyPartnerApiKeyDigest(
  secret: string,
  pepper: string,
  expectedHex: string,
) {
  const actual = Buffer.from(digestPartnerApiKey(secret, pepper), 'hex');
  const expected = safeHexBuffer(expectedHex);
  return (
    expected !== null &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected)
  );
}

export function signPartnerPayload(
  timestampSeconds: number,
  rawBody: Buffer | string,
  secret: string,
) {
  return createHmac('sha256', secret)
    .update(String(timestampSeconds), 'utf8')
    .update('.', 'utf8')
    .update(rawBody)
    .digest('hex');
}

export function verifyPartnerPayloadSignature(input: {
  nowSeconds: number;
  timestampSeconds: number;
  rawBody: Buffer | string;
  secret: string;
  signature: string;
  toleranceSeconds: number;
}) {
  if (
    !Number.isSafeInteger(input.timestampSeconds) ||
    Math.abs(input.nowSeconds - input.timestampSeconds) > input.toleranceSeconds
  ) {
    return false;
  }

  const expected = Buffer.from(
    signPartnerPayload(input.timestampSeconds, input.rawBody, input.secret),
    'hex',
  );
  const actual = safeHexBuffer(input.signature);
  return (
    actual !== null &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected)
  );
}

/** Assinatura canônica dos webhooks recebidos de providers. */
export function signProviderWebhookPayload(input: {
  timestampSeconds: number;
  provider: string;
  publicId: string;
  providerEventId: string;
  rawBody: Buffer;
  secret: string;
}) {
  return createHmac('sha256', input.secret)
    .update(frame('restaurant-os-provider-webhook-v1'))
    .update(frame(String(input.timestampSeconds)))
    .update(frame(input.provider))
    .update(frame(input.publicId))
    .update(frame(input.providerEventId))
    .update(frame(input.rawBody))
    .digest('hex');
}

export function verifyProviderWebhookPayloadSignature(input: {
  nowSeconds: number;
  timestampSeconds: number;
  provider: string;
  publicId: string;
  providerEventId: string;
  rawBody: Buffer;
  secret: string;
  signature: string;
  toleranceSeconds: number;
}) {
  if (
    !Number.isSafeInteger(input.timestampSeconds) ||
    Math.abs(input.nowSeconds - input.timestampSeconds) > input.toleranceSeconds
  ) {
    return false;
  }
  const expected = Buffer.from(signProviderWebhookPayload(input), 'hex');
  const actual = safeHexBuffer(input.signature);
  return (
    actual !== null &&
    actual.length === expected.length &&
    timingSafeEqual(actual, expected)
  );
}

export function fingerprintSecret(value: string) {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function safeHexBuffer(value: string) {
  if (!/^[a-fA-F0-9]{64}$/.test(value)) return null;
  return Buffer.from(value, 'hex');
}

function frame(value: string | Buffer) {
  const payload = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
  const length = Buffer.allocUnsafe(4);
  length.writeUInt32BE(payload.length, 0);
  return Buffer.concat([length, payload]);
}

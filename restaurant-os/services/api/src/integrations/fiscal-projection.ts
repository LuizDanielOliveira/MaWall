import { FiscalDocumentStatus, FiscalDocumentType } from '@prisma/client';
import { createHash } from 'node:crypto';

type ExternalFiscalProjectionInput = {
  reference: string | null;
  payload: unknown;
  sourceUpdatedAt: Date | string | null;
};

type FiscalMirrorProjectionInput = {
  reference: string | null;
  type: FiscalDocumentType;
  status: FiscalDocumentStatus;
  environment: string;
  accessKeyHash: string | null;
  accessKeyMasked: string | null;
  series: string | null;
  number: string | null;
  totalCents: number | null;
  issuedAt: Date | null;
  cancelledAt: Date | null;
  sourceUpdatedAt: Date | null;
};

export function sanitizeFiscalPayload(
  value: Record<string, unknown>,
): Record<string, unknown> {
  const payload = { ...value };
  const accessKey =
    typeof payload.accessKey === 'string' ? payload.accessKey : null;
  if (accessKey) {
    payload.accessKeyHash = canonicalChecksum(accessKey);
    payload.accessKeyMasked = maskFiscalAccessKey(accessKey);
  }
  delete payload.accessKey;
  return payload;
}

export function fiscalProjectionFromExternal(
  record: ExternalFiscalProjectionInput,
) {
  const payload = jsonObject(record.payload);
  return {
    reference: record.reference,
    type: fiscalType(payload.type),
    status: fiscalStatus(payload.status),
    environment: stringOr(payload.environment, 'fixture'),
    accessKeyHash: nullableString(payload.accessKeyHash),
    accessKeyMasked: nullableString(payload.accessKeyMasked),
    series: nullableString(payload.series),
    number: nullableString(payload.number),
    totalCents: safeInteger(payload.totalCents),
    issuedAt: normalizedDate(payload.issuedAt),
    cancelledAt: normalizedDate(payload.cancelledAt),
    sourceUpdatedAt: normalizedDate(record.sourceUpdatedAt),
  };
}

export function fiscalProjectionFromMirror(
  mirror: FiscalMirrorProjectionInput,
) {
  return {
    reference: mirror.reference,
    type: mirror.type,
    status: mirror.status,
    environment: mirror.environment,
    accessKeyHash: mirror.accessKeyHash,
    accessKeyMasked: mirror.accessKeyMasked,
    series: mirror.series,
    number: mirror.number,
    totalCents: mirror.totalCents,
    issuedAt: normalizedDate(mirror.issuedAt),
    cancelledAt: normalizedDate(mirror.cancelledAt),
    sourceUpdatedAt: normalizedDate(mirror.sourceUpdatedAt),
  };
}

export function fiscalProjectionChecksum(value: unknown) {
  return canonicalChecksum(value);
}

export function canonicalChecksum(value: unknown) {
  return createHash('sha256').update(stableStringify(value)).digest('hex');
}

export function stableStringify(value: unknown): string {
  if (value === undefined) return 'null';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${stableStringify(item)}`)
    .join(',')}}`;
}

export function maskFiscalAccessKey(value: string) {
  return value.length <= 4
    ? '*'.repeat(value.length)
    : `${'*'.repeat(Math.min(12, value.length - 4))}${value.slice(-4)}`;
}

function fiscalType(value: unknown) {
  return value === FiscalDocumentType.NFE
    ? FiscalDocumentType.NFE
    : FiscalDocumentType.NFCE;
}

function fiscalStatus(value: unknown) {
  return Object.values(FiscalDocumentStatus).includes(
    value as FiscalDocumentStatus,
  )
    ? (value as FiscalDocumentStatus)
    : FiscalDocumentStatus.UNKNOWN;
}

function jsonObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function normalizedDate(value: unknown) {
  if (typeof value !== 'string' && !(value instanceof Date)) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function nullableString(value: unknown) {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function stringOr(value: unknown, fallback: string) {
  return typeof value === 'string' && value.length > 0 ? value : fallback;
}

function safeInteger(value: unknown) {
  return Number.isSafeInteger(value) && Number(value) >= 0
    ? Number(value)
    : null;
}

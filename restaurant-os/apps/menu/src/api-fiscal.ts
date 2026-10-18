import { PUBLIC_READ, publicRequest } from './api.ts';

export const FISCAL_STATUSES = ['PENDING', 'PROCESSING', 'AUTHORIZED', 'CONTINGENCY', 'REJECTED', 'DENIED', 'CANCELLED', 'DISCARDED'] as const;
export type FiscalStatus = (typeof FISCAL_STATUSES)[number];
export type PublicFiscalReceipt = {
  available: boolean;
  recipient: { kind: 'CPF' | 'CNPJ'; display: string } | null;
  document: {
    status: FiscalStatus;
    environment: 'HOMOLOGACAO' | 'PRODUCAO';
    series: number | null;
    number: number | null;
    danfeUrl: string | null;
    consultationUrl: string | null;
  } | null;
};

function object(value: unknown, keys: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== keys) throw new TypeError('fiscal:shape');
  return value as Record<string, unknown>;
}
function url(value: unknown, allowHttp: boolean): boolean {
  if (value === null) return true;
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return !parsed.username && !parsed.password && (parsed.protocol === 'https:' || (allowHttp && parsed.protocol === 'http:'));
  } catch { return false; }
}
export function parseFiscalReceipt(value: unknown): PublicFiscalReceipt {
  const row = object(value, 'available,document,recipient');
  if (typeof row.available !== 'boolean') throw new TypeError('fiscal:available');
  if (row.recipient !== null) {
    const recipient = object(row.recipient, 'display,kind');
    if (typeof recipient.display !== 'string' ||
      !(recipient.kind === 'CPF' && /^\*\*\*\.[0-9]{3}\.[0-9]{3}-\*\*$/.test(recipient.display) ||
        recipient.kind === 'CNPJ' && /^[0-9A-Z]{2}\.[0-9A-Z]{3}\.[0-9A-Z]{3}\/[0-9A-Z]{4}-[0-9]{2}$/.test(recipient.display))) throw new TypeError('fiscal:recipient');
  }
  if (row.document !== null) {
    const doc = object(row.document, 'consultationUrl,danfeUrl,environment,number,series,status');
    if (!FISCAL_STATUSES.includes(doc.status as FiscalStatus) || !['HOMOLOGACAO', 'PRODUCAO'].includes(String(doc.environment)) ||
      !['number', 'series'].every(key => doc[key] === null || (Number.isSafeInteger(doc[key]) && Number(doc[key]) >= 0)) ||
      !url(doc.danfeUrl, false) || !url(doc.consultationUrl, true)) throw new TypeError('fiscal:document');
  }
  return row as PublicFiscalReceipt;
}
export function readFiscalReceipt(slug: string, token: string, signal?: AbortSignal): Promise<PublicFiscalReceipt> {
  return publicRequest(`/s/${encodeURIComponent(slug)}/t/${encodeURIComponent(token)}/fiscal`, undefined,
    { ...PUBLIC_READ, signal, schema: { id: 'publicOrder.fiscal', parse: parseFiscalReceipt } });
}

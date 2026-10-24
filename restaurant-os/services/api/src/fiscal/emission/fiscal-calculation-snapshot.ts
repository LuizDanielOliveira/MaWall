import { createHash } from 'node:crypto';
import { fiscalTaxRulesValidity } from '../fiscal-tax-rules';
import { isBrazilianState, isValidCnpj } from '../fiscal-profile-rules';
import { issuedAtForState } from './nfce-format';
import type { FiscalBillFacts } from './fiscal-sale';
import type { FocusNfceBody, NfceBuildResult, NfceSale } from './nfce-payload';

export const FISCAL_CALCULATION_SCHEMA_VERSION = 1;
/** Leave time for the provider's five-minute issuance window. */
export const FISCAL_DISPATCH_MAX_AGE_MS = 60_000;

export class FiscalSnapshotError extends Error {
  constructor(
    readonly code:
      | 'FISCAL_SNAPSHOT_INVALID'
      | 'FISCAL_SNAPSHOT_PERIOD_CHANGED'
      | 'FISCAL_SNAPSHOT_ISSUER_CHANGED'
      | 'FISCAL_SNAPSHOT_SALE_CHANGED'
      | 'FISCAL_SNAPSHOT_LEGACY_REVIEW'
      | 'FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE'
      | 'FISCAL_DISPATCH_EXPIRED',
  ) {
    super(code);
    this.name = 'FiscalSnapshotError';
  }
}

export function isFiscalSnapshotReviewCode(
  code: string | null | undefined,
): code is Exclude<FiscalSnapshotError['code'], 'FISCAL_DISPATCH_EXPIRED'> {
  return [
    'FISCAL_SNAPSHOT_INVALID',
    'FISCAL_SNAPSHOT_PERIOD_CHANGED',
    'FISCAL_SNAPSHOT_ISSUER_CHANGED',
    'FISCAL_SNAPSHOT_SALE_CHANGED',
    'FISCAL_SNAPSHOT_LEGACY_REVIEW',
    'FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE',
  ].includes(code ?? '');
}

export function fiscalSnapshotReviewMessage(code: string): string {
  switch (code) {
    case 'FISCAL_SNAPSHOT_LEGACY_REVIEW':
      return 'Esta nota antiga precisa de conciliacao com o provedor antes de outro envio. Fale com o suporte.';
    case 'FISCAL_SNAPSHOT_ISSUER_CHANGED':
      return 'O emitente ou o ambiente mudou. Confira a nota na conta original do provedor antes de outro envio.';
    case 'FISCAL_SNAPSHOT_SALE_CHANGED':
      return 'A venda ou o pagamento mudou depois do calculo fiscal. Confira a nota e os valores antes de emitir de novo.';
    case 'FISCAL_SNAPSHOT_PERIOD_CHANGED':
      return 'As regras fiscais mudaram desde o calculo. Confira a vigencia com o contador antes de emitir de novo.';
    case 'FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE':
      return 'O cadastro fiscal nao tem uma revisao valida para esta data e filial. Confira o cadastro antes de emitir de novo.';
    default:
      return 'A prova do calculo fiscal precisa de verificacao. Fale com o suporte antes de outro envio.';
  }
}

/** A corrected sale/configuration may be rebuilt only by an explicit actor. */
export function isFiscalSnapshotRecalculable(code: string | null): boolean {
  return (
    code === 'FISCAL_SNAPSHOT_SALE_CHANGED' ||
    code === 'FISCAL_SNAPSHOT_CONFIGURATION_UNAVAILABLE'
  );
}

export type FiscalConfigurationEvidence = {
  profileRevisionId: string;
  categoryRevisionIds: Record<string, string>;
  productRevisionIds: Record<string, string>;
  configurationHash: string;
};

export type FiscalCalculationContent = {
  schemaVersion: 1;
  rulesVersion: string;
  periodId: string;
  emissionDay: string;
  issuer: {
    companyRef: string;
    cnpj: string;
    state: string;
    taxRegime: number;
    environment: string;
  };
  configuration: FiscalConfigurationEvidence;
  /** Hash of normalized commercial facts, without mutable catalog codes. */
  factsHash: string;
  /** Private, normalized calculation inputs. Never included in list views. */
  sale: Omit<NfceSale, 'ref' | 'issuedAt'>;
  /** Provider fields frozen at calculation time, except the real dispatch time. */
  body: FocusNfceBody;
  totalCents: number;
  presenceIndicator: NfceBuildResult['presenceIndicator'];
  recipientTaxId: string | null;
  adjustments: NfceBuildResult['adjustments'];
};

/** Stable JSON for hashes: no credentials, non-finite values or ambiguous dates. */
export function canonicalFiscalJson(value: unknown): string {
  const normalize = (input: unknown): unknown => {
    if (
      input === null ||
      typeof input === 'string' ||
      typeof input === 'boolean'
    )
      return input;
    if (typeof input === 'number' && Number.isFinite(input)) return input;
    if (input instanceof Date && Number.isFinite(input.getTime()))
      return input.toISOString();
    if (Array.isArray(input)) return input.map(normalize);
    if (input && typeof input === 'object') {
      const output = Object.create(null) as Record<string, unknown>;
      for (const key of Object.keys(input).sort()) {
        if (
          /^(?:token|password|secret|certificate|certificado|csc|a1)$/iu.test(
            key,
          )
        )
          throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
        const entry = (input as Record<string, unknown>)[key];
        if (entry !== undefined) output[key] = normalize(entry);
      }
      return output;
    }
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
  };
  return JSON.stringify(normalize(value));
}

export function fiscalContentHash(value: unknown): string {
  return createHash('sha256').update(canonicalFiscalJson(value)).digest('hex');
}

/** Eligibility is checked separately; status progress alone is not a new sale. */
export function fiscalCommercialFactsHash(facts: FiscalBillFacts): string {
  return fiscalContentHash({
    bill: {
      id: facts.bill.id,
      channel: facts.bill.channel,
      totalCents: facts.bill.totalCents,
      serviceFeeCents: facts.bill.serviceFeeCents,
      discountCents: facts.bill.discountCents,
    },
    order: facts.order,
    items: [...facts.items].sort((a, b) => {
      const left = canonicalFiscalJson(a);
      const right = canonicalFiscalJson(b);
      return left < right ? -1 : left > right ? 1 : 0;
    }),
    payments: [...facts.payments].sort((a, b) => a.id.localeCompare(b.id)),
    charges: [...facts.charges]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((charge) => ({
        ...charge,
        // Settlement progress does not alter the payment evidence. Disputes,
        // reversals and every other status remain distinct and require review.
        status: charge.status === 'PAID' ? 'SETTLED' : charge.status,
      })),
    ticket: facts.ticket,
    delivery: facts.delivery && {
      dispatchedAt: facts.delivery.dispatchedAt,
      paymentMethod: facts.delivery.paymentMethod,
    },
    ifood: facts.ifood && {
      sourceChecksum: facts.ifood.sourceChecksum,
      merchantRef: facts.ifood.merchantRef,
      externalId: facts.ifood.externalId,
      fiscalOwnershipDecidedAt: facts.ifood.fiscalOwnershipDecidedAt,
      productMappings: [...facts.ifood.productMappings].sort((a, b) =>
        a.externalId.localeCompare(b.externalId),
      ),
    },
  });
}

export function createFiscalCalculation(input: {
  sale: Omit<NfceSale, 'ref' | 'issuedAt'>;
  built: NfceBuildResult;
  companyRef: string;
  configuration: FiscalConfigurationEvidence;
  factsHash: string;
  now: Date;
}): { content: FiscalCalculationContent; contentHash: string } {
  const emitter = input.sale.emitter;
  const validity = fiscalTaxRulesValidity({
    date: input.now,
    state: emitter.state,
    taxRegime: emitter.taxRegime,
  });
  if (
    validity.status === 'BLOCKED' ||
    !validity.emissionDate ||
    !emitter.cnpj ||
    !emitter.state ||
    !emitter.taxRegime
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_PERIOD_CHANGED');
  const body = { ...input.built.body };
  delete body.data_emissao;
  const content: FiscalCalculationContent = {
    schemaVersion: FISCAL_CALCULATION_SCHEMA_VERSION,
    rulesVersion: validity.version,
    periodId: validity.periodId,
    emissionDay: validity.emissionDate,
    issuer: {
      companyRef: input.companyRef,
      cnpj: emitter.cnpj,
      state: emitter.state,
      taxRegime: emitter.taxRegime,
      environment: emitter.sefazEnvironment,
    },
    configuration: input.configuration,
    factsHash: input.factsHash,
    sale: input.sale,
    body,
    totalCents: input.built.totalCents,
    presenceIndicator: input.built.presenceIndicator,
    recipientTaxId: input.built.recipientTaxId,
    adjustments: input.built.adjustments,
  };
  // Round-trip drops optional undefined keys and isolates mutable input objects.
  const normalized = JSON.parse(
    canonicalFiscalJson(content),
  ) as FiscalCalculationContent;
  return { content: normalized, contentHash: fiscalContentHash(normalized) };
}

export function readFiscalCalculation(
  content: unknown,
  expectedHash: string,
  expectedProfileRevisionId?: string,
): FiscalCalculationContent {
  if (
    !content ||
    typeof content !== 'object' ||
    Array.isArray(content) ||
    !/^[a-f0-9]{64}$/u.test(expectedHash) ||
    fiscalContentHash(content) !== expectedHash
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
  const value = content as FiscalCalculationContent;
  const record = (item: unknown): item is Record<string, unknown> =>
    !!item && typeof item === 'object' && !Array.isArray(item);
  const text = (item: unknown): item is string =>
    typeof item === 'string' && item.length > 0;
  const revisionMap = (item: unknown) =>
    record(item) &&
    Object.entries(item).every(
      ([key, revisionId]) => text(key) && text(revisionId),
    );
  const date = new Date(`${value.emissionDay}T12:00:00.000Z`);
  if (
    value.schemaVersion !== FISCAL_CALCULATION_SCHEMA_VERSION ||
    !record(value.issuer) ||
    !record(value.configuration) ||
    !record(value.sale) ||
    !record(value.body) ||
    !record(value.sale.emitter) ||
    !text(value.issuer.companyRef) ||
    !text(value.issuer.cnpj) ||
    !isValidCnpj(value.issuer.cnpj) ||
    ![1, 2, 3, 4].includes(value.issuer.taxRegime) ||
    !['HOMOLOGACAO', 'PRODUCAO'].includes(value.issuer.environment) ||
    value.sale.emitter.cnpj !== value.issuer.cnpj ||
    value.sale.emitter.state !== value.issuer.state ||
    value.sale.emitter.taxRegime !== value.issuer.taxRegime ||
    value.sale.emitter.sefazEnvironment !== value.issuer.environment ||
    !Array.isArray(value.sale.lines) ||
    value.sale.lines.length === 0 ||
    !Array.isArray(value.sale.payments) ||
    value.sale.payments.length === 0 ||
    !text(value.configuration.profileRevisionId) ||
    (expectedProfileRevisionId !== undefined &&
      value.configuration.profileRevisionId !== expectedProfileRevisionId) ||
    !revisionMap(value.configuration.categoryRevisionIds) ||
    !revisionMap(value.configuration.productRevisionIds) ||
    !Array.isArray(value.adjustments) ||
    ![1, 4, 5].includes(value.presenceIndicator) ||
    (value.recipientTaxId !== null && !text(value.recipientTaxId)) ||
    value.body.cnpj_emitente !== value.issuer.cnpj ||
    value.body.presenca_comprador !== String(value.presenceIndicator) ||
    !Array.isArray(value.body.items) ||
    value.body.items.length === 0 ||
    !Array.isArray(value.body.formas_pagamento) ||
    value.body.formas_pagamento.length === 0 ||
    Object.hasOwn(value.body, 'data_emissao') ||
    !/^[a-f0-9]{64}$/u.test(value.factsHash ?? '') ||
    !/^[a-f0-9]{64}$/u.test(value.configuration.configurationHash ?? '') ||
    !isBrazilianState(value.issuer.state) ||
    !Number.isSafeInteger(value.totalCents) ||
    value.totalCents <= 0 ||
    !text(value.rulesVersion) ||
    !text(value.periodId) ||
    !/^\d{4}-\d{2}-\d{2}$/u.test(value.emissionDay ?? '') ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value.emissionDay
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
  for (const entry of Object.values(value.body)) {
    if (typeof entry === 'string') continue;
    if (
      !Array.isArray(entry) ||
      entry.some(
        (item) =>
          !item ||
          typeof item !== 'object' ||
          Array.isArray(item) ||
          Object.values(item).some((field) => typeof field !== 'string'),
      )
    )
      throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
  }
  return value;
}

export function assertFiscalCalculationCurrent(
  value: FiscalCalculationContent,
  input: {
    now: Date;
    companyRef: string | null;
    cnpj: string | null;
    state: string | null;
    taxRegime: number | null;
    environment: string;
    factsHash: string;
  },
): void {
  if (
    value.issuer.companyRef !== input.companyRef ||
    value.issuer.cnpj !== input.cnpj ||
    value.issuer.state !== input.state ||
    value.issuer.taxRegime !== input.taxRegime ||
    value.issuer.environment !== input.environment
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_ISSUER_CHANGED');
  const validity = fiscalTaxRulesValidity({
    date: input.now,
    state: value.issuer.state,
    taxRegime: value.issuer.taxRegime,
  });
  if (
    validity.status === 'BLOCKED' ||
    validity.periodId !== value.periodId ||
    validity.version !== value.rulesVersion
  )
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_PERIOD_CHANGED');
  if (value.factsHash !== input.factsHash)
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_SALE_CHANGED');
}

export function materializeFiscalDispatch(
  value: FiscalCalculationContent,
  now: Date,
) {
  if (!isBrazilianState(value.issuer.state))
    throw new FiscalSnapshotError('FISCAL_SNAPSHOT_INVALID');
  const body: FocusNfceBody = {
    ...value.body,
    data_emissao: issuedAtForState(now, value.issuer.state),
  };
  // This exact serialization is the one used by FocusNfeClient.issueNfce.
  const requestBody = JSON.stringify(body);
  return {
    body,
    requestBody,
    payloadHash: createHash('sha256').update(requestBody).digest('hex'),
  };
}

export function assertFiscalDispatchFresh(startedAt: Date, now: Date): void {
  const age = now.getTime() - startedAt.getTime();
  if (!Number.isFinite(age) || age < 0 || age > FISCAL_DISPATCH_MAX_AGE_MS)
    throw new FiscalSnapshotError('FISCAL_DISPATCH_EXPIRED');
}

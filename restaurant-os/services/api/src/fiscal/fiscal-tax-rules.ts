import {
  FISCAL_CODE_FIELDS,
  readFiscalField,
  readFiscalRate,
  type FiscalCodeField,
  type FiscalCodes,
  type FiscalRateField,
} from './fiscal-codes';
import { IBS_CBS_NFCE_CLASSIFICATIONS } from './fiscal-ibs-cbs-classification';
import {
  fiscalTaxPeriod,
  fiscalTaxRuleDay,
  type FiscalTaxContext,
  type FiscalTaxPeriod,
  type FiscalTaxPeriodIssue,
} from './fiscal-tax-period';
export { isFiscalTaxPeriodIssue } from './fiscal-tax-period';
export type { FiscalTaxContext } from './fiscal-tax-period';

export type FiscalTaxIssueReason =
  | 'NFCE_ICMS_NOT_ALLOWED'
  | 'NFCE_CFOP_INCOMPATIBLE'
  | 'TAX_PARAMETER_REQUIRED'
  | 'TAX_PARAMETER_INVALID'
  | 'TAX_PARAMETER_INAPPLICABLE'
  | 'TAX_COMBINATION_UNSUPPORTED'
  | 'IBS_CBS_CLASSIFICATION_INVALID'
  | 'IBS_CBS_CLASSIFICATION_EXPIRED'
  | 'IBS_CBS_REDUCTION_MISMATCH'
  | 'IBS_CBS_RATE_MISMATCH'
  | FiscalTaxPeriodIssue;

export type FiscalTaxIssue = {
  field: FiscalCodeField;
  reason: FiscalTaxIssueReason;
};

// Version the implemented matrix, not the accountant's configuration. Updating
// this boundary requires new tax/payload rules and their regression evidence.
export const NFCE_TAX_RULES_VERSION = 'nfce-rtc-periods-20261023-v2';
export const NFCE_TAX_RULES_SUPPORTED_THROUGH = '2026-12-31';
export const NFCE_TAX_RULES_CHANGES_FROM = '2027-01-01';
const NFCE_TAX_RULES_REVIEW_FROM = '2026-10-01';

export type FiscalTaxRulesValidity = FiscalTaxPeriod & {
  version: string;
  supportedThrough: string;
  changesFrom: string;
  emissionDate: string | null;
  status: 'SUPPORTED' | 'UPDATE_DUE' | 'BLOCKED';
  owner: 'MAWALL';
};

/** @deprecated Use validity.blockers; a calendar year is not a release gate. */
export function fiscalTaxRulesYearSupported(
  context: FiscalTaxContext,
): boolean {
  return fiscalTaxPeriod(context).blockers.length === 0;
}

/** Civil date of the issuer, shared by readiness and final emission. */
export function fiscalTaxRulesValidity(
  context: FiscalTaxContext,
): FiscalTaxRulesValidity {
  const day = fiscalTaxRuleDay(context);
  const period = fiscalTaxPeriod(context);
  return {
    ...period,
    version: NFCE_TAX_RULES_VERSION,
    supportedThrough: NFCE_TAX_RULES_SUPPORTED_THROUGH,
    changesFrom: NFCE_TAX_RULES_CHANGES_FROM,
    emissionDate: day ?? null,
    status:
      period.blockers.length > 0
        ? 'BLOCKED'
        : day && day >= NFCE_TAX_RULES_REVIEW_FROM
          ? 'UPDATE_DUE'
          : 'SUPPORTED',
    owner: 'MAWALL',
  };
}

// MOC 7 N12-30/N12a-20, NT2026.002 v1.11 / NT2023.003 v1.40.
// Fuel-specific groups are outside this
// restaurant sale model. Codes 90/900 still require state/accountant approval.
export const NFCE_CST_ICMS = ['00', '20', '40', '41', '60', '90'] as const;
export const NFCE_CSOSN = ['102', '103', '300', '400', '500', '900'] as const;
const OWN_TAX = ['00', '20', '90', '900'];
const CONTRIBUTION_PERCENT = ['01', '02', '49', '99'];
const CONTRIBUTION_WITHOUT_VALUE = ['04', '06', '07', '08', '09'];

/** Shared by catalog, activation and the final emission boundary. No rate is inferred. */
export function fiscalTaxIssues(
  codes: FiscalCodes,
  regime: number | null | undefined,
  context: FiscalTaxContext = {},
): FiscalTaxIssue[] {
  const period = fiscalTaxPeriod({ ...context, taxRegime: regime });
  // Never validate a future record using legacy PIS/COFINS or inferred CBS.
  // Published IBS rates can be checked without pretending emission is ready.
  if (period.blockers.length > 0) {
    const pending: FiscalTaxIssue[] = period.blockers
      .filter(
        ({ reason }) =>
          reason !== 'CBS_REFERENCE_RATE_PENDING' || codes.cstIbsCbs !== '410',
      )
      .map(({ reason }) => ({
        field:
          reason === 'CBS_REFERENCE_RATE_PENDING' ? 'cbsRate' : 'cstIbsCbs',
        reason,
      }));
    if (
      period.periodId === 'RTC_2027_2028' &&
      regime === 3 &&
      ['000', '200'].includes(codes.cstIbsCbs ?? '')
    ) {
      for (const [field, expected] of [
        ['ibsUfRate', period.rates.ibsUf],
        ['ibsMunRate', period.rates.ibsMun],
      ] as const) {
        if (codes[field] == null) continue;
        const parsed = readFiscalRate(codes[field]);
        if ('error' in parsed)
          pending.push({ field, reason: 'TAX_PARAMETER_INVALID' });
        else if (parsed.value !== expected)
          pending.push({ field, reason: 'IBS_CBS_RATE_MISMATCH' });
      }
    }
    return pending;
  }
  const issues: FiscalTaxIssue[] = [];
  const add = (field: FiscalCodeField, reason: FiscalTaxIssueReason) => {
    if (
      !issues.some((issue) => issue.field === field && issue.reason === reason)
    )
      issues.push({ field, reason });
  };
  const need = (field: FiscalCodeField) => {
    if (codes[field] == null) add(field, 'TAX_PARAMETER_REQUIRED');
  };
  const rate = (field: FiscalRateField) => {
    const raw = codes[field];
    if (raw == null) return null;
    const parsed = readFiscalRate(raw);
    return 'value' in parsed && parsed.value !== null
      ? BigInt(parsed.value.replace('.', ''))
      : null;
  };
  for (const field of FISCAL_CODE_FIELDS) {
    if (codes[field] != null && 'error' in readFiscalField(field, codes[field]))
      add(field, 'TAX_PARAMETER_INVALID');
  }
  const simples = regime == null || regime === 1 || regime === 4;
  const icmsField = simples ? 'csosn' : 'cstIcms';
  const icms = codes[icmsField];
  const allowedIcms: readonly string[] =
    regime === 4 ? ['102', '300'] : simples ? NFCE_CSOSN : NFCE_CST_ICMS;
  if (icms === '61' && !simples) {
    add(icmsField, 'TAX_COMBINATION_UNSUPPORTED');
  } else if (icms && !allowedIcms.includes(icms)) {
    add(icmsField, 'NFCE_ICMS_NOT_ALLOWED');
  }
  if (icms && codes.cfop) {
    const st = icms === '60' || icms === '500';
    const cfops = st
      ? ['5405', '5910']
      : ['5101', '5102', '5103', '5104', '5115', '5910'];
    // The UF exceptions also depend on the ICMS code, never UF alone.
    if (
      (['RS', 'ES'].includes(context.state ?? '') &&
        ['90', '900'].includes(icms)) ||
      (['SP', 'AM'].includes(context.state ?? '') &&
        ['40', '900'].includes(icms))
    )
      cfops.push('5949');
    if (context.state === 'CE' && ['90', '900'].includes(icms))
      cfops.push('5405');
    // MEI: NT2026.002 N12a-81/N12a-91 restrict model65 to 102/300 and 5102.
    if (!(regime === 4 ? ['5102'] : cfops).includes(codes.cfop))
      add('cfop', 'NFCE_CFOP_INCOMPATIBLE');
    // MOC N23-10's mandatory CEST check applies to NF-e model 55, not
    // NFC-e model 65. Validate a supplied CEST without inventing a blocker.
  }
  if (icms && OWN_TAX.includes(icms)) {
    need('icmsRate');
    need('fcpRate');
    if (icms === '20') need('icmsBaseReduction');
    if (icms === '00' && (rate('icmsBaseReduction') ?? 0n) !== 0n)
      add('icmsBaseReduction', 'TAX_PARAMETER_INAPPLICABLE');
    if ((rate('fcpRate') ?? 0n) > 0n && icms !== '00') need('fcpBaseReduction');
    if (icms === '00' && (rate('fcpBaseReduction') ?? 0n) !== 0n)
      add('fcpBaseReduction', 'TAX_PARAMETER_INAPPLICABLE');
    // ICMSSN900 has no FCP own-tax fields in the schema.
    if (icms === '900' && (rate('fcpRate') ?? 0n) !== 0n)
      add('fcpRate', 'TAX_COMBINATION_UNSUPPORTED');
  } else if (icms) {
    for (const field of [
      'icmsRate',
      'icmsBaseReduction',
      'fcpRate',
      'fcpBaseReduction',
    ] as const) {
      if ((rate(field) ?? 0n) !== 0n) add(field, 'TAX_PARAMETER_INAPPLICABLE');
    }
  }

  for (const tax of ['pis', 'cofins'] as const) {
    const field = `${tax}Cst` as const;
    const rateField = `${tax}Rate` as const;
    const cst = codes[field];
    // CRT2 remains in Simples for federal contributions. Optional, explicit
    // PIS/COFINS groups are nevertheless calculated identically in every CRT.
    if (regime === 3) need(field);
    if (cst && CONTRIBUTION_PERCENT.includes(cst)) {
      need(rateField);
      need('pisCofinsBaseMode');
    } else if (cst && !CONTRIBUTION_WITHOUT_VALUE.includes(cst)) {
      add(field, 'TAX_COMBINATION_UNSUPPORTED');
    } else if (
      codes[rateField] != null &&
      (!cst || (rate(rateField) ?? 0n) !== 0n)
    ) {
      add(rateField, 'TAX_PARAMETER_INAPPLICABLE');
    }
  }

  // Use the same civil date that the XML emits, including the western UFs.
  const day = fiscalTaxRuleDay(context);
  if (regime === 3) {
    const cst = codes.cstIbsCbs;
    const classification = codes.cClassTrib
      ? IBS_CBS_NFCE_CLASSIFICATIONS[codes.cClassTrib]
      : undefined;
    if (codes.cClassTrib && (!classification || classification.cst !== cst))
      add('cClassTrib', 'IBS_CBS_CLASSIFICATION_INVALID');
    if (
      classification &&
      day &&
      (classification.validFrom > day ||
        (classification.validUntil !== null && classification.validUntil < day))
    )
      add('cClassTrib', 'IBS_CBS_CLASSIFICATION_EXPIRED');
    if (classification?.requiresAdditionalGroups)
      add('cClassTrib', 'TAX_COMBINATION_UNSUPPORTED');
    if (cst && !['000', '200', '410'].includes(cst))
      add('cstIbsCbs', 'TAX_COMBINATION_UNSUPPORTED');
    if (cst === '000' || cst === '200') {
      for (const field of ['ibsUfRate', 'ibsMunRate', 'cbsRate'] as const)
        need(field);
      // Source: NT2025.002 v1.52 UB18-10, UB37-10, UB56-10. Validate input,
      // not a default: missing accountant configuration is still a blocker.
      for (const [field, expected] of [
        ['ibsUfRate', period.rates.ibsUf],
        ['ibsMunRate', period.rates.ibsMun],
        ['cbsRate', period.rates.cbs],
      ] as const) {
        if (
          expected !== null &&
          rate(field) !== null &&
          rate(field) !== BigInt(expected.replace('.', ''))
        )
          add(field, 'IBS_CBS_RATE_MISMATCH');
      }
      if (cst === '200') {
        need('ibsReduction');
        need('cbsReduction');
        if (classification)
          for (const [field, expected] of [
            ['ibsReduction', classification.ibsReduction],
            ['cbsReduction', classification.cbsReduction],
          ] as const) {
            const parsed = readFiscalRate(expected);
            if (
              'value' in parsed &&
              parsed.value &&
              rate(field) !== null &&
              rate(field) !== BigInt(parsed.value.replace('.', ''))
            )
              add(field, 'IBS_CBS_REDUCTION_MISMATCH');
          }
      } else {
        for (const field of ['ibsReduction', 'cbsReduction'] as const)
          if ((rate(field) ?? 0n) !== 0n)
            add(field, 'TAX_PARAMETER_INAPPLICABLE');
      }
    } else if (cst === '410') {
      for (const field of [
        'ibsUfRate',
        'ibsMunRate',
        'cbsRate',
        'ibsReduction',
        'cbsReduction',
      ] as const)
        if ((rate(field) ?? 0n) !== 0n)
          add(field, 'TAX_PARAMETER_INAPPLICABLE');
    }
  }
  if (regime !== 3) {
    // Historical catalogs can retain the classification for a future CRT
    // change. Tax amounts for the 2026 Simples regimes cannot be accepted
    // and then silently discarded by the emitter.
    for (const field of [
      'ibsUfRate',
      'ibsMunRate',
      'cbsRate',
      'ibsReduction',
      'cbsReduction',
    ] as const) {
      if (codes[field] != null) add(field, 'TAX_PARAMETER_INAPPLICABLE');
    }
  }
  return issues;
}

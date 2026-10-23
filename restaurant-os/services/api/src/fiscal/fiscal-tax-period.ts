import { issuedAtForState } from './emission/nfce-format';
import { isBrazilianState } from './fiscal-profile-rules';

export type FiscalTaxContext = {
  state?: string | null;
  date?: Date;
  taxRegime?: number | null;
};

export const FISCAL_TAX_PERIOD_ISSUES = [
  'CBS_REFERENCE_RATE_PENDING',
  'RTC_2027_REGIME_RULES_PENDING',
  'RTC_2027_CALCULATION_PENDING',
  'RTC_PERIOD_NOT_IMPLEMENTED',
  'TAX_ISSUANCE_CONTEXT_INVALID',
] as const;
export type FiscalTaxPeriodIssue = (typeof FISCAL_TAX_PERIOD_ISSUES)[number];
export type FiscalTaxPeriodBlocker = {
  reason: FiscalTaxPeriodIssue;
  owner: 'REGULATOR' | 'MAWALL';
};
export type FiscalTaxPeriod = {
  periodId: 'RTC_2026' | 'RTC_2027_2028' | 'NOT_IMPLEMENTED';
  effectiveFrom: string | null;
  effectiveThrough: string | null;
  /** Published nominal percentages, not defaults for a taxpayer's catalog. */
  rates: {
    ibsUf: string | null;
    ibsMun: string | null;
    cbs: string | null;
  };
  contributions: 'PIS_COFINS_2026' | 'ENDED_2027' | 'NOT_IMPLEMENTED';
  totalComposition:
    'RTC_INFORMATIONAL_2026' | 'RTC_INCLUDED_IN_PRODUCT' | 'NOT_IMPLEMENTED';
  blockers: FiscalTaxPeriodBlocker[];
};

export function isFiscalTaxPeriodIssue(
  reason: string,
): reason is FiscalTaxPeriodIssue {
  return (FISCAL_TAX_PERIOD_ISSUES as readonly string[]).includes(reason);
}

/** Same civil day as dhEmi. Catalog validation may have no issuance date. */
export function fiscalTaxRuleDay(
  context: FiscalTaxContext,
): string | undefined {
  const state = context.state ?? '';
  if (
    !(context.date instanceof Date) ||
    !Number.isFinite(context.date.getTime()) ||
    !isBrazilianState(state)
  )
    return undefined;
  return issuedAtForState(context.date, state).slice(0, 10);
}

/**
 * This registry is code-reviewed legal data, never a provider/accountant input.
 * IT2025.002 v1.70 and LC214 arts.344/347: IBS .05 + .05 in 2027/28;
 * the published CBS table still says "aguarda legislacao" (checked 2026-10-23).
 * NT2026.008 v1.00: in 2027 RTC is already in vProd; do not add it to vNFTot.
 * Known rates alone do not establish a supported calculation or CRT treatment.
 */
export function fiscalTaxPeriod(context: FiscalTaxContext): FiscalTaxPeriod {
  const day = fiscalTaxRuleDay(context);
  if (context.date !== undefined && !day) {
    return {
      periodId: 'NOT_IMPLEMENTED',
      effectiveFrom: null,
      effectiveThrough: null,
      rates: { ibsUf: null, ibsMun: null, cbs: null },
      contributions: 'NOT_IMPLEMENTED',
      totalComposition: 'NOT_IMPLEMENTED',
      blockers: [{ reason: 'TAX_ISSUANCE_CONTEXT_INVALID', owner: 'MAWALL' }],
    };
  }
  if (day && day < '2026-01-01') {
    return {
      periodId: 'NOT_IMPLEMENTED',
      effectiveFrom: null,
      effectiveThrough: '2025-12-31',
      rates: { ibsUf: null, ibsMun: null, cbs: null },
      contributions: 'NOT_IMPLEMENTED',
      totalComposition: 'NOT_IMPLEMENTED',
      blockers: [{ reason: 'RTC_PERIOD_NOT_IMPLEMENTED', owner: 'MAWALL' }],
    };
  }
  if (!day || day < '2027-01-01') {
    return {
      periodId: 'RTC_2026',
      effectiveFrom: '2026-01-01',
      effectiveThrough: '2026-12-31',
      rates: { ibsUf: '0.1000', ibsMun: '0.0000', cbs: '0.9000' },
      contributions: 'PIS_COFINS_2026',
      totalComposition: 'RTC_INFORMATIONAL_2026',
      blockers: [],
    };
  }
  if (day <= '2028-12-31') {
    return {
      periodId: 'RTC_2027_2028',
      effectiveFrom: '2027-01-01',
      effectiveThrough: '2028-12-31',
      rates: { ibsUf: '0.0500', ibsMun: '0.0500', cbs: null },
      contributions: 'ENDED_2027',
      totalComposition: 'RTC_INCLUDED_IN_PRODUCT',
      blockers: [
        context.taxRegime === 3
          ? { reason: 'CBS_REFERENCE_RATE_PENDING', owner: 'REGULATOR' }
          : { reason: 'RTC_2027_REGIME_RULES_PENDING', owner: 'REGULATOR' },
        { reason: 'RTC_2027_CALCULATION_PENDING', owner: 'MAWALL' },
      ],
    };
  }
  return {
    periodId: 'NOT_IMPLEMENTED',
    effectiveFrom: '2029-01-01',
    effectiveThrough: null,
    rates: { ibsUf: null, ibsMun: null, cbs: null },
    contributions: 'NOT_IMPLEMENTED',
    totalComposition: 'NOT_IMPLEMENTED',
    blockers: [{ reason: 'RTC_PERIOD_NOT_IMPLEMENTED', owner: 'MAWALL' }],
  };
}

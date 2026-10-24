import {
  readFiscalRate,
  type FiscalCodes,
  type FiscalRateField,
} from '../fiscal-codes';
import { centsToDecimal } from './nfce-format';
import { fiscalTaxPeriod } from '../fiscal-tax-period';
import { isBrazilianState } from '../fiscal-profile-rules';

export class NfceTaxCalculationError extends Error {}

const RATE_DENOMINATOR = 1_000_000n;
/** Half up on nonnegative exact integers, independent of binary floating point. */
function roundedRatio(numerator: bigint, denominator: bigint): bigint {
  return (numerator + denominator / 2n) / denominator;
}
function scaledRate(codes: FiscalCodes, field: FiscalRateField): bigint {
  const raw = codes[field];
  if (raw == null)
    throw new Error(`Missing validated fiscal parameter: ${field}`);
  const parsed = readFiscalRate(raw);
  if ('error' in parsed || parsed.value === null)
    throw new Error(`Invalid validated fiscal parameter: ${field}`);
  return BigInt(parsed.value.replace('.', ''));
}
function rateText(rate: bigint): string {
  return `${rate / 10_000n}.${String(rate % 10_000n).padStart(4, '0')}`;
}
function monetary(value: bigint): string {
  if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER))
    throw new NfceTaxCalculationError(
      'Fiscal calculated amount outside safe cents range',
    );
  return centsToDecimal(Number(value));
}
function tax(base: bigint, rate: bigint): bigint {
  return roundedRatio(base * rate, RATE_DENOMINATOR);
}
function reduced(base: bigint, rate: bigint): bigint {
  return roundedRatio(base * (RATE_DENOMINATOR - rate), RATE_DENOMINATOR);
}

/** Codes must first pass fiscalTaxIssues. Base includes allocated discount and expenses. */
export function calculateNfceItemTaxes(
  codes: FiscalCodes,
  regime: number,
  netCents: number,
  context: { date: Date; state: string },
): Record<string, string> {
  if (
    !context ||
    !(context.date instanceof Date) ||
    !Number.isFinite(context.date.getTime()) ||
    !isBrazilianState(context.state)
  )
    throw new NfceTaxCalculationError(
      'Fiscal issuance date and UF are required',
    );
  const period = fiscalTaxPeriod({ ...context, taxRegime: regime });
  if (period.blockers.length > 0)
    throw new NfceTaxCalculationError(
      `Fiscal calculation pending: ${period.blockers.map(({ reason }) => reason).join(', ')}`,
    );
  if (!Number.isSafeInteger(netCents) || netCents < 0)
    throw new NfceTaxCalculationError('Invalid fiscal tax base');
  const net = BigInt(netCents);
  const fields: Record<string, string> = {};
  const icms = regime === 1 || regime === 4 ? codes.csosn : codes.cstIcms;
  let icmsValue = 0n;
  let fcpValue = 0n;
  if (codes.icmsBenefitCode)
    fields.codigo_beneficio_fiscal = codes.icmsBenefitCode;
  if (['00', '20', '90', '900'].includes(icms ?? '')) {
    const reduction =
      codes.icmsBaseReduction == null
        ? 0n
        : scaledRate(codes, 'icmsBaseReduction');
    const base = reduced(net, reduction);
    const rate = scaledRate(codes, 'icmsRate');
    icmsValue = tax(base, rate);
    fields.icms_modalidade_base_calculo = '3';
    fields.icms_base_calculo = monetary(base);
    if (icms !== '00') fields.icms_reducao_base_calculo = rateText(reduction);
    fields.icms_aliquota = rateText(rate);
    fields.icms_valor = monetary(icmsValue);
    const fcpRate = scaledRate(codes, 'fcpRate');
    if (fcpRate > 0n) {
      const fcpBase =
        icms === '00'
          ? base
          : reduced(net, scaledRate(codes, 'fcpBaseReduction'));
      fcpValue = tax(fcpBase, fcpRate);
      if (icms !== '00') fields.fcp_base_calculo = monetary(fcpBase);
      fields.fcp_percentual = rateText(fcpRate);
      fields.fcp_valor = monetary(fcpValue);
    }
  }
  const contributionBase =
    net -
    (codes.pisCofinsBaseMode === 'NET_OF_ICMS' ||
    codes.pisCofinsBaseMode === 'NET_OF_ICMS_FCP'
      ? icmsValue
      : 0n) -
    (codes.pisCofinsBaseMode === 'NET_OF_ICMS_FCP' ? fcpValue : 0n);
  let contributions = 0n;
  for (const name of ['pis', 'cofins'] as const) {
    const cst = codes[`${name}Cst`];
    if (!cst) continue;
    fields[`${name}_situacao_tributaria`] = cst;
    if (['01', '02', '49', '99'].includes(cst)) {
      const rate = scaledRate(codes, `${name}Rate`);
      const value = tax(contributionBase, rate);
      fields[`${name}_base_calculo`] = monetary(contributionBase);
      fields[`${name}_aliquota_porcentual`] = rateText(rate);
      fields[`${name}_valor`] = monetary(value);
      contributions += value;
    }
  }
  if (regime === 3) {
    fields.ibs_cbs_situacao_tributaria = String(codes.cstIbsCbs);
    fields.ibs_cbs_classificacao_tributaria = String(codes.cClassTrib);
    if (codes.cstIbsCbs === '000' || codes.cstIbsCbs === '200') {
      // Preserved 2026-only calculation. NT2026.008 removes UB16-10;
      // the 2027 gross-price/base calculation must not reuse this formula.
      const base = net - icmsValue - fcpValue - contributions;
      fields.ibs_cbs_base_calculo = monetary(base);
      let ibsTotal = 0n;
      for (const [prefix, rateField, reductionField] of [
        ['ibs_uf', 'ibsUfRate', 'ibsReduction'],
        ['ibs_mun', 'ibsMunRate', 'ibsReduction'],
        ['cbs', 'cbsRate', 'cbsReduction'],
      ] as const) {
        const rate = scaledRate(codes, rateField);
        let effective = rate;
        fields[`${prefix}_aliquota`] = rateText(rate);
        if (codes.cstIbsCbs === '200') {
          const reduction = scaledRate(codes, reductionField);
          effective = reduced(rate, reduction);
          fields[`${prefix}_percentual_reducao_aliquota`] = rateText(reduction);
          fields[`${prefix}_aliquota_efetiva`] = rateText(effective);
        }
        const value = tax(base, effective);
        fields[`${prefix}_valor`] = monetary(value);
        if (prefix !== 'cbs') ibsTotal += value;
      }
      fields.ibs_valor_total = monetary(ibsTotal);
    }
  }
  return fields;
}

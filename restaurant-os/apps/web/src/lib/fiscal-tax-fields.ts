/** Accountant-supplied parameters; the browser never infers a tax rate. */
export const FISCAL_TAX_FIELDS = [
  "icmsRate",
  "icmsBaseReduction",
  "fcpRate",
  "fcpBaseReduction",
  "icmsBenefitCode",
  "pisCst",
  "pisRate",
  "cofinsCst",
  "cofinsRate",
  "pisCofinsBaseMode",
  "ibsUfRate",
  "ibsMunRate",
  "cbsRate",
  "ibsReduction",
  "cbsReduction",
] as const;

export type FiscalTaxField = (typeof FISCAL_TAX_FIELDS)[number];

export const FISCAL_RATE_FIELDS: ReadonlySet<string> = new Set([
  "icmsRate",
  "icmsBaseReduction",
  "fcpRate",
  "fcpBaseReduction",
  "pisRate",
  "cofinsRate",
  "ibsUfRate",
  "ibsMunRate",
  "cbsRate",
  "ibsReduction",
  "cbsReduction",
]);

export const FISCAL_TAX_CSV_FIELDS = {
  ICMS_ALIQUOTA: "icmsRate",
  ICMS_REDUCAO_BASE: "icmsBaseReduction",
  FCP_ALIQUOTA: "fcpRate",
  FCP_REDUCAO_BASE: "fcpBaseReduction",
  ICMS_BENEFICIO: "icmsBenefitCode",
  PIS_CST: "pisCst",
  PIS_ALIQUOTA: "pisRate",
  COFINS_CST: "cofinsCst",
  COFINS_ALIQUOTA: "cofinsRate",
  PIS_COFINS_BASE: "pisCofinsBaseMode",
  IBS_UF_ALIQUOTA: "ibsUfRate",
  IBS_MUN_ALIQUOTA: "ibsMunRate",
  CBS_ALIQUOTA: "cbsRate",
  IBS_REDUCAO: "ibsReduction",
  CBS_REDUCAO: "cbsReduction",
} as const satisfies Record<string, FiscalTaxField>;

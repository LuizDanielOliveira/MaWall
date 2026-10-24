import { apiFetch, fetchBlob, fetchCsv, type DocumentEnvelope } from "./api";
import {
  FISCAL_TAX_FIELDS,
  type FiscalTaxField,
  type FISCAL_TAX_CSV_FIELDS,
} from "./fiscal-tax-fields";

/**
 * O CADASTRO FISCAL DA FILIAL NO PAINEL (nota fiscal, passo F1): o emitente,
 * os codigos por categoria com excecao por produto (D7), o CSV do contador e
 * a prontidao para ligar a nota.
 *
 * Estas chamadas NAO moram no objeto `api` de `lib/api.ts` pelo mesmo motivo
 * do recibo da corrida e das ocorrencias: aquele modulo viaja no fecho
 * estatico de toda rota do painel, e Configuracoes encosta no teto de script.
 * Aqui elas chegam so com a aba "Nota fiscal" e com o painel fiscal do
 * produto, os dois buscados por `import()`, pelo mesmo `apiFetch` (sessao,
 * CSRF, renovacao do token, tempo limite, chave de idempotencia).
 *
 * As rotas sao as de `services/api/src/fiscal/fiscal.controller.ts`; o
 * contrato `api-routes-exist-contract.test.mjs` cruza cada caminho daqui com
 * o decorator do servidor.
 *
 * UM GESTO, UMA CHAVE: quem grava passa a chave do gesto (o duplo clique e a
 * retentativa depois de um timeout levam a mesma, e o servidor grava uma vez).
 */

/** Os codigos que a categoria e o produto guardam, na ordem do leiaute. */
export const FISCAL_CODE_FIELDS = [
  "ncm",
  "cfop",
  "csosn",
  "cstIcms",
  "cest",
  "origin",
  "unit",
  "cClassTrib",
  "cstIbsCbs",
  ...FISCAL_TAX_FIELDS,
] as const;

export type FiscalCodeField = (typeof FISCAL_CODE_FIELDS)[number];
export type ProductFiscalField = FiscalCodeField | "gtin";

export type FiscalTaxIssue = { field: ProductFiscalField; reason: string };

export type FiscalCodes = Partial<Record<FiscalTaxField, string | null>> & {
  ncm: string | null;
  cfop: string | null;
  csosn: string | null;
  cstIcms: string | null;
  cest: string | null;
  origin: number | null;
  unit: string | null;
  cClassTrib: string | null;
  cstIbsCbs: string | null;
};

export type ProductFiscalCodes = FiscalCodes & { gtin: string | null };

export type FiscalCodeSource = "MANUAL" | "SUGGESTED" | "CSV_IMPORT";
export type SefazEnvironment = "HOMOLOGACAO" | "PRODUCAO";
export type NonProductLineMode = "OMIT" | "OTHER_EXPENSES" | "ITEM";
export type NonProductLineKey = "SERVICE_FEE" | "DELIVERY_FEE" | "RESIDUAL";

export type FiscalIssuanceCeiling = {
  open: boolean;
  environment: "homologation" | "production";
  productionAllowed: boolean;
};

/** O que o PUT do emitente grava (cada campo e opcional; `null` limpa). */
export type FiscalProfileFields = {
  cnpj: string | null;
  stateRegistration: string | null;
  taxRegime: number | null;
  legalName: string | null;
  tradeName: string | null;
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressDistrict: string | null;
  addressPostalCode: string | null;
  cityIbgeCode: string | null;
  cityName: string | null;
  state: string | null;
  nfceSeries: number;
  sefazEnvironment: SefazEnvironment;
  serviceFeeMode: NonProductLineMode;
  deliveryFeeMode: NonProductLineMode;
  residualLineMode: NonProductLineMode;
  nonProductLineCodes: Partial<
    Record<
      NonProductLineKey,
      Partial<Record<FiscalCodeField, string | number | null>>
    >
  > | null;
};

export type FiscalProfileField = keyof FiscalProfileFields;

/** `GET /fiscal/profile`: o emitente como esta, com o que falta e o teto D9. */
export type FiscalProfile = FiscalProfileFields & {
  exists: boolean;
  missingFields: string[];
  issuerProvider: "FOCUS_NFE";
  issuerCompanyRegistered: boolean;
  certificateValidUntil: string | null;
  issuanceEnabledAt: string | null;
  updatedAt: string | null;
  ceiling: FiscalIssuanceCeiling;
};

export type FiscalProfilePatch = Partial<FiscalProfileFields>;

/** `GET /fiscal/postal-codes/:cep`: o endereco com o codigo IBGE do municipio. */
export type FiscalPostalCodeAddress = {
  postalCode: string;
  street: string | null;
  district: string | null;
  cityName: string;
  state: string;
  cityIbgeCode: string | null;
};

export type NonProductLineGap = {
  line: NonProductLineKey;
  missingFields: FiscalCodeField[];
};

export type FiscalTaxPeriodIssue =
  | "CBS_REFERENCE_RATE_PENDING"
  | "RTC_2027_REGIME_RULES_PENDING"
  | "RTC_2027_CALCULATION_PENDING"
  | "RTC_PERIOD_NOT_IMPLEMENTED"
  | "TAX_ISSUANCE_CONTEXT_INVALID";
export type FiscalTaxPeriodBlocker = {
  reason: FiscalTaxPeriodIssue;
  owner: "REGULATOR" | "MAWALL";
};

/**
 * O QUE FALTA, e de quem: `BRANCH` o restaurante resolve; `MAWALL` a equipe
 * do MaWall resolve. A tela nunca pede ao restaurante o que nao e dele.
 */
export type FiscalBlocker =
  | {
      code: "TAX_CONFIGURATION_INVALID";
      owner: "BRANCH";
      count: number;
      products: { productId: string; name: string; issues: FiscalTaxIssue[] }[];
      lines: { line: NonProductLineKey; issues: FiscalTaxIssue[] }[];
    }
  | { code: "PROFILE_INCOMPLETE"; owner: "BRANCH"; fields: string[] }
  | { code: "NO_ACTIVE_PRODUCTS"; owner: "BRANCH" }
  | { code: "PRODUCTS_WITHOUT_CODES"; owner: "BRANCH"; count: number }
  | {
      code: "CODES_TO_CONFIRM";
      owner: "BRANCH";
      count: number;
      categories: number;
      products: number;
      affectedProducts: number;
    }
  | {
      code: "NON_PRODUCT_LINE_CODES_MISSING";
      owner: "BRANCH";
      lines: NonProductLineGap[];
    }
  | { code: "CERTIFICATE_MISSING"; owner: "BRANCH" }
  | { code: "CERTIFICATE_EXPIRED"; owner: "BRANCH" }
  | { code: "HOMOLOGATION_REQUIRED"; owner: "BRANCH" }
  | { code: "XML_STORAGE_UNAVAILABLE"; owner: "MAWALL" }
  | { code: "TAX_RULES_YEAR_UNSUPPORTED"; owner: "MAWALL" }
  | { code: FiscalTaxPeriodIssue; owner: "REGULATOR" | "MAWALL" }
  | { code: "PROVIDER_COMPANY_MISSING"; owner: "MAWALL" }
  /** A empresa existe na Focus, mas o token dela ainda nao esta no servidor. */
  | { code: "PROVIDER_TOKEN_MISSING"; owner: "MAWALL"; variable: string }
  | { code: "GLOBAL_CEILING_CLOSED"; owner: "MAWALL" }
  | { code: "PRODUCTION_NOT_RELEASED"; owner: "MAWALL" };

export type FiscalBlockerCode = FiscalBlocker["code"];

export type FiscalReadinessState =
  "ENABLED" | "READY_TO_ENABLE" | "NOT_ENABLED";

export type FiscalMissingProduct = {
  productId: string;
  name: string;
  categoryId: string | null;
  categoryName: string | null;
  reason: "NO_CATEGORY" | "MISSING_FIELDS";
  missingFields: FiscalCodeField[];
};

/** `GET /fiscal/readiness`: a prontidao da nota da filial. */
export type FiscalReadiness = {
  state: FiscalReadinessState;
  cadastroComplete: boolean;
  blockers: FiscalBlocker[];
  /** Optional while an older API is still serving this frontend. */
  taxRules?: {
    version: string;
    supportedThrough: string;
    changesFrom: string;
    emissionDate: string | null;
    status: "SUPPORTED" | "UPDATE_DUE" | "BLOCKED" | "UNSUPPORTED";
    owner: "MAWALL";
    /** Optional during rollout from the previous annual-validity contract. */
    periodId?: "RTC_2026" | "RTC_2027_2028" | "NOT_IMPLEMENTED";
    effectiveFrom?: string | null;
    effectiveThrough?: string | null;
    rates?: { ibsUf: string | null; ibsMun: string | null; cbs: string | null };
    contributions?: "PIS_COFINS_2026" | "ENDED_2027" | "NOT_IMPLEMENTED";
    totalComposition?:
      "RTC_INFORMATIONAL_2026" | "RTC_INCLUDED_IN_PRODUCT" | "NOT_IMPLEMENTED";
    blockers?: FiscalTaxPeriodBlocker[];
  };
  profile: {
    exists: boolean;
    missingFields: string[];
    taxRegime: number | null;
    sefazEnvironment: SefazEnvironment;
    certificateValidUntil: string | null;
    issuanceEnabledAt: string | null;
  };
  products: {
    active: number;
    covered: number;
    missingCount: number;
    missing: FiscalMissingProduct[];
    truncated: boolean;
  };
  categories: { total: number; withCodes: number; toConfirm: number };
  ceiling: FiscalIssuanceCeiling;
};

export type FiscalCategoryCodes = {
  taxIssues?: FiscalTaxIssue[];
  categoryId: string;
  name: string;
  isActive: boolean;
  codes: FiscalCodes | null;
  source: FiscalCodeSource | null;
  confirmedAt: string | null;
  toConfirm: boolean;
  updatedAt: string | null;
};

export type FiscalCategoryRow = FiscalCategoryCodes & { productCount: number };

export type FiscalProductView = {
  taxIssues?: FiscalTaxIssue[];
  productId: string;
  name: string;
  sku: string | null;
  isActive: boolean;
  categoryId: string | null;
  categoryName: string | null;
  /** O que o produto guarda (excecao). `null` = herda tudo. */
  own: (ProductFiscalCodes & { source: FiscalCodeSource }) | null;
  /** O que a nota leva: o proprio, e o vazio vindo da categoria. */
  effective: ProductFiscalCodes;
  inherited: FiscalCodeField[];
  missing: FiscalCodeField[];
  toConfirm: boolean;
};

/** `GET /fiscal/codes`. */
export type FiscalCodesList = {
  taxRegime: number | null;
  categories: FiscalCategoryRow[];
  products: FiscalProductView[];
};

/** `GET /fiscal/products/:id/codes` e a resposta das gravacoes do produto. */
export type FiscalProductDetail = FiscalProductView & {
  taxRegime: number | null;
  category: FiscalCategoryCodes | null;
};

export type FiscalCodeAction = "CREATE" | "UPDATE" | "CLEAR" | "UNCHANGED";

export type FiscalCategoryWrite = FiscalCategoryCodes & {
  action: FiscalCodeAction;
};

export type FiscalProductWrite = FiscalProductDetail & {
  action: FiscalCodeAction;
};

export type FiscalCsvColumn =
  | keyof typeof FISCAL_TAX_CSV_FIELDS
  | "TIPO"
  | "CATEGORIA"
  | "PRODUTO"
  | "SKU"
  | "NCM"
  | "CFOP"
  | "CSOSN"
  | "CST_ICMS"
  | "CEST"
  | "ORIGEM"
  | "UNIDADE"
  | "CCLASSTRIB"
  | "CST_IBS_CBS"
  | "GTIN";

export type FiscalCsvIssue = {
  /** Linha do arquivo; 0 para o arquivo inteiro. */
  line: number;
  code: string;
  column?: FiscalCsvColumn;
  field?: ProductFiscalField;
  reason?: string;
};

export type FiscalImportCounts = Record<FiscalCodeAction, number>;

export type FiscalImportItem = {
  line: number;
  kind: "CATEGORY" | "PRODUCT";
  id: string;
  name: string;
  action: FiscalCodeAction;
  changedFields: ProductFiscalField[];
};

/** A previa e a importacao devolvem o mesmo relatorio. */
export type FiscalImportReport = {
  sha256: string;
  applied: boolean;
  delimiter: ";" | ",";
  columns: FiscalCsvColumn[];
  ignoredColumns: string[];
  rowCount: number;
  errorCount: number;
  firstErrorLine: number | null;
  errors: FiscalCsvIssue[];
  importable: boolean;
  summary: { categories: FiscalImportCounts; products: FiscalImportCounts };
  items: FiscalImportItem[];
  itemsTruncated: boolean;
};

/** O corpo do PUT de codigos: campo ausente ou `null` fica vazio. */
export type FiscalCodesBody = Partial<
  Record<ProductFiscalField, string | number | null>
>;

export function readFiscalProfile(token: string, signal?: AbortSignal) {
  return apiFetch<FiscalProfile>(`/fiscal/profile`, { token, signal });
}

export function updateFiscalProfile(
  token: string,
  patch: FiscalProfilePatch,
  idempotencyKey: string,
) {
  return apiFetch<FiscalProfile>(`/fiscal/profile`, {
    token,
    method: "PUT",
    body: patch,
    idempotencyKey,
  });
}

export function lookupFiscalPostalCode(
  token: string,
  postalCode: string,
  signal?: AbortSignal,
) {
  return apiFetch<FiscalPostalCodeAddress>(
    `/fiscal/postal-codes/${encodeURIComponent(postalCode)}`,
    { token, signal },
  );
}

export function readFiscalReadiness(token: string, signal?: AbortSignal) {
  return apiFetch<FiscalReadiness>(`/fiscal/readiness`, { token, signal });
}

export function listFiscalCodes(token: string, signal?: AbortSignal) {
  return apiFetch<FiscalCodesList>(`/fiscal/codes`, { token, signal });
}

export function readProductFiscalCodes(
  token: string,
  productId: string,
  signal?: AbortSignal,
) {
  return apiFetch<FiscalProductDetail>(
    `/fiscal/products/${encodeURIComponent(productId)}/codes`,
    { token, signal },
  );
}

export function putCategoryFiscalCodes(
  token: string,
  categoryId: string,
  body: FiscalCodesBody,
  idempotencyKey: string,
) {
  return apiFetch<FiscalCategoryWrite>(
    `/fiscal/categories/${encodeURIComponent(categoryId)}/codes`,
    { token, method: "PUT", body, idempotencyKey },
  );
}

export function putProductFiscalCodes(
  token: string,
  productId: string,
  body: FiscalCodesBody,
  idempotencyKey: string,
) {
  return apiFetch<FiscalProductWrite>(
    `/fiscal/products/${encodeURIComponent(productId)}/codes`,
    { token, method: "PUT", body, idempotencyKey },
  );
}

/** Volta a herdar tudo da categoria. Repetir nao muda nada. */
export function clearProductFiscalCodes(
  token: string,
  productId: string,
  idempotencyKey: string,
) {
  return apiFetch<FiscalProductWrite>(
    `/fiscal/products/${encodeURIComponent(productId)}/codes`,
    { token, method: "DELETE", idempotencyKey },
  );
}

/** A previa do CSV do contador: o que o arquivo faria, sem gravar nada. */
export function previewFiscalImport(token: string, csv: string) {
  return apiFetch<FiscalImportReport>(`/fiscal/codes/import/preview`, {
    token,
    method: "POST",
    body: { csv },
  });
}

/**
 * Tudo ou nada. `expectedSha256` e o hash que a previa devolveu: o servidor
 * recusa (`FISCAL_CSV_CHANGED`) se o texto nao for o que a pessoa viu.
 */
export function importFiscalCodes(
  token: string,
  csv: string,
  expectedSha256: string,
  idempotencyKey: string,
) {
  return apiFetch<FiscalImportReport>(`/fiscal/codes/import`, {
    token,
    method: "POST",
    body: { csv, expectedSha256 },
    idempotencyKey,
  });
}

/** A chave de um gesto: prefixo do comando + nonce do gesto. */
export function fiscalGestureKey(command: string): string {
  const nonce =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}.${Math.random().toString(36).slice(2)}`;
  return `fiscal.${command}.${nonce}`;
}

// ---------------------------------------------------------------------------
// Ligar a nota (passo F6), cancelar (F4) e a nota na tela (F5).
// ---------------------------------------------------------------------------

export type FiscalCsc = { id: string; code: string };

/** `POST /fiscal/issuer/company`: o certificado, a senha e o CSC vao para a Focus. */
export type RegisterFiscalCompanyBody = {
  certificateBase64: string;
  certificatePassword: string;
  cscHomologation?: FiscalCsc | null;
  cscProduction?: FiscalCsc | null;
  nextHomologationNumber?: number | null;
  nextProductionNumber?: number | null;
  dryRun?: boolean;
};

export type RegisterFiscalCompanyResult = {
  dryRun: boolean;
  companyRef: string | null;
  certificateValidUntil: string | null;
  certificateCnpjMismatch: boolean;
  tokenVariables: Array<{
    environment: SefazEnvironment;
    name: string;
    configured: boolean;
  }>;
};

export function registerFiscalCompany(
  token: string,
  body: RegisterFiscalCompanyBody,
) {
  return apiFetch<RegisterFiscalCompanyResult>(`/fiscal/issuer/company`, {
    token,
    method: "POST",
    body,
    // Fala com a Focus (ate 30 s).
    timeoutMs: 45_000,
  });
}

export function enableFiscalIssuance(token: string, idempotencyKey: string) {
  return apiFetch<FiscalReadiness>(`/fiscal/issuance/enable`, {
    token,
    method: "POST",
    idempotencyKey,
  });
}

export function disableFiscalIssuance(token: string, idempotencyKey: string) {
  return apiFetch<FiscalReadiness>(`/fiscal/issuance/disable`, {
    token,
    method: "POST",
    idempotencyKey,
  });
}

export type FiscalDocumentStatus =
  | "PENDING"
  | "PROCESSING"
  | "AUTHORIZED"
  | "CONTINGENCY"
  | "REJECTED"
  | "DENIED"
  | "CANCELLED"
  | "DISCARDED";

/** Espelho de `fiscal-document.view.ts` (o CPF ja vem mascarado). */
export type FiscalDocumentView = {
  id: string;
  billId: string;
  status: FiscalDocumentStatus;
  live: boolean;
  environment: SefazEnvironment;
  series: number | null;
  number: number | null;
  accessKey: string | null;
  authorizationProtocol: string | null;
  totalCents: number;
  recipient: { kind: "CPF" | "CNPJ"; display: string } | null;
  presenceIndicator: number;
  statusCode: string | null;
  statusMessage: string | null;
  authorizedAt: string | null;
  cancellableUntil: string | null;
  cancelSecondsLeft: number;
  cancelledAt: string | null;
  xmlStored: boolean;
  danfeUrl: string | null;
  qrCodeUrl: string | null;
  createdAt: string;
};

export type FiscalDayList = {
  day: string;
  timezone: string;
  documents: FiscalDocumentView[];
  truncated: boolean;
  totals: Partial<
    Record<FiscalDocumentStatus, { count: number; totalCents: number }>
  >;
};

export function listFiscalDocuments(
  token: string,
  day: string | null,
  signal?: AbortSignal,
) {
  return apiFetch<FiscalDayList>(`/fiscal/documents`, {
    token,
    signal,
    query: day ? { day } : undefined,
  });
}

/** O CSV do contador do dia, como o servidor monta (`;` e BOM para o Excel). */
export function fiscalDocumentsCsv(day: string) {
  return fetchCsv(`/fiscal/documents.csv?day=${encodeURIComponent(day)}`);
}

export function fiscalDocumentsMonthCsv(month: string) {
  return fetchCsv(`/fiscal/documents.csv?month=${encodeURIComponent(month)}`);
}

export function fiscalDocumentsZip(month: string) {
  return fetchBlob(`/fiscal/documents.zip?month=${encodeURIComponent(month)}`);
}

export type FiscalAlertCode =
  | "CERTIFICATE_EXPIRED"
  | "CERTIFICATE_EXPIRING"
  | "DOCUMENTS_REJECTED"
  | "DOCUMENTS_REPEATEDLY_REJECTED"
  | "DOCUMENTS_PENDING"
  | "DELIVERY_AWAITS_RECIPIENT"
  | "XML_MISSING"
  | "XML_STORAGE_UNAVAILABLE";

export type FiscalAlerts = {
  checkedAt: string;
  certificate: { validUntil: string; daysRemaining: number } | null;
  alerts: Array<{
    code: FiscalAlertCode;
    severity: "warning" | "error";
    count: number;
    documentIds: string[];
    billIds?: string[];
  }>;
  truncated: boolean;
};

export function readFiscalAlerts(token: string, signal?: AbortSignal) {
  return apiFetch<FiscalAlerts>("/fiscal/alerts", { token, signal });
}

export function emailFiscalDocument(
  token: string,
  documentId: string,
  emails: string[],
) {
  return apiFetch<{ queued: true }>(
    `/fiscal/documents/${encodeURIComponent(documentId)}/email`,
    { token, method: "POST", body: { emails }, timeoutMs: 45_000 },
  );
}

export type FiscalCompanyLookup = {
  cnpj: string;
  legalName: string | null;
  tradeName: string | null;
  addressPostalCode: string | null;
  addressStreet: string | null;
  addressNumber: string | null;
  addressComplement: string | null;
  addressDistrict: string | null;
  cityName: string | null;
  cityIbgeCode: string | null;
  state: string | null;
  stateRegistration?: string | null;
};

export function lookupFiscalCompany(token: string, cnpj: string) {
  return apiFetch<FiscalCompanyLookup>(
    `/fiscal/company-lookup/${encodeURIComponent(cnpj)}`,
    { token },
  );
}

export type FiscalNumberVoidInput = {
  series: number;
  firstNumber: number;
  lastNumber: number;
  reason: string;
};

export type FiscalNumberVoidView = Omit<FiscalNumberVoidInput, "reason"> & {
  id: string;
  year: number;
  environment: SefazEnvironment;
  status: "PROCESSING" | "UNKNOWN" | "AUTHORIZED" | "REJECTED";
  statusCode: string | null;
  statusMessage: string | null;
  protocol: string | null;
  xmlStored: boolean;
  createdAt: string;
  updatedAt: string;
};

export function listFiscalNumberVoids(token: string, signal?: AbortSignal) {
  return apiFetch<{ items: FiscalNumberVoidView[]; truncated: boolean }>(
    "/fiscal/number-voids",
    { token, signal },
  );
}

export function createFiscalNumberVoid(
  token: string,
  input: FiscalNumberVoidInput,
  idempotencyKey: string,
) {
  return apiFetch<FiscalNumberVoidView>("/fiscal/number-voids", {
    token,
    method: "POST",
    body: input,
    idempotencyKey,
    timeoutMs: 45_000,
  });
}

export function reconcileFiscalNumberVoid(token: string, id: string) {
  return apiFetch<FiscalNumberVoidView>(
    `/fiscal/number-voids/${encodeURIComponent(id)}/reconcile`,
    { token, method: "POST", timeoutMs: 45_000 },
  );
}

export function fiscalNumberVoidXml(id: string) {
  return fetchBlob(
    `/fiscal/number-voids/${encodeURIComponent(id)}/xml`,
    "application/xml",
  );
}

export function retryFiscalNumberVoid(token: string, id: string) {
  return apiFetch<FiscalNumberVoidView>(
    `/fiscal/number-voids/${encodeURIComponent(id)}/retry`,
    { token, method: "POST", timeoutMs: 45_000 },
  );
}

export function cancelFiscalDocument(
  token: string,
  documentId: string,
  reason: string,
) {
  return apiFetch<FiscalDocumentView>(
    `/fiscal/documents/${encodeURIComponent(documentId)}/cancel`,
    { token, method: "POST", body: { reason }, timeoutMs: 45_000 },
  );
}

export function reissueFiscalDocument(token: string, billId: string) {
  return apiFetch<FiscalReissueResult>(
    `/fiscal/bills/${encodeURIComponent(billId)}/reissue`,
    { token, method: "POST", timeoutMs: 45_000 },
  );
}

/** `GET /fiscal/bills/:billId/document`: a nota da conta e o historico. */
export type BillFiscalDocument = {
  billId: string;
  /** A filial esta com a nota ligada (sem isto o quadro nem aparece). */
  enabled: boolean;
  current: FiscalDocumentView | null;
  history: FiscalDocumentView[];
};

/** The result of the attempt is separate from the persisted fiscal status. */
export type FiscalReissueResult = BillFiscalDocument & {
  outcome:
    | "SKIPPED"
    | "WAITING"
    | "DISCARDED"
    | "ALREADY_DONE"
    | "AUTHORIZED"
    | "CONTINGENCY"
    | "REJECTED"
    | "DENIED"
    | "PENDING_RETRY";
  reason?: string;
  code?: string;
  rejection?: { code: string; message: string };
};

export function readBillFiscalDocument(
  token: string,
  billId: string,
  signal?: AbortSignal,
) {
  return apiFetch<BillFiscalDocument>(
    `/fiscal/bills/${encodeURIComponent(billId)}/document`,
    { token, signal },
  );
}

/** O "CPF na nota" antes de ela sair. */
export function recordFiscalRecipient(
  token: string,
  billId: string,
  taxId: string,
  idempotencyKey: string,
) {
  return apiFetch<BillFiscalDocument>(
    `/fiscal/bills/${encodeURIComponent(billId)}/recipient`,
    { token, method: "PUT", body: { taxId }, idempotencyKey },
  );
}

/** Espelho de `fiscal-danfe.service.ts`: o DANFE NFC-e como foi para a SEFAZ. */
export type NfceDanfeData = {
  emitter: {
    legalName: string;
    tradeName: string | null;
    cnpj: string;
    stateRegistration: string | null;
    address: string;
    city: string;
  };
  items: Array<{
    code: string;
    description: string;
    quantity: string;
    unit: string;
    unitPriceCents: number;
    totalCents: number;
  }>;
  itemCount: number;
  grossCents: number;
  discountCents: number;
  otherCents: number;
  totalCents: number;
  payments: Array<{ code: string; label: string; amountCents: number }>;
  changeCents: number;
  consumer: { kind: "CPF" | "CNPJ"; value: string } | null;
  number: number | null;
  series: number | null;
  issuedAt: string;
  accessKey: string | null;
  accessKeyGroups: string;
  protocol: string | null;
  authorizedAt: string | null;
  consultUrl: string | null;
  qrCodeUrl: string | null;
  environment: SefazEnvironment;
  contingency: boolean;
  approximateTaxesCents: number | null;
};

export function readNfceDanfe(token: string, documentId: string) {
  return apiFetch<DocumentEnvelope<NfceDanfeData>>(
    `/documents/nfce/${encodeURIComponent(documentId)}`,
    { token },
  );
}

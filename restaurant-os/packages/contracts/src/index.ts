export * from "./edge-print.js";
export * from "./customer-password.js";

export const CANONICAL_SCHEMA_VERSION = 1 as const;
export const PARTNER_API_VERSION = "1.0.0" as const;

export interface PartnerPage<T> {
  data: T[];
  page: { nextCursor: string | null; hasMore: boolean };
}

export interface PartnerPageQuery {
  limit?: number;
  cursor?: string;
  branchId?: string;
  from?: string;
  to?: string;
}

export interface PartnerBranch {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface PartnerProduct {
  id: string;
  branchId: string;
  categoryId: string | null;
  sku: string | null;
  type: string;
  name: string;
  description: string | null;
  priceCents: number;
  preparationTimeMinutes: number | null;
  isActive: boolean;
  isAvailable: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PartnerOrderItem {
  id: string;
  productId: string | null;
  quantity: number;
  unitPriceCents: number;
  status: string;
  sentAt: string | null;
  startedAt: string | null;
  readyAt: string | null;
  deliveredAt: string | null;
  cancelledAt: string | null;
}

export interface PartnerOrder {
  id: string;
  branchId: string;
  tableSessionId: string | null;
  channel: string;
  code: string;
  subtotalCents: number;
  totalCents: number;
  status: string;
  sentAt: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  items: PartnerOrderItem[];
}

export interface PartnerPayment {
  id: string;
  branchId: string;
  billId: string | null;
  cashRegisterId: string | null;
  method: string;
  amountCents: number;
  tenderedCents: number | null;
  changeCents: number | null;
  createdAt: string;
}

export interface PartnerProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  requestId?: string;
  code?: string;
  limit?: number | null;
  remaining?: number | null;
}

export const CANONICAL_ENTITY_TYPES = [
  "PRODUCT",
  "ORDER",
  "ORDER_ITEM",
  "PAYMENT",
  "FISCAL_DOCUMENT",
] as const;

export const CANONICAL_FISCAL_DOCUMENT_STATUSES = [
  "PROCESSING",
  "AUTHORIZED",
  "CANCELLED",
  "DENIED",
  "REJECTED",
  "UNKNOWN",
] as const;

export type CanonicalEntityType = (typeof CANONICAL_ENTITY_TYPES)[number];
export type CanonicalOperation = "UPSERT" | "DELETE";

export interface CanonicalProduct {
  name: string;
  sku?: string | null;
  barcode?: string | null;
  priceCents?: number | null;
  costCents?: number | null;
  active?: boolean | null;
  fiscal?: Record<string, unknown> | null;
}

export interface CanonicalOrder {
  reference?: string | null;
  status: string;
  channel?: string | null;
  subtotalCents?: number | null;
  totalCents?: number | null;
  placedAt?: string | null;
  customerReference?: string | null;
}

export interface CanonicalOrderItem {
  orderExternalId: string;
  productExternalId?: string | null;
  name: string;
  quantity: number;
  unitPriceCents: number;
  totalCents?: number | null;
}

export interface CanonicalPayment {
  orderExternalId?: string | null;
  fiscalDocumentExternalId?: string | null;
  method: string;
  status: string;
  amountCents: number;
  paidAt?: string | null;
}

export interface CanonicalFiscalDocument {
  reference?: string | null;
  type: "NFCE" | "NFE";
  status: (typeof CANONICAL_FISCAL_DOCUMENT_STATUSES)[number];
  environment: "sandbox" | "production" | "fixture" | "csv";
  accessKey?: string | null;
  series?: string | null;
  number?: string | null;
  totalCents?: number | null;
  issuedAt?: string | null;
  cancelledAt?: string | null;
}

export type CanonicalPayloadByType = {
  PRODUCT: CanonicalProduct;
  ORDER: CanonicalOrder;
  ORDER_ITEM: CanonicalOrderItem;
  PAYMENT: CanonicalPayment;
  FISCAL_DOCUMENT: CanonicalFiscalDocument;
};

export type CanonicalRecord = {
  entityType: CanonicalEntityType;
  externalId: string;
  reference?: string | null;
  operation: CanonicalOperation;
  schemaVersion: typeof CANONICAL_SCHEMA_VERSION;
  sourceUpdatedAt?: string | null;
  payload: Record<string, unknown>;
};

export type TypedCanonicalRecord<
  T extends CanonicalEntityType = CanonicalEntityType,
> = Omit<CanonicalRecord, "entityType" | "payload"> & {
  entityType: T;
  payload: CanonicalPayloadByType[T];
};

export type CanonicalPage = {
  records: CanonicalRecord[];
  nextCursor: string | null;
  watermark?: string | null;
  /**
   * Identificadores que o provedor espera de volta para parar de reentregar o
   * mesmo evento.
   *
   * Sobem junto com a pagina, e nao sao confirmados dentro do `pull`, porque a
   * ordem correta e PERSISTIR e so entao confirmar: confirmar antes faz um
   * evento se perder para sempre se a gravacao falhar depois. A lista traz
   * TODOS os eventos da pagina, inclusive os que este adapter ignora — evento
   * nao confirmado volta em todo ciclo e o custo do polling nunca cai.
   */
  acknowledgeTokens?: string[];
};

export class CanonicalContractError extends Error {
  readonly code = "CANONICAL_CONTRACT_INVALID";

  constructor(field: string) {
    super(`Campo canonico invalido: ${field}.`);
    this.name = "CanonicalContractError";
  }
}

export function parseCanonicalRecord(value: unknown): CanonicalRecord {
  const record = object(value, "record");
  const entityType = text(
    record.entityType,
    "entityType",
  ) as CanonicalEntityType;
  if (!CANONICAL_ENTITY_TYPES.includes(entityType)) invalid("entityType");
  const operation = text(record.operation, "operation") as CanonicalOperation;
  if (operation !== "UPSERT" && operation !== "DELETE") invalid("operation");
  if (record.schemaVersion !== CANONICAL_SCHEMA_VERSION)
    invalid("schemaVersion");
  const externalId = text(record.externalId, "externalId", 191);
  const reference = optionalTopLevelText(record.reference, "reference", 191);
  const sourceUpdatedAt = optionalTopLevelIso(
    record.sourceUpdatedAt,
    "sourceUpdatedAt",
  );
  const payload = object(record.payload, "payload");

  if (operation === "DELETE" && !sourceUpdatedAt) invalid("sourceUpdatedAt");
  validatePayload(entityType, payload, operation === "UPSERT");
  return {
    entityType,
    externalId,
    operation,
    schemaVersion: CANONICAL_SCHEMA_VERSION,
    payload,
    ...(reference !== undefined ? { reference } : {}),
    ...(sourceUpdatedAt !== undefined ? { sourceUpdatedAt } : {}),
  };
}

function validatePayload(
  type: CanonicalEntityType,
  payload: Record<string, unknown>,
  requireFields: boolean,
) {
  if (type === "PRODUCT") {
    if (requireFields) text(payload.name, "payload.name", 240);
    optionalTextField(payload, "sku", 191);
    optionalTextField(payload, "barcode", 191);
    optionalMoneyField(payload, "priceCents");
    optionalMoneyField(payload, "costCents");
    optional(payload, "active", "payload.active", (item) =>
      boolean(item, "payload.active"),
    );
    optional(payload, "fiscal", "payload.fiscal", (item) =>
      object(item, "payload.fiscal"),
    );
    return;
  }
  if (type === "ORDER") {
    if (requireFields) text(payload.status, "payload.status", 64);
    optionalTextField(payload, "reference", 191);
    optionalTextField(payload, "channel", 64);
    optionalMoneyField(payload, "subtotalCents");
    optionalMoneyField(payload, "totalCents");
    optionalIsoField(payload, "placedAt");
    optionalTextField(payload, "customerReference", 191);
    return;
  }
  if (type === "ORDER_ITEM") {
    if (requireFields) {
      text(payload.orderExternalId, "payload.orderExternalId", 191);
      text(payload.name, "payload.name", 240);
      positiveInteger(payload.quantity, "payload.quantity");
      money(payload.unitPriceCents, "payload.unitPriceCents");
    }
    optionalTextField(payload, "productExternalId", 191);
    optionalMoneyField(payload, "totalCents");
    return;
  }
  if (type === "PAYMENT") {
    if (requireFields) {
      text(payload.method, "payload.method", 64);
      text(payload.status, "payload.status", 64);
      money(payload.amountCents, "payload.amountCents");
    }
    optionalTextField(payload, "orderExternalId", 191);
    optionalTextField(payload, "fiscalDocumentExternalId", 191);
    optionalIsoField(payload, "paidAt");
    return;
  }
  const fiscal = payload as Record<string, unknown>;
  if (requireFields || own(fiscal, "type")) {
    if (fiscal.type !== "NFCE" && fiscal.type !== "NFE") {
      invalid("payload.type");
    }
  }
  if (requireFields || own(fiscal, "status")) {
    if (
      typeof fiscal.status !== "string" ||
      !CANONICAL_FISCAL_DOCUMENT_STATUSES.includes(
        fiscal.status as (typeof CANONICAL_FISCAL_DOCUMENT_STATUSES)[number],
      )
    ) {
      invalid("payload.status");
    }
  }
  if (requireFields || own(fiscal, "environment")) {
    if (
      typeof fiscal.environment !== "string" ||
      !["sandbox", "production", "fixture", "csv"].includes(fiscal.environment)
    ) {
      invalid("payload.environment");
    }
  }
  optionalTextField(fiscal, "reference", 191);
  optional(fiscal, "accessKey", "payload.accessKey", (item) =>
    fiscalAccessKey(item),
  );
  optional(fiscal, "series", "payload.series", (item) =>
    fiscalIntegerText(item, "payload.series"),
  );
  optional(fiscal, "number", "payload.number", (item) =>
    fiscalIntegerText(item, "payload.number"),
  );
  optionalMoneyField(fiscal, "totalCents");
  optionalIsoField(fiscal, "issuedAt");
  optionalIsoField(fiscal, "cancelledAt");
}

function object(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    invalid(field);
  return value as Record<string, unknown>;
}

function text(value: unknown, field: string, max = 64): string {
  if (
    typeof value !== "string" ||
    value.trim() !== value ||
    value.length < 1 ||
    value.length > max
  ) {
    invalid(field);
  }
  return value;
}

function money(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) invalid(field);
  return Number(value);
}

function positiveInteger(value: unknown, field: string) {
  if (!Number.isSafeInteger(value) || Number(value) <= 0) invalid(field);
}

function iso(value: unknown, field: string) {
  const parsed = text(value, field, 64);
  const date = new Date(parsed);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== parsed)
    invalid(field);
  return parsed;
}

function boolean(value: unknown, field: string) {
  if (typeof value !== "boolean") invalid(field);
  return value;
}

function fiscalAccessKey(value: unknown) {
  const accessKey = text(value, "payload.accessKey", 44);
  if (!/^\d{44}$/.test(accessKey)) invalid("payload.accessKey");
  return accessKey;
}

function fiscalIntegerText(value: unknown, field: string) {
  const parsed = text(value, field, 20);
  if (!/^\d+$/.test(parsed)) invalid(field);
  return parsed;
}

function optionalTextField(
  source: Record<string, unknown>,
  key: string,
  max: number,
) {
  return optional(source, key, `payload.${key}`, (item) =>
    text(item, `payload.${key}`, max),
  );
}

function optionalMoneyField(source: Record<string, unknown>, key: string) {
  return optional(source, key, `payload.${key}`, (item) =>
    money(item, `payload.${key}`),
  );
}

function optionalIsoField(source: Record<string, unknown>, key: string) {
  return optional(source, key, `payload.${key}`, (item) =>
    iso(item, `payload.${key}`),
  );
}

function optionalTopLevelText(value: unknown, field: string, max: number) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return text(value, field, max);
}

function optionalTopLevelIso(value: unknown, field: string) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return iso(value, field);
}

function optional<T>(
  source: Record<string, unknown>,
  key: string,
  field: string,
  parse: (value: unknown) => T,
): T | null | undefined {
  if (!own(source, key)) return undefined;
  const value = source[key];
  if (value === undefined) invalid(field);
  if (value === null) return null;
  return parse(value);
}

function own(source: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(source, key);
}

function invalid(field: string): never {
  throw new CanonicalContractError(field);
}

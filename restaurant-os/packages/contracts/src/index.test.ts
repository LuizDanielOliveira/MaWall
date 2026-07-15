import {
  CanonicalContractError,
  PARTNER_API_VERSION,
  parseCanonicalRecord,
} from "./index.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

assert(PARTNER_API_VERSION === "1.0.0", "partner API version drifted");

{
  const record = parseCanonicalRecord({
    entityType: "FISCAL_DOCUMENT",
    externalId: "doc-1",
    reference: "pedido-1",
    operation: "UPSERT",
    schemaVersion: 1,
    sourceUpdatedAt: "2026-07-14T12:00:00.000Z",
    payload: {
      type: "NFCE",
      status: "AUTHORIZED",
      environment: "sandbox",
      totalCents: 4200,
    },
  });
  assert(
    record.entityType === "FISCAL_DOCUMENT",
    "fiscal contract was not accepted",
  );
}

{
  let rejected = false;
  try {
    parseCanonicalRecord({
      entityType: "PAYMENT",
      externalId: "pay-1",
      operation: "UPSERT",
      schemaVersion: 1,
      payload: { method: "PIX", status: "PAID", amountCents: 10.5 },
    });
  } catch (error) {
    rejected = error instanceof CanonicalContractError;
  }
  assert(rejected, "floating point cents were accepted");
}

{
  let rejected = false;
  try {
    parseCanonicalRecord({
      entityType: "PRODUCT",
      externalId: "removed-without-ordering-clock",
      operation: "DELETE",
      schemaVersion: 1,
      payload: {},
    });
  } catch (error) {
    rejected = error instanceof CanonicalContractError;
  }
  assert(rejected, "delete without sourceUpdatedAt was accepted");
}

const validPayloads = {
  PRODUCT: {
    name: "Produto",
    sku: "SKU-1",
    barcode: "7891234567890",
    priceCents: 2500,
    costCents: 1000,
    active: true,
    fiscal: { ncm: "21069090" },
  },
  ORDER: {
    reference: "pedido-1",
    status: "OPEN",
    channel: "DELIVERY",
    subtotalCents: 2500,
    totalCents: 2500,
    placedAt: "2026-07-14T12:00:00.000Z",
    customerReference: "cliente-1",
  },
  ORDER_ITEM: {
    orderExternalId: "pedido-1",
    productExternalId: "produto-1",
    name: "Produto",
    quantity: 1,
    unitPriceCents: 2500,
    totalCents: 2500,
  },
  PAYMENT: {
    orderExternalId: "pedido-1",
    fiscalDocumentExternalId: "nfce-1",
    method: "PIX",
    status: "PAID",
    amountCents: 2500,
    paidAt: "2026-07-14T12:00:00.000Z",
  },
  FISCAL_DOCUMENT: {
    reference: "pedido-1",
    type: "NFCE",
    status: "AUTHORIZED",
    environment: "sandbox",
    accessKey: "12345678901234567890123456789012345678901234",
    series: "1",
    number: "42",
    totalCents: 2500,
    issuedAt: "2026-07-14T12:00:00.000Z",
    cancelledAt: null,
  },
} as const;

for (const [entityType, payload] of Object.entries(validPayloads)) {
  const parsed = parseCanonicalRecord(upsert(entityType, payload));
  assert(
    parsed.entityType === entityType,
    `${entityType} optionals were rejected`,
  );
}

const invalidPresentFields: Array<[string, unknown]> = [
  ["product sku", upsert("PRODUCT", { name: "Produto", sku: 123 })],
  ["product barcode", upsert("PRODUCT", { name: "Produto", barcode: " " })],
  ["product active", upsert("PRODUCT", { name: "Produto", active: "true" })],
  ["product fiscal", upsert("PRODUCT", { name: "Produto", fiscal: [] })],
  ["order reference", upsert("ORDER", { status: "OPEN", reference: {} })],
  ["order channel", upsert("ORDER", { status: "OPEN", channel: "" })],
  [
    "order customerReference",
    upsert("ORDER", { status: "OPEN", customerReference: 123 }),
  ],
  [
    "order item productExternalId",
    upsert("ORDER_ITEM", {
      orderExternalId: "order-1",
      productExternalId: 123,
      name: "Produto",
      quantity: 1,
      unitPriceCents: 100,
    }),
  ],
  [
    "order item total",
    upsert("ORDER_ITEM", {
      orderExternalId: "order-1",
      name: "Produto",
      quantity: 1,
      unitPriceCents: 100,
      totalCents: 100.5,
    }),
  ],
  [
    "payment orderExternalId",
    upsert("PAYMENT", {
      orderExternalId: [],
      method: "PIX",
      status: "PAID",
      amountCents: 100,
    }),
  ],
  [
    "payment fiscalDocumentExternalId",
    upsert("PAYMENT", {
      fiscalDocumentExternalId: "",
      method: "PIX",
      status: "PAID",
      amountCents: 100,
    }),
  ],
  [
    "payment paidAt",
    upsert("PAYMENT", {
      method: "PIX",
      status: "PAID",
      amountCents: 100,
      paidAt: "2026-07-14",
    }),
  ],
  [
    "fiscal accessKey",
    upsert("FISCAL_DOCUMENT", {
      type: "NFCE",
      status: "AUTHORIZED",
      environment: "sandbox",
      accessKey: "not-a-44-digit-access-key",
    }),
  ],
  [
    "fiscal series",
    upsert("FISCAL_DOCUMENT", {
      type: "NFCE",
      status: "AUTHORIZED",
      environment: "sandbox",
      series: 1,
    }),
  ],
  [
    "fiscal number",
    upsert("FISCAL_DOCUMENT", {
      type: "NFCE",
      status: "AUTHORIZED",
      environment: "sandbox",
      number: "N-42",
    }),
  ],
  [
    "fiscal status enum",
    upsert("FISCAL_DOCUMENT", {
      type: "NFCE",
      status: "AUTHORIZED_BY_PROVIDER",
      environment: "sandbox",
    }),
  ],
];

for (const [field, record] of invalidPresentFields) {
  expectContractRejection(record, `${field} invalid value was accepted`);
}

const optionalFields = {
  PRODUCT: ["sku", "barcode", "priceCents", "costCents", "active", "fiscal"],
  ORDER: [
    "reference",
    "channel",
    "subtotalCents",
    "totalCents",
    "placedAt",
    "customerReference",
  ],
  ORDER_ITEM: ["productExternalId", "totalCents"],
  PAYMENT: ["orderExternalId", "fiscalDocumentExternalId", "paidAt"],
  FISCAL_DOCUMENT: [
    "reference",
    "accessKey",
    "series",
    "number",
    "totalCents",
    "issuedAt",
    "cancelledAt",
  ],
} as const;

for (const [entityType, fields] of Object.entries(optionalFields)) {
  for (const field of fields) {
    expectContractRejection(
      upsert(entityType, {
        ...validPayloads[entityType as keyof typeof validPayloads],
        [field]: undefined,
      }),
      `${entityType}.${field} accepted an explicit undefined value`,
    );
  }
}

function upsert(entityType: string, payload: unknown) {
  return {
    entityType,
    externalId: `${entityType.toLowerCase()}-1`,
    operation: "UPSERT",
    schemaVersion: 1,
    payload,
  };
}

function expectContractRejection(record: unknown, message: string) {
  let rejected = false;
  try {
    parseCanonicalRecord(record);
  } catch (error) {
    rejected = error instanceof CanonicalContractError;
  }
  assert(rejected, message);
}

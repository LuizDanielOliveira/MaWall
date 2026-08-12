import assert from "node:assert/strict";
import test from "node:test";

import {
  menuResponseV1,
  orderResponseV1,
  quoteResponseV1,
  statusResponseV1,
  storeResponseV1,
  trackedOrderResponseV1,
} from "./src/public-response-schemas.ts";

const now = "2026-08-12T12:00:00.000Z";

test("os seis contratos publicos aceitam as projecoes atuais do backend", () => {
  const store = {
    name: "Casa Luiz",
    slug: "casa-luiz",
    logoUrl: null,
    currency: "BRL",
    coverUrl: null,
    description: "Comida de verdade",
    addressLabel: "Rua Um, 20",
    contactPhone: "+5511999999999",
    timezone: "America/Sao_Paulo",
    accentColor: "#aa3300",
    prepMinutes: { min: 20, max: 40 },
    notice: null,
    minOrderCents: 1_500,
    maxChangeCents: 10_000,
    maxOrderCents: 50_000,
    maxItems: 30,
    cartSession: "signed-session",
    fulfillment: { pickup: true, delivery: true },
    onlinePayment: { pix: "offered", requiredAboveCents: 20_000 },
  };
  assert.equal(storeResponseV1.parse(store), store);

  const menu = {
    etag: "content-etag",
    categories: [
      {
        id: "cat-1",
        name: "Pratos",
        items: [
          {
            id: "item-1",
            name: "Executivo",
            description: null,
            imageUrl: null,
            priceCents: 2_500,
            available: true,
            modifierGroups: [
              {
                id: "group-1",
                name: "Acompanhamento",
                description: null,
                minSelected: 1,
                maxSelected: 1,
                required: true,
                rule: "Escolha 1 opcao",
                options: [
                  {
                    id: "option-1",
                    name: "Arroz",
                    priceCents: 0,
                    available: true,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  assert.equal(menuResponseV1.parse(menu), menu);

  const status = { open: true };
  assert.equal(statusResponseV1.parse(status), status);

  const order = {
    trackingToken: "opaque-token",
    status: "PENDING_REVIEW",
    totalCents: 2_500,
    scheduledFor: now,
    payment: {
      chargeId: "charge-1",
      qrCodeText: "000201010212",
      qrCodeImageUrl: null,
      expiresAt: now,
    },
  };
  assert.equal(orderResponseV1.parse(order), order);

  const tracked = {
    journeyStep: "EM_PREPARO",
    promisedWindow: {
      from: "2026-08-12T12:20:00.000Z",
      to: "2026-08-12T12:40:00.000Z",
    },
    totalCents: 2_500,
    placedAt: now,
    rejectReason: null,
    paymentStatus: "PAID",
  };
  assert.equal(trackedOrderResponseV1.parse(tracked), tracked);
});

test("cotacao valida de retirada aceita endereco vazio sem aceitar campo ausente", () => {
  const pickupQuote = {
    address: { street: "", district: "", city: "", state: "", postalCode: "" },
    coordinate: null,
    precision: { source: "CEP_CENTROID", meters: 0, preciseEnough: false },
    delivery: {
      withinRange: true,
      feeCents: 0,
      distanceMeters: 0,
      etaMinutes: null,
      estimated: false,
    },
    coupon: { applied: false, code: null, discountCents: 0, rule: null },
    totals: {
      subtotalCents: 2_500,
      feeCents: 0,
      discountCents: 0,
      totalCents: 2_500,
    },
    quoteToken: "signed-pickup-quote",
  };

  assert.equal(quoteResponseV1.parse(pickupQuote), pickupQuote);
  assert.throws(() =>
    quoteResponseV1.parse({
      ...pickupQuote,
      address: { ...pickupQuote.address, street: undefined },
    }),
  );
});

test("contratos recusam enums novos, datas invalidas e filhos truncados", () => {
  assert.throws(() =>
    orderResponseV1.parse({
      trackingToken: "token",
      status: "UNKNOWN",
      totalCents: 1,
    }),
  );
  assert.throws(() =>
    trackedOrderResponseV1.parse({
      journeyStep: "ACEITO",
      totalCents: 1,
      placedAt: "ontem",
    }),
  );
  assert.throws(() =>
    menuResponseV1.parse({
      etag: "etag",
      categories: [{ id: "cat", name: "Nome", items: [{}] }],
    }),
  );
});

test("retry de pedido cancelado tem estado publico explicito", () => {
  const response = {
    trackingToken: "rotated-token",
    status: "CANCELLED_BY_CUSTOMER",
    totalCents: 2_500,
  };
  assert.equal(orderResponseV1.parse(response), response);
});

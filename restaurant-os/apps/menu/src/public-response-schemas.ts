import type {
  MenuCategory,
  OnlineCharge,
  OrderStatus,
  Quote,
  Store,
  TrackedOrder,
} from "./api";
import type { RuntimeSchema } from "./http-contract";

type JsonRecord = Record<string, unknown>;

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label}:object`);
  }
  return value as JsonRecord;
}

function array(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) throw new Error(`${label}:array`);
  return value;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label}:string`);
  }
  return value;
}

function plainString(value: unknown, label: string): string {
  if (typeof value !== "string") throw new Error(`${label}:string`);
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${label}:boolean`);
  return value;
}

function finiteNumber(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`${label}:number`);
  }
  return value;
}

function nonNegativeInteger(value: unknown, label: string): number {
  const parsed = finiteNumber(value, label);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new Error(`${label}:non-negative-integer`);
  }
  return parsed;
}

function nullableString(value: unknown, label: string): void {
  if (value !== null && value !== undefined && typeof value !== "string") {
    throw new Error(`${label}:nullable-string`);
  }
}

function optionalNonNegativeInteger(value: unknown, label: string): void {
  if (value !== null && value !== undefined) nonNegativeInteger(value, label);
}

function timestamp(value: unknown, label: string): string {
  const parsed = string(value, label);
  if (!Number.isFinite(Date.parse(parsed)))
    throw new Error(`${label}:timestamp`);
  return parsed;
}

function enumValue(
  value: unknown,
  allowed: readonly string[],
  label: string,
): string {
  if (typeof value !== "string" || !allowed.includes(value)) {
    throw new Error(`${label}:enum`);
  }
  return value;
}

function validateOnlineCharge(value: unknown, label: string): OnlineCharge {
  const charge = record(value, label);
  string(charge.chargeId, `${label}.chargeId`);
  string(charge.qrCodeText, `${label}.qrCodeText`);
  nullableString(charge.qrCodeImageUrl, `${label}.qrCodeImageUrl`);
  timestamp(charge.expiresAt, `${label}.expiresAt`);
  return value as OnlineCharge;
}

function validateCoupon(value: unknown, label: string): void {
  if (value === null || value === undefined) return;
  const coupon = record(value, label);
  boolean(coupon.applied, `${label}.applied`);
  nullableString(coupon.code, `${label}.code`);
  nonNegativeInteger(coupon.discountCents, `${label}.discountCents`);
  if (coupon.rule !== null) {
    const rule = record(coupon.rule, `${label}.rule`);
    enumValue(
      rule.type,
      ["PERCENT", "FIXED", "FREE_SHIPPING"],
      `${label}.rule.type`,
    );
    optionalNonNegativeInteger(rule.percentOff, `${label}.rule.percentOff`);
    optionalNonNegativeInteger(
      rule.amountOffCents,
      `${label}.rule.amountOffCents`,
    );
    nonNegativeInteger(rule.minSubtotalCents, `${label}.rule.minSubtotalCents`);
  }
}

function validateMenuCategory(value: unknown, index: number): MenuCategory {
  const category = record(value, `categories[${index}]`);
  string(category.id, `categories[${index}].id`);
  string(category.name, `categories[${index}].name`);
  array(category.items, `categories[${index}].items`).forEach(
    (rawItem, itemIndex) => {
      const label = `categories[${index}].items[${itemIndex}]`;
      const item = record(rawItem, label);
      string(item.id, `${label}.id`);
      string(item.name, `${label}.name`);
      nullableString(item.description, `${label}.description`);
      nullableString(item.imageUrl, `${label}.imageUrl`);
      nonNegativeInteger(item.priceCents, `${label}.priceCents`);
      boolean(item.available, `${label}.available`);
      array(item.modifierGroups, `${label}.modifierGroups`).forEach(
        (rawGroup, groupIndex) => {
          const groupLabel = `${label}.modifierGroups[${groupIndex}]`;
          const group = record(rawGroup, groupLabel);
          string(group.id, `${groupLabel}.id`);
          string(group.name, `${groupLabel}.name`);
          nullableString(group.description, `${groupLabel}.description`);
          nonNegativeInteger(group.minSelected, `${groupLabel}.minSelected`);
          nonNegativeInteger(group.maxSelected, `${groupLabel}.maxSelected`);
          boolean(group.required, `${groupLabel}.required`);
          string(group.rule, `${groupLabel}.rule`);
          array(group.options, `${groupLabel}.options`).forEach(
            (rawOption, optionIndex) => {
              const optionLabel = `${groupLabel}.options[${optionIndex}]`;
              const option = record(rawOption, optionLabel);
              string(option.id, `${optionLabel}.id`);
              string(option.name, `${optionLabel}.name`);
              nonNegativeInteger(
                option.priceCents,
                `${optionLabel}.priceCents`,
              );
              boolean(option.available, `${optionLabel}.available`);
            },
          );
        },
      );
    },
  );
  return value as MenuCategory;
}

export const storeResponseV1: RuntimeSchema<Store> = Object.freeze({
  id: "public.store.response.v1",
  parse(value: unknown): Store {
    const store = record(value, "store");
    string(store.name, "store.name");
    string(store.slug, "store.slug");
    string(store.currency, "store.currency");
    nullableString(store.logoUrl, "store.logoUrl");
    nullableString(store.accentColor, "store.accentColor");
    nullableString(store.notice, "store.notice");
    nullableString(store.coverUrl, "store.coverUrl");
    nullableString(store.description, "store.description");
    nullableString(store.addressLabel, "store.addressLabel");
    nullableString(store.contactPhone, "store.contactPhone");
    nullableString(store.timezone, "store.timezone");
    nonNegativeInteger(store.minOrderCents, "store.minOrderCents");
    nonNegativeInteger(store.maxChangeCents, "store.maxChangeCents");
    optionalNonNegativeInteger(store.maxOrderCents, "store.maxOrderCents");
    optionalNonNegativeInteger(store.maxItems, "store.maxItems");
    const prep = record(store.prepMinutes, "store.prepMinutes");
    nonNegativeInteger(prep.min, "store.prepMinutes.min");
    nonNegativeInteger(prep.max, "store.prepMinutes.max");
    const fulfillment = record(store.fulfillment, "store.fulfillment");
    boolean(fulfillment.pickup, "store.fulfillment.pickup");
    boolean(fulfillment.delivery, "store.fulfillment.delivery");
    nullableString(store.cartSession, "store.cartSession");
    if (store.onlinePayment !== null && store.onlinePayment !== undefined) {
      const payment = record(store.onlinePayment, "store.onlinePayment");
      enumValue(
        payment.pix,
        ["disabled", "offered", "required"],
        "store.onlinePayment.pix",
      );
      nonNegativeInteger(
        payment.requiredAboveCents,
        "store.onlinePayment.requiredAboveCents",
      );
    }
    return value as Store;
  },
});

export const menuResponseV1: RuntimeSchema<{
  etag: string;
  categories: MenuCategory[];
}> = Object.freeze({
  id: "public.menu.response.v1",
  parse(value) {
    const menu = record(value, "menu");
    string(menu.etag, "menu.etag");
    array(menu.categories, "menu.categories").forEach(validateMenuCategory);
    return value as { etag: string; categories: MenuCategory[] };
  },
});

export const statusResponseV1: RuntimeSchema<{ open: boolean }> = Object.freeze(
  {
    id: "public.status.response.v1",
    parse(value) {
      const status = record(value, "status");
      boolean(status.open, "status.open");
      return value as { open: boolean };
    },
  },
);

export const quoteResponseV1: RuntimeSchema<Quote> = Object.freeze({
  id: "public.quote.response.v1",
  parse(value) {
    const quote = record(value, "quote");
    string(quote.quoteToken, "quote.quoteToken");
    const address = record(quote.address, "quote.address");
    for (const field of ["street", "district", "city", "state", "postalCode"]) {
      // Retirada nao possui endereco por contrato e devolve strings vazias.
      // Ainda exigimos o campo e seu tipo para distinguir isso de uma resposta
      // truncada ou de HTML convertido acidentalmente em objeto.
      plainString(address[field], `quote.address.${field}`);
    }
    if (quote.coordinate !== null) {
      const coordinate = record(quote.coordinate, "quote.coordinate");
      finiteNumber(coordinate.latitude, "quote.coordinate.latitude");
      finiteNumber(coordinate.longitude, "quote.coordinate.longitude");
    }
    const precision = record(quote.precision, "quote.precision");
    string(precision.source, "quote.precision.source");
    finiteNumber(precision.meters, "quote.precision.meters");
    boolean(precision.preciseEnough, "quote.precision.preciseEnough");
    const delivery = record(quote.delivery, "quote.delivery");
    boolean(delivery.withinRange, "quote.delivery.withinRange");
    nonNegativeInteger(delivery.feeCents, "quote.delivery.feeCents");
    nonNegativeInteger(
      delivery.distanceMeters,
      "quote.delivery.distanceMeters",
    );
    if (delivery.etaMinutes !== null) {
      nonNegativeInteger(delivery.etaMinutes, "quote.delivery.etaMinutes");
    }
    if (delivery.estimated !== undefined) {
      boolean(delivery.estimated, "quote.delivery.estimated");
    }
    validateCoupon(quote.coupon, "quote.coupon");
    if (quote.totals !== undefined) {
      const totals = record(quote.totals, "quote.totals");
      for (const field of [
        "subtotalCents",
        "feeCents",
        "discountCents",
        "totalCents",
      ]) {
        nonNegativeInteger(totals[field], `quote.totals.${field}`);
      }
    }
    return value as Quote;
  },
});

export const orderResponseV1: RuntimeSchema<{
  trackingToken: string;
  status: OrderStatus;
  totalCents: number;
  payment?: OnlineCharge | null;
}> = Object.freeze({
  id: "public.order.response.v1",
  parse(value) {
    const order = record(value, "order");
    string(order.trackingToken, "order.trackingToken");
    enumValue(
      order.status,
      [
        "PENDING_REVIEW",
        "ACCEPTED",
        "REJECTED",
        "EXPIRED",
        "CANCELLED_BY_CUSTOMER",
      ],
      "order.status",
    );
    nonNegativeInteger(order.totalCents, "order.totalCents");
    if (order.payment !== undefined && order.payment !== null) {
      validateOnlineCharge(order.payment, "order.payment");
    }
    if (order.scheduledFor !== undefined) {
      timestamp(order.scheduledFor, "order.scheduledFor");
    }
    return value as {
      trackingToken: string;
      status: OrderStatus;
      totalCents: number;
      payment?: OnlineCharge | null;
    };
  },
});

export const trackedOrderResponseV1: RuntimeSchema<TrackedOrder> =
  Object.freeze({
    id: "public.tracked-order.response.v1",
    parse(value) {
      const tracked = record(value, "trackedOrder");
      nonNegativeInteger(tracked.totalCents, "trackedOrder.totalCents");
      timestamp(tracked.placedAt, "trackedOrder.placedAt");
      if (tracked.status !== undefined) {
        enumValue(
          tracked.status,
          [
            "PENDING_REVIEW",
            "ACCEPTED",
            "REJECTED",
            "EXPIRED",
            "CANCELLED_BY_CUSTOMER",
          ],
          "trackedOrder.status",
        );
      }
      if (tracked.journeyStep !== undefined) {
        enumValue(
          tracked.journeyStep,
          [
            "PENDING_REVIEW",
            "ACEITO",
            "EM_PREPARO",
            "PRONTO",
            "PRONTO_PARA_RETIRAR",
            "SAIU_PARA_ENTREGA",
            "ENTREGUE",
            "RECUSADO",
            "EXPIRADO",
            "CANCELADO",
          ],
          "trackedOrder.journeyStep",
        );
      }
      if (tracked.status === undefined && tracked.journeyStep === undefined) {
        throw new Error("trackedOrder.state:missing");
      }
      if (
        tracked.promisedWindow !== undefined &&
        tracked.promisedWindow !== null
      ) {
        const promised = record(
          tracked.promisedWindow,
          "trackedOrder.promisedWindow",
        );
        timestamp(promised.from, "trackedOrder.promisedWindow.from");
        timestamp(promised.to, "trackedOrder.promisedWindow.to");
      }
      nullableString(tracked.rejectReason, "trackedOrder.rejectReason");
      if (
        tracked.paymentStatus !== undefined &&
        tracked.paymentStatus !== null
      ) {
        enumValue(
          tracked.paymentStatus,
          ["PENDING", "PAID", "EXPIRED", "REFUNDED"],
          "trackedOrder.paymentStatus",
        );
      }
      return value as TrackedOrder;
    },
  });

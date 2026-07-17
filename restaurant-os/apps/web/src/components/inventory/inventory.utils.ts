import {
  ApiError,
  type StockMovementType,
  type UnitOfMeasure,
  type WasteReason,
} from "../../lib/api";
import {
  formatCurrency,
  formatQuantity as formatQuantityCanonical,
} from "../../ui/formatters";
import i18n from "../../i18n";

// Labels resolvidos no momento do acesso (getters) para acompanhar o idioma
// ativo, preservando a interface Record (inclusive Object.keys) dos callers.
export const unitLabel: Record<UnitOfMeasure, string> = {
  get UNIT() {
    return i18n.t("inventory.units.unit");
  },
  get KG() {
    return i18n.t("inventory.units.kg");
  },
  get G() {
    return i18n.t("inventory.units.g");
  },
  get L() {
    return i18n.t("inventory.units.l");
  },
  get ML() {
    return i18n.t("inventory.units.ml");
  },
  get BOX() {
    return i18n.t("inventory.units.box");
  },
  get PACKAGE() {
    return i18n.t("inventory.units.package");
  },
};

export const movementLabel: Record<StockMovementType, string> = {
  get PURCHASE() {
    return i18n.t("inventory.movement.purchase");
  },
  get SALE_CONSUMPTION() {
    return i18n.t("inventory.movement.saleConsumption");
  },
  get MANUAL_IN() {
    return i18n.t("inventory.movement.manualIn");
  },
  get MANUAL_OUT() {
    return i18n.t("inventory.movement.manualOut");
  },
  get WASTE() {
    return i18n.t("inventory.movement.waste");
  },
  get ADJUSTMENT() {
    return i18n.t("inventory.movement.adjustment");
  },
  get TRANSFER_IN() {
    return i18n.t("inventory.movement.transferIn");
  },
  get TRANSFER_OUT() {
    return i18n.t("inventory.movement.transferOut");
  },
};

export const wasteReasonLabel: Record<WasteReason, string> = {
  get EXPIRED() {
    return i18n.t("inventory.wasteReason.expired");
  },
  get DAMAGED() {
    return i18n.t("inventory.wasteReason.damaged");
  },
  get PRODUCTION_ERROR() {
    return i18n.t("inventory.wasteReason.productionError");
  },
  get CUSTOMER_RETURN() {
    return i18n.t("inventory.wasteReason.customerReturn");
  },
  get SPILLAGE() {
    return i18n.t("inventory.wasteReason.spillage");
  },
  get OTHER() {
    return i18n.t("inventory.wasteReason.other");
  },
};

export function formatInventoryMoney(valueCents: number) {
  return formatCurrency(valueCents);
}

export function formatQuantity(value: number, unit: UnitOfMeasure) {
  return `${formatQuantityCanonical(value)} ${unitLabel[unit]}`;
}

export function parseInventoryMoney(value: string) {
  const normalized = value
    .trim()
    .replace(/\s/g, "")
    .replace(/\./g, "")
    .replace(",", ".");
  const number = Number(normalized);
  return Number.isFinite(number) ? Math.round(number * 100) : -1;
}

export function inventoryMoneyInput(valueCents: number) {
  return (valueCents / 100).toFixed(2).replace(".", ",");
}

export function getInventoryErrorMessage(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error) return error.message;
  return i18n.t("inventory.errors.generic");
}

import {
  ApiError,
  type StockMovementType,
  type UnitOfMeasure,
  type WasteReason,
} from "../../lib/api";

export const unitLabel: Record<UnitOfMeasure, string> = {
  UNIT: "un",
  KG: "kg",
  G: "g",
  L: "L",
  ML: "ml",
  BOX: "caixa",
  PACKAGE: "pacote",
};

export const movementLabel: Record<StockMovementType, string> = {
  PURCHASE: "Compra",
  SALE_CONSUMPTION: "Consumo por venda",
  MANUAL_IN: "Entrada manual",
  MANUAL_OUT: "Saída manual",
  WASTE: "Perda",
  ADJUSTMENT: "Ajuste",
  TRANSFER_IN: "Transferência recebida",
  TRANSFER_OUT: "Transferência enviada",
};

export const wasteReasonLabel: Record<WasteReason, string> = {
  EXPIRED: "Vencimento",
  DAMAGED: "Danificado",
  PRODUCTION_ERROR: "Erro de produção",
  CUSTOMER_RETURN: "Devolução",
  SPILLAGE: "Derramamento",
  OTHER: "Outro",
};

export function formatInventoryMoney(valueCents: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(valueCents / 100);
}

export function formatQuantity(value: number, unit: UnitOfMeasure) {
  return `${new Intl.NumberFormat("pt-BR", {
    maximumFractionDigits: 3,
  }).format(value)} ${unitLabel[unit]}`;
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
  return "Não foi possível concluir a operação.";
}

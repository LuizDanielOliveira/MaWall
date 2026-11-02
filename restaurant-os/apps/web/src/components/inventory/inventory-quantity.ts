import type { UnitOfMeasure } from "../../lib/api";

/*
 * AS CONTAS DA TELA DE ESTOQUE, NAS MESMAS REGRAS DA API.
 *
 * Quantidade e Decimal(12,3) e o DTO recusa mais de 3 casas; preco e inteiro em
 * centavos. Mandar 12,5 g de um insumo em kg (0,0125) devolve 400, entao a tela
 * arredonda ANTES e diz o que vai gravar. A media ponderada repete
 * `StockService.weightedAverageCost`: a previa nao pode prometer outro numero.
 */

export const MIN_QUANTITY = 0.001;

/** Aceita "5", "2,5", "2.5" e "1.250,5"; o que nao for numero vira NaN. */
export function parseDecimalInput(value: string): number {
  const text = value.trim().replace(/\s/g, "");
  if (!text || !/^[\d.,]+$/.test(text) || !/\d/.test(text)) return Number.NaN;
  const lastDot = text.lastIndexOf(".");
  const lastComma = text.lastIndexOf(",");
  const decimalAt = Math.max(lastDot, lastComma);
  if (decimalAt < 0) return Number(text);
  const separators = text.match(/[.,]/g) ?? [];
  // Mesmo separador repetido so pode ser milhar: 1.234.567.
  if (separators.length > 1 && lastDot >= 0 !== lastComma >= 0) {
    return Number(text.replace(/[.,]/g, ""));
  }
  const integer = text.slice(0, decimalAt).replace(/[.,]/g, "");
  const fraction = text.slice(decimalAt + 1);
  return Number(`${integer || "0"}.${fraction || "0"}`);
}

export function roundQuantity(value: number) {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/** A unidade miuda em que se pensa a porcao: presunto compra em kg, usa em g. */
export function smallUnitOf(unit: UnitOfMeasure): UnitOfMeasure | null {
  if (unit === "KG") return "G";
  if (unit === "L") return "ML";
  return null;
}

/** Converte o que foi digitado para a unidade do ingrediente, em ate 3 casas. */
export function quantityFromInput(
  raw: string,
  unit: UnitOfMeasure,
  small: boolean,
) {
  const typed = parseDecimalInput(raw);
  if (!Number.isFinite(typed)) {
    return { typed: Number.NaN, base: Number.NaN, rounded: false };
  }
  const exact = small && smallUnitOf(unit) ? typed / 1000 : typed;
  const base = roundQuantity(exact);
  return { typed, base, rounded: Math.abs(base - exact) > 1e-9 };
}

/** 0,08 kg se le melhor como 80 g; 1,8 kg continua em kg. */
export function portionDisplay(value: number, unit: UnitOfMeasure) {
  const small = smallUnitOf(unit);
  if (small && value !== 0 && Math.abs(value) < 1) {
    return { value: roundQuantity(value * 1000), unit: small };
  }
  return { value, unit };
}

/** O mesmo saldo na outra unidade, para deixar claro: 1,8 kg = 1800 g. */
export function alternateDisplay(value: number, unit: UnitOfMeasure) {
  if (!value) return null;
  const small = smallUnitOf(unit);
  if (small) {
    return Math.abs(value) >= 1
      ? { value: roundQuantity(value * 1000), unit: small }
      : { value, unit };
  }
  if (unit === "G" && Math.abs(value) >= 1000) {
    return { value: roundQuantity(value / 1000), unit: "KG" as UnitOfMeasure };
  }
  if (unit === "ML" && Math.abs(value) >= 1000) {
    return { value: roundQuantity(value / 1000), unit: "L" as UnitOfMeasure };
  }
  return null;
}

export type PriceMode = "unit" | "total";

/** A calculadora: sabe o preco do kg ou so o total pago, o outro sai da conta. */
export function purchaseCalc(
  quantity: number,
  priceCents: number | null,
  mode: PriceMode,
) {
  if (
    priceCents === null ||
    !Number.isFinite(priceCents) ||
    priceCents < 0 ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    return null;
  }
  const unitCostCents =
    mode === "unit" ? priceCents : Math.round(priceCents / quantity);
  return { unitCostCents, totalCents: lineTotalCents(quantity, unitCostCents) };
}

export function lineTotalCents(quantity: number, unitCostCents: number) {
  return Math.round(quantity * unitCostCents + 1e-9);
}

/** Espelho de `StockService.weightedAverageCost`, inclusive o saldo negativo. */
export function weightedAverageCents(
  currentStock: number,
  currentCostCents: number,
  incomingQuantity: number,
  incomingCostCents: number,
) {
  const positive = Math.max(currentStock, 0);
  const total = positive + incomingQuantity;
  if (total <= 0) return incomingCostCents;
  return Math.round(
    (positive * currentCostCents + incomingQuantity * incomingCostCents) /
      total +
      1e-9,
  );
}

/** Quantas vendas o saldo aguenta; saldo negativo nao vira venda negativa. */
export function salesPossible(stock: number, perSale: number) {
  if (!(perSale > 0) || stock <= 0) return 0;
  return Math.floor(stock / perSale + 1e-9);
}

/** A barra de saldo: o minimo fica sempre visivel, mesmo com saldo enorme. */
export function balanceScale(current: number, minimum: number) {
  const scale = Math.max(minimum * 2, current, MIN_QUANTITY);
  return {
    fill: Math.min(1, Math.max(0, current) / scale),
    mark: minimum > 0 ? Math.min(1, minimum / scale) : null,
  };
}

/** A PUT da ficha troca a lista inteira: so a linha deste insumo pode mudar. */
export function upsertRecipeItem(
  items: Array<{ ingredientId: string; quantity: number }>,
  ingredientId: string,
  quantity: number,
) {
  return items.some((item) => item.ingredientId === ingredientId)
    ? items.map((item) =>
        item.ingredientId === ingredientId ? { ...item, quantity } : item,
      )
    : [...items, { ingredientId, quantity }];
}

/**
 * O que as perdas recentes dizem. A API entrega as ultimas 10: o numero fala
 * dessas, dentro de 30 dias, e nunca finge ser o total da historia.
 */
export function wasteInsights<R extends string>(
  records: Array<{ reason: R; costCents: number; createdAt: string }>,
  now = Date.now(),
) {
  const recent = records.filter(
    (record) => now - new Date(record.createdAt).getTime() <= 30 * 86_400_000,
  );
  const byReason = new Map<R, number>();
  for (const record of recent) {
    byReason.set(record.reason, (byReason.get(record.reason) ?? 0) + 1);
  }
  const top = [...byReason.entries()].sort((a, b) => b[1] - a[1])[0];
  return {
    count: recent.length,
    totalCents: recent.reduce((sum, record) => sum + record.costCents, 0),
    topReason: top?.[0] ?? null,
    topCount: top?.[1] ?? 0,
  };
}

/**
 * Demanda + estoque (Degrau 4) — núcleo PURO, determinístico, testável.
 *
 * Projeta o consumo de cada ingrediente pela curva histórica (vendas × receita)
 * e cruza com o estoque atual → risco de RUPTURA antes do turno, com sugestão
 * de compra para uma cobertura-alvo. Zero LLM.
 *
 * Honestidade (padrão da casa): ingrediente sem consumo na janela não vira
 * "risco de ruptura por giro" (não há taxa) — só alerta se abaixo do mínimo.
 */

import { formatMoney, type Regionalization } from '@restaurant-os/money-core';

export const STOCK_TITLE = 'stock-risk';
export const STOCK_VERSION = 1;

export type StockRiskLevel = 'ok' | 'watch' | 'rupture';

export interface IngredientInput {
  ingredientId: string;
  name: string;
  unit: string;
  currentStock: number;
  minimumStock: number;
  averageCostCents: number;
  /** total consumido na janela (vendas × quantidade na receita). */
  consumedInWindow: number;
}

export interface IngredientRisk {
  ingredientId: string;
  name: string;
  unit: string;
  currentStock: number;
  minimumStock: number;
  averageCostCents: number;
  /** consumo médio por dia. */
  dailyRate: number;
  /** dias de estoque no ritmo atual; null quando não há consumo. */
  daysOfStock: number | null;
  belowMinimum: boolean;
  risk: StockRiskLevel;
  /** quanto comprar para chegar na cobertura-alvo (unidade do ingrediente). */
  suggestQty: number;
  suggestCostCents: number;
}

export interface StockForecast {
  version: number;
  computedAt: string;
  windowDays: number;
  ingredientsSampled: number;
  atRisk: number;
  ruptureDays: number;
  targetDays: number;
  items: IngredientRisk[];
}

export interface StockThresholds {
  /** abaixo disto (dias) = ruptura iminente. */
  ruptureDays?: number;
  /** abaixo disto (dias) = vigiar. */
  watchDays?: number;
  /** cobertura desejada ao sugerir compra. */
  targetDays?: number;
}

export function assessStock(
  inputs: IngredientInput[],
  windowDays: number,
  now: Date,
  thresholds: StockThresholds = {},
): StockForecast {
  const ruptureDays = thresholds.ruptureDays ?? 2;
  const watchDays = thresholds.watchDays ?? 4;
  const targetDays = thresholds.targetDays ?? 7;
  const days = Math.max(1, windowDays);

  const items: IngredientRisk[] = inputs.map((i) => {
    const dailyRate = i.consumedInWindow / days;
    const daysOfStock = dailyRate > 0 ? i.currentStock / dailyRate : null;
    const belowMinimum = i.currentStock < i.minimumStock;

    // Ruptura = escassez iminente pelo GIRO (poucos dias de estoque). Estar
    // abaixo do mínimo é ponto de recompra (vigiar), não emergência — a não ser
    // que o giro também aponte poucos dias.
    let risk: StockRiskLevel = 'ok';
    if (daysOfStock !== null && daysOfStock < ruptureDays) {
      risk = 'rupture';
    } else if (
      (daysOfStock !== null && daysOfStock < watchDays) ||
      belowMinimum
    ) {
      risk = 'watch';
    }

    // Compra sugerida: cobrir `targetDays` de consumo (ou o mínimo), menos o
    // que já tem. Só sugere se há giro ou está abaixo do mínimo.
    const targetStock = Math.max(dailyRate * targetDays, i.minimumStock);
    const suggestQty =
      risk === 'ok' ? 0 : Math.max(0, roundQty(targetStock - i.currentStock));
    const suggestCostCents = Math.round(suggestQty * i.averageCostCents);

    return {
      ingredientId: i.ingredientId,
      name: i.name,
      unit: i.unit,
      currentStock: i.currentStock,
      minimumStock: i.minimumStock,
      averageCostCents: i.averageCostCents,
      dailyRate,
      daysOfStock,
      belowMinimum,
      risk,
      suggestQty,
      suggestCostCents,
    };
  });

  // Mais urgente primeiro: ruptura antes de watch; dentro, menos dias primeiro.
  const rank = (r: StockRiskLevel) =>
    r === 'rupture' ? 0 : r === 'watch' ? 1 : 2;
  items.sort(
    (a, b) =>
      rank(a.risk) - rank(b.risk) ||
      (a.daysOfStock ?? 999) - (b.daysOfStock ?? 999),
  );

  return {
    version: STOCK_VERSION,
    computedAt: now.toISOString(),
    windowDays,
    ingredientsSampled: items.length,
    atRisk: items.filter((i) => i.risk !== 'ok').length,
    ruptureDays,
    targetDays,
    items,
  };
}

export interface StockEvidenceItem {
  ref: string; // stock:<ingredientId>
  summary: string;
  severity: 'info' | 'warning' | 'critical';
}

/** Evidência `stock:` para o briefing — os ingredientes em risco. */
export function stockEvidence(
  forecast: StockForecast,
  regionalization: Regionalization,
  limit = 3,
): StockEvidenceItem[] {
  return forecast.items
    .filter((i) => i.risk !== 'ok')
    .slice(0, limit)
    .map((i) => {
      const cover =
        i.daysOfStock !== null
          ? `estoque para ~${i.daysOfStock.toFixed(1)} dia(s) no ritmo atual`
          : `abaixo do mínimo (${fmt(i.currentStock)}/${fmt(i.minimumStock)} ${i.unit})`;
      const buy =
        i.suggestQty > 0
          ? ` Sugestão: comprar ${fmt(i.suggestQty)} ${i.unit}${
              i.suggestCostCents > 0
                ? ` (~${formatMoney(i.suggestCostCents, regionalization)})`
                : ''
            }.`
          : '';
      return {
        ref: `stock:${i.ingredientId}`,
        summary: `${i.name}: ${cover} — risco de ruptura.${buy}`,
        severity: i.risk === 'rupture' ? 'critical' : 'warning',
      };
    });
}

export function stockSummary(forecast: StockForecast): string {
  const rupture = forecast.items.filter((i) => i.risk === 'rupture').length;
  const watch = forecast.items.filter((i) => i.risk === 'watch').length;
  return `${forecast.ingredientsSampled} ingredientes · ${rupture} em ruptura, ${watch} em vigília`;
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function fmt(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

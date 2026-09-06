/**
 * Engenharia de cardápio (Degrau 4) — núcleo PURO, determinístico, testável.
 *
 * Matriz clássica de Kasavana-Smith: cruza POPULARIDADE (unidades vendidas) com
 * MARGEM DE CONTRIBUIÇÃO (preço − custo) para classificar cada prato em:
 *   - estrela        (star)      : vende muito + margem alta  → proteger/destacar
 *   - cavalo-de-carga(plowhorse) : vende muito + margem baixa → subir preço/baixar custo
 *   - quebra-cabeça  (puzzle)    : vende pouco + margem alta  → promover/reposicionar
 *   - abacaxi        (dog)       : vende pouco + margem baixa → repensar/remover
 *
 * Honestidade (padrão da casa): prato SEM custo cadastrado (costCents=0) não é
 * classificado (`unknown`) — a margem seria uma mentira. O resumo diz quantos
 * ficaram de fora, para o gestor cadastrar o custo.
 */

import { formatMoney, type Regionalization } from '@restaurant-os/money-core';

export const MENU_TITLE = 'menu-engineering';
export const MENU_VERSION = 1;

export type MenuClass = 'star' | 'plowhorse' | 'puzzle' | 'dog' | 'unknown';

export interface MenuItemInput {
  productId: string;
  name: string;
  categoryId: string | null;
  priceCents: number;
  /** 0 = custo não cadastrado (não vira margem). */
  costCents: number;
  unitsSold: number;
}

export interface MenuItemScore {
  productId: string;
  name: string;
  categoryId: string | null;
  priceCents: number;
  costCents: number;
  unitsSold: number;
  /** contribuição unitária = preço − custo (cents). */
  marginCents: number;
  /** margem % sobre o preço; null quando sem custo. */
  marginPct: number | null;
  hasCost: boolean;
  /** fatia das vendas (0..1). */
  popularityShare: number;
  highPop: boolean;
  highMargin: boolean;
  classification: MenuClass;
  revenueCents: number;
  /** contribuição total no período = unidades × margem unitária. */
  marginTotalCents: number;
}

export interface MenuMatrix {
  version: number;
  computedAt: string;
  windowDays: number;
  itemsSampled: number;
  totalUnits: number;
  /** quantos pratos têm custo cadastrado (classificáveis). */
  withCost: number;
  /** média da contribuição unitária (só dos com custo) — eixo da margem. */
  avgMarginCents: number;
  /** limiar de popularidade (fatia): 70% da fatia justa (1/n) — regra clássica. */
  popularityThreshold: number;
  items: MenuItemScore[];
  byClass: Record<MenuClass, number>;
}

/** Rótulo humano de cada classe (pt-BR). */
export const MENU_CLASS_LABEL: Record<MenuClass, string> = {
  star: 'Estrela',
  plowhorse: 'Cavalo de carga',
  puzzle: 'Quebra-cabeça',
  dog: 'Abacaxi',
  unknown: 'Sem custo',
};

/**
 * Classifica o cardápio. `inputs` = pratos ativos com vendas na janela.
 * Puro: mesma entrada → mesma saída. Sem I/O, sem Date.now() interno.
 */
export function classifyMenu(
  inputs: MenuItemInput[],
  windowDays: number,
  now: Date,
): MenuMatrix {
  const base = inputs.filter((i) => i.priceCents > 0 && i.unitsSold >= 0);
  const totalUnits = base.reduce((s, i) => s + i.unitsSold, 0);

  const withCostItems = base.filter((i) => i.costCents > 0);
  const avgMarginCents = withCostItems.length
    ? Math.round(
        withCostItems.reduce((s, i) => s + (i.priceCents - i.costCents), 0) /
          withCostItems.length,
      )
    : 0;

  const n = base.length || 1;
  // Kasavana-Smith: "alta popularidade" = fatia ≥ 70% da fatia justa (1/n).
  const popularityThreshold = (0.7 * 1) / n;

  const items: MenuItemScore[] = base.map((i) => {
    const hasCost = i.costCents > 0;
    const marginCents = i.priceCents - i.costCents;
    const marginPct = hasCost ? marginCents / i.priceCents : null;
    const popularityShare = totalUnits ? i.unitsSold / totalUnits : 0;
    const highPop = i.unitsSold > 0 && popularityShare >= popularityThreshold;
    const highMargin = hasCost && marginCents >= avgMarginCents;

    let classification: MenuClass = 'unknown';
    if (hasCost) {
      classification = highPop
        ? highMargin
          ? 'star'
          : 'plowhorse'
        : highMargin
          ? 'puzzle'
          : 'dog';
    }

    return {
      productId: i.productId,
      name: i.name,
      categoryId: i.categoryId,
      priceCents: i.priceCents,
      costCents: i.costCents,
      unitsSold: i.unitsSold,
      marginCents,
      marginPct,
      hasCost,
      popularityShare,
      highPop,
      highMargin,
      classification,
      revenueCents: i.unitsSold * i.priceCents,
      marginTotalCents: i.unitsSold * marginCents,
    };
  });

  const byClass: Record<MenuClass, number> = {
    star: 0,
    plowhorse: 0,
    puzzle: 0,
    dog: 0,
    unknown: 0,
  };
  for (const it of items) byClass[it.classification] += 1;

  // Mais relevante primeiro: maior contribuição total, depois mais vendido.
  items.sort(
    (a, b) =>
      b.marginTotalCents - a.marginTotalCents || b.unitsSold - a.unitsSold,
  );

  return {
    version: MENU_VERSION,
    computedAt: now.toISOString(),
    windowDays,
    itemsSampled: items.length,
    totalUnits,
    withCost: withCostItems.length,
    avgMarginCents,
    popularityThreshold,
    items,
    byClass,
  };
}

export interface MenuEvidenceItem {
  ref: string; // menu:<productId>
  summary: string;
  severity: 'info' | 'warning';
}

/**
 * Os pratos que MERECEM a atenção do gestor no briefing (não o cardápio todo):
 * cavalo-de-carga com volume (vazamento de margem), abacaxi que ainda vende
 * (candidato a sair) e quebra-cabeça (promover). Ordenado por impacto.
 */
export function menuEvidence(
  matrix: MenuMatrix,
  regionalization: Regionalization,
  limit = 3,
): MenuEvidenceItem[] {
  const notable = matrix.items.filter(
    (i) =>
      i.hasCost &&
      i.unitsSold > 0 &&
      (i.classification === 'plowhorse' ||
        i.classification === 'dog' ||
        i.classification === 'puzzle'),
  );

  // Impacto: plowhorse pesa pelo volume de margem em jogo; dog pela venda de
  // baixa margem; puzzle pela margem unitária desperdiçada por pouca saída.
  const scored = notable
    .map((i) => {
      let impact: number;
      if (i.classification === 'plowhorse') impact = i.revenueCents;
      else if (i.classification === 'dog') impact = i.unitsSold * 1000;
      else impact = i.marginCents * 10; // puzzle
      return { i, impact };
    })
    .sort((a, b) => b.impact - a.impact)
    .slice(0, limit);

  return scored.map(({ i }) => {
    const cls = MENU_CLASS_LABEL[i.classification].toLowerCase();
    let summary: string;
    if (i.classification === 'plowhorse') {
      summary = `${i.name}: popular mas margem baixa (${cls}) — ${i.unitsSold} vendas, contribuição ${formatMoney(i.marginCents, regionalization)}/un. Subir preço ou baixar custo.`;
    } else if (i.classification === 'dog') {
      summary = `${i.name}: pouca saída e margem baixa (${cls}) — só ${i.unitsSold} vendas. Repensar ou remover.`;
    } else {
      summary = `${i.name}: margem alta mas vende pouco (${cls}) — ${formatMoney(i.marginCents, regionalization)}/un em ${i.unitsSold} vendas. Promover/reposicionar.`;
    }
    return {
      ref: `menu:${i.productId}`,
      summary,
      severity: i.classification === 'plowhorse' ? 'warning' : 'info',
    };
  });
}

/** Resumo curto para o AiInsight.summary (honesto sobre custos faltando). */
export function menuSummary(matrix: MenuMatrix): string {
  const c = matrix.byClass;
  const missing = matrix.itemsSampled - matrix.withCost;
  const gap = missing > 0 ? ` · ${missing} sem custo cadastrado` : '';
  return `${matrix.withCost} pratos classificados: ${c.star} estrela, ${c.plowhorse} cavalo-de-carga, ${c.puzzle} quebra-cabeça, ${c.dog} abacaxi${gap}`;
}

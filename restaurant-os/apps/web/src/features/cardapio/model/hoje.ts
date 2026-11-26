import type { ModifierGroup, Product, ProductsReport } from "../../../lib/api";
import type { ProductState } from "../../../lib/menu-product-state";
import { missingOf } from "./completude";
import { scopeProducts } from "./lojas";
import type { Place } from "./lugares";
import { fromPriceOf, priceGroupOf, type Message } from "./venda";

/*
 * HOJE: o anel de completude, o progresso por loja, as tres filas que se
 * resolvem na propria linha e os mais vendidos no salao. Tudo derivado do
 * dado que a tela ja tem (o relatorio e a unica consulta a mais).
 * Comentario sem acento (catraca de i18n).
 */

export const QUEUE_ROWS = 4;
export const TOP_SOLD = 5;
export const TOP_SOLD_DAYS = 30;

export type Completion = { done: number; total: number; percent: number };

export function completionOf(products: readonly Product[], isComplete: (product: Product) => boolean): Completion {
  const total = products.length;
  const done = products.filter(isComplete).length;
  return { done, total, percent: total ? Math.round((done / total) * 100) : 100 };
}

/** O progresso de cada loja (a principal e as marcas), cada uma pelo seu recorte. */
export function storeProgress(
  allProducts: readonly Product[],
  storeIds: readonly string[],
  groupsById: ReadonlyMap<string, ModifierGroup>,
): { id: string; done: number; total: number; percent: number }[] {
  return storeIds.map((id) => {
    const products = scopeProducts(allProducts, id);
    const result = completionOf(products, (product) => !missingOf(product, fromPriceOf(product, groupsById)).length);
    return { id, ...result };
  });
}

/**
 * Por que o produto esta fora de venda, e o que resolve:
 * - fora do cardapio: "Voltar agora" poe de volta (isActive e disponivel);
 * - pausado: "Voltar agora" liga a venda;
 * - bloqueado (categoria ou estacao desligada, grupo sem opcao, filial sem
 *   estacao): nao ha "Voltar agora"; o motivo e o atalho para o lugar.
 */
export type OffKind =
  | { kind: "inactive" }
  | { kind: "paused" }
  | { kind: "blocked"; reason: Message; place: Place; groupId?: string };

export function offKindOf(product: Product, state: ProductState | undefined): OffKind | null {
  if (!product.isActive) return { kind: "inactive" };
  if (state?.state === "BLOCKED") {
    for (const issue of state.issues) {
      if (issue.kind !== "BLOCK") continue;
      const name = String(issue.params?.name ?? "");
      if (issue.id === "category-inactive")
        return { kind: "blocked", reason: { key: "cardapio.hoje.blocked.category", params: { name } }, place: "categorias" };
      if (issue.id === "station-inactive")
        return { kind: "blocked", reason: { key: "cardapio.hoje.blocked.station", params: { name } }, place: "producao" };
      if (issue.id === "no-station")
        return { kind: "blocked", reason: { key: "cardapio.hoje.blocked.noStation" }, place: "producao" };
      if (issue.id.startsWith("group-empty:"))
        return {
          kind: "blocked",
          reason: { key: "cardapio.hoje.blocked.group", params: { name } },
          place: "complementos",
          groupId: issue.id.slice("group-empty:".length),
        };
    }
    return { kind: "blocked", reason: { key: "cardapio.hoje.blocked.other" }, place: "produtos" };
  }
  if (state?.state === "PAUSED" || !product.isAvailable) return { kind: "paused" };
  return null;
}

/** Os sabores pausados: opcoes desligadas dos grupos que dao o preco, sem repetir grupo. */
export function pausedFlavorCount(products: readonly Product[], groupsById: ReadonlyMap<string, ModifierGroup>): number {
  const seen = new Set<string>();
  let count = 0;
  for (const product of products) {
    for (const link of product.modifierGroups ?? []) {
      const group = groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId);
      if (!group || seen.has(group.id) || !isFlavorSource(product, group, groupsById)) continue;
      seen.add(group.id);
      count += group.modifiers.filter((option) => !option.isActive).length;
    }
  }
  return count;
}

/*
 * O grupo que da o preco, olhando as opcoes LIGADAS: com sabor pausado o
 * grupo continua sendo o dos sabores (a regra de `priceGroupOf` ja so olha
 * as ativas).
 */
function isFlavorSource(product: Product, group: ModifierGroup, groupsById: ReadonlyMap<string, ModifierGroup>): boolean {
  return priceGroupOf(product, groupsById)?.id === group.id;
}

export type TopSold = { productId: string; name: string; quantity: number; share: number; product: Product | null };

/** Os mais vendidos no salao (o relatorio so conta venda com mesa), do maior para o menor. */
export function topSoldOf(report: ProductsReport | undefined, products: readonly Product[]): TopSold[] {
  if (!report) return [];
  const byId = new Map(products.map((product) => [product.id, product]));
  const rows = [...report.products]
    .filter((row) => row.quantitySold > 0)
    .sort((left, right) => right.quantitySold - left.quantitySold || left.name.localeCompare(right.name))
    .slice(0, TOP_SOLD);
  const max = rows[0]?.quantitySold ?? 1;
  return rows.map((row) => ({
    productId: row.productId,
    name: row.name,
    quantity: row.quantitySold,
    share: Math.max(8, Math.round((row.quantitySold / max) * 100)),
    product: byId.get(row.productId) ?? null,
  }));
}

/**
 * O periodo do relatorio: os ultimos 30 dias ate hoje, em DIA da filial
 * (AAAA-MM-DD). A rota recusa data com hora (400 "Periodo invalido"): quem
 * chama passa o formatador de dia da filial, o mesmo da tela de Relatorios.
 */
export function topSoldRange(now: Date, dayKey: (date: Date) => string): { from: string; to: string } {
  const from = new Date(now.getTime() - TOP_SOLD_DAYS * 24 * 60 * 60 * 1000);
  return { from: dayKey(from), to: dayKey(now) };
}

/** O titulo do anel acompanha o numero: "quase la" so vale perto do fim. */
export function heroTitleKey(percent: number): string {
  if (percent >= 100) return "cardapio.hoje.complete";
  if (percent >= 80) return "cardapio.hoje.almost";
  if (percent >= 40) return "cardapio.hoje.halfway";
  return "cardapio.hoje.start";
}

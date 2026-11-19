import type { KitchenStation, ModifierGroup, Product } from "../../../lib/api";
import {
  indexModifierGroups,
  resolveProductState,
  type ProductState,
} from "../../../lib/menu-product-state";

/*
 * ESTADO DE VENDA: a mesma resolucao do Cardapio de antes
 * (`lib/menu-product-state.js`), que so bloqueia o que o servidor bloqueia.
 * "Fora de venda" = qualquer estado diferente de SELLING (pausado, fora do
 * cardapio ou bloqueado).
 * Comentario sem acento (catraca de i18n).
 */

export type Message = { key: string; params?: Record<string, string | number> };

export function saleStates(
  products: readonly Product[],
  groups: readonly ModifierGroup[],
  stations: readonly KitchenStation[],
): Map<string, ProductState> {
  const index = indexModifierGroups([...groups]);
  const byId = new Map(stations.map((station) => [station.id, station]));
  const states = new Map<string, ProductState>();
  for (const product of products) {
    const station = product.kitchenStationId ? (byId.get(product.kitchenStationId) ?? null) : null;
    states.set(product.id, resolveProductState(product, index, station));
  }
  return states;
}

export function isOffSale(state: ProductState | undefined): boolean {
  return !state || state.state !== "SELLING";
}

/**
 * O motivo do bloqueio em texto da tela nova (o texto do Cardapio de antes
 * mora noutra parte do catalogo). `null` quando nao ha bloqueio ou quando o
 * bloqueio e "fora do cardapio", que a linha ja mostra do seu jeito.
 */
export function blockReasonOf(state: ProductState | undefined): Message | null {
  if (!state || state.state !== "BLOCKED") return null;
  for (const issue of state.issues) {
    if (issue.kind !== "BLOCK") continue;
    const name = String(issue.params?.name ?? "");
    if (issue.id === "category-inactive") return { key: "cardapio.reason.categoryOff", params: { name } };
    if (issue.id === "station-inactive") return { key: "cardapio.reason.stationOff", params: { name } };
    if (issue.id === "no-station") return { key: "cardapio.reason.noStation" };
    if (issue.id.startsWith("group-empty:")) return { key: "cardapio.reason.groupEmpty", params: { name } };
  }
  return null;
}

/**
 * O GRUPO QUE DA O PRECO (sabores): produto com preco 0, grupo obrigatorio
 * com minimo >= 1, todas as opcoes ativas com preco > 0, e papel de metades
 * (HALVES) ou escolha unica (STANDARD com maximo 1). "Massa e borda" fica de
 * fora porque tem opcao de preco 0 ou nao e obrigatorio.
 * Escolha deterministica (a lista de produtos nao garante a ordem dos
 * vinculos): entre os grupos que servem, o de papel de metades (o papel vem
 * do indice de `["modifier-groups"]`); senao o primeiro pela ordem do
 * vinculo (`sortOrder`, depois a ordem que veio). Uma borda obrigatoria toda
 * paga nunca passa na frente dos sabores.
 */
export function priceGroupOf(
  product: Pick<Product, "priceCents" | "modifierGroups">,
  groupsById: ReadonlyMap<string, ModifierGroup>,
): ModifierGroup | null {
  if (product.priceCents !== 0) return null;
  const links = (product.modifierGroups ?? [])
    .map((link, index) => ({ link, index }))
    .sort((left, right) => (left.link.sortOrder ?? 0) - (right.link.sortOrder ?? 0) || left.index - right.index);
  let first: ModifierGroup | null = null;
  for (const { link } of links) {
    const group = groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId);
    if (!group || !group.isActive || !group.isRequired || group.minSelected < 1) continue;
    const role = group.builderRole ?? "STANDARD";
    if (role === "SIZE") continue;
    if (role === "STANDARD" && group.maxSelected !== 1) continue;
    const active = group.modifiers.filter((option) => option.isActive);
    if (!active.length || active.some((option) => option.priceCents <= 0)) continue;
    if (role === "HALVES") return group;
    first ??= group;
  }
  return first;
}

/** "A partir de": o menor preco entre as opcoes ativas do grupo que da o preco. */
export function fromPriceOf(product: Pick<Product, "priceCents" | "modifierGroups">, groupsById: ReadonlyMap<string, ModifierGroup>): number | null {
  const group = priceGroupOf(product, groupsById);
  if (!group) return null;
  return Math.min(...group.modifiers.filter((option) => option.isActive).map((option) => option.priceCents));
}

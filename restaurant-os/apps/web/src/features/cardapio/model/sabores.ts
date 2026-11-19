import { checkedScaleCentsByBps } from "@restaurant-os/money-core";
import type { Modifier, ModifierGroup, Product } from "../../../lib/api";
import { compareShowcase } from "./agrupar";
import { normalizeText } from "./filtros";
import { priceGroupOf } from "./venda";

/*
 * PIZZA MEIO A MEIO: os sabores com o preco de todos os tamanhos na mesma
 * linha.
 * - O grupo que da o preco e o de `priceGroupOf` (produto de preco 0, grupo
 *   obrigatorio, minimo >= 1, todas as opcoes ligadas com preco > 0; metades
 *   ou escolha unica). "Massa e borda" fica de fora (tem opcao de preco 0).
 * - Com grupo de TAMANHO (SIZE) explicito no produto: as colunas sao as
 *   opcoes de tamanho e cada celula e calculada (so leitura): preco do
 *   produto + acrescimo do tamanho + sabor escalado pelo multiplicador.
 * - Tamanho como produto (o caso real: "Grande" e "Pequena" sao produtos):
 *   a familia junta os produtos da MESMA categoria com grupo que da o preco;
 *   cada produto (grupo) e uma coluna, na ordem da vitrine; as linhas sao as
 *   opcoes casadas pelo NOME normalizado (minusculas, sem acento, espaco
 *   unico). Celula = preco real daquela opcao; vazia = nao vendido naquele
 *   tamanho. Casar por id entre tamanhos precisa de servidor: por isso o
 *   aviso de "N sabores so num tamanho".
 * - A conta de dois sabores: so o mais caro conta (MAX_OF_SELECTED).
 * Comentario sem acento (catraca de i18n).
 */

export type FlavorCell = { groupId: string; option: Modifier };

export type FlavorColumn = {
  key: string;
  label: string;
  groupId: string;
  products: Product[];
  /** Coluna de tamanho explicito (so leitura): a opcao de tamanho. */
  size?: Modifier;
};

export type FlavorRow = {
  key: string;
  name: string;
  description: string;
  imageUrl: string | null;
  cells: (FlavorCell | null)[];
  /** Vende em pelo menos um tamanho. */
  active: boolean;
};

export type FlavorFamily = {
  key: string;
  label: string;
  mode: "products" | "size";
  columns: FlavorColumn[];
  rows: FlavorRow[];
  /** Linhas que existem em um tamanho so (com duas colunas ou mais). */
  onlyOneSize: number;
};

/** Os produtos que montam pizza: com grupo que da o preco. */
export function flavorProducts(products: readonly Product[], groupsById: ReadonlyMap<string, ModifierGroup>): Product[] {
  return products.filter((product) => priceGroupOf(product, groupsById) !== null);
}

export function sizeGroupOf(product: Product, groupsById: ReadonlyMap<string, ModifierGroup>): ModifierGroup | null {
  for (const link of product.modifierGroups ?? []) {
    const group = groupsById.get(link.modifierGroup?.id ?? link.modifierGroupId);
    if (group?.builderRole === "SIZE" && group.isActive) return group;
  }
  return null;
}

/** Tira a parte comum do comeco dos nomes ("Pizza Tradicional Grande" e "... Pequena" -> "Grande", "Pequena"). */
export function shortLabels(names: readonly string[]): string[] {
  if (names.length < 2) return [...names];
  const words = names.map((name) => name.split(/\s+/));
  let common = 0;
  while (words.every((list) => list.length > common + 1 && list[common] === words[0][common])) common += 1;
  return words.map((list) => list.slice(common).join(" "));
}

function rowsOf(columns: readonly { groupId: string }[], groupsById: ReadonlyMap<string, ModifierGroup>): FlavorRow[] {
  const rows = new Map<string, FlavorRow>();
  columns.forEach((column, index) => {
    const group = groupsById.get(column.groupId);
    const options = [...(group?.modifiers ?? [])].sort(compareShowcase);
    for (const option of options) {
      const key = normalizeText(option.name);
      let row = rows.get(key);
      if (!row) {
        row = { key, name: option.name, description: "", imageUrl: null, cells: columns.map(() => null), active: false };
        rows.set(key, row);
      }
      if (!row.cells[index]) row.cells[index] = { groupId: column.groupId, option };
      if (!row.description && option.description) row.description = option.description;
      if (!row.imageUrl && option.imageUrl) row.imageUrl = option.imageUrl;
      if (option.isActive) row.active = true;
    }
  });
  return [...rows.values()];
}

export function flavorFamilies(products: readonly Product[], groupsById: ReadonlyMap<string, ModifierGroup>): FlavorFamily[] {
  const families: FlavorFamily[] = [];
  const byCategory = new Map<string, Product[]>();
  for (const product of [...flavorProducts(products, groupsById)].sort(compareShowcase)) {
    const size = sizeGroupOf(product, groupsById);
    const group = priceGroupOf(product, groupsById) as ModifierGroup;
    if (size) {
      const columns: FlavorColumn[] = [...size.modifiers]
        .filter((option) => option.isActive)
        .sort(compareShowcase)
        .map((option) => ({ key: `${product.id}:${option.id}`, label: option.name, groupId: group.id, products: [product], size: option }));
      // No modo tamanho, todas as colunas leem o mesmo grupo de sabores.
      const rows = rowsOf([{ groupId: group.id }], groupsById).map((row) => ({
        ...row,
        cells: columns.map(() => row.cells[0]),
      }));
      families.push({ key: `size:${product.id}`, label: product.name, mode: "size", columns, rows, onlyOneSize: 0 });
      continue;
    }
    const key = product.categoryId ?? "none";
    byCategory.set(key, [...(byCategory.get(key) ?? []), product]);
  }
  for (const [categoryId, list] of byCategory) {
    const all: FlavorColumn[] = [];
    for (const product of list) {
      const group = priceGroupOf(product, groupsById) as ModifierGroup;
      const same = all.find((column) => column.groupId === group.id);
      if (same) same.products.push(product);
      else all.push({ key: group.id, label: product.name, groupId: group.id, products: [product] });
    }
    const parts = clusters(all, groupsById);
    for (const [index, columns] of parts.entries())
      families.push(familyOf(`cat:${categoryId}${index ? `:${index}` : ""}`, columns, groupsById, parts.length > 1));
  }
  return families;
}

/** Minimo de sabores em comum para dois tamanhos serem da mesma familia. */
export const FAMILY_MIN_SHARED = 3;

/**
 * Dois grupos sao tamanhos da mesma pizza quando dividem pelo menos metade
 * dos nomes do MENOR grupo, e no minimo 3 nomes. Um nome so em comum
 * ("Calabresa" no Calzone e na Pizza Grande) nao junta: renomear ou pausar
 * na linha gravaria nos dois.
 */
export function sameFamily(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  let shared = 0;
  for (const name of left) if (right.has(name)) shared += 1;
  const smaller = Math.min(left.size, right.size);
  return shared >= FAMILY_MIN_SHARED && shared * 2 >= smaller;
}

/*
 * Produtos da mesma categoria so sao tamanhos um do outro se os grupos que
 * dao o preco passam em `sameFamily` (direto ou por um terceiro tamanho):
 * cada grupo de colunas ligado assim vira uma familia. O resto fica sozinho.
 */
function clusters(columns: readonly FlavorColumn[], groupsById: ReadonlyMap<string, ModifierGroup>): FlavorColumn[][] {
  const names = columns.map(
    (column) => new Set((groupsById.get(column.groupId)?.modifiers ?? []).map((option) => normalizeText(option.name))),
  );
  const out: number[][] = [];
  columns.forEach((_, index) => {
    const hits = out.filter((cluster) => cluster.some((member) => sameFamily(names[member], names[index])));
    if (!hits.length) {
      out.push([index]);
      return;
    }
    const [first, ...rest] = hits;
    first.push(index);
    for (const other of rest) {
      first.push(...other);
      out.splice(out.indexOf(other), 1);
    }
  });
  return out.map((cluster) => cluster.sort((left, right) => left - right).map((index) => columns[index]));
}

function familyOf(
  key: string,
  columns: FlavorColumn[],
  groupsById: ReadonlyMap<string, ModifierGroup>,
  split: boolean,
): FlavorFamily {
  const first = columns[0].products[0];
  const labels = shortLabels(columns.map((column) => column.products[0].name));
  columns.forEach((column, index) => {
    column.label = labels[index] || column.products[0].name;
  });
  const rows = rowsOf(columns, groupsById);
  const onlyOneSize = columns.length > 1 ? rows.filter((row) => row.cells.filter(Boolean).length === 1).length : 0;
  // Categoria partida em familias: cada uma leva o nome do produto, nao o da categoria.
  const label = split && columns.length === 1 ? first.name : (first.category?.name ?? first.name);
  return { key, label, mode: "products", columns, rows, onlyOneSize };
}

/** O preco que a celula mostra: o da opcao, ou (tamanho explicito) a conta do tamanho. */
export function cellPrice(family: FlavorFamily, columnIndex: number, cell: FlavorCell | null): number | null {
  if (!cell) return null;
  const column = family.columns[columnIndex];
  if (family.mode === "products" || !column.size) return cell.option.priceCents;
  const base = column.products[0]?.priceCents ?? 0;
  return base + column.size.priceCents + scaled(cell.option.priceCents, column.size.priceMultiplierBps ?? 10000);
}

function scaled(cents: number, bps: number): number {
  try {
    return checkedScaleCentsByBps(cents, bps);
  } catch {
    return cents;
  }
}

/** A coluna da conta: a primeira onde os dois sabores existem (preferindo a de metades). */
export function halvesColumn(family: FlavorFamily, rows: readonly FlavorRow[], groupsById: ReadonlyMap<string, ModifierGroup>): number {
  const both = family.columns
    .map((column, index) => ({ column, index }))
    .filter(({ index }) => rows.every((row) => row.cells[index]));
  const halves = both.find(({ column }) => groupsById.get(column.groupId)?.builderRole === "HALVES");
  return (halves ?? both[0])?.index ?? -1;
}

/** Dois sabores: o cliente paga o mais caro. */
export function halvesTotal(prices: readonly number[]): number {
  return prices.length ? Math.max(...prices) : 0;
}

export function pausedCount(family: FlavorFamily): number {
  return family.rows.filter((row) => !row.active).length;
}

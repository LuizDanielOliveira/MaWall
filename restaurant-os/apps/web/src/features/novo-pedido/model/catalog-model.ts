/*
 * O CARDAPIO DO NOVO PEDIDO: busca, categorias, pausados e marca.
 *
 * - A busca ignora acento e caixa ("agua" acha "Agua sem Gas"), procura cada
 *   palavra no nome e na categoria, e entende quantidade na frente
 *   ("3 coca" = tres da primeira coca; "2x x-bacon" tambem).
 * - Pausado (produto indisponivel, praca sem estacao, categoria inativa) NAO
 *   some: fica riscado no fim, para o caixa dizer "acabou" ao cliente. Ele
 *   tambem nao sai do lugar quando acaba no meio do envio (B5): a ordem vem do
 *   cadastro, nunca do estado. No QUADRO (desenho novo, >= 1280 px) o pausado
 *   fica no lugar onde o caixa decorou (`pausedInPlace`; decisao do dono,
 *   11/11/2026), e o chip "Pausados (N)" junta todos.
 * - Marca (#500): com a lente de marcas, o produto e da marca pela categoria
 *   (`productInBrand`); item de outra marca aparece com aviso na busca.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Category, Product } from "../../../lib/api";
import { productInBrand } from "../../../lib/brand-lens-scope";
import { productIsSellable } from "../../../components/orders/direct-cart.js";

export type Unavailable = "paused" | "category" | "station";

/**
 * O produto e da marca? `lensBrandId` fala a lingua da LENTE (`null` = todas
 * as marcas, "none" = a loja principal): e a marca do rascunho, que nasce da
 * lente ativa e so muda por escolha do operador no modal. Toda pergunta de
 * marca do Novo pedido passa por aqui.
 */
export function inBrand(
  product: Pick<Product, "category">,
  lensBrandId: string | null,
): boolean {
  return productInBrand(product, lensBrandId);
}

/**
 * O produto vende em ALGUMA loja? Categoria tirada da loja principal
 * (`mainStoreHidden`) e sem marca ligada nao vende em lugar nenhum: e a
 * sobra de quando a marca ganhou a copia dela. Com varias marcas e nenhuma
 * escolhida ("Pelo 1o item", e a Mesa), essas sobras apareciam ao lado das
 * copias e o cardapio mostrava cada categoria duas vezes (Caserita,
 * 13/11/2026). Produto sem categoria e da loja principal.
 */
export function soldInSomeStore(product: Pick<Product, "category">): boolean {
  const category = product.category;
  if (!category) return true;
  return category.mainStoreHidden !== true || (category.brands?.length ?? 0) > 0;
}

export type CatalogEntry = {
  product: Product;
  /** Por que nao vende agora; `null` = vende. */
  unavailable: Unavailable | null;
  /** Produto com grupo de complemento: o toque abre a montagem. */
  hasChoices: boolean;
  /** Fora da marca do pedido (so aparece na busca, com aviso). */
  otherBrand: boolean;
};

export type CategoryChip = { id: string; name: string; count: number; sortOrder: number };

export const fold = (value: string) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/**
 * O numero da busca e quantidade ou parte do NOME? Decidido POR PRODUTO na
 * hora de pegar (so no quadro, o desenho novo; abaixo de 1280 vale a main):
 * se o nome do produto pego contem "N resto" como escrito ("Pizza 4 Queijos"
 * para "4 queijos", "Combo 2 X-Burger" para "2 x-burger"), o numero era nome e
 * entra 1; senao entram N ("2 x-burger" no X-Burger, "2 coca" na Coca-Cola 2
 * litros). A busca e sempre pelo resto (o numero nao filtra), como a main.
 */
export function qtyForProduct(name: string, query: string, qty: number): number {
  if (qty <= 1) return qty;
  // A forma que o `parseQuery` entendeu ("2x x-burger" e "2 x x-burger" sao
  // "2 x-burger"), casada com BORDA de palavra a esquerda do numero ("2 coca"
  // nao casa o "12 coca" de "Kit 12 Coca-Cola"): C17.
  const parsed = parseQuery(query);
  const whole = `${parsed.qty} ${parsed.term.replace(/\s+/g, " ")}`;
  const hay = fold(name).replace(/\s+/g, " ");
  for (let at = hay.indexOf(whole); at >= 0; at = hay.indexOf(whole, at + 1)) {
    if (at === 0 || !/[0-9a-z]/.test(hay[at - 1])) return 1;
  }
  return qty;
}

/** "3 coca" -> 3 x "coca"; sem numero, 1. Ate 99 de uma vez. */
export function parseQuery(raw: string): { qty: number; term: string } {
  const text = fold(raw).trim();
  const match = text.match(/^(\d{1,2})\s*[x*]?\s+(.+)$/);
  if (match) {
    return { qty: Math.max(1, Math.min(99, Number(match[1]))), term: match[2].trim() };
  }
  return { qty: 1, term: text };
}

function unavailableOf(
  product: Product,
  streetSale: boolean,
): Unavailable | null {
  if (product.category && product.category.isActive === false) return "category";
  if (productIsSellable(product, { streetSale })) return null;
  if (product.isActive && product.isAvailable) return "station";
  return "paused";
}

const byShelf = (left: Product, right: Product) =>
  (left.category?.sortOrder ?? 9_999) - (right.category?.sortOrder ?? 9_999) ||
  (left.category?.name ?? "").localeCompare(right.category?.name ?? "") ||
  left.sortOrder - right.sortOrder ||
  left.name.localeCompare(right.name);

/**
 * O cardapio na ordem da vitrine, com os que nao vendem agora no fim (cada
 * grupo na ordem do cadastro); com `pausedInPlace` (o quadro), todo pausado
 * fica NO LUGAR. Produto inativo de vez (`isActive` falso) nem entra: e item
 * apagado, nao pausado.
 */
export function catalogEntries(
  products: readonly Product[],
  options: {
    brandId: string | null;
    streetSale?: boolean;
    /**
     * Vendiam quando o modal abriu: se acabarem agora (recusa no envio),
     * ficam NO LUGAR, riscados (B5), em vez de pular para o fim.
     */
    keepInPlace?: ReadonlySet<string> | null;
    /** O quadro (desenho novo): todo pausado fica no lugar. */
    pausedInPlace?: boolean;
    /** Varias marcas: o que nao vende em loja nenhuma fica de fora (`soldInSomeStore`). */
    orphansOut?: boolean;
  },
): CatalogEntry[] {
  const entries = products
    .filter((product) => product.isActive && (!options.orphansOut || soldInSomeStore(product)))
    .map((product) => ({
      product,
      unavailable: unavailableOf(product, Boolean(options.streetSale)),
      hasChoices: (product.modifierGroups ?? []).length > 0,
      otherBrand: options.brandId ? !inBrand(product, options.brandId) : false,
    }))
    .sort((left, right) => byShelf(left.product, right.product));
  if (options.pausedInPlace) return entries;
  const inPlace = (entry: CatalogEntry) =>
    !entry.unavailable || Boolean(options.keepInPlace?.has(entry.product.id));
  return [...entries.filter(inPlace), ...entries.filter((entry) => !inPlace(entry))];
}

/** Os que vendem agora: quem acabar depois disto fica no lugar. */
export function sellableIds(entries: readonly CatalogEntry[]): Set<string> {
  return new Set(entries.filter((entry) => !entry.unavailable).map((entry) => entry.product.id));
}

/** As categorias com o que tem dentro (na marca), na ordem da vitrine. */
export function categoryChips(entries: readonly CatalogEntry[]): CategoryChip[] {
  const map = new Map<string, CategoryChip>();
  for (const entry of entries) {
    if (entry.otherBrand) continue;
    const category = entry.product.category as Category | null | undefined;
    const id = category?.id ?? entry.product.categoryId ?? "__none";
    const current = map.get(id) ?? {
      id,
      name: category?.name ?? "",
      count: 0,
      sortOrder: category?.sortOrder ?? 9_999,
    };
    current.count += 1;
    map.set(id, current);
  }
  return [...map.values()].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name),
  );
}

export const ALL = "__all";
export const PAUSED = "__paused";

/**
 * A prateleira da Comanda viva (>= 1280 px, decisao 3 do dono, 13/11/2026):
 * fora da busca, o pausado so aparece com o "Mostrar pausados" do trilho. O
 * que vendia quando o modal abriu e acabou depois (`soldAtOpen`, B5) fica no
 * lugar, riscado: o caixa ve que acabou onde decorou.
 */
export function shelfEntries(
  entries: readonly CatalogEntry[],
  pausedShown: boolean,
  soldAtOpen: ReadonlySet<string> | null,
): readonly CatalogEntry[] {
  if (pausedShown) return entries;
  return entries.filter((entry) => !entry.unavailable || Boolean(soldAtOpen?.has(entry.product.id)));
}

/** O que a grade mostra: categoria escolhida ou resultado da busca. */
export function visibleEntries(
  entries: readonly CatalogEntry[],
  input: { category: string; query: string },
): { list: CatalogEntry[]; qty: number; term: string } {
  const { qty, term } = parseQuery(input.query);
  if (term) {
    const words = term.split(/\s+/).filter(Boolean);
    const found = entries.filter((entry) => {
      const hay = fold(`${entry.product.name} ${entry.product.category?.name ?? ""}`);
      return words.every((word) => hay.includes(word));
    });
    // Da marca primeiro; de outra marca no fim (com aviso no ladrilho).
    return {
      qty,
      term,
      list: [
        ...found.filter((entry) => !entry.otherBrand),
        ...found.filter((entry) => entry.otherBrand),
      ],
    };
  }
  const mine = entries.filter((entry) => !entry.otherBrand);
  if (input.category === PAUSED) {
    return { qty: 1, term: "", list: mine.filter((entry) => entry.unavailable) };
  }
  if (input.category === ALL || !input.category) return { qty: 1, term: "", list: mine };
  return {
    qty: 1,
    term: "",
    list: mine.filter(
      (entry) =>
        (entry.product.category?.id ?? entry.product.categoryId ?? "__none") === input.category,
    ),
  };
}

/**
 * Marcas (da lente) que vendem este produto. Um produto so de uma marca trava
 * a marca do pedido no primeiro item (bebida das duas nao decide).
 */
export function brandsOfProduct(
  product: Product,
  brandIds: readonly string[],
): string[] {
  return brandIds.filter((brandId) => inBrand(product, brandId));
}

/**
 * Pedacos do nome que nao quebram no ladrilho: a palavra com hifen
 * ("Coca-Cola") e o numero com a unidade ("2 L", "350 ml"). O texto continua
 * o mesmo (busca e leitor de tela acham), so a quebra muda.
 */
export function nameParts(name: string): Array<{ text: string; keep: boolean }> {
  const glued = name.replace(/(\d)\s+([A-Za-z]{1,3}\.?)(?=\s|$)/g, "$1\u00a0$2");
  return glued
    .split(/(\S*-\S*)/)
    .filter((text) => text !== "")
    .map((text) => ({ text, keep: /-/.test(text) && !/\s/.test(text) }));
}

/** As palavras como o ladrilho quebra: so no espaco comum (`nameParts` cola o resto). */
export const wordsOf = (name: string) =>
  nameParts(name)
    .map((part) => part.text)
    .join("")
    .split(/ +/)
    .filter(Boolean);

/**
 * Quantas linhas um texto ocupa quebrando so entre palavras, como o
 * navegador: a 1a linha tem `first` de largura (o nome contorna o valor), as
 * outras `rest`. `measure` da a largura na fonte da tela (canvas); sem fonte
 * para medir (0), tudo cabe numa linha. Na duvida (1 px), conta uma linha a
 * mais: sobra um respiro, nunca falta lugar.
 */
export function lineCount(words: readonly string[], measure: (text: string) => number, first: number, rest: number) {
  const space = measure(" ");
  let lines = 1;
  let limit = first;
  let used = -1;
  for (const word of words) {
    const width = measure(word);
    if (used < 0) {
      used = width;
    } else if (used + space + width <= limit - 1) {
      used += space + width;
    } else {
      lines += 1;
      limit = rest;
      used = width;
    }
  }
  return lines;
}

/**
 * O LADRILHO PELA ALTURA DO CONTEUDO (M9, N7). Os numeros sao os da folha
 * (`.np-tile`, `.np-tile .np-r1`, `.np-tile .np-r2`): respiro 10/11 e borda,
 * nome de 16 px x 1,2 contornando o valor, a linha de baixo ("com opcoes",
 * etiqueta, valor embaixo) de 22 px com 4 de espaco. O nome tem ate 3 linhas,
 * tambem no celular em linhas (nome e valor lado a lado, 15 px x 1,2).
 */
export const TILE = {
  pad: 23,
  side: 28,
  line: 19.2,
  meta: 26,
  lines: 3,
  min: 52,
  rowPad: 14,
  rowSide: 24,
  rowLine: 18,
  rowLines: 3,
  rowMin: 48,
  /** Celular: o selo da quantidade, o valor e a seta dividem a linha com o nome. */
  rowBadge: 34,
  rowChevron: 26,
} as const;

export type TileText = {
  name: string;
  /** O valor que o ladrilho mostra ("" = sem valor ainda). */
  amount: string;
  paused: boolean;
  /** Tem a linha de baixo lado a lado ("com opcoes", outra marca, pausado). */
  meta: boolean;
  /** Celular: a seta de "com opcoes" ao lado do valor. */
  chevron: boolean;
};

export type TileMeasure = {
  name: (text: string) => number;
  amount: (text: string) => number;
};

/**
 * O ladrilho pede o valor embaixo do nome? A 1a palavra nao cabe ao lado do
 * valor, ou o nome lado a lado passaria de 3 linhas. Vale para a pagina toda.
 */
export function tileNeedsBelow(tile: TileText, width: number, measure: TileMeasure) {
  if (tile.paused || !tile.amount) return false;
  const words = wordsOf(tile.name);
  if (!words.length) return false;
  const inner = width - TILE.side;
  const beside = inner - measure.amount(tile.amount) - 8;
  if (measure.name(words[0]) > beside - 1) return true;
  return lineCount(words, measure.name, beside, inner) > TILE.lines;
}

/** A altura natural do ladrilho (o maior da linha da grade decide a linha). */
export function tileHeight(tile: TileText, width: number, below: boolean, measure: TileMeasure, rows = false) {
  const words = wordsOf(tile.name);
  if (rows) {
    const room =
      width - TILE.rowSide - TILE.rowBadge - measure.amount(tile.amount) - 10 - (tile.chevron ? TILE.rowChevron : 0);
    const lines = Math.min(TILE.rowLines, lineCount(words, measure.name, room, room));
    return Math.max(TILE.rowMin, TILE.rowPad + lines * TILE.rowLine);
  }
  const inner = width - TILE.side;
  const beside = below || tile.paused || !tile.amount ? inner : inner - measure.amount(tile.amount) - 8;
  const lines = Math.min(TILE.lines, lineCount(words, measure.name, beside, inner));
  return Math.max(TILE.min, TILE.pad + lines * TILE.line + (below || tile.meta ? TILE.meta : 0));
}

export type TilePage = { start: number; end: number; below: boolean };

/**
 * As paginas do cardapio pela altura das linhas da grade (cada linha tem a
 * altura do maior ladrilho dela). Se um ladrilho da pagina pede o valor
 * embaixo, a pagina toda leva o valor embaixo (N7) e as alturas sao refeitas
 * nesse arranjo. So depende da lista, da caixa e da fonte: tocar um produto
 * ou mudar a sacola nunca reorganiza a pagina.
 */
export function pageTiles(
  tiles: readonly TileText[],
  grid: { cols: number; width: number; height: number; gap: number; rows: boolean },
  measure: TileMeasure,
): TilePage[] {
  if (!tiles.length) return [{ start: 0, end: 0, below: false }];
  const cols = Math.max(1, grid.cols);
  const needs = tiles.map((tile) => !grid.rows && tileNeedsBelow(tile, grid.width, measure));
  const rowHeight = (from: number, below: boolean) => {
    let height = 0;
    for (let index = from; index < Math.min(from + cols, tiles.length); index += 1) {
      height = Math.max(height, tileHeight(tiles[index], grid.width, below, measure, grid.rows));
    }
    return height;
  };
  const pages: TilePage[] = [];
  let rows: number[] = [];
  let start = 0;
  let used = 0;
  let below = false;
  for (let from = 0; from < tiles.length; from += cols) {
    const rowNeeds = needs.slice(from, from + cols).some(Boolean);
    if (rows.length) {
      const nextBelow: boolean = below || rowNeeds;
      const usedNow =
        nextBelow && !below
          ? rows.reduce((sum, row, index) => sum + (index ? grid.gap : 0) + rowHeight(row, true), 0)
          : used;
      const need = grid.gap + rowHeight(from, nextBelow);
      if (usedNow + need <= grid.height + 0.5) {
        below = nextBelow;
        used = usedNow + need;
        rows.push(from);
        continue;
      }
      pages.push({ start, end: from, below });
      start = from;
    }
    below = rowNeeds;
    rows = [from];
    used = rowHeight(from, below);
  }
  pages.push({ start, end: tiles.length, below });
  return pages;
}

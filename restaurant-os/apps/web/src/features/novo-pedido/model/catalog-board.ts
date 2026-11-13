/*
 * O CARDAPIO COMO QUADRO (prototipo v4 aprovado em 11/11/2026). Funcoes
 * puras: o que o quadro do cardapio mostra e com que encaixe. O encaixe em si
 * (letra, colunas, linhas) e o do `board-layout.ts`; aqui mora so o que e do
 * cardapio:
 *
 * - "Tudo" em blocos por categoria (`tudoBlocks`); quando nao cabe inteiro, o
 *   `boardTudo` recolhe a maior categoria numa linha que abre a categoria.
 *   Se nem assim couber, o cardapio abre numa categoria (`fallbackCategory`),
 *   nunca numa de 1 produto por falta de espaco.
 * - A busca tem UM encaixe, calculado quando ela comeca (`searchFrame`): a
 *   letra e as colunas da visao em que o caixa estava. Digitar nunca muda a
 *   letra; acima da capacidade, "Mais N".
 * - O destacado da busca pula o pausado (`searchHighlight`, `stepHighlight`).
 * - Preco curto ("57", "29,99") e o "de 47" do produto de base zero com
 *   grupo obrigatorio (`needsFromPrice`, `fromPrice`).
 *
 * Comentario sem acento (catraca de i18n).
 */
import type { ModifierGroup, Product } from "../../../lib/api";
import type { CatalogEntry, CategoryChip } from "./catalog-model";
import {
  boardFrozen,
  boardLayoutBudget,
  boardTudo,
  geometry,
  glue,
  lineCount,
  wordsOf,
  type BoardBlock,
  type BoardBox,
  type BoardConfig,
  type BoardItem,
  type BoardLayout,
  type BoardMeasure,
  floorFor,
} from "./board-layout";
import {
  activeOptions,
  builderGroups,
  groupMax,
  groupMin,
  groupStyle,
  minPizzaPrice,
  pizzaGroups,
  unitPrice,
} from "./builder-model";

/** O encaixe dos produtos (o `CFG_PROD` do prototipo). O piso vem da janela. */
export const CATALOG_CFG: BoardConfig = {
  padX: 7,
  padY: 4,
  lh: 1.15,
  slot: 0,
  gap: 5,
  colGap: 14,
  rowGap: 2,
  minRowH: 44,
  maxColW: 420,
  minColW: 150,
  no: 0,
  menos: 0,
  chevron: 22,
  maxRowExtra: 12,
  maisH: 30,
  fsMax: 24,
  fsMin: 15,
  headH: 30,
  headHs: [
    [30, 2],
    [22, 2],
    [22, 0],
  ],
  recH: 46,
  orcamento: 0.1,
};

/** "Pausado" e "Outra marca" no lugar do preco: 13 px (o `PZF` do prototipo). */
export const PAUSED_FS = 13;

/**
 * O piso de letra pela JANELA (regra da casa): 15 px so em 1280x720 e
 * 1366x649; 16 px no resto do 1366; 17 px de 1440 para cima.
 */
export function catalogFloor(width: number, height: number) {
  // A mesma regra do quadro da montagem (uma fonte so).
  return floorFor(width, height);
}

export function catalogConfig(width: number, height: number): BoardConfig {
  return { ...CATALOG_CFG, fsMin: catalogFloor(width, height) };
}

/** A categoria do produto (a mesma chave dos chips). */
export const categoryId = (entry: CatalogEntry) =>
  entry.product.category?.id ?? entry.product.categoryId ?? "__none";

/**
 * Os blocos do "Tudo": cada categoria (na ordem dos chips) com os indices dos
 * seus produtos em `list`. Categoria sem produto na lista nao vira bloco.
 */
export function tudoBlocks(
  list: readonly CatalogEntry[],
  chips: ReadonlyArray<Pick<CategoryChip, "id" | "name">>,
  noCategory: string,
): BoardBlock[] {
  const byId = new Map<string, number[]>();
  list.forEach((entry, index) => {
    const id = categoryId(entry);
    const items = byId.get(id) ?? [];
    items.push(index);
    byId.set(id, items);
  });
  return chips
    .filter((chip) => byId.has(chip.id))
    .map((chip) => ({ cab: chip.name || noCategory, id: chip.id, itens: byId.get(chip.id) ?? [] }));
}

/**
 * Quando nem o "Tudo" parcial cabe: a 1a categoria com mais de um produto
 * (nunca abrir numa de 1 produto por falta de espaco); sem nenhuma, a 1a.
 */
export function fallbackCategory(chips: ReadonlyArray<Pick<CategoryChip, "id" | "count">>): string | null {
  return (chips.find((chip) => chip.count > 1) ?? chips[0])?.id ?? null;
}

/* ------------------------------ o preco ------------------------------ */

const requiredOnList = (product: Product) =>
  (product.modifierGroups ?? []).some((link) => {
    const group = link.modifierGroup;
    return Boolean(group && group.isActive !== false && (group.isRequired || group.minSelected > 0));
  });

/**
 * O produto mostra "de R$ X" (o menor preco possivel) em vez do preco de
 * base: a pizza meio a meio, e todo produto de base zero com grupo
 * obrigatorio (a lista do servidor ja traz o grupo; as opcoes vem no detalhe).
 */
export function needsFromPrice(product: Product) {
  if (product.builderKind === "HALF_AND_HALF") return true;
  return product.priceCents === 0 && requiredOnList(product);
}

/**
 * O menor preco possivel pelo detalhe, pelo mesmo calculo da montagem
 * (`unitPrice`): a pizza pelo `minPizzaPrice`; o resto escolhe, em cada grupo
 * obrigatorio, as opcoes mais baratas no minimo pedido. Grupo obrigatorio sem
 * opcao ativa: o preco de base (a montagem avisa que nao vende).
 */
export function fromPrice(detail: Product): number {
  const groups = builderGroups(detail);
  const pizza = pizzaGroups(detail);
  if (pizza) return minPizzaPrice(detail, groups, pizza);
  const choices: Array<{ modifierId: string; quantity: number }> = [];
  for (const group of groups) {
    const need = groupMin(group);
    if (need < 1) continue;
    const options = activeOptions(group)
      .slice()
      .sort((left, right) => left.priceCents - right.priceCents);
    if (!options.length) return detail.priceCents;
    if (groupStyle(group) === "stepper") {
      choices.push({ modifierId: options[0].id, quantity: Math.min(need, groupMax(group)) });
    } else {
      for (const option of options.slice(0, need)) choices.push({ modifierId: option.id, quantity: 1 });
    }
  }
  return unitPrice(detail, groups as ModifierGroup[], choices);
}

/* ------------------------------ o quadro ------------------------------ */

export type PriceOf = (entry: CatalogEntry) => string;

/**
 * Os itens do encaixe. Pausado e de outra marca nao tem preco: o lugar dele
 * leva "Pausado" ou "Outra marca" (`pausado`, a largura do maior dos dois).
 * O nome e o de exibicao (`glue`); busca, aria e comanda usam o real.
 */
export function boardItems(list: readonly CatalogEntry[], priceOf: PriceOf): BoardItem[] {
  return list.map((entry) => {
    const off = Boolean(entry.unavailable) || entry.otherBrand;
    return { nome: glue(entry.product.name), preco: off ? "" : priceOf(entry), pausado: off };
  });
}

/** Algum preco com centavos: a coluna das centenas fica na mesma regua. */
export const withCents = (items: readonly BoardItem[]) => items.some((item) => /,\d\d$/.test(item.preco));

/** A visao "Tudo": null = nem recolhendo cabe (abre numa categoria). */
export function tudoLayout(
  items: readonly BoardItem[],
  blocks: readonly BoardBlock[],
  box: BoardBox,
  cfg: BoardConfig,
  measure: BoardMeasure,
): BoardLayout | null {
  if (!items.length || !blocks.length || box.w <= 0 || box.h <= 0) return null;
  return boardTudo(items, blocks, box, cfg, measure);
}

/** Uma categoria (ou "Pausados"): o orcamento de quebras do quadro. */
export function categoryLayout(
  items: readonly BoardItem[],
  box: BoardBox,
  cfg: BoardConfig,
  measure: BoardMeasure,
): BoardLayout {
  return boardLayoutBudget(items, box, cfg, measure);
}

export type SearchFrame = Pick<BoardLayout, "fs" | "cols" | "rowH" | "colW" | "prW">;

/**
 * O encaixe da busca, calculado UMA vez quando ela comeca: a letra da visao
 * em que o caixa estava e as colunas IGUAIS em que todo nome do cardapio cabe
 * em 2 linhas (assim nenhum resultado ganha reticencias, digite o que
 * digitar). Sem visao, a do "Tudo"; sem as duas, o piso.
 */
export function searchFrame(
  items: readonly BoardItem[],
  box: BoardBox,
  cfg: BoardConfig,
  measure: BoardMeasure,
  current: Pick<BoardLayout, "fs" | "cols" | "rowH"> | null,
  tudo: Pick<BoardLayout, "fs" | "cols"> | null,
): SearchFrame {
  const sample = items.length ? items : [{ nome: "x", preco: "0" }];
  const frame = (cols: number, fs: number): SearchFrame | null => {
    const g = geometry(sample, fs, cfg, measure);
    const space = measure.espaco(fs);
    const colW = Math.min(cfg.maxColW, (box.w - cfg.colGap * (cols - 1)) / cols);
    if (colW < cfg.minColW) return null;
    const ok = items.every((item) => {
      const cell = item.pausado ? g.pzW : item.preco ? g.prW : 0;
      const room = colW - g.fixed - (cell ? cell + cfg.gap : 0);
      return lineCount(wordsOf(item.nome), (word) => measure.nome(word, fs), space, room, room) <= 2;
    });
    return ok ? { fs, cols, rowH: g.rowH, colW, prW: g.prW } : null;
  };
  if (current) {
    for (let cols = current.cols; cols >= 1; cols -= 1) {
      const found = frame(cols, current.fs);
      if (found) return { ...found, rowH: Math.max(found.rowH ?? 0, current.rowH) };
    }
  }
  if (tudo) {
    for (let fs = tudo.fs; fs >= cfg.fsMin; fs -= 1) {
      const found = frame(tudo.cols, fs);
      if (found) return found;
    }
  }
  const maxCols = Math.max(1, Math.floor((box.w + cfg.colGap) / (cfg.minColW + cfg.colGap)));
  for (let cols = maxCols; cols >= 1; cols -= 1) {
    const found = frame(cols, cfg.fsMin);
    if (found) return found;
  }
  const g = geometry(sample, cfg.fsMin, cfg, measure);
  return { fs: cfg.fsMin, cols: 1, rowH: g.rowH, colW: Math.min(cfg.maxColW, box.w), prW: g.prW };
}

/** Os resultados da busca no encaixe congelado (os primeiros + "Mais N"). */
export function searchLayout(
  items: readonly BoardItem[],
  box: BoardBox,
  frame: SearchFrame,
  cfg: BoardConfig,
  measure: BoardMeasure,
): BoardLayout {
  return boardFrozen(items, box, frame, cfg, measure);
}

/* ------------------------------ o destacado ------------------------------ */

const sellable = (entry: CatalogEntry | undefined) => Boolean(entry && !entry.unavailable);

/**
 * O destacado da busca pula o pausado: o 1o que vende a partir de `hl`; sem
 * nenhum depois, o 1o que vende; sem nenhum, o 1o da lista (o Enter avisa no
 * lugar que esta pausado).
 */
export function searchHighlight(list: readonly CatalogEntry[], hl: number) {
  if (!list.length) return -1;
  const start = Math.max(0, Math.min(hl, list.length - 1));
  for (let index = start; index < list.length; index += 1) if (sellable(list[index])) return index;
  for (let index = 0; index < start; index += 1) if (sellable(list[index])) return index;
  return 0;
}

/** Seta para baixo/cima na busca: o proximo que vende; no fim, fica. */
export function stepHighlight(list: readonly CatalogEntry[], hl: number, dir: 1 | -1) {
  const from = searchHighlight(list, hl);
  for (let index = from + dir; index >= 0 && index < list.length; index += dir) {
    if (sellable(list[index])) return index;
  }
  return from;
}

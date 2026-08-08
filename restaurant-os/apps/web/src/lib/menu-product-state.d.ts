import type { KitchenStation, ModifierGroup, Product } from "./api";

export type SaleState = "SELLING" | "PAUSED" | "BLOCKED";

/**
 * Três pesos, e a diferença entre eles é o que a tela antiga não fazia.
 *
 * - `BLOCK`: o servidor recusa a venda. Precisa de conserto.
 * - `ATTENTION`: vende hoje, mas vai doer na operação.
 * - `POLISH`: organização do catálogo. NÃO é erro e NÃO é sucesso — é a faixa
 *   onde mora "sem categoria", que a tela antiga pintava de verde.
 */
export type IssueKind = "BLOCK" | "ATTENTION" | "POLISH";

export type Message = {
  key: string;
  params?: Record<string, string | number>;
};

export type ProductIssue = Message & {
  /** Identidade estável — usada em teste e como chave de lista. */
  id: string;
  kind: IssueKind;
};

export type ProductState = {
  state: SaleState;
  /** Uma frase. Sempre existe, inclusive quando está tudo certo. */
  explanation: Message;
  issues: ProductIssue[];
  /**
   * Quantas regras APLICÁVEIS a este produto passaram. O denominador varia de
   * propósito — SERVICE não passa pela cozinha, e as regras de estação não
   * chegam a rodar para ele.
   */
  checksPassed: number;
  /**
   * `null` quando não dá para calcular. Nunca 100% por custo ausente: um
   * percentual que parece preciso sobre dado incompleto é pior que um "—".
   */
  marginPercent: number | null;
};

export type ModifierGroupFacts = {
  id: string;
  name: string;
  isActive: boolean;
  isRequired: boolean;
  minSelected: number;
  activeOptionCount: number;
};

export type CatalogHealth = {
  total: number;
  selling: number;
  paused: number;
  blocked: number;
  attention: number;
  polish: number;
};

export function indexModifierGroups(
  groups: ModifierGroup[],
): Map<string, ModifierGroupFacts>;

/**
 * Custo por unidade segundo a autoridade única do servidor
 * (`effectiveCostCents`), com fallback para `costCents` quando o servidor é
 * anterior. `null` = custo não cadastrado em nenhum degrau — nunca `0`.
 *
 * É a ÚNICA resolução de custo desta tela: a margem e o aviso "sem custo
 * cadastrado" saem daqui, e por isso não podem discordar.
 */
export function effectiveCostOf(
  product: Pick<Product, "costCents"> & { effectiveCostCents?: number | null },
): number | null;

/**
 * Margem sobre o preço a partir de `effectiveCostOf`.
 * `null` = custo não cadastrado; nunca 100% por ausência de dado.
 */
export function marginPercentOf(product: Product): number | null;

export function resolveProductState(
  product: Product,
  modifierIndex: Map<string, ModifierGroupFacts>,
  station: KitchenStation | null,
): ProductState;

export function summarizeCatalog(
  states: Map<string, ProductState>,
): CatalogHealth;

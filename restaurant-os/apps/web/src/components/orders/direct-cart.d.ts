import type { ModifierGroup, Product } from "../../lib/api";
import type { ModifierSelection } from "../modifiers/modifiers.types";

/**
 * Uma linha da sacola. `id` e a assinatura da escolha: o mesmo produto com
 * complementos diferentes sao linhas diferentes, e com os mesmos complementos e
 * a mesma linha com quantidade maior.
 */
export type DirectCartLine = {
  id: string;
  productId: string;
  name: string;
  /** Preco do produto + complementos escolhidos. Estimativa de tela. */
  unitPriceCents: number;
  quantity: number;
  modifiers: ModifierSelection[];
  /** Frase curta das escolhas para a linha da sacola. */
  modifierSummary: string;
};

export type DirectCartEntry = {
  productId: string;
  name: string;
  unitPriceCents: number;
  quantity?: number;
  modifiers?: ModifierSelection[];
  modifierSummary?: string;
};

export type DirectOrderItemPayload = {
  productId: string;
  quantity: number;
  modifiers?: Array<{ modifierId: string; quantity: number }>;
};

export function selectionSignature(
  productId: string,
  modifiers?: ModifierSelection[],
): string;

export function addCartLine(
  lines: DirectCartLine[],
  entry: DirectCartEntry,
): DirectCartLine[];

export function changeCartQuantity(
  lines: DirectCartLine[],
  lineId: string,
  delta: number,
): DirectCartLine[];

export function removeCartLine(
  lines: DirectCartLine[],
  lineId: string,
): DirectCartLine[];

export function cartTotalCents(lines: DirectCartLine[]): number;

export function cartItemCount(lines: DirectCartLine[]): number;

export function cartQuantityOfProduct(
  lines: DirectCartLine[],
  productId: string,
): number;

export function cartToDirectItems(
  lines: DirectCartLine[],
): DirectOrderItemPayload[];

/**
 * `true` quando o produto tem grupo de complemento vinculado — a tela abre o
 * seletor em vez de somar direto. A lista resumida do endpoint de produtos nao
 * diz se o grupo esta ativo, entao a resposta e "confira no detalhe".
 */
export function productNeedsChoice(
  product: Pick<Product, "modifierGroups"> | null | undefined,
): boolean;

export function productIsSellable(
  product:
    | Pick<
        Product,
        | "isActive"
        | "isAvailable"
        | "type"
        | "kitchenStationId"
        | "kitchenStation"
        | "fallbackStation"
      >
    | null
    | undefined,
  options?: { streetSale?: boolean },
): boolean;

/**
 * Grupos obrigatorios sem nenhuma opcao ativa: o servidor recusa a venda deste
 * produto, e a tela precisa dizer isso em vez de abrir um grupo vazio.
 */
export function groupsWithoutOption(groups: ModifierGroup[]): ModifierGroup[];

/**
 * Frase curta das escolhas ("Mal passado · 2x Bacon"). Opcao fora dos grupos do
 * produto e ignorada: a tela so promete o que o servidor cobra.
 */
export function describeSelections(
  groups: ModifierGroup[],
  selections: ModifierSelection[],
): string;

/** Grupos ativos do produto DETALHADO, obrigatorios primeiro. */
export function choosableGroups(
  product: Pick<Product, "modifierGroups"> | null | undefined,
): ModifierGroup[];

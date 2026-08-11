import type { Category, Product } from "../../lib/api";

/**
 * O que o produto faz no link publico.
 *
 * - `VISIBLE`: aparece e da para pedir.
 * - `SOLD_OUT`: aparece riscado (esgotado).
 * - `HIDDEN`: nao aparece, porque o produto esta inativo.
 * - `SECTION_OFF`: nao aparece porque a CATEGORIA esta desligada — o item
 *   some do link inteiro, e nem cai na secao "sem categoria".
 */
export type ShowcaseVisibility =
  "VISIBLE" | "SOLD_OUT" | "HIDDEN" | "SECTION_OFF";

export type ShowcaseSection = {
  /** `null` e a secao dos produtos sem categoria. */
  id: string | null;
  /** `null` na secao sem categoria: o nome vem do catalogo de traducao. */
  name: string | null;
  active: boolean;
  items: Product[];
};

export function compareShowcase(left: Product, right: Product): number;
export function sortShowcase(products: Product[]): Product[];
export function isUntouchedSection(products: Product[]): boolean;
export function showcaseVisibility(
  product: Product,
  categoryActive: boolean,
): ShowcaseVisibility;
export function moveInList(ids: string[], from: number, to: number): string[];
export function showcaseSections(
  categories: Category[],
  products: Product[],
): ShowcaseSection[];
export function orderChanged(original: string[], next: string[]): boolean;

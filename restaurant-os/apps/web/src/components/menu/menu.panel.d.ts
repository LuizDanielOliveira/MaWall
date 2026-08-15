import type { Product } from "../../lib/api";
import type { MenuPanelState, ProductFormValues } from "./menu.types";

export type ProductFormPanel = Extract<
  MenuPanelState,
  { mode: "product-form" }
>;

/** Formulario em branco (criar do zero). */
export function newProductPanel(): ProductFormPanel;

/** Editar: valores e identidade do MESMO produto. */
export function editProductPanel(product: Product): ProductFormPanel;

/**
 * Duplicar: valores da origem sem a identidade dela (e sem o SKU, que e unico
 * por filial). `copyName` vem do catalogo de traducao do chamador.
 */
export function duplicateProductPanel(
  product: ProductFormValues,
  copyName: string,
): ProductFormPanel;

/**
 * Criar ou atualizar. Decide por `productId` — nunca pela presenca de valores
 * no formulario.
 */
export function productSaveTarget(
  panel: MenuPanelState | null | undefined,
): { action: "create" } | { action: "update"; productId: string };

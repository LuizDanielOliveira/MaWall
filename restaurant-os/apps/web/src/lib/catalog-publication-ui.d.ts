import type {
  CatalogPublicationItemPlan,
  CatalogPublicationItemResult,
  CatalogPublicationOutcome,
  CatalogPublicationPreview,
} from "./api";

export type CatalogReviewRow = {
  item: CatalogPublicationItemPlan;
  /** Preco publicado hoje no parceiro; `null` quando o item ainda nao existe la. */
  publishedCents: number | null;
  deltaCents: number | null;
  direction: "up" | "down" | "flat";
  /** Selo de complementos; `null` quando nenhum grupo sobe com o item. */
  modifiers: { groups: number; options: number } | null;
  /** Selo de foto: verdadeiro quando a publicacao sobe a foto junto do PUT. */
  photo: boolean;
};

export const CATALOG_REASON_MIN: number;
export const CATALOG_REASON_MAX: number;
export const CATALOG_PLAN_TTL_MS: number;

export { providerSupportsCatalogPublication } from "./catalog-publication-providers";
export function publishedPriceCents(
  item: Pick<CatalogPublicationItemPlan, "priceCents" | "priceDeltaCents">,
): number | null;
export function hasCatalogChanges(
  items: readonly Pick<CatalogPublicationItemPlan, "action">[] | undefined,
): boolean;
export function countHousePricedChanges(
  items:
    | readonly Pick<CatalogPublicationItemPlan, "action" | "priceSource">[]
    | undefined,
): number;
export function catalogReviewRows(
  items: readonly CatalogPublicationItemPlan[] | undefined,
  options?: { includeUnchanged?: boolean },
): CatalogReviewRow[];
export function itemModifierSummary(
  item:
    | Partial<Pick<CatalogPublicationItemPlan, "optionGroups">>
    | null
    | undefined,
): { groups: number; options: number } | null;
export function itemPhotoGoesUp(
  item:
    | Partial<Pick<CatalogPublicationItemPlan, "imageUrl">>
    | null
    | undefined,
): boolean;
export function hasImageWarning(
  entry:
    | Partial<Pick<CatalogPublicationItemResult, "photoWarning">>
    | null
    | undefined,
): boolean;
export function isCatalogPlanExpired(
  readAtMs: number | null | undefined,
  now?: number,
): boolean;
export function canPublishCatalog(input: {
  /** O ENVELOPE do preview, com o plano aninhado em `plan`. */
  plan?: CatalogPublicationPreview | null;
  publicId?: string;
  confirm?: string;
  reason?: string;
  houseAcknowledged?: boolean;
  swingAcknowledged?: boolean;
  pending?: boolean;
  expired?: boolean;
  locked?: boolean;
  /** Permissao de cardapio do usuario (menu.manage + product.view). */
  allowed?: boolean;
}): boolean;
export function isPublishedOutcome(
  outcome: CatalogPublicationOutcome,
): boolean;
export function isFailedPublicationOutcome(
  outcome: CatalogPublicationOutcome,
): boolean;
export function countPublicationFailures(
  items:
    | readonly Pick<CatalogPublicationItemResult, "outcome">[]
    | undefined,
): number;

import type {
  CatalogImportFill,
  CatalogImportItemPlan,
  CatalogImportPreview,
  CatalogImportResult,
} from "./api";

export type ImportReviewRow = {
  item: CatalogImportItemPlan;
  /** Preco da casa que existe hoje aqui; `null` quando o produto vai nascer. */
  localHouseCents: number | null;
  /** Preco de canal ja decidido aqui que diverge do publicado la. */
  channelDivergence:
    | { code: "CHANNEL_PRICE_DIVERGES"; localCents: number; partnerCents: number }
    | null;
  groups: number;
  options: number;
  fills: CatalogImportFill[];
};

export const IMPORT_REASON_MIN: number;
export const IMPORT_REASON_MAX: number;
export const IMPORT_PLAN_TTL_MS: number;

export function providerSupportsCatalogImport(provider: string): boolean;
export function hasImportWork(
  items: readonly Pick<CatalogImportItemPlan, "action">[] | undefined,
): boolean;
export function countHousePriceAdoptions(
  items: readonly Pick<CatalogImportItemPlan, "action" | "notes">[] | undefined,
): number;
export function countNameMatches(
  items:
    | readonly Pick<CatalogImportItemPlan, "action" | "matchedBy">[]
    | undefined,
): number;
export function importReviewRows(
  items: readonly CatalogImportItemPlan[] | undefined,
  options?: { includeUnchanged?: boolean },
): ImportReviewRow[];
export function countPlannedGroups(
  item: Partial<Pick<CatalogImportItemPlan, "groups">> | null | undefined,
): number;
export function countPlannedOptions(
  item: Partial<Pick<CatalogImportItemPlan, "groups">> | null | undefined,
): number;
export function isImportPlanExpired(
  readAtMs: number | null | undefined,
  now?: number,
): boolean;
export function canImportCatalog(input: {
  /** O ENVELOPE do preview, com o plano aninhado em `plan`. */
  plan?: CatalogImportPreview | null;
  publicId?: string;
  confirm?: string;
  reason?: string;
  houseAcknowledged?: boolean;
  matchAcknowledged?: boolean;
  /** Praca escolhida para os produtos que nascem. */
  kitchenStationId?: string;
  /** Quantas pracas ATIVAS a filial tem. Zero = nao ha o que escolher. */
  stationOptions?: number;
  pending?: boolean;
  expired?: boolean;
  locked?: boolean;
  /** Permissao de cardapio do usuario (menu.manage + product.view). */
  allowed?: boolean;
}): boolean;
export function needsKitchenStation(input: {
  items?: readonly Pick<CatalogImportItemPlan, "action">[];
  stationOptions?: number;
}): boolean;
export function needsPublishToClaim(
  result: Pick<CatalogImportResult, "claimPending"> | null | undefined,
): boolean;
export function countImportedItems(
  summary: CatalogImportResult["summary"] | null | undefined,
): number;

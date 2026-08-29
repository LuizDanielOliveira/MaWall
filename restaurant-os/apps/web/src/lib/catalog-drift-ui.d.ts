import type {
  CatalogPriceSource,
  IntegrationReconciliationIssue,
} from "./api";

export type CatalogIssueType =
  | "CATALOG_PRICE_DRIFT"
  | "CATALOG_NAME_DRIFT"
  | "CATALOG_AVAILABILITY_DRIFT"
  | "CATALOG_PARTNER_ONLY_ITEM";

export type CatalogIssueSeverity = "CRITICAL" | "WARNING";

export type CatalogIssueAction =
  | "MAP"
  | "SET_CHANNEL_PRICE"
  | "REPUBLISH"
  | "NONE";

export type CatalogIssueEvidence =
  | {
      kind: "PRICE";
      expectedCents: number;
      actualCents: number;
      priceSource: CatalogPriceSource | null;
      fromHousePrice: boolean;
    }
  | { kind: "NAME"; expectedName: string; actualName: string }
  | {
      kind: "AVAILABILITY";
      houseSellable: boolean;
      partnerSellable: boolean;
      partnerSellingWhatHouseCannot: boolean;
      isActive: boolean | null;
      isAvailable: boolean | null;
    }
  | {
      kind: "PARTNER_ONLY";
      partnerName: string | null;
      partnerPriceCents: number | null;
      partnerStatus: string | null;
    };

export const CATALOG_ISSUE_TYPES: readonly string[];
export const MAPPABLE_ISSUE_TYPES: readonly string[];

export function isCatalogIssue(issueType: string | null | undefined): boolean;

export function canMapIssue(
  issue: Pick<
    IntegrationReconciliationIssue,
    "issueType" | "entityType" | "externalId"
  > | null | undefined,
): boolean;

export function catalogIssueSeverity(
  issue: Pick<IntegrationReconciliationIssue, "severity"> | null | undefined,
): CatalogIssueSeverity;

export function catalogIssueTitle(
  issue: IntegrationReconciliationIssue | null | undefined,
): string | null;

export function catalogIssueEvidence(
  issue: IntegrationReconciliationIssue | null | undefined,
): CatalogIssueEvidence | null;

export function catalogIssueAction(
  issue: IntegrationReconciliationIssue | null | undefined,
): CatalogIssueAction;

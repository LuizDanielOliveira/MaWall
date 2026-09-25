import type { IntegrationProductLinks } from "./api";

export function partnerNameKey(name: string | null | undefined): string;

export function sameNameCandidates(data: IntegrationProductLinks): {
  ready: IntegrationProductLinks["products"];
  skipped: number;
};

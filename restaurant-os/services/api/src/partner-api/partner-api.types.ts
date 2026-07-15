import type { Request } from 'express';

export const PARTNER_SCOPES = [
  'branches:read',
  'products:read',
  'orders:read',
  'payments:read',
] as const;

export type PartnerScope = (typeof PARTNER_SCOPES)[number];

export type PartnerPrincipal = {
  credentialId: string;
  applicationId: string;
  tenantId: string;
  branchId: string | null;
  scopes: PartnerScope[];
};

export type PartnerAuthenticatedRequest = Request & {
  partner?: PartnerPrincipal;
};

export type PartnerPage<T> = {
  data: T[];
  page: {
    nextCursor: string | null;
    hasMore: boolean;
  };
};

export function normalizePartnerScopes(value: unknown): PartnerScope[] {
  if (!Array.isArray(value)) return [];
  const allowed = new Set<string>(PARTNER_SCOPES);
  return [...new Set(value)]
    .filter((scope): scope is string => typeof scope === 'string')
    .filter((scope): scope is PartnerScope => allowed.has(scope));
}

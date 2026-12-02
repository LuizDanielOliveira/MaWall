export const OWNER_LENS_MAIN: "none";

export type OwnerLensOption = {
  /** `null` = todas as marcas; `"none"` = loja principal. */
  id: string | null;
  name: string | null;
  logoUrl: string | null;
  main: boolean;
};

export function ownerLensStorageKey(
  user: { tenantId?: string | null; branchId?: string | null; id?: string | null } | null | undefined,
): string;

export function ownerLensOptions(
  brands: readonly { id: string; name: string; logoUrl?: string | null; isActive?: boolean }[] | null | undefined,
): OwnerLensOption[];

export function resolveOwnerLens(
  stored: string | null | undefined,
  brands: readonly { id: string; name: string; logoUrl?: string | null; isActive?: boolean }[] | null | undefined,
  canChoose: boolean,
): string | null;

export function ownerLensSelectable(
  brands: readonly { id: string; name: string; logoUrl?: string | null; isActive?: boolean }[] | null | undefined,
  canChoose: boolean,
): boolean;

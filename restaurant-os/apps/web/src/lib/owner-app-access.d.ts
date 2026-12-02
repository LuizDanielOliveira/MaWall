/** As abas do app do dono, na ordem da barra de baixo. */
export type OwnerTab = "hoje" | "cardapio" | "relatorios" | "lojas";

export const OWNER_TABS: readonly OwnerTab[];

/** Permissoes que, sozinhas, ja justificam a aba Hoje. */
export const OWNER_TODAY_PERMISSIONS: readonly string[];

/** O que a pessoa pode ver e fazer em cada area do app. */
export type OwnerAppCapabilities = Readonly<{
  sales: boolean;
  liveOrders: boolean;
  alerts: boolean;
  alertsManage: boolean;
  menu: boolean;
  menuManage: boolean;
  reports: boolean;
  stores: boolean;
  storesManage: boolean;
  channelManage: boolean;
  /** Escolher a marca na lente (a lista de marcas exige `branch.manage`). */
  brandLens: boolean;
}>;

export type OwnerAppAccess = {
  allowed: boolean;
  reason: null | "no-permission";
  tabs: readonly OwnerTab[];
  can: OwnerAppCapabilities;
};

export function resolveOwnerAppAccess(
  user: { permissions?: readonly string[] } | null | undefined,
): OwnerAppAccess;

import type { OwnerTab } from "./owner-app-access";

/** O unico caminho do app do dono. A navegacao interna usa parametros. */
export const OWNER_PATH: "/dono";

/** `?aviso=todos`: a lista de avisos aberta pelo sino. */
export const OWNER_ALERT_LIST: "todos";

export function isOwnerPath(pathname: string | null | undefined): boolean;

export type OwnerRoute = {
  tab: OwnerTab | null;
  alertId: string | null;
  productId: string | null;
};

export function parseOwnerRoute(
  search: string,
  allowedTabs: readonly OwnerTab[],
): OwnerRoute;

export function ownerHref(
  route: Partial<OwnerRoute>,
  allowedTabs: readonly OwnerTab[],
): string;

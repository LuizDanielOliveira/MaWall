import type { KitchenStation } from "./api";

/** O efeito de desligar a estacao, quando vai alem do que sai dela. */
export function stationOffEffect(
  station:
    | Pick<KitchenStation, "id" | "isActive" | "isDefault">
    | null
    | undefined,
  stations: Array<Pick<KitchenStation, "id" | "isActive">> | null | undefined,
): "LAST_ACTIVE" | "DEFAULT" | null;

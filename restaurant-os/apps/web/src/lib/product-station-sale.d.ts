import type { Product } from "./api";

/** `true`: o servidor recusaria este produto por causa da praca. */
export function stationBlocksSale(
  product:
    | Pick<
        Product,
        "type" | "kitchenStationId" | "kitchenStation" | "fallbackStation"
      >
    | null
    | undefined,
  options?: { streetSale?: boolean },
): boolean;

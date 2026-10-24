import { useMemo } from "react";
import type { DeliveryCourier } from "../../lib/api";
import { deliveryPalette } from "./geo-sim";

/** GPS, status and names do not change colours. Order and theme do. */
export function useCourierColors(
  couriers: readonly Pick<DeliveryCourier, "id">[],
  themeName: string,
): Map<string, string> {
  const paletteKey = JSON.stringify([
    themeName,
    couriers.map((courier) => courier.id),
  ]);
  return useMemo(() => {
    const [, ids] = JSON.parse(paletteKey) as [string, string[]];
    const palette = deliveryPalette().couriers;
    return new Map(
      ids.map((id, index) => [id, palette[index % palette.length]]),
    );
  }, [paletteKey]);
}

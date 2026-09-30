import type { ComponentProps } from "react";
import { OrderFooter, OrderPanel } from "./OrderPanel";
import { Sheet } from "./Sheet";
import { t } from "../strings";

/** Legacy callers share the same cart controls, loaded only when opened. */
export function BagDrawer({ onClose, footer, panel }: {
  onClose: () => void;
  footer?: ComponentProps<typeof OrderFooter>;
  panel: ComponentProps<typeof OrderPanel>;
}) {
  return <Sheet title={t.cart.title} onClose={onClose}
    footer={footer ? <OrderFooter {...footer} /> : undefined}>
    <OrderPanel {...panel} />
  </Sheet>;
}

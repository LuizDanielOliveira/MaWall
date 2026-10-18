import "./substrate.css";
import type { OrderItem } from "../../lib/api";
import { formatMenuMoney } from "../menu/menu.utils";
import { groupModifierSnapshots } from "./modifiers.utils";

export function ModifierSummary({
  modifiers,
  showPrices = false,
}: {
  modifiers: NonNullable<OrderItem["modifiers"]>;
  showPrices?: boolean;
}) {
  const groups = groupModifierSnapshots(modifiers);
  if (groups.length === 0) return null;

  return (
    <div className="modifier-summary">
      {groups.map((group) => (
        <div key={group.groupName}>
          <strong>{group.groupName}</strong>
          <span>
            {group.items
              .map((item) => {
                const quantity = item.quantity > 1 ? `${item.quantity}x ` : "";
                const price =
                  showPrices && item.priceCents > 0
                    ? ` (+ ${formatMenuMoney(item.priceCents * item.quantity)})`
                    : "";
                return `${quantity}${item.name}${price}`;
              })
              .join(", ")}
          </span>
        </div>
      ))}
    </div>
  );
}

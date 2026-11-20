import type { Fulfillment } from "../api";
import { Icon } from "./Icon";

/*
 * COMO RECEBER, NO FECHAMENTO POR ETAPAS (desenho aprovado pelo dono em 20/11/2026): cada opcao e
 * uma linha inteira com o que ela custa em tempo e em dinheiro — "Receber em casa · Chega
 * 21:10–21:30 · R$ 7,50". Continuam sendo radios nativos com o nome `fulfillment`; a linha e so
 * o desenho. So oferece o que a loja aceita agora (`available`); antes de a loja responder,
 * mostra apenas o que ja esta escolhido.
 */
export type ReceiveRow = { label: string; detail: string; price: string | null; free?: boolean };

const ORDER: Fulfillment[] = ["PICKUP", "DELIVERY"];

export function ReceiveChoice({ title, value, available, rows, disabled, onChange }: {
  title: string;
  value: Fulfillment;
  available: { pickup: boolean; delivery: boolean } | null;
  rows: Record<Fulfillment, ReceiveRow>;
  disabled: boolean;
  onChange: (next: Fulfillment) => void;
}) {
  const options = ORDER.filter((option) =>
    available ? (option === "DELIVERY" ? available.delivery : available.pickup) : option === value);
  return (
    <fieldset className="shop-receive" disabled={disabled}>
      <legend className="shop-co__blocktitle">{title}</legend>
      <div className="shop-receive__list">
        {options.map((option) => {
          const row = rows[option];
          return (
            <label key={option} className="shop-receive__row">
              <input type="radio" name="fulfillment" value={option} checked={value === option} onChange={() => onChange(option)} />
              <span className="shop-receive__ico" aria-hidden="true"><Icon name={option === "DELIVERY" ? "pin" : "bag"} /></span>
              <span className="shop-receive__text"><strong>{row.label}</strong><small>{row.detail}</small></span>
              {row.price ? <em className={row.free ? "is-free" : undefined}>{row.price}</em> : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

import { tx } from "../strings-checkout";
import type { CheckoutStep } from "./CheckoutSteps";
import { t } from "../strings";

/*
 * A REVISAO DAS ETAPAS: como receber e como pagar. A linha "Quando" saiu na
 * onda R3 junto com o agendamento da loja (decisao do dono de 02/10/2026):
 * todo pedido e para agora, e uma linha que so dizia "Agora" era ruido.
 */
export function CheckoutReview({ receive, contact, payment, disabled, onChange }: {
  receive: string; contact?: string; payment: string; disabled: boolean;
  onChange: (step: CheckoutStep) => void;
}) {
  return <section className="shop-co__block shop-checkout-review" aria-label={tx.checkout.reviewTitle}>
    <h2 className="shop-co__blocktitle">{tx.checkout.reviewTitle}</h2>
    {[{ label: tx.checkout.receive, value: receive, step: 0 },
      ...(contact ? [{ label: tx.checkout.contact, value: contact, step: 0 }] : []),
      { label: t.checkout.stepPayment, value: payment, step: 1 }].map(row =>
      <div className="shop-checkout-review__row" key={row.label}>
        <div><span>{row.label}</span><strong>{row.value}</strong></div>
        <button type="button" disabled={disabled} onClick={() => onChange(row.step as CheckoutStep)}
          aria-label={`${t.checkout.alter} ${row.label.toLowerCase()}`}>{t.checkout.alter}</button>
      </div>)}
  </section>;
}

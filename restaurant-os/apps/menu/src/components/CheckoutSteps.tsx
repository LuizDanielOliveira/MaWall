import { tx } from "../strings-checkout";

export type CheckoutStep = 0 | 1 | 2;
export function CheckoutSteps({ step, disabled, onChange }: {
  step: CheckoutStep; disabled: boolean; onChange: (step: CheckoutStep) => void;
}) {
  const labels = [tx.checkout.receive, tx.checkout.pay, tx.checkout.review];
  return <ol className="shop-checkout-steps" aria-label={tx.checkout.title}>
    {labels.map((label, index) => <li key={label} className={index <= step ? "is-reached" : undefined}>
      <button type="button" disabled={disabled || index > step}
        aria-current={index === step ? "step" : undefined}
        onClick={() => onChange(index as CheckoutStep)}>
        <span className="shop-checkout-steps__bar" aria-hidden="true" />
        <span><i aria-hidden="true">{index < step ? "✓" : index + 1}</i>{label}</span>
      </button>
    </li>)}
  </ol>;
}

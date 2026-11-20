import { tx } from "../strings-checkout";
import type { CheckoutStep } from "./CheckoutSteps";
import { Icon, type IconName } from "./Icon";
import { t } from "../strings";

/*
 * A REVISAO DAS ETAPAS (desenho aprovado em 20/11/2026): tres linhas iguais — quando e onde chega,
 * quem recebe, como paga —, cada uma com o icone do assunto, o dado em destaque, o detalhe embaixo
 * e "Alterar", que volta a etapa onde aquilo mora. A linha "Quando" saiu na onda R3 junto com o
 * agendamento (decisao do dono de 02/10/2026): todo pedido e para agora.
 */
export type ReviewRow = { key: string; icon: IconName; label: string; title: string; detail?: string; step: CheckoutStep };

export function CheckoutReview({ rows, disabled, onChange }: {
  rows: ReviewRow[]; disabled: boolean; onChange: (step: CheckoutStep) => void;
}) {
  return <section className="shop-co__block shop-checkout-review" aria-labelledby="checkout-review-title">
    <h2 id="checkout-review-title" className="shop-co__blocktitle">{tx.steps.reviewTitle}</h2>
    <div className="shop-checkout-review__list">
      {rows.map(row =>
        <div className="shop-checkout-review__row" key={row.key}>
          <span className="shop-checkout-review__ico" aria-hidden="true"><Icon name={row.icon} /></span>
          <div><span className="shop-sr">{row.label}: </span><strong>{row.title}</strong>{row.detail ? <span>{row.detail}</span> : null}</div>
          <button type="button" disabled={disabled} onClick={() => onChange(row.step)}
            aria-label={`${t.checkout.alter} ${row.label.toLowerCase()}`}>{t.checkout.alter}</button>
        </div>)}
    </div>
  </section>;
}

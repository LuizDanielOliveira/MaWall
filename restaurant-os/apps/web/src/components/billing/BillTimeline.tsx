import { useTranslation } from "react-i18next";
import type { Bill } from "../../lib/api";
import { formatBillTime, getBillTimeline } from "./billing.utils";

/*
 * A LINHA DO TEMPO DOS EVENTOS, dobrada num `<details>` no pe do recibo.
 * Cada evento carrega `data-tone` (o tom de `getBillTimeline`: neutro,
 * informativo, aviso, sucesso) e a folha da Conta (`billing-v2.css`) pinta o
 * ponto e o trilho por token: o evento da propria conta (criada) no tom da
 * conta, o pedido de pagamento em aviso, o fechamento em sucesso. Nenhuma
 * classe da folha legada: `bil-timeline` e so desta tela.
 */
export function BillTimeline({ bill }: { bill: Bill }) {
  const { t } = useTranslation();
  const entries = getBillTimeline(t, bill);

  return (
    <details className="bil-timeline">
      <summary>
        <span className="bil-eyebrow">{t("billing.timeline.title")}</span>
        <span className="bil-mono">
          {t("billing.timeline.events", { count: entries.length })}
        </span>
      </summary>
      <div>
        {entries.map((entry) => (
          <article key={entry.id} data-tone={entry.tone ?? "neutral"}>
            <time>{formatBillTime(entry.at)}</time>
            <div>
              <strong>{entry.label}</strong>
              {entry.detail && <span>{entry.detail}</span>}
            </div>
          </article>
        ))}
      </div>
    </details>
  );
}

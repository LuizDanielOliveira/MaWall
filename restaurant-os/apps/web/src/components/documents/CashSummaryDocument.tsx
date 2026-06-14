import type {
  DocumentEnvelope,
  CashSummaryDocumentData,
} from "../../lib/api";
import { formatDateTime, formatMoney, paymentMethodLabel } from "./documents.utils";

/** Resumo de caixa — gaveta, pagamentos e diferença. */
export function CashSummaryDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<CashSummaryDocumentData>;
}) {
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;
  const drawer = d.drawer;

  return (
    <div className="doc-body doc-cash">
      <dl className="doc-meta doc-meta-grid">
        <div>
          <dt>Caixa</dt>
          <dd>
            {d.name} · {d.registerCode}
          </dd>
        </div>
        <div>
          <dt>Aberto por</dt>
          <dd>{d.openedBy ?? "—"}</dd>
        </div>
        <div>
          <dt>Aberto em</dt>
          <dd>{formatDateTime(d.openedAt, tz)}</dd>
        </div>
        <div>
          <dt>Fechado por</dt>
          <dd>{d.closedBy ?? "—"}</dd>
        </div>
        <div>
          <dt>Fechado em</dt>
          <dd>{formatDateTime(d.closedAt, tz)}</dd>
        </div>
      </dl>

      {d.partial && (
        <p className="doc-badge-warn">
          Resumo parcial — caixa ainda aberto.
        </p>
      )}

      <p className="doc-section-title">Gaveta</p>
      <dl className="doc-totals">
        <div>
          <dt>Abertura</dt>
          <dd>{formatMoney(drawer.opening, currency)}</dd>
        </div>
        <div>
          <dt>Dinheiro recebido</dt>
          <dd>{formatMoney(drawer.cashReceived, currency)}</dd>
        </div>
        <div>
          <dt>Entradas</dt>
          <dd>{formatMoney(drawer.entradas, currency)}</dd>
        </div>
        <div>
          <dt>Saídas</dt>
          <dd>{formatMoney(drawer.saidas, currency)}</dd>
        </div>
        <div>
          <dt>Sangrias</dt>
          <dd>{formatMoney(drawer.sangrias, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>Esperado</dt>
          <dd>{formatMoney(drawer.expected, currency)}</dd>
        </div>
        <div>
          <dt>Contado</dt>
          <dd>
            {drawer.counted === null
              ? "—"
              : formatMoney(drawer.counted, currency)}
          </dd>
        </div>
        <div>
          <dt>Diferença</dt>
          <dd>
            {drawer.difference === null
              ? "—"
              : formatMoney(drawer.difference, currency)}
          </dd>
        </div>
      </dl>

      {d.payments.length > 0 && (
        <>
          <p className="doc-section-title">Pagamentos por método</p>
          <dl className="doc-totals">
            {d.payments.map((payment, index) => (
              <div key={index}>
                <dt>{paymentMethodLabel(payment.method)}</dt>
                <dd>{formatMoney(payment.amountCents, currency)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}

      {d.note && <p className="doc-note">Obs: {d.note}</p>}
    </div>
  );
}

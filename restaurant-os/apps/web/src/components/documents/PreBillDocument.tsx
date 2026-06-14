import type { DocumentEnvelope, PreBillDocumentData } from "../../lib/api";
import { formatDateTime, formatMoney } from "./documents.utils";

/** Pré-conta — conferência do consumo antes do pagamento. */
export function PreBillDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<PreBillDocumentData>;
}) {
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-bill">
      <dl className="doc-meta">
        <div>
          <dt>Mesa</dt>
          <dd>{d.table}</dd>
        </div>
        <div>
          <dt>Aberta em</dt>
          <dd>{formatDateTime(d.openedAt, tz)}</dd>
        </div>
        <div>
          <dt>Emitida em</dt>
          <dd>{formatDateTime(envelope.issuedAt, tz)}</dd>
        </div>
      </dl>

      <hr className="doc-rule" />

      <table className="doc-items">
        <tbody>
          {d.items.map((item, index) => (
            <tr key={index}>
              <td className="doc-items-qty">{item.quantity}x</td>
              <td className="doc-items-name">{item.name}</td>
              <td className="doc-items-value">
                {formatMoney(item.totalCents, currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <hr className="doc-rule" />

      <dl className="doc-totals">
        <div>
          <dt>Subtotal</dt>
          <dd>{formatMoney(d.subtotalCents, currency)}</dd>
        </div>
        {d.discountCents > 0 && (
          <div>
            <dt>Desconto</dt>
            <dd>- {formatMoney(d.discountCents, currency)}</dd>
          </div>
        )}
        <div>
          <dt>Taxa de serviço</dt>
          <dd>{formatMoney(d.serviceFeeCents, currency)}</dd>
        </div>
        <div className="doc-totals-grand">
          <dt>Total</dt>
          <dd>{formatMoney(d.totalCents, currency)}</dd>
        </div>
      </dl>
    </div>
  );
}

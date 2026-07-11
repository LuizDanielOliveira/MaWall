import type {
  DocumentEnvelope,
  PaymentReceiptDocumentData,
} from "../../lib/api";
import { formatDateTime, formatMoney, paymentMethodLabel } from "./documents.utils";

/** Recibo interno de pagamento — registro, não comprovante fiscal. */
export function PaymentReceiptDocument({
  envelope,
}: {
  envelope: DocumentEnvelope<PaymentReceiptDocumentData>;
}) {
  const d = envelope.data;
  const currency = envelope.branch.currency;
  const tz = envelope.branch.timezone;

  return (
    <div className="doc-body doc-receipt">
      <dl className="doc-meta">
        <div>
          <dt>Mesa</dt>
          <dd>{d.table}</dd>
        </div>
        <div>
          <dt>Conta</dt>
          <dd>{d.billCode}</dd>
        </div>
        <div>
          <dt>Método</dt>
          <dd>{paymentMethodLabel(d.method)}</dd>
        </div>
        <div className="doc-receipt-amount">
          <dt>Valor</dt>
          <dd>{formatMoney(d.amountCents, currency)}</dd>
        </div>
        {d.changeCents > 0 && (
          <>
            <div><dt>Recebido</dt><dd>{formatMoney(d.tenderedCents, currency)}</dd></div>
            <div><dt>Troco</dt><dd>{formatMoney(d.changeCents, currency)}</dd></div>
          </>
        )}
        <div>
          <dt>Registrado em</dt>
          <dd>{formatDateTime(d.createdAt, tz)}</dd>
        </div>
        {d.registeredBy && (
          <div>
            <dt>Registrado por</dt>
            <dd>{d.registeredBy}</dd>
          </div>
        )}
        {d.cashRegister && (
          <div>
            <dt>Caixa</dt>
            <dd>{d.cashRegister}</dd>
          </div>
        )}
        {d.note && (
          <div>
            <dt>Observação</dt>
            <dd>{d.note}</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

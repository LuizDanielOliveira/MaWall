import { CreditCard } from 'lucide-react';
import type { ExternalPaymentRecord } from '../../lib/api';
import {
  formatBillDateTime,
  formatMoney,
  paymentMethodLabel,
  shortBillId,
} from './billing.utils';

export function BillPaymentsList({
  payments,
}: {
  payments: ExternalPaymentRecord[];
}) {
  if (payments.length === 0) {
    return (
      <div className="billing-inline-empty">
        <CreditCard size={18} />
        Nenhum pagamento externo registrado.
      </div>
    );
  }

  return (
    <div className="bill-payments-list">
      {payments.map((payment) => (
        <article key={payment.id}>
          <div>
            <strong>{paymentMethodLabel[payment.method]}</strong>
            <span>
              {formatBillDateTime(payment.createdAt)} · usuário{' '}
              {shortBillId(payment.createdBy)}
            </span>
            {payment.note && <p>{payment.note}</p>}
            {(payment.changeCents ?? 0) > 0 && (
              <p>Recebido {formatMoney(payment.tenderedCents ?? payment.amountCents)} · troco {formatMoney(payment.changeCents ?? 0)}</p>
            )}
          </div>
          <strong>{formatMoney(payment.amountCents)}</strong>
        </article>
      ))}
    </div>
  );
}

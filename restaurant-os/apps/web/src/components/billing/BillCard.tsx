import { Clock3, CreditCard, ReceiptText } from 'lucide-react';
import type { Bill } from '../../lib/api';
import { BillStatusPill } from './BillStatusPill';
import {
  formatMoney,
  formatBillTime,
  getBillElapsedMinutes,
  getBillItemsCount,
  getBillPaymentsCount,
  getBillTableLabel,
  getPaymentRequestedAt,
  getRemainingCents,
  shortBillId,
} from './billing.utils';

export function BillCard({
  bill,
  selected,
  now,
  onSelect,
}: {
  bill: Bill;
  selected: boolean;
  now: number;
  onSelect: () => void;
}) {
  const remaining = getRemainingCents(bill);
  const elapsed = getBillElapsedMinutes(bill, now);
  const requestedAt = getPaymentRequestedAt(bill);
  const waitingTooLong =
    ['PAYMENT_REQUESTED', 'PARTIALLY_PAID'].includes(bill.status) &&
    elapsed >= 25;

  return (
    <button
      className={[
        'bill-card',
        selected ? 'is-selected' : '',
        waitingTooLong ? 'is-late' : '',
      ]
        .filter(Boolean)
        .join(' ')}
      onClick={onSelect}
    >
      <div className="bill-card-topline">
        <div>
          <strong>{getBillTableLabel(bill)}</strong>
          <span>Conta {shortBillId(bill.id)}</span>
        </div>
        <BillStatusPill status={bill.status} />
      </div>

      <div className="bill-card-values">
        <span>
          Total <strong>{formatMoney(bill.totalCents)}</strong>
        </span>
        <span>
          Pago <strong>{formatMoney(bill.paidCents)}</strong>
        </span>
        <span className={remaining > 0 ? 'is-pending' : 'is-settled'}>
          Restante <strong>{formatMoney(remaining)}</strong>
        </span>
      </div>

      <div className="bill-card-footer">
        <span>
          <ReceiptText size={13} /> {getBillItemsCount(bill)} itens
        </span>
        <span>
          <CreditCard size={13} /> {getBillPaymentsCount(bill)} pagamentos
        </span>
        <span>
          <Clock3 size={13} /> {elapsed} min
        </span>
        <span>
          {bill.tableSessionId
            ? `Sessão ${bill.session?.status === 'OPEN' ? 'aberta' : 'encerrada'}`
            : bill.channel === 'DELIVERY'
              ? 'Entrega'
              : bill.channel === 'TAKEAWAY'
                ? 'Retirada'
                : 'Balcão'}
        </span>
        {requestedAt && <span>Pedida {formatBillTime(requestedAt)}</span>}
      </div>
    </button>
  );
}

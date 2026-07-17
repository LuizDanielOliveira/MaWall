import { Clock3, CreditCard, ReceiptText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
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
          <strong>{getBillTableLabel(t, bill)}</strong>
          <span>{t('billing.common.billNumber', { id: shortBillId(bill.id) })}</span>
        </div>
        <BillStatusPill status={bill.status} />
      </div>

      <div className="bill-card-values">
        <span>
          {t('billing.card.total')} <strong>{formatMoney(bill.totalCents)}</strong>
        </span>
        <span>
          {t('billing.card.paid')} <strong>{formatMoney(bill.paidCents)}</strong>
        </span>
        <span className={remaining > 0 ? 'is-pending' : 'is-settled'}>
          {t('billing.card.remaining')} <strong>{formatMoney(remaining)}</strong>
        </span>
      </div>

      <div className="bill-card-footer">
        <span>
          <ReceiptText size={13} />{' '}
          {t('billing.card.items', { count: getBillItemsCount(bill) })}
        </span>
        <span>
          <CreditCard size={13} />{' '}
          {t('billing.card.payments', { count: getBillPaymentsCount(bill) })}
        </span>
        <span>
          <Clock3 size={13} /> {elapsed} min
        </span>
        <span>
          {bill.tableSessionId
            ? bill.session?.status === 'OPEN'
              ? t('billing.card.sessionOpen')
              : t('billing.card.sessionClosed')
            : bill.channel === 'DELIVERY'
              ? t('billing.card.delivery')
              : bill.channel === 'TAKEAWAY'
                ? t('billing.card.takeaway')
                : t('billing.card.counter')}
        </span>
        {requestedAt && (
          <span>
            {t('billing.card.requestedAtTime', {
              time: formatBillTime(requestedAt),
            })}
          </span>
        )}
      </div>
    </button>
  );
}

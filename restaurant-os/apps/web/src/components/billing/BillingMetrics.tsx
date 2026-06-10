import type { Bill } from '../../lib/api';
import { formatMoney, getRemainingCents } from './billing.utils';

export function BillingMetrics({ bills }: { bills: Bill[] }) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const metrics = [
    ['Abertas', bills.filter((bill) => bill.status === 'OPEN').length],
    [
      'Aguardando',
      bills.filter((bill) => bill.status === 'PAYMENT_REQUESTED').length,
    ],
    [
      'Parciais',
      bills.filter((bill) => bill.status === 'PARTIALLY_PAID').length,
    ],
    ['Pagas', bills.filter((bill) => bill.status === 'PAID').length],
    [
      'Fechadas hoje',
      bills.filter(
        (bill) =>
          bill.status === 'CLOSED' &&
          Boolean(bill.closedAt) &&
          new Date(bill.closedAt as string) >= today,
      ).length,
    ],
    [
      'Em aberto',
      formatMoney(
        bills
          .filter((bill) =>
            ['OPEN', 'PAYMENT_REQUESTED', 'PARTIALLY_PAID'].includes(
              bill.status,
            ),
          )
          .reduce((total, bill) => total + getRemainingCents(bill), 0),
      ),
    ],
  ] as const;

  return (
    <div className="billing-metrics">
      {metrics.map(([label, value], index) => (
        <div
          key={label}
          className={index === metrics.length - 1 ? 'billing-metric is-money' : 'billing-metric'}
        >
          <span>{label}</span>
          <strong>{value}</strong>
        </div>
      ))}
    </div>
  );
}
